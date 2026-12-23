---
'@objectstack/core': patch
---

perf(core): a signed-in request of a person who holds a position no longer pays an extra user read

Clause-②: no
Metadata-protocol: none

Resolving what a signed-in person may do reads their position assignments on every request. That read named no columns, so the engine also computed each assignment's record title, which looks up the person's name in `sys_user`: one more statement, after the first reads had answered, for a value nobody used. The read now names the four columns the resolution decides on: the position, the organization and the two validity dates.

The resolved permissions are unchanged.
