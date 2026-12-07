"""R3: book text, embeddings, similar lists, and the refresh job against a real PostgreSQL."""

import subprocess
from collections.abc import Iterator
from pathlib import Path

import numpy as np
import psycopg
import pytest

from app.content.embed import HashingEncoder, book_text, text_hash
from app.content.refresh import from_vector_literal, refresh, to_vector_literal
from app.content.similar import Books, title_key, top_similar
from app.data.catalogue import load_catalogue
from app.data.paths import REPO_ROOT

TEST_IMAGE = "booknearbuy-postgres:16-test"
MIGRATIONS = REPO_ROOT / "packages" / "server" / "drizzle"


def test_book_text_reads_like_a_short_description() -> None:
    text = book_text("Matilda", None, "Roald Dahl", "picture-book", ["Schools", " ", "Magic"])
    assert text == "Matilda. by Roald Dahl. picture book. about Schools, Magic"


def test_hash_changes_with_the_text_or_the_model() -> None:
    assert text_hash("a", "m1") == text_hash("a", "m1")
    assert text_hash("a", "m1") != text_hash("b", "m1")
    assert text_hash("a", "m1") != text_hash("a", "m2")


def test_vectors_survive_the_trip_through_pgvector_text() -> None:
    row = HashingEncoder(8).encode(["tigers in the forest"])[0]
    assert np.allclose(from_vector_literal(to_vector_literal(row)), row, atol=1e-6)


def books(texts: list[str], ages: list[tuple[int, int]], authors: list[str]) -> Books:
    return Books(
        ids=[f"b{i}" for i in range(len(texts))],
        vectors=HashingEncoder(64).encode(texts),
        age_from=np.array([a for a, _ in ages], dtype=np.int64),
        age_to=np.array([b for _, b in ages], dtype=np.int64),
        author=authors,
        title_key=[title_key(t) for t in texts],
    )


def test_similar_books_share_words_overlap_in_age_and_cap_each_author() -> None:
    catalogue = books(
        [
            "tigers in the jungle animals",  # b0
            "tigers and leopards animals",  # b1: like b0
            "tigers of india animals",  # b2: like b0, same author as b1
            "tigers at night animals",  # b3: like b0, same author as b1
            "tigers grown up animals",  # b4: like b0 but for ages 12 to 14 only
            "algebra for class nine",  # b5: unlike b0
        ],
        [(6, 9), (7, 10), (6, 8), (8, 11), (12, 14), (6, 9)],
        ["a", "b", "b", "b", "c", "d"],
    )
    similar = top_similar(catalogue, k=10, author_cap=2)
    found = [w for w, _ in similar["b0"]]
    assert "b0" not in found  # never itself
    assert "b4" not in found  # ages do not overlap
    assert sum(w in found for w in ("b1", "b2", "b3")) == 2  # at most 2 by author b
    assert found[-1] == "b5"  # least alike comes last
    scores = [s for _, s in similar["b0"]]
    assert scores == sorted(scores, reverse=True)


def test_another_copy_of_the_same_title_is_not_more_like_this() -> None:
    catalogue = books(
        ["Charlotte's Web", "charlotte’s  web", "Diary of a Spider web"],
        [(8, 12)] * 3,
        ["a", "b", "c"],
    )
    assert [w for w, _ in top_similar(catalogue)["b0"]] == ["b2"]


# ---------------------------------------------------------------------------------------------
# Against PostgreSQL with our migrations, like the TypeScript tests.


def image_available() -> bool:
    result = subprocess.run(
        ["docker", "image", "inspect", TEST_IMAGE], capture_output=True, check=False
    )
    return result.returncode == 0


def apply_migrations(url: str) -> None:
    with psycopg.connect(url, autocommit=True) as conn:
        for path in sorted(Path(MIGRATIONS).glob("*.sql")):
            for statement in path.read_text(encoding="utf-8").split("--> statement-breakpoint"):
                if statement.strip():
                    conn.execute(statement.encode())


@pytest.fixture(scope="module")
def database() -> Iterator[str]:
    if not image_available():
        pytest.skip(
            f"Docker image {TEST_IMAGE} not built (docker build -t {TEST_IMAGE} infra/postgres)"
        )
    from testcontainers.community.postgres import PostgresContainer

    with PostgresContainer(TEST_IMAGE, driver=None) as container:
        url = container.get_connection_url()
        apply_migrations(url)
        yield url


def add_book(url: str, ref: str, title: str, ages: tuple[int, int], subjects: list[str]) -> str:
    with psycopg.connect(url) as conn:
        row = conn.execute(
            """
            insert into works (slug, title, kind, age_from, age_to, age_source, language,
                               subjects, author_names, source, source_ref, fetched_at)
            values (%s, %s, 'fiction', %s, %s, 'rule', 'en', %s, %s, 'test', %s, now())
            returning id::text
            """,
            (ref, title, ages[0], ages[1], subjects, f"Author {ref}", ref),
        ).fetchone()
    assert row is not None
    return str(row[0])


def test_refresh_embeds_only_what_changed_and_lists_similar_books(database: str) -> None:
    url = database
    tiger = add_book(url, "t1", "The Tiger", (6, 9), ["Tigers", "Animals"])
    leopard = add_book(url, "t2", "The Leopard", (7, 10), ["Leopards", "Animals"])
    add_book(url, "t3", "Sums", (6, 9), ["Arithmetic"])
    hidden = add_book(url, "t4", "Tiger Grown Up", (6, 9), ["Tigers", "Animals"])
    with psycopg.connect(url) as conn:
        conn.execute("update works set hidden_at = now() where id = %s", (hidden,))

    encoder = HashingEncoder()
    first = refresh(encoder, url=url, load=load_catalogue)
    assert (first.books, first.embedded) == (3, 3)
    assert refresh(encoder, url=url, load=load_catalogue).embedded == 0

    with psycopg.connect(url) as conn:
        conn.execute("update works set title = 'The Tiger Who Came' where id = %s", (tiger,))
    assert refresh(encoder, url=url, load=load_catalogue).embedded == 1

    with psycopg.connect(url) as conn:
        ranked = conn.execute(
            "select similar_id::text from work_similar where work_id = %s order by rank",
            (tiger,),
        ).fetchall()
        hidden_rows = conn.execute(
            "select count(*) from work_similar where work_id = %s or similar_id = %s",
            (hidden, hidden),
        ).fetchone()
    assert ranked[0][0] == leopard  # the other animal book first
    assert hidden_rows == (0,)
