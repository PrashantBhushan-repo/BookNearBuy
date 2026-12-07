"""Where tuned settings live: small and committed, so a deploy uses what was evaluated."""

import json
from pathlib import Path

from app.models.profile_recommender import Params

PARAMS_FILE = Path(__file__).resolve().parents[2] / "models" / "r2-params.json"


def load_params() -> Params:
    if PARAMS_FILE.exists():
        return Params(**json.loads(PARAMS_FILE.read_text(encoding="utf-8")))
    return Params()
