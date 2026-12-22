---
'@objectstack/objectql': patch
'@objectstack/plugin-security': patch
'@objectstack/driver-sql': patch
---

fix(objectql,plugin-security,driver-sql): a create or an update on an imported table writes only the columns and the kind of key the table has

Clause-②: no
Metadata-protocol: none

An object bound to an external datasource (`external`) carries the platform's injected `created_at`, `updated_at`, `created_by`, `updated_by` and `owner_id` in its registered schema, and its remote table has none of them unless its author says so. The audit stamps and the owner stamp wrote them anyway, so with both write opt-ins on, every create and every update of such a table named a column the database does not have and answered `503`.

- **Stamps.** On an external object, each of these columns is stamped only where the object's `fields` declare it or an `external.columnMap` entry names a remote column for it. A table the platform makes is stamped as before.
- **Keys, on SQL Server and Oracle.** A row created without an `id` gets one its key column can hold: a uuid for a `uniqueidentifier` or `RAW(16)` key, and the number the database makes (an identity, a sequence default, a trigger) for a numeric key, which the create answers. A text key keeps the platform's id. The driver reads the key column's type from the database's catalog once per table, the first time a row arrives without an `id`.

One effect to know about: a remote table that happens to have an `updated_at` (or another of the five) which the object neither declares nor maps used to be written by accident, and is not any more. Declare the field, or map the column to it, to keep it stamped. A plugin driver's `update` likewise receives `updated_at` and `updated_by` only for an object that declares or maps them.

Who may read, edit or delete a row is unchanged. An external object with no owner column has no provable owner, and ownership admits nobody to its rows, as before.
