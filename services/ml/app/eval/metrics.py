"""Ranking metrics. Each takes one reader's recommended list and the books they actually read."""

import math
from collections.abc import Sequence


def recall_at_k(recommended: Sequence[str], relevant: set[str], k: int) -> float:
    """Share of the reader's held-out books found in the top k."""
    if not relevant:
        return 0.0
    return len(set(recommended[:k]) & relevant) / len(relevant)


def ndcg_at_k(recommended: Sequence[str], relevant: set[str], k: int) -> float:
    """
    Like recall, but a hit at position 1 is worth more than a hit at position 10 (divided by
    log2(position + 1)), scaled so a perfect list scores 1.
    """
    if not relevant:
        return 0.0
    dcg = sum(1 / math.log2(i + 2) for i, item in enumerate(recommended[:k]) if item in relevant)
    ideal = sum(1 / math.log2(i + 2) for i in range(min(k, len(relevant))))
    return dcg / ideal


def hit_at_k(recommended: Sequence[str], relevant: set[str], k: int) -> float:
    """1 if at least one held-out book is in the top k."""
    return 1.0 if set(recommended[:k]) & relevant else 0.0


def author_variety(recommended: Sequence[str], author_of: dict[str, str], k: int) -> float:
    """Distinct authors in the top k, divided by k: 1.0 means no author twice."""
    top = recommended[:k]
    if not top:
        return 0.0
    return len({author_of.get(item, item) for item in top}) / len(top)


def age_violations(
    recommended: Sequence[str], age_range: dict[str, tuple[int, int]], age: int, k: int
) -> int:
    """Books in the top k whose reading age does not include the reader's age. Must be 0."""
    return sum(
        1 for item in recommended[:k] if not (age_range[item][0] <= age <= age_range[item][1])
    )
