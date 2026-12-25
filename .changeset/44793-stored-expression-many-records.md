---
'@objectstack/objectql': patch
'@objectstack/spec': patch
---

fix(objectql): a stored computed field agrees with its record when an update of many records meets another update

Clause-②: no
Metadata-protocol: none

An update by a condition (`multi: true`) computed such a field from the records as it first read them. When another update of one of them committed before the write, the record kept both people's inputs and a result worked out from the old one. An update by id was fixed the same way before (#44638).

- **An update that writes an input of such a field**, or the field itself, now reads its records again after its hooks, all in one read, and computes from that. The read and the write share one short transaction that locks the rows, on SQLite, PostgreSQL and MySQL.
- **The rest of the update judges the same records**: the validation rules, the row check, the home-currency amount, the parent totals, and `previous` in `afterUpdate`. `previous` in `beforeUpdate` is unchanged.
- **Only records that still match are written.** The count and the `afterUpdate` hooks are about those.
- **When the records no longer agree on one result**, the update answers `VALIDATION_FAILED` and writes nothing, as an update of many records does today when it would compute different values. Update those records by id.
- **Cost.** One more read for the whole update, never one for each record. Where `afterUpdate` hooks already made it read the ids under a lock, no statement is added. An update that writes no input sends what it sent before.
- **Where no row can be locked** (memory, MongoDB, a remote libSQL database, an external object) the records are read again without a lock: the time the hooks take is covered, the moment between the read and the write is not.

`@objectstack/spec` changes in comments only: the bulk-write contract records the second read (ADR-0058 Amendment II.4).
