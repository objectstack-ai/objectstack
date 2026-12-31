---
"@objectstack/core": patch
"@objectstack/runtime": patch
---

fix(core): a stopping server closes its database last, so the audit log keeps its last rows and the stop does not hang

Clause-②: no
Metadata-protocol: none

A server closed its database before every plugin had stopped. In a server that starts from a built app file (`os start --artifact`), or whose host config lists the plugins of `createStandaloneStack()`, the audit log stopped after the database. Two things followed:

- **Lost rows.** With record-view auditing or dataset-query auditing switched on in such a host config, every stop lost the views and queries of the last two seconds. An app that switches them on in its own `objectstack.config.ts`, as the documentation shows, did not lose them.
- **A hang.** A stop that met a sealing pass of the audit log waited 60 seconds, logged `Shutdown timed out` and ended with exit code 1. No saved record was lost.

The plugins that close a database are now stopped after all others, at a stop and when a failed start is undone, on `ObjectKernel` and on `LiteKernel`. What a plugin still writes in its `destroy()` is stored. Nothing has to be changed in an app or a plugin.

The `Shutdown timed out` line now names what the server was waiting for, for example `Shutdown timed out waiting for plugin 'com.objectstack.audit' to stop — forcing exit`. The limit and the exit code are unchanged. A log filter on the full text `Shutdown timed out — forcing exit` has to match `Shutdown timed out` instead.
