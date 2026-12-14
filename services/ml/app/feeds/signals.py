"""
The "reads" signal for production: anonymous view counts, anonymous trips to a shop or library
(R8), plus the goodbooks prior if present. Every part is a total per book and day; nothing here
says who did anything (DPDP Act section 9(3)).
"""

import pandas as pd
import psycopg

from app.data.paths import PROCESSED_DIR

# A view this many days ago counts half as much as one today.
HALF_LIFE_DAYS = 14

# A family pressing "Directions" or "Go to seller" (N7) wanted the book enough to go and get it:
# the strongest signal we have, so one counts as this many views. Kept modest, because books
# already near families get these clicks more easily (see LEARNINGS, R8 feedback loop).
OUTBOUND_WEIGHT = 3.0

VIEWS_SQL = """
select work_id::text as work_id,
       sum((views + 2 * search_clicks) * power(0.5, (current_date - day) / %s::float)) as reads
from book_daily_stats
where day > current_date - 180
group by work_id
"""

OUTBOUND_SQL = """
select e.work_id::text as work_id,
       sum(o.clicks * power(0.5, (current_date - o.day) / %s::float)) as trips
from outbound_daily o
join editions e on e.id = o.edition_id
where o.day > current_date - 180
group by e.work_id
"""


def _series(url: str, query: str) -> pd.Series:
    with psycopg.connect(url) as conn, conn.cursor() as cur:
        cur.execute(query, (HALF_LIFE_DAYS,))
        rows = cur.fetchall()
    return pd.Series({str(w): float(r) for w, r in rows}, dtype=float)


def anonymous_reads(url: str) -> pd.Series:
    """Recent anonymous views and search clicks per book, newer ones weighted more."""
    return _series(url, VIEWS_SQL)


def outbound_trips(url: str) -> pd.Series:
    """Recent Directions and Go to seller clicks per book (all editions), newer weighted more."""
    return _series(url, OUTBOUND_SQL)


def goodbooks_reads() -> pd.Series:
    """Readers per book in the R1 training data, if it has been built on this machine."""
    path = PROCESSED_DIR / "r1" / "train.parquet"
    if not path.exists():
        return pd.Series(dtype=float)
    return pd.read_parquet(path)["work_id"].value_counts().astype(float)


def combined_reads(url: str) -> pd.Series:
    """All are counts of people wanting a book, so they add up; a trip counts as several views."""
    return (
        anonymous_reads(url)
        .add(OUTBOUND_WEIGHT * outbound_trips(url), fill_value=0.0)
        .add(goodbooks_reads(), fill_value=0.0)
    )
