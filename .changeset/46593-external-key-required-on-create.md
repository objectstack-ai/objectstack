---
'@objectstack/objectql': minor
'@objectstack/core': minor
'@objectstack/driver-sql': minor
'@objectstack/service-datasource': minor
'@objectstack/spec': patch
'@objectstack/mcp': patch
'@object-ui/plugin-form': patch
---

feat(objectql,service-datasource)!: a create in an external table brings the key that nobody else makes

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none (no published skill teaches `required` on an `id`; `content/docs/data-modeling/external-datasources.mdx` carries the rule and is updated here)

An external table can be keyed by a value only its users know, such as an order number. A create without one was stored with an id the platform made up, so a wrong order number stood in the customer's table. `required: true` on the field `id` said that the key is needed, and nothing held it.

- An import now asks the database who makes the key of a new row. Where nobody does, it saves the field `id` with `required: true`: a number key that the database does not fill, and a text key with a name of its own such as `order_no`. A uuid key, a key the database makes, and a text key that is itself called `id` stay as they were.
- An object imported before keeps what it says, also when its table is imported again. The page "External datasources" says how to ask for the key there.
- A key that is already taken is refused with `field: "id"`, the object's field, where the answer named the remote column `order_no`. The same holds for every column that `external.columnMap` gives another name. MySQL names only the index, so there the answer still has no `field`.
- An introspection of a SQL datasource says who makes a new key, as `newKeyMaker` on each table with a key of one column: `database`, `uuid` or `none`.
- The MCP tool `import_object` no longer promises a review entry for a key that is already called `id`.
- An edit form keeps the key locked whenever it is not a create form, by the same test the form itself uses.

**BREAKING** for objects imported from now on, and for an external object that already declares `required: true` on `id`: a create without a key is refused with the field named.

- FROM: `POST /api/v1/data/erp_orders { "title": "New" }` answers 201 and stores a made-up key, or fails in the database.
- TO: it answers `400 VALIDATION_FAILED` with `required` on the field `id`, before anything reaches the database. Send the key: `{ "id": "SO-1003", "title": "New" }`. `null` and an empty text count as none.
- A file import makes no id for such a row and reports the same reason on it, in a dry run too. Bring the key in the file.
- Where the platform's own id is the right key, remove `required` from `id`.

An update is not asked for the key. The `id` of an object the platform stores is not affected, whatever it declares.

<!-- adr-0087: registered external-id-required-held-on-create -->
