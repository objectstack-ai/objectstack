---
'@objectstack/plugin-approvals': patch
---

fix(approvals): a multi-step approval writes one "Submitted for approval" entry to the record's activity stream

Clause-②: no
Metadata-protocol: none

A record taken through several chained `approval` steps on one submission used to get one "Submitted for approval" entry in its activity stream for every step it reached, each in the submitter's name. The steps after the first are opened by the system as the approval moves on, not by the submitter. Such a step now writes no submitted entry; the "Approved" entry before it already says why it opened.

Entries written before this release are left out when a record's own activity is read (a read that names the record), from the list and from its count. In the feeds that name no record (Home's recent activity, the bell, Setup's activity list) they stay until the activity stream's 14-day retention removes them.

What stays as it was:

- A submission again after a reject or a recall keeps its own entry, and a resubmit after a send-back keeps its "Resubmitted for approval" entry.
- The audit is unchanged: every step's opening row stays in `sys_approval_action`, and `submitter_id` on every step is still the person who submitted.
