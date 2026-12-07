"""BookNearBuy ML service. Called by workers in the background, never during a user request."""

from typing import Literal, cast

import redis
from fastapi import FastAPI
from pydantic import BaseModel

from app.data.catalogue import setting
from app.feeds.build import RedisLike, rebuild

app = FastAPI(title="BookNearBuy ML service", version="0.2.0")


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
        result = rebuild(cast(RedisLike, client))
    finally:
        client.close()
    return RebuildResult(
        build=result.build, books=result.books, lists=result.lists, seconds=result.seconds
    )
