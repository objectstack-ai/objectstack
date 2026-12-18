---
'@objectstack/plugin-audit': patch
---

fix(plugin-audit): a record's activity row now names the agent and the run when an AI employee writes back

Clause-②: no
Metadata-protocol: none

When an agent run wrote to a record, its compliance row in `sys_audit_log` named the agent (`performed_by`), the account it ran as (`on_behalf_of`) and the run (`agent_run_id`), but the `sys_activity` row the record's activity feed reads named only the account. The feed credited the write to the signed-in person (a test-panel run) or to the AI service account (a background run), and nothing on the row said which agent or which run made it.

The activity row now carries the same performer keys in its `metadata`, by the same rule the ledger row uses, so the two rows always agree. A write with no performer (a person's own edit) carries none of them, as before. No field is added to `sys_activity` and nothing an author can write changes; rows written before this release keep their old shape.
