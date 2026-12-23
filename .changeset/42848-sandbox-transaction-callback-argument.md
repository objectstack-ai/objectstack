---
'@objectstack/runtime': patch
---

fix(runtime): `ctx.api.transaction` in a hook or action body hands its callback the transaction

Clause-②: no
Metadata-protocol: none

The documented form, `await ctx.api.transaction(async (tx) => { await tx.object('task').insert(…) })`, passed `os validate` and `os build` and then failed every run: the sandbox called the callback with no argument, so `tx` was `undefined` and the caller saw a bare 500. The callback now gets the two arguments the published `HookApi.transaction` type declares: `tx`, whose reads and writes run in the transaction, and `{ owned }`, which is `true` when this call opened the transaction and `false` when it joined one already open or the driver has none.

A callback that takes no argument and uses `ctx.api` behaves as before. Nothing needs to be rebuilt or edited.
