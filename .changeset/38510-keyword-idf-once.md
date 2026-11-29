---
'@objectstack/knowledge-pgvector': patch
---

perf(knowledge-pgvector): the keyword leg computes each term's IDF once per search, not once per candidate row

Clause-②: no
Metadata-protocol: none

The keyword score evaluated `ln(1.0 + (n - d + 0.5) / (d + 0.5))` for every term on every candidate row. A Chinese, Japanese or Korean question carries up to 16 pieces, and a piece that most passages hold makes nearly every row a candidate, so most of a search went to those `ln()` calls. Each term's weight is now computed once, in a materialized step, and a candidate's score multiplies its hits by those weights. The arithmetic stays `numeric`, so every score, and every tie, is the one the per-row form gave: search results and their order do not change. On a 67,447-passage bench of 218 unspaced Chinese questions, keyword-leg p95 went from about 3.9 s to about 1.6 s. No extension, no index and no fingerprint change; nothing to do on upgrade.
