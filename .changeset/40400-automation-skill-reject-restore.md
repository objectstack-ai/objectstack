---
'@objectstack/skills': patch
---

fix(skills): objectstack-automation says what an approval's reject leaves on the record, and adds the requested-value recipe

Clause-②: no
Metadata-protocol: none

`references/state-machines-and-approvals.md`, § Branching, side-effects & rejection:

- **What a reject leaves on the record.** The old bullet told authors to route `reject` back to an earlier node so the submitter could revise; revising is send-back (ADR-0044). The bullet now says that a reject, a recall or an abandonment of an approval started by an update puts back the fields that save changed (`restorePriorValues`, default on), what it skips (`moved`, `closed_value`), where the outcome is recorded, that it starts no run of its own flow, and what stays the author's (approve, send-back, create-started and manual approvals).
- **A pending value reports must not count.** The `requested_<field>` recipe: the submitter edits the requested field, the approve branch copies it to the real field, and a reject's restore clears it.
- § Node Config gains the `restorePriorValues` row.

Two restatements are cut to pay for it: the send-back lint note and Best Practice 3.
