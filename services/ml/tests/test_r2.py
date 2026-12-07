from typing import Any

import pandas as pd

from app.feeds.build import build_lists, store
from app.models.blend import popularity
from app.models.profile_recommender import Params, ProfileRecommender


def _catalogue() -> pd.DataFrame:
    return pd.DataFrame(
        {
            "work_id": ["a1", "a2", "a3", "b1", "c1", "hi1", "teen"],
            "title": [
                "Dog Days",
                "Cat Tales",
                "More Dogs",
                "Space Trip",
                "Quiet Book",
                "Kahani",
                "Older",
            ],
            "author_names": ["Ann", "Ann", "Ann", "Bob", "Cy", "Dev", "Eve"],
            "subjects": [["Dogs"], ["Cats"], ["Dogs"], ["Space"], [], ["Stories"], ["Romance"]],
            "kind": ["fiction"] * 7,
            "age_from": [7, 7, 7, 7, 7, 7, 12],
            "age_to": [11, 11, 11, 11, 11, 11, 14],
            "language": ["en", "en", "en", "en", "en", "hi", "en"],
            "edition_languages": [["en"], ["en"], ["en"], ["en"], ["en"], ["hi"], ["en"]],
            "source_popularity": [100, 90, 80, 70, 5, 60, 1000],
        }
    )


def test_a_book_without_reading_data_keeps_its_open_library_score() -> None:
    catalogue = _catalogue().set_index("work_id")
    reads = pd.Series({"a1": 500.0, "a2": 10.0})
    scores = popularity(catalogue, reads, reads_weight=0.75)
    source_only = popularity(catalogue, pd.Series(dtype=float), reads_weight=0.0)
    # The Hindi book has no reads: its score is its source score, not a quarter of it.
    assert scores["hi1"] == source_only["hi1"]
    assert scores["a1"] > scores["a2"]


def test_profile_recommender_respects_age_authors_interests_and_language() -> None:
    catalogue = _catalogue().set_index("work_id")
    model = ProfileRecommender(
        catalogue,
        popularity(catalogue, pd.Series(dtype=float), 0.0),
        Params(interest_boost=1.0, language_penalty=0.5, author_cap=2),
    )
    plain = model.recommend(9, frozenset({"en"}), (), k=10)
    assert "teen" not in plain  # 12 to 14: never for a nine-year-old
    assert [w for w in plain if w.startswith("a")] == ["a1", "a2"]  # two per author at most
    assert plain.index("hi1") > plain.index("b1")  # not in a language the child reads
    space = model.recommend(9, frozenset({"en"}), ("space",), k=10)
    assert space[0] == "b1"  # the interest the parent ticked comes first


class FakePipeline:
    def __init__(self, data: dict[str, Any]) -> None:
        self.data = data

    def delete(self, *names: str) -> None:
        for name in names:
            self.data.pop(name, None)

    def rpush(self, name: str, *values: str) -> None:
        self.data.setdefault(name, []).extend(values)

    def expire(self, name: str, time: int) -> None:
        self.data[f"ttl:{name}"] = time

    def hset(self, name: str, mapping: dict[str, str]) -> None:
        self.data[name] = mapping

    def set(self, name: str, value: str) -> None:
        self.data[name] = value

    def execute(self) -> None:
        return None


class FakeRedis:
    def __init__(self) -> None:
        self.data: dict[str, Any] = {}

    def pipeline(self) -> FakePipeline:
        return FakePipeline(self.data)


def test_lists_are_per_age_and_a_build_switches_in_one_step() -> None:
    lists = build_lists(_catalogue(), pd.Series(dtype=float), Params())
    assert "teen" not in lists["popular:9"]
    assert "teen" in lists["popular:13"]
    assert lists["lang:hi:9"] == ["hi1"]
    assert lists["interest:animals:9"][0] in {"a1", "a3", "a2"}

    redis = FakeRedis()
    build = store(redis, lists, {"built_at": "now"})
    assert redis.data["rec:current"] == build
    assert redis.data[f"rec:{build}:popular:9"] == lists["popular:9"]
    assert redis.data[f"ttl:rec:{build}:popular:9"] > 0
