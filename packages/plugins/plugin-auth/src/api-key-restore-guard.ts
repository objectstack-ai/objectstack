// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Who may restore an API key revoked with a `revoked_reason`, and the one place
 * `sys_api_key.revoked_reason` is kept in step with `revoked`.
 *
 * The column carries six reasons, and each decides a different restorer: a
 * key an administrator's forced password reset revoked (`admin_password_reset`),
 * a key the boot-time retirement of a development-seed credential revoked
 * (`dev_seed_retired`, `dev-seed-credential-retirement.ts`) and a key a
 * platform administrator revoked although it is not theirs
 * (`administrator_suspended`) are restored by a platform administrator only; a
 * key revoked because its owner's membership in the organization ended
 * (`organization_membership_ended`), and a key revoked because the
 * organization's directory deactivated or deleted its owner through SCIM
 * (`scim_deactivated`), are restored by no one from a user context; a key
 * suspended because the SSO provider its owner signed in through was deleted
 * and left the owner with no other sign-in method (`sso_provider_deleted`) is
 * restored by its owner, once signed in again, or by a platform administrator.
 *
 * ## Why the owner may not restore a key a forced reset revoked
 *
 * The forced reset (`POST /api/v1/auth/admin/set-user-password`) revokes every
 * key the user owns by default, because the act records no reason and may
 * answer a suspected compromise: a key that outlives that reset is the hole the
 * reset was meant to close (`forced-reset-revocation.ts`). The account in
 * question is the owner's, so the owner is not the one to reopen such a key. A
 * platform administrator restores it with the Restore API Key action; the
 * owner's road is a new key. A key the owner (or an administrator) revoked from
 * the API Keys list carries no reason, and its owner restores it as before.
 * A key the development-seed retirement revoked is held the same way: its
 * owner's account is still on a credential anyone can read from the seed, so
 * the owner is not the one to reopen it either.
 *
 * ## Why no one restores a key whose owner's membership ended
 *
 * The end of a membership revokes the departed member's keys of that
 * organization (`membership-ended-session.ts`), and so does a host that removes
 * someone itself (a control plane fanning the removal out to an environment).
 * Both stamp `organization_membership_ended`, the same word `sys_session.revoke_reason`
 * carries for the sessions that removal ends (`membership-ended-session.ts`).
 * Re-arming such a key hands a non-member's credential back its access, and that
 * is so whoever clicks Restore: the owner is no longer a member, and a platform
 * administrator restoring it reopens the very hole the revocation closed. The
 * per-request membership check refuses the key only while its owner is out, so
 * once they return the `revoked` flag is the only barrier left. The road back is
 * a new key, minted by a member. The reason is never stamped here: its writers
 * write it in the system context, beside `revoked: true`.
 *
 * ## Why no one restores a key the directory's deactivation revoked
 *
 * Deactivating or deleting a user through SCIM revokes that user's API keys,
 * and an administrator cannot restore them (the maintainer's ruling of record,
 * comment 6787890900 on #32004, item "Directory deactivation"). The
 * deactivation stamps `scim_deactivated` on every key the user owns
 * (`scim-deactivation-key-revocation.ts`). The directory decides whether the
 * person may come back, and a re-activation lifts the directory's ban; it
 * re-arms no key, and nor does a Restore click: the owner is the account the
 * directory stopped, and a platform administrator restoring such a key would
 * hand back a credential minted before the person was offboarded, without the
 * directory having decided it. The road back is a new key, minted by the
 * re-activated user. The reason is never stamped here: the deactivation writes
 * it in the system context, beside `revoked: true`.
 *
 * ## Why the owner restores a key a deleted SSO provider suspended
 *
 * Deleting an SSO provider suspends the keys of every user it leaves with no
 * other sign-in method, and ends every session of that user
 * (`sso-provider-lifecycle.ts`, `suspendStrandedUsers`): a key that outlives
 * the only way its owner signs in is access nobody can sign in to account
 * for. Nothing says the owner did anything wrong, so the stop is a
 * suspension, not a closure: the owner restores the key after signing in
 * again (a new provider, a password an administrator set), since a
 * user-context write is one only a signed-in owner makes, and a platform
 * administrator may restore it too. No one else may: a key that carries this
 * reason is restored by its owner or a platform administrator only.
 *
 * ## Why an administrator's revoke of someone else's key holds against its owner
 *
 * A revoke is reversible: the Restore API Key action clears `revoked` and the
 * key works again at once, with no re-issue. That is right for a key its owner
 * revoked, and wrong for one an administrator stopped (objectstack-ai/cloud#3820,
 * card 2: an administrator stops an AI's key at once, and can let it run again
 * later). With no reason on the row, the owner could restore the key the moment
 * the administrator revoked it, so the stop would not hold. So a platform
 * administrator's revoke of a key they do not own records
 * `administrator_suspended`, and only a platform administrator restores such a
 * key: the stop is reversible, by an administrator. A host that stops a key for
 * its own reasons (an administrator console acting in the system context)
 * writes the same value beside `revoked: true`.
 *
 * ⛔ This closes the owner's restore, not the owner's new key: a person who may
 * mint keys can still mint a fresh one, and that key acts as them. Stopping an
 * agent for good needs a credential its owner cannot re-issue, which is a
 * question of who owns the agent's identity, not of this column.
 *
 * ## Why this is a hook and not `sys_api_key` metadata
 *
 * The decision needs the CALLER and the row's PRE-IMAGE together. An object's
 * `validations` bind `record` and `previous` and no caller, so a rule naming
 * the caller cannot be evaluated and a caller-blind one refuses the
 * administrator too. A `beforeUpdate` hook has both (`ctx.session`,
 * `ctx.previous`), on the by-id path and per row on a multi-row update.
 *
 * ## The rules
 *
 *  1. A user-context un-revoke (any `revoked` value that is not true) of a row
 *     whose stored `revoked_reason` is `organization_membership_ended` or
 *     `scim_deactivated` is refused `403 PERMISSION_DENIED` whoever the caller
 *     is, a platform administrator included. The refusal names the reason and
 *     the new-key road. It is judged first: no standing lifts it.
 *  2. A user-context un-revoke of a row whose stored `revoked_reason` is
 *     `admin_password_reset`, `dev_seed_retired` or `administrator_suspended` is refused
 *     `403 PERMISSION_DENIED` unless the caller has platform-admin standing
 *     (`hasPlatformAdminStanding`, the ADR-0068 D2 rung; fail-closed). The
 *     refusal names the reason and both roads.
 *  2b. A user-context un-revoke of a row whose stored `revoked_reason` is
 *     `sso_provider_deleted` is refused `403 PERMISSION_DENIED` unless the
 *     caller is the row's `user_id` or has platform-admin standing.
 *  2c. An un-revoke of a row that is revoked, made for a request a session
 *     admitted, is asked once more, after the refusals above and once for the
 *     write, whether that session still holds in the store: a restored key works
 *     again after the request, as a new one does. `401` when the session has
 *     ended, `503` when it cannot be read, and the row stays as it was. The
 *     session is the one the context is marked with (`admitted-session.ts`,
 *     `@objectstack/core`), so the question follows the request into what it
 *     starts: an action body, a hook body, a flow run, elevated or not, and a
 *     paused run from the request that resumes it on. A context that
 *     carries a session's token and no mark lost it on the way, and is refused
 *     `503`. A write that no person's request is carrying out now, such as a
 *     run a timer resumes, is not asked. A host's own auth instance can keep
 *     its sessions outside `sys_session`: with no row there, that instance is
 *     asked ({@link sessionHeldByAuthInstance}).
 *  3. Every un-revoke this hook admits clears `revoked_reason`, the platform
 *     administrator's included, so a restored key carries no stale reason.
 *  4. A user-context revoke of a row that carries no reason, by a caller with
 *     platform-admin standing who is not the row's `user_id`, records
 *     `administrator_suspended`. Every other write that revokes, or leaves
 *     `revoked` alone, never touches the reason: the owner's own revoke
 *     records none, and revoking a key that already carries a reason keeps
 *     that reason, so the owner cannot launder it away with `{ revoked: true }`
 *     and then restore, and an administrator's revoke never overwrites
 *     `organization_membership_ended` or `scim_deactivated` with a reason they
 *     could lift.
 *  5. A system-context write is never stamped, and never refused by rules 1 to
 *     2b: the mint, the `last_used_at` stamp, the forced reset itself and a
 *     host's own revocation pass untouched, with the reason the host wrote.
 *
 * In this repository a reason is stamped in six places: the forced reset's
 * own write, the directory deactivation's (`scim_deactivated`), a deleted SSO
 * provider's suspension (`sso_provider_deleted`, through the forced reset's
 * revocation), the end of a membership and the retirement of an AI service
 * account (both `organization_membership_ended`), and rule 4 here. A host also
 * writes `organization_membership_ended` when it removes a member itself, and
 * `administrator_suspended` when it stops a key itself.
 *
 * ## Order and shape
 *
 * Registered at priority {@link API_KEY_RESTORE_GUARD_PRIORITY}, after the
 * ADR-0092 D2 identity write guard (10). D2 strips every non-whitelisted
 * column from a user-context write, and `revoked_reason` is deliberately not
 * whitelisted, so a clear written before D2 runs would be stripped. Written
 * after it, the clear is this hook's own write, which the engine keeps.
 *
 * On a multi-row update every matched row is judged by its own `previous`. The
 * payload is shared across those rows, so the clear is keyed on the payload
 * alone (an un-revoke), never on a row, and is written in place: every row
 * writes the same key. Rule 4's stamp is written in place too, so it lands on
 * every row the update matches. Over-stamping an administrator's own key is
 * harmless (the administrator can restore it), but over-stamping a row that
 * already carries a reason would replace it. So an administrator's multi-row
 * revoke that matches both a row rule 4 stamps and a row that carries a
 * reason is refused whole, `400 VALIDATION_ERROR`, before the driver writes
 * anything: revoke those keys separately.
 */

import { admittedSessionOf, assertAdmittedSessionHolds, AuthzStoreUnavailableError, hasPlatformAdminStanding } from '@objectstack/core';
import { SystemObjectName } from '@objectstack/spec/system';
import {
  DEV_SEED_RETIRED_REVOKE_REASON,
  FORCED_RESET_REVOKE_REASON,
  SSO_PROVIDER_DELETED_REVOKE_REASON,
} from './forced-reset-revocation.js';
import { MEMBERSHIP_ENDED_REVOKE_REASON } from './membership-ended-session.js';
import { SCIM_DEACTIVATION_REVOKE_REASON } from './scim-deactivation-key-revocation.js';

/** After the ADR-0092 D2 identity write guard (10), before default-priority hooks (100). */
export const API_KEY_RESTORE_GUARD_PRIORITY = 15;

/**
 * The `sys_api_key.revoked_reason` a platform administrator's revoke of a key
 * they do not own records (rule 4), and the value a host writes, in the system
 * context beside `revoked: true`, when it stops a key itself. Only a platform
 * administrator restores a key that carries it.
 */
export const ADMINISTRATOR_SUSPENDED_REVOKE_REASON = 'administrator_suspended';

export interface ApiKeyRestoreGuardOptions {
  packageId: string;
  logger?: { info(msg: string): void };
  /** better-auth's `$context` (`AuthManager.getAuthContext`), for a session with no `sys_session` row (rule 2c). */
  authContext?: () => Promise<unknown>;
}

/**
 * Rule 2c, for a session with no row in `sys_session`: does the auth instance
 * hold it, live and of that user, in the store it keeps its sessions in? Asked
 * by row id, because the mark carries no token. An instance that cannot list a
 * user's sessions throws: it gives no evidence either way.
 */
async function sessionHeldByAuthInstance(authContext: unknown, session: { sessionId: string; userId: string }): Promise<boolean> {
  const internal = (authContext as { internalAdapter?: { listSessions?(userId: string): Promise<unknown> } } | null | undefined)?.internalAdapter;
  if (typeof internal?.listSessions !== 'function') throw new TypeError('the auth instance offers no way to list a user\'s sessions');
  const held = await internal.listSessions(session.userId);
  if (!Array.isArray(held)) throw new TypeError('the auth instance answered no list of sessions');
  return held.some((one) =>
    one?.id === session.sessionId && one.userId === session.userId && new Date(one.expiresAt).getTime() > Date.now());
}

/**
 * A write is user-context when it carries a real user and is not
 * system-elevated: the same test the ADR-0092 D2 guard applies
 * (`identity-write-guard.ts`), so the two judge the same writes.
 */
function isUserContextWrite(session: unknown): boolean {
  const s = session as { userId?: unknown; isSystem?: unknown } | null | undefined;
  return Boolean(s?.userId) && s?.isSystem !== true;
}

/** True when the payload carries `revoked` at all. */
function writesRevoked(data: Record<string, unknown>): boolean {
  return Object.prototype.hasOwnProperty.call(data, 'revoked');
}

/** True when the value revokes the key, in any spelling a driver or a caller writes. */
function isRevokedValue(value: unknown): boolean {
  return value === true || value === 1 || value === 'true' || value === '1';
}

/** True when the payload sets `revoked` to anything that leaves the key usable. */
function isUnrevoke(data: Record<string, unknown>): boolean {
  return writesRevoked(data) && !isRevokedValue(data.revoked);
}

/** True when the payload revokes the key. */
function isRevoke(data: Record<string, unknown>): boolean {
  return writesRevoked(data) && isRevokedValue(data.revoked);
}

/** True when a stored row carries a reason: anything but a missing, null or empty value. */
function carriesReason(previous: Record<string, unknown>): boolean {
  const reason = previous.revoked_reason;
  return reason !== undefined && reason !== null && reason !== '';
}

/** Rule 2's refusal, on the envelope the REST layer already maps (`mapDataError`). */
function restoreRefused(reason: unknown): Error {
  const why = reason === ADMINISTRATOR_SUSPENDED_REVOKE_REASON
    ? 'was suspended by a platform administrator'
    : reason === DEV_SEED_RETIRED_REVOKE_REASON
      ? 'was retired when the server started outside development mode, because the account it belongs to '
        + 'still had its development seed password'
      : 'was revoked by an administrator\'s forced password reset';
  const err = new Error(
    `PERMISSION_DENIED: This API key ${why}, so only a platform administrator can restore it. Ask a `
      + 'platform administrator to restore it (the Restore API Key action on the API Keys list), or create a '
      + 'new key (POST /api/v1/keys, or the API Keys page) and replace this one wherever it is configured.',
  ) as Error & { code?: string; status?: number; object?: string };
  err.code = 'PERMISSION_DENIED';
  err.status = 403;
  err.object = SystemObjectName.API_KEY;
  return err;
}

/** Rule 2b's refusal: a key a deleted SSO provider suspended is restored by its owner or a platform administrator. */
function ownerOrAdministratorRefused(): Error {
  const err = new Error(
    'PERMISSION_DENIED: This API key was suspended because the SSO provider its owner signed in through was deleted, '
      + 'so only its owner, once signed in again, or a platform administrator can restore it. Ask the owner to sign in '
      + 'and restore it (the Restore API Key action on the API Keys list), or ask a platform administrator.',
  ) as Error & { code?: string; status?: number; object?: string };
  err.code = 'PERMISSION_DENIED';
  err.status = 403;
  err.object = SystemObjectName.API_KEY;
  return err;
}

/** The multi-row refusal of rule 4: one payload cannot record a reason on some rows and keep another on others. */
function mixedSuspensionRefused(): Error {
  const err = new Error(
    'VALIDATION_ERROR: This revoke matches API keys of other users that carry no revoke reason and keys that '
      + 'already carry one. An administrator\'s revoke records that it was suspended by an administrator, and one '
      + 'write cannot record that on some keys while keeping the reason the others carry. Revoke those keys '
      + 'separately.',
  ) as Error & { code?: string; status?: number; object?: string };
  err.code = 'VALIDATION_ERROR';
  err.status = 400;
  err.object = SystemObjectName.API_KEY;
  return err;
}

/** Rule 1's refusal, on the same envelope: no user-context caller lifts it. */
function noRestorerRefused(reason: unknown): Error {
  const message = reason === SCIM_DEACTIVATION_REVOKE_REASON
    ? 'PERMISSION_DENIED: This API key was revoked because the organization\'s directory deactivated its owner, '
      + 'so it cannot be restored, not by its owner and not by an administrator: a re-activation does not bring '
      + 'back a key minted before the deactivation. Its owner creates a new key instead (POST /api/v1/keys, or the '
      + 'API Keys page) and replaces this one wherever it is configured.'
    : 'PERMISSION_DENIED: This API key was revoked because its owner\'s membership in the organization ended, '
      + 'so it cannot be restored, not by its owner and not by an administrator: restoring it would give a '
      + 'non-member\'s key its access back. A member of the organization creates a new key instead '
      + '(POST /api/v1/keys, or the API Keys page) and replaces this one wherever it is configured.';
  const err = new Error(message) as Error & { code?: string; status?: number; object?: string };
  err.code = 'PERMISSION_DENIED';
  err.status = 403;
  err.object = SystemObjectName.API_KEY;
  return err;
}

/**
 * Register the restore guard on an ObjectQL engine. Re-binding after hot reload
 * follows the engine's standard contract: `engine.unregisterHooksByPackage(packageId)` first.
 */
export function registerApiKeyRestoreGuard(engine: any, opts: ApiKeyRestoreGuardOptions): void {
  /**
   * What rule 4 has seen of one payload so far, across the rows a multi-row
   * update dispatches it for: whether it stamped the payload, and whether a
   * matched row carries a reason the stamp would replace. Keyed by the payload
   * object the engine hands every row, so a single-row write starts empty.
   */
  const suspensionsByPayload = new WeakMap<object, { stamped: boolean; reasonKept: boolean }>();

  /** Rule 2c: the payloads the question was asked for, so a multi-row update asks it once. */
  const askedPayloads = new WeakSet<object>();

  /** Rule 4, for one row of a user-context revoke. */
  const stampSuspension = async (ctx: any, data: Record<string, unknown>): Promise<void> => {
    const previous = ctx.previous as Record<string, unknown> | null | undefined;
    // The engine binds the pre-image whenever the row exists, so no pre-image
    // means no row for this write to land on: nothing to record.
    if (!previous) return;
    const seen = suspensionsByPayload.get(data) ?? { stamped: false, reasonKept: false };
    suspensionsByPayload.set(data, seen);
    if (carriesReason(previous)) {
      // The stamp would write the very reason this row carries: nothing to lose.
      if (previous.revoked_reason === ADMINISTRATOR_SUSPENDED_REVOKE_REASON) return;
      if (seen.stamped) throw mixedSuspensionRefused();
      seen.reasonKept = true;
      return;
    }
    const caller = String(ctx.session.userId);
    if (previous.user_id === caller) return; // the owner's own revoke records no reason
    if (!(await hasPlatformAdminStanding(engine, caller))) return;
    if (seen.reasonKept) throw mixedSuspensionRefused();
    data.revoked_reason = ADMINISTRATOR_SUSPENDED_REVOKE_REASON;
    seen.stamped = true;
  };

  const guard = async (ctx: any): Promise<void> => {
    if (ctx?.object !== SystemObjectName.API_KEY) return;
    const data = ctx.input?.data as Record<string, unknown> | null | undefined;
    if (!data || typeof data !== 'object') return;

    if (isRevoke(data)) {
      if (isUserContextWrite(ctx.session)) await stampSuspension(ctx, data);
      return;
    }
    if (!isUnrevoke(data)) return;

    if (isUserContextWrite(ctx.session)) {
      const previous = ctx.previous as Record<string, unknown> | null | undefined;
      // Rule 1, judged before any standing is read: no user-context caller
      // restores a key whose owner's membership ended, or whose owner the
      // directory deactivated.
      if (
        previous?.revoked_reason === MEMBERSHIP_ENDED_REVOKE_REASON
        || previous?.revoked_reason === SCIM_DEACTIVATION_REVOKE_REASON
      ) {
        throw noRestorerRefused(previous.revoked_reason);
      }
      // No pre-image in hand means the reason cannot be read, and an unread
      // reason is treated as the one that needs an administrator: never a
      // fabricated "no reason".
      const adminOnly = !previous
        || previous.revoked_reason === FORCED_RESET_REVOKE_REASON
        || previous.revoked_reason === DEV_SEED_RETIRED_REVOKE_REASON
        || previous.revoked_reason === ADMINISTRATOR_SUSPENDED_REVOKE_REASON;
      if (adminOnly && !(await hasPlatformAdminStanding(engine, String(ctx.session.userId)))) {
        throw restoreRefused(previous?.revoked_reason);
      }
      // Rule 2b: the owner, signed in again, or a platform administrator.
      if (
        previous?.revoked_reason === SSO_PROVIDER_DELETED_REVOKE_REASON
        && previous.user_id !== String(ctx.session.userId)
        && !(await hasPlatformAdminStanding(engine, String(ctx.session.userId)))
      ) {
        throw ownerOrAdministratorRefused();
      }
    }

    // Rule 2c: a revoked key works again only while the session that admitted the
    // caller holds in the store.
    const previous = ctx.previous as Record<string, unknown> | null | undefined;
    if ((!previous || isRevokedValue(previous.revoked)) && !askedPayloads.has(data)) {
      const admitted = admittedSessionOf(ctx.session);
      const { authContext } = opts;
      if (admitted) {
        await assertAdmittedSessionHolds(engine, admitted, authContext && (async (session) => sessionHeldByAuthInstance(await authContext(), session)));
      } else if (ctx.session?.accessToken) throw new AuthzStoreUnavailableError('sys_session');
      askedPayloads.add(data);
    }

    data.revoked_reason = null;
  };

  engine.registerHook('beforeUpdate', guard, {
    object: SystemObjectName.API_KEY,
    priority: API_KEY_RESTORE_GUARD_PRIORITY,
    packageId: opts.packageId,
  });
  opts.logger?.info(
    '[ApiKeyRestoreGuard] sys_api_key restore guard registered: a key a forced password reset or the '
      + 'development-seed retirement revoked, or a platform administrator suspended, is restored by a platform administrator only, and a key revoked '
      + 'because its owner\'s membership ended, or because the directory deactivated its owner, by no one, and a key '
      + 'a deleted SSO provider suspended by its owner or a platform administrator',
  );
}
