# R5: hybrid ranking and variety (k = 10, 3000 test readers)

Ranker trained on 5600 validation readers (930576 candidate rows); settings, the mix weights and the variety strength chosen on 2400 other validation readers. Shipped: `{"ranker": "ltr", "also_weight": 0.0, "content_weight": 0.1, "mmr_lambda": 0.9, "interest_boost": 0.0}`.

`profile.similarity` is the mean cosine between books in one list (lower is more varied).

| model | profile.recall@10 | profile.ndcg@10 | profile.coverage | profile.author_variety | profile.similarity | age violations |
|---|---|---|---|---|---|---|
| count-popularity | 0.1918 | 0.1610 | 0.0113 | 0.6523 | 0.1210 | 0 |
| profile-blend | 0.1570 | 0.1330 | 0.0144 | 0.8653 | 0.0768 | 0 |
| r5-candidates-r2-order | 0.1987 | 0.1602 | 0.0145 | 0.8372 | 0.0794 | 0 |
| r5-mix | 0.1977 | 0.1602 | 0.0145 | 0.8303 | 0.0820 | 0 |
| r5-ltr | 0.2166 | 0.1823 | 0.0170 | 0.7904 | 0.0865 | 0 |
| r5-shipped (ltr + mmr 0.9) | 0.2133 | 0.1772 | 0.0188 | 0.8968 | 0.0672 | 0 |

## Interest boost (tune readers)

| boost | NDCG |
|---|---|
| 0.0 | 0.1341 |
| 0.1 | 0.1179 |
| 0.2 | 0.1037 |
| 0.3 | 0.0968 |
| 0.5 | 0.0881 |

## Variety (tune readers)

| lambda | NDCG | similarity | authors |
|---|---|---|---|
| 1.0 | 0.1341 | 0.0858 | 0.7974 |
| 0.9 | 0.1298 | 0.0670 | 0.8987 |
| 0.8 | 0.1249 | 0.0537 | 0.9676 |
| 0.7 | 0.1198 | 0.0454 | 0.9989 |
| 0.6 | 0.1155 | 0.0407 | 0.9997 |
| 0.5 | 0.1100 | 0.0353 | 0.9998 |

## What the ranker relies on (share of gain)

- reads: 0.408
- r2_score: 0.298
- also_score: 0.092
- content_sim: 0.082
- source: 0.047
- age_width: 0.037
- age_gap: 0.012
- also_hits: 0.012
- kind: 0.009
- interest_share: 0.003
- interests_matched: 0.001
- has_reads: 0.0
- language_ok: 0.0
- language_known: 0.0
