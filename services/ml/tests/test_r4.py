"""R4: "readers of this also read" from public, anonymous reading lists."""

import pandas as pd
import psycopg

from app.content.also_read import also_read_lists, read_together
from app.content.embed import HashingEncoder
from app.content.refresh import refresh
from app.data.catalogue import load_catalogue
from tests.conftest import add_book


def reads_of(lists: dict[str, list[str]]) -> pd.DataFrame:
    """Reader -> books, as goodbooks_reads() returns them."""
    rows = [(user, work) for user, works in lists.items() for work in works]
    return pd.DataFrame(rows, columns=["user_id", "work_id"])


def catalogue_of(rows: list[tuple[str, str, str, int, int]]) -> pd.DataFrame:
    return pd.DataFrame(rows, columns=["work_id", "title", "author_names", "age_from", "age_to"])


def test_counts_readers_who_read_both_books() -> None:
    ids, together = read_together(
        reads_of({"u1": ["a", "b", "c"], "u2": ["a", "b"], "u3": ["a", "b", "a"]})
    )
    at = {w: i for i, w in enumerate(ids)}
    assert together[at["a"], at["b"]] == 3  # the repeated "a" of u3 counts once
    assert together[at["a"], at["c"]] == 1
    assert together[at["a"], at["a"]] == 0  # a book is not related to itself


def test_lists_need_two_readers_overlapping_ages_and_cap_each_author() -> None:
    everyone = ["seed", "same-author-1", "same-author-2", "teen", "copy", "other", "once"]
    reads = {f"u{i}": everyone[:-1] for i in range(3)} | {"u9": ["seed", "once"]}
    catalogue = catalogue_of(
        [
            ("seed", "The Seed", "Ann", 7, 10),
            ("same-author-1", "Seed Two", "Ann", 7, 10),
            ("same-author-2", "Seed Three", "Ann", 7, 10),
            ("teen", "Teen Novel", "Bea", 12, 14),
            ("copy", "THE SEED!", "Cy", 7, 10),
            ("other", "Other Book", "Di", 8, 11),
            ("once", "Read Once", "Ed", 7, 10),
        ]
    )
    lists = also_read_lists(*read_together(reads_of(reads)), catalogue)

    picked = [work for work, _ in lists["seed"]]
    # Ann wrote the seed, so one more Ann book; no teen novel, no other copy, nothing read once.
    assert picked == ["same-author-1", "other"]
    assert lists["seed"][0][1] == 3


def test_books_outside_the_catalogue_are_left_out() -> None:
    reads = {"u1": ["a", "gone"], "u2": ["a", "gone"]}
    catalogue = catalogue_of([("a", "A", "Ann", 7, 10)])
    assert also_read_lists(*read_together(reads_of(reads)), catalogue) == {}


def test_refresh_saves_also_read_lists(database: str) -> None:
    url = database
    first = add_book(url, "r4a", "Owl Babies", (6, 8), ["Owls"])
    second = add_book(url, "r4b", "The Gruffalo", (6, 8), ["Mice"])
    reads = reads_of({"u1": [first, second], "u2": [first, second]})

    result = refresh(HashingEncoder(), url=url, load=load_catalogue, reads=lambda: reads)

    assert result.also_read_rows == 2
    with psycopg.connect(url) as conn:
        rows = conn.execute(
            "select other_id::text, rank, together from work_also_read where work_id = %s",
            (first,),
        ).fetchall()
    assert rows == [(second, 1, 2)]
