---
'@objectstack/runtime': patch
---

fix(runtime): `ctx.api.transaction` in a job body opens a database transaction

Clause-②: no
Metadata-protocol: none

A job body's `ctx.api.transaction` opened no transaction: a job that failed half way kept the first half, and with `{ require: true }` it was refused on every database. It now opens a real one, as an action body's does, so a throw takes back every write in the callback, and a conditional write in it holds its row for the statements after it.

- In a transaction, a write to an object on another datasource than the default is refused, as in an action body.
- A hook, action or job body whose `ctx.api.transaction` gets no transaction, because the default datasource has none to give, now says so in the log, once.
- A body stopped by its time limit while it waited for a connection gives that connection back.
