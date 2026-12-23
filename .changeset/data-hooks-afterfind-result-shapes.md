---
'@objectstack/skills': patch
---

docs(skills): the `afterFind` example and the result shapes match what the engine passes

Clause-②: no
Metadata-protocol: none

In `objectstack-data`'s `references/data-hooks.md`, the `afterFind` example and the result shapes match what the engine passes: an array on `find`, one record on `findOne`. The file does not grow, and nothing an author can write changes. If a hook of yours was copied from this example, compare how it reads `ctx.result` with the new one.
