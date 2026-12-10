"""
R4: "readers of this also read", item-to-item collaborative filtering from public reading lists.

Two books are related when many of the same readers read both. The counts come from goodbooks-10k
(public, anonymous adult readers, CC BY-SA 4.0), aggregated over everyone: no person's list is
kept or shown, and nothing about BookNearBuy users is used here. Our own anonymous "opened
together" counts are added by the API at read time, ahead of these.

R4 also measured ALS (app/models/als.py) for this; plain counts were more accurate, so they ship.
"""

from collections import Counter

import numpy as np
import pandas as pd
import psycopg
import scipy.sparse as sp

from app.content.similar import title_key
from app.data.paths import PROCESSED_DIR

GOODBOOKS_DIR = PROCESSED_DIR / "r1"
# Only a reader's first books count, as in the R1 evaluation: one reader with 2,000 books would
# otherwise make everything look related to everything.
MAX_PER_READER = 50
MIN_TOGETHER = 2
LIST_SIZE = 40


def goodbooks_reads() -> pd.DataFrame | None:
    """All matched goodbooks reads (train, validation and test), or None if not built here."""
    parts = [GOODBOOKS_DIR / f"{name}.parquet" for name in ("train", "val", "test")]
    if not all(p.exists() for p in parts):
        return None
    return pd.concat([pd.read_parquet(p, columns=["user_id", "work_id"]) for p in parts])


def read_together(reads: pd.DataFrame) -> tuple[list[str], sp.csr_matrix]:
    """Book ids, and how many readers read each pair of books (diagonal cleared)."""
    reads = reads.drop_duplicates().groupby("user_id", sort=False).head(MAX_PER_READER)
    users = pd.Index(reads["user_id"].unique())
    works = pd.Index(reads["work_id"].astype(str).unique())
    matrix = sp.csr_matrix(
        (
            np.ones(len(reads), dtype=np.int32),
            (users.get_indexer(reads["user_id"]), works.get_indexer(reads["work_id"].astype(str))),
        ),
        shape=(len(users), len(works)),
    )
    together = (matrix.T @ matrix).tocsr()
    together.setdiag(0)
    together.eliminate_zeros()
    return [str(w) for w in works], together


def also_read_lists(
    ids: list[str], together: sp.csr_matrix, catalogue: pd.DataFrame, cap: int = 2
) -> dict[str, list[tuple[str, int]]]:
    """
    For each book in the catalogue: books read together at least MIN_TOGETHER times, most first,
    only with overlapping reading ages, at most `cap` per author (the book's own author counts),
    and never another copy of the same title. Hidden books are not in the catalogue.
    """
    frame = catalogue.set_index("work_id")
    known = {str(w) for w in frame.index}
    age = {
        str(w): (int(a), int(b))
        for w, a, b in zip(frame.index, frame["age_from"], frame["age_to"], strict=True)
    }
    author = {
        str(w): str(a or "").split(",")[0].strip().lower() for w, a in frame["author_names"].items()
    }
    title = {str(w): title_key(str(t)) for w, t in frame["title"].items()}

    lists: dict[str, list[tuple[str, int]]] = {}
    for row, work in enumerate(ids):
        if work not in known:
            continue
        start, end = together.indptr[row], together.indptr[row + 1]
        counts = together.data[start:end]
        others = together.indices[start:end]
        lo, hi = age[work]
        per_author: Counter[str] = Counter({author[work] or work: 1})
        picked: list[tuple[str, int]] = []
        for position in np.argsort(-counts, kind="stable"):
            n = int(counts[position])
            if n < MIN_TOGETHER:
                break
            other = ids[others[position]]
            if other not in known or title[other] == title[work]:
                continue
            other_lo, other_hi = age[other]
            if other_lo > hi or other_hi < lo:
                continue
            key = author[other] or other
            if per_author[key] >= cap:
                continue
            per_author[key] += 1
            picked.append((other, n))
            if len(picked) == LIST_SIZE:
                break
        if picked:
            lists[work] = picked
    return lists


def save_also_read(conn: psycopg.Connection, lists: dict[str, list[tuple[str, int]]]) -> int:
    """Replaces the whole table; the caller runs this inside a transaction."""
    rows = 0
    with conn.cursor() as cur:
        cur.execute("delete from work_also_read")
        with cur.copy("copy work_also_read (work_id, other_id, rank, together) from stdin") as copy:
            for work, pairs in lists.items():
                for rank, (other, n) in enumerate(pairs, start=1):
                    copy.write_row((work, other, rank, n))
                    rows += 1
    return rows
