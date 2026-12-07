"""Small text helpers for matching books across datasets."""

import re
import unicodedata

_SERIES = re.compile(r"\s*\((?:[^()]*#\s*\d+[^()]*)\)\s*$")


def to_isbn13(raw: str | None) -> str | None:
    """Any ISBN (10 or 13 digits) to a checked ISBN-13, or None; same rules as the TypeScript side."""
    if not raw:
        return None
    isbn = re.sub(r"[\s-]", "", str(raw)).upper()
    if re.fullmatch(r"97[89]\d{10}", isbn):
        return isbn if _check13(isbn[:12]) == int(isbn[12]) else None
    # goodbooks-10k stores ISBN-10s as numbers, so leading zeros may be missing.
    if re.fullmatch(r"\d{8,9}[\dX]", isbn):
        isbn = isbn.zfill(10)
        total = sum((10 if c == "X" else int(c)) * (10 - i) for i, c in enumerate(isbn))
        if total % 11 != 0:
            return None
        first12 = "978" + isbn[:9]
        return first12 + str(_check13(first12))
    return None


def _check13(first12: str) -> int:
    total = sum(int(d) * (3 if i % 2 else 1) for i, d in enumerate(first12))
    return (10 - total % 10) % 10


def normalise_title(title: str) -> str:
    """'Matilda (Roald Dahl #3)' and 'MATILDA' both become 'matilda'."""
    title = _SERIES.sub("", title)
    title = unicodedata.normalize("NFKD", title).encode("ascii", "ignore").decode()
    title = re.sub(r"^(the|a|an)\s+", "", title.lower())
    return re.sub(r"[^a-z0-9]+", " ", title).strip()


def surname(author: str) -> str:
    """Last word of the first author, lower case: 'J.K. Rowling, Mary GrandPré' gives 'rowling'."""
    first = author.split(",")[0].strip()
    words = re.sub(
        r"[^a-z\s]",
        " ",
        unicodedata.normalize("NFKD", first).encode("ascii", "ignore").decode().lower(),
    ).split()
    return words[-1] if words else ""
