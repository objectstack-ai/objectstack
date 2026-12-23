---
"@objectstack/service-datasource": patch
---

fix(service-datasource)!: importing an external table never changes what an existing object reads

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or public export is removed and no stored row is converted; what narrows is which import requests are accepted; an object an earlier import pointed at another table agrees with that table, so nothing stored tells it from one that was meant, and no migration can find it -->

An import names its object after the remote table, without the schema, and saved it over whatever held that name. Importing `Sales.Customers` after `dbo.Customers` answered "created" twice and left one object, which read the second table. The same went for one table name on two datasources, for two tables whose names give one object name (`OrderLines` and `order_lines`), and for a table over an ordinary object of the platform, whose records could then not be read.

**BREAKING**: an import whose object name is held by an object that does not read the imported table is refused with `400 EXTERNAL_IMPORT_ERROR` and the new `details.reason` `object_name_taken`. The message names the table and datasource the object reads, or says that it is not an external object, and nothing is saved. This holds for `POST /api/v1/datasources/:name/external/tables/:remote/import`, for the Studio Tables tab and "Sync objects", and for the MCP tool `import_object`.

- To import the table beside the object: FROM `{ "remoteSchema": "Sales" }` TO `{ "remoteSchema": "Sales", "name": "sales_customers" }`.
- To point the object at the other table on purpose, save its definition with `PUT /api/v1/meta/object/NAME`.

Importing the same table again works as before, with its schema stated or left out. It is also refused where the table the object reads cannot be told: the table is no longer listed, or the object names no schema and tables of several schemas have the name.

An object that an earlier import already pointed at another table is not changed, and validation does not report it. If you imported same-named tables, compare `datasource` and `external` of the object with the table you meant.
