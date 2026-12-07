"""
Scores a recommender on held-out reading, the same way for every model:

- profile task (a child's home page): the model gets a declared-style profile built from the
  reader's training books, and must find their test books;
- related task ("also opened"): the model gets one of the reader's training books and must find
  their test books.

Readers come from goodbooks-10k (public, anonymous). A random sample of readers, fixed by seed,
keeps a run to about a minute.
"""

from dataclasses import dataclass
from typing import cast

import numpy as np
import pandas as pd

from app.eval import metrics
from app.eval.baselines import Catalogue, Recommender
from app.eval.profiles import Profile, profile_of


@dataclass(frozen=True)
class EvalData:
    catalogue: Catalogue
    train: dict[int, list[str]]
    test: dict[int, set[str]]
    # Built once per dataset: the same for every model, and the slow part of a run.
    profiles: dict[int, Profile]
    age_range: dict[str, tuple[int, int]]
    author_of: dict[str, str]


def prepare(
    catalogue: pd.DataFrame, train: pd.DataFrame, test: pd.DataFrame, readers: int, seed: int = 7
) -> EvalData:
    users = np.sort(test["user_id"].unique())
    rng = np.random.default_rng(seed)
    sample = set(rng.choice(users, size=min(readers, len(users)), replace=False).tolist())
    in_train = train[train["user_id"].isin(sample)].groupby("user_id")["work_id"]
    in_test = test[test["user_id"].isin(sample)].groupby("user_id")["work_id"]
    # Group keys are reader ids (ints); pandas types them loosely, hence the casts.
    train_by = {cast(int, u): [str(w) for w in g] for u, g in in_train}
    test_by = {cast(int, u): {str(w) for w in g} for u, g in in_test}
    cat = Catalogue(catalogue.set_index("work_id"))
    f = cat.frame
    return EvalData(
        catalogue=cat,
        train=train_by,
        test={u: t for u, t in test_by.items() if u in train_by},
        profiles={u: profile_of(items, f) for u, items in train_by.items()},
        age_range={
            str(w): (int(lo), int(hi))
            for w, lo, hi in zip(f.index, f["age_from"], f["age_to"], strict=True)
        },
        author_of={str(w): cat.author_of(str(w)) for w in f.index},
    )


def evaluate(model: Recommender, data: EvalData, k: int = 10, seed: int = 7) -> dict[str, float]:
    f = data.catalogue.frame
    age_range = data.age_range
    author_of = data.author_of
    rng = np.random.default_rng(seed)

    totals: dict[str, float] = {}
    shown: set[str] = set()
    reachable = 0.0
    for user, train_items in data.train.items():
        relevant = data.test[user]
        profile = data.profiles[user]
        # Only test books suitable for this age can be found at all: the honest ceiling.
        suitable = {w for w in relevant if age_range[w][0] <= profile.age <= age_range[w][1]}
        reachable += len(suitable) / len(relevant)

        recs = model.for_profile(profile, k)
        seed_book = str(train_items[int(rng.integers(len(train_items)))])
        related = model.related(seed_book, profile.age, k)
        shown.update(recs)
        for task, ranked in (("profile", recs), ("related", related)):
            for name, value in (
                (f"{task}.recall@{k}", metrics.recall_at_k(ranked, relevant, k)),
                (f"{task}.ndcg@{k}", metrics.ndcg_at_k(ranked, relevant, k)),
                (f"{task}.hit@{k}", metrics.hit_at_k(ranked, relevant, k)),
                (f"{task}.author_variety", metrics.author_variety(ranked, author_of, k)),
                (
                    f"{task}.age_violations",
                    float(metrics.age_violations(ranked, age_range, profile.age, k)),
                ),
            ):
                totals[name] = totals.get(name, 0.0) + value

    n = max(1, len(data.train))
    result = {name: round(value / n, 4) for name, value in totals.items()}
    result["profile.coverage"] = round(len(shown) / len(f), 4)
    result["reachable_share"] = round(reachable / n, 4)
    result["readers"] = float(len(data.train))
    return result
