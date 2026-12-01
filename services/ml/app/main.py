"""BookNearBuy ML service. Recommendation endpoints arrive in stages R1 to R8."""

from typing import Literal

from fastapi import FastAPI
from pydantic import BaseModel

app = FastAPI(title="BookNearBuy ML service", version="0.0.0")


class Health(BaseModel):
    status: Literal["ok"]


@app.get("/health")
def health() -> Health:
    return Health(status="ok")
