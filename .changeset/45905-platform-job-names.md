---
'@objectstack/platform-objects': minor
'@objectstack/plugin-sharing': patch
'@objectstack/plugin-approvals': patch
'@objectstack/service-knowledge': patch
'@objectstack/service-mailbox': patch
'@object-ui/fields': patch
'@object-ui/app-shell': patch
---

fix(jobs): Setup's Job Runs list names the platform's own jobs in the reader's language

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: none — the sibling title faces setting-ref, object-ref and sharing-rule-ref are taught nowhere in skills/**, only in content/docs/data-modeling/field-types.mdx, where this PR teaches job-ref in the same way; the face names a platform job on a platform object's title field, so an app author has no use for it

In Setup → Audit & Data → Job Runs, and on the page of a job run, the platform's own jobs now read by a name in the reader's language: "Update access after a date has passed", "Handle overdue approvals", "Update the knowledge indexes" and "Fetch mail from the mailboxes". Before, they read `sharing_passed_dates_recompute`, `approvals-sla-escalation`, `knowledge:reconcile` and `mailbox:imap-sync`. The stored names are unchanged, so filters, the notice about a job that keeps failing, the server log and the Run Again door work as before. An app's own job and a scheduled flow still read by their stored names.

How it works: `sys_job_run.job_name` and `sys_job.name` declare a new face, `widget: 'job-ref'`. It draws the message `jobName_` followed by the stored name, which the package that schedules the job contributes in every shipped language. A name without such a message is drawn as stored.
