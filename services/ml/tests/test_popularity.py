from datetime import date

import pandas as pd
import pytest

from app.popularity.ratings import rating_totals
from app.popularity.scoring import (
    NO_RATINGS_PRIOR,
    Weights,
    bayesian_average,
    compute_scores,
    rating_prior,
    trending,
)

TODAY = date(2026, 12, 7)


def test_few_perfect_ratings_do_not_beat_many_good_ones() -> None:
    # Overall average 4.0, prior weight 10.
    two_fives = bayesian_average(10, 2, prior_mean=4.0, prior_weight=10)
    many_good = bayesian_average(2200, 500, prior_mean=4.0, prior_weight=10)

    assert two_fives == pytest.approx(50 / 12)  # (10·4 + 10) / (10 + 2) ≈ 4.17
    assert many_good == pytest.approx(2240 / 510)  # (40 + 2200) / 510 ≈ 4.39
    assert 2240 / 510 > 50 / 12


def test_a_book_with_no_ratings_gets_the_overall_average() -> None:
    assert bayesian_average(0, 0, prior_mean=4.1, prior_weight=25) == pytest.approx(4.1)


def test_prior_is_the_mean_rating_and_the_median_count() -> None:
    ratings = pd.DataFrame({"ratings_count": [10, 30, 200], "rating_sum": [40, 120, 860]})
    mean, weight = rating_prior(ratings)

    assert mean == pytest.approx(1020 / 240)
    assert weight == 30


def test_prior_without_ratings_is_neutral() -> None:
    empty = pd.DataFrame(columns=["ratings_count", "rating_sum"])
    assert rating_prior(empty) == NO_RATINGS_PRIOR


def test_trending_halves_every_three_days_and_forgets_old_days() -> None:
    daily = pd.DataFrame(
        {
            "work_id": ["a", "a", "a", "b"],
            "day": [TODAY, date(2026, 12, 4), date(2026, 10, 1), date(2026, 12, 1)],
            "activity": [8, 8, 1000, 4],
        }
    )
    scores = trending(daily, TODAY, half_life_days=3, window_days=30)

    assert scores["a"] == pytest.approx(8 + 4)  # today in full, 3 days ago at half
    assert scores["b"] == pytest.approx(4 * 0.25)  # 6 days ago: a quarter


def _works() -> pd.DataFrame:
    return pd.DataFrame(
        {"work_id": ["famous", "loved", "new", "quiet"], "source_popularity": [5000, 50, 0, 0]}
    )


def test_scores_stay_between_0_and_1_and_cover_every_book() -> None:
    ratings = pd.DataFrame(
        {
            "work_id": ["famous", "loved", "loved"],  # two sources for "loved"
            "ratings_count": [400, 300, 100],
            "rating_sum": [1600, 1400, 480],
        }
    )
    daily = pd.DataFrame({"work_id": ["new"], "day": [TODAY], "activity": [30]})
    scores, _ = compute_scores(_works(), ratings, daily, TODAY)

    assert list(scores["work_id"]) == ["famous", "loved", "new", "quiet"]
    assert scores["popularity"].between(0, 1).all()
    by_id = scores.set_index("work_id")
    # "loved" has the best average (4.7 over 400 ratings): highest Bayesian rating.
    assert by_id["bayes_rating"].idxmax() == "loved"
    # Activity on BookNearBuy lifts a book nobody on Open Library has logged.
    popularity = dict(zip(scores["work_id"], scores["popularity"], strict=True))
    assert popularity["new"] > popularity["quiet"]
    assert by_id.at["new", "trending"] == pytest.approx(30)


def test_weights_change_the_order() -> None:
    ratings = pd.DataFrame(
        {"work_id": ["famous", "loved"], "ratings_count": [400, 400], "rating_sum": [1200, 1960]}
    )
    empty = pd.DataFrame(columns=["work_id", "day", "activity"])
    reach_first, _ = compute_scores(_works(), ratings, empty, TODAY, Weights(1, 0, 0))
    quality_first, _ = compute_scores(_works(), ratings, empty, TODAY, Weights(0, 1, 0))

    assert reach_first.set_index("work_id")["popularity"].idxmax() == "famous"
    assert quality_first.set_index("work_id")["popularity"].idxmax() == "loved"


def test_rating_totals_skip_to_read_marks_and_count_each_reader_once() -> None:
    interactions = pd.DataFrame(
        {
            "user_id": [1, 1, 2, 3],
            "book_id": [10, 11, 10, 10],
            "rating": [5, 3, 4, 0],
        }
    )
    # Two goodbooks entries (10 and 11) are the same work for us.
    mapping = pd.DataFrame({"book_id": [10, 11], "work_id": ["w", "w"], "matched_by": ["isbn"] * 2})
    totals = rating_totals(interactions, mapping)

    assert totals.to_dict("records") == [{"work_id": "w", "ratings_count": 2, "rating_sum": 9}]


def test_books_without_ratings_keep_their_full_open_library_reach() -> None:
    works = pd.DataFrame({"work_id": ["english", "hindi"], "source_popularity": [100, 100]})
    # Only the English book has goodbooks ratings, and only a few: it must not outrank the
    # equally logged Hindi book just because the Hindi book has no ratings at all.
    ratings = pd.DataFrame({"work_id": ["english"], "ratings_count": [1], "rating_sum": [4]})
    empty = pd.DataFrame(columns=["work_id", "day", "activity"])
    scores, _ = compute_scores(works, ratings, empty, TODAY, Weights(1, 0, 0))
    reach = dict(zip(scores["work_id"], scores["popularity"], strict=True))

    assert reach["hindi"] == pytest.approx(1.0)
    assert reach["english"] == pytest.approx(1.0)  # 0.5 × 1.0 (Open Library) + 0.5 × 1.0 (ratings)
