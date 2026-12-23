---
"@objectstack/driver-sql": patch
"@objectstack/service-datasource": patch
---

fix(service-datasource)!: importing a table by its schema never takes a same-named table of another schema

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or public export is removed and no stored row is converted; what narrows is which table name the draft and import requests take, and which imported object passes the boot check against its remote table; the columns of the right table are in the remote database, which a migration does not read, so none can write them -->

Where two schemas of an external database hold a table with the same name, a draft or an import of `Sales.Customers` could take the columns and the binding of `dbo.Customers`, with no error: the first table listed won. A name that states a schema, in the name or as `remoteSchema`, now takes the table of that schema or answers that it is not found. On PostgreSQL, MySQL and Oracle this also holds for a schema the connection does not list, which used to answer with the listed table of the same name.

**BREAKING** for two cases, both only where two schemas of the external database hold a table of one name:

- **A draft or an import by the bare name.** It took the first table listed. It is now refused with `400` and the reason `table_name_ambiguous`, and the message lists the names to choose from. FROM a request for `Customers` TO a request for `dbo.Customers`, or for `Customers` with `remoteSchema: 'dbo'`. A bare name that fits one table works as before. In the Console's datasource page the sync dialog sends the bare name only, so import such a table from the Tables tab in Studio.
- **An object imported from SQL Server with `remoteSchema`, as the Studio Tables tab does, where its table was not the first one listed.** It was saved with the right binding and the columns of the other table, and passed validation against that other table. Validation now compares it with its own table and reports `missing_column` for each column that table does not have. With the defaults (`checkOnBoot: true`, `onMismatch: 'fail'`) the server then does not start. Before the upgrade, look for such objects: imported from SQL Server, with a table name that another schema also holds, and with fields that are not columns of their own table. If there may be one, set `external.validation.onMismatch: 'warn'` on its datasource before the upgrade, because a datasource saved in Setup cannot be changed there while the server is down. Correct the object after the upgrade, since an import by the earlier version reads the wrong columns again. Then set `onMismatch` back.

To correct an imported object, do one of these. An import over it under the same name is refused with `409 DESTRUCTIVE_CHANGE`, because it drops the fields the table does not have.

- Import the table under a new object name, move what uses the old object to the new one, and delete the old one.
- Draft the table, and save that definition over the object with `PUT /api/v1/meta/object/NAME?force=true`. This replaces its fields, changes made by hand included.

On SQL Server, validation compares a bound object with the table of its own schema, so a correctly bound object no longer fails against the other table. Where that schema lists no such table, the comparison is by name, as before: views are not listed, so an object bound to a view that has the name of a table in another schema keeps passing.

An object that was imported as `Sales.Customers` and saved with `external.remoteSchema: 'dbo'` agrees with the table it is bound to, so validation does not report it. Check the objects you imported from SQL Server by a qualified name: if `external.remoteSchema` is not the schema you asked for, correct the object in one of the two ways above.

An introspected table of `@objectstack/driver-sql` carries the new optional key `ownSchema` on PostgreSQL, MySQL and Oracle.
