---
'@objectstack/runtime': patch
---

fix(runtime): `ctx.api.transaction(fn, { require: true })` in a hook or action body is refused when there is no transaction

Clause-②: no
Metadata-protocol: none

`{ require: true }` asks `ctx.api.transaction` to refuse rather than run without a transaction. An in-process handler was refused; a hook or action body was not. The sandbox dropped the option, ran the callback with no transaction, and kept every write made before a throw. A body now gets the same `ERR_TRANSACTION_UNSUPPORTED`, before its callback runs, when the default datasource's driver has no transactions (Turso's remote transport, for example). Joining a transaction that is already open satisfies the option.

A call without the option behaves as before. A body that already passes `{ require: true }` on a driver with no transactions used to run and is now refused: drop the option if the writes may land without a rollback.
