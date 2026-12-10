"""
R5: one ranked list for a child's declared profile, from every signal we have.

1. Candidates (a few hundred books, all for the child's age, none already read):
   - the R2 list (popularity + declared interests + language), and the best books per interest;
   - books readers of the R2 list's top books also read (R4 lists, anonymous counts);
   - books whose text is close to those top books (R3 embeddings).
2. Features per candidate (FEATURES below), then a ranker scores them: a LightGBM LambdaRank
   model, or a hand-weighted mix, whichever won the R5 evaluation.
3. What the parent declared is applied as a rule on top, not learned: books in the child's
   languages come first, and books matching the ticked interests get a boost. The training
   readers (adults reading English) cannot teach either, so a model alone would ignore them.
4. Variety (MMR): each next book is chosen for its score minus how much it resembles the books
   already chosen, and at most `author_cap` books per author.

Input is the declared profile only: age, languages, interests. Never a child's reading history;
we do not keep one (DPDP Act section 9(3)). Pure: no database, no Redis.
"""

from collections import Counter
from dataclasses import dataclass
from typing import Protocol

import numpy as np
import numpy.typing as npt
import pandas as pd
import scipy.sparse as sp

from app.eval.profiles import Profile
from app.models.blend import scaled_log
from app.models.profile_recommender import INTEREST_KEYS, ProfileRecommender

Floats = npt.NDArray[np.float64]
Rows = npt.NDArray[np.int64]

FEATURES = (
    "r2_score",
    "reads",
    "has_reads",
    "source",
    "interest_share",
    "interests_matched",
    "language_ok",
    "language_known",
    "age_gap",
    "age_width",
    "also_score",
    "also_hits",
    "content_sim",
    "kind",
)
KINDS = ("fiction", "non-fiction", "textbook", "picture-book", "comics", "poetry")


@dataclass(frozen=True)
class HybridParams:
    popular: int = 150
    per_interest: int = 40
    seeds: int = 20
    neighbours: int = 100
    similar: int = 60
    mmr_lambda: float = 1.0
    author_cap: int = 2
    # Added to the ranker's order (scaled 0..1) per share of ticked interests a book matches.
    interest_boost: float = 0.0
    # Taken off books not in the child's languages: above 1, they always come after.
    language_penalty: float = 2.0
    # Taken off books whose language is not on record ("und"): likely fine, but not certain.
    unknown_language_penalty: float = 0.3


class Ranker(Protocol):
    def predict(self, features: Floats) -> Floats: ...


class Mix:
    """The hand-weighted baseline: R2's score plus weighted R4 and R3 signals."""

    def __init__(self, also_weight: float, content_weight: float) -> None:
        self.also_weight = also_weight
        self.content_weight = content_weight
        self.at = {name: i for i, name in enumerate(FEATURES)}

    def predict(self, features: Floats) -> Floats:
        f, at = features, self.at
        also = f[:, at["also_score"]] / max(1e-9, float(f[:, at["also_score"]].max()))
        return (
            f[:, at["r2_score"]]
            + self.also_weight * also
            + (self.content_weight * f[:, at["content_sim"]])
        )


@dataclass(frozen=True)
class Candidates:
    rows: Rows
    features: Floats


class Signals:
    """Everything about the catalogue the ranker needs, as arrays aligned with base.ids."""

    def __init__(
        self,
        base: ProfileRecommender,
        catalogue: pd.DataFrame,
        reads: pd.Series,
        also_read: dict[str, list[tuple[str, int]]],
        vectors: npt.NDArray[np.float32],
    ) -> None:
        """catalogue indexed by work_id in base.ids order; vectors one row per book."""
        self.base = base
        self.row_of = {work: row for row, work in enumerate(base.ids)}
        counts = reads.reindex(catalogue.index).fillna(0).to_numpy(dtype=np.float64)
        self.reads = np.log1p(counts)
        self.has_reads = (counts > 0).astype(np.float64)
        self.source = scaled_log(catalogue["source_popularity"]).to_numpy(dtype=np.float64)
        kinds = catalogue["kind"].astype(str).to_numpy()
        self.kind = np.array([KINDS.index(k) if k in KINDS else -1 for k in kinds], np.float64)
        self.also = self._also_matrix(also_read)
        self.vectors = centred(vectors)

    def _also_matrix(self, also_read: dict[str, list[tuple[str, int]]]) -> sp.csr_matrix:
        """Book x book, log(1 + readers who read both), from the R4 lists."""
        rows, cols, values = [], [], []
        for work, pairs in also_read.items():
            if work not in self.row_of:
                continue
            for other, together in pairs:
                if other in self.row_of:
                    rows.append(self.row_of[work])
                    cols.append(self.row_of[other])
                    values.append(np.log1p(together))
        n = len(self.base.ids)
        return sp.csr_matrix((values, (rows, cols)), shape=(n, n), dtype=np.float64)

    def candidates(self, profile: Profile, params: HybridParams) -> Candidates:
        base = self.base
        interests = tuple(sorted(profile.declared))
        suitable_rows, score = base.scores(profile.age, profile.languages, interests)
        r2 = np.full(len(base.ids), np.nan)
        r2[suitable_rows] = score
        seen = np.zeros(len(base.ids), dtype=bool)
        seen[[self.row_of[w] for w in profile.seen if w in self.row_of]] = True
        allowed = ~np.isnan(r2) & ~seen

        order = suitable_rows[np.argsort(-score, kind="stable")]
        order = order[allowed[order]]
        pool: set[int] = set(order[: params.popular].tolist())
        for key in interests:
            if key in INTEREST_KEYS:
                matching = order[base.matches[order, INTEREST_KEYS.index(key)]]
                pool.update(matching[: params.per_interest].tolist())
        for language in profile.languages:
            in_language = order[base.language[order] == language]
            pool.update(in_language[: params.per_interest].tolist())

        seed_ids = base.recommend(profile.age, profile.languages, interests, params.seeds)
        seeds = np.array([self.row_of[w] for w in seed_ids], dtype=np.int64)
        also = np.asarray(self.also[seeds].sum(axis=0)).ravel() if len(seeds) else np.zeros(1)
        hits = np.asarray((self.also[seeds] > 0).sum(axis=0)).ravel() if len(seeds) else also
        centre = self.vectors[seeds].mean(axis=0) if len(seeds) else None
        sim = (
            self.vectors @ centre
            if centre is not None
            else np.zeros(len(base.ids), dtype=np.float32)
        )
        if len(seeds):
            pool.update(_top(also, allowed, params.neighbours, positive=True).tolist())
            pool.update(_top(sim.astype(np.float64), allowed, params.similar).tolist())

        rows = np.array(sorted(pool), dtype=np.int64)
        return Candidates(rows, self._features(rows, profile, r2, also, hits, sim))

    def _features(
        self,
        rows: Rows,
        profile: Profile,
        r2: Floats,
        also: Floats,
        hits: Floats,
        sim: npt.NDArray[np.float32],
    ) -> Floats:
        base = self.base
        wanted = [INTEREST_KEYS.index(i) for i in profile.declared if i in INTEREST_KEYS]
        matched = (
            base.matches[np.ix_(rows, wanted)].sum(axis=1).astype(np.float64)
            if wanted
            else np.zeros(len(rows))
        )
        languages = list(profile.languages | {"und"})
        middle = (base.age_from[rows] + base.age_to[rows]) / 2
        columns = {
            "r2_score": r2[rows],
            "reads": self.reads[rows],
            "has_reads": self.has_reads[rows],
            "source": self.source[rows],
            "interest_share": matched / max(1, len(wanted)),
            "interests_matched": matched,
            "language_ok": (
                np.isin(base.language[rows], languages).astype(np.float64)
                if profile.languages
                else np.ones(len(rows))  # no language declared: every book is fine
            ),
            "language_known": (base.language[rows] != "und").astype(np.float64),
            "age_gap": np.abs(middle - profile.age),
            "age_width": (base.age_to[rows] - base.age_from[rows]).astype(np.float64),
            "also_score": also[rows] if len(also) > 1 else np.zeros(len(rows)),
            "also_hits": hits[rows].astype(np.float64) if len(hits) > 1 else np.zeros(len(rows)),
            "content_sim": sim[rows].astype(np.float64),
            "kind": self.kind[rows],
        }
        return np.column_stack([columns[name] for name in FEATURES])


def centred(vectors: npt.NDArray[np.float32]) -> npt.NDArray[np.float32]:
    """
    Subtracts the average book, then scales each vector to length 1. e5 vectors all point
    roughly the same way (any two books score about 0.8), which hides differences; after
    centring, unrelated books score near 0. Books with no embedding stay all zeros.
    """
    present = np.linalg.norm(vectors, axis=1) > 0
    out = np.zeros_like(vectors, dtype=np.float32)
    if present.any():
        moved = vectors[present] - vectors[present].mean(axis=0)
        norms = np.linalg.norm(moved, axis=1, keepdims=True)
        out[present] = moved / np.where(norms > 0, norms, 1)
    return out


def _top(values: Floats, allowed: npt.NDArray[np.bool_], n: int, positive: bool = False) -> Rows:
    """Row numbers of the n highest values among allowed rows (only > 0 if `positive`)."""
    mask = allowed & (values > 0) if positive else allowed
    rows = np.flatnonzero(mask)
    if len(rows) > n:
        rows = rows[np.argpartition(-values[rows], n)[:n]]
    return rows.astype(np.int64)


def diversify(
    scores: Floats,
    vectors: npt.NDArray[np.float32],
    authors: list[str],
    k: int,
    mmr_lambda: float,
    author_cap: int,
) -> list[int]:
    """
    Maximal marginal relevance: positions of k items, each chosen for
    lambda x score - (1 - lambda) x (highest cosine to an item already chosen),
    with scores scaled to 0..1 first, and at most author_cap items per author.
    lambda = 1 is plain ranking with the author cap.
    """
    if len(scores) == 0:
        return []
    low, high = float(scores.min()), float(scores.max())
    relevance = (scores - low) / (high - low) if high > low else np.ones_like(scores)
    closest = np.zeros(len(scores))
    available = np.ones(len(scores), dtype=bool)
    per_author: Counter[str] = Counter()
    picked: list[int] = []
    while len(picked) < k and available.any():
        value = mmr_lambda * relevance - (1 - mmr_lambda) * closest
        value[~available] = -np.inf
        best = int(np.argmax(value))
        available[best] = False
        if per_author[authors[best]] >= author_cap:
            continue
        per_author[authors[best]] += 1
        picked.append(best)
        if mmr_lambda < 1:
            closest = np.maximum(closest, vectors @ vectors[best])
    return picked


def declared(scores: Floats, features: Floats, params: HybridParams) -> Floats:
    """
    The ranker's order as 0..1 (by rank, so any score scale works), plus the interest boost,
    minus the language penalty: what the parent asked for, applied as a rule.
    """
    n = len(scores)
    order = np.argsort(np.argsort(scores, kind="stable"), kind="stable")
    relevance = order / max(1, n - 1)
    share = features[:, FEATURES.index("interest_share")]
    language_ok = features[:, FEATURES.index("language_ok")]
    unknown = 1 - features[:, FEATURES.index("language_known")]
    return (
        relevance
        + params.interest_boost * share
        - params.language_penalty * (1 - language_ok)
        - params.unknown_language_penalty * unknown
    )


class HybridRecommender:
    """Candidates, a ranker (or R2's own score), then variety. For the evaluation harness."""

    def __init__(
        self, name: str, signals: Signals, ranker: Ranker | None, params: HybridParams
    ) -> None:
        self.name = name
        self.signals = signals
        self.ranker = ranker
        self.params = params

    def for_profile(self, profile: Profile, k: int) -> list[str]:
        s = self.signals
        found = s.candidates(profile, self.params)
        if len(found.rows) == 0:
            return []
        at_r2 = FEATURES.index("r2_score")
        scores = (
            self.ranker.predict(found.features)
            if self.ranker is not None
            else found.features[:, at_r2]
        )
        authors = [s.base.author[r] or s.base.ids[r] for r in found.rows]
        chosen = diversify(
            declared(np.asarray(scores, dtype=np.float64), found.features, self.params),
            s.vectors[found.rows],
            authors,
            k,
            self.params.mmr_lambda,
            self.params.author_cap,
        )
        return [s.base.ids[found.rows[i]] for i in chosen]

    def related(self, work_id: str, age: int, k: int) -> list[str]:
        """R5 ranks home pages; "related" stays with R4's lists."""
        return self.signals.base.related(work_id, age, k)
