---
'@objectstack/plugin-approvals': patch
---

fix(plugin-approvals)!: the approval lock on a record's lines covers a restore as it covers an insert

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill teaches what the lock on a record's lines covers; `content/docs/automation/approvals.mdx` carries the rule and is updated here

**BREAKING** A restore from the recycle bin that brings back a `master_detail` line is judged as an insert of that line by the same caller. While an approval holds the record the line belongs to, the restore is refused `409 RECORD_LOCKED`, with the message the insert gets. Where one line of an entry is refused, nothing of the entry comes back and it stays in the recycle bin.

What the lock lets through for an insert it lets through for a restore: the run that opened the request, the platform's own system writes, a step with `lockRecord: false`, and a record that no approval holds. Children joined by a plain `lookup` are not judged.

What to do: restore the line again once the approval is over, or recall the approval, restore the line and send the record again.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes and nothing is rewritten; what narrows is when a restore is accepted, and a refused one can be made again -->
