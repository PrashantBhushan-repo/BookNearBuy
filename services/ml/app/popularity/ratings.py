"""
Loads rating totals from goodbooks-10k into work_ratings, for the books it shares with our
catalogue: `uv run python -m app.popularity.ratings`. Run once (and again after a catalogue import).

Only each book's count and sum of star ratings are stored. goodbooks' readers are anonymous adults
on a public book site, not BookNearBuy users. Licence: CC BY-SA 4.0 (docs/DATA_SOURCES.md).
"""

import json

import pandas as pd
import psycopg

from app.data import goodbooks
from app.data.build import to_work_interactions
from app.data.catalogue import database_url, load_catalogue

SOURCE = "goodbooks-10k"


def rating_totals(interactions: pd.DataFrame, mapping: pd.DataFrame) -> pd.DataFrame:
    """
    Per work: how many star ratings and their sum. "To read" marks (rating 0) are not ratings. A
    reader who rated two goodbooks entries of the same work counts once, with their best rating.
    """
    per_work = to_work_interactions(interactions, mapping)
    rated = per_work[per_work["rating"] > 0]
    totals = rated.groupby("work_id")["rating"].agg(ratings_count="count", rating_sum="sum")
    return totals.reset_index().astype({"ratings_count": int, "rating_sum": int})


def save_ratings(totals: pd.DataFrame, url: str | None = None, source: str = SOURCE) -> int:
    """Replaces this source's rows in one transaction."""
    with psycopg.connect(url or database_url()) as conn, conn.cursor() as cur:
        cur.execute("delete from work_ratings where source = %s", (source,))
        with cur.copy(
            "copy work_ratings (work_id, source, ratings_count, rating_sum) from stdin"
        ) as copy:
            for work_id, count, total in totals.itertuples(index=False):
                copy.write_row((work_id, source, int(count), int(total)))
    return len(totals)


def main() -> None:
    goodbooks.download()
    catalogue = load_catalogue()
    mapping = goodbooks.match_to_catalogue(goodbooks.load_books(), catalogue)
    totals = rating_totals(goodbooks.load_interactions(), mapping)
    saved = save_ratings(totals)
    summary = {
        "source": SOURCE,
        "works_with_ratings": saved,
        "ratings": int(totals["ratings_count"].sum()),
        "average": round(float(totals["rating_sum"].sum() / totals["ratings_count"].sum()), 3),
    }
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
