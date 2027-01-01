---
'@objectstack/objectql': patch
'@objectstack/service-datasource': patch
'@objectstack/runtime': patch
'@objectstack/spec': patch
---

An app whose own default datasource cannot be connected no longer writes its records into the main database.

Clause-②: no (narrowing)
Metadata-protocol: none

BREAKING for what used to be accepted: while the connect of the datasource that a package names as its `defaultDatasource` has failed, or the host's connect policy refuses it, every read and write of the package's objects now answers `503 ERR_DATASOURCE_UNAVAILABLE`, as for an object bound to that datasource by name. Before, the main database took them, without a word, and the app showed none of those records once its own database was back.

- The server still starts. The package's tables are not created in the main database, and its seed records are refused and logged. They load at the next start that reaches the datasource.
- The same `503` covers the moment in which an edit in Setup replaces the connection of a datasource. Before, a package's objects went to the main database in that moment, and mapped objects got a plain error. When the new connection fails, the previous one stays in use, as before.
- A datasource that connects gets the tables of the packages that name it as their default. Before, neither one declared with `autoConnect: true` nor one created in Setup got them, and the objects answered "no such table". The seed records of an app now load after the datasources made in Setup have been tried.
- A `defaultDatasource` that no datasource has, or that nothing connects, keeps the objects in the main database as before. One warning in the server log now names the package, the datasource and the objects.
- A package whose default datasource is the main database answers as before. So do the platform's own packages when the datasource they name failed to connect or was refused by the policy: they stay in the main database. While an edit replaces the connection of that datasource, they get the same `503`.

**If the datasource of one of your apps was ever down while the server ran**, look for records left behind. Nothing moves them. The tables to look at carry the names of the objects of that package that have no `datasource` of their own and no mapping rule. Open each of them in the main database: an empty or missing table means that nothing was left. For one that holds rows, compare its `id` values with the same table in the app's own database. A row whose `id` is only in the main database was written while the other was down; `created_at` gives the time. Copy those rows over yourself, and only then empty the table in the main database. Seed records can be in both, with different ids: compare them by the key the seed names.

<!-- adr-0087: not-required (no-migration-prescription) No metadata an author writes changes: the same defaultDatasource stays valid, and what narrows is the answer while that datasource is not connected, which depends on the deployment and no rewrite of the source can settle. -->
