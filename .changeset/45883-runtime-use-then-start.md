---
'@objectstack/runtime': patch
---

fix(runtime): `runtime.use(plugin)` followed by `await runtime.start()` boots every plugin

Clause-②: no
Metadata-protocol: none

The documented way to start a runtime from code failed with `System failed to start. Missing critical services: data`: `Runtime.use()` dropped the promise of the kernel's async `use()`, so the kernel booted before the plugins were registered. `start()` now waits for every plugin handed to `use()`, and rejects with the reason when the kernel refuses one. `use()` still returns the runtime, so calls chain and need no `await`. Code that registers with `await runtime.getKernel().use(plugin)` works as before.
