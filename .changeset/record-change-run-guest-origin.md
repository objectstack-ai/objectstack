---
'@objectstack/service-automation': patch
'@objectstack/trigger-record-change': patch
---

fix(automation): a record-change run keeps the guest origin of the write that fired it

Clause-②: no
Metadata-protocol: none

A record-change run started by a guest's write (a public form submission, or a write through an anonymous door) keeps the guest origin beside its no-caller mark, and keeps it through a pause and the resume after it.

A flow declared `runAs: 'system'` still runs its own elevated steps for such a write. Those steps are judged at the same organization boundary an elevated hook is judged at for that same submission: a read or write inside the guest's organization is allowed, one naming another organization is refused.

The run shows its origin: run history carries `trigger.metadata.origin: 'guest'`, and the stored run row carries the new read-only `trigger_origin` column (`'guest'`, otherwise empty).

A member's write and a system write start their runs exactly as before.
