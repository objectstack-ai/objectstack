---
'@objectstack/objectql': patch
'@objectstack/metadata-protocol': patch
'@objectstack/service-datasource': patch
'@objectstack/runtime': patch
'@objectstack/spec': minor
---

fix(objectql): a package created in Studio or through `POST /packages` uses the `defaultDatasource` it names

Clause-②: yes (widening)
Metadata-protocol: added

Its objects were served by the main database whatever the key said, also after a restart. They are now in the named datasource, at once and after a restart, and the delete guard of that datasource counts them.

No record moves by itself. A package that already has records in the main database stays there: its answer carries the new `defaultDatasourceNotFollowed` (`datasource`, `objects`, `message`), and the server log says the same. Move the records to the named datasource, remove them from the main database and restart to change that. An install that names another datasource, or none, over a package whose records are in the one it has keeps that one and says so.

A package without records in the main database changes at the next start: its tables are created in the named datasource, and while that datasource cannot be reached its objects answer `503 ERR_DATASOURCE_UNAVAILABLE`, as those of a package from code do. Leave `defaultDatasource` out of the package to keep it in the main database.
