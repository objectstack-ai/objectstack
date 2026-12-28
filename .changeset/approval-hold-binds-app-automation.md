---
'@objectstack/plugin-approvals': patch
---

fix(plugin-approvals)!: from a decision until its outcome lands, an approval holds its document against app automation outside it

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill teaches what an approval's hold lets through; `content/docs/automation/approvals.mdx` carries the rule and is updated here

**BREAKING** This applies on an object that declares `closedStates`. From an approver's decision until the outcome of the approval is on the record, a write to the record or to its `master_detail` lines by app automation outside that approval is refused at the write with `RECORD_LOCKED`, as a caller's is (`409`; an action's button answers `400` with the same code). That holds for a flow with `runAs: 'system'`, a hook, an action body, a job and its connector pull. The message says to try again after the approval's outcome has taken effect, in the reader's language.

What passes is unchanged for the approval's own runs, for the platform's own system writes, for a write while a request is still pending, and on an object that declares no `closedStates`. The outcome's own write ends this hold, so a hook or a flow that it starts writes the document. Where the object closes on another field than the approval's status field, automation is not held after the decision, unless the status field cannot show it. Where approvals on two status fields of one document are both decided, an older outcome no longer waits for a newer one whose own write was refused; the newer one is tried again after it.

What to do: an app whose automation writes such a document right after a decision moves that write into the approval's own flow, or starts it from the outcome with a record-change flow on the approval status field. A scheduled flow or a job's code that meets the hold fails that run and does its work at its next one; nothing has to change where that is enough. A connector pull goes on without the refused row. The next pull writes the row where it reads it again; an incremental pull whose read position has passed the row does not. The row is then named in the run's `open_refused_rows` until it changes at the source or a full pull reads it: run a full pull, or declare a stretch to read again (`rereadSeconds` or `rereadAmount`) on a mapping whose rows are lines of such a document.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes and nothing is rewritten; what narrows is when a write is accepted, and a refused one can be made again -->
