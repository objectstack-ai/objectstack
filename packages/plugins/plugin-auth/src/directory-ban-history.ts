// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a ban, and the end of one, leave behind for the directory sync
 * (ADR-0166 D8 rule 10).
 *
 * The directory door has to tell three ends of a ban apart: an administrator
 * lifted it by hand, it ran out, or an administrator lifted the sync's own
 * disable. The ban columns cannot answer: the person's next sign-in clears a
 * ban that ran out and leaves the row exactly as an unban does. So each write
 * of the ban state also writes, in that same write:
 *
 *  - `ban_ended_at`: when the last ban that is not the sync's ended, or when
 *    the one in force runs out. `null` while a ban with no expiry is in force;
 *  - `ban_lifted_at`: when that ban was lifted by hand. `null` when it ran out,
 *    and from the next ban on;
 *  - `directory_disable_lifted_at`: when the sync's own disable was lifted by
 *    hand. `null` from the next ban that is not the sync's.
 *
 * One write, so the ban and its record land together or not at all, at every
 * door that writes the ban state and on every store, one without transactions
 * included: this is a `beforeUpdate` hook on `sys_user`, and every writer
 * reaches the engine (the administrator's doors, the vendor's
 * `/admin/update-user`, SCIM, the sign-in that clears a ban that ran out).
 *
 * The columns say nothing of a hold. The door reads them against the hold's own
 * start (`directory-hold.ts`): only what happened since the hold counts.
 *
 * ## Who lifted it
 *
 * Ending a ban that is in force is an act of someone's, so it is by hand, with
 * two exceptions: the directory door's own restore, which ends the absence and
 * leaves no mark, and the identity provider's (SCIM) reactivation, which is no
 * administrator's answer. Clearing a ban whose time has passed is what a
 * sign-in does, so it is by hand only when an administrator's door did it
 * (`/admin/*`).
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { isUserBanInForce } from '@objectstack/core';
import { SystemObjectName } from '@objectstack/spec/system';
import { inScimRequestScope } from './scim-connection-service.js';
import { isDirectorySyncBan } from './user-ban-write.js';

/** Who is ending a ban, where the write itself cannot tell. */
export type BanLiftHand = 'administrator' | 'directory-restore' | 'identity-provider';

const liftHand = new AsyncLocalStorage<BanLiftHand>();

/** Run `fn`, whose ban writes are `hand`'s. */
export function runAsBanLiftHand<T>(hand: BanLiftHand, fn: () => Promise<T>): Promise<T> {
  return liftHand.run(hand, fn);
}

/** The `sys_user` columns this module writes. */
export const BAN_HISTORY_FIELDS = ['ban_ended_at', 'ban_lifted_at', 'directory_disable_lifted_at'] as const;

export type BanHistoryPatch = Partial<Record<(typeof BAN_HISTORY_FIELDS)[number], Date | null>>;

const BAN_COLUMNS = ['banned', 'ban_reason', 'ban_expires', 'ban_cause'] as const;

const flagSet = (v: unknown): boolean => v === true || v === 1 || v === '1' || v === 'true';

/** A stored or written instant as a `Date`; `null` for none, and for one that cannot be read. */
export function instantOf(value: unknown): Date | null {
  if (value === undefined || value === null || value === '') return null;
  const at = value instanceof Date ? value : new Date(value as string | number);
  return Number.isNaN(at.getTime()) ? null : at;
}

/**
 * The history columns a write of `patch` over `stored` carries, or `undefined`
 * when it changes no ban. `hand` is who ends the ban, where that is known.
 */
export function banHistoryPatch(
  stored: Record<string, unknown>,
  patch: Record<string, unknown>,
  hand: BanLiftHand | undefined,
  now: Date,
): BanHistoryPatch | undefined {
  if (!BAN_COLUMNS.some((c) => Object.prototype.hasOwnProperty.call(patch, c))) return undefined;
  const next = { ...stored, ...patch };
  const wasBanned = flagSet(stored.banned);
  const wasSyncs = wasBanned && isDirectorySyncBan(stored);

  if (flagSet(next.banned)) {
    if (!isDirectorySyncBan(next)) {
      // A ban that is not the sync's, new or rewritten, clears every earlier mark.
      return { ban_ended_at: instantOf(next.ban_expires), ban_lifted_at: null, directory_disable_lifted_at: null };
    }
    // The sync's own, over a ban that ran out and nobody cleared: that one's end is kept.
    return wasBanned && !wasSyncs ? { ban_ended_at: instantOf(stored.ban_expires) ?? now } : undefined;
  }

  if (!wasBanned) return undefined;
  if (wasSyncs) return hand === 'directory-restore' ? undefined : { directory_disable_lifted_at: now };
  if (isUserBanInForce(stored, now.getTime())) {
    const byHand = hand === undefined || hand === 'administrator';
    return { ban_ended_at: now, ...(byHand ? { ban_lifted_at: now } : {}) };
  }
  return {
    ban_ended_at: instantOf(stored.ban_expires) ?? now,
    ...(hand === 'administrator' ? { ban_lifted_at: now } : {}),
  };
}

/** Who ends the ban in the current call: the scope a door opened, SCIM's request, or the vendor's `/admin/*` route. */
async function currentHand(): Promise<BanLiftHand | undefined> {
  const named = liftHand.getStore();
  if (named) return named;
  if (inScimRequestScope()) return 'identity-provider';
  const { tryGetCurrentAuthEndpointContext } = await import('@better-auth/core/context');
  const path = (tryGetCurrentAuthEndpointContext() as { path?: unknown } | undefined)?.path;
  return typeof path === 'string' && path.startsWith('/admin/') ? 'administrator' : undefined;
}

interface HookContext {
  object?: string;
  input?: { data?: unknown; options?: { multi?: unknown } };
  previous?: unknown;
}

/**
 * Priority 30: after the identity write guard (10) and the last-administrator
 * guard (20), so a write either refuses costs nothing here.
 */
const PRIORITY = 30;

/** Register the record on an ObjectQL engine, for every writer of the ban state. */
export function registerDirectoryBanHistory(
  engine: {
    registerHook(event: string, handler: (ctx: unknown) => Promise<void>, options?: { object?: string; priority?: number; packageId?: string }): void;
  },
  opts: { packageId: string },
): void {
  engine.registerHook(
    'beforeUpdate',
    async (raw) => {
      const ctx = raw as HookContext;
      const data = ctx.input?.data;
      if (ctx.object !== SystemObjectName.USER || !data || typeof data !== 'object') return;
      const patch = data as Record<string, unknown>;
      if (!BAN_COLUMNS.some((c) => Object.prototype.hasOwnProperty.call(patch, c))) return;
      if (!ctx.previous || typeof ctx.previous !== 'object') return;
      const history = banHistoryPatch(ctx.previous as Record<string, unknown>, patch, await currentHand(), new Date());
      if (history) Object.assign(patch, history);
    },
    { object: SystemObjectName.USER, priority: PRIORITY, packageId: opts.packageId },
  );
}
