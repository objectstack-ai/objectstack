---
'@objectstack/metadata-protocol': patch
'@objectstack/objectql': patch
'@objectstack/runtime': patch
'@objectstack/spec': patch
'@object-ui/app-shell': patch
---

fix(packages): uninstalling a package removes its tables in the datasource their records are in

Clause-②: yes (widening)
Metadata-protocol: none

- Uninstalling a package, or deleting an object with its data, drops the object's table in the datasource its records are in. Before, a table in a named datasource stayed there with its records while the answer said success, and an object of that name created again showed the old records. "Structure only" (`?keepData=true`) still keeps every table, and a table of an external datasource is never dropped.
- A table that could not be dropped, because its datasource cannot be reached for example, is named in the answer: one `object-storage-left` entry, severity `warning`, in the `advisories` of `DELETE /api/v1/packages/:id`, with the table and the datasource it is still in. Studio and Setup show it as a warning that stays on the screen until it is closed.
- A package that brings its own datasource now has its tables dropped before the datasource goes.
- For a host that calls the engine: `ObjectQL` has a new method `objectStorageOf(name)`, which answers where an object's records are. `dropObjectSchema(name, storage?)` takes that answer for an object that has since left the registry; without it, such a name still goes to the default database. It now rejects when the table could not be dropped, where it returned without a word before.
