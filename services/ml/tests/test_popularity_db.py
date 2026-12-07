"""
The popularity job against a real PostgreSQL built from the project's image and migrations,
the same way the TypeScript tests do it. Needs Docker; skipped when Docker is not running.
"""

import shutil
import subprocess
from collections.abc import Iterator
from pathlib import Path

import psycopg
import pytest

from app.data.paths import REPO_ROOT
from app.popularity.job import run_popularity_job
from app.popularity.ratings import save_ratings
from app.popularity.scoring import MODEL_VERSION

IMAGE = "booknearbuy-postgres:16-test"
MIGRATIONS = REPO_ROOT / "packages" / "server" / "drizzle"


def _docker_ready() -> bool:
    if not shutil.which("docker"):
        return False
    return subprocess.run(["docker", "info"], capture_output=True).returncode == 0


pytestmark = pytest.mark.skipif(not _docker_ready(), reason="Docker is not running")


def _ensure_image() -> None:
    found = subprocess.run(["docker", "image", "inspect", IMAGE], capture_output=True)
    if found.returncode != 0:
        subprocess.run(
            ["docker", "build", "--tag", IMAGE, str(REPO_ROOT / "infra" / "postgres")], check=True
        )


def _apply_migrations(url: str) -> None:
    with psycopg.connect(url, autocommit=True) as conn:
        for path in sorted(Path(MIGRATIONS).glob("*.sql")):
            for statement in path.read_text(encoding="utf-8").split("--> statement-breakpoint"):
                if statement.strip():
                    conn.execute(statement)


@pytest.fixture(scope="module")
def database_url() -> Iterator[str]:
    from testcontainers.community.postgres import PostgresContainer

    _ensure_image()
    with PostgresContainer(IMAGE, driver=None) as postgres:
        url = postgres.get_connection_url()
        _apply_migrations(url)
        yield url


def _add_work(cur: psycopg.Cursor[tuple[object, ...]], slug: str, readers: int) -> str:
    cur.execute(
        """
        insert into works (slug, title, kind, age_from, age_to, age_source, language,
                           source_popularity, source, source_ref, fetched_at)
        values (%s, %s, 'fiction', 7, 11, 'source', 'en', %s, 'test', %s, now())
        returning id::text
        """,
        (slug, slug.title(), readers, slug),
    )
    row = cur.fetchone()
    assert row is not None
    return str(row[0])


def test_job_scores_every_book_and_replaces_old_scores(database_url: str) -> None:
    with psycopg.connect(database_url) as conn, conn.cursor() as cur:
        famous = _add_work(cur, "famous", 5000)
        loved = _add_work(cur, "loved", 40)
        _add_work(cur, "quiet", 0)
        cur.execute(
            "insert into book_daily_stats (work_id, day, views, search_clicks) "
            "values (%s, current_date, 30, 5)",
            (loved,),
        )
    import pandas as pd

    save_ratings(
        pd.DataFrame(
            {"work_id": [famous, loved], "ratings_count": [100, 300], "rating_sum": [350, 1410]}
        ),
        url=database_url,
    )

    first = run_popularity_job(database_url)
    second = run_popularity_job(database_url)

    assert first["rows"] == second["rows"] == 3
    with psycopg.connect(database_url) as conn, conn.cursor() as cur:
        cur.execute(
            "select w.slug, s.trending, s.popularity, s.model_version from work_scores s "
            "join works w on w.id = s.work_id order by s.popularity desc"
        )
        rows = cur.fetchall()
    assert len(rows) == 3  # replaced, not appended
    assert {row[3] for row in rows} == {MODEL_VERSION}
    by_slug = {row[0]: row for row in rows}
    assert by_slug["loved"][1] == pytest.approx(30 + 2 * 5)  # views + 2 × search clicks, today
    assert all(0 <= row[2] <= 1 for row in rows)
    assert rows[-1][0] == "quiet"


def test_ratings_must_be_between_one_and_five_stars(database_url: str) -> None:
    with psycopg.connect(database_url) as conn, conn.cursor() as cur:
        work = _add_work(cur, "checked", 1)
    import pandas as pd

    bad = pd.DataFrame({"work_id": [work], "ratings_count": [2], "rating_sum": [11]})
    with pytest.raises(psycopg.errors.CheckViolation):
        save_ratings(bad, url=database_url, source="test-source")
