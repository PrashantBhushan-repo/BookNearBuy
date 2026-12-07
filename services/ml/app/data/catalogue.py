"""A snapshot of our children's catalogue, read from PostgreSQL."""

import os
from pathlib import Path

import pandas as pd
import psycopg

from app.data.paths import REPO_ROOT

CATALOGUE_SQL = """
select w.id::text as work_id, w.title, w.author_names, w.subjects, w.kind,
       w.age_from, w.age_to, w.language, w.school_class, w.source_popularity,
       coalesce(array_remove(array_agg(e.isbn13), null), '{}') as isbns
from works w left join editions e on e.work_id = w.id
group by w.id
"""


def database_url() -> str:
    """DATABASE_URL from the environment, or from the repository's .env file."""
    if url := os.environ.get("DATABASE_URL"):
        return url
    env_file = REPO_ROOT / ".env"
    if env_file.exists():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            if line.startswith("DATABASE_URL="):
                return line.split("=", 1)[1].strip().strip('"')
    raise RuntimeError("DATABASE_URL is not set and .env has none")


def load_catalogue(url: str | None = None) -> pd.DataFrame:
    """One row per work, with its edition ISBNs. Every row is for readers aged 6 to 14."""
    with psycopg.connect(url or database_url()) as conn, conn.cursor() as cur:
        cur.execute(CATALOGUE_SQL)
        columns = [d.name for d in cur.description or []]
        frame = pd.DataFrame(cur.fetchall(), columns=columns)
    return frame


def save(frame: pd.DataFrame, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    frame.to_parquet(path, index=False)
