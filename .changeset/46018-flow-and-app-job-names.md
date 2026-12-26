---
'@object-ui/app-shell': patch
'@objectstack/service-mailbox': patch
---

fix(jobs): Setup's Job Runs and Background Jobs lists name a flow's job by its flow and an app's job by its label

Clause-②: no
Metadata-protocol: none

In Setup → Audit & Data, the Job Runs and Background Jobs lists and their record pages now read a job that a flow schedules by the flow's label: "Task Due Reminder" instead of `flow-time-relative:showcase_task_due_reminder`. That covers a scheduled flow, a flow that goes through records by date, and the timer of a run that waits. An app's own job reads by the `label` it declares, or by its `name` when it declares none. A flow's label follows the display language through the app's `flows.<flow_name>.label` translation. An app can translate its job's name with the message `jobName_` followed by the stored name, as the platform's own jobs do.

A job whose flow or app is gone still reads by its stored name, and so does one whose name two packages use for different things. The stored names are unchanged, so filters, the server log and the Run Again door work as before.
