---
'@objectstack/plugin-approvals': patch
'@objectstack/plugin-audit': patch
'@objectstack/spec': patch
---

feat(approvals): an approval request carries the prior values and the reading of the record as it opened, served as the snapshot is

Clause-②: yes
Metadata-protocol: none

`sys_approval_request` gains `prior_values_json` (ADR-0019 R3 and R8): the values the fields the run's triggering update changed held before that update, the record as the request opened, and the record as the request was sent back. The approval request row (`ApprovalRequestRow`) serves them as `prior_values`, `opening_reading` and `send_back_reading`. `prior_values` is `null` when the request holds none (the run was not started by an update of this record) and absent on a request opened before the column; `{}` is an update that changed nothing the set holds, or, as served, a set every field of which is withheld from the reader. Each value is narrowed per reader by the same field-level answer as the snapshot (`payload`), on the generic data door as on the approvals door: `prior_values_json` is served under the reader's field-level redaction on every read, whatever columns the read projects. Prior values are withheld whenever the reader's field answer is unavailable: on both doors, a reader for whom no field-level answer can be had, or whose redaction fails, is served none of the three; a system read is served them whole.

The description of `payload_json` now says what it is: the run's own copy of the record, taken when the run started and the same on every request of the run. At a later step or round the record as that request opened is `opening_reading`.

Every place that guarded the snapshot column alone now guards `prior_values_json` with it. On the generic data door, a reader withheld a field of the subject record who filters, sorts, searches or groups requests by `prior_values_json` is refused with `PERMISSION_DENIED` / 403, as for `payload_json`; the refusal names the column the query named. The approvals door's `listRequests` and `getRequest` narrow the three readings per reader with the snapshot. `@objectstack/plugin-audit` omits `prior_values_json` from the audit log and activity copies of a request, as it omits `payload_json` (`SIDE_COPY_COLUMNS`).

What a request writes, and when. The first request of an approval takes the prior values from the update that started its run: the fields that save changed, without the status field the approval mirrors onto, formula, summary and autonumber fields, credential-class and `internal` fields, and the engine's stamps. A request opened in a `subflow` under that run holds them too. A run started by a create, a manual submit, an action, an API call, a schedule, or a `map` item over another record holds none (`null`). Every later step and every later round of the same approval carries the set: each opening carries the sets of every earlier request of the approval merged, a field held on more than one keeping its earliest-held value, so a revision's growth reaches the next round whichever step the resubmission re-enters. Each request keeps its own reading of the stored record as it opens. A send-back keeps the reading as the revise window opens, and a resubmit or a recall from the window adds each field first changed inside the window, with the value it held when the window opened. A value the set already holds never changes. Nothing is restored yet: these values are recorded and served only.
