// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Sessions live in the database. A host-supplied session cache is no longer
 * accepted.
 *
 * ## The rule
 *
 * The session of record is the `sys_session` row, always (ADR-0069 D4, and its
 * P2 row: "the session of record is always `sys_session`"). Every control that
 * ends or bounds a session — idle timeout, absolute lifetime, the concurrent
 * cap, a password reset, a forced reset, a ban, the operator's
 * `os user set-password`, the development seed's retirement at a production
 * boot — finds the session by that row and ends it by writing it.
 *
 * `AuthManagerOptions.secondaryStorage` was the one host option that moved the
 * session of record somewhere else: handed to better-auth, it makes the store
 * the only home of a session (`createSession` writes no `sys_session` row,
 * `findSession` answers from the store without reading the database), and the
 * store cannot be enumerated, so the controls above cannot reach a session
 * kept there. The option is retired, and with it the `cacheSecondaryStorage()`
 * adapter that built such a store from the kernel `cache` service (maintainer
 * ruling of 2026-12-13, which supersedes the opt-in posture of 2026-08-27).
 *
 * ## Refused, never dropped
 *
 * A host that still passes the option is refused at boot, by name, with what
 * to do instead (`assertNoHostSessionCache`). Dropped silently, the host would
 * believe it still ran a shared session store; refused, it learns the option is
 * gone the first time it starts. The constructor runs the assertion on its
 * config and `applyConfigPatch` runs it on the patch, so no entry path takes a
 * session store in.
 *
 * ## What does not move
 *
 * The cross-node rate-limit counters never needed the option: they count in
 * the kernel `cache` service through `rateLimit.customStorage`
 * (`rate-limit-storage.ts`, `AuthManagerOptions.rateLimitStorage`), and the
 * per-number OTP budget through `sharedCounterStore`. Both stay. A multi-node
 * deployment shares them by registering a shared cache adapter (Redis) with
 * `@objectstack/service-cache`, as before.
 */

/** The one-sentence remedy the refusal names; kept whole so the guidance cannot drift between call sites. */
const REMEDY =
  'Remove secondaryStorage from the AuthPlugin / AuthManager options. Sessions live in the database (sys_session) only, ' +
  'and a host-supplied session store is no longer accepted. Shared rate-limit counters need no option: they count in the ' +
  'kernel cache service, so a multi-node deployment registers a shared cache adapter (for example Redis) with ' +
  '@objectstack/service-cache.';

/**
 * Refuse a config (or a config patch) that still carries the retired
 * `secondaryStorage` option. `undefined` reads as absent, like every other
 * retired option's assertion (`assertMfaRequirementOptions`).
 */
export function assertNoHostSessionCache(config: object): void {
  if (!Object.prototype.hasOwnProperty.call(config, 'secondaryStorage')) return;
  if ((config as { secondaryStorage?: unknown }).secondaryStorage === undefined) return;
  throw new Error(`[auth] the secondaryStorage option was retired. ${REMEDY}`);
}
