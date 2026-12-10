"""Shared fixtures: a real PostgreSQL with our migrations, like the TypeScript tests."""

import subprocess
from collections.abc import Iterator
from pathlib import Path

import psycopg
import pytest

from app.data.paths import REPO_ROOT

TEST_IMAGE = "booknearbuy-postgres:16-test"
MIGRATIONS = REPO_ROOT / "packages" / "server" / "drizzle"


def image_available() -> bool:
    result = subprocess.run(
        ["docker", "image", "inspect", TEST_IMAGE], capture_output=True, check=False
    )
    return result.returncode == 0


def apply_migrations(url: str) -> None:
    with psycopg.connect(url, autocommit=True) as conn:
        for path in sorted(Path(MIGRATIONS).glob("*.sql")):
            for statement in path.read_text(encoding="utf-8").split("--> statement-breakpoint"):
                if statement.strip():
                    conn.execute(statement.encode())


@pytest.fixture(scope="module")
def database() -> Iterator[str]:
    if not image_available():
        pytest.skip(
            f"Docker image {TEST_IMAGE} not built (docker build -t {TEST_IMAGE} infra/postgres)"
        )
    from testcontainers.community.postgres import PostgresContainer

    with PostgresContainer(TEST_IMAGE, driver=None) as container:
        url = container.get_connection_url()
        apply_migrations(url)
        yield url


def add_book(url: str, ref: str, title: str, ages: tuple[int, int], subjects: list[str]) -> str:
    with psycopg.connect(url) as conn:
        row = conn.execute(
            """
            insert into works (slug, title, kind, age_from, age_to, age_source, language,
                               subjects, author_names, source, source_ref, fetched_at)
            values (%s, %s, 'fiction', %s, %s, 'rule', 'en', %s, %s, 'test', %s, now())
            returning id::text
            """,
            (ref, title, ages[0], ages[1], subjects, f"Author {ref}", ref),
        ).fetchone()
    assert row is not None
    return str(row[0])
