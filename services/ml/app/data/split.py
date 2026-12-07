"""Per-reader train, validation and test sets, reproducible from a seed."""

import numpy as np
import pandas as pd


def split_per_user(
    interactions: pd.DataFrame,
    *,
    seed: int = 7,
    test_share: float = 0.2,
    val_share: float = 0.1,
    min_items: int = 5,
) -> dict[str, pd.DataFrame]:
    """
    goodbooks-10k has no dates, so a time split is impossible. Instead each reader's books are
    shuffled with a fixed seed and cut: about 70% train, 10% validation, 20% test, at least one
    book in test. Readers with fewer than `min_items` books are left out: too little to learn from.
    No (reader, book) pair is ever in two sets.
    """
    counts = interactions.groupby("user_id")["work_id"].transform("size")
    kept = interactions[counts >= min_items].copy()
    rng = np.random.default_rng(seed)
    kept["r"] = rng.random(len(kept))
    kept = kept.sort_values(["user_id", "r"])
    kept["rank"] = kept.groupby("user_id").cumcount()
    n = kept.groupby("user_id")["work_id"].transform("size")
    n_test = np.maximum(1, np.floor(n * test_share)).astype(int)
    n_val = np.floor(n * val_share).astype(int)
    part = np.where(
        kept["rank"] < n_test, "test", np.where(kept["rank"] < n_test + n_val, "val", "train")
    )
    kept["part"] = part
    columns = ["user_id", "work_id", "rating"]
    return {
        name: kept.loc[kept["part"] == name, columns].reset_index(drop=True)
        for name in ("train", "val", "test")
    }
