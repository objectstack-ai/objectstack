// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Sessions opened as another user before this release end at upgrade.
 *
 * ## The rule
 *
 * A session an administrator opens as another account lasts at most
 * {@link IMPERSONATION_SESSION_SECONDS} from the moment it was opened
 * (`principal-session-mint.ts`). Sessions opened as another account before
 * this release end at upgrade: at every boot, before the server serves a
 * request, the platform ends each live row with an opener
 * (`impersonated_by`) whose lifetime is spent (opened at least
 * {@link IMPERSONATION_SESSION_SECONDS} ago) or whose stored expiry lies past
 * it.
 *
 * A session opened as another account under this release is minted inside
 * its lifetime and held there, so it is never one of them, and a session
 * an account opened for itself (no opener) is never read.
 *
 * ## How it ends them
 *
 * Through the tombstone every revocation writes
 * (`forced-reset-revocation.ts`, {@link tombstoneSession}): the row stays,
 * with `revoked_at` set, a past `expires_at` and `revoke_reason`
 * {@link OPENED_AS_PAST_LIFETIME_REVOKE_REASON}, the published value for a
 * session that outlived its absolute lifetime. The rows are walked by key
 * ({@link walkByKey}), so every one is reached however many there are.
 *
 * ## When, and how it fails
 *
 * On `kernel:ready`, which settles before `kernel:listening` opens the
 * socket (`auth-plugin.ts`). It is idempotent: an ended row is a tombstone,
 * which the next boot's read does not select, so a database with nothing to
 * end costs one read on every boot.
 *
 * It never fails the boot. A read that did not finish or a write that was
 * refused is logged at `error` with the remedy, and the next boot runs it
 * again: a session left live still ends at its stored expiry. An engine with
 * no read surface (mock mode) or a session table that was never created holds
 * no session, and reads as none.
 */

import { SystemObjectName } from '@objectstack/spec/system';
import { isMissingTableError } from '@objectstack/types';
import { isLiveSession, tombstoneSession, walkByKey, type ForcedResetRevocationEngine } from './forced-reset-revocation.js';
import { IMPERSONATION_SESSION_SECONDS } from './principal-session-mint.js';

/**
 * The `revoke_reason` an ended row records: the published value for a session
 * that outlived its absolute lifetime (`sys_session.revoke_reason`).
 */
export const OPENED_AS_PAST_LIFETIME_REVOKE_REASON = 'absolute_max';

/** How many rows one read asks for; every row is read, a page at a time. */
const PAGE_SIZE = 500;

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/** The slice of the data engine the pass reads and writes through. */
export type OpenedAsUpgradeEngine = ForcedResetRevocationEngine & {
  find(object: string, query?: unknown, opts?: unknown): Promise<unknown>;
};

/** What one pass did. */
export interface OpenedAsUpgradeOutcome {
  /** Sessions ended. */
  ended: number;
  /** Sessions whose end was refused. */
  failed: number;
  /** `false` when a read did not finish, so such a session may remain. */
  read: boolean;
}

/** The rows the pass reads: live rows with an opener. */
const OPENED_AS_LIVE_ROWS = { impersonated_by: { $ne: null }, revoked_at: null } as const;

const toMs = (v: unknown): number => (v instanceof Date ? v.getTime() : v == null ? NaN : new Date(v as string).getTime());

/**
 * Whether a live row opened as another account is past its lifetime: opened
 * at least {@link IMPERSONATION_SESSION_SECONDS} ago, or holding a stored
 * expiry later than that lifetime allows. A row whose opening time or expiry
 * cannot be read is judged past it: its lifetime cannot be shown to hold.
 */
export function isOpenedAsSessionPastItsLifetime(row: Record<string, any>, now: number): boolean {
  const opened = toMs(row.created_at);
  const expires = toMs(row.expires_at);
  if (!Number.isFinite(opened) || !Number.isFinite(expires)) return true;
  const end = opened + IMPERSONATION_SESSION_SECONDS * 1000;
  return now >= end || expires > end;
}

/**
 * End every live session opened as another account that is past its
 * lifetime ({@link isOpenedAsSessionPastItsLifetime}). Never throws.
 */
export async function endOpenedAsSessionsPastTheirLifetime(
  engine: OpenedAsUpgradeEngine,
  opts: { now?: number; pageSize?: number } = {},
): Promise<OpenedAsUpgradeOutcome> {
  const now = opts.now ?? Date.now();
  const outcome: OpenedAsUpgradeOutcome = { ended: 0, failed: 0, read: true };
  outcome.read = await walkByKey(
    engine,
    SystemObjectName.SESSION,
    { ...OPENED_AS_LIVE_ROWS },
    ['id', 'impersonated_by', 'created_at', 'expires_at', 'revoked_at'],
    Math.max(1, opts.pageSize ?? PAGE_SIZE),
    async (row, id) => {
      if (!row.impersonated_by || !isLiveSession(row, now) || !isOpenedAsSessionPastItsLifetime(row, now)) return;
      if (await tombstoneSession(engine, id, now, OPENED_AS_PAST_LIFETIME_REVOKE_REASON)) outcome.ended += 1;
      else outcome.failed += 1;
    },
  );
  return outcome;
}

/** The logger the boot step writes to. */
export interface OpenedAsUpgradeLogger {
  info?: (msg: string, meta?: Record<string, any>) => void;
  warn: (msg: string, meta?: Record<string, any>) => void;
  error?: (msg: string, error?: Error, meta?: Record<string, any>) => void;
}

/**
 * The boot step (`auth-plugin.ts`, `kernel:ready`): end the sessions opened as
 * another account that are past their lifetime, and say what it ended. Never
 * throws; what it could not end is logged at `error` with the remedy.
 */
export async function endOpenedAsSessionsAtUpgrade(input: {
  engine: OpenedAsUpgradeEngine | undefined;
  logger?: OpenedAsUpgradeLogger;
  now?: number;
}): Promise<OpenedAsUpgradeOutcome> {
  const none: OpenedAsUpgradeOutcome = { ended: 0, failed: 0, read: true };
  const { engine, logger } = input;
  if (!engine || typeof engine.find !== 'function' || typeof engine.update !== 'function') return none;
  // One read decides the common case: no live row with an opener.
  try {
    const first = await engine.find(
      SystemObjectName.SESSION,
      { where: { ...OPENED_AS_LIVE_ROWS }, fields: ['id'], limit: 1 },
      { context: SYSTEM_CTX },
    );
    const rows = Array.isArray(first) ? first : ((first as { value?: unknown[]; records?: unknown[] } | null)?.value ?? (first as { records?: unknown[] } | null)?.records ?? []);
    if (!Array.isArray(rows) || rows.length === 0) return none;
  } catch (error) {
    if (isMissingTableError(error, SystemObjectName.SESSION)) return none;
    report(logger, { ended: 0, failed: 0, read: false });
    return { ended: 0, failed: 0, read: false };
  }
  const outcome = await endOpenedAsSessionsPastTheirLifetime(engine, { now: input.now });
  report(logger, outcome);
  return outcome;
}

function report(logger: OpenedAsUpgradeLogger | undefined, outcome: OpenedAsUpgradeOutcome): void {
  const meta = { object: SystemObjectName.SESSION, ...outcome };
  if (outcome.ended > 0) {
    logger?.info?.(
      `[AuthPlugin] ended ${outcome.ended} session(s) opened as another user that were past their `
        + `${IMPERSONATION_SESSION_SECONDS / 60}-minute lifetime (revoke_reason ${OPENED_AS_PAST_LIFETIME_REVOKE_REASON}).`,
      meta,
    );
  }
  if (outcome.read && outcome.failed === 0) return;
  const message =
    `[AuthPlugin] the sessions opened as another user that are past their lifetime were not all ended `
    + `(${outcome.ended} ended, ${outcome.failed} refused, read ${outcome.read ? 'finished' : 'did not finish'}). `
    + 'Each one left still ends at its stored expiry. Remedy: fix the database access, then restart the server, '
    + 'which runs this again.';
  if (typeof logger?.error === 'function') logger.error(message, undefined, meta);
  else if (logger) logger.warn(message, meta);
  else console.error(message, meta);
}
