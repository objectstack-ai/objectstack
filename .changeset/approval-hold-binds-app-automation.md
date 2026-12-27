---
'@objectstack/plugin-approvals': patch
---

fix(plugin-approvals)!: from a decision until its outcome lands, an approval holds its document against app automation outside it

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill teaches what an approval's hold lets through; `content/docs/automation/approvals.mdx` carries the rule and is updated here

**BREAKING** This applies on an object that declares `closedStates`. From an approver's decision until the outcome of the approval is on the record, a write to the record or to its `master_detail` lines by app automation outside that approval is refused at the write with `RECORD_LOCKED`, as a caller's is. That holds for a flow with `runAs: 'system'`, a hook, an action body, a job and its connector pull. The message says to try again after the approval has taken effect, in the reader's language.

What passes is unchanged for the approval's own runs, for the platform's own system writes, for a write while a request is still pending, and on an object that declares no `closedStates`. The outcome's own write ends this hold, so a hook or a flow that it starts writes the document.

What to do: an app whose automation writes such a document right after a decision moves that write into the approval's own flow, or starts it from the outcome with a record-change flow on the approval status field. A scheduled flow or job that meets the hold fails that run and writes at its next one; nothing has to change where that is enough.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes and nothing is rewritten; what narrows is when a write is accepted, and a refused one can be made again -->
