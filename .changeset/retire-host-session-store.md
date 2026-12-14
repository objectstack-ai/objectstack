---
'@objectstack/plugin-auth': patch
---

feat(plugin-auth)!: sessions live in the database; a host-supplied session store is no longer accepted

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (runtime-export-retired @objectstack/plugin-auth#cacheSecondaryStorage) Published runtime function of plugin-auth with no metadata surface: no Zod schema, no spec declaration, no stored row, so there is nothing for objectstack migrate meta to rewrite; the compiler carries the break. The retired AuthManager option is a runtime config member, not metadata either; it is refused at boot with its remedy, which is the channel that reaches an untyped caller. -->

**BREAKING** The session of record is the `sys_session` row, always. The `AuthManager` / `AuthPlugin` option `secondaryStorage` and the `cacheSecondaryStorage()` adapter are retired. That option moved sessions into a cache the server could not enumerate, so the controls that end a session (idle timeout, absolute lifetime, the concurrent cap, password resets, bans, `os user set-password`) could not reach a session kept there.

A server that still passes the option does not start: the auth manager refuses it at construction, and on a config patch, with the error `[auth] the secondaryStorage option was retired.` followed by the remedy. An explicit `secondaryStorage: undefined` is read as absent.

What to do instead: delete `secondaryStorage` from the options you pass to `AuthPlugin` or `AuthManager`; sessions are kept in the database and nothing replaces it.

- FROM `cacheSecondaryStorage(cache)` TO nothing: delete the call. Shared rate-limit counters already count in the kernel `cache` service through `rateLimitStorage`, so a multi-node deployment shares them by registering a shared cache adapter (for example Redis) with `@objectstack/service-cache`, as before.

Unchanged: `rateLimitStorage`, `sharedCounterStore`, `createLazyCacheRateLimitStorage` and `createLazyCounterStore`. A host that builds its own better-auth instance and passes it as `authInstance` is not affected by this change.
