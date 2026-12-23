---
'@objectstack/skills': patch
---

docs(skills): objectstack-api names the version check on the cross-object batch, and the batch routes that have none

Clause-②: no
Metadata-protocol: none

Trap 4 of `objectstack-api/SKILL.md` taught the optimistic concurrency token for `PATCH` only, so an author or agent that saves several records at once was never told that a batch can be guarded too. It now says:

- Each `update` or `delete` of `POST /api/v1/batch` may carry its own `expectedVersion`; on a `create` the key is refused `400`. One example shows the request.
- One mismatch rolls the whole batch back and answers the same `409 CONCURRENT_UPDATE` as a `PATCH`, with `failedOperation: { index, object }` naming the operation.
- The per-object `POST /api/v1/data/{object}/batch` and `/updateMany` compare no version: a token on a row is dropped and the row is written.

The file does not grow. Traps 1 to 6, "First checks", "Generated routes" and "API Methods" are shorter in wording; no rule left them.
