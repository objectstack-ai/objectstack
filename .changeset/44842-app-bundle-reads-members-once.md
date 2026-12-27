---
"@objectstack/rest": patch
"@objectstack/metadata-protocol": patch
---

perf(rest,metadata-protocol): an app opens faster after a metadata change, because its bundle reads the stored rows of all its members with two statements instead of one for each member

Clause-②: yes (widening)
Metadata-protocol: none

Widened published surface (additive, so every bump stays `patch`): `ObjectStackProtocolImplementation` in `@objectstack/metadata-protocol` gains a public `primeItemRows({ items })`, which reads the stored rows of many items ahead of their own reads. It is in-process, answers nothing and is never sent on the wire.

The first `GET /meta/app/:appId/bundle` after a publish, an install or a package delete, and the first one after the rows were not read for 30 seconds, sent one `sys_metadata` statement for each object, view, page and dashboard of the app. It now sends one for all the objects and one for all the views, pages and dashboards. The answer does not change, byte for byte. A member that has a stored row of its own still costs one more statement, for its `version`.

Callers that ask for the same stored rows at the same time now share one statement. A read inside a transaction shares nothing, a failed read is reported to each caller and not kept, and a read older than the cache's time bound is not waited for.

A read that starts after a save, a publish or a delete has committed never takes the answer of a read that started before the commit. Before, on a store with more than one connection, a read sent between the write and its commit left the old row in the cache, and it could be served for up to 30 seconds after the save was answered.

With `OS_METADATA_OVERLAY_CACHE_TTL_MS=0` every read goes to the store by itself, as before.
