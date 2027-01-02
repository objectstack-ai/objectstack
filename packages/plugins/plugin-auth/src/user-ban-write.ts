// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#14360] The `sys_user` ban write, as ONE callable both ban paths share —
 * PACKAGE-INTERNAL by design. This module is deliberately NOT re-exported from
 * `index.ts` (the same posture as `scim-connection-service.ts` and the other
 * off-barrel plugin-auth modules): nothing here is a published symbol, so the
 * two callers can share the write without the package growing a public API it
 * would then owe forever.
 *
 * Two callers land a disable on this platform: the `/admin/ban-user` mount in
 * `admin-ban-endpoints.ts`, and — since `@better-auth/scim` 1.7.0 stopped
 * writing `banned` itself and handed the host an `identity.reconcileUser`
 * callback instead — the SCIM `active: false` deprovisioning hook in
 * `auth-manager.ts` (`reconcileScimUserLifecycle`). Field for field this is the
 * write better-auth's own `banUser` handler makes (`banned` / `banReason` /
 * `banExpires` / `updatedAt`), so the vendor's `session.create` hook
 * (`BANNED_USER`) enforces both halves identically. The break-glass
 * last-administrator guard (ADR-0135 D5.2, `last-admin-guard.ts`) judges the
 * write at the ENGINE, so it holds on both callers by construction — neither
 * can reach the column without passing it.
 *
 * `UserBanWriter` is the narrowest surface the write needs, and both callers
 * already hold one: better-auth's `internalAdapter` satisfies it directly; the
 * SCIM hook adapts the `DBTransactionAdapter` the vendor bound to its
 * transaction, so the write commits — or rolls back — with the SCIM mutation
 * it belongs to (a real engine transaction on this adapter: the SCIM request
 * scope is opened at `AuthManager.handleRequest`, pinned by
 * `scim-transaction-scope.test.ts`).
 *
 * Session revocation is deliberately NOT part of the write: the admin mount
 * revokes explicitly, and the SCIM vendor revokes after its callback returns
 * (`deleteUserSessions` on `active: false`, measured on 1.7.2).
 *
 * ## The ban cause (#42235)
 *
 * Why a ban was placed, when the platform placed it, is a closed code in
 * `sys_user.ban_cause` ({@link USER_BAN_CAUSES}), labelled in every locale on
 * the object; `ban_reason` holds only the words a person typed (an
 * administrator's reason, or the words a suspension was given), and is empty
 * when there are none. It follows the `sys_api_key.revoked_reason` precedent
 * (ADR-0090: a closed code with locale labels), by the maintainer's ruling
 * on #42235. An administrator's ban carries no cause, and every ban write here
 * writes the cause it names, `null` included, so a cause never outlives the
 * ban it was written with.
 *
 * `ban_cause` is an ObjectStack extension field (`managed-extension-fields.ts`):
 * better-auth's model does not declare it, so the vendor's writes never name
 * it. The rule holds on every writer of the ban state all the same: a
 * `sys_user` write that names the ban state (`banned` or `ban_reason`) and
 * not the cause clears the cause in that same write
 * ({@link withBanCauseCleared}, applied by this package's ObjectQL
 * adapter, the path every vendor write takes, and named outright by the
 * engine writers here). So a vendor ban or unban that names no cause is one
 * write: the platform administrator's takeover of an AI service account's
 * stop lands its reason and the cleared cause together. A ban that names a
 * cause lands the vendor's columns first and the cause after them, through
 * the engine, in the same request; inside the SCIM transaction both commit
 * or roll back together.
 *
 * Rows written before the code existed carry the English reason the writer
 * stored then and no cause; each reader keeps reading that English, so no
 * migration is owed.
 */

import { authSystemWriteContext } from './auth-actor-attribution.js';

export interface UserBanWriter {
  updateUser(id: string, data: Record<string, unknown>): Promise<unknown>;
  /**
   * `true` when this writer lands `banCause` in the same write (the data
   * engine's writer). Absent: the vendor's adapter, which drops a field its
   * model does not declare. Its write of the ban state clears the cause
   * ({@link withBanCauseCleared}); a cause to record is written through
   * the engine after.
   */
  readonly landsBanCause?: boolean;
}

/**
 * The closed codes of `sys_user.ban_cause`: why the platform placed a ban.
 * An administrator's ban carries none.
 *
 *  - `service_account_suspended`: an AI service account suspended through its
 *    suspend door (`service-account-lifecycle.ts`);
 *  - `owner_left`, `owner_deactivated`, `owner_banned`: an AI service account
 *    suspended because its accountable owner left its organization, was
 *    deactivated by the directory, or was banned by an administrator
 *    (`service-account-owner-leaves.ts`);
 *  - `scim_deactivated`: a person the organization's directory (SCIM)
 *    deactivated or deleted (`reconcileScimUserLifecycle`, `auth-manager.ts`);
 *  - `directory_sync_disabled`: a person a directory sync disabled through the
 *    directory door, because its vendor answered that they have left (ADR-0166
 *    D8 rule 10, `directory-door.ts`).
 */
export const USER_BAN_CAUSES = [
  'service_account_suspended',
  'owner_left',
  'owner_deactivated',
  'owner_banned',
  'scim_deactivated',
  'directory_sync_disabled',
] as const;

export type UserBanCause = (typeof USER_BAN_CAUSES)[number];

/** The cause the directory's (SCIM) deactivation records. */
export const SCIM_DEACTIVATED_BAN_CAUSE = 'scim_deactivated' satisfies UserBanCause;

const isEmptyValue = (v: unknown): boolean => v === undefined || v === null || v === '';

/** The stored cause of a `sys_user` row, in either spelling; `undefined` when it carries none we know. */
export function storedBanCause(row: unknown): UserBanCause | undefined {
  if (!row || typeof row !== 'object') return undefined;
  const r = row as Record<string, unknown>;
  const cause = r.ban_cause ?? r.banCause;
  return (USER_BAN_CAUSES as readonly unknown[]).includes(cause) ? (cause as UserBanCause) : undefined;
}

/**
 * Is this row's ban the directory's (SCIM) deactivation — the ban an
 * `active: true` from the directory lifts? Judged on the stored cause, written
 * with no reason beside it; a reason beside it is not the directory's, so the
 * ban is read as someone else's. A row written before the cause existed is
 * read by its English reason, {@link SCIM_DEACTIVATION_BAN_REASON}.
 */
export function isDirectoryDeactivationBan(row: unknown): boolean {
  if (!row || typeof row !== 'object') return false;
  const r = row as Record<string, unknown>;
  const reason = r.ban_reason ?? r.banReason;
  if (reason === SCIM_DEACTIVATION_BAN_REASON) return true;
  return storedBanCause(row) === SCIM_DEACTIVATED_BAN_CAUSE && isEmptyValue(reason);
}

/** The cause a directory sync's disable records (ADR-0166 D8 rule 10). */
export const DIRECTORY_SYNC_BAN_CAUSE = 'directory_sync_disabled' satisfies UserBanCause;

/**
 * Is this row's ban the directory sync's own, the only ban that sync lifts?
 * The cause alone, with no reason beside it: a reason makes it someone else's.
 */
export function isDirectorySyncBan(row: unknown): boolean {
  if (!row || typeof row !== 'object') return false;
  const r = row as Record<string, unknown>;
  return storedBanCause(row) === DIRECTORY_SYNC_BAN_CAUSE && isEmptyValue(r.ban_reason ?? r.banReason);
}

/**
 * The reason the SCIM deactivation path stamped on the row before the cause
 * existed — the exact string `@better-auth/scim` wrote itself through 1.6.x
 * (`resolveSCIMActiveDeactivation`, `dist/index.mjs` at 1.6.30). The path now
 * writes {@link SCIM_DEACTIVATED_BAN_CAUSE} and no reason; a row stamped with
 * this English is still read as the directory's ban
 * ({@link isDirectoryDeactivationBan}), so an `active: true` from the IdP
 * lifts it and leaves an administrator's ban (any other reason) in place.
 */
export const SCIM_DEACTIVATION_BAN_REASON = 'Deactivated via SCIM';

export interface UserBanFields {
  /** The words a person gave for the ban; `null` when none were given. */
  banReason: string | null;
  /** When the ban lifts; `null` is a ban in force until it is lifted. Required, and always written. */
  banExpires: Date | null;
  /** Why the platform placed it; `null` for an administrator's ban. Required, and always written. */
  banCause: UserBanCause | null;
}

/** Every spelling of the ban-state columns whose write ends the cause written with them. */
const BAN_STATE_KEYS = ['banned', 'ban_reason', 'banReason'] as const;
/** Every spelling of `sys_user.ban_cause`. */
const BAN_CAUSE_KEYS = ['ban_cause', 'banCause'] as const;

/**
 * A cause never outlives the ban it was written with, on every writer of the
 * ban state: when `patch`, a write of the `objectName` row `stored`, names the
 * ban state (`banned` or `ban_reason`, in either spelling) and names no cause,
 * while the stored row carries one, the answer is `patch` with the cause
 * cleared (`ban_cause: null`) in that same write. A write that names the cause
 * keeps the cause it names; a write of no ban-state column (an expiry alone, a
 * name) leaves the stored cause as it is; a row that carries no cause is
 * written as it came. Only `sys_user` carries the cause. `patch` itself is
 * never changed.
 */
export function withBanCauseCleared<T extends Record<string, unknown>>(
  objectName: string,
  patch: T,
  stored: unknown,
): T {
  if (objectName !== 'sys_user' || !patch || typeof patch !== 'object') return patch;
  const own = (key: string) => Object.prototype.hasOwnProperty.call(patch, key);
  if (!BAN_STATE_KEYS.some(own) || BAN_CAUSE_KEYS.some(own)) return patch;
  const r = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>;
  if (isEmptyValue(r.ban_cause ?? r.banCause)) return patch;
  return { ...patch, ban_cause: null };
}

/** The engine surface the ban write lands `ban_cause` (and, for `engineUserBanWriter`, every column) through. */
export interface UserBanEngine {
  update(object: string, data: Record<string, unknown>, options?: unknown): Promise<unknown>;
}

/**
 * Write `cause` on `userId`'s row through the engine, as the system
 * attributed to the actor in scope. With no engine that can write it throws,
 * after the vendor's columns landed (which cleared any earlier cause).
 */
async function writeBanCause(engine: UserBanEngine | undefined, userId: string, cause: UserBanCause): Promise<void> {
  if (!engine || typeof engine.update !== 'function') {
    throw new Error(
      `[auth] the ban cause of user '${userId}' was not written: no data engine is composed to write sys_user.ban_cause. `
        + 'The ban columns landed; ban the user again once the data engine is composed.',
    );
  }
  // The engine writer's own write, so the cause lands as its columns do.
  await engineUserBanWriter(engine).updateUser(userId, { banCause: cause });
}

/**
 * Disable `userId` — the vendor-shaped ban write, on whichever writer the
 * caller is inside, and its cause. On a writer that does not land the cause
 * itself, the write of the vendor's columns clears it
 * ({@link withBanCauseCleared}), so a ban with no cause is one write; a
 * cause to record is written through `engine` after the vendor's columns.
 */
export async function applyUserBan(
  writer: UserBanWriter,
  userId: string,
  ban: UserBanFields,
  engine?: UserBanEngine,
): Promise<void> {
  const columns: Record<string, unknown> = {
    banned: true,
    banReason: ban.banReason,
    banExpires: ban.banExpires,
    updatedAt: new Date(),
  };
  if (writer.landsBanCause) {
    await writer.updateUser(userId, { ...columns, banCause: ban.banCause });
    return;
  }
  await writer.updateUser(userId, columns);
  if (ban.banCause !== null) await writeBanCause(engine, userId, ban.banCause);
}

/**
 * Re-enable `userId` — clears the three ban columns, exactly as the vendor's
 * `unbanUser` does, and the cause: in the same write on either writer (on the
 * vendor's, {@link withBanCauseCleared} adds it).
 */
export async function applyUserUnban(writer: UserBanWriter, userId: string): Promise<void> {
  const columns: Record<string, unknown> = {
    banned: false,
    banReason: null,
    banExpires: null,
    updatedAt: new Date(),
  };
  if (writer.landsBanCause) {
    await writer.updateUser(userId, { ...columns, banCause: null });
    return;
  }
  await writer.updateUser(userId, columns);
}

/**
 * The stored `ban_cause` of `userId`, read through the engine as the system
 * (the vendor's adapter does not read it); `undefined` when the row carries
 * none, or there is no row.
 */
export async function readStoredBanCause(
  engine: { find(object: string, query: unknown, options?: unknown): Promise<unknown> },
  userId: string,
): Promise<UserBanCause | undefined> {
  let found: any = await engine.find('sys_user', {
    where: { id: userId },
    fields: ['id', 'ban_cause'],
    limit: 1,
    context: { isSystem: true, positions: [], permissions: [] },
  });
  if (found && !Array.isArray(found) && Array.isArray(found.value)) found = found.value;
  return Array.isArray(found) ? storedBanCause(found[0]) : undefined;
}

/** The better-auth field names of the ban write, as `sys_user` columns. */
const BAN_COLUMN: Record<string, string> = {
  banned: 'banned',
  banReason: 'ban_reason',
  banExpires: 'ban_expires',
  banCause: 'ban_cause',
  updatedAt: 'updated_at',
};

/**
 * [#33181] The ban write on a kernel WITHOUT the vendor admin plugin. There
 * `banReason` / `banExpires` are not fields of better-auth's user model, so
 * `internalAdapter.updateUser` would not land them; this writer lands the
 * same columns through the data engine, as the system, attributed to the
 * administrator in scope (`authSystemWriteContext`). The break-glass
 * last-administrator guard judges engine writes in every context, `isSystem`
 * included, so it holds here too. A field the ban write does not know is
 * refused rather than written under a guessed column.
 */
export function engineUserBanWriter(engine: UserBanEngine): UserBanWriter {
  return {
    // One write lands every ban column, the cause included.
    landsBanCause: true,
    async updateUser(id, data) {
      const patch: Record<string, unknown> = { id };
      for (const [field, value] of Object.entries(data)) {
        const column = BAN_COLUMN[field];
        if (!column) throw new Error(`engineUserBanWriter: "${field}" is not a ban field`);
        patch[column] = value;
      }
      // Authorized as the system, as before; the attribution seam adds only the
      // administrator the request scope names, so plugin-audit's mirror row
      // names them as it does on the admin plugin's `internalAdapter` path.
      const context = { positions: [], permissions: [], ...(await authSystemWriteContext()) };
      return engine.update('sys_user', patch, { context });
    },
  };
}
