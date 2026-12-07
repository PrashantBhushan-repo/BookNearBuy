"""
"More like this": for every book, the closest books by embedding (cosine similarity).

Only books whose reading ages overlap are compared, so a picture book never leads to a teen
novel; the API checks the ages again when it serves a list. At most `author_cap` books by one
author, so a long series cannot fill the list. An exact matrix product: 6,500 books need no
approximate index.
"""

import re
from collections import Counter
from dataclasses import dataclass

import numpy as np
import numpy.typing as npt

from app.content.embed import Matrix

NO_MATCH = -2.0  # below any cosine, which lies between -1 and 1


@dataclass(frozen=True)
class Books:
    ids: list[str]
    vectors: Matrix  # one normalised row per book, same order as ids
    age_from: npt.NDArray[np.int64]
    age_to: npt.NDArray[np.int64]
    author: list[str]  # first author, lower case; "" when unknown
    # Normalised title. Another copy of the same book (a duplicate record, or the same NCERT title
    # for another class) is not "more like this", so equal titles are skipped.
    title_key: list[str]


def title_key(title: str) -> str:
    return re.sub(r"\W+", " ", title.casefold()).strip()


def similarity_rows(books: Books, rows: npt.NDArray[np.int64]) -> npt.NDArray[np.float32]:
    """Cosine of each given book with every book; NO_MATCH for itself and for other ages."""
    scores = books.vectors[rows] @ books.vectors.T
    overlap = (books.age_from[rows, None] <= books.age_to[None, :]) & (
        books.age_to[rows, None] >= books.age_from[None, :]
    )
    scores = np.where(overlap, scores, NO_MATCH).astype(np.float32)
    scores[np.arange(len(rows)), rows] = NO_MATCH
    return scores


def capped(
    source: int,
    order: npt.NDArray[np.int64],
    scores: npt.NDArray[np.float32],
    books: Books,
    k: int,
    cap: int,
) -> list[tuple[int, float]]:
    """The first k rows of `order`, at most `cap` per author, none with the source's title."""
    picked: list[tuple[int, float]] = []
    per_author: Counter[str] = Counter()
    for row in order:
        score = float(scores[row])
        if score <= NO_MATCH:
            break
        author = books.author[row] or books.ids[row]
        if per_author[author] >= cap or books.title_key[row] == books.title_key[source]:
            continue
        per_author[author] += 1
        picked.append((int(row), score))
        if len(picked) == k:
            break
    return picked


def top_similar(
    books: Books, k: int = 40, author_cap: int = 2, block: int = 512
) -> dict[str, list[tuple[str, float]]]:
    """For every book, up to k (similar book id, cosine) pairs, best first."""
    result: dict[str, list[tuple[str, float]]] = {}
    n = len(books.ids)
    # Look further than k, because the author cap may skip some.
    depth = min(n, k * 4)
    for start in range(0, n, block):
        rows = np.arange(start, min(n, start + block), dtype=np.int64)
        scores = similarity_rows(books, rows)
        for i, row in enumerate(rows):
            candidates = np.argpartition(-scores[i], depth - 1)[:depth] if depth < n else None
            pool = candidates if candidates is not None else np.arange(n)
            order = pool[np.argsort(-scores[i][pool], kind="stable")].astype(np.int64)
            result[books.ids[row]] = [
                (books.ids[r], s)
                for r, s in capped(int(row), order, scores[i], books, k, author_cap)
            ]
    return result
