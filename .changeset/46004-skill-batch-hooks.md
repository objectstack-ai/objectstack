---
'@objectstack/skills': patch
---

docs(skills): objectstack-data teaches a record hook that takes every line of a document in one run

Clause-②: no
Metadata-protocol: none

`references/batch-hooks.md` is new. It says when to declare `batch: true` on a `beforeInsert` or `afterInsert` hook, what `ctx.records` carries, what such a hook may not read, how its refusal works, and how to move a hook that exists. The record hooks row of `SKILL.md` routes to it. A hook without the key keeps working as it is, so nothing has to be moved.

`SKILL.md` is 3 bytes shorter than before. The words are paid for by one half sentence that `rules/field-types.md` already says and by three words of emphasis.
