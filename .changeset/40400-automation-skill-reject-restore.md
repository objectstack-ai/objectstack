---
'@objectstack/skills': patch
---

fix(skills): objectstack-automation says what an approval's reject leaves on the record, and adds the requested-value recipe

Clause-②: no
Metadata-protocol: none

`references/state-machines-and-approvals.md`, § Branching, side-effects & rejection:

- **What a reject leaves on the record.** The old bullet told authors to route `reject` back to an earlier node so the submitter could revise; revising is send-back (ADR-0044). The bullet now says that a reject, a recall or an abandonment of an approval started by an update puts back the fields that save changed and those first changed in a revise window (`restorePriorValues`, default on), what it skips or could not write (`moved`, `closed_value`, `not_landed`), where the outcome is recorded, that a refusal leaves the transition standing, that it starts no run of its own flow, and what stays the author's (approve, send-back, create-started and manual approvals).
- **A value reports must not count while pending.** The `requested_<field>` recipe: the flow starts on a change of the requested field and not while the mirrored status is `returned` (the field must declare it), so the status mirror's writes and revise-window edits open no second request; on `approve` a `get_record` reads the live value and an `update_record` copies it to the real field and clears it; a reject's restore clears it; who the approve branch writes as, and `runAs: 'system'` after an `auto_approve` escalation.
- § Node Config gains the `restorePriorValues` row.

Two restatements are cut to pay for it: the send-back lint note and Best Practice 3.
