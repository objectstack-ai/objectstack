---
'@objectstack/spec': patch
'@objectstack/core': patch
'@objectstack/driver-sql': patch
'@objectstack/driver-turso': patch
'@objectstack/metadata-protocol': patch
---

fix(import): an import into an external table gives a new row the id a create would give it

Clause-②: yes (widening)
Metadata-protocol: none

- An import into an external table whose key is a text of 16 to 35 characters stores its rows. Each row without an id failed before, because the import gave it a UUID of 36 characters, while a create gave the platform's id of 16.
- A new row of any external table with a text key now gets that id of 16 characters from an import too, where it used to get a UUID. A UUID key column still gets a UUID. Tables the platform made, and keys the database makes, are imported as before.
- A row that is stored although its answer was lost is found again where PostgreSQL fills a `char(n)` key up with blanks. It was reported as failed.
- `IDataDriver` has a new optional member, `makeKeys(object, count, options?)`: the keys a create would make for so many new rows, or `undefined` where the driver has no form to ask for. A driver without it works as before, with UUIDs. The `protocol` service answers it under the same name.
