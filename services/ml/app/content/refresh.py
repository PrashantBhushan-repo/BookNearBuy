"""
Keeps book embeddings and "more like this" lists up to date in PostgreSQL. Run by a worker job
(POST /content/refresh), never during a user request.

1. Embed only books that are new or whose text (or the model) changed, by comparing hashes.
2. Recompute every book's similar list from all embeddings and replace `work_similar` in one
   transaction, so the API never reads a half-written table.
Hidden books are not in the catalogue we load, so they are never embedded nor listed.
"""

import time
from collections.abc import Callable
from dataclasses import dataclass

import numpy as np
import pandas as pd
import psycopg

from app.content.also_read import also_read_lists, goodbooks_reads, read_together, save_also_read
from app.content.embed import Encoder, Matrix, book_text, text_hash
from app.content.similar import Books, title_key, top_similar
from app.data.catalogue import database_url, load_catalogue

SIMILAR_PER_BOOK = 40
EMBED_BATCH = 256


@dataclass(frozen=True)
class RefreshResult:
    books: int
    embedded: int
    similar_rows: int
    also_read_rows: int
    seconds: float


def texts_of(catalogue: pd.DataFrame) -> list[str]:
    subtitles = catalogue["subtitle"] if "subtitle" in catalogue else [None] * len(catalogue)
    return [
        book_text(
            str(title),
            None if subtitle is None or pd.isna(subtitle) else str(subtitle),
            str(authors or ""),
            str(kind),
            [str(s) for s in subjects],
        )
        for title, subtitle, authors, kind, subjects in zip(
            catalogue["title"],
            subtitles,
            catalogue["author_names"],
            catalogue["kind"],
            catalogue["subjects"],
            strict=True,
        )
    ]


def to_vector_literal(row: Matrix) -> str:
    """pgvector's text form: [0.1,0.2,...]."""
    return "[" + ",".join(f"{x:.6f}" for x in row.tolist()) + "]"


def from_vector_literal(text: str) -> Matrix:
    return np.array(text.strip("[]").split(","), dtype=np.float32)


def stored_hashes(conn: psycopg.Connection) -> dict[str, str]:
    with conn.cursor() as cur:
        cur.execute("select work_id::text, text_hash from work_embeddings")
        return {str(w): str(h) for w, h in cur.fetchall()}


def save_embeddings(
    conn: psycopg.Connection, model: str, ids: list[str], hashes: list[str], vectors: Matrix
) -> None:
    with conn.cursor() as cur:
        cur.executemany(
            """
            insert into work_embeddings (work_id, model, text_hash, embedding, updated_at)
            values (%s::uuid, %s, %s, %s::vector, now())
            on conflict (work_id) do update
              set model = excluded.model, text_hash = excluded.text_hash,
                  embedding = excluded.embedding, updated_at = now()
            """,
            [
                (w, model, h, to_vector_literal(v))
                for w, h, v in zip(ids, hashes, vectors, strict=True)
            ],
        )


def load_vectors(conn: psycopg.Connection, ids: list[str], dimensions: int) -> Matrix:
    """Embeddings in the order of `ids`; a zero row for a book without one (matches nothing)."""
    with conn.cursor() as cur:
        cur.execute(
            "select work_id::text, embedding::text from work_embeddings where work_id = any(%s)",
            (ids,),
        )
        found = {str(w): from_vector_literal(str(v)) for w, v in cur.fetchall()}
    out = np.zeros((len(ids), dimensions), dtype=np.float32)
    for row, work in enumerate(ids):
        if work in found:
            out[row] = found[work]
    return out


def books_of(catalogue: pd.DataFrame, vectors: Matrix) -> Books:
    return Books(
        ids=[str(w) for w in catalogue["work_id"]],
        vectors=vectors,
        age_from=catalogue["age_from"].to_numpy(dtype=np.int64),
        age_to=catalogue["age_to"].to_numpy(dtype=np.int64),
        author=[str(a or "").split(",")[0].strip().lower() for a in catalogue["author_names"]],
        title_key=[title_key(str(t)) for t in catalogue["title"]],
    )


def save_similar(conn: psycopg.Connection, similar: dict[str, list[tuple[str, float]]]) -> int:
    rows = 0
    with conn.cursor() as cur:
        cur.execute("delete from work_similar")
        with cur.copy("copy work_similar (work_id, similar_id, rank, score) from stdin") as copy:
            for work, pairs in similar.items():
                for rank, (other, score) in enumerate(pairs, start=1):
                    copy.write_row((work, other, rank, round(score, 4)))
                    rows += 1
    return rows


def refresh(
    encoder: Encoder,
    *,
    url: str | None = None,
    load: Callable[[str], pd.DataFrame] = load_catalogue,
    reads: Callable[[], pd.DataFrame | None] = goodbooks_reads,
) -> RefreshResult:
    started = time.monotonic()
    db = url or database_url()
    catalogue = load(db).reset_index(drop=True)
    ids = [str(w) for w in catalogue["work_id"]]
    texts = texts_of(catalogue)
    hashes = [text_hash(t, encoder.name) for t in texts]

    with psycopg.connect(db) as conn:
        known = stored_hashes(conn)
        todo = [i for i, (w, h) in enumerate(zip(ids, hashes, strict=True)) if known.get(w) != h]
        for start in range(0, len(todo), EMBED_BATCH):
            batch = todo[start : start + EMBED_BATCH]
            vectors = encoder.encode([texts[i] for i in batch])
            save_embeddings(
                conn, encoder.name, [ids[i] for i in batch], [hashes[i] for i in batch], vectors
            )
            conn.commit()

        books = books_of(catalogue, load_vectors(conn, ids, encoder.dimensions))
        similar = top_similar(books, k=SIMILAR_PER_BOOK)
        # R4: "readers of this also read", only where the goodbooks data was built.
        public_reads = reads()
        also_read = {}
        if public_reads is not None:
            also_read = also_read_lists(*read_together(public_reads), catalogue)
        # One transaction: readers see the old lists until the new ones are complete.
        with conn.transaction():
            rows = save_similar(conn, similar)
            also_rows = save_also_read(conn, also_read) if public_reads is not None else 0

    return RefreshResult(len(ids), len(todo), rows, also_rows, round(time.monotonic() - started, 2))
