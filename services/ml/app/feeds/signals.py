"""The "reads" signal for production: anonymous view counts, plus the goodbooks prior if present."""

import pandas as pd
import psycopg

from app.data.paths import PROCESSED_DIR

# A view this many days ago counts half as much as one today.
HALF_LIFE_DAYS = 14

VIEWS_SQL = """
select work_id::text as work_id,
       sum((views + 2 * search_clicks) * power(0.5, (current_date - day) / %s::float)) as reads
from book_daily_stats
where day > current_date - 180
group by work_id
"""


def anonymous_reads(url: str) -> pd.Series:
    """Recent anonymous views and search clicks per book, newer ones weighted more."""
    with psycopg.connect(url) as conn, conn.cursor() as cur:
        cur.execute(VIEWS_SQL, (HALF_LIFE_DAYS,))
        rows = cur.fetchall()
    return pd.Series({str(w): float(r) for w, r in rows}, dtype=float)


def goodbooks_reads() -> pd.Series:
    """Readers per book in the R1 training data, if it has been built on this machine."""
    path = PROCESSED_DIR / "r1" / "train.parquet"
    if not path.exists():
        return pd.Series(dtype=float)
    return pd.read_parquet(path)["work_id"].value_counts().astype(float)


def combined_reads(url: str) -> pd.Series:
    """Both are counts of people reading a book, so they add up."""
    return anonymous_reads(url).add(goodbooks_reads(), fill_value=0.0)
