---
'@objectstack/driver-sql': patch
---

fix(driver-sql)!: a record is no longer stored without a key in an external SQL Server or Oracle table

Clause-②: yes (narrowing)
Metadata-protocol: none

An imported table can have a numeric key column that is not declared a key, may be NULL, and has no identity, default or trigger to fill it. Creating a record there without an `id` stored a row with an empty key, which nobody could open, change or delete afterwards. SQL Server reported success with `id: null`. Oracle answered an error and still stored the row, so trying again added another.

Such a create, single or in a batch, is now refused before anything is written, and the message names the column. The driver answers `VALIDATION_FAILED`; the REST API returns it as `422 EXTERNAL_WRITE_REFUSED`, like the other values an external system does not take. Send an `id` with the record, or give the column an identity or a default in the database; a default added while the server runs is used by the next create.

Nothing changes for a key the database fills by an identity, a default or a trigger, or for a create that sends its own `id`. A table with a trigger that could fill the key but does not, and a view, are not checked: a row without a key can still be stored there. So it is on SQL Server for a column declared `DEFAULT NULL`, when the login may not read definitions.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; what narrows is the create of a row that brings no id to an external table whose numeric key nothing fills in, a request with no rewritten form -->
