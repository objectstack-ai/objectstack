---
"@objectstack/driver-sql": patch
"@objectstack/service-datasource": patch
---

fix(service-datasource): importing a table by its schema never takes a same-named table of another schema

Clause-②: yes
Metadata-protocol: none

Where two schemas of an external database hold a table with the same name, a draft or an import of `Sales.Customers` could take the columns and the binding of `dbo.Customers`, with no error: the first table listed won. A name that states a schema, in the name or as `remoteSchema`, now takes the table of that schema or answers that it is not found. On PostgreSQL, MySQL and Oracle this also holds for a schema the connection does not list, which used to answer with the listed table of the same name.

A bare name that fits tables of more than one schema is refused with `400` and the reason `table_name_ambiguous`, and the message lists the names to choose from. A bare name that fits one table works as before.

Validation compares a bound object with the table of its own schema on SQL Server, so a correctly bound object no longer fails against the other table. Where that schema lists no such table, the comparison is by name, as before: views are not listed, so an object bound to a view that has the name of a table in another schema keeps passing. An object that an earlier import bound to the wrong schema is therefore not reported. Check objects imported from SQL Server by a qualified name before this release: if `external.remoteSchema` is not the schema you asked for, import the table again.

An introspected table of `@objectstack/driver-sql` carries the new optional key `ownSchema` on PostgreSQL, MySQL and Oracle.
