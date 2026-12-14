---
'@objectstack/plugin-auth': patch
---

feat(plugin-auth)!: sessions live in the database; a host-supplied session store is no longer accepted

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (runtime-export-retired @objectstack/plugin-auth#cacheSecondaryStorage, @objectstack/plugin-auth#AuthManagerOptions.secondaryStorage) Published runtime TypeScript surface of plugin-auth with no metadata surface: no Zod schema, no spec declaration, no stored row, so there is nothing for objectstack migrate meta to rewrite; the compiler (and the boot refusal for untyped callers) carries the break. -->

**BREAKING** The session of record is the `sys_session` row, always. The `AuthManager` / `AuthPlugin` option `secondaryStorage` and the `cacheSecondaryStorage()` adapter are retired. That option moved sessions into a cache the server could not enumerate, so the controls that end a session (idle timeout, absolute lifetime, the concurrent cap, password resets, bans, `os user set-password`) could not reach a session kept there.

A server that still passes the option does not start: the auth manager refuses it at construction, and on a config patch, with the error `[auth] the secondaryStorage option was retired.` followed by the remedy. An explicit `secondaryStorage: undefined` is read as absent.

What to do instead: remove the option. Nothing else is needed.

- FROM `secondaryStorage` on `AuthManagerOptions.secondaryStorage` (an `AuthPlugin` / `AuthManager` option) TO no option at all: sessions are kept in the database.
- FROM `cacheSecondaryStorage(cache)` TO nothing: delete the call. Shared rate-limit counters already count in the kernel `cache` service through `rateLimitStorage`, so a multi-node deployment shares them by registering a shared cache adapter (for example Redis) with `@objectstack/service-cache`, as before.

Unchanged: `rateLimitStorage`, `sharedCounterStore`, `createLazyCacheRateLimitStorage` and `createLazyCounterStore`. A host that builds its own better-auth instance and passes it as `authInstance` is not affected by this change.
