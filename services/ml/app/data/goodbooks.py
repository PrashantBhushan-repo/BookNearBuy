"""
goodbooks-10k: 10,000 popular books with about 6 million ratings and "to read" lists from about
53,000 readers on a public book site. Licence: CC BY-SA 4.0 (credited in docs/DATA_SOURCES.md).
Readers are anonymous ids and adults on a public site, not BookNearBuy users or children.
"""

import hashlib
from pathlib import Path

import httpx
import pandas as pd

from app.data.paths import RAW_DIR
from app.data.text import normalise_title, surname, to_isbn13

BASE_URL = "https://raw.githubusercontent.com/zygmuntz/goodbooks-10k/master"
FILES = ("books.csv", "ratings.csv", "to_read.csv")
GOODBOOKS_DIR = RAW_DIR / "goodbooks-10k"


def download(directory: Path = GOODBOOKS_DIR) -> dict[str, str]:
    """Downloads the files once; returns each file's SHA-256 so a run can be traced to its data."""
    directory.mkdir(parents=True, exist_ok=True)
    hashes: dict[str, str] = {}
    with httpx.Client(timeout=120, follow_redirects=True) as client:
        for name in FILES:
            path = directory / name
            if not path.exists():
                response = client.get(f"{BASE_URL}/{name}")
                response.raise_for_status()
                path.write_bytes(response.content)
            hashes[name] = hashlib.sha256(path.read_bytes()).hexdigest()
    return hashes


def load_books(directory: Path = GOODBOOKS_DIR) -> pd.DataFrame:
    books = pd.read_csv(directory / "books.csv", dtype={"isbn": "string"})
    return books[["book_id", "isbn", "authors", "original_title", "title"]]


def load_interactions(directory: Path = GOODBOOKS_DIR) -> pd.DataFrame:
    """Ratings (1 to 5) and "to read" marks as one table: user_id, book_id, rating (0 = to read)."""
    ratings = pd.read_csv(directory / "ratings.csv")
    to_read = pd.read_csv(directory / "to_read.csv").assign(rating=0)
    both = pd.concat([ratings, to_read], ignore_index=True)
    # A rating beats a "to read" mark for the same book.
    both = both.sort_values("rating", ascending=False).drop_duplicates(["user_id", "book_id"])
    return both.reset_index(drop=True)


def match_to_catalogue(books: pd.DataFrame, catalogue: pd.DataFrame) -> pd.DataFrame:
    """
    goodbooks book_id to our work_id: first by ISBN, then by normalised title plus first author's
    surname. Books not in our 6-to-14 catalogue are dropped. Returns book_id, work_id, matched_by.
    """
    isbn_to_work: dict[str, str] = {}
    for work_id, isbns in zip(catalogue["work_id"], catalogue["isbns"], strict=True):
        for isbn in isbns:
            isbn_to_work.setdefault(str(isbn), str(work_id))
    title_to_work: dict[tuple[str, str], str] = {}
    for work_id, title, authors in zip(
        catalogue["work_id"], catalogue["title"], catalogue["author_names"], strict=True
    ):
        title_to_work.setdefault((normalise_title(str(title)), surname(str(authors))), str(work_id))

    rows: list[tuple[int, str, str]] = []
    for book_id, isbn, authors, original, title in books.itertuples(index=False):
        isbn13 = to_isbn13(None if pd.isna(isbn) else str(isbn))
        if isbn13 and isbn13 in isbn_to_work:
            rows.append((int(book_id), isbn_to_work[isbn13], "isbn"))
            continue
        author = surname(str(authors))
        for candidate in (original, title):
            if pd.isna(candidate):
                continue
            work = title_to_work.get((normalise_title(str(candidate)), author))
            if work:
                rows.append((int(book_id), work, "title"))
                break
    mapping = pd.DataFrame(rows, columns=["book_id", "work_id", "matched_by"])
    # Two goodbooks entries for one of our works: keep both mapped, the work id is what counts.
    return mapping
