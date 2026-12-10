"""
R5's learned ranker: LightGBM LambdaRank, trained offline by app/eval/tune_r5.py.

LambdaRank learns from groups (one per reader): within a group, books the reader went on to read
should score above books they did not. It optimises NDCG directly, the metric we report.
The model is saved as LightGBM's text format next to r2-params.json, and loaded by the hourly
feed build; nothing is trained during a request.
"""

from dataclasses import asdict, dataclass
from pathlib import Path

import lightgbm as lgb
import numpy as np
import numpy.typing as npt

from app.models.hybrid import FEATURES

MODELS_DIR = Path(__file__).resolve().parents[2] / "models"
RANKER_FILE = MODELS_DIR / "r5-ranker.txt"


@dataclass(frozen=True)
class RankerParams:
    num_leaves: int = 31
    n_estimators: int = 200
    learning_rate: float = 0.05
    min_child_samples: int = 100


class BoosterRanker:
    """A trained model, scoring a candidate feature matrix (columns as in FEATURES)."""

    def __init__(self, booster: lgb.Booster) -> None:
        self.booster = booster

    def predict(self, features: npt.NDArray[np.float64]) -> npt.NDArray[np.float64]:
        return np.asarray(self.booster.predict(features), dtype=np.float64)

    def save(self, path: Path = RANKER_FILE) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        self.booster.save_model(str(path))


def train(
    features: npt.NDArray[np.float64],
    labels: npt.NDArray[np.int64],
    groups: list[int],
    params: RankerParams,
    seed: int = 7,
) -> BoosterRanker:
    """groups: rows per reader, in order. A fixed seed and one thread make runs repeatable."""
    model = lgb.LGBMRanker(
        objective="lambdarank",
        random_state=seed,
        n_jobs=1,
        verbose=-1,
        **asdict(params),
    )
    model.fit(
        features,
        labels,
        group=groups,
        feature_name=list(FEATURES),
        categorical_feature=["kind"],
    )
    return BoosterRanker(model.booster_)


def load(path: Path = RANKER_FILE) -> BoosterRanker | None:
    """The shipped ranker, or None if this machine has none (the feed then uses R2's order)."""
    if not path.exists():
        return None
    return BoosterRanker(lgb.Booster(model_file=str(path)))
