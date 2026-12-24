---
'@objectstack/service-automation': minor
'@objectstack/spec': minor
'@objectstack/lint': patch
'@object-ui/app-shell': minor
---

feat(service-automation): a flow's notify step can send a notification once per key

Clause-②: yes (widening)
Metadata-protocol: added

A `notify` node takes an optional `dedupKey`, a text rendered on each run, such as `low-stock-{{ record.id }}`. The step sends one notification per key. A later run whose key renders the same text sends nothing on any channel, and neither does a run that overlaps the first. The skipped step succeeds, and its warning in the run history says it was skipped as a duplicate key. Without a `dedupKey` every run sends, as before.

A key counts within its step, its flow and the notification's organization, whoever the recipients are, for as long as the notification that used it is kept (90 days by default). A key that renders no text fails the step. A blank one, or one with a single-brace `{token}`, is refused when the flow is saved.

In Studio, the notify step has the field as "Send once per".
