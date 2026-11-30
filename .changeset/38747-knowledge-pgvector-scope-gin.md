---
'@objectstack/knowledge-pgvector': patch
---

fix(knowledge-pgvector): a search narrowed by a metadata scope term reads only the passages in scope, through a GIN index on `metadata`

Clause-②: no
Metadata-protocol: none

- The passage table of each width now has a GIN index on `metadata` (`jsonb_path_ops`), named `knowledge_vec_d<width>_metadata`. A new table is made with it. A table made by an earlier release gets it at its first search with a `metadata` scope term: the store looks the index up and creates it when absent (`CREATE INDEX IF NOT EXISTS`, not `CONCURRENTLY`), which holds the table's writes, not its reads, while it builds — on 58,500 passages of 1024 dimensions it took about 32 ms, then about 0.26 s of `ANALYZE`. A database role that may not create it gets the search refused `SERVICE_UNAVAILABLE` (503) with the statement to run in `remedy`, as the keyword index already does.
- A `metadata` scope term is now written as containment the index serves — for each id, `{field: id}` and `{field: [id]}`, and the same two as a number when the id is how PostgreSQL prints a number — ANDed with the exact match it had before. So the vector leg, the keyword leg's candidates and its passage count read the passages in scope through the index instead of computing the distance of every passage of the generation; on a seeded table of 58,500 passages, one scoped vector-leg statement went from about 300 ms (sequential scan) to about 2 ms (bitmap index scan). Results are unchanged for every kind of stored value: a string, a number, a list of strings or numbers, a missing value, `null`, an object, a boolean.
