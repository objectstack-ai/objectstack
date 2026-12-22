// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Signing-key rotation: its two durations, and the pass that puts the
 * keys minted before it on the same clock.
 *
 * ## The rotation (#40269, ruling record 7879707054)
 *
 * better-auth's `jwt` plugin stamps `expires_at` on every key it mints:
 * {@link SIGNING_KEY_ROTATION_INTERVAL_SECONDS} after the mint. Past that
 * moment the key signs nothing more; the next signature mints its successor
 * and is signed with it. The old key stays in `/jwks`, and keeps verifying the
 * tokens it signed, for {@link SIGNING_KEY_GRACE_PERIOD_SECONDS} longer.
 *
 * ## The keys minted before it
 *
 * A key minted while no interval was configured carries no `expires_at`, and
 * better-auth reads that as "never expires": without this step an existing
 * deployment would keep its first key for ever.
 *
 * Their clock starts when this pass finds them: `expires_at` becomes now
 * plus one interval, whatever the key's age. ⛔ Never `created_at` plus one
 * interval: a key older than the interval and the grace period together would
 * leave `/jwks` at once, and every token it had signed would stop
 * verifying at once.
 *
 * ## When, and how it fails
 *
 * When the jwt plugin is built (`buildJwtPlugin`), so before that instance
 * signs or publishes a key, and only where the plugin is in use. It writes only
 * rows whose `expires_at` is null, so every later start finds none and costs
 * one read. It runs on each start rather than behind a ledger because such a
 * row can return: from a restored backup, or from a replica of the previous
 * release that mints a key during a rolling upgrade. Replicas starting together
 * each write nearly the same moment, which is harmless.
 *
 * It never throws: a key it could not reach keeps signing, as it did.
 */

import { SystemObjectName } from '@objectstack/spec/system';
import { isMissingTableError } from '@objectstack/types';
import { walkByKey, type ForcedResetRevocationEngine } from './forced-reset-revocation.js';

/** How long a signing key signs: 90 days, better-auth's `jwks.rotationInterval`, in seconds. */
export const SIGNING_KEY_ROTATION_INTERVAL_SECONDS = 90 * 24 * 60 * 60;

/**
 * How long a key that stopped signing stays in `/jwks`: 30 days, better-auth's
 * `jwks.gracePeriod`, in seconds. It is the old/new overlap. It must stay well
 * above both the keyring cache bound (`SIGNING_KEY_CACHE_TTL_MS`, one hour)
 * and the longest-lived token a key signs (the ID token, ten hours).
 */
export const SIGNING_KEY_GRACE_PERIOD_SECONDS = 30 * 24 * 60 * 60;

const PAGE_SIZE = 100;

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/** The slice of the data engine the pass reads and writes through. */
export type SigningKeyExpiryEngine = ForcedResetRevocationEngine & {
  find(object: string, query?: unknown, opts?: unknown): Promise<unknown>;
};

/** What one pass did. */
export interface SigningKeyExpiryOutcome {
  /** Keys given an `expires_at`. */
  stamped: number;
  /** Keys whose write was refused. */
  failed: number;
  /** `false` when the read did not finish, so such a key may remain. */
  read: boolean;
}

/**
 * Give every signing key with no `expires_at` one rotation interval from now.
 * Never throws; what it could not reach is logged at `error` with the remedy.
 */
export async function backfillSigningKeyExpiry(input: {
  /** The engine better-auth's storage adapter writes through; one with no read or write surface holds no key. */
  engine: unknown;
  now?: number;
}): Promise<SigningKeyExpiryOutcome> {
  const engine = input.engine as SigningKeyExpiryEngine | undefined;
  const outcome: SigningKeyExpiryOutcome = { stamped: 0, failed: 0, read: true };
  if (!engine || typeof engine.find !== 'function' || typeof engine.update !== 'function') return outcome;

  const expiresAt = new Date((input.now ?? Date.now()) + SIGNING_KEY_ROTATION_INTERVAL_SECONDS * 1000).toISOString();
  let cause: unknown;
  try {
    // One read decides the common case, no such key, and tells a keyring that
    // was never created (it holds no key) from a read that failed, which
    // `walkByKey` does not.
    const first = await engine.find(SystemObjectName.JWKS, { where: { expires_at: null }, fields: ['id'], limit: 1 }, { context: SYSTEM_CTX });
    if (Array.isArray(first) && first.length === 0) return outcome;
    outcome.read = await walkByKey(
      engine,
      SystemObjectName.JWKS,
      { expires_at: null },
      ['id', 'expires_at'],
      PAGE_SIZE,
      async (row, id) => {
        if (row.expires_at != null) return;
        try {
          await engine.update(SystemObjectName.JWKS, { id, expires_at: expiresAt }, { context: SYSTEM_CTX });
          outcome.stamped += 1;
        } catch (error) {
          cause = error;
          outcome.failed += 1;
        }
      },
    );
  } catch (error) {
    if (isMissingTableError(error, SystemObjectName.JWKS)) return outcome;
    cause = error;
    outcome.read = false;
  }

  if (outcome.stamped > 0) {
    console.info(
      `[AuthManager] ${outcome.stamped} JWT signing key(s) had no expiry and would never have rotated; `
        + `each now stops signing at ${expiresAt} and is replaced by a new key.`,
    );
  }
  if (!outcome.read || outcome.failed > 0) {
    console.error(
      '[AuthManager] not every JWT signing key without an expiry was given one '
        + `(${outcome.stamped} given, ${outcome.failed} refused, read ${outcome.read ? 'finished' : 'did not finish'}). `
        + 'Signing works as before, so nothing looks wrong, but a key left without an expiry never rotates. '
        + 'Remedy: make sys_jwks readable and writable for the server (database access, schema sync), then restart, '
        + 'which runs this again.',
      cause ?? '',
    );
  }
  return outcome;
}
