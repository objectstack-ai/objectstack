---
'@objectstack/plugin-audit': patch
---

fix(audit)!: a ledger row naming a parent object has its before/after values judged by that object's field answer whatever its action

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, stored row or metadata shape changes; what narrows is which before/after values a reader is served on a ledger read, and a narrowed read has no rewritten form -->

**BREAKING** (a ledger read can serve less than the last release did, for rows no in-repo writer writes):

- FROM: `sys_audit_log`'s `old_value` / `new_value` were judged by the parent object's field answer only on a `create`, `update` or `delete` row, or a `config_change` row about a settings store; a row of any other action was served as written.
- TO: every row that names a parent object (`object_name`) and carries a value is judged the same way, whatever its action: a field the reader is not served is dropped, a reader with no field answer for the parent is served neither column, and a value that is not a JSON object is dropped. Two rows are served as written, each matched by its action and the object its writer stamps: the platform-admin standing row (`platform_admin_standing_change` on `sys_user`) and the deployment notice's hide (`config_change` naming no object). A row of another action that names no object loses its values.

Every in-repo writer of a value is the record-write mirror, the settings sink or one of those two rows, so no in-repo writer's served answer changes. What can narrow is a row another writer stored with another action (an app's own ledger write, or a row from an earlier release). A system read, a reader served every field of the parent, and a deployment with no field-visibility service are unchanged.
