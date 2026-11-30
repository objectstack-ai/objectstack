---
'@objectstack/knowledge-turso': patch
---

fix(knowledge-turso): a scoped search reads its passage table once a statement, and a request past its bound answers TIMEOUT, not "not ready"

Clause-②: no
Metadata-protocol: none

Before, a search with a record scope or a metadata filter ran its `WHERE` row by row in every part of the statement: the vector leg, the keyword leg's candidates, and the count of passages in scope behind the keyword weights. A metadata scope term reads each passage's JSON, so each of those was a pass over the whole passage table. The keyword leg's candidates were also computed twice in one statement, once for the weights and once for the ranks. On 59,621 one-passage records of 1,024 dimensions, a statement scoped to 3 policies took about 1.0 s locally, and a scoped search ran two or three such statements. On a remote libSQL (Turso) database each pass reads the table's pages over the network, and one statement went past the 10 s request bound.

Now a scoped or filtered statement reads its `WHERE` once, into the set of the passages in scope, and every other read of the passage table is a lookup by chunk id. The keyword leg's candidates are read once. The same measurement takes about 80 ms for 3 policies and 250 to 450 ms for a unit holding 10% of the passages, and an unscoped statement about 650 ms instead of 1.2 s. The hits are unchanged.

Any request that takes longer than `requestTimeoutMs` now answers `TIMEOUT` (504): a search, and also a write, a listing, a build step or a commit. Its message is "The knowledge store (libSQL) did not answer in time: a request to its database took longer than N ms." Before, it answered `SERVICE_UNAVAILABLE` (503) with "The knowledge store (libSQL) is not ready", which told a caller the store was down when one statement was slow. The operator text in `remedy` still names `requestTimeoutMs`.
