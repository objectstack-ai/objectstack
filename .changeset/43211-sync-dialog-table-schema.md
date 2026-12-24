---
"@object-ui/app-shell": patch
---

fix(app-shell): the datasource Sync dialog imports the table that was ticked when two schemas hold one of the same name

Clause-②: no
Metadata-protocol: none

In Setup's Datasources page, "Sync objects" listed `dbo.Customers` and `Sales.Customers` as two rows and picked them by the bare name. Ticking one ticked both, and the import named no schema, so the server refused it as ambiguous and neither table could be imported there. Each row is now ticked on its own, the import states the row's schema, and a table that fails is named with its schema in the message.

Both tables take the same object name by default. When the first is imported, importing the second is refused with the reason, and the first object is left as it is. To import both, give one of them another object name over the API (`name` in the import request) or with the MCP tool `import_object`.
