---
"@objectstack/mcp": minor
"@objectstack/runtime": patch
---

feat(mcp): `import_object` takes `rename`, so an assistant can give an external table its key

Clause-②: yes (widening)
Metadata-protocol: none

The MCP tool `import_object` takes the optional `rename` that `POST …/external/tables/NAME/import` takes: an object of remote column name to field name, such as `{ "order_no": "id" }`. Where no column of a table could be saved as `id`, the import's `review` says to import again with a `rename`; an assistant can now do that itself. Where an object of the table is saved already, it gives a new `name` too. The tool's description and the served `SKILL.md` say so.

A `rename` that is no object of names is refused before anything is read. Every other refusal is the REST import's own.
