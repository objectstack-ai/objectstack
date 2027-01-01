---
'@objectstack/types': patch
'@objectstack/core': patch
'@objectstack/driver-sql': patch
'@objectstack/objectql': patch
---

fix(import): the dry run and the import refuse the same row for a taken value, and both name the field

Clause-②: yes
Metadata-protocol: none

- **The same row is refused.** In an upsert, one row can create a record with a unique value and a later row can update a stored record to that value. Where a row between them, or the later row itself, named a record of the same object that had to be looked for twice, the import refused the later row and the dry run the first one. The dry run now judges the rows in the order the import writes them. The number of refused rows was right before, and no wrong value was written.
- **The field is named.** A taken value of a field that is unique inside a company (`unique: 'company'`) was refused with "A record with this value already exists" and no `field`. The refusal now names the field, on SQLite, PostgreSQL and MySQL, in an import and in every other write. A key of several fields is named by their labels in the sentence. The company itself is not named.
- On MySQL a field with another `unique` scope is still refused without a `field` by the import, because MySQL does not state the column.
- New exports: `uniqueViolationIndex(error)` in `@objectstack/types`, the name of the unique index a database refused; `buildIndexName` and `companyKeyColumns` in `@objectstack/core`, which `@objectstack/driver-sql` names its indexes with. No index gets another name.
