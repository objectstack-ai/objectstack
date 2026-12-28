---
'@objectstack/driver-sql': patch
'@objectstack/driver-turso': patch
'@objectstack/driver-mongodb': patch
'@objectstack/driver-memory': patch
'@objectstack/cli': patch
---

feat(drivers): the drivers can enforce a unique rule per company

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: none: no author can write the scope yet. `ObjectSchema` still refuses `unique: 'company'`; the word, its refusals and its documentation come in a later change.

The drivers understand a third unique scope beside `'organization'` and `'global'`: one holder per company the record itself names (`owning_company_id`). Two companies of a group may then each have an invoice `INV-001`, and one company may not have two. A company under another one is a company of its own. The records without a company are one group.

- **SQL drivers** build `(organization_id, COALESCE(owning_company_id, '__none__'), number)`. A server that takes no expression in an index (MariaDB, MySQL before 8.0.13) carries the same key in a generated column.
- **A changed scope** goes through `os migrate plan` and `os migrate apply`. From `'global'` or `'organization'` it is a safe replacement: the new index is built first, then the old one is dropped. The way back is checked for duplicates first and is refused while two companies share a value. An index that keeps its name is never rebuilt unattended.
- **MongoDB** has no plan and apply, so the start carries the change: the new index first, then the old one goes, with a line in the log. An index that cannot be built is an `error` line that says the rule is not enforced and which index still is.
- **The memory driver** compares the same key.
- **`os generate migration`** sizes the columns of such a key as the driver does, and names the index in the generated file instead of writing it: its company part is an expression, so the platform builds the index at its first start.
- On an object without the `owning_company_id` column nothing is built in its place, and the log says at `error` that the rule is not enforced.

New exports of `@objectstack/driver-sql`: `COMPANY_KEY_COLUMN`, `NO_COMPANY`, `isCompanyScopedUnique`, `nullSafeKeyLiteral`, `nullSafeKeyPartSql`.

The three spellings of today build the same indexes as before, and an upgraded database gets no plan entry. No app has to change.
