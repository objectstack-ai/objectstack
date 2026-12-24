---
'@objectstack/plugin-approvals': patch
---

fix(approvals): a record's approval history shows one "Submitted" row per real submission

Clause-②: no
Metadata-protocol: none

A record taken through several chained `approval` steps on one submission used to show one "Submitted" row in the submitter's name for every step it reached. The steps after the first are opened by the system as the approval moves on, not by the submitter, so those rows read as if the submitter had submitted again at each step.

The approvals door's timeline (`GET /approvals/requests/:id/actions`, which the record's approvals panel and the request page read) now leaves out the opening "Submitted" row of a step that is not the first of its approval. The "Approved" row before it already says why the step opened. A step belongs to the same approval as the steps before it when it shares their root run (`root_run_id`), or their run where a row was stored before requests recorded a root run, so records approved before this release read right too.

What stays as it was:

- A submission again after a reject or a recall starts a new run, so it keeps its own "Submitted" row. A resubmit after a send-back keeps its own "Resubmitted" row.
- A one-step approval is unchanged.
- Nothing stored changes. Every `sys_approval_action` row stays in the audit, and Setup's Approval Actions list and its export still list them all. `submitter_id` on every step is still the person who submitted.
