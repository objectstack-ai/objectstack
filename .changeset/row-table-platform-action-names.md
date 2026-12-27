---
'@objectstack/lint': patch
---

fix(lint): `os validate` reports a wrong action name that a `row-table` row action runs on a platform object

Clause-②: yes (widening)
Metadata-protocol: none

A `row-table` row action of `type: 'object_action'` names an object and one of its actions. When the stack does not define that object, `os validate`, `os build` and `os lint` said nothing, so a wrong name on `sys_invitation` passed and no row offered the entry.

- **A platform object** (`sys_invitation`, `sys_member`, `sys_user` and the rest): the name is judged against the actions the platform declares on the object and those the stack binds to it with `objectName`. A miss is an `action-name-undefined` **warning** with the nearest name, not an error, because another installed package may bind an action to the object. `os validate --strict` and `os lint --strict` fail on it, as on every warning.
- **Any other object the stack does not define**, one the cloud runtime provides included: one information line says the action name was not checked. It fails no run, `--strict` included.
- **Unchanged:** a miss on an object the stack defines is still an error, and saving a page over the metadata API answers what it did.

The exported `ReferenceIntegritySeverity` gains `'info'`, so `ReferenceIntegrityFinding` and its aliases `NavTargetRefFinding` and `NavObjectServabilityFinding` can carry it; the two navigation rules never report it. `validateRowTableActionRefs` can report it as well: its result is no longer `ActionNameRefFinding[]`, and code that names the type can use `ReferenceIntegrityFinding`, which has the same members.
