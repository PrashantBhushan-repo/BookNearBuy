"""
Builds the recommendation lists and stores them in Redis, ready to serve in milliseconds.

Lists (all limited to books that suit the age):
  rec:<build>:popular:<age>                 best books for the age, any language
  rec:<build>:interest:<interest>:<age>     best books matching one interest
  rec:<build>:lang:<language>:<age>         best books with an edition in one language
A new build is written under a new id, then `rec:current` is switched to it in one step, so a
reader never sees half a build. Old builds expire on their own.
"""

import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Protocol

import numpy as np
import pandas as pd

from app.data.catalogue import database_url, load_catalogue
from app.feeds.signals import combined_reads
from app.models.blend import popularity
from app.models.interests import INTEREST_PATTERNS
from app.models.profile_recommender import INTEREST_KEYS, Params, ProfileRecommender
from app.models.store import load_params

AGES = range(6, 15)
LANGUAGES = ("en", "hi", "mr", "ur", "bn", "ta", "te", "kn", "ml", "gu", "pa", "sa")
POPULAR_SIZE = 100
SHELF_SIZE = 50
KEEP_SECONDS = 26 * 3600
CURRENT = "rec:current"


class Pipeline(Protocol):
    def delete(self, *names: str) -> Any: ...
    def rpush(self, name: str, *values: str) -> Any: ...
    def expire(self, name: str, time: int) -> Any: ...
    def hset(self, name: str, mapping: dict[str, str]) -> Any: ...
    def set(self, name: str, value: str) -> Any: ...
    def execute(self) -> Any: ...


class RedisLike(Protocol):
    def pipeline(self) -> Pipeline: ...


@dataclass(frozen=True)
class BuildResult:
    build: str
    books: int
    lists: int
    seconds: float


def build_lists(
    catalogue: pd.DataFrame, reads: pd.Series, params: Params
) -> dict[str, list[str]]:
    """Every list, by key without the build prefix. Pure: no database, no Redis."""
    indexed = catalogue.set_index("work_id")
    model = ProfileRecommender(indexed, popularity(indexed, reads, params.reads_weight), params)
    languages_of = {
        str(w): set(langs) | {str(lang)}
        for w, langs, lang in zip(
            indexed.index, indexed["edition_languages"], indexed["language"], strict=True
        )
    }
    lists: dict[str, list[str]] = {}
    for age in AGES:
        ranked = model.recommend(age, frozenset(), (), k=len(indexed))
        lists[f"popular:{age}"] = ranked[:POPULAR_SIZE]
        for column, interest in enumerate(INTEREST_KEYS):
            matching = {model.ids[i] for i in np.flatnonzero(model.matches[:, column])}
            lists[f"interest:{interest}:{age}"] = [w for w in ranked if w in matching][:SHELF_SIZE]
        for language in LANGUAGES:
            in_language = [w for w in ranked if language in languages_of[w]]
            lists[f"lang:{language}:{age}"] = in_language[:SHELF_SIZE]
    return {key: ids for key, ids in lists.items() if ids}


def store(redis: RedisLike, lists: dict[str, list[str]], meta: dict[str, str]) -> str:
    """Writes a build under a new id, then points rec:current at it."""
    build = uuid.uuid4().hex[:12]
    pipe = redis.pipeline()
    for key, ids in lists.items():
        name = f"rec:{build}:{key}"
        pipe.delete(name)
        pipe.rpush(name, *ids)
        pipe.expire(name, KEEP_SECONDS)
    pipe.hset(f"rec:{build}:meta", mapping=meta)
    pipe.expire(f"rec:{build}:meta", KEEP_SECONDS)
    pipe.set(CURRENT, build)
    pipe.execute()
    return build


def rebuild(
    redis: RedisLike,
    *,
    url: str | None = None,
    load: Callable[[str], pd.DataFrame] = load_catalogue,
    reads_of: Callable[[str], pd.Series] = combined_reads,
) -> BuildResult:
    started = time.monotonic()
    db = url or database_url()
    catalogue = load(db)
    params = load_params()
    lists = build_lists(catalogue, reads_of(db), params)
    meta = {
        "built_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "books": str(len(catalogue)),
        "params": str(params),
        "interests": ",".join(INTEREST_PATTERNS),
    }
    build = store(redis, lists, meta)
    return BuildResult(build, len(catalogue), len(lists), round(time.monotonic() - started, 2))
