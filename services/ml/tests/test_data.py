import pandas as pd

from app.data.goodbooks import match_to_catalogue
from app.data.split import split_per_user
from app.data.text import normalise_title, surname, to_isbn13


def test_isbn_matches_the_typescript_rules() -> None:
    assert to_isbn13("978-0-14-136546-6") == "9780141365466"
    assert to_isbn13("0141385294") == "9780141385297"
    # goodbooks-10k stores ISBN-10s as numbers: a lost leading zero is put back.
    assert to_isbn13("141385294") == "9780141385297"
    assert to_isbn13("080442957X") == "9780804429573"
    assert to_isbn13("9780141365467") is None
    assert to_isbn13(None) is None


def test_titles_and_authors_are_compared_loosely() -> None:
    assert normalise_title("Matilda (Roald Dahl #3)") == "matilda"
    assert normalise_title("The BFG") == normalise_title("BFG")
    assert surname("J.K. Rowling, Mary GrandPré") == "rowling"


def test_goodbooks_books_are_matched_by_isbn_then_title() -> None:
    catalogue = pd.DataFrame(
        {
            "work_id": ["w-matilda", "w-bfg"],
            "title": ["Matilda", "The BFG"],
            "author_names": ["Roald Dahl", "Roald Dahl"],
            "isbns": [["9780141365466"], []],
        }
    )
    books = pd.DataFrame(
        {
            "book_id": [1, 2, 3],
            "isbn": ["0141365463", "999", "123"],
            "authors": ["Roald Dahl", "Roald Dahl, Quentin Blake", "Somebody Else"],
            "original_title": ["Matilda", "The BFG", "Matilda"],
            "title": ["Matilda", "The BFG (Puffin)", "Matilda"],
        }
    )
    mapping = match_to_catalogue(books, catalogue)
    assert mapping.to_dict("records") == [
        {"book_id": 1, "work_id": "w-matilda", "matched_by": "isbn"},
        {"book_id": 2, "work_id": "w-bfg", "matched_by": "title"},
    ]


def _interactions() -> pd.DataFrame:
    rows = [(user, f"w{i}", 4) for user in range(1, 21) for i in range(user % 7 + 3)]
    return pd.DataFrame(rows, columns=["user_id", "work_id", "rating"])


def test_split_is_repeatable_and_never_leaks() -> None:
    first = split_per_user(_interactions(), seed=3)
    again = split_per_user(_interactions(), seed=3)
    for name in ("train", "val", "test"):
        pd.testing.assert_frame_equal(first[name], again[name])

    keys = {name: set(zip(f["user_id"], f["work_id"], strict=True)) for name, f in first.items()}
    assert not keys["train"] & keys["test"]
    assert not keys["train"] & keys["val"]
    assert not keys["val"] & keys["test"]


def test_split_keeps_readers_with_enough_books_and_gives_each_a_test_book() -> None:
    parts = split_per_user(_interactions(), min_items=5)
    kept = set(parts["train"]["user_id"]) | set(parts["test"]["user_id"])
    counts = _interactions().groupby("user_id").size()
    assert kept == set(counts[counts >= 5].index)
    assert set(parts["test"]["user_id"]) == kept
