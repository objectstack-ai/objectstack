// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `POST /api/v1/auth/admin/unlink-account` — a platform administrator removes
 * one of another person's linked sign-in methods (ADR-0166 D5, its
 * 〈Implementation split〉 row O5).
 *
 * The vendor's `/unlink-account` removes only the CALLER's own bindings (it
 * reads the session's user), so a wrong binding stayed until its owner
 * removed it. This is ObjectStack's own route, mounted beside the admin ban
 * doors (`admin-ban-endpoints.ts`) behind the same ADR-0068 D4 platform-admin
 * gate (`gateAdmin` in `auth-plugin.ts`, run before the body is read), with
 * the ADR-0112 `{ success, error: { code } }` envelope. `server-only`: no SDK
 * method builds its URL; its first caller is the hosted Setup admin page.
 *
 * ## Request and answer
 *
 * Body `{ userId, accountId }`: the person, and the `sys_account` row id of
 * the binding (the id `/list-accounts` and the vendor's own unlink use, never
 * the provider's account id). Other keys are not read. A success answers
 * `200 { userId, accountId, providerId, notified }`.
 *
 * ## Refusals — standard codes only, nothing written by any but the last two
 *
 * | refusal                                                     | status | code                  | details.reason        |
 * |-------------------------------------------------------------|--------|-----------------------|-----------------------|
 * | body unreadable, `userId` or `accountId` missing            | 400    | `INVALID_REQUEST`     | —                     |
 * | the administrator names themselves                          | 400    | `INVALID_REQUEST`     | `self`                |
 * | no such person                                              | 404    | `RESOURCE_NOT_FOUND`  | —                     |
 * | no such binding, or a binding of another person (one answer) | 404    | `RESOURCE_NOT_FOUND`  | —                     |
 * | the password row (`credential`)                             | 409    | `RESOURCE_CONFLICT`   | `password`            |
 * | the platform identity row (`objectstack-cloud`)             | 409    | `RESOURCE_CONFLICT`   | `platform_identity`   |
 * | the person's last sign-in way                               | 409    | `RESOURCE_CONFLICT`   | `last_sign_in_method` |
 * | the unlink record cannot be written                         | 503    | `SERVICE_UNAVAILABLE` | —                     |
 * | the record of the removal cannot be written                 | 503    | `SERVICE_UNAVAILABLE` | —                     |
 * | a host `account.delete.before` hook kept the row            | 409    | `RESOURCE_CONFLICT`   | `kept_by_host`        |
 *
 * `kept_by_host` is read back after the delete, so the unlink record written
 * before it is already there and stays: the binding still signs the person
 * in, and the provider does not link them again on its own once it goes.
 * No audit row and no notice are written for it. The same record stays where
 * the record a directory sync reads (`directory-remembered-ids.ts`) is refused.
 *
 * - **Self.** An administrator's own binding is removed through their own
 *   Linked accounts page (the vendor route), whose fresh-session rule this
 *   route would otherwise skip.
 * - **The password row** is not a binding: it is the local password, which
 *   the password doors set and reset. Removing it here would also skip the
 *   break-glass last-local-credential guard (`last-local-credential.ts`).
 * - **The platform identity** (`objectstack-cloud`, cloud-as-IdP) is the
 *   hosted control plane's own binding of the person, written by the control
 *   plane; removing it from the environment would cut the control plane's
 *   sign-in into the environment while the control plane still lists the
 *   person, so it is refused (the seat's reading of the Fable evaluation's
 *   recommendation on #41398, recorded on the PR).
 * - **The last sign-in way** is counted as the vendor counts it for a
 *   person's own unlink: every `sys_account` row of the person, the password
 *   row and every linked provider alike. A person with one row would be left
 *   with no way to sign in, so the vendor's `FAILED_TO_UNLINK_LAST_ACCOUNT`
 *   rule applies here too (plugin-auth never sets `allowUnlinkingAll`).
 *
 * ## What a success does, in order
 *
 * 1. **The unlink record first, fail closed.** The same `sys_verification`
 *    record a person's own unlink writes (`implicit-account-linking.ts`,
 *    {@link writeUnlinkTombstone}), so the provider cannot re-link the person
 *    implicitly on their next sign-in. It is written BEFORE the delete; a
 *    record that cannot be written refuses the unlink (503) and the binding
 *    stays. A record written for a delete that then does not happen is
 *    harmless: it is read only while no binding of the provider exists.
 * 2. **The row is deleted** through the vendor's `internalAdapter.deleteAccount`,
 *    so the `sys_account` database hooks run. Outside a vendor endpoint they
 *    see no request path, so the hook's own record and its `identity_unlinked`
 *    row (both keyed on `/unlink-account`) stay silent: this route writes
 *    each once, itself. The row is read again afterwards; a host
 *    `account.delete.before` that answered `false` kept it, and the route
 *    says so (409) rather than claiming a removal.
 * 3. **No session is ended.** A binding is a way to sign in, not a session;
 *    the person's open sessions, whichever way they signed in, stay open. An
 *    administrator who wants the person signed out bans them or revokes
 *    their sessions with the doors that do that.
 * 4. **The audit row** `identity_unlinked` (O2's binding event,
 *    `auth-session-audit.ts`), with `actor` = the administrator at the
 *    keyboard (the impersonator on an impersonation session) and `context`
 *    the provider id and this endpoint. ⛔ No token, address or provider
 *    answer. Never fails the answer: the sink reports a lost row.
 * 5. **The notice** to the person, inbox and email, naming the provider's
 *    display name (`identity-unlink-notice.ts`, which says which organisation
 *    it is stamped with and when no notice can be sent). A notice that is not
 *    sent never fails the unlink: the answer says `notified: false`.
 *
 * ## An identity with no address
 *
 * Nothing here reads the account row's or the person's email address: a
 * binding whose identity carries none (an explicit link under
 * `linkByIdentity`, ADR-0166 D1) is removed like any other. That such an
 * identity cannot sign in when the vendor wants an address
 * (`email_not_found`) is the provider's concern (its `getUserInfo`), not this
 * route's.
 */

import type { AdminActor } from './admin-user-endpoints.js';
import { emitAuthSessionAuditEvent, type AuthEventAuditSurface, type SignInClientFingerprint } from './auth-session-audit.js';
import { hasOtherWayIn } from './directory-hold.js';
import { REMOVAL_NOT_RECORDED_MESSAGE } from './directory-remembered-ids.js';
import { PLATFORM_IDP_PROVIDER_ID, writeUnlinkTombstone, type LinkingDbAdapter } from './implicit-account-linking.js';
import { readJsonRequestBody } from './request-json-body.js';
import { sendIdentityUnlinkNotice, type IdentityUnlinkMessagingSurface } from './identity-unlink-notice.js';

/** The route's path below the auth base path. */
export const ADMIN_UNLINK_ACCOUNT_PATH = '/admin/unlink-account';

/** The password row's provider id: a credential, never a binding. */
const CREDENTIAL_PROVIDER_ID = 'credential';

/** Why a refusal with a `details.reason` was made (module table). */
export type AdminUnlinkRefusalReason =
  | 'self'
  | 'password'
  | 'platform_identity'
  | 'last_sign_in_method'
  | 'kept_by_host';

export interface AdminUnlinkResult {
  status: number;
  body: {
    success: boolean;
    data?: { userId: string; accountId: string; providerId: string; notified: boolean };
    error?: { code: string; message: string; details?: { reason: AdminUnlinkRefusalReason } };
  };
}

/** A `sys_account` row as the vendor's internal adapter answers it. */
interface AccountRow {
  id?: unknown;
  userId?: unknown;
  providerId?: unknown;
}

/** The slice of better-auth's `$context` this route touches. */
export interface AdminUnlinkContextLike {
  internalAdapter: {
    findUserById(id: string): Promise<unknown | null>;
    findAccounts(userId: string): Promise<AccountRow[]>;
    deleteAccount(id: string): Promise<unknown>;
  };
  adapter: LinkingDbAdapter;
}

export interface AdminUnlinkEndpointDeps {
  getAuthContext(): Promise<AdminUnlinkContextLike>;
  /** The data engine: the person's organisation membership is read from it for the notice. */
  getDataEngine(): unknown;
  /** The audit sink (`audit` service), when one is composed. */
  getAuditSink(): AuthEventAuditSurface | undefined;
  /** The messaging service, when one is composed. */
  getMessaging(): IdentityUnlinkMessagingSurface | undefined;
  /** The name a person reads for a provider (`AuthManager.getProviderDisplayName`). */
  providerDisplayName(providerId: string): string;
  /**
   * The administrator's client (`ip_address`, `user_agent`) for the audit row,
   * resolved by the rule a person's own unlink row is stamped by
   * (`signInClientFingerprint`). Absent: the row carries neither.
   */
  clientFingerprint?: SignInClientFingerprint;
  logger?: { warn(message: string, meta?: Record<string, unknown>): void };
}

/** The administrator as the gate admitted them (`PlatformAdminActor`). */
export type AdminUnlinkActor = AdminActor & { impersonatedBy?: string };

const invalid = (message: string, reason?: AdminUnlinkRefusalReason): AdminUnlinkResult => ({
  status: 400,
  body: { success: false, error: { code: 'INVALID_REQUEST', message, ...(reason ? { details: { reason } } : {}) } },
});

const notFound = (message: string): AdminUnlinkResult => ({
  status: 404,
  body: { success: false, error: { code: 'RESOURCE_NOT_FOUND', message } },
});

const conflict = (reason: AdminUnlinkRefusalReason, message: string): AdminUnlinkResult => ({
  status: 409,
  body: { success: false, error: { code: 'RESOURCE_CONFLICT', message, details: { reason } } },
});

const NOTHING_CHANGED = 'Nothing was changed.';

/** A non-empty string member of the body, or `undefined`. */
function readId(body: Record<string, unknown>, key: string): string | undefined {
  const raw = body[key];
  return typeof raw === 'string' && raw.trim() !== '' ? raw : undefined;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

/** `POST /api/v1/auth/admin/unlink-account` — the caller is already gated. */
export async function runAdminUnlinkAccount(
  deps: AdminUnlinkEndpointDeps,
  actor: AdminUnlinkActor,
  request: Request,
): Promise<AdminUnlinkResult> {
  const reading = await readJsonRequestBody(request);
  if (!reading.ok) return invalid(reading.message);
  const body = reading.body && typeof reading.body === 'object' ? (reading.body as Record<string, unknown>) : {};
  const userId = readId(body, 'userId');
  if (!userId) return invalid('userId is required');
  const accountId = readId(body, 'accountId');
  if (!accountId) return invalid('accountId is required');

  if (userId === actor.id) {
    return invalid(
      `You cannot remove your own sign-in method here: remove it from your own Linked accounts page. ${NOTHING_CHANGED}`,
      'self',
    );
  }

  const ctx = await deps.getAuthContext();
  if (!(await ctx.internalAdapter.findUserById(userId))) return notFound('User not found');

  // The binding must be the named person's: another person's row reads as
  // a row that does not exist, one answer for both.
  const accounts = await ctx.internalAdapter.findAccounts(userId);
  const row = accounts.find((a) => str(a.id) === accountId);
  const providerId = str(row?.providerId);
  if (!row || !providerId) return notFound('Linked account not found');

  if (providerId === CREDENTIAL_PROVIDER_ID) {
    return conflict(
      'password',
      `This is the person's password, not a linked sign-in method; it is set and reset through the password doors. ${NOTHING_CHANGED}`,
    );
  }
  if (providerId === PLATFORM_IDP_PROVIDER_ID) {
    return conflict(
      'platform_identity',
      `This is the hosting platform's own sign-in for the person; it is managed by the platform, not removed here. ${NOTHING_CHANGED}`,
    );
  }
  // A held binding is no way in (ADR-0166 D8 rule 10).
  if (accounts.length <= 1 || !(await hasOtherWayIn(deps.getDataEngine() as never, userId, accountId))) {
    return conflict(
      'last_sign_in_method',
      `This is the person's only way to sign in; removing it would leave them unable to sign in. ${NOTHING_CHANGED}`,
    );
  }

  // 1. The unlink record, before the delete: fail closed.
  try {
    await writeUnlinkTombstone(ctx.adapter, userId, providerId);
  } catch (error) {
    deps.logger?.warn(
      `[AuthPlugin] admin unlink of ${providerId} from user ${userId} refused: its unlink record could not be written, `
        + 'so the binding stays. Check the auth store (sys_verification) is writable, then unlink again.',
      { error: error instanceof Error ? error.message : String(error) },
    );
    return {
      status: 503,
      body: {
        success: false,
        error: {
          code: 'SERVICE_UNAVAILABLE',
          message:
            'The record that keeps this provider from linking the person again on its own could not be written, '
            + `so the sign-in method was not removed. ${NOTHING_CHANGED} Try again.`,
        },
      },
    };
  }

  // 2. The delete, through the vendor so the account hooks run; then read
  //    whether a host hook kept the row.
  try {
    await ctx.internalAdapter.deleteAccount(accountId);
  } catch (error) {
    // The record a directory sync reads could not be written (`directory-remembered-ids.ts`, which logs why).
    if ((error as Error)?.message !== REMOVAL_NOT_RECORDED_MESSAGE) throw error;
    return {
      status: 503,
      body: {
        success: false,
        error: {
          code: 'SERVICE_UNAVAILABLE',
          message: `${REMOVAL_NOT_RECORDED_MESSAGE} The unlink record written before the delete stays.`,
        },
      },
    };
  }
  const after = await ctx.internalAdapter.findAccounts(userId);
  if (after.some((a) => str(a.id) === accountId)) {
    return conflict(
      'kept_by_host',
      "The deployment's own account hook kept this sign-in method, so it was not removed. "
        + 'The unlink record written before the delete stays.',
    );
  }

  // 3. No session is ended (module note).

  // 4. The audit row: the administrator at the keyboard is the actor.
  const keyboard = str(actor.impersonatedBy) ?? actor.id;
  await emitAuthSessionAuditEvent(deps.getAuditSink(), {
    action: 'identity_unlinked',
    userId,
    actor: keyboard,
    ...(deps.clientFingerprint ?? {}),
    context: { provider_id: providerId, endpoint: ADMIN_UNLINK_ACCOUNT_PATH },
  });

  // 5. The notice; never fails the unlink.
  const notice = await sendIdentityUnlinkNotice(
    { messaging: deps.getMessaging(), engine: deps.getDataEngine(), logger: deps.logger },
    { userId, accountId, providerName: deps.providerDisplayName(providerId), actorId: keyboard },
  );

  return {
    status: 200,
    body: { success: true, data: { userId, accountId, providerId, notified: notice.notified } },
  };
}
