---
'@objectstack/skills': patch
---

docs(skills): objectstack-api says the per-object batch routes check a row's version, and answer a stale row inside a 207

Clause-②: no
Metadata-protocol: none

Trap 4 of `objectstack-api/SKILL.md` said that the per-object `POST /api/v1/data/{object}/batch` and `/updateMany` drop a row's version token and write the row unchecked. That stopped being true when those routes began to compare the token, and an author or agent that believed it left the token out and overwrote other people's edits. The trap now says:

- Each row of `/updateMany`, and each `update`, `upsert` or `delete` row of the per-object `/batch`, may carry its own `expectedVersion`. A row without the key is written without the check.
- A stale row is not written, but the HTTP status is `207`, which is a success status: a client that reads only the status reads success. The refusal is in that row's `results[].errors[0]`, with the code `CONCURRENT_UPDATE`.
- A `create` row ignores the token; an empty or `null` token is refused `400`.
- No bulk route reads `If-Match`, and `/deleteMany` takes no token.

What the trap says about `PATCH` and the cross-object `POST /api/v1/batch` is unchanged in meaning; its request example left to pay for the new sentences, so the file does not pass its size ceiling. One eval case is added for the per-object route.
