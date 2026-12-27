---
"@objectstack/driver-sql": patch
"@objectstack/service-datasource": patch
---

fix(service-datasource): list an external table whose name contains a dot under its real name, and refuse to import it

Clause-②: yes
Metadata-protocol: none

A remote table whose own name contains a dot (created as `"erp.lines"`) was listed as table `lines` of schema `erp`. Importing it saved an object bound to that other table, which failed on every read, or read the other table where one exists. It is now listed, and saved in the catalog, under its real name and schema, and a draft or an import of it answers `400` with the reason `table_name_dotted`. No binding can name such a table yet. To import it, rename it in the remote database. An object already imported from such a table is not changed: correct its `external` binding, or remove it.

An introspected table of `@objectstack/driver-sql` carries the new optional key `ownName` when its own name contains a dot, and only then. All other tables are listed, drafted and imported as before, including `schema.table` names.
