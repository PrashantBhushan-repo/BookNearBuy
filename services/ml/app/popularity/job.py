"""
The hourly popularity job: read works, ratings and anonymous daily counts from PostgreSQL, compute
scores, and replace the work_scores table in one transaction. Readers keep seeing the previous
scores until the new ones are committed.

Run it by hand with `uv run python -m app.popularity.job`. In production the worker triggers it
through `POST /jobs/popularity`; it never runs inside a user request.
"""

import json
import time
from datetime import UTC, date, datetime
from typing import TypedDict

import pandas as pd
import psycopg

from app.data.catalogue import database_url
from app.popularity.scoring import MODEL_VERSION, WEIGHTS, Weights, compute_scores

WORKS_SQL = "select id::text as work_id, source_popularity from works"
RATINGS_SQL = """
select work_id::text, ratings_count, rating_sum from work_ratings
"""
DAILY_SQL = """
select work_id::text, day, views + 2 * search_clicks as activity
from book_daily_stats
where day > current_date - %(days)s::int
"""


class JobResult(TypedDict):
    rows: int
    model_version: str
    prior_mean: float
    prior_weight: float
    took_ms: int


def _frame(cur: psycopg.Cursor[tuple[object, ...]], query: str, **params: object) -> pd.DataFrame:
    cur.execute(query, params)
    columns = [d.name for d in cur.description or []]
    return pd.DataFrame(cur.fetchall(), columns=columns)


def run_popularity_job(url: str | None = None, weights: Weights = WEIGHTS) -> JobResult:
    started = time.monotonic()
    with psycopg.connect(url or database_url()) as conn, conn.cursor() as cur:
        cur.execute("select current_date")
        row = cur.fetchone()
        today = row[0] if row and isinstance(row[0], date) else datetime.now(UTC).date()
        works = _frame(cur, WORKS_SQL)
        ratings = _frame(cur, RATINGS_SQL)
        daily = _frame(cur, DAILY_SQL, days=weights.window_days)
        scores, (mean, weight) = compute_scores(works, ratings, daily, today, weights)

        computed_at = datetime.now(UTC)
        cur.execute("delete from work_scores")
        with cur.copy(
            "copy work_scores (work_id, bayes_rating, trending, popularity, model_version, "
            "computed_at) from stdin"
        ) as copy:
            for work_id, bayes, trend, popularity in scores.itertuples(index=False):
                copy.write_row(
                    (
                        work_id,
                        float(bayes),
                        float(trend),
                        float(popularity),
                        MODEL_VERSION,
                        computed_at,
                    )
                )
        # Leaving the `with` block commits: the swap is all or nothing.

    return JobResult(
        rows=len(scores),
        model_version=MODEL_VERSION,
        prior_mean=round(mean, 4),
        prior_weight=round(weight, 2),
        took_ms=int((time.monotonic() - started) * 1000),
    )


if __name__ == "__main__":
    print(json.dumps(run_popularity_job(), indent=2))
