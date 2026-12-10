"""
R5: the declared profiles to build "Picked for <name>" lists for, and the key each list goes under.

Only what a parent declared is read: year of birth or class (for the reading age), languages and
interests. No child id, nickname or account is read, and lists are stored under a hash of the
profile, so Redis never links a list to a child. Children with the same profile share one list.
"""

import datetime
import hashlib
import math
from dataclasses import dataclass

import psycopg

# packages/shared/src/catalog.ts: READER_AGE_MIN and READER_AGE_MAX.
AGE_MIN, AGE_MAX = 6, 14

PROFILES_SQL = """
select distinct birth_year, school_class, languages, interests from child_profiles
"""


@dataclass(frozen=True)
class DeclaredProfile:
    age: int
    languages: frozenset[str]
    interests: tuple[str, ...]

    @property
    def key(self) -> str:
        """The same key the API computes (recommendations.controller.ts, profileKey)."""
        canonical = "|".join(
            [str(self.age), ",".join(sorted(self.languages)), ",".join(sorted(self.interests))]
        )
        return "profile:" + hashlib.sha256(canonical.encode()).hexdigest()[:16]


def reading_age(birth_year: int | None, school_class: int | None, year: int) -> int:
    """
    The single age the API uses: the middle of readingAgeOf (children.ts), rounded half up like
    JavaScript's Math.round. Python's round() would round 8.5 to 8, giving a different key.
    """

    def clamp(n: int) -> int:
        return min(AGE_MAX, max(AGE_MIN, n))

    if birth_year is not None:
        low, high = clamp(year - birth_year - 1), clamp(year - birth_year)
    else:
        school_class = school_class or 1
        low, high = clamp(school_class + 5), clamp(school_class + 6)
    return math.floor((low + high) / 2 + 0.5)


def declared_profiles(url: str, today: datetime.date | None = None) -> list[DeclaredProfile]:
    year = (today or datetime.date.today()).year
    with psycopg.connect(url) as conn, conn.cursor() as cur:
        cur.execute(PROFILES_SQL)
        rows = cur.fetchall()
    profiles = {
        DeclaredProfile(
            reading_age(birth_year, school_class, year),
            frozenset(languages or []),
            tuple(sorted(interests or [])),
        )
        for birth_year, school_class, languages, interests in rows
    }
    return sorted(profiles, key=lambda p: p.key)
