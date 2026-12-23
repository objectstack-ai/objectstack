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

Importing the same table again is accepted as before, with its schema stated or left out, when the object's binding tells which listed table it reads. An import states the schema wherever the listing does, so what follows mostly concerns bindings written by hand or shipped in a package. Three kinds of binding do not tell it, and an import over them, which was accepted, is now refused:

- **It names no schema, and several schemas have the table.** The refusal carries `details.tableUnresolved: true`. FROM an object bound with `external: { remoteName: 'Customers' }`, on a datasource that lists `dbo.Customers` and `Sales.Customers`, imported again with `{ "remoteSchema": "dbo" }`. TO the same import, after the object's definition is saved once through `PUT /api/v1/meta/object/NAME` with `external: { remoteSchema: 'dbo', remoteName: 'Customers' }`.
- **It states a schema in both `remoteName` and `remoteSchema`**, for example `external: { remoteSchema: 'OldErp', remoteName: 'dbo.Customers' }`. The refusal and the fix are the same: save the binding once with one `remoteSchema` and a bare `remoteName`, if the object reads that table.
- **Its table is no longer listed.** The object is taken to read another table: import under another `name`, or save its definition.

An object that an earlier import already pointed at another table is not changed, and validation does not report it. If you imported same-named tables, compare `datasource` and `external` of the object with the table you meant.
