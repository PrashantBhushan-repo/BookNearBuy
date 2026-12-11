"""BookNearBuy ML service. Called by workers in the background, never during a user request."""

from typing import Literal, cast

import redis
from fastapi import FastAPI
from prometheus_client import make_asgi_app
from pydantic import BaseModel

from app.content.embed import SentenceEncoder
from app.content.refresh import refresh
from app.data.catalogue import setting
from app.feeds.build import RedisLike, rebuild
from app.metrics import (
    FAILURES,
    LAST_SUCCESS,
    REBUILD_LISTS,
    REBUILD_SECONDS,
    REFRESH_SECONDS,
)

app = FastAPI(title="BookNearBuy ML service", version="0.4.0")
# Prometheus text format at /metrics/ (R7).
app.mount("/metrics", make_asgi_app())
# Loaded on the first refresh and kept for the life of the process.
encoder = SentenceEncoder()


class Health(BaseModel):
    status: Literal["ok"]


class RebuildResult(BaseModel):
    build: str
    books: int
    lists: int
    seconds: float


@app.get("/health")
def health() -> Health:
    return Health(status="ok")


@app.post("/feeds/rebuild")
def rebuild_feeds() -> RebuildResult:
    """Recomputes every recommendation list into Redis (about a second). Used by the worker."""
    client = redis.Redis.from_url(setting("REDIS_URL"))
    try:
        # redis-py types are wider than the few calls the builder makes.
        with REBUILD_SECONDS.time(), FAILURES.labels("rebuild").count_exceptions():
            result = rebuild(cast(RedisLike, client))
    finally:
        client.close()
    REBUILD_LISTS.set(result.lists)
    LAST_SUCCESS.labels("rebuild").set_to_current_time()
    return RebuildResult(
        build=result.build, books=result.books, lists=result.lists, seconds=result.seconds
    )


class ContentRefreshResult(BaseModel):
    books: int
    embedded: int
    similar_rows: int
    also_read_rows: int
    seconds: float


@app.post("/content/refresh")
def refresh_content() -> ContentRefreshResult:
    """
    Embeds new or changed books and rebuilds "more like this" and "readers also read" lists in
    PostgreSQL. The first run
    embeds every book (a few minutes on a laptop CPU); later runs only the changed ones.
    """
    with REFRESH_SECONDS.time(), FAILURES.labels("refresh").count_exceptions():
        result = refresh(encoder)
    LAST_SUCCESS.labels("refresh").set_to_current_time()
    return ContentRefreshResult(
        books=result.books,
        embedded=result.embedded,
        similar_rows=result.similar_rows,
        also_read_rows=result.also_read_rows,
        seconds=result.seconds,
    )
