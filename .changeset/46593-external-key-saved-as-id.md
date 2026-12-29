---
'@objectstack/service-datasource': patch
'@objectstack/spec': patch
'@objectstack/mcp': patch
'@object-ui/app-shell': patch
---

fix(service-datasource): an imported external table whose key is not named `id` can be opened, edited and written

Clause-②: no
Metadata-protocol: none

An import of a table keyed by, say, `order_no` answered 201 with nothing to review, and then no record of it worked: every row listed `id: null`, a read of one answered 400, an edit 403 and a create 503. Measured on SQLite, PostgreSQL 16 and MySQL 8.0, for a text, number, generated and uuid key.

- A key of one column is now saved as the field `id`, through `external.columnMap`, and keeps the column's own name as its label. The `review` says so. This holds for every way to import or draft a table: Studio, the REST routes, the MCP tool `import_object` and `os datasource introspect`. A draft's `primaryKey` then reads `['id']`.
- Nothing is mapped by guess. For a key of several columns, a table with no key, or a table where another column is `id` already, the `review` names the table, the reason and what to do.
- Your own `rename` always wins. A script that imports such a table and reads the field `order_no` can keep it with `rename: { order_no: 'order_no' }`.
- An object imported earlier keeps its fields. The `review` of a repeated import says how to repair it, and so does the page "External datasources".
- What stays: a record created without a key on a text key column, `order_no` included, is stored with a value the platform makes. Send the `id` on a create where the key means something, as an order number does. A number key that the database does not fill needs one too. Without it the create is refused or fails on PostgreSQL and MySQL, and nothing is stored. SQLite takes text in any column but an `INTEGER PRIMARY KEY`, so there a `bigint`, `numeric` or `date` key is stored with the platform's text as well.
- The sync wizard names the synced object's field as before (`order_no`). OData datasources are unchanged: their driver already answers the entity key as `id`.
