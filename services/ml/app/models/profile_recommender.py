"""
Books for a child from what the parent declared (age, languages, interests), for new profiles
with no other signal: the cold start. Never uses reading history; we do not keep one.

score = popularity (blend.py)
      + interest_boost x share of the child's interests the book matches
      - language_penalty if the book is not in a language the child reads
over books whose reading age includes the child's age, then at most `author_cap` books per
author, so one writer cannot fill a shelf.

Everything is precomputed as arrays, and results are cached per (age, languages, interests):
many children share the same profile, so most requests are a lookup.
"""

from collections import Counter
from dataclasses import dataclass
from functools import lru_cache

import numpy as np
import numpy.typing as npt
import pandas as pd

from app.eval.profiles import Profile
from app.models.interests import INTEREST_PATTERNS, interests_of

INTEREST_KEYS = tuple(INTEREST_PATTERNS)


@dataclass(frozen=True)
class Params:
    reads_weight: float = 0.5
    interest_boost: float = 0.5
    language_penalty: float = 0.5
    author_cap: int = 2


class ProfileRecommender:
    name = "profile-blend"

    def __init__(
        self,
        catalogue: pd.DataFrame,
        popularity: pd.Series,
        params: Params,
        extra_matches: npt.NDArray[np.bool_] | None = None,
    ) -> None:
        """
        catalogue indexed by work_id; popularity indexed by work_id. extra_matches (R3): more
        book-interest matches, same shape as self.matches, added to the keyword ones.
        """
        self.params = params
        self.ids: list[str] = [str(w) for w in catalogue.index]
        self.popularity: npt.NDArray[np.float64] = (
            popularity.reindex(catalogue.index).fillna(0).to_numpy(dtype=np.float64)
        )
        self.age_from = catalogue["age_from"].to_numpy(dtype=np.int64)
        self.age_to = catalogue["age_to"].to_numpy(dtype=np.int64)
        self.language = catalogue["language"].astype(str).to_numpy()
        self.author = [str(a).split(",")[0].strip().lower() for a in catalogue["author_names"]]
        # One row per book, one column per interest: True where the book matches it.
        self.matches = np.zeros((len(self.ids), len(INTEREST_KEYS)), dtype=bool)
        for row, (title, subjects, kind) in enumerate(
            zip(catalogue["title"], catalogue["subjects"], catalogue["kind"], strict=True)
        ):
            found = interests_of(str(title), [str(s) for s in subjects], str(kind))
            for column, key in enumerate(INTEREST_KEYS):
                self.matches[row, column] = key in found
        if extra_matches is not None:
            self.matches |= extra_matches
        self._ranked = lru_cache(maxsize=4096)(self._ranked_uncached)

    def scores(
        self, age: int, languages: frozenset[str], interests: tuple[str, ...]
    ) -> tuple[npt.NDArray[np.int64], npt.NDArray[np.float64]]:
        """Row numbers of books that suit this age, and their scores."""
        rows = np.flatnonzero((self.age_from <= age) & (self.age_to >= age))
        score = self.popularity[rows].copy()
        wanted = [INTEREST_KEYS.index(i) for i in interests if i in INTEREST_KEYS]
        if wanted:
            share = self.matches[np.ix_(rows, wanted)].sum(axis=1) / len(wanted)
            score += self.params.interest_boost * share
        if languages:
            allowed = np.isin(self.language[rows], list(languages | {"und"}))
            score -= self.params.language_penalty * (~allowed)
        return rows, score

    def _ranked_uncached(
        self, age: int, languages: frozenset[str], interests: tuple[str, ...]
    ) -> tuple[str, ...]:
        """Every suitable book, best first, at most author_cap per author."""
        rows, score = self.scores(age, languages, interests)
        order = rows[np.argsort(-score, kind="stable")]
        picked: list[str] = []
        per_author: Counter[str] = Counter()
        for row in order:
            author = self.author[row] or self.ids[row]
            if per_author[author] >= self.params.author_cap:
                continue
            per_author[author] += 1
            picked.append(self.ids[row])
        return tuple(picked)

    def recommend(
        self,
        age: int,
        languages: frozenset[str],
        interests: tuple[str, ...],
        k: int,
        exclude: frozenset[str] = frozenset(),
    ) -> list[str]:
        ranked = self._ranked(age, languages, tuple(sorted(interests)))
        out: list[str] = []
        for work in ranked:
            if work not in exclude:
                out.append(work)
                if len(out) == k:
                    break
        return out

    # The evaluation harness calls these two.
    def for_profile(self, profile: Profile, k: int) -> list[str]:
        return self.recommend(profile.age, profile.languages, profile.declared, k, profile.seen)

    def related(self, work_id: str, age: int, k: int) -> list[str]:
        """No pairs yet in R2: the most popular books for the same age."""
        return self.recommend(age, frozenset(), (), k, frozenset({work_id}))
