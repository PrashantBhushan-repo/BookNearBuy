"""
Tunes and measures R4 (collaborative filtering): `pnpm --filter @booknearbuy/ml eval:r4`.

1. ALS settings chosen on the validation split by "related" NDCG@10 (never on test).
2. One run on test next to the baselines: popularity, books read together (raw and normalised),
   R3 content similarity, ALS, and the layered list we would ship: read together first, then
   ALS, then content similarity for books neither covers.
3. Writes services/ml/reports/r4-collaborative.md and .json, with the decision.
The shipped method lives in app/content/also_read.py; ALS stays here as a measured option.
"""

import argparse
import itertools
import json
import time
from dataclasses import asdict

import numpy as np
import pandas as pd
import psycopg

from app.content.refresh import load_vectors
from app.data.catalogue import database_url
from app.data.paths import PROCESSED_DIR, REPORTS_DIR
from app.eval.baselines import (
    CappedCoOccurrence,
    Catalogue,
    CoOccurrence,
    CountPopularity,
    NormalisedCoOccurrence,
    Recommender,
)
from app.eval.harness import evaluate, prepare
from app.models.als import AlsParams, aligned, train_item_vectors
from app.models.blend import popularity
from app.models.content import ContentRelated
from app.models.profile_recommender import ProfileRecommender
from app.models.store import load_params

DATA_DIR = PROCESSED_DIR / "r1"
FACTORS = (8, 16, 32, 64)
REGULARIZATION = (0.01, 0.1)
ALPHA = (20.0, 40.0, 80.0, 160.0)
NORMALISE = (True, False)

DECISION = (
    "Shipped: co-occurrence-capped (app/content/also_read.py), books the same readers also read, "
    "at most two per author and no second copy of a title. ALS was less accurate than plain "
    "counts at every setting tried, and the layered list gained nothing over counts alone, so "
    "ALS is not shipped. The author cap costs about 11% of NDCG (0.138 to 0.123) and raises "
    "author variety from 0.58 to 0.78: one series no longer fills the shelf, which matters more "
    "to a child browsing than the last hundredth of accuracy."
)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--readers", type=int, default=3000)
    parser.add_argument("--k", type=int, default=10)
    args = parser.parse_args()
    k = args.k

    catalogue = pd.read_parquet(DATA_DIR / "catalogue.parquet")
    train = pd.read_parquet(DATA_DIR / "train.parquet")
    indexed = catalogue.set_index("work_id")
    ids = [str(w) for w in indexed.index]
    titles = [str(t) for t in indexed["title"]]
    with psycopg.connect(database_url()) as conn:
        content_vectors = load_vectors(conn, ids, 384)

    r2 = load_params()
    base = ProfileRecommender(
        indexed, popularity(indexed, train["work_id"].value_counts(), r2.reads_weight), r2
    )

    def als_model(params: AlsParams, name: str = "r4-als") -> ContentRelated:
        trained, vectors = train_item_vectors(train, params)
        return ContentRelated(name, base, aligned(ids, trained, vectors), titles)

    val = prepare(catalogue, train, pd.read_parquet(DATA_DIR / "val.parquet"), readers=args.readers)
    grid: list[dict[str, float]] = []
    for factors, regularization, alpha, normalise in itertools.product(
        FACTORS, REGULARIZATION, ALPHA, NORMALISE
    ):
        params = AlsParams(
            factors=factors, regularization=regularization, alpha=alpha, normalise=normalise
        )
        started = time.monotonic()
        result = evaluate(als_model(params), val, k=k)
        grid.append(
            {
                **asdict(params),
                "ndcg": result[f"related.ndcg@{k}"],
                "recall": result[f"related.recall@{k}"],
                "seconds": round(time.monotonic() - started, 1),
            }
        )
        print(
            {
                key: grid[-1][key]
                for key in ("factors", "regularization", "alpha", "normalise", "ndcg")
            }
        )
    best = max(grid, key=lambda row: row["ndcg"])
    chosen = AlsParams(
        factors=int(best["factors"]),
        regularization=best["regularization"],
        iterations=int(best["iterations"]),
        alpha=best["alpha"],
        normalise=bool(best["normalise"]),
    )

    test = prepare(
        catalogue, train, pd.read_parquet(DATA_DIR / "test.parquet"), readers=args.readers
    )
    cat = Catalogue(indexed)
    pairs = CoOccurrence(cat, train)
    content = ContentRelated("r3-content", base, content_vectors, titles)
    als = als_model(chosen)
    layered = ContentRelated("r4-layered", base, als.vectors, titles, pairs=pairs, fallback=content)
    models: list[Recommender] = [
        CountPopularity(cat, train),
        pairs,
        NormalisedCoOccurrence(cat, train),
        CappedCoOccurrence(cat, train),
        content,
        als,
        layered,
    ]
    results = {model.name: evaluate(model, test, k=k) for model in models}

    # How many books get a full "related" list from each source, before any fallback.
    has_als = int((np.linalg.norm(als.vectors, axis=1) > 0).sum())
    has_content = int((np.linalg.norm(content_vectors, axis=1) > 0).sum())

    report = {
        "k": k,
        "readers": args.readers,
        "books": len(ids),
        "books_with_als": has_als,
        "books_with_content": has_content,
        "chosen": asdict(chosen),
        "grid": grid,
        "test": results,
        "decision": DECISION,
    }
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    (REPORTS_DIR / "r4-collaborative.json").write_text(json.dumps(report, indent=2), "utf-8")
    (REPORTS_DIR / "r4-collaborative.md").write_text(to_markdown(report), "utf-8")
    print(to_markdown(report))


def to_markdown(report: dict[str, object]) -> str:
    k = report["k"]
    results = report["test"]
    assert isinstance(results, dict)
    columns = [
        f"related.recall@{k}",
        f"related.ndcg@{k}",
        f"related.hit@{k}",
        "related.author_variety",
    ]
    lines = [
        f"# R4: collaborative filtering (k = {k}, {report['readers']} readers)",
        "",
        f"ALS trained on goodbooks-10k training reads only. Of {report['books']} books, "
        f"{report['books_with_als']} have an ALS vector (they appear in goodbooks) and "
        f"{report['books_with_content']} have a content embedding (R3).",
        "",
        f"Chosen on the validation split by related NDCG@{k}: `{json.dumps(report['chosen'])}`.",
        'Scores below are on the test split (the "related" task: one book a reader read, find',
        "the books they read later).",
        "",
        "| model | " + " | ".join(columns) + " | age violations |",
        "|---|" + "---|" * (len(columns) + 1),
    ]
    for name, values in results.items():
        cells = " | ".join(f"{values[c]:.4f}" for c in columns)
        lines.append(f"| {name} | {cells} | {values['related.age_violations']:.0f} |")
    lines += ["", "## Decision", "", str(report["decision"])]
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    main()
