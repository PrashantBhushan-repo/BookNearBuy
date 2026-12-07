"""
Measures R3 against R1 and R2: `pnpm --filter @booknearbuy/ml eval:r3`
(needs `uv sync --group embed`, the R1 dataset and book embeddings in PostgreSQL, which the
worker's content job, or POST /content/refresh, writes).

1. Home page: R2's recommender with interest matches by meaning added on top of the keywords.
   The share of books that count as matching an interest is tuned on the validation split.
   The rule, as in R2: keep accuracy within 5% of R2, then take the widest catalogue coverage.
2. "Related": books closest by embedding, and a hybrid (opened together first, then by
   embedding), next to co-occurrence and popularity.
3. Writes services/ml/reports/r3-content.md and .json. Interest matching by meaning is
   measured but not shipped (see DECISION).
"""

import argparse
import json

import numpy as np
import pandas as pd
import psycopg

from app.content.embed import MODEL_NAME, SentenceEncoder
from app.content.refresh import load_vectors
from app.data.catalogue import database_url
from app.data.paths import PROCESSED_DIR, REPORTS_DIR
from app.eval.baselines import Catalogue, CoOccurrence, CountPopularity, Recommender
from app.eval.harness import evaluate, prepare
from app.models.blend import popularity
from app.models.content import INTEREST_DESCRIPTIONS, ContentRelated, interest_matches
from app.models.profile_recommender import ProfileRecommender
from app.models.store import load_params

DATA_DIR = PROCESSED_DIR / "r1"
SHARES = (0.0, 0.02, 0.05, 0.1, 0.2)
TOLERANCE = 0.05
# Decided after a manual check on 2026-12-07 (docs/LEARNINGS.md, R3).
SHIPPED_SHARE = 0.0
DECISION = (
    "Interest matching by meaning is not used on the website. The metric barely moves (NDCG "
    "flat, coverage +0.1 points) and a manual check found wrong books: at 20% the space shelf "
    "took a Tamil language textbook and a novel about grief; even at 2% it took mostly general "
    "science textbooks. Shelves stay keyword-only (R2). 'More like this' ships: every book gets "
    "a list, while 'families also opened' needs pairs that most books do not have yet."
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
    with psycopg.connect(database_url()) as conn:
        vectors = load_vectors(conn, ids, 384)
    missing = int((np.linalg.norm(vectors, axis=1) == 0).sum())
    print(f"{len(ids)} books, {missing} without an embedding")

    interest_vectors = SentenceEncoder().encode(list(INTEREST_DESCRIPTIONS.values()))
    r2 = load_params()
    pop = popularity(indexed, train["work_id"].value_counts(), r2.reads_weight)

    def profile_model(share: float) -> ProfileRecommender:
        extra = interest_matches(vectors, interest_vectors, share)
        return ProfileRecommender(indexed, pop, r2, extra)

    val = prepare(catalogue, train, pd.read_parquet(DATA_DIR / "val.parquet"), readers=args.readers)
    grid = []
    for share in SHARES:
        result = evaluate(profile_model(share), val, k=k)
        grid.append(
            {
                "interest_share": share,
                "ndcg": result[f"profile.ndcg@{k}"],
                "coverage": result["profile.coverage"],
            }
        )
        print(grid[-1])
    r2_ndcg = grid[0]["ndcg"]
    near = [row for row in grid if row["ndcg"] >= (1 - TOLERANCE) * r2_ndcg]
    best = max(near, key=lambda row: (row["coverage"], row["ndcg"]))
    # The metric's pick, shown for the record. What ships is a person's decision after reading
    # the books each share adds to a shelf (DECISION above): the metric cannot see a wrong shelf.
    metric_pick = best["interest_share"]

    test = prepare(
        catalogue, train, pd.read_parquet(DATA_DIR / "test.parquet"), readers=args.readers
    )
    cat = Catalogue(indexed)
    titles = [str(t) for t in indexed["title"]]
    r2_model = profile_model(0.0)
    r3_model = profile_model(SHIPPED_SHARE)
    pairs = CoOccurrence(cat, train)
    models: list[Recommender] = [
        CountPopularity(cat, train),
        pairs,
        r2_model,
        ContentRelated("r3-content", r3_model, vectors, titles),
        ContentRelated("r3-hybrid", r3_model, vectors, titles, pairs=pairs),
    ]
    results = {model.name: evaluate(model, test, k=k) for model in models}

    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    report = {
        "k": k,
        "readers": args.readers,
        "books": len(ids),
        "without_embedding": missing,
        "metric_pick": metric_pick,
        "shipped_share": SHIPPED_SHARE,
        "decision": DECISION,
        "grid": grid,
        "test": results,
    }
    (REPORTS_DIR / "r3-content.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    (REPORTS_DIR / "r3-content.md").write_text(to_markdown(report), encoding="utf-8")
    print(to_markdown(report))


def to_markdown(report: dict[str, object]) -> str:
    k = report["k"]
    results = report["test"]
    grid = report["grid"]
    assert isinstance(results, dict) and isinstance(grid, list)
    columns = [
        f"profile.ndcg@{k}",
        "profile.coverage",
        f"related.recall@{k}",
        f"related.ndcg@{k}",
        "related.author_variety",
    ]
    lines = [
        f"# R3: content embeddings (k = {k}, {report['readers']} readers)",
        "",
        f"Model `{MODEL_NAME}`; {report['books']} books, {report['without_embedding']} without "
        "an embedding. Generated by `pnpm --filter @booknearbuy/ml eval:r3`.",
        "",
        "## Interest matching by meaning (validation split)",
        "",
        "| share of books per interest | profile NDCG@10 | coverage |",
        "|---|---|---|",
        *[
            f"| {row['interest_share']} | {row['ndcg']:.4f} | {row['coverage']:.4f} |"
            for row in grid
        ],
        "",
        f"The R2 rule (within 5% of R2's NDCG, then widest coverage) would pick "
        f"{report['metric_pick']}. Shipped: {report['shipped_share']}.",
        "",
        f"**Decision.** {report['decision']}",
        "",
        "## Test split",
        "",
        "| model | " + " | ".join(columns) + " | age violations |",
        "|---|" + "---|" * (len(columns) + 1),
    ]
    for name, values in results.items():
        cells = " | ".join(f"{values[c]:.4f}" for c in columns)
        violations = values["profile.age_violations"] + values["related.age_violations"]
        lines.append(f"| {name} | {cells} | {violations:.0f} |")
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    main()
