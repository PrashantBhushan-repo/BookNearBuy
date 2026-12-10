"""
R4: collaborative filtering with ALS (alternating least squares, the `implicit` library).

ALS learns a short vector for every book from who read what: books read by the same kinds of
readers end up with similar vectors. It is trained only on goodbooks-10k, public and anonymous
reading lists of adults, never on anything about our users. We do not keep any child's history
(DPDP Act section 9(3)), so on BookNearBuy the vectors serve "readers of this also read", from
one book to another; nobody's own list is ever used.
"""

import importlib
import os
from dataclasses import dataclass
from typing import Any

import numpy as np
import pandas as pd
import scipy.sparse as sp

from app.content.embed import Matrix

# implicit warns, and runs slower, when OpenBLAS starts its own threads inside its threads.
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")


@dataclass(frozen=True)
class AlsParams:
    factors: int = 64
    regularization: float = 0.05
    iterations: int = 20
    # How much more a read counts than an unknown pair: confidence = 1 + alpha.
    alpha: float = 20.0
    # True: rank by cosine (how alike two books are, whatever their popularity). False: by the
    # raw dot product, which also favours books many readers share, as ALS itself ranks.
    normalise: bool = True


def train_item_vectors(
    interactions: pd.DataFrame, params: AlsParams, seed: int = 7
) -> tuple[list[str], Matrix]:
    """
    interactions: one row per (user_id, work_id) read. Returns the work ids and one
    vector per work: L2-normalised (a dot product is then a cosine) when params.normalise.
    """
    users = pd.Index(interactions["user_id"].unique())
    works = pd.Index(interactions["work_id"].astype(str).unique())
    rows = users.get_indexer(interactions["user_id"])
    cols = works.get_indexer(interactions["work_id"].astype(str))
    values = np.full(len(rows), params.alpha, dtype=np.float32)
    user_items = sp.csr_matrix((values, (rows, cols)), shape=(len(users), len(works)))

    # Imported here: implicit ships no type information.
    als: Any = importlib.import_module("implicit.cpu.als")
    model = als.AlternatingLeastSquares(
        factors=params.factors,
        regularization=params.regularization,
        iterations=params.iterations,
        random_state=seed,
    )
    model.fit(user_items, show_progress=False)
    vectors = np.asarray(model.item_factors, dtype=np.float32)
    if not params.normalise:
        return [str(w) for w in works], vectors
    norms = np.linalg.norm(vectors, axis=1, keepdims=True)
    return [str(w) for w in works], (vectors / np.where(norms == 0, 1.0, norms)).astype(np.float32)


def aligned(ids: list[str], trained_ids: list[str], vectors: Matrix) -> Matrix:
    """Vectors in the order of `ids`; a zero row (matches nothing) for books ALS never saw."""
    position = {w: i for i, w in enumerate(trained_ids)}
    out = np.zeros((len(ids), vectors.shape[1]), dtype=np.float32)
    for row, work in enumerate(ids):
        if work in position:
            out[row] = vectors[position[work]]
    return out
