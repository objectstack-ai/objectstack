---
'@objectstack/rest': minor
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(rest,lint)!: an import whose match key no row can carry is refused

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered mapping-upsert-key-unmatchable-refused -->

**BREAKING** accept-set narrowing of `POST /data/:object/import`, of the import job, and of `os validate` / `os build` for `mappings`. No schema changes, and stored mappings still load. No switch restores the old behaviour.

An `upsert` import finds the stored record by its match key: the request's `matchFields`, or the saved mapping's `upsertKey`. When the key was misspelled, or no column filled it, it was blank on every row, so every row was created again on every run and the answer was `200` with no error.

- **The import** answers `400 INVALID_REQUEST` before any row, on the dry run and the commit alike, in `update` and `upsert` mode, when the key names no field of the object, or a field that the file has no column for or the saved mapping does not write. A saved mapping that writes it with a blank `constant`, or that joins, splits or maps it from columns the file does not have, does not fill it. The sentence names the field.
- **`os validate` and `os build`** report the same key on a mapping in `update` or `upsert` mode as `mapping-upsert-key-unmatchable`, and also one that holds a list or a structured value, which the import already refused.

Unchanged: a row that leaves its key blank is still created (or skipped, in `update` mode and with `skipBlankMatchKey`), also when every row does and the column is there; so is a JSON row that leaves out the field, or the source its saved mapping reads. A field that the mapping's `blankKeyFields` lists may be filled by a blank `constant`, as long as something fills another field of the key. With ordered key sets, a set that no column fills is still passed over, but a misspelled name in any set is refused.

**Who moves:** an import with such a key. Fix: name a field that holds one value and that the file fills, such as a code or an email. Records that earlier imports duplicated stay as they are. `os explain mapping-upsert-key-unmatchable` prints the rule, and `os migrate meta --from 18` lists the entry `mapping-upsert-key-unmatchable-refused`.
