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

No record moves by itself. A package that already has records in the main database stays there: the `/packages` answers carry the new `defaultDatasourceNotFollowed` (`datasource`, `objects`, `message`) to a deployment administrator, and the server log says the same. To change that, stop every server process, move the records to the named datasource, remove them from the main database and start again. An install that names another datasource, or none, over a package whose records are in the one it has keeps that one and says so.

A package without records in the main database changes at the next start: its tables are created in the named datasource, and while that datasource cannot be reached its objects answer `503 ERR_DATASOURCE_UNAVAILABLE`, as those of a package from code do. Leave `defaultDatasource` out of the package to keep it in the main database.

While the server could not read yet where the records of such a package are, its objects answer the same `503`, and nothing is read from or written to either database. It asks again on a later request, without a restart.
