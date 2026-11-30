---
'@objectstack/knowledge-turso': patch
---

perf(knowledge-turso): the keyword leg is computed once a search, and a scope too narrow for the approximate pass goes straight to the exact scan

Clause-②: no
Metadata-protocol: none

Before, every vector statement of one search carried the keyword leg. When the approximate pass fell short and a wider pass or the exact scan followed, the keyword terms (up to 16, the two-character ones matched by `LIKE` over every row in scope) were matched again in each statement. Only a scope of record ids alone was checked for being too narrow for the approximate pass. A scope with a parent (metadata) term or a metadata filter always took the one-bit pass first, then often a pass over 10 times the candidates, then the exact scan.

Now the first statement of a search computes the keyword leg, and a statement after it binds the ranks the first one answered. A scope with a parent term, or a metadata filter, has its share of the passages estimated from 256 rows of the table, read by rowid (no pass over the table). Under the same cut as a record scope (25% of the passages at the default over-fetch), it goes straight to the exact scan. On 59,621 one-passage records of 1,024 dimensions (`topK` 40, a 16-term Chinese question), a search scoped to 3 policies took about 80 ms instead of 190 ms, one scoped to a unit holding 1.7% of the passages about 150 ms instead of 310 to 680 ms, and one holding 10% about 240 ms instead of 570 to 700 ms. The hits are those of the exact scan, as before.

The question is still embedded once per call to the adapter. The knowledge service's second round makes a second call, so it embeds the question again.
