"""
Tunes and measures R5 (hybrid ranking and variety): `pnpm --filter @booknearbuy/ml eval:r5`.

Home-page ("profile") task only: from a declared-style profile, find the books a reader read.
1. Validation readers are split in two: "fit" readers train the LightGBM ranker, "tune" readers
   choose its settings, the hand-weighted mix's weights and the variety strength (MMR lambda).
2. The decision (ranker or mix) is made on tune readers, never on test.
3. One run on the test split beside R2 and popularity confirms it.
Writes services/ml/models/r5-params.json, r5-ranker.txt (if the ranker ships) and
services/ml/reports/r5-hybrid.md and .json.
"""

import argparse
import itertools
import json
from dataclasses import asdict, replace

import numpy as np
import numpy.typing as npt
import pandas as pd
import psycopg

from app.content.also_read import also_read_lists, read_together
from app.content.refresh import load_vectors
from app.data.catalogue import database_url
from app.data.paths import PROCESSED_DIR, REPORTS_DIR
from app.eval.baselines import Catalogue, CountPopularity, Recommender
from app.eval.harness import EvalData, evaluate, prepare
from app.eval.profiles import Profile
from app.models import ranker
from app.models.blend import popularity
from app.models.hybrid import HybridParams, HybridRecommender, Mix, Ranker, Signals
from app.models.profile_recommender import ProfileRecommender
from app.models.store import R5_PARAMS_FILE, R5Params, load_params

DATA_DIR = PROCESSED_DIR / "r1"
ALSO_WEIGHTS = (0.0, 0.05, 0.1, 0.2, 0.4)
CONTENT_WEIGHTS = (0.0, 0.05, 0.1, 0.2)
LEAVES = (15, 31, 63)
TREES = (100, 300)
LAMBDAS = (1.0, 0.9, 0.8, 0.7, 0.6, 0.5)
INTEREST_BOOSTS = (0.0, 0.1, 0.2, 0.3, 0.5)
# Variety may cost at most this share of NDCG; the most varied setting within it is chosen.
TOLERANCE = 0.05
# The ranker must beat the mix by at least this share of NDCG to be worth a model file.
MIN_GAIN = 0.02


class Recording:
    """Passes a model through, keeping what it showed, to measure similarity inside lists."""

    def __init__(self, model: Recommender) -> None:
        self.model = model
        self.name = model.name
        self.lists: list[list[str]] = []

    def for_profile(self, profile: Profile, k: int) -> list[str]:
        shown = self.model.for_profile(profile, k)
        self.lists.append(shown)
        return shown

    def related(self, work_id: str, age: int, k: int) -> list[str]:
        return self.model.related(work_id, age, k)


def subset(data: EvalData, readers: set[int]) -> EvalData:
    return replace(
        data,
        train={u: v for u, v in data.train.items() if u in readers},
        test={u: v for u, v in data.test.items() if u in readers},
        profiles={u: v for u, v in data.profiles.items() if u in readers},
    )


def training_set(
    signals: Signals, data: EvalData, params: HybridParams
) -> tuple[npt.NDArray[np.float64], npt.NDArray[np.int64], list[int]]:
    """One group per reader: their candidates, labelled 1 if they read the book later."""
    blocks, labels, groups = [], [], []
    ids = np.array(signals.base.ids)
    for user, profile in data.profiles.items():
        found = signals.candidates(profile, params)
        label = np.isin(ids[found.rows], list(data.test[user])).astype(np.int64)
        if label.sum() == 0 or len(label) < 2:
            continue  # nothing to learn from a reader whose books were not among candidates
        blocks.append(found.features)
        labels.append(label)
        groups.append(len(label))
    return np.vstack(blocks), np.concatenate(labels), groups


def scored(
    name: str, signals: Signals, model: Ranker | None, params: HybridParams, data: EvalData, k: int
) -> tuple[HybridRecommender, dict[str, float]]:
    recommender = HybridRecommender(name, signals, model, params)
    recording = Recording(recommender)
    result = evaluate(recording, data, k=k)
    result["profile.similarity"] = round(within_list_similarity(signals, recording.lists), 4)
    return recommender, result


def within_list_similarity(signals: Signals, lists: list[list[str]]) -> float:
    """Mean cosine between books in the same list (R3 embeddings): lower is more varied."""
    values = []
    for shown in lists:
        if len(shown) < 2:
            continue
        v = signals.vectors[[signals.row_of[w] for w in shown]]
        sims = v @ v.T
        n = len(shown)
        values.append(float((sims.sum() - np.trace(sims)) / (n * (n - 1))))
    return float(np.mean(values)) if values else 0.0


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--readers", type=int, default=3000)
    parser.add_argument("--val-readers", type=int, default=8000)
    parser.add_argument("--k", type=int, default=10)
    args = parser.parse_args()
    k = args.k

    catalogue = pd.read_parquet(DATA_DIR / "catalogue.parquet")
    train = pd.read_parquet(DATA_DIR / "train.parquet")
    indexed = catalogue.set_index("work_id")
    ids = [str(w) for w in indexed.index]
    reads = train["work_id"].value_counts()
    r2 = load_params()
    base = ProfileRecommender(indexed, popularity(indexed, reads, r2.reads_weight), r2)
    # R4 lists from training reads only, so no held-out reading leaks into a feature.
    also = also_read_lists(*read_together(train[["user_id", "work_id"]]), catalogue)
    with psycopg.connect(database_url()) as conn:
        vectors = load_vectors(conn, ids, 384)
    signals = Signals(base, indexed, reads, also, vectors)
    params = HybridParams()

    val = prepare(catalogue, train, pd.read_parquet(DATA_DIR / "val.parquet"), args.val_readers)
    readers = np.array(sorted(val.profiles))
    np.random.default_rng(7).shuffle(readers)
    cut = int(len(readers) * 0.7)
    fit, tune = subset(val, set(readers[:cut].tolist())), subset(val, set(readers[cut:].tolist()))
    print(f"fit readers {len(fit.profiles)}, tune readers {len(tune.profiles)}")

    def ndcg(result: dict[str, float]) -> float:
        return result[f"profile.ndcg@{k}"]

    # The hand-weighted mix.
    mix_grid = []
    for a, c in itertools.product(ALSO_WEIGHTS, CONTENT_WEIGHTS):
        _, result = scored("mix", signals, Mix(a, c), params, tune, k)
        mix_grid.append({"also_weight": a, "content_weight": c, "ndcg": ndcg(result)})
        print(mix_grid[-1])
    best_mix = max(mix_grid, key=lambda row: row["ndcg"])
    mix = Mix(best_mix["also_weight"], best_mix["content_weight"])

    # The learned ranker.
    features, labels, groups = training_set(signals, fit, params)
    print(f"training rows {len(labels)}, groups {len(groups)}, positives {int(labels.sum())}")
    ranker_grid = []
    trained: dict[tuple[int, int], ranker.BoosterRanker] = {}
    for leaves, trees in itertools.product(LEAVES, TREES):
        settings = ranker.RankerParams(num_leaves=leaves, n_estimators=trees)
        trained[(leaves, trees)] = ranker.train(features, labels, groups, settings)
        _, result = scored("ltr", signals, trained[(leaves, trees)], params, tune, k)
        ranker_grid.append({**asdict(settings), "ndcg": ndcg(result)})
        print(ranker_grid[-1])
    best_ranker = max(ranker_grid, key=lambda row: row["ndcg"])
    learned = trained[(int(best_ranker["num_leaves"]), int(best_ranker["n_estimators"]))]

    use_ranker = best_ranker["ndcg"] >= (1 + MIN_GAIN) * best_mix["ndcg"]
    chosen: Ranker = learned if use_ranker else mix

    # Ticked interests: the largest boost within TOLERANCE of no boost. Offline readers did not
    # tick anything, so accuracy alone would always say "ignore the parent".
    interest_grid = []
    for boost in INTEREST_BOOSTS:
        _, result = scored("boost", signals, chosen, replace(params, interest_boost=boost), tune, k)
        interest_grid.append({"interest_boost": boost, "ndcg": ndcg(result)})
        print(interest_grid[-1])
    floor = (1 - TOLERANCE) * interest_grid[0]["ndcg"]
    boost = max(row["interest_boost"] for row in interest_grid if row["ndcg"] >= floor)
    params = replace(params, interest_boost=boost)

    # Variety: the lowest lambda within TOLERANCE of plain ranking.
    mmr_grid = []
    for lam in LAMBDAS:
        _, result = scored("mmr", signals, chosen, replace(params, mmr_lambda=lam), tune, k)
        mmr_grid.append(
            {
                "mmr_lambda": lam,
                "ndcg": ndcg(result),
                "similarity": result["profile.similarity"],
                "author_variety": result["profile.author_variety"],
            }
        )
        print(mmr_grid[-1])
    plain = mmr_grid[0]["ndcg"]
    lam = min(row["mmr_lambda"] for row in mmr_grid if row["ndcg"] >= (1 - TOLERANCE) * plain)
    final = replace(params, mmr_lambda=lam)

    test = prepare(catalogue, train, pd.read_parquet(DATA_DIR / "test.parquet"), args.readers)
    cat = Catalogue(indexed)
    results: dict[str, dict[str, float]] = {}
    baselines: list[Recommender] = [CountPopularity(cat, train), base]
    for model in baselines:
        recording = Recording(model)
        results[model.name] = evaluate(recording, test, k=k)
        results[model.name]["profile.similarity"] = round(
            within_list_similarity(signals, recording.lists), 4
        )
    variants: list[tuple[str, Ranker | None, HybridParams]] = [
        ("r5-candidates-r2-order", None, params),
        ("r5-mix", mix, params),
        ("r5-ltr", learned, params),
        (f"r5-shipped ({'ltr' if use_ranker else 'mix'} + mmr {lam})", chosen, final),
    ]
    for name, scorer, hp in variants:
        _, results[name] = scored(name, signals, scorer, hp, test, k)

    shipped = R5Params(
        ranker="ltr" if use_ranker else "mix",
        also_weight=best_mix["also_weight"],
        content_weight=best_mix["content_weight"],
        mmr_lambda=lam,
        interest_boost=boost,
    )
    R5_PARAMS_FILE.write_text(json.dumps(asdict(shipped), indent=2) + "\n", encoding="utf-8")
    if use_ranker:
        learned.save()
    elif ranker.RANKER_FILE.exists():
        ranker.RANKER_FILE.unlink()

    report = {
        "k": k,
        "readers": args.readers,
        "fit_readers": len(fit.profiles),
        "tune_readers": len(tune.profiles),
        "training_rows": len(labels),
        "shipped": asdict(shipped),
        "mix_grid": mix_grid,
        "ranker_grid": ranker_grid,
        "interest_grid": interest_grid,
        "mmr_grid": mmr_grid,
        "importance": feature_importance(learned),
        "test": results,
    }
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    (REPORTS_DIR / "r5-hybrid.json").write_text(json.dumps(report, indent=2), "utf-8")
    (REPORTS_DIR / "r5-hybrid.md").write_text(to_markdown(report), "utf-8")
    print(to_markdown(report))


def feature_importance(learned: ranker.BoosterRanker) -> dict[str, float]:
    """Share of the model's total gain from each feature."""
    gains = learned.booster.feature_importance(importance_type="gain")
    total = float(gains.sum()) or 1.0
    names = learned.booster.feature_name()
    return {
        n: round(float(g) / total, 3)
        for n, g in sorted(zip(names, gains, strict=True), key=lambda p: -p[1])
    }


def to_markdown(report: dict[str, object]) -> str:
    k = report["k"]
    results = report["test"]
    assert isinstance(results, dict)
    columns = [
        f"profile.recall@{k}",
        f"profile.ndcg@{k}",
        "profile.coverage",
        "profile.author_variety",
        "profile.similarity",
    ]
    lines = [
        f"# R5: hybrid ranking and variety (k = {k}, {report['readers']} test readers)",
        "",
        f"Ranker trained on {report['fit_readers']} validation readers "
        f"({report['training_rows']} candidate rows); settings, the mix weights and the variety "
        f"strength chosen on {report['tune_readers']} other validation readers. Shipped: "
        f"`{json.dumps(report['shipped'])}`.",
        "",
        "`profile.similarity` is the mean cosine between books in one list (lower is more varied).",
        "",
        "| model | " + " | ".join(columns) + " | age violations |",
        "|---|" + "---|" * (len(columns) + 1),
    ]
    for name, values in results.items():
        cells = " | ".join(f"{values.get(c, float('nan')):.4f}" for c in columns)
        lines.append(f"| {name} | {cells} | {values['profile.age_violations']:.0f} |")
    lines += ["", "## Interest boost (tune readers)", "", "| boost | NDCG |", "|---|---|"]
    interest = report["interest_grid"]
    assert isinstance(interest, list)
    lines += [f"| {row['interest_boost']} | {row['ndcg']:.4f} |" for row in interest]
    lines += ["", "## Variety (tune readers)", "", "| lambda | NDCG | similarity | authors |"]
    lines.append("|---|---|---|---|")
    mmr = report["mmr_grid"]
    assert isinstance(mmr, list)
    for row in mmr:
        lines.append(
            f"| {row['mmr_lambda']} | {row['ndcg']:.4f} | {row['similarity']:.4f} | "
            f"{row['author_variety']:.4f} |"
        )
    lines += ["", "## What the ranker relies on (share of gain)", ""]
    importance = report["importance"]
    assert isinstance(importance, dict)
    lines += [f"- {name}: {share}" for name, share in importance.items()]
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    main()
