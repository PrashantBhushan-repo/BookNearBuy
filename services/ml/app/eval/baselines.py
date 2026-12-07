"""
Simple recommenders that later stages must beat. Every one obeys the house rule: only books whose
reading age includes the child's age (CLAUDE.md). Two jobs, as on the website:
- `for_profile`: a child's home page, from the declared profile only;
- `related`: "families who opened this also opened", from one book.
"""

from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date
from typing import Protocol

import numpy as np
import pandas as pd

from app.eval.profiles import Profile
from app.popularity.scoring import compute_scores


class Recommender(Protocol):
    name: str

    def for_profile(self, profile: Profile, k: int) -> list[str]: ...

    def related(self, work_id: str, age: int, k: int) -> list[str]: ...


@dataclass
class Catalogue:
    """The catalogue in the shapes recommenders need."""

    frame: pd.DataFrame  # indexed by work_id

    def ids_for_age(self, age: int) -> list[str]:
        f = self.frame
        return list(f.index[(f["age_from"] <= age) & (f["age_to"] >= age)])

    def author_of(self, work_id: str) -> str:
        return str(self.frame.at[work_id, "author_names"]).split(",")[0].strip().lower()


def _ranked(scores: dict[str, float], exclude: frozenset[str] | set[str], k: int) -> list[str]:
    ordered = sorted((s, w) for w, s in scores.items() if w not in exclude)
    return [w for _, w in sorted(ordered, key=lambda pair: (-pair[0], pair[1]))[:k]]


class RandomBaseline:
    """The floor: random books of the right age."""

    name = "random"

    def __init__(self, catalogue: Catalogue, seed: int = 7) -> None:
        self.catalogue = catalogue
        self.rng = np.random.default_rng(seed)

    def for_profile(self, profile: Profile, k: int) -> list[str]:
        pool = [w for w in self.catalogue.ids_for_age(profile.age) if w not in profile.seen]
        return list(self.rng.permutation(pool)[:k]) if pool else []

    def related(self, work_id: str, age: int, k: int) -> list[str]:
        pool = [w for w in self.catalogue.ids_for_age(age) if w != work_id]
        return list(self.rng.permutation(pool)[:k]) if pool else []


class SourcePopularity:
    """Most logged on Open Library, for the age. What the home page shows today."""

    name = "open-library-popularity"

    def __init__(self, catalogue: Catalogue) -> None:
        self.catalogue = catalogue
        self.score = {str(w): float(p) for w, p in catalogue.frame["source_popularity"].items()}

    def _top(self, age: int, exclude: frozenset[str] | set[str], k: int) -> list[str]:
        return _ranked({w: self.score[w] for w in self.catalogue.ids_for_age(age)}, exclude, k)

    def for_profile(self, profile: Profile, k: int) -> list[str]:
        return self._top(profile.age, profile.seen, k)

    def related(self, work_id: str, age: int, k: int) -> list[str]:
        return self._top(age, {work_id}, k)


class CountPopularity(SourcePopularity):
    """Most read by everyone in the training data, for the age: like our anonymous view counts."""

    name = "count-popularity"

    def __init__(self, catalogue: Catalogue, train: pd.DataFrame) -> None:
        super().__init__(catalogue)
        counts = train["work_id"].value_counts()
        self.score = {w: float(counts.get(w, 0)) for w in catalogue.frame.index}


class InterestMatch(CountPopularity):
    """Books sharing the profile's interests and kinds; popularity breaks ties."""

    name = "interest-match"

    def __init__(self, catalogue: Catalogue, train: pd.DataFrame) -> None:
        super().__init__(catalogue, train)
        self.subjects = {
            str(w): {s.lower() for s in subs} for w, subs in catalogue.frame["subjects"].items()
        }
        self.kind = {str(w): str(k) for w, k in catalogue.frame["kind"].items()}
        top = max(self.score.values()) or 1.0
        self.pop = {w: s / top for w, s in self.score.items()}

    def for_profile(self, profile: Profile, k: int) -> list[str]:
        wanted = set(profile.interests)
        scores = {
            w: len(self.subjects[w] & wanted)
            + (0.5 if self.kind[w] in profile.kinds else 0.0)
            + 0.5 * self.pop[w]
            for w in self.catalogue.ids_for_age(profile.age)
        }
        return _ranked(scores, profile.seen, k)


class CoOccurrence(CountPopularity):
    """
    "Opened together", counted across all readers' training books: the same signal our anonymous
    book_pairs table collects. Falls back to popularity when a book has too few pairs.
    """

    name = "co-occurrence"

    def __init__(self, catalogue: Catalogue, train: pd.DataFrame, max_per_reader: int = 50) -> None:
        super().__init__(catalogue, train)
        pairs: defaultdict[str, Counter[str]] = defaultdict(Counter)
        for _, items in train.groupby("user_id")["work_id"]:
            books = list(items)[:max_per_reader]
            for i, a in enumerate(books):
                for b in books[i + 1 :]:
                    pairs[a][b] += 1
                    pairs[b][a] += 1
        self.pairs = pairs
        self.age_ok = {
            str(w): (int(lo), int(hi))
            for w, lo, hi in zip(
                catalogue.frame.index,
                catalogue.frame["age_from"],
                catalogue.frame["age_to"],
                strict=True,
            )
        }

    def related(self, work_id: str, age: int, k: int) -> list[str]:
        together = {
            w: float(n)
            for w, n in self.pairs.get(work_id, Counter()).items()
            if self.age_ok[w][0] <= age <= self.age_ok[w][1]
        }
        picked = _ranked(together, {work_id}, k)
        if len(picked) < k:
            picked += [w for w in self._top(age, {work_id, *picked}, k - len(picked))]
        return picked


def _train_ratings(train: pd.DataFrame) -> pd.DataFrame:
    """Star ratings in the training split only (0 means "to read", not a rating)."""
    rated = train[train["rating"] > 0]
    totals = rated.groupby("work_id")["rating"].agg(ratings_count="count", rating_sum="sum")
    return totals.reset_index()


class PopularityBlend(SourcePopularity):
    """
    R2's production score: Open Library reach, Bayesian average rating and recent activity
    (app/popularity/scoring.py). Ratings come from the training split only, so nothing leaks from
    the test period. There is no BookNearBuy activity offline, so the buzz part is zero here.
    """

    name = "popularity-blend"

    def __init__(self, catalogue: Catalogue, train: pd.DataFrame) -> None:
        super().__init__(catalogue)
        works = catalogue.frame.reset_index()[["work_id", "source_popularity"]]
        empty = pd.DataFrame(columns=["work_id", "day", "activity"])
        scores, _ = compute_scores(works, _train_ratings(train), empty, date.today())
        self.score = dict(zip(scores["work_id"], scores["popularity"], strict=True))


class InterestBlend(PopularityBlend):
    """R2's "Because they like <interest>" shelf: interests and kinds first, then the blend."""

    name = "interest-blend"

    def __init__(self, catalogue: Catalogue, train: pd.DataFrame) -> None:
        super().__init__(catalogue, train)
        self.subjects = {
            str(w): {s.lower() for s in subs} for w, subs in catalogue.frame["subjects"].items()
        }
        self.kind = {str(w): str(k) for w, k in catalogue.frame["kind"].items()}

    def for_profile(self, profile: Profile, k: int) -> list[str]:
        wanted = set(profile.interests)
        scores = {
            w: len(self.subjects[w] & wanted)
            + (0.5 if self.kind[w] in profile.kinds else 0.0)
            + self.score[w]
            for w in self.catalogue.ids_for_age(profile.age)
        }
        return _ranked(scores, profile.seen, k)
