"""
Builds the R1 dataset: `uv run python -m app.data.build`.

Writes data/processed/r1/: catalogue.parquet, train/val/test.parquet and manifest.json (sources,
file hashes, seed and counts), so every evaluation can say exactly which data it used.
"""

import json
from datetime import UTC, datetime

import pandas as pd

from app.data import goodbooks
from app.data.catalogue import load_catalogue, save
from app.data.paths import PROCESSED_DIR
from app.data.split import split_per_user

OUT_DIR = PROCESSED_DIR / "r1"
SEED = 7


def to_work_interactions(interactions: pd.DataFrame, mapping: pd.DataFrame) -> pd.DataFrame:
    """
    goodbooks book ids to our work ids. A reader's two entries for one work become one, keeping
    the best rating.
    """
    merged = interactions.merge(mapping[["book_id", "work_id"]], on="book_id")
    merged = merged.sort_values("rating", ascending=False).drop_duplicates(["user_id", "work_id"])
    return merged[["user_id", "work_id", "rating"]].reset_index(drop=True)


def main() -> None:
    hashes = goodbooks.download()
    catalogue = load_catalogue()
    mapping = goodbooks.match_to_catalogue(goodbooks.load_books(), catalogue)
    interactions = to_work_interactions(goodbooks.load_interactions(), mapping)
    parts = split_per_user(interactions, seed=SEED)

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    save(catalogue, OUT_DIR / "catalogue.parquet")
    for name, frame in parts.items():
        save(frame, OUT_DIR / f"{name}.parquet")
    manifest = {
        "built_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "seed": SEED,
        "sources": {
            "catalogue": "PostgreSQL works and editions (children aged 6 to 14)",
            "interactions": "goodbooks-10k, CC BY-SA 4.0, github.com/zygmuntz/goodbooks-10k",
        },
        "file_sha256": hashes,
        "counts": {
            "catalogue_works": len(catalogue),
            "goodbooks_books_matched": len(mapping),
            "matched_by": mapping["matched_by"].value_counts().to_dict(),
            "works_with_interactions": int(interactions["work_id"].nunique()),
            "readers": int(parts["train"]["user_id"].nunique()),
            **{f"{name}_rows": len(frame) for name, frame in parts.items()},
        },
    }
    (OUT_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(json.dumps(manifest["counts"], indent=2))


if __name__ == "__main__":
    main()
