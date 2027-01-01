---
'@objectstack/service-datasource': patch
'@objectstack/runtime': patch
'@objectstack/objectql': patch
---

A datasource created in Setup whose host does not answer no longer keeps the server from starting

Clause-②: no
Metadata-protocol: none

At every start the server connected the datasources created in Setup one after the other and waited
for each. A host that accepts a connection and never answers takes about ten seconds to give up, so
three of them passed the 30-second limit of a start and the server exited.

Their connects now run beside the start, eight at a time, and nothing waits for them. Until a connect
has a result:

- queries against the datasource's objects answer `503 ERR_DATASOURCE_UNAVAILABLE`, saying that the
  server is still connecting to it;
- the Datasources page shows `unvalidated`, and a Test says the same;
- the boot check of external objects leaves the datasource out and runs once it has connected. A
  mismatch found then is logged as an error; it cannot refuse a start that is over.

An edit or a delete made meanwhile takes effect at once, and a stop of the server does not wait.

The start still waits for a Setup-created datasource that holds the app's own data: one that an object
of a code package is bound to, one that a package names as its `defaultDatasource`, or the one named
`telemetry`. Datasources declared in code connect as before.

Also fixed: changing the connection settings of an external datasource in Setup made its imported
objects answer `500` until the next restart.

Creating a managed datasource in Setup, or changing its connection settings there, now also creates the
tables of the objects that a `datasourceMapping` rule routes to it. A change also creates those of a
package that names it as its `defaultDatasource`; creating the datasource does not. Before, only
objects bound by `object.datasource` got their tables.
