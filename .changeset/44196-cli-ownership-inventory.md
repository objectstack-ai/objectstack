---
"@objectstack/cli": patch
---

fix(cli): the organization-ownership inventory lists `sys_sharing_rule_pass`

Clause-②: no
Metadata-protocol: none

The inventory that the organization-ownership upgrade reads now has an entry for `sys_sharing_rule_pass`. The object has no organization column (`systemFields.tenant: false`), so its fate is column-drop: it holds one row per sharing rule for the whole deployment, never one per organization.
