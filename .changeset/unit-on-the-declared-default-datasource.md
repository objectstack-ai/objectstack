---
'@objectstack/objectql': patch
'@objectstack/rest': patch
---

fix(objectql,rest): a transaction opens on the default datasource the project declares

Clause-②: no
Metadata-protocol: none

A project can send all its objects to a datasource it declares, with `datasourceMapping: [{ default: true, datasource: 'main' }]`. The engine opened every transaction on another database there, the one the server starts with, which holds none of the objects. So the first write inside a transaction was refused. It now opens on the declared datasource.

On such a deployment, whether the datasource is declared by `filename`, by `url` or by `host` and `port`:

- Saving metadata over `PUT /api/v1/meta/...` works, where it answered 500.
- An atomic batch works: it stores every record or none.
- Two batches that send the same `expectedVersion` at the same moment do not both succeed. One is stored, the other gets 409.
- `os migrate meta --stored`, `protocol`, `packageless-overlays`, `security-catalog-overlays` and `recorded-by` change the stored rows under `--apply`. You no longer have to set `OS_DATABASE_URL` for the run.
- `ctx.api.transaction` works in a hook and in an action.
- A hook that aborts after the write, a cascade delete and `updateEach` are undone as a whole when they fail. Before, they left the part that was already written, without an error that said so.

Nothing changes for a project with no `datasourceMapping`, or with a `default: true` rule that names `default`. A project that keeps some objects in the primary database, by a rule or by `datasource` on an object, keeps its transactions there, as before.

A write to a second datasource inside a transaction is still refused.
