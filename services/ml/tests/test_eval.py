import math

import pandas as pd

from app.eval import metrics
from app.eval.baselines import Catalogue, CoOccurrence, CountPopularity, RandomBaseline
from app.eval.harness import evaluate, prepare


def test_ranking_metrics_on_hand_worked_cases() -> None:
    ranked = ["a", "b", "c", "d"]
    assert metrics.recall_at_k(ranked, {"b", "z"}, 2) == 0.5
    assert metrics.hit_at_k(ranked, {"d"}, 3) == 0.0
    # A single hit at position 2: 1/log2(3), over the ideal 1/log2(2) = 1.
    assert math.isclose(metrics.ndcg_at_k(ranked, {"b"}, 4), 1 / math.log2(3))
    assert metrics.ndcg_at_k(["b", "a"], {"b"}, 2) == 1.0
    assert (
        metrics.author_variety(["a", "b", "c"], {"a": "dahl", "b": "dahl", "c": "bond"}, 3) == 2 / 3
    )
    ages = {"a": (6, 7), "b": (9, 12)}
    assert metrics.age_violations(["a", "b"], ages, 8, 2) == 2
    assert metrics.age_violations(["b"], ages, 10, 1) == 0


def _catalogue() -> pd.DataFrame:
    return pd.DataFrame(
        {
            "work_id": [f"w{i}" for i in range(8)],
            "title": [f"Book {i}" for i in range(8)],
            "author_names": ["A", "A", "B", "C", "D", "E", "F", "G"],
            "subjects": [["Animals"], ["Animals"], ["Space"], ["Space"], [], [], [], ["Romance"]],
            "kind": ["fiction"] * 8,
            "age_from": [7, 7, 7, 7, 7, 7, 7, 13],
            "age_to": [11, 11, 11, 11, 11, 11, 11, 14],
            "language": ["en"] * 8,
            "source_popularity": [5, 4, 3, 2, 1, 1, 1, 99],
        }
    )


def _train_test() -> tuple[pd.DataFrame, pd.DataFrame]:
    # Everyone who reads w0 also reads w1; the teen book w7 is popular but never suitable for 9.
    train = pd.DataFrame(
        [(u, w, 4) for u in range(1, 11) for w in ("w0", "w2", "w7")]
        + [(u, "w3", 4) for u in range(1, 11)],
        columns=["user_id", "work_id", "rating"],
    )
    test = pd.DataFrame(
        [(u, "w1", 4) for u in range(1, 11)], columns=["user_id", "work_id", "rating"]
    )
    # 15 more readers who read w0 and w1 together: more than any other pair with w0.
    extra = pd.DataFrame(
        [(u, w, 4) for u in range(11, 26) for w in ("w0", "w1")],
        columns=["user_id", "work_id", "rating"],
    )
    return pd.concat([train, extra], ignore_index=True), test


def test_every_baseline_respects_the_reader_age() -> None:
    catalogue = _catalogue()
    train, test = _train_test()
    data = prepare(catalogue, train, test, readers=50)
    cat = Catalogue(catalogue.set_index("work_id"))
    for model in (RandomBaseline(cat), CountPopularity(cat, train), CoOccurrence(cat, train)):
        result = evaluate(model, data, k=3)
        assert result["profile.age_violations"] == 0
        assert result["related.age_violations"] == 0


def test_co_occurrence_finds_books_opened_together() -> None:
    catalogue = _catalogue()
    train, _ = _train_test()
    model = CoOccurrence(Catalogue(catalogue.set_index("work_id")), train)
    assert model.related("w0", age=9, k=1) == ["w1"]
    # The teen book is never suggested to a nine-year-old, however often it was read.
    assert "w7" not in model.related("w2", age=9, k=7)
