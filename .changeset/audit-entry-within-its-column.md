---
'@objectstack/plugin-audit': patch
---

fix(plugin-audit): every audited write leaves its audit log row, whatever its size

Clause-②: no
Metadata-protocol: none

GHSA-fqfr-h6qm-mj9r. An audit entry (`old_value`, `new_value` or `metadata` of `sys_audit_log`) wider than the store's text column is recorded in a bounded form. This applies on MySQL, whose `TEXT` column holds 65,535 bytes, and to every writer of the ledger.

The entry stays a JSON object with its field names. Its largest values, only as many as needed to fit, are each replaced by a mark that says the value was cut and keeps its size and SHA-256 digest: `{ "title": "Q3 report", "body": { "$truncated": { "bytes": 90112, "sha256": "…" } } }`. The mark stands under the field's own name, so it is served to exactly the readers the field's value is served to. An entry with too many fields to fit even so keeps those that do and counts the rest under `$truncated`.

Entries that fit, and every entry on PostgreSQL and SQLite, are stored as before. No column changes and there is nothing to migrate. `os audit verify` reads a bounded entry like any other.
