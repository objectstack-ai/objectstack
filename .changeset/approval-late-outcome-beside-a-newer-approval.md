---
'@objectstack/plugin-approvals': patch
---

fix(approvals)!: a late outcome of an approval does not change a record that a newer approval has closed

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: updated here

Where more than one approval ran on a record, an outcome of an earlier one that lands late leaves the status of a newer approval that was decided; the values stay where the newer one was approved. On an object that declares `closedStates`, the outcome waits while a newer approval is not over. An approval that ended with no decision (recalled, cancelled, abandoned) does not count as newer. Where an outcome is not written on the record, its request says why, and its submitter and those who decided it are told. Nothing changes for a record with one approval.

**BREAKING** on an object that declares `closedStates`, an edit in the revise window of a returned request is refused (`RECORD_LOCKED`, 409) while the outcome of an older approval on the same record waits for that request's approval to end. What to do: the submitter submits the request again as it is, or recalls it. Once it is decided or recalled, the older outcome gives way to that decision or lands. Where the submitter does neither, a platform administrator cancels the newer approval's flow run, and the next sweep closes the request. A revise window with no older outcome waiting is open to edits as before.

<!-- adr-0087: not-required (no-migration-prescription) the refusal is read off a record's own approval requests at run time. No metadata key is added, renamed, removed or read in another way, and no stored definition has to be converted. -->
