"""
R3: what a book is about, from its embedding.

- Interests by meaning: a book matches "animals" when its embedding is among the books closest to
  a short description of that interest, even if no keyword pattern hits its tags. Measured in
  R3 and NOT used on the website: a manual check found wrong books on the shelves (see
  services/ml/reports/r3-content.md).
- "More like this": the books closest to one book, at the child's age.
- Hybrid: books families opened together first (the anonymous pairs), then "more like this"
  to fill the list when there are too few pairs, instead of plain popularity.
"""

from collections import Counter

import numpy as np
import numpy.typing as npt

from app.content.embed import Matrix
from app.content.similar import title_key
from app.eval.baselines import CoOccurrence
from app.eval.profiles import Profile
from app.models.profile_recommender import INTEREST_KEYS, ProfileRecommender

# What each interest means to a parent, in plain words: embedded once, compared with every book.
INTEREST_DESCRIPTIONS: dict[str, str] = {
    "adventure": "adventure stories: journeys, quests, explorers, pirates, survival",
    "funny": "funny books: humour, jokes, silly stories that make children laugh",
    "mystery": "mysteries: detectives, clues, puzzles, secrets to solve",
    "fantasy": "fantasy: magic, wizards, witches, dragons, fairies, other worlds",
    "animals": "animals and nature: pets, wild animals, jungles, forests, birds",
    "science": "science: experiments, inventions, how things work, technology",
    "space": "space: planets, stars, astronauts, rockets, the solar system",
    "history": "history: the past, famous people, biographies, kings, freedom fighters",
    "mythology": "myths and folk tales: gods, legends, fables, Panchatantra, Jataka tales",
    "sports": "sports: cricket, football, games, athletes, the Olympics",
    "poems": "poems, rhymes and verse for children",
    "comics": "comics and graphic novels, picture stories in panels",
    "olympiads": "exam practice: olympiad preparation, question banks, worksheets",
}
assert tuple(INTEREST_DESCRIPTIONS) == INTEREST_KEYS, "keep in step with interests.py"


def interest_matches(
    book_vectors: Matrix, interest_vectors: Matrix, share: float
) -> npt.NDArray[np.bool_]:
    """
    One row per book, one column per interest: True for the `share` of books closest to the
    interest's description. A share, not a fixed cosine, because cosines from this model sit in a
    narrow band and differ by interest. Books without an embedding (zero rows) never match.
    """
    n = len(book_vectors)
    matches = np.zeros((n, len(interest_vectors)), dtype=bool)
    if share <= 0 or n == 0:
        return matches
    has_vector = np.linalg.norm(book_vectors, axis=1) > 0
    scores = book_vectors @ interest_vectors.T
    take = max(1, int(round(share * int(has_vector.sum()))))
    for column in range(len(interest_vectors)):
        column_scores = np.where(has_vector, scores[:, column], -np.inf)
        matches[np.argsort(-column_scores, kind="stable")[:take], column] = True
    return matches & has_vector[:, None]


class ContentRelated:
    """For the harness: home page from a profile recommender; "related" by embedding."""

    def __init__(
        self,
        name: str,
        base: ProfileRecommender,
        vectors: Matrix,
        titles: list[str],
        pairs: CoOccurrence | None = None,
        author_cap: int = 2,
        fallback: "ContentRelated | None" = None,
    ) -> None:
        """
        vectors and titles in the order of base.ids. With pairs: books opened together first.
        With fallback (R4): its closest books fill what is left, for books these vectors miss.
        """
        self.name = name
        self.base = base
        self.vectors = vectors
        self.title_keys = [title_key(t) for t in titles]
        self.row_of = {w: i for i, w in enumerate(base.ids)}
        self.pairs = pairs
        self.author_cap = author_cap
        self.fallback = fallback

    def for_profile(self, profile: Profile, k: int) -> list[str]:
        return self.base.for_profile(profile, k)

    def more_like(self, work_id: str, age: int, k: int, exclude: set[str]) -> list[str]:
        row = self.row_of.get(work_id)
        if row is None or not self.vectors[row].any():
            return []
        b = self.base
        scores = self.vectors @ self.vectors[row]
        suitable = (b.age_from <= age) & (b.age_to >= age)
        picked: list[str] = []
        per_author: Counter[str] = Counter()
        for other in np.argsort(-np.where(suitable, scores, -np.inf), kind="stable"):
            if not suitable[other]:
                break
            work = b.ids[other]
            author = b.author[other] or work
            if (
                other == row
                or work in exclude
                or self.title_keys[other] == self.title_keys[row]
                or per_author[author] >= self.author_cap
            ):
                continue
            per_author[author] += 1
            picked.append(work)
            if len(picked) == k:
                break
        return picked

    def related(self, work_id: str, age: int, k: int) -> list[str]:
        picked: list[str] = []
        if self.pairs is not None:
            together = self.pairs.pairs.get(work_id, Counter())
            ok = self.pairs.age_ok
            picked = [
                w
                for w, n in together.most_common()
                if n >= 2 and w in ok and ok[w][0] <= age <= ok[w][1]
            ][:k]
        if len(picked) < k:
            picked += self.more_like(work_id, age, k - len(picked), {work_id, *picked})
        if len(picked) < k and self.fallback is not None:
            picked += self.fallback.more_like(work_id, age, k - len(picked), {work_id, *picked})
        return picked
