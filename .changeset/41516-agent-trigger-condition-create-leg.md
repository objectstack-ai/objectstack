---
'@objectstack/lint': patch
---

fix(docs,lint): the record-trigger example and lint hint are null-safe on the create leg

Clause-②: no
Metadata-protocol: none

The hint shown when an agent's `trigger.condition` is not a valid CEL predicate suggested `record.status == 'open' && previous.status != 'open'`, and the record-trigger example in the AI agents docs used the same condition under `on: 'write'`. After an insert `previous` is null, so that condition fails to evaluate on a create, the server logs it, and the agent never runs for a record created as open. The hint and the example now read `record.status == 'open' && (previous == null || previous.status != 'open')`, which starts a run when a record is created as open or moved to open, and not when it was already open.
