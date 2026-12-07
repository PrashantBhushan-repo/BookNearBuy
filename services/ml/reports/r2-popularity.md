# R2: popularity blend and cold-start profiles (k = 10, 3000 readers)

Chosen on the validation split: `{"reads_weight": 0.75, "interest_boost": 0.1, "language_penalty": 0.5, "author_cap": 2}` (within 5% of the best NDCG@10, then the widest catalogue coverage). Scores below are on the test split.

| model | profile.recall@10 | profile.ndcg@10 | profile.coverage | profile.author_variety | age violations |
|---|---|---|---|---|---|
| open-library-popularity | 0.1144 | 0.0796 | 0.0085 | 0.8618 | 0 |
| count-popularity | 0.1944 | 0.1638 | 0.0110 | 0.6529 | 0 |
| interest-match | 0.0792 | 0.0740 | 0.2633 | 0.7773 | 0 |
| profile-blend | 0.1590 | 0.1355 | 0.0136 | 0.8838 | 0 |
