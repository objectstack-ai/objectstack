---
'@objectstack/lint': patch
---

feat(lint): warn about an `afterFind` hook with no condition on an object a relation points at

Clause-②: no
Metadata-protocol: none

A list or a report filtered by a field of a related object is refused with `INVALID_FILTER` once more than 1,000 related records match, when an `afterFind` hook of the related object runs on that read. Until now the author of the hook met that limit only in production. The new warning `hook-after-find-relation-cap` names the hook, the object and a field that points at it.

It is reported when the hook has no `condition`, or one that is `true` on every read, and a single-valued `lookup`, `master_detail`, `user` or `tree` field of the stack points at one of the hook's objects. It is a warning: nothing is refused, `os validate`, `os lint` and `os build` print it (`--strict` counts it like every other warning), and publishing a hook saved in an environment carries it on the successful response.

Fix: give a hook that only fills in a value the condition `!has(record.ast.fields) || 'FIELD' in record.ast.fields`, with the name of its field. Give no such condition to a hook that hides records or values: it has to run on every read. The other way out is to keep the value on an object no field points at. `os explain hook-after-find-relation-cap` prints the rule. The package also exports the id as `HOOK_AFTER_FIND_RELATION_CAP`.
