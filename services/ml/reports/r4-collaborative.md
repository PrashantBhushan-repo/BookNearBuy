# R4: collaborative filtering (k = 10, 3000 readers)

ALS trained on goodbooks-10k training reads only. Of 6546 books, 1155 have an ALS vector (they appear in goodbooks) and 6546 have a content embedding (R3).

Chosen on the validation split by related NDCG@10: `{"factors": 8, "regularization": 0.01, "iterations": 20, "alpha": 20.0, "normalise": false}`.
Scores below are on the test split (the "related" task: one book a reader read, find
the books they read later).

| model | related.recall@10 | related.ndcg@10 | related.hit@10 | related.author_variety | age violations |
|---|---|---|---|---|---|
| count-popularity | 0.1549 | 0.1148 | 0.4427 | 0.5170 | 0 |
| co-occurrence | 0.1807 | 0.1382 | 0.5007 | 0.5750 | 0 |
| co-occurrence-normalised | 0.1576 | 0.1198 | 0.4377 | 0.6363 | 0 |
| co-occurrence-capped | 0.1551 | 0.1232 | 0.4617 | 0.7786 | 0 |
| r3-content | 0.0329 | 0.0347 | 0.1133 | 0.8777 | 0 |
| r4-als | 0.1265 | 0.0981 | 0.3663 | 0.8066 | 0 |
| r4-layered | 0.1804 | 0.1381 | 0.4993 | 0.5753 | 0 |

## Decision

Shipped: co-occurrence-capped (app/content/also_read.py), books the same readers also read, at most two per author and no second copy of a title. ALS was less accurate than plain counts at every setting tried, and the layered list gained nothing over counts alone, so ALS is not shipped. The author cap costs about 11% of NDCG (0.138 to 0.123) and raises author variety from 0.58 to 0.78: one series no longer fills the shelf, which matters more to a child browsing than the last hundredth of accuracy.
