"""
Tunes the R2 popularity blend and profile recommender: `uv run python -m app.eval.tune_r2`.

1. Grid search on the validation split (never on test), maximising home-page NDCG@10.
2. One run on the test split with the chosen settings, next to the R1 baselines.
3. Writes the chosen settings to services/ml/models/r2-params.json (used by the feed builder)
   and the comparison to services/ml/reports/r2-popularity.md and .json.
"""

import argparse
import itertools
import json
from dataclasses import asdict

import pandas as pd

from app.data.paths import PROCESSED_DIR, REPORTS_DIR
from app.eval.baselines import Catalogue, CountPopularity, InterestMatch, SourcePopularity
from app.eval.harness import evaluate, prepare
from app.models.blend import popularity
from app.models.profile_recommender import Params, ProfileRecommender
from app.models.store import PARAMS_FILE

DATA_DIR = PROCESSED_DIR / "r1"
READS_WEIGHTS = (0.0, 0.25, 0.5, 0.75, 1.0)
INTEREST_BOOSTS = (0.0, 0.05, 0.1, 0.25, 0.5, 1.0)
TOLERANCE = 0.05


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--readers", type=int, default=3000)
    parser.add_argument("--k", type=int, default=10)
    args = parser.parse_args()
    k = args.k

    catalogue = pd.read_parquet(DATA_DIR / "catalogue.parquet")
    train = pd.read_parquet(DATA_DIR / "train.parquet")
    indexed = catalogue.set_index("work_id")
    reads = train["work_id"].value_counts()

    val = prepare(catalogue, train, pd.read_parquet(DATA_DIR / "val.parquet"), readers=args.readers)
    grid: list[dict[str, float]] = []
    for reads_weight, boost in itertools.product(READS_WEIGHTS, INTEREST_BOOSTS):
        params = Params(reads_weight=reads_weight, interest_boost=boost)
        model = ProfileRecommender(indexed, popularity(indexed, reads, reads_weight), params)
        result = evaluate(model, val, k=k)
        grid.append(
            {
                "reads_weight": reads_weight,
                "interest_boost": boost,
                "ndcg": result[f"profile.ndcg@{k}"],
                "recall": result[f"profile.recall@{k}"],
                "coverage": result["profile.coverage"],
            }
        )
        row = grid[-1]
        print(
            f"reads={reads_weight} boost={boost} ndcg={row['ndcg']:.4f} cov={row['coverage']:.4f}"
        )
    # Pure accuracy picks plain popularity (the held-out books are mostly famous ones) and
    # ignores the parent's interests. So: among settings within 5% of the best NDCG, take the one
    # that shows the most of the catalogue.
    top_ndcg = max(row["ndcg"] for row in grid)
    near_best = [row for row in grid if row["ndcg"] >= (1 - TOLERANCE) * top_ndcg]
    best = max(near_best, key=lambda row: (row["coverage"], row["ndcg"]))
    chosen = Params(reads_weight=best["reads_weight"], interest_boost=best["interest_boost"])

    test = prepare(
        catalogue, train, pd.read_parquet(DATA_DIR / "test.parquet"), readers=args.readers
    )
    cat = Catalogue(indexed)
    final = ProfileRecommender(indexed, popularity(indexed, reads, chosen.reads_weight), chosen)
    results = {
        model.name: evaluate(model, test, k=k)
        for model in (
            SourcePopularity(cat),
            CountPopularity(cat, train),
            InterestMatch(cat, train),
            final,
        )
    }

    PARAMS_FILE.parent.mkdir(parents=True, exist_ok=True)
    PARAMS_FILE.write_text(json.dumps(asdict(chosen), indent=2) + "\n", encoding="utf-8")
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    report = {
        "k": k,
        "readers": args.readers,
        "chosen": asdict(chosen),
        "grid": grid,
        "test": results,
    }
    (REPORTS_DIR / "r2-popularity.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    (REPORTS_DIR / "r2-popularity.md").write_text(to_markdown(report), encoding="utf-8")
    print(to_markdown(report))


def to_markdown(report: dict[str, object]) -> str:
    k = report["k"]
    results = report["test"]
    assert isinstance(results, dict)
    columns = [
        f"profile.recall@{k}",
        f"profile.ndcg@{k}",
        "profile.coverage",
        "profile.author_variety",
    ]
    lines = [
        f"# R2: popularity blend and cold-start profiles (k = {k}, {report['readers']} readers)",
        "",
        f"Chosen on the validation split: `{json.dumps(report['chosen'])}` (within 5% of the "
        "best NDCG@10, then the widest catalogue coverage). Scores below are on the test split.",
        "",
        "| model | " + " | ".join(columns) + " | age violations |",
        "|---|" + "---|" * (len(columns) + 1),
    ]
    for name, values in results.items():
        cells = " | ".join(f"{values[c]:.4f}" for c in columns)
        lines.append(f"| {name} | {cells} | {values['profile.age_violations']:.0f} |")
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    main()
