"""
Popularity for children's books, blended from three signals and kept within each age:

- reads: how many readers read the book (goodbooks-10k training readers, and later our own
  anonymous view counts, which are the same kind of signal);
- source: how many people logged it on Open Library;
Each is log-scaled (a book read by 10,000 is not 1,000 times better than one read by 10) and
scaled to 0..1, then mixed with a weight tuned on held-out readers.
"""

import numpy as np
import pandas as pd


def scaled_log(values: pd.Series) -> pd.Series:
    """log(1 + x), then 0..1 across the catalogue. All zeros stay zeros."""
    logged = pd.Series(np.log1p(values.astype(float).clip(lower=0).to_numpy()), index=values.index)
    top = float(logged.max())
    return logged / top if top > 0 else logged * 0


def popularity(catalogue: pd.DataFrame, reads: pd.Series, reads_weight: float) -> pd.Series:
    """
    One score per work_id (catalogue indexed by work_id). `reads` is a count per work_id; works
    without reads count 0. reads_weight = 1 uses only reads, 0 only Open Library.
    """
    counts = reads.reindex(catalogue.index).fillna(0)
    read_score = scaled_log(counts)
    source_score = scaled_log(catalogue["source_popularity"])
    # No reading data is "unknown", not "nobody reads it". Every Hindi and NCERT book is missing
    # from goodbooks-10k; scoring them 0 there would halve their rank. They keep their source score.
    read_score = read_score.where(counts > 0, source_score)
    return reads_weight * read_score + (1 - reads_weight) * source_score
