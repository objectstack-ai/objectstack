---
'@objectstack/plugin-audit': patch
'@object-ui/plugin-detail': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(activity): a record's activity feed names the AI employee and the agent run behind a write

Clause-②: yes (widening)
Metadata-protocol: none

What widens (published surface, no metadata an author writes): every `@object-ui/i18n` locale gains the `detail.agentActor` and `detail.agentRun` keys (`TranslationKeys` is `typeof en`, so both keys are published), and the exported `activityRowToFeedItem` (`@object-ui/plugin-detail`) gains an optional fifth parameter, the translated agent-actor templates; callers that pass four arguments read as before.

- **Writer (`@objectstack/plugin-audit`).** When the in-product agent is the recorded performer of a record write, the `sys_activity` row's `metadata` now also carries `performed_by_name`: the agent's display label as the writer read it from the engine's metadata registry, beside the agent's name in `performed_by`. It is a snapshot, like `impersonated_by_name`, so a later rename leaves the row as it was. An MCP OAuth client's write, and a write with no performer, carry no such key; the `sys_audit_log` row is unchanged.
- **Feed (`@object-ui/plugin-detail`, `@object-ui/app-shell`).** A row whose `metadata` names an in-product agent (`performed_by` with an `agent_run_id`, `conversation_id` or `confirmation_id`) reads "AI employee LABEL (as USER) · run RUN_ID" in the `record:activity` block and on the console record page, where USER is who the write ran as (the signed-in person for a test-panel run, the AI service account for a background run). A chat write has no run part. A row written before the label was snapshotted shows the agent's name instead. Only a row the platform wrote is read this way: an entry app code added through `ctx.activity.append` (its `origin` names the body that wrote it) keeps its plain actor line even when its `metadata` carries the performer keys. Every other row reads as before.
- **Strings (`@object-ui/i18n`).** `detail.agentActor` and `detail.agentRun` in every built-in locale.
