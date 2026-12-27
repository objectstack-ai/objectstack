---
'@objectstack/verify': patch
---

fix(verify): `bootStack` returns when the app's seed is complete, however long it takes

Clause-②: no
Metadata-protocol: none

A test that boots an app with a large seed could read it with the last rows missing. The seed gets 8 seconds at boot and goes on in the background after that, and `bootStack` returned without waiting for it. Raising `OS_INLINE_SEED_BUDGET_MS` helped up to 30 seconds, and past that failed the boot.

`bootStack` now returns once every seeded row is written and has its owner. There is nothing to set: a suite that set `OS_INLINE_SEED_BUDGET_MS`, or waited for the rows itself, can drop that. Give a suite with a large seed a timeout that fits it, because the boot has no limit of its own; the log says once what it waits for.

`os verify` boots the same way: it now waits for a seed until it ends, where it failed after 120 seconds.

An app without a seed, a seed that finishes in time and a multi-tenant boot take as long as before, and a seed that drops rows is reported as before.
