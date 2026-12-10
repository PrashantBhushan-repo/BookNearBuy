"""Where the tuned settings live, and how to read them back (defaults until a tuning run)."""

import json
from dataclasses import dataclass
from pathlib import Path

from app.models.profile_recommender import Params

PARAMS_FILE = Path(__file__).resolve().parents[2] / "models" / "r2-params.json"
R5_PARAMS_FILE = PARAMS_FILE.parent / "r5-params.json"


def load_params() -> Params:
    if PARAMS_FILE.exists():
        return Params(**json.loads(PARAMS_FILE.read_text(encoding="utf-8")))
    return Params()


@dataclass(frozen=True)
class R5Params:
    """Which ranker shipped ("ltr" or "mix"), the mix's weights, and the variety strength."""

    ranker: str = "mix"
    also_weight: float = 0.0
    content_weight: float = 0.0
    mmr_lambda: float = 1.0
    interest_boost: float = 0.0


def load_r5_params() -> R5Params:
    if R5_PARAMS_FILE.exists():
        return R5Params(**json.loads(R5_PARAMS_FILE.read_text(encoding="utf-8")))
    return R5Params()
