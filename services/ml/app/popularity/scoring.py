"""
Popularity scores. Pure functions over pandas frames, so the evaluation harness (offline) and the
hourly job (production) run exactly the same code.

Three signals, each scaled to 0..1, then blended:
- reach: how many readers know the book: Open Library's "readers logged", averaged with how many
  people rated it (goodbooks-10k) when it has ratings. Books with no ratings, which includes every
  Hindi and NCERT book, keep their full Open Library reach instead of being halved;
- quality: the Bayesian average rating;
- buzz: recent opens and search clicks on BookNearBuy, counted anonymously, decaying with age.
None of them says anything about an individual child (DPDP Act section 9(3)).

Weights were chosen on the validation split, not the test split (docs/LEARNINGS.md, R2).
"""

from dataclasses import dataclass
from datetime import date

import numpy as np
import pandas as pd

MODEL_VERSION = "popularity-v1"


@dataclass(frozen=True)
class Weights:
    reach: float = 0.7
    quality: float = 0.1
    buzz: float = 0.2
    # Share of reach that comes from the rating count, for books that have ratings.
    rating_reach_share: float = 0.5
    # A day's activity counts half as much every this many days.
    half_life_days: float = 3.0
    # Activity older than this is ignored.
    window_days: int = 30
    # C in the Bayesian average. None: the median number of ratings a rated book has.
    prior_weight: float | None = None


WEIGHTS = Weights()

# With no ratings at all, every book gets the same neutral quality, so it changes no order.
NO_RATINGS_PRIOR = (3.0, 1.0)


def bayesian_average(
    rating_sum: pd.Series | float,
    ratings_count: pd.Series | float,
    prior_mean: float,
    prior_weight: float,
) -> pd.Series | float:
    """
    (C·m + Σ ratings) / (C + n). A book with few ratings stays close to the overall mean m; as
    ratings arrive, its own average takes over. So 2 ratings of 5 do not beat 500 ratings of 4.4.
    """
    return (prior_weight * prior_mean + rating_sum) / (prior_weight + ratings_count)


def rating_prior(ratings: pd.DataFrame) -> tuple[float, float]:
    """m: the average of every rating; C: the median number of ratings per rated book."""
    total = float(ratings["ratings_count"].sum()) if len(ratings) else 0.0
    if total == 0:
        return NO_RATINGS_PRIOR
    mean = float(ratings["rating_sum"].sum()) / total
    weight = float(ratings.loc[ratings["ratings_count"] > 0, "ratings_count"].median())
    return mean, max(weight, 1.0)


def trending(
    daily: pd.DataFrame, today: date, half_life_days: float, window_days: int
) -> pd.Series:
    """
    daily has work_id, day and activity (views + 2 × search clicks). Returns, per work, the sum of
    activity × 0.5 ** (age in days / half-life) over the window. Today's activity counts in full.
    """
    if daily.empty:
        return pd.Series(dtype=float)
    age = (pd.Timestamp(today) - pd.to_datetime(daily["day"])).dt.days
    keep = (age >= 0) & (age < window_days)
    weights = np.power(0.5, age[keep] / half_life_days)
    weighted: pd.Series = daily.loc[keep, "activity"].astype(float) * weights
    return weighted.groupby(daily.loc[keep, "work_id"]).sum()


def _scaled_log(values: pd.Series) -> pd.Series:
    """log(1 + x) over its maximum: 0..1, so one huge bestseller does not flatten the rest."""
    logged = pd.Series(np.log1p(values.clip(lower=0).astype(float)), index=values.index)
    top = float(logged.max()) if len(logged) else 0.0
    return logged / top if top > 0 else logged * 0.0


def compute_scores(
    works: pd.DataFrame,
    ratings: pd.DataFrame,
    daily: pd.DataFrame,
    today: date,
    weights: Weights = WEIGHTS,
) -> tuple[pd.DataFrame, tuple[float, float]]:
    """
    works: work_id, source_popularity. ratings: work_id, ratings_count, rating_sum (any number of
    rows per work, one per source). daily: work_id, day, activity.
    Returns (work_id, bayes_rating, trending, popularity) for every work, and the prior (m, C) used.
    """
    totals = (
        ratings.groupby("work_id")[["ratings_count", "rating_sum"]].sum()
        if len(ratings)
        else pd.DataFrame(columns=["ratings_count", "rating_sum"], dtype=float)
    )
    mean, weight = rating_prior(totals)
    if weights.prior_weight is not None:
        weight = weights.prior_weight

    frame = works[["work_id", "source_popularity"]].copy()
    frame = frame.join(totals, on="work_id")
    frame[["ratings_count", "rating_sum"]] = frame[["ratings_count", "rating_sum"]].fillna(0.0)
    frame["bayes_rating"] = bayesian_average(
        frame["rating_sum"], frame["ratings_count"], mean, weight
    )
    recent = trending(daily, today, weights.half_life_days, weights.window_days)
    frame["trending"] = frame["work_id"].map(recent).fillna(0.0).astype(float)

    open_library = _scaled_log(frame["source_popularity"])
    rated_by = _scaled_log(frame["ratings_count"])
    share = weights.rating_reach_share
    reach = open_library.where(
        frame["ratings_count"] <= 0, (1 - share) * open_library + share * rated_by
    )
    quality = (frame["bayes_rating"] - 1.0) / 4.0
    buzz = _scaled_log(frame["trending"])
    frame["popularity"] = (
        weights.reach * reach + weights.quality * quality + weights.buzz * buzz
    ).clip(0.0, 1.0)
    columns = ["work_id", "bayes_rating", "trending", "popularity"]
    return frame[columns].reset_index(drop=True), (mean, weight)
