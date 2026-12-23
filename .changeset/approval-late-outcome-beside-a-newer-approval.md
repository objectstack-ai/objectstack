---
'@objectstack/plugin-approvals': patch
---

fix(approvals)!: a late outcome of an approval does not change a record that a newer approval has closed

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: updated here

Where more than one approval ran on a record, an outcome of an earlier one that lands late leaves the status of a newer approval that was decided; the values stay where the newer one was approved. On an object that declares `closedStates`, the outcome waits while a newer approval is not over. An approval that ended with no decision (recalled, cancelled, abandoned) does not count as newer once what it changed was put back, and a put-back that is tried again after that leaves the outcome as it landed. A value written to a field of the record while a newer approval that was not approved stood on it counts as not approved, whoever wrote it, and the outcome is then not written. Nor is it written where the object no longer closes on the status field. Where an outcome is not written on the record, its request says why, and its submitter and those who decided it are told, with the labels of the fields that changed where they may read them. The flow of a newer approval passes the hold of an older outcome for the record itself, not for its `master_detail` lines, while its approval is not over.

On an object that declares `closedStates`, a request that is recalled or closed by the sweep holds its record until what it changed was put back, and the reconciler puts it back after an hour where the process stopped before that. Beyond that and the object that no longer closes, nothing changes for a record with one approval.

**BREAKING** on an object that declares `closedStates`, an edit in the revise window of a returned request is refused (`RECORD_LOCKED`, 409) while the outcome of an older approval on the same record waits for that request's approval to end. What to do: the submitter submits the request again as it is, or recalls it. Once it is decided or recalled, the older outcome gives way to that decision or lands. Where the submitter does neither, a platform administrator cancels the newer approval's flow run, and the next sweep closes the request. A request that nothing goes on with after its send-back or its resubmission, because its flow run failed there or a process stopped in it, is closed by the sweep an hour later. Where the process stopped inside a run that the flow called, the submitter recalls the request, or a platform administrator cancels its root run. An operator's repair of such a run has that hour while an older outcome waits. A revise window with no older outcome waiting is open to edits as before.

**BREAKING** there too, a step of the newer approval's flow that runs as a user and writes a `master_detail` line of the record is refused (`RECORD_LOCKED`) while the outcome of an older approval on the same record waits for that approval to end, and the run fails at that step. What to do: submit the record to the newer approval once the outcome of the older one is on it. With no older outcome waiting, such a step writes the line as before.

<!-- adr-0087: not-required (no-migration-prescription) the refusal is read off a record's own approval requests at run time. No metadata key is added, renamed, removed or read in another way, and no stored definition has to be converted. -->
