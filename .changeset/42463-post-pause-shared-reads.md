---
'@objectstack/core': patch
'@objectstack/plugin-auth': patch
---

fix(core,plugin-auth): requests that arrive together after a short idle share one read of the Default Organization, the localization settings and an organization's access policy

Clause-②: no
Metadata-protocol: none

These three answers are kept in process for 30 seconds. When an entry had lapsed, every request that arrived while its read was still running issued the same read again, so N requests after a pause paid N copies. A request that misses the cache while the same read is in flight now waits for that read instead of starting its own.

What may join is unchanged from what a cache hit may serve: the Default Organization and localization reads are joined only under the same invalidation stamps a stored entry carries, so a write to `sys_organization`, `sys_setting` or `sys_platform_setting`, a `localization` settings change or a non-`write` epoch bump between the two requests sends the later one to the store. An access policy read is dropped with the cache on an `access_policy` change, and an answer read before the change is no longer written back over it. With `OS_LOCALIZATION_CACHE_TTL_MS=0`, or on an engine without the write seams, every call still reads on its own. A shared read that fails fails every request that joined it and stores nothing.
