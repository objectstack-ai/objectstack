---
'@objectstack/plugin-approvals': patch
---

fix(approvals): a notice to the submitter no longer calls the record theirs

Clause-②: no
Metadata-protocol: none

A person who submits a record on behalf of somebody else was told "Your Expense Report … was approved." The notice now names the record alone: "Expense Report … was approved." The same goes for a rejected record, one over the revision limit, one sent back for revision, one whose approval stopped between two steps, and one nobody can approve yet, in all eleven languages. Who receives a notice, and when, does not change.

An app that matches the text of these notices must match the new sentence. An app that words them itself (`outcomeNotice: 'flow'`) is not affected.
