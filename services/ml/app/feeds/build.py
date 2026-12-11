"""
Builds the recommendation lists and stores them in Redis, ready to serve in milliseconds.

Lists (all limited to books that suit the age):
  rec:<build>:popular:<age>                 best books for the age, any language
  rec:<build>:interest:<interest>:<age>     best books matching one interest
  rec:<build>:lang:<language>:<age>         best books with an edition in one language
  rec:<build>:profile:<hash>                R5: "Picked for <name>", one per declared profile
  rec:<build>:popular-r5:<age>              R7 experiment: the R5 ranking for an age alone
A new build is written under a new id, then `rec:current` is switched to it in one step, so a
reader never sees half a build. Old builds expire on their own.
"""

import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Protocol

import numpy as np
import numpy.typing as npt
import pandas as pd
import psycopg

from app.content.refresh import load_vectors
from app.data.catalogue import database_url, load_catalogue
from app.eval.profiles import Profile
from app.feeds.profiles import DeclaredProfile, declared_profiles
from app.feeds.signals import combined_reads
from app.models import ranker
from app.models.blend import popularity
from app.models.hybrid import HybridParams, HybridRecommender, Mix, Ranker, Signals
from app.models.interests import INTEREST_PATTERNS
from app.models.profile_recommender import INTEREST_KEYS, Params, ProfileRecommender
from app.models.store import R5Params, load_params, load_r5_params

AGES = range(6, 15)
LANGUAGES = ("en", "hi", "mr", "ur", "bn", "ta", "te", "kn", "ml", "gu", "pa", "sa")
POPULAR_SIZE = 100
SHELF_SIZE = 50
PROFILE_SIZE = 40
EMBEDDING_DIMENSIONS = 384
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


@dataclass(frozen=True)
class HybridInputs:
    """What R5 needs beyond R2's inputs, all read before building (build_lists stays pure)."""

    profiles: list[DeclaredProfile]
    also_read: dict[str, list[tuple[str, int]]]
    vectors: npt.NDArray[np.float32]
    params: R5Params
    learned: Ranker | None


def build_lists(
    catalogue: pd.DataFrame,
    reads: pd.Series,
    params: Params,
    hybrid: HybridInputs | None = None,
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
    if hybrid is not None:
        lists.update(profile_lists(model, indexed, reads, hybrid))
    return {key: ids for key, ids in lists.items() if ids}


def profile_lists(
    base: ProfileRecommender, indexed: pd.DataFrame, reads: pd.Series, hybrid: HybridInputs
) -> dict[str, list[str]]:
    """
    One R5 list per declared profile, under the profile's hashed key, and the R7 experiment's
    treatment: popular-r5:<age>, the R5 ranking for an age alone (no languages or interests).
    """
    signals = Signals(base, indexed, reads, hybrid.also_read, hybrid.vectors)
    shipped = hybrid.params
    scorer: Ranker = (
        hybrid.learned
        if shipped.ranker == "ltr" and hybrid.learned is not None
        else Mix(shipped.also_weight, shipped.content_weight)
    )
    model = HybridRecommender(
        "r5",
        signals,
        scorer,
        HybridParams(mmr_lambda=shipped.mmr_lambda, interest_boost=shipped.interest_boost),
    )
    lists = {
        p.key: model.for_profile(Profile(p.age, p.languages, (), (), p.interests), PROFILE_SIZE)
        for p in hybrid.profiles
    }
    for age in AGES:
        lists[f"popular-r5:{age}"] = model.for_profile(
            Profile(age, frozenset(), (), (), ()), POPULAR_SIZE
        )
    return lists


def load_also_read(url: str) -> dict[str, list[tuple[str, int]]]:
    """The R4 lists from work_also_read, best first."""
    with psycopg.connect(url) as conn, conn.cursor() as cur:
        cur.execute(
            "select work_id::text, other_id::text, together from work_also_read "
            "order by work_id, rank"
        )
        rows = cur.fetchall()
    lists: dict[str, list[tuple[str, int]]] = {}
    for work, other, together in rows:
        lists.setdefault(str(work), []).append((str(other), int(together)))
    return lists


def hybrid_inputs(url: str, catalogue: pd.DataFrame) -> HybridInputs:
    ids = [str(w) for w in catalogue["work_id"]]
    with psycopg.connect(url) as conn:
        vectors = load_vectors(conn, ids, EMBEDDING_DIMENSIONS)
    return HybridInputs(
        profiles=declared_profiles(url),
        also_read=load_also_read(url),
        vectors=vectors,
        params=load_r5_params(),
        learned=ranker.load(),
    )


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
    hybrid = hybrid_inputs(db, catalogue)
    lists = build_lists(catalogue, reads_of(db), params, hybrid)
    meta = {
        "built_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "books": str(len(catalogue)),
        "params": str(params),
        "r5": str(hybrid.params),
        "profiles": str(len(hybrid.profiles)),
        "interests": ",".join(INTEREST_PATTERNS),
    }
    build = store(redis, lists, meta)
    return BuildResult(build, len(catalogue), len(lists), round(time.monotonic() - started, 2))
