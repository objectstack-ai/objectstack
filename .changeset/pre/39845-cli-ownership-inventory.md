---
'@objectstack/cli': patch
---

fix(cli): the organization-ownership inventory lists `sys_sharing_rule_backfill`

Clause-②: no
Metadata-protocol: none

The ADR-0131 D10 inventory that the organization-ownership upgrade ceremony reads now has an entry for `sys_sharing_rule_backfill`, plugin-sharing's record of which version of each declared sharing rule it has backfilled. The object has no organization column (`systemFields.tenant: false`), so its fate is column-drop: it holds one row per declared rule for the whole deployment, never one per organization.
