---
'@objectstack/objectql': patch
'@objectstack/plugin-audit': patch
---

feat(objectql,plugin-audit)!: the compliance ledger serves a handler's source to authors and to holders of the audit capability

Clause-②: yes (narrowing)
Metadata-protocol: none — no metadata key, accepted value or served document changes; what narrows is the content of the ledger's rows about a stored metadata item.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export is removed and no stored row is rewritten; what narrows is the content of a served row, and a served answer has no stored form to convert -->

**BREAKING** narrowing of the compliance ledger (`sys_audit_log`): a row written for a stored metadata item is served whole to a caller who holds `manage_metadata`, `studio.access` or `view_all_audit_log`, and to every other reader of the ledger without the item's body. No switch restores it for the others. Read the body of a stored metadata item in the ledger, and query the ledger by `old_value` or `new_value` across objects, as a holder of one of the three.

**Handler source is served to authors**, on the ledger as at every other exit. The ledger is the record of what was changed, so it adds one reader: the holder of its own audit capability.

- **The rows.** A ledger row written for a stored metadata item (`sys_metadata`, `sys_metadata_history`) keeps who, when, which item and which action. Everyone but those three holders is served it without the item's body in `old_value`, `new_value` and `metadata`, unless the row itself names a type whose document carries no handler (a view, a permission set, a flow). A row that records a change names no type, so the change of any stored item, a view's included, is served that way. A row about any other record, and a row about no record (a sign-in, an export), are served as before, with the field-level narrowing the ledger already applies.
- **Queries.** Those readers may not query the ledger by `old_value` or `new_value` (403) unless the query names the other objects it is about by equality on `object_name`, whatever rows it would match. A search whose columns the server chooses is answered without those two columns for such a reader, with no refusal, on the rows of ordinary records too; a search that names the objects it is about reads them as before. The ledger's own list views ask by neither column and are unchanged for every reader. `metadata`, the ledger's notes on a write (who performed it, which event), holds no value of the row and may be queried as before.
- **Record events.** A `data.record.*` event of a ledger row is published as those readers are served the row: a subscriber that audits reads the ledger as a holder of the capability.
- **The stored row is unchanged.** The ledger at rest stays the complete record; this is a rule of the read.
