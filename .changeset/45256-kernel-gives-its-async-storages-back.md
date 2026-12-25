---
'@objectstack/core': patch
'@objectstack/objectql': patch
'@objectstack/plugin-security': patch
'@objectstack/driver-turso': patch
---

fix(objectql,plugin-security,driver-turso): on Node 22, a kernel that was shut down no longer slows the process it ran in

Clause-②: yes (widening)
Metadata-protocol: none

On Node 22 an `AsyncLocalStorage` that was used once is copied onto every new promise of the process until it is switched off. The engine holds four of them, the security plugin one and the Turso driver one, and a shutdown switched off none. So a process that shut kernels down and built them again got slower with each one, on every save and every list, until it was restarted. They are now given back when the kernel shuts down. The Turso driver gives its own back in `disconnect()`, which the kernel calls when the datasource service opened the connection. A host that opened the driver itself, or mounted it with `DriverPlugin`, calls `disconnect()` as before.

- **A write still running at shutdown keeps its transaction.** A storage goes only when the last call using it has ended, so such a write is stored whole or undone whole, as before.
- `@objectstack/core` has a new export, `ReleasableAsyncLocalStorage`: an `AsyncLocalStorage` with `release()`, for a plugin or driver that holds one in an instance field. Call `release()` in `destroy()` or `disconnect()`.
- `ObjectQL` has a new method, `releaseAmbientStores()`. `ObjectQLPlugin` and `ObjectQL#destroy()` call it. A host that builds an engine without the plugin and drops it without `destroy()` calls it itself.

Kernels that run side by side in one Node 22 process still slow each other. Node 24 does not have this cost.
