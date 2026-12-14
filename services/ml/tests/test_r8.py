"""R8: trips to a shop or library (N7's anonymous totals) count towards a book's popularity."""

import psycopg
import pytest

from app.feeds.signals import OUTBOUND_WEIGHT, anonymous_reads, combined_reads, outbound_trips
from tests.conftest import add_book


def _edition(url: str, work_id: str, isbn: str) -> str:
    with psycopg.connect(url) as conn:
        row = conn.execute(
            "insert into editions (work_id, isbn13, language, source, source_ref, fetched_at) "
            "values (%s, %s, 'en', 'test', %s, now()) returning id::text",
            (work_id, isbn, isbn),
        ).fetchone()
    assert row is not None
    return str(row[0])


def _place(url: str) -> str:
    with psycopg.connect(url) as conn:
        row = conn.execute(
            "insert into providers (slug, name, kind, source, source_ref) "
            "values ('lamp', 'Lamplight Library', 'library', 'test', 'p/1') returning id::text"
        ).fetchone()
    assert row is not None
    return str(row[0])


def test_trips_count_as_several_views_and_fade_with_time(database: str) -> None:
    book = add_book(database, "r8-a", "Matilda", (8, 12), [])
    other = add_book(database, "r8-b", "The BFG", (8, 12), [])
    first = _edition(database, book, "9780141365466")
    second = _edition(database, book, "9780141365473")
    place = _place(database)
    with psycopg.connect(database) as conn:
        conn.execute(
            "insert into outbound_daily (day, provider_id, edition_id, action, clicks) values "
            "(current_date, %s, %s, 'directions', 2), "
            "(current_date, %s, %s, 'website', 1), "  # two editions of one book add up
            "(current_date - 14, %s, %s, 'directions', 4), "  # a half-life ago: worth half
            "(current_date - 400, %s, %s, 'directions', 99)",  # outside the window
            (place, first, place, second, place, first, place, first),
        )
        conn.execute(
            "insert into book_daily_stats (work_id, day, views, search_clicks) "
            "values (%s, current_date, 5, 0)",
            (other,),
        )

    trips = outbound_trips(database)
    assert trips[book] == pytest.approx(2 + 1 + 4 * 0.5)
    assert other not in trips.index

    reads = combined_reads(database)
    assert reads[book] == pytest.approx(OUTBOUND_WEIGHT * 5)
    assert reads[other] == pytest.approx(anonymous_reads(database)[other])
