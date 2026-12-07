# R2: popularity blend and cold-start profiles (k = 10, 3000 readers)

Chosen on the validation split: `{"reads_weight": 1.0, "interest_boost": 0.1, "language_penalty": 0.5, "author_cap": 2}` (within 5% of the best NDCG@10, then the widest catalogue coverage). Scores below are on the test split.

| model | profile.recall@10 | profile.ndcg@10 | profile.coverage | profile.author_variety | age violations |
|---|---|---|---|---|---|
| open-library-popularity | 0.1174 | 0.0901 | 0.0086 | 0.7843 | 0 |
| count-popularity | 0.1918 | 0.1610 | 0.0113 | 0.6523 | 0 |
| interest-match | 0.0854 | 0.0786 | 0.2672 | 0.7784 | 0 |
| profile-blend | 0.1556 | 0.1322 | 0.0144 | 0.8649 | 0 |
