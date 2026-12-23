---
'@objectstack/plugin-audit': patch
---

feat(plugin-audit): an OAuth assistant's change names the application on the record's activity row

Clause-②: no
Metadata-protocol: none

When a person's assistant, connected over OAuth, changes a record, the activity row now carries the application's name as `performed_by_client_name` in its `metadata`, beside `performed_by` (the client id) and `on_behalf_of` (the person). The name is read from `sys_oauth_application` by client id when the row is written, once per client id for a short window. `performed_by_name` keeps its meaning: the in-product AI employee's label only. The audit log entry of the same change carries the same key. When no application has that client id, the application table is not in the composition, or the read fails, the row is written as before, with the client id alone.
