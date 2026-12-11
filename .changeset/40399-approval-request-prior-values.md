---
'@objectstack/plugin-approvals': patch
'@objectstack/spec': patch
---

feat(approvals): an approval request carries the prior values and the reading of the record as it opened, served as the snapshot is

Clause-②: yes
Metadata-protocol: none

`sys_approval_request` gains `prior_values_json` (ADR-0019 R3 and R8): the values the fields the run's triggering update changed held before that update, the record as the request opened, and the record as the request was sent back. The approval request row (`ApprovalRequestRow`) serves them as `prior_values`, `opening_reading` and `send_back_reading`. `prior_values` is `null` when the request holds none (the run was not started by an update of this record) and absent on a request opened before the column; `{}` is an update that changed nothing the set holds. Each value is narrowed per reader by the same field-level answer as the snapshot (`payload`), on the generic data door as on the approvals door.

The description of `payload_json` now says what it is: the run's own copy of the record, taken when the run started and the same on every request of the run. At a later step or round the record as that request opened is `opening_reading`.
