---
"@objectstack/runtime": patch
---

fix(runtime): `ctx.text` inside `ctx.api.transaction` no longer waits for a second database connection

Clause-②: no

A script action or a hook body that declares `texts` and asks for one with `ctx.text` inside a
transaction it opened read the organization's Localization setting on another connection while it held
one. On SQLite, which has one connection, a single call waited until its time limit. On PostgreSQL the
same happened once as many people pressed the button at the same moment as the connection pool holds
connections, and nobody got an answer.

For a body that declares `texts` and is granted `api.transaction`, the organization's language is now
read once, before the body starts, and used for every `ctx.text` of that run. Every other body still
reads it when it asks. A Localization setting that cannot be read still rejects the `ctx.text` call,
where the body can catch it. No metadata changes: a body that asked before its transaction to avoid
the wait can ask inside it again.
