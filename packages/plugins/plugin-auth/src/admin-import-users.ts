// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Identity bulk import — `POST /api/v1/auth/admin/import-users` (#2766 V2,
 * re-scoped from #2758).
 *
 * Why a dedicated endpoint instead of opening sys_user's generic import
 * affordance: the generic `/data/:object/import` path writes rows straight
 * through ObjectQL, which would bypass better-auth's password hashing and
 * never create the `sys_account` credential row — every "imported user" would
 * be a dead row that can never sign in. This endpoint reuses the generic
 * import *framework* (payload parsing via `prepareImportRequest`, the row
 * engine via `runImport`) but swaps the write path for an identity-specific
 * `ImportProtocolLike` whose `createData` drives `auth.api.createUser`.
 *
 * Password policies (per-request `passwordPolicy`, default `auto`):
 *  - `auto`       — THE DEFAULT (#3236). Decides PER ROW, preferring the
 *                   invite path and falling back to a temporary password only
 *                   where a row genuinely can't be reached. A row with a
 *                   deliverable channel — a REAL email + an email service that
 *                   delivers (`isEmailDeliveryLive()`: its own `isConfigured()`),
 *                   or a phone + a wired SMS-invite path — is invited, so no
 *                   shared secret ever leaves the server. A row with no
 *                   deliverable channel (placeholder email, phone-only without
 *                   SMS, or an email row when no email service delivers) falls
 *                   back to `temporary`. This shrinks the temporary-password
 *                   blast radius from "the whole batch" to "only the rows with
 *                   no channel", and — unlike `invite` — it never rejects the
 *                   request for missing infrastructure: undeliverable rows just
 *                   degrade to temporary. The per-row outcome is surfaced as
 *                   `rows[].delivery` (`email` | `sms` | `temporary`); a row
 *                   whose invitation fails carries none, is not `ok`, names
 *                   `INVITE_EMAIL_FAILED` / `INVITE_SMS_FAILED`, and counts in
 *                   `summary.errors` (#23598).
 *  - `invite`     — force the invite path for EVERY row: better-auth's
 *                   reset-password mints the credential account on first set, so
 *                   creation stays credential-less, and a "set your password"
 *                   invitation goes out — the `auth.account_invitation` email,
 *                   carrying a better-auth reset link, for rows with a
 *                   REAL email (requires an email service that delivers), or — #2780 — an
 *                   invitation SMS for phone-only rows (requires a wired,
 *                   deliverable SmsService + the phoneNumber plugin; the user
 *                   first signs in via phone OTP and then sets a password). Rows
 *                   that aren't reachable are FAILED per-row (never silently
 *                   downgraded) — pick this when a temporary-password fallback
 *                   is unacceptable.
 *  - `temporary`  — force the no-infrastructure path (no email, no SMS) for
 *                   every row: each created account gets a generated temporary
 *                   password, `must_change_password` is stamped (403
 *                   PASSWORD_RESET_REQUIRED until changed), and the passwords are
 *                   returned ONCE in the HTTP response, one per row. Never
 *                   persisted, never logged.
 *  - `none`       — identity only: no password, no invitation. better-auth
 *                   creates the account without a credential record, and the
 *                   user's first sign-in is channel-based (phone OTP, magic
 *                   link, or an email reset link). The Console detects
 *                   credential-less accounts (`hasLocalPassword()`) and offers
 *                   `set-initial-password`. Pick this to provision identity now
 *                   and defer all credential delivery.
 *
 * Deliberate limits:
 *  - Synchronous only, ≤ IMPORT_USERS_MAX_ROWS rows per request. scrypt
 *    hashing costs ~100ms/row, so bigger batches belong in an async job —
 *    which can't carry temporary passwords anyway (a job result is a
 *    persistence surface; red line). Callers split large files into batches.
 *  - No undo. Undoing an identity import would bulk-delete users and their
 *    credentials — the risk dwarfs the convenience.
 *  - Upsert updates only touch profile fields (UPDATE_ALLOWED_FIELDS);
 *    credentials and the email identity are never modified on update, so a
 *    re-imported CSV can never silently reset an existing user's password.
 *
 * ## `manager_id` — admitted, and resolved in a SECOND pass (#18028)
 *
 * Ruling `5651634638` row 7: the import tier admits `manager_id`, resolved in a
 * second pass keyed on the importer's identity key, with every row-level
 * refusal of the admin write surface applied and an unresolved key reported as
 * a PER-ROW error.
 *
 *  - **What the column holds is an identity key, not a user id.** A CSV author
 *    has the manager's email or phone, never their `usr_…` id, so the cell is
 *    read with the same key this importer already keys rows by — one key, ⛔ not
 *    a second one invented for this column.
 *  - **Why the pass is SECOND and not inline.** A manager named in row 40 may
 *    be created by row 90. Resolving inside `createData` would refuse valid
 *    input whenever the file is not topologically ordered, which no export
 *    guarantees. So the column is stripped from the row before the write
 *    (⛔ it never reaches `createData` / `updateData`, and ⛔ it is not added to
 *    UPDATE_ALLOWED_FIELDS) and the links are applied after `runImport` has
 *    returned, when every row in the batch exists.
 *  - **Where the refusals come from.** `applyUserManagerLink` — the same
 *    derivation `POST /admin/set-user-manager` runs, imported, ⛔ never copied.
 *    Self-assignment, cycle, depth cap, cross-organization and an identity a
 *    SCIM directory holds are that function's to answer, and the refusal it
 *    returns is reported on the row rather than re-worded here. An identity
 *    that only signs in through SSO (`idp_provisioned` with no directory
 *    behind it) is linked like any other row.
 *  - **A manager problem never costs the row its identity.** The user is
 *    created either way; `rows[].manager` carries the machine-readable outcome
 *    in `rows[].delivery`'s shape and `rows[].error` carries the sentence.
 *    ⛔ Not a whole-import failure, and ⛔ not a silent skip. ⛔ And no
 *    `rows[].code` — see {@link noteManagerFailure} for why that half is fenced
 *    out of this lane rather than forgotten.
 *  - **The pass does not run on `dryRun`.** It is a post-write pass like
 *    delivery: with nothing created there are no ids to link, and the five
 *    refusals cannot be evaluated against rows that do not exist. A dry run
 *    reports `manager: { linked: 0, unresolved: 0, refused: 0 }` and says
 *    nothing about the links — ⛔ rather than half-answering.
 *
 * ## `positions` — admitted, assigned in a SECOND pass (#33113)
 *
 * Maintainer ruling 6920428750: the import gains one column, the position,
 * resolved in a second pass like `manager_id` and through the same checks as
 * assigning a position in Setup; an unresolved or refused position is a
 * per-row error and the user is still created. No permission-set column: under
 * ADR-0090 a position carries its sets (`PositionSchema.permissionSets`).
 *
 *  - **The cell.** `positions` holds position machine names, `;`-separated
 *    (or an array on a JSON row) — the spelling `admin/import-sso-users`
 *    already reads, through the one reader both doors import
 *    (`name-list-cell.ts`), so one CSV shape serves both doors.
 *  - **Same checks as Setup.** Each assignment is a `sys_user_position`
 *    insert through the data engine under the CALLING administrator's own
 *    execution context (`createGrant`, the seam create-user and the pending
 *    doors use) — ⛔ never `SYSTEM_CTX`, which every one of those checks
 *    stands down for. The position catalog refusal, the ADR-0090 D12
 *    delegated-administration gate and the grant-holder membership refusal
 *    judge it exactly as they judge Setup's form.
 *  - **A host that cannot judge the grant costs the positions, never the
 *    users.** On a host with no `createGrant` seam, or for a caller whose own
 *    execution context does not resolve, every named position is reported
 *    `refused` on its row — code `NOT_IMPLEMENTED` or `PERMISSION_DENIED`
 *    respectively — and the users are created exactly as before this column
 *    existed. ⛔ Not a whole-request refusal: before this column, the same
 *    file answered `200` and created every user (the cell was dropped), so
 *    refusing it whole would NARROW what this door accepts; the ruling's own
 *    direction is "per-row error, the user is still created".
 *  - **Per row, per position.** `rows[].positions` lists each named position
 *    with its outcome: `assigned`, `already_assigned` (an upserted user who
 *    already holds it — a re-run batch is idempotent), `unresolved` (the
 *    catalog holds no position by that name: the refusal's
 *    `fields[].field === 'position'`, `reference_not_found`) or `refused`
 *    (any other refusal, its `code` carried, or an assignment that has ended,
 *    #46339: the import reports it and never renews it). A cell that is not a list
 *    reads `'unreadable'`. The sentence rides `rows[].error` when it is free;
 *    ⛔ no `rows[].code`, for {@link noteManagerFailure}'s reason. The import
 *    only ADDS assignments: ⛔ it never removes a position a user holds.
 *  - **The pass does not run on `dryRun`**, for the manager pass's reason.
 *
 * ## `business_unit` — the person's department (#44077)
 *
 * One unit per row, by code or by name, written after the rows land under the
 * importing administrator's own access: see `admin-import-users-business-unit.ts`.
 * The row's positions are held in that unit, and the answer names the unit of
 * each. A row that names no unit writes its positions with none, and a row
 * whose unit was not assigned gets no position. A person holds a position once
 * in each unit (#45334): one they hold in other units only is assigned in the
 * row's unit too, and the assignments they have stay as they are. A row that
 * names no unit adds nothing to a position the person holds in any unit.
 *
 * ## The fields a package adds, and the columns nothing takes (#42798)
 *
 * Saved in a second pass under the importing administrator's own access, and
 * named in the answer: see `admin-import-users-added-fields.ts`.
 *
 * ## Current organization — each row joins it, as create-user's user does
 *
 * Maintainer ruling on #34535 (option B): in multi-org mode every row's user
 * joins the importing administrator's CURRENT organization under create-user's
 * own rule (ADR-0093 D3 amendment), read through the one settlement and the one
 * join both doors import (`settleCurrentOrganizationJoin`,
 * `joinCurrentOrganization`) — ⛔ never a copy.
 *
 *  - **Settled before any row is written**, dry run included: an administrator
 *    with no current organization is refused whole, `400
 *    NO_ACTIVE_ORGANIZATION`, and a host that cannot run the join inside an
 *    account's unit of work `501 NOT_IMPLEMENTED` — create-user's codes and
 *    sentences, with nothing created.
 *  - **One unit of work per row.** A created row's account and its membership
 *    are written in one `runAtomically`, so a refused join (the organization's
 *    member cap, say) rolls that row's account back: the row fails with the
 *    vendor's code, carries no temporary password and is sent no invitation
 *    (both are recorded only once the unit committed, and the invitations go
 *    out after `runImport`). The other rows go on.
 *  - **A matched existing user joins too** (upsert): its profile update and its
 *    join are one unit of work, so a refused join fails the row and leaves the
 *    profile as it was. A user already in the organization is not added twice.
 *  - **Single-org mode is unchanged**: no join here, the reconciler binds the
 *    default organization as before.
 *  - **The join does not run on `dryRun`**: nothing is written, so the vendor's
 *    refusals cannot be asked.
 */

import type {
  PreparedImport,
  ImportProtocolLike,
  ImportRowResult,
} from '@objectstack/rest';
import { prepareImportRequest, runImport } from '@objectstack/rest';
import { isGrantActive, isGrantExpired, type AdmittingSessionAsk } from '@objectstack/core';
import { isUniqueViolationError, resolveThrownHttpError, validationFailureDetails } from '@objectstack/types';
import { generatePlaceholderEmail, isPlaceholderEmail } from './placeholder-email.js';
import {
  generateTemporaryPassword,
  normalizePhoneNumber,
  isLikelyEmail,
  mapAuthApiError,
  joinCurrentOrganization,
  settleCurrentOrganizationJoin,
  CreationRefused,
  type AdminActor,
  type AdminCreateGrantSeam,
  type AdminUserEndpointDeps,
  type AuthContextLike,
  type CurrentOrganizationJoin,
  type EndpointResult,
} from './admin-user-endpoints.js';
import { readNameList } from './name-list-cell.js';
import {
  asDuplicateUserRefusal,
  PHONE_HELD_MESSAGE,
  refuseExistingUsersOnDryRun,
  USER_ALREADY_EXISTS,
} from './admin-import-users-existing.js';
import {
  addedFieldsPass,
  ignoredColumns,
  type ImportActorAccess,
  type ImportAddedFieldOutcome,
} from './admin-import-users-added-fields.js';
import {
  businessUnitPass,
  type ImportBusinessUnitOutcome,
  type ImportNamedUnit,
} from './admin-import-users-business-unit.js';
import { signInPhoneNumberHeld, storeSignInPhoneNumber } from './sign-in-phone-number.js';
import { temporaryPasswordLength } from './temporary-password-length.js';
import { SYS_USER_IMPORT_UPDATE_FIELDS } from './sys-user-writable-fields.js';
import { readJsonRequestBody } from './request-json-body.js';
import {
  runImportPasswordReset,
  type AccountInvitationMarker,
  type ImportResetDelivery,
} from './account-invitation-marker.js';
import {
  applyUserManagerLink,
  type SetUserManagerDeps,
  type SetUserManagerRefusal,
  type SetUserManagerRefusalReason,
} from './admin-set-user-manager.js';

export const IMPORT_USERS_MAX_ROWS = 500;

/**
 * The column a row names its manager in. Its value is the MANAGER'S IDENTITY
 * KEY — an email or a phone number, the same two the importer keys rows by.
 *
 * One spelling, deliberately. The phone column's three historical aliases
 * (`phone_number` / `phoneNumber` / `phone`) are debt this key does not
 * inherit: Prime Directive #12 refuses a new dialect on an internal contract.
 */
const MANAGER_COLUMN = 'manager_id';

/**
 * [#33113] The column a row names its positions in: position machine names,
 * `;`-separated — the same column, spelled the same way, that
 * `admin/import-sso-users` reads.
 */
const POSITIONS_COLUMN = 'positions';

/** [#44077] The column a row names its department in: a business unit's code or name. */
const BUSINESS_UNIT_COLUMN = 'business_unit';

/**
 * Profile fields an upsert row may modify on an EXISTING user — shared with
 * the identity write guard's Tier-1 whitelist via sys-user-writable-fields.ts
 * (ADR-0092 D3: one file, one derivation; the import surface is a strict
 * superset that additionally allows `phone_number` / `role`).
 */
const UPDATE_ALLOWED_FIELDS = SYS_USER_IMPORT_UPDATE_FIELDS;

export interface IdentityImportEngine {
  find(objectName: string, query?: any): Promise<any[]>;
  update(objectName: string, data: any, options?: any): Promise<any>;
  insert(objectName: string, data: any, options?: any): Promise<any>;
  /**
   * [#12981] Optional registry probe — `ObjectQL.getSchema`, which answers
   * `undefined` for an object no package registered.
   *
   * Separates the two outcomes the run-level audit `catch` used to spell
   * identically: plugin-audit UNINSTALLED (no `sys_audit_log` object — nothing
   * was ever claimed, so silence is correct) from plugin-audit INSTALLED AND
   * THE WRITE REFUSED (the import ran, its only run-level record did not land,
   * and the endpoint still answers 200). Optional, therefore additive: a host
   * or mock without it keeps type-checking, and a site that cannot measure the
   * difference REPORTS rather than going quiet.
   */
  getSchema?(objectName: string): unknown;
}

export interface IdentityImportDeps {
  /** better-auth server api (createUser + requestPasswordReset). */
  getAuthApi(): Promise<any>;
  /**
   * [#25932] better-auth's `$context`, the same reader create-user holds: its
   * `password.config` is the deployment's length range, which sizes every
   * generated temporary password (`temporaryPasswordLength`).
   */
  getAuthContext(): Promise<{ password: Pick<AuthContextLike['password'], 'config'> }>;
  getDataEngine(): IdentityImportEngine | undefined;
  /**
   * Optional object-declaration reader. It feeds field coercion (best-effort:
   * without it no cell is coerced and none is a reference), and [#22800] it is
   * the run protocol's `getMetaItem`, so each lookup target is asked its
   * declared exposure before a cell is matched against it.
   */
  getMetaItem?(ref: { type: string; name: string }): Promise<any>;
  phoneNumberEnabled(): boolean;
  /**
   * Can an email row take the invite path — does mail actually LEAVE this
   * deployment right now? Wire it to `AuthManager.isEmailDeliveryLive()`, the
   * one deliverability rule the sign-up gate, the served `emailDelivery` flag
   * and the invitation outcome read: the wired service's own `isConfigured()`,
   * asked per request. ⛔ Not "is an email service object wired"
   * (`isEmailServiceAvailable()` / `hasEmailTransport()`): that is true on
   * every default boot, whose stock transport logs instead of sending, so
   * `auto` would never fall back to a one-time password and `invite` would
   * never refuse up front — every row "invited", nobody able to sign in.
   */
  emailServiceAvailable(): boolean;
  /**
   * #2780 — can phone-only rows take the SMS-invite path? True when the
   * phoneNumber plugin is on AND a deliverable SMS service is wired (the
   * user must be able to complete phone-OTP first sign-in).
   */
  smsInviteAvailable(): boolean;
  /** #2780 — deliver the invitation SMS (no credential in the message). */
  sendInviteSms(phone: string): Promise<void>;
  /**
   * [#23152] Optional — the absolute URL of the Console's set-password page
   * (`AuthManager.getConsoleUrl('/reset-password')`), handed to better-auth
   * as the invitation reset request's `redirectTo`. better-auth puts it in the
   * emailed link as `callbackURL`, and its `GET /reset-password/:token`
   * redirects there with `?token=`. Without it the link carries an EMPTY
   * `callbackURL`, which that handler refuses with `?error=INVALID_TOKEN`, so
   * a host that mounts this import itself wires it to get a working invitation.
   * Absent, the request is today's `{ email }`, byte for byte.
   */
  consoleResetPasswordUrl?(): string;
  noteMustChangePasswordIssued(): void;
  /**
   * [#33113] What the `positions` column needs: the CALLING administrator's
   * execution context, under which each `sys_user_position` insert is judged
   * as Setup's form is (see {@link AdminCreateGrantSeam}). [#42798] The fields
   * a package adds are saved under it too. Absent ⇒ every named position and
   * added field is reported `refused` / `NOT_IMPLEMENTED` on its row and
   * the users are still created; a request that names none never reads it.
   */
  createGrant?: AdminCreateGrantSeam;
  /**
   * ADR-0093 D3 amendment — the tenancy service, read for its
   * `isolationActive` (the predicate behind `features.multiOrgEnabled`): in
   * multi-org mode each row's user joins the administrator's current
   * organization (see "Current organization" in the header). Absent ⇒ not
   * multi-org ⇒ no join, as for create-user.
   */
  getTenancy?: AdminUserEndpointDeps['getTenancy'];
  /**
   * The CALLING administrator's current (active) organization, read from their
   * session, or `null` when they have none — create-user's reader. Absent ⇒ no
   * join.
   */
  getCallerActiveOrganizationId?(): Promise<string | null>;
  /** Does the administrator's session still hold in the store? Asked before the first write and before each account. */
  sessionHolds?: AdmittingSessionAsk;
  /** `error` receives, once, a failure answered with the generic message (`mapAuthApiError`). */
  logger?: { warn(msg: string): void; error?(message: string, error?: Error): void };
}

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] };

export type ImportPasswordPolicy = 'auto' | 'none' | 'invite' | 'temporary';

/**
 * The delivery decision for a single created row, resolved up front from the
 * request policy and the row's own reachability. `auto` picks per row; every
 * other policy resolves the same plan for every row. createData acts on
 * `kind`; the post-write pass acts on the recorded channel.
 */
type RowPlan =
  | { kind: 'none' }
  | { kind: 'temporary' }
  | { kind: 'invite'; channel: 'email' | 'sms' };

interface RowIdentity {
  email?: string;
  phone?: string;
  /** Set on valid rows — how this row's credential is delivered. */
  plan?: RowPlan;
  invalid?: { code: string; error: string };
}

/**
 * Resolve a raw row's identity columns. Accepts `email` plus any of
 * `phone_number` / `phoneNumber` / `phone` for the phone column (normalized
 * in place to `phone_number`).
 */
function resolveRowIdentity(
  row: Record<string, any>,
  opts: {
    policy: ImportPasswordPolicy;
    phoneEnabled: boolean;
    emailInviteOk: boolean;
    smsInviteOk: boolean;
  },
): RowIdentity {
  const rawEmail = typeof row.email === 'string' ? row.email.trim() : '';
  const hasEmail = rawEmail.length > 0;
  if (hasEmail && !isLikelyEmail(rawEmail)) {
    return { invalid: { code: 'INVALID_EMAIL', error: `"${rawEmail}" is not a valid email` } };
  }
  if (hasEmail && isPlaceholderEmail(rawEmail)) {
    return { invalid: { code: 'INVALID_EMAIL', error: 'Placeholder addresses cannot be imported as emails' } };
  }

  const rawPhone = row.phone_number ?? row.phoneNumber ?? row.phone;
  const hasPhone = typeof rawPhone === 'string' && rawPhone.trim().length > 0;
  let phone: string | undefined;
  if (hasPhone) {
    if (!opts.phoneEnabled) {
      return { invalid: { code: 'PHONE_NOT_ENABLED', error: 'Phone columns require the phoneNumber auth plugin (auth.plugins.phoneNumber)' } };
    }
    phone = normalizePhoneNumber(String(rawPhone));
    if (!phone) {
      return { invalid: { code: 'INVALID_PHONE', error: `"${rawPhone}" is not a valid phone number (E.164 recommended)` } };
    }
  }

  if (!hasEmail && !phone) {
    return { invalid: { code: 'NO_IDENTITY', error: 'Row needs an email or a phone_number' } };
  }

  const email = hasEmail ? rawEmail.toLowerCase() : undefined;
  const emailDeliverable = hasEmail && opts.emailInviteOk;
  const smsDeliverable = !!phone && opts.smsInviteOk;

  // `invite` FAILS rows it can't reach (never a silent downgrade); `auto`
  // prefers the invite path but falls back to `temporary` for the same
  // unreachable rows instead of failing them (#3236). Validated per row so a
  // mixed file only fails / downgrades the rows it must.
  if (opts.policy === 'invite') {
    if (hasEmail && !opts.emailInviteOk) {
      return {
        invalid: {
          code: 'EMAIL_SERVICE_REQUIRED',
          error: 'This row\'s invitation needs an email service that delivers: the wired one does not (it only logs, or its isConfigured() is false or missing). Configure a mail transport that delivers, or use the "auto" (one-time password fallback) or "temporary" policy',
        },
      };
    }
    if (!hasEmail && !opts.smsInviteOk) {
      return {
        invalid: {
          code: 'INVITE_REQUIRES_EMAIL',
          error: 'The invite policy needs a real email for this row — configure SMS delivery (phone OTP) for SMS invitations, or use the "auto" (fallback) or "temporary" policy',
        },
      };
    }
  }

  let plan: RowPlan;
  switch (opts.policy) {
    case 'none':
      plan = { kind: 'none' };
      break;
    case 'temporary':
      plan = { kind: 'temporary' };
      break;
    case 'invite':
      // Reachability validated just above — email rows go email, the rest SMS.
      plan = { kind: 'invite', channel: hasEmail ? 'email' : 'sms' };
      break;
    default: // 'auto' — invite where deliverable, temporary fallback otherwise.
      plan = emailDeliverable
        ? { kind: 'invite', channel: 'email' }
        : smsDeliverable
          ? { kind: 'invite', channel: 'sms' }
          : { kind: 'temporary' };
      break;
  }

  return { email, phone, plan };
}

/**
 * Stable per-row lookup key for {@link RowPlan}. A phone-only row's final email
 * is a placeholder minted inside createData, so it can't be the key — key email
 * rows by their (real, lowercased) email and phone-only rows by phone.
 */
function identityKey(email?: string, phone?: string): string {
  if (email) return `e:${email.toLowerCase()}`;
  if (phone) return `p:${phone}`;
  return '';
}

/**
 * A row's manager outcome — the machine-readable half, carried in
 * `rows[].delivery`'s shape rather than dug out of a message.
 *
 * `'linked'` and `'unresolved'` are this importer's two answers; every other
 * member is a {@link SetUserManagerRefusalReason} produced by the shared
 * derivation and passed through verbatim, so the importer and
 * `POST /admin/set-user-manager` discriminate refusals identically.
 */
export type ImportManagerOutcome = 'linked' | 'unresolved' | SetUserManagerRefusalReason;

/**
 * [#33113] One named position's outcome on a row.
 *
 * - `assigned` — the `sys_user_position` row was written. [#46339] With `cause`
 *   `later_step_failed`, a step that ran after the write (a hook) failed, and
 *   `code` is that failure's own; the assignment is stored all the same;
 * - `already_assigned` — nothing was written, because the user already held it:
 *   in the business unit the row names, with no unit, or, on a row whose unit is
 *   not named or was not assigned, in any unit. [#46339] With `cause`
 *   `position_assignment_not_started`, that assignment starts at a later date;
 * - `held_elsewhere` — [#45334] not added: the user holds it in another
 *   business unit than the one the row names, and the database refused a second
 *   one, because it still has the key that allowed a position once per person in
 *   an organization (see {@link OLD_KEY_REMEDY});
 * - `unresolved` — the catalog holds no position by that name;
 * - `refused` — any other refusal of the assignment; `code` is the refusal's
 *   own error code (e.g. `PERMISSION_DENIED`, or `VALIDATION_FAILED` for a
 *   user who is not a member of the assignment's organization). Also every
 *   position of a request whose grants cannot be judged at all:
 *   `NOT_IMPLEMENTED` (the host wires no grant seam) or `PERMISSION_DENIED`
 *   (the caller's own access does not resolve). [#44077] With no `code` and
 *   `cause` instead: nothing was asked, because the row names a business unit
 *   that was not assigned (`rows[].businessUnit` says why), or [#46339] the
 *   user's assignment of the position has ended (`position_assignment_ended`),
 *   as an ended business unit membership is reported.
 */
export interface ImportPositionOutcome {
  position: string;
  outcome: 'assigned' | 'already_assigned' | 'held_elsewhere' | 'unresolved' | 'refused';
  /**
   * [#44077] The unit the user now holds the position in. Absent when they
   * hold it with no unit, and when they do not hold it. [#45334] Where they
   * hold it in several, the row's own unit is named; without that one, an
   * assignment with no unit comes first, and then the assignment with the
   * lowest id. [#46339] An assignment in force comes before one that is not. On
   * `position_assignment_ended`, the unit of the assignment that ended.
   */
  businessUnit?: ImportNamedUnit;
  code?: string;
  cause?:
    | 'business_unit_not_assigned'
    | 'position_assignment_ended'
    | 'position_assignment_not_started'
    | 'later_step_failed';
}

/**
 * One row of the endpoint's `data.rows[]` — the generic import row plus the
 * things this identity surface adds to it. Named because callers read
 * `manager` and `delivery` to decide what to show an operator, and an inline
 * type on one `const` is not something a Console can import.
 */
export interface IdentityImportRowResult extends ImportRowResult {
  /** Returned ONCE, never persisted — `temporary` rows only. */
  temporaryPassword?: string;
  /**
   * How this created row's credential was delivered. Absent on a row whose
   * invitation did not go out (`ok: false`, `code` names the failure — see
   * {@link noteInvitationFailure}): nothing was delivered.
   */
  delivery?: 'email' | 'sms' | 'temporary';
  /**
   * Present only on rows that named a manager. Absent means the row's
   * {@link MANAGER_COLUMN} cell was empty — ⛔ never "the link silently failed".
   */
  manager?: ImportManagerOutcome;
  /**
   * [#33113] Present only on rows that named a position: one entry per named
   * position, or `'unreadable'` when the {@link POSITIONS_COLUMN} cell was not
   * a list of names. Absent means the cell was empty.
   */
  positions?: ImportPositionOutcome[] | 'unreadable';
  /**
   * [#44077] Present only on rows that landed and named a business unit: what
   * became of it. Absent means the cell was empty.
   */
  businessUnit?: ImportBusinessUnitOutcome;
  /**
   * [#42798] Present only on rows that landed with a value for a field an
   * installed package adds: one entry per such field.
   */
  addedFields?: ImportAddedFieldOutcome[];
}

/**
 * Stamp a row's manager failure.
 *
 * `manager` is ALWAYS set — that is this outcome's own channel, and it is the
 * machine-readable one: `'unresolved'` and each refusal `reason` are distinct
 * members of {@link ImportManagerOutcome}, so a caller discriminates on one
 * field without parsing a sentence.
 *
 * ⛔ NO `rows[].code` IS STAMPED, and that is a fence rather than an oversight.
 * The sibling post-write failure writes `code: 'INVITE_EMAIL_FAILED'`, and a
 * matching `MANAGER_UNRESOLVED` / `MANAGER_REFUSED` pair would read as the
 * obvious symmetry — but `check:dispatcher-error-vocabulary` refuses a code
 * this package's `packages/spec` ledger entry does not register, and
 * registering one is a `packages/spec` edit this lane is fenced out of
 * (the closed-vocabulary question for this endpoint's refusals is already
 * carried by #17995). So the failure rides `error` — the human half — and
 * `manager` — the machine half — and the row-level code is left to the seat
 * that owns the vocabulary. ⛔ Reaching for an already-registered code whose
 * meaning is something else would be the lenient alias Prime Directive #12
 * refuses.
 *
 * `error` is the SHARED row channel that sibling also writes to, so it is
 * claimed only when free: a row whose invitation already failed keeps that
 * report and still carries its manager verdict on `manager`, ⛔ rather than one
 * of the two failures overwriting the other into silence.
 */
function noteManagerFailure(
  row: IdentityImportRowResult,
  outcome: ImportManagerOutcome,
  message: string,
): void {
  row.manager = outcome;
  if (row.error === undefined) row.error = message;
}

/**
 * [#23598] Stamp a created row whose invitation did not go out.
 *
 * The account exists — `action` stays `'created'` and `id` stays, because a
 * re-import of the same address would collide with it — but what the
 * administrator asked for, an invitation, did not happen. So the row is NOT
 * `ok`, carries no `delivery` (nothing was delivered), names the failure in
 * `code`, and the caller counts it in `summary.errors`: the Console lists a
 * row by `ok`, and a failure it cannot see is the defect this fixes. ⛔ Not a
 * rollback and ⛔ not a silent downgrade to a temporary password — the remedy
 * is re-sending, or an admin set-user-password.
 *
 * One stamp for both channels, so the email and SMS rows cannot drift apart.
 */
function noteInvitationFailure(
  row: IdentityImportRowResult,
  code: 'INVITE_EMAIL_FAILED' | 'INVITE_SMS_FAILED',
  message: string,
): void {
  row.ok = false;
  delete row.delivery;
  row.code = code;
  row.error = message;
}

/** The reason a delivery failed, as one bounded line. */
const failureReason = (e: unknown) => ((e as Error)?.message ?? String(e)).slice(0, 200);

/**
 * A manager cell, read as an identity key.
 *
 * `'absent'` = the cell was empty, which is not a problem and is not reported.
 * `'unreadable'` = it held something that is neither an email nor (where the
 * phoneNumber plugin is wired) a phone number — reported per row, because a
 * typo in a manager cell must never pass for "this user has no manager".
 */
interface ManagerKeyRef {
  /** The `identityKey()` spelling — `e:<email>` or `p:<phone>`. */
  key: string;
  email?: string;
  phone?: string;
}

function resolveManagerKey(
  raw: unknown,
  phoneEnabled: boolean,
): ManagerKeyRef | 'absent' | 'unreadable' {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (value.length === 0) return 'absent';
  if (isLikelyEmail(value)) {
    const email = value.toLowerCase();
    return { key: identityKey(email, undefined), email };
  }
  if (!phoneEnabled) return 'unreadable';
  const phone = normalizePhoneNumber(value);
  if (!phone) return 'unreadable';
  return { key: identityKey(undefined, phone), phone };
}

/**
 * [#23343] The inviter an email invitation names: the administrator running
 * the import, as their own `sys_user` row spells them (the gate's actor carries
 * an id and an email, never a name). The name falls back to the address, so
 * both fields are non-empty — `auth.account_invitation` declares both
 * required. `undefined` only when no address is known at all; the caller then
 * sends the reset copy rather than an invitation with a hole in it.
 */
async function resolveImportInviter(
  engine: IdentityImportEngine,
  actor: AdminActor,
  logger: IdentityImportDeps['logger'],
): Promise<AccountInvitationMarker['inviter'] | undefined> {
  let row: Record<string, unknown> | undefined;
  try {
    const found = await engine.find('sys_user', {
      where: { id: actor.id }, fields: ['name', 'email'], limit: 1, context: SYSTEM_CTX,
    });
    row = Array.isArray(found) ? found[0] : undefined;
  } catch (e) {
    logger?.warn(
      `[AuthPlugin] import-users: the sys_user lookup for the importing administrator ${actor.id} FAILED, `
        + 'so invitations name them by the session address alone. '
        + `Cause: ${(e as Error)?.message ?? e}`,
    );
  }
  const email = (typeof row?.email === 'string' && row.email.trim()) || actor.email?.trim() || '';
  if (!email) return undefined;
  const name = (typeof row?.name === 'string' && row.name.trim()) || email;
  return { name, email };
}

/**
 * [#45334] What lifts a refusal of the old key, for the row's sentence. The steps
 * are those of `content/docs/permissions/positions.mdx`: the first run builds the
 * new rule where no start has, and only the next one retires the old key.
 */
const OLD_KEY_REMEDY = 'This database still allows a position once per person in an organization, whatever the '
  + 'business unit. Whoever runs the system has to update it with `os migrate apply` (a second run is needed where '
  + 'the first one had to build the new rule), then import this row again. MySQL before 8.0.13 and MariaDB before '
  + '10.3 need a newer server version first.';

/** One stored assignment of a position: its unit, if it has one, and where its dates put it now. */
interface PositionHold {
  unit: string | undefined;
  state: 'in_force' | 'not_started' | 'ended';
}

/**
 * The assignments a user has of each of `positions`: one with no unit first,
 * then by the assignment's id. One read for all of a row's positions, in the
 * organization the rows join. [#46339] The dates are judged by the predicates
 * that every reader of permissions asks (ADR-0091 D2).
 */
async function readHolds(
  engine: IdentityImportEngine,
  userId: string,
  positions: string[],
  organizationId: string | undefined,
): Promise<Map<string, PositionHold[]>> {
  const found = await engine.find('sys_user_position', {
    where: { user_id: userId, position: { $in: positions }, ...(organizationId ? { organization_id: organizationId } : {}) },
    fields: ['id', 'position', 'business_unit_id', 'valid_from', 'valid_until'], context: SYSTEM_CTX,
  });
  const nowMs = Date.now();
  const rows = (Array.isArray(found) ? found : []).map((r) => ({
    id: String(r.id), position: String(r.position), unit: r.business_unit_id ? String(r.business_unit_id) : undefined,
    state: isGrantActive(r, nowMs) ? 'in_force' as const : isGrantExpired(r, nowMs) ? 'ended' as const : 'not_started' as const,
  }));
  rows.sort((a, b) => Number(!!a.unit) - Number(!!b.unit) || (a.id < b.id ? -1 : 1));
  const holds = new Map<string, PositionHold[]>();
  for (const { position, unit, state } of rows) holds.set(position, [...(holds.get(position) ?? []), { unit, state }]);
  return holds;
}

/**
 * [#33113] Assign one landed row's positions, each through the data engine
 * under the administrator's own context, and answer one outcome per position.
 *
 * ⛔ The checks are NOT re-derived here: the catalog refusal, the delegated
 * administration gate and the membership refusal run on the insert, and their
 * answer is classified, never re-worded. What the user holds is read first, so a
 * re-run batch reports `already_assigned` rather than a duplicate refusal.
 *
 * [#44077] `unit` is the business unit the row's positions are held in:
 * `undefined` when the row names none, `null` when it names one that was not
 * assigned, and then ⛔ nothing is written.
 *
 * [#45334] A position the user holds in other units only is written in `unit` as
 * well; their other assignments are never touched. One they hold in `unit`, or
 * with no unit, is not written again. With no `unit`, held anywhere is held: an
 * assignment without a unit would widen the user's access.
 *
 * [#46339] An assignment in force answers before one that starts later, and that
 * one before one that has ended. An ended one is reported, ⛔ never renewed, and
 * it stands in the way only where the row asks for the same assignment: with no
 * unit, or in another one, it gives no access, so `unit` gets its own.
 *
 * [#46339] A failed insert may have stored the row: a hook that runs after the
 * write, outside a transaction, does not take it back. So what the user holds
 * is read again, and an assignment that is there now and was not before is
 * `assigned`, with the failure beside it.
 *
 * [#46339] The users exist by now, and a created one's temporary password is only
 * in the answer. So a first read that fails costs the row its positions and never
 * the request: they are `refused` with the failure's code, ⛔ never read as "holds
 * nothing", which could widen the user's access.
 *
 * A duplicate refusal of `sys_user_position` is read against what the user holds by then. The row's
 * unit among it: another request assigned the position at the same moment.
 * Another unit alone: the database still has the old key (`held_elsewhere`).
 */
async function assignRowPositions(
  grant: { engine: IdentityImportEngine; context: Record<string, unknown> },
  userId: string,
  positions: string[],
  unit: ImportNamedUnit | null | undefined,
  organizationId: string | undefined,
  nameOf: (unitId: string, context: Record<string, unknown>) => Promise<ImportNamedUnit>,
  logger: IdentityImportDeps['logger'],
): Promise<ImportPositionOutcome[]> {
  const read = () => readHolds(grant.engine, userId, positions, organizationId);
  /** The assignment that answers for this row, or `undefined` when none does and one may be written. */
  const heldFor = (holds: Map<string, PositionHold[]>, position: string): PositionHold | undefined => {
    const all = holds.get(position) ?? [];
    const own = unit ? all.find((h) => h.unit === unit.id) : undefined;
    const mine = unit
      ? [...(own ? [own] : []), ...all.filter((h) => h.unit === undefined && h.state !== 'ended')]
      // A unit that was not assigned comes first: with it, there may be nothing to report as ended.
      : all.filter((h) => unit === undefined || h.state !== 'ended');
    return mine.find((h) => h.state === 'in_force') ?? mine.find((h) => h.state === 'not_started') ?? mine[0];
  };
  const answer = async (
    position: string,
    outcome: ImportPositionOutcome['outcome'],
    heldIn: string | undefined,
    why: Pick<ImportPositionOutcome, 'cause' | 'code'> = {},
  ): Promise<ImportPositionOutcome> => ({
    position,
    outcome,
    ...why,
    ...(heldIn ? { businessUnit: heldIn === unit?.id ? unit : await nameOf(heldIn, grant.context) } : {}),
  });
  const answerHeld = (position: string, held: PositionHold) =>
    held.state === 'ended' ? answer(position, 'refused', held.unit, { cause: 'position_assignment_ended' })
      : answer(position, 'already_assigned', held.unit, held.state === 'not_started' ? { cause: 'position_assignment_not_started' } : {});

  let before: Map<string, PositionHold[]>;
  try {
    before = await read();
  } catch (error) {
    logger?.warn(
      `[AuthPlugin] import-users: the read of the positions user ${userId} holds FAILED, so none was assigned. `
        + `Cause: ${(error as Error)?.message ?? error}`,
    );
    const { code } = resolveThrownHttpError(error, 500);
    return positions.map((position) => ({ position, outcome: 'refused', code }));
  }
  const outcomes: ImportPositionOutcome[] = [];
  for (const position of positions) {
    const held = heldFor(before, position);
    if (held) {
      outcomes.push(await answerHeld(position, held));
      continue;
    }
    if (unit === null) {
      outcomes.push({ position, outcome: 'refused', cause: 'business_unit_not_assigned' });
      continue;
    }
    try {
      await grant.engine.insert(
        'sys_user_position',
        { user_id: userId, position, ...(unit ? { business_unit_id: unit.id } : {}) },
        { context: grant.context },
      );
      outcomes.push(await answer(position, 'assigned', unit?.id));
    } catch (error) {
      // A read that fails here leaves the refusal as it came.
      const now = await read().catch(() => new Map<string, PositionHold[]>());
      const holds = now.get(position) ?? [];
      // A duplicate on another object is a hook's own write, and says nothing about this key.
      if (isUniqueViolationError(error) && (error as { object?: unknown }).object === 'sys_user_position') {
        const taken = heldFor(now, position);
        if (taken) {
          outcomes.push(await answerHeld(position, taken));
          continue;
        }
        const elsewhere = holds.find((h) => h.state === 'in_force') ?? holds[0];
        if (elsewhere) {
          outcomes.push(await answer(position, 'held_elsewhere', elsewhere.unit));
          continue;
        }
      } else if (holds.some((h) => h.unit === unit?.id)) {
        outcomes.push(await answer(position, 'assigned', unit?.id, {
          cause: 'later_step_failed', code: resolveThrownHttpError(error, 500).code,
        }));
        continue;
      }
      const fields = validationFailureDetails(error)?.fields ?? [];
      const namesNoPosition = fields.some(
        (f: any) => f?.field === 'position' && f?.code === 'reference_not_found',
      );
      outcomes.push(
        namesNoPosition
          ? { position, outcome: 'unresolved' }
          : { position, outcome: 'refused', code: resolveThrownHttpError(error, 500).code },
      );
    }
  }
  return outcomes;
}

export async function runAdminImportUsers(
  deps: IdentityImportDeps,
  request: Request,
  actor: AdminActor,
): Promise<EndpointResult> {
  const fail = (status: number, code: string, message: string): EndpointResult => ({
    status, body: { success: false, error: { code, message } },
  });
  // [#24032] A declared-JSON body that does not parse is refused, never read as
  // `{}`, which answered "Provide format…" for a payload the admin did send;
  // see request-json-body.ts.
  const reading = await readJsonRequestBody(request);
  if (!reading.ok) return fail(400, 'INVALID_REQUEST', reading.message);
  const body: any = reading.body;

  // ── Request-level validation ─────────────────────────────────────────
  // Default policy: `auto` (#3236) — prefer the invite path (no shared secret
  // leaves the server) and fall back to a temporary password only for rows
  // with no deliverable channel. Robust to whatever infra is (or isn't) wired:
  // it never rejects for missing email/SMS, it just degrades those rows to
  // temporary. `none` is still available for identity-only imports.
  const policy: ImportPasswordPolicy = body?.passwordPolicy === undefined ? 'auto' : body.passwordPolicy;
  if (policy !== 'auto' && policy !== 'none' && policy !== 'invite' && policy !== 'temporary') {
    return fail(400, 'INVALID_REQUEST', 'passwordPolicy must be "auto" (default), "none", "invite", or "temporary"');
  }
  const mode = body?.mode === 'upsert' ? 'upsert' : body?.mode === 'insert' || body?.mode === undefined ? 'insert' : undefined;
  if (!mode) return fail(400, 'INVALID_REQUEST', 'mode must be "insert" or "upsert"');
  const matchBy = body?.matchBy === 'phone' ? 'phone' : body?.matchBy === 'email' || body?.matchBy === undefined ? 'email' : undefined;
  if (!matchBy) return fail(400, 'INVALID_REQUEST', 'matchBy must be "email" or "phone"');
  if (matchBy === 'phone' && !deps.phoneNumberEnabled()) {
    return fail(400, 'PHONE_NOT_ENABLED', 'matchBy "phone" requires the phoneNumber auth plugin (auth.plugins.phoneNumber)');
  }
  // Reachability by email is LIVE delivery (see the dep's doc), so on a
  // deployment whose mail does not leave, `auto` hands email rows a one-time
  // password and `invite` is refused below.
  const emailInviteOk = deps.emailServiceAvailable();
  const smsInviteOk = deps.smsInviteAvailable();
  if (policy === 'invite' && !emailInviteOk && !smsInviteOk) {
    // Reject up front — otherwise N accounts get created whose invitations
    // all fail (and outside dev we refuse to log the reset links). With at
    // least one channel wired, per-row validation covers the rest.
    return fail(400, 'EMAIL_SERVICE_REQUIRED', 'The invite policy needs an email service that delivers (or SMS delivery for phone-only rows), and this deployment has neither: a wired email service that only logs, or whose isConfigured() is false or missing, does not deliver. Use the "auto" policy (one-time passwords where mail is not delivered) or the "temporary" policy, or configure a mail transport that delivers.');
  }
  if (body?.async === true) {
    // Async jobs are a persistence surface — they can't carry temporary
    // passwords (red line), and the invite flow at job scale needs the shared
    // job worker. Tracked as a follow-up; batches of ≤500 cover the V2 need.
    return fail(400, 'ASYNC_NOT_SUPPORTED', `Async identity import is not supported yet — split the file into batches of at most ${IMPORT_USERS_MAX_ROWS} rows.`);
  }

  const engine = deps.getDataEngine();
  if (!engine) return fail(503, 'SERVICE_UNAVAILABLE', 'Data engine unavailable');

  // [#22800] The ONE object-declaration reader this import holds, handed to
  // both halves that read declarations: the parser, which reads `sys_user`'s
  // fields (so lookup cells become references at all), and the run protocol
  // below, through which `runImport`'s reference resolution asks each lookup
  // TARGET its declared exposure (`servesReferenceTarget`, #22739). One
  // binding, so the two can never disagree: whenever a cell is a reference,
  // its target is judged. "Reads run under the system identity" is no
  // exemption from that decision, which takes no caller.
  const metaReader: Pick<ImportProtocolLike, 'getMetaItem'> =
    deps.getMetaItem ? { getMetaItem: deps.getMetaItem } : {};

  // ── Payload parsing (shared generic-import parser) ───────────────────
  const prep = await prepareImportRequest(
    {
      ...body,
      writeMode: mode,
      matchFields: [matchBy === 'phone' ? 'phone_number' : 'email'],
      runAutomations: false,
      // Identity semantics: a row whose match key is blank must never
      // fall through to "create a second account" on upsert.
      skipBlankMatchKey: true,
    },
    {
      p: metaReader,
      objectName: 'sys_user',
      maxRows: IMPORT_USERS_MAX_ROWS,
    },
  );
  if (!prep.ok) return fail(prep.status, prep.code, prep.error);
  const prepared: PreparedImport = prep.prepared;

  // ── Identity pre-validation (runs for dryRun too) ────────────────────
  const phoneEnabled = deps.phoneNumberEnabled();
  const results: IdentityImportRowResult[] = new Array(prepared.rows.length);
  const validRows: Array<Record<string, any>> = [];
  const validIndex: number[] = [];
  // Per-row delivery plan, keyed by identity so createData (which sees a
  // coerced COPY of the row, not the original object) can look it up. `auto`
  // decides each row here; every other policy resolves the same plan for all.
  const planByKey = new Map<string, RowPlan>();
  // [#18028] The manager cell each row named, and that row's own identity —
  // both indexed by ORIGINAL row number, which is what the second pass walks.
  // `undefined` in `managerWanted` means the row named nobody.
  const managerWanted: Array<ManagerKeyRef | 'unreadable' | undefined> = new Array(prepared.rows.length);
  const rowIdentities: Array<RowIdentity | undefined> = new Array(prepared.rows.length);
  // [#33113] The positions each row named, by ORIGINAL row number. `undefined`
  // means the row named none; `'unreadable'` that the cell was not a list.
  const positionsWanted: Array<string[] | 'unreadable' | undefined> = new Array(prepared.rows.length);
  // [#42798] The fields an installed package adds, saved after the rows land.
  const added = addedFieldsPass(engine, deps.logger);
  // [#44077] The business unit each row named. A package's field of that name
  // keeps the column.
  const businessUnits = businessUnitPass(
    engine,
    deps.logger,
    added.fields.has(BUSINESS_UNIT_COLUMN) ? undefined : BUSINESS_UNIT_COLUMN,
  );
  for (let i = 0; i < prepared.rows.length; i++) {
    const row = { ...prepared.rows[i] };
    // [#18028] Read the manager cell and STRIP it before anything else sees the
    // row: it holds an identity key, so leaving it in place would hand a lookup
    // column an email address. The second pass owns it from here.
    const wanted = resolveManagerKey(row[MANAGER_COLUMN], phoneEnabled);
    delete row[MANAGER_COLUMN];
    // [#33113] The positions cell likewise: it is no `sys_user` field, and the
    // second pass owns it.
    const positionList = readNameList(row[POSITIONS_COLUMN], POSITIONS_COLUMN);
    delete row[POSITIONS_COLUMN];
    // [#44077] And the business unit cell.
    businessUnits.take(i, row, prepared.nullValues);
    const identity = resolveRowIdentity(row, { policy, phoneEnabled, emailInviteOk, smsInviteOk });
    if (identity.invalid) {
      results[i] = { row: i + 1, ok: false, action: 'failed', code: identity.invalid.code, error: identity.invalid.error };
      continue;
    }
    // Canonicalize the identity columns for coercion + match lookups.
    delete row.phoneNumber; delete row.phone;
    if (identity.email) row.email = identity.email; else delete row.email;
    if (identity.phone) row.phone_number = identity.phone; else delete row.phone_number;
    if (identity.plan) planByKey.set(identityKey(identity.email, identity.phone), identity.plan);
    if (wanted !== 'absent') managerWanted[i] = wanted;
    if (typeof positionList === 'string') positionsWanted[i] = 'unreadable';
    else if (positionList.length > 0) positionsWanted[i] = positionList;
    rowIdentities[i] = identity;
    validRows.push(row);
    validIndex.push(i);
  }

  // A dry insert meets no better-auth duplicate refusal, so it reads the
  // match keys a user already holds (see admin-import-users-existing.ts).
  // A phone number is read too when the rows match by email: the insert
  // refuses a number another user signs in with (see `createData`).
  if (prepared.dryRun && mode === 'insert') {
    for (const field of matchBy === 'phone' ? ['phone_number'] as const : ['email', 'phone_number'] as const) {
      await refuseExistingUsersOnDryRun({ engine, context: SYSTEM_CTX, field, validRows, validIndex, results });
    }
  }

  // ── Identity write protocol (the part generic import must NOT do) ────
  const temporaryPasswords = new Map<string, string>(); // record id → temp password
  const inviteTargets = new Map<string, { channel: 'email' | 'sms'; email: string; phone?: string }>();
  const authApi = await deps.getAuthApi();
  if (typeof authApi.createUser !== 'function') {
    return fail(501, 'NOT_IMPLEMENTED', 'The better-auth admin plugin is not enabled (auth.plugins.admin)');
  }
  // [#25932] The deployment's length range sizes every temporary password this
  // batch mints, read before any row is written, as create-user reads it.
  let temporaryLength: number;
  try {
    temporaryLength = temporaryPasswordLength((await deps.getAuthContext()).password.config);
  } catch (error) {
    return mapAuthApiError(error, 'import-users failed', deps.logger);
  }

  // ADR-0093 D3 amendment (ruling on #34535, option B) — the multi-org join of
  // the administrator's current organization, settled before any row is
  // written, by create-user's own settlement: no current organization ⇒ the
  // whole import is refused, as one creation is.
  if (!prepared.dryRun) await deps.sessionHolds?.();
  const settled = await settleCurrentOrganizationJoin({ ...deps, getAuthApi: async () => authApi });
  if (settled && 'status' in settled) return settled;
  const join: CurrentOrganizationJoin | undefined = settled;
  const joinDeps = { getDataEngine: () => engine, ...(deps.logger ? { logger: deps.logger } : {}) };
  /**
   * Run one row's write and, in multi-org mode, its join as ONE unit of work.
   * A refused join throws out of the unit, which rolls the row's write back,
   * and is rethrown as the row's error: the vendor's code, the sentence that
   * says what did not happen. `seam` is the unit to run in: the join's, or for
   * an inserted row with a phone number the host's grant seam (see `createData`).
   */
  const inRowUnit = async <T,>(
    account: 'created' | 'existing',
    write: () => Promise<T>,
    userIdOf: (written: T) => string,
    seam: AdminCreateGrantSeam | undefined = join?.seam,
  ): Promise<T> => {
    if (!seam) return write();
    try {
      return await seam.runAtomically(async () => {
        const written = await write();
        if (join) {
          await joinCurrentOrganization(joinDeps, join.addMember, userIdOf(written), join.organizationId, account);
        }
        return written;
      });
    } catch (error) {
      if (!(error instanceof CreationRefused)) throw error;
      const refusal = error.result.body.error;
      throw Object.assign(new Error(refusal?.message ?? error.message), {
        code: refusal?.code ?? 'INTERNAL_ERROR',
        status: error.result.status,
      });
    }
  };

  // [#33113] What the position assignments need, read once per request. A
  // host that cannot judge a grant, or a caller whose own access does not
  // resolve, does NOT refuse the import: the users land exactly as they did
  // before this column existed, and each named position is reported refused
  // on its row with the reason's code (see the second pass). Not read on a
  // dry run, which assigns nothing. [#42798] The added fields are saved under
  // the same access, so a file that names one reads it as well, and [#44077] so
  // does a file that names a business unit.
  let actorAccess: ImportActorAccess | undefined;
  let grant: { engine: IdentityImportEngine; context: Record<string, unknown> } | undefined;
  let grantBlocked: { code: 'NOT_IMPLEMENTED' | 'PERMISSION_DENIED'; message: string } | undefined;
  if (
    !prepared.dryRun
    && (positionsWanted.some((w) => Array.isArray(w)) || businessUnits.wanted()
      || added.wanted(validRows, prepared.nullValues))
  ) {
    const seam = deps.createGrant;
    const context = seam ? await seam.resolveActorContext() : undefined;
    if (!seam) {
      grantBlocked = {
        code: 'NOT_IMPLEMENTED',
        message: 'This server cannot assign positions while importing users, so this row\'s positions were not '
          + 'assigned. The user landed; assign the positions on their record.',
      };
    } else if (!context) {
      grantBlocked = {
        code: 'PERMISSION_DENIED',
        message: 'Your own access could not be resolved, so this row\'s positions could not be judged and were '
          + 'not assigned. The user landed; assign the positions on their record.',
      };
    } else {
      grant = { engine, context };
    }
    actorAccess = grant ? { context: grant.context } : { code: grantBlocked!.code };
  }

  const protocol: ImportProtocolLike = {
    // [#22800] The declaration reader the parser was handed above. With it,
    // a lookup cell's target is asked its exposure for `list` before any
    // `findData` matches the cell; a target that refuses answers as one the
    // caller cannot read (`reference_not_found`), as for every other
    // `runImport` caller.
    ...metaReader,

    // [#16638] findExisting path: the CANONICAL QueryAST against sys_user.
    // `runImport` hands this handle a `FindDataRequest`, and the `QuerySchema`
    // that request declares carries `where` / `limit` — it declares neither
    // `$filter` nor `$top`. Those two are wire-only spellings the protocol
    // normalizer folds for a caller off the HTTP door; this protocol is
    // hand-written and never passes through that normalizer, so it must read
    // the canonical keys itself.
    //
    // Two dialects would be the lenient `??` alias Prime Directive #12 forbids,
    // and the default is not a harmless belt either: a `where` that falls back
    // to `{}` stops constraining anything, so the duplicate probe matches rows
    // it was given no key for and the upsert updates the WRONG user. One
    // dialect, read straight — a request that arrives without a `query` is a
    // caller defect and is refused loudly, not softened into match-everything.
    //
    // [#17422] The parameter is deliberately UNANNOTATED: `ImportProtocolLike`
    // types it, and an explicit annotation here would win over that contextual
    // type and opt this implementor back out of the contract (the runner's own
    // docblock says so). `FindDataRequest` declares `query` OPTIONAL, so the
    // contract makes this file write its refusal down instead of leaving it as
    // an incidental TypeError from a property read on `undefined`.
    // ⛔ Not `args.query ?? {}` and ⛔ not `args.query?.where`: both spell
    // match-everything, which is the exact regression this protocol's history
    // is about.
    async findData(args) {
      const query = args.query;
      if (!query) {
        throw Object.assign(
          new Error('import-users: findData was called without a query — refusing to match every user'),
          { code: 'INVALID_REQUEST' },
        );
      }
      const where = query.where;
      const limit = query.limit;
      return engine.find(args.object, { where, limit, context: SYSTEM_CTX } as any);
    },

    // One better-auth create per row — hashing + credential sys_account.
    // Deliberately NO createManyData: there is no safe bulk primitive for
    // identities, and scrypt dominates the cost anyway.
    async createData(args) {
      const data: Record<string, any> = args?.data ?? {};
      const email: string = typeof data.email === 'string' && data.email.length > 0
        ? data.email
        : generatePlaceholderEmail(); // phone-only rows (none/temporary, or invite via SMS)
      const placeholder = !(typeof data.email === 'string' && data.email.length > 0);
      const phone: string | undefined = typeof data.phone_number === 'string' && data.phone_number.length > 0 ? data.phone_number : undefined;
      const name: string = typeof data.name === 'string' && data.name.trim().length > 0
        ? data.name.trim()
        : placeholder ? (phone as string) : email.split('@')[0];
      const role: string | undefined = typeof data.role === 'string' && data.role.length > 0 ? data.role : undefined;

      // The per-row plan was resolved in pre-validation (`auto` decides per
      // row; other policies resolve the same plan for all). Key by the row's
      // REAL email (placeholder is only minted here) or its phone.
      const plan: RowPlan =
        planByKey.get(identityKey(placeholder ? undefined : email, phone))
        // Defensive: valid rows always seed a plan. Mirror the request policy.
        ?? (policy === 'none'
          ? { kind: 'none' }
          : policy === 'invite'
            ? { kind: 'invite', channel: placeholder ? 'sms' : 'email' }
            : { kind: 'temporary' });

      // Only the temporary path sets a password. Invite / none create
      // credential-less accounts (better-auth: omitted password → no
      // credential record); the credential is minted later by the user via
      // set-initial-password / the reset flow, which creates it on demand.
      const password = plan.kind === 'temporary' ? generateTemporaryPassword(temporaryLength) : undefined;

      // A phone number is a sign-in identifier: one another user already signs
      // in with refuses this row, before its account exists, as create-user
      // refuses it. better-auth's create does not store the number (see
      // `sign-in-phone-number.ts`), so the engine writes it once the account
      // exists, inside the row's unit of work where the host offers one.
      if (phone && await signInPhoneNumberHeld(engine, phone)) {
        throw Object.assign(new Error(PHONE_HELD_MESSAGE), { code: USER_ALREADY_EXISTS, field: 'phone_number' });
      }
      const unit = join?.seam ?? (phone ? deps.createGrant : undefined);

      // The account, its phone number and, in multi-org mode, its membership:
      // one unit of work, so a refused join or a number that cannot be stored
      // leaves no account behind (see "Current organization").
      const id = await inRowUnit('created', async () => {
        await deps.sessionHolds?.();
        const created = await authApi.createUser({
          body: {
            email,
            name,
            ...(password ? { password } : {}),
            ...(role ? { role } : {}),
          },
        }).catch((error: unknown) => { throw asDuplicateUserRefusal(error); });
        const userId = created?.user?.id != null ? String(created.user.id) : undefined;
        if (!userId) throw Object.assign(new Error('better-auth returned no user id'), { code: 'CREATE_FAILED' });
        if (phone) {
          try {
            await storeSignInPhoneNumber(engine, userId, phone);
          } catch (cause) {
            deps.logger?.warn(
              `[AuthPlugin] import-users: the phone number for user ${userId} was not stored: ${
                (cause as Error)?.message ?? cause
              }`,
            );
            throw Object.assign(
              new Error(unit
                ? 'The phone number could not be stored, so no user was created for this row.'
                : 'The user was created, but the phone number could not be stored. Add it on the user, or remove '
                  + 'the user and import the row again.'),
              { code: 'INTERNAL_ERROR', field: 'phone_number' },
            );
          }
        }
        return userId;
      }, (userId) => userId, unit);

      // Recorded only once the row's unit committed: a row whose join was
      // refused carries no temporary password and is sent no invitation.
      if (plan.kind === 'temporary') {
        temporaryPasswords.set(id, password as string);
        try {
          await engine.update('sys_user', { id, must_change_password: true }, { context: SYSTEM_CTX } as any);
          deps.noteMustChangePasswordIssued();
        } catch (e) {
          deps.logger?.warn(`[AuthPlugin] import-users: failed to stamp must_change_password for ${id}: ${(e as Error)?.message ?? e}`);
        }
      } else if (plan.kind === 'invite') {
        inviteTargets.set(id, { channel: plan.channel, email, ...(phone ? { phone } : {}) });
      }
      // `none`: nothing else to do — identity only.
      added.keep(id, args.data);
      return { id };
    },

    // Upsert updates touch PROFILE fields only — never email, never anything
    // credential- or system-managed. An empty filtered patch writes nothing.
    // In multi-org mode the matched user joins the current organization in the
    // same unit of work as its update (see "Current organization").
    async updateData(args) {
      const patch: Record<string, any> = {};
      for (const [k, v] of Object.entries(args?.data ?? {})) {
        if (UPDATE_ALLOWED_FIELDS.has(k) && v !== undefined && v !== null && v !== '') patch[k] = v;
      }
      const id = String(args.id);
      await inRowUnit('existing', async () => {
        if (Object.keys(patch).length > 0) {
          await engine.update('sys_user', { id: args.id, ...patch }, { context: SYSTEM_CTX } as any);
        }
        return id;
      }, (userId) => userId);
      added.keep(id, args.data);
      return { id: args.id };
    },
  };

  // ── Run the shared row engine over the valid rows ─────────────────────
  const summary = await runImport({
    p: protocol,
    objectName: 'sys_user',
    rows: validRows,
    metaMap: prepared.metaMap,
    writeMode: prepared.writeMode,
    matchFields: prepared.matchFields,
    dryRun: prepared.dryRun,
    runAutomations: false,
    trimWhitespace: prepared.trimWhitespace,
    nullValues: prepared.nullValues,
    createMissingOptions: false,
    skipBlankMatchKey: true,
    captureUndo: false, // undo = bulk-deleting users; deliberately unsupported
  });

  // Re-map engine results onto the original row numbering.
  let preErrors = 0;
  for (const r of results) if (r) preErrors++;
  for (let j = 0; j < summary.results.length; j++) {
    const original = validIndex[j];
    const r = summary.results[j];
    results[original] = { ...r, row: original + 1 };
  }

  // ── Post-write phases (skipped on dryRun) ─────────────────────────────
  const delivery = { emailInvite: 0, smsInvite: 0, temporary: 0 };
  // [#23598] Created rows whose invitation did not go out — each is reported
  // on its row ({@link noteInvitationFailure}) and counted in `summary.errors`.
  let invitationFailures = 0;
  // [#18028] How the second pass went. Declared out here so the summary
  // reports the same three keys on a dry run — where the pass does not run —
  // as it does on a real one.
  const managerLinks = { linked: 0, unresolved: 0, refused: 0 };
  // [#33113] The position pass's split, counted per named position — reported
  // on a dry run too, as zeros, like the manager split.
  const positionLinks = { assigned: 0, alreadyAssigned: 0, unresolved: 0, refused: 0 };
  if (!prepared.dryRun) {
    // [#23343] Resolved once, on the first email invitation, for the whole batch.
    let inviter: AccountInvitationMarker['inviter'] | undefined | null = null;
    // One pass over every created row — each is in exactly one of the two
    // maps (or neither, for `none` and updated rows). This single loop serves
    // every policy AND `auto`, where invite and temporary rows interleave in
    // one batch (#3236). Invited rows get a set-your-password message — the
    // `auth.account_invitation` email for real-email rows (#23343: a
    // better-auth reset link, sent under this import's marker), an invitation SMS for
    // phone-only rows (#2780; the SMS carries no credential — the user
    // requests their own OTP at first sign-in). Temporary rows get the
    // generated password attached to the response body ONLY.
    //
    // [#23598] A row is reported delivered only on a delivery that answered
    // success. Every failure — a send that threw or answered `failed`, or one
    // nobody confirmed — is stamped by `noteInvitationFailure` and counted.
    for (const r of results) {
      if (!r || r.action !== 'created' || !r.id) continue;
      const invite = inviteTargets.get(r.id);
      if (invite) {
        if (invite.channel === 'sms') {
          if (!invite.phone) continue; // defensive — SMS rows carry a phone
          try {
            // `sendPhoneInviteSms` throws on a transport that answers `failed`.
            await deps.sendInviteSms(invite.phone);
            r.delivery = 'sms';
            delivery.smsInvite++;
          } catch (e) {
            noteInvitationFailure(r, 'INVITE_SMS_FAILED', `User created, but the invitation SMS failed: ${failureReason(e)}`);
            invitationFailures++;
          }
        } else {
          // [#23152] The link lands on the Console's set-password page only
          // when the request names it; see `consoleResetPasswordUrl`.
          const requestReset = () => authApi.requestPasswordReset({
            body: deps.consoleResetPasswordUrl
              ? { email: invite.email, redirectTo: deps.consoleResetPasswordUrl() }
              : { email: invite.email },
          });
          // [#23343] better-auth hands the link only to `sendResetPassword`,
          // so the invitation copy is chosen THERE; the marker makes the one
          // reset this row asks for an account invitation from this admin.
          if (inviter === null) {
            inviter = await resolveImportInviter(engine, actor, deps.logger);
            if (!inviter) {
              deps.logger?.warn(
                `[AuthPlugin] import-users: the importing administrator ${actor.id} has no email address, `
                  + 'so this batch\'s invited rows receive the password-reset email instead of the '
                  + 'account invitation (which names its inviter).',
              );
            }
          }
          // [#23598] better-auth catches what the send throws and answers
          // `{ status: true }` regardless, so the outcome is read off the
          // receipt `sendResetPassword` settles, never off this call. The call
          // itself can still throw BEFORE any send (a refused `redirectTo`, a
          // reset that is not enabled, a failed token write): that is a
          // failed invitation too. See `account-invitation-marker.ts`.
          let sent: ImportResetDelivery;
          try {
            ({ delivery: sent } = await runImportPasswordReset(
              { email: invite.email, ...(inviter ? { inviter } : {}) },
              requestReset,
            ));
          } catch (e) {
            sent = { status: 'failed', reason: failureReason(e) };
          }
          if (sent.status === 'accepted') {
            r.delivery = 'email';
            delivery.emailInvite++;
          } else {
            noteInvitationFailure(
              r,
              'INVITE_EMAIL_FAILED',
              sent.status === 'failed'
                ? `User created, but the invitation email failed: ${sent.reason.slice(0, 200)}`
                : 'User created, but the invitation email failed: its delivery was never confirmed — the '
                  + 'password-reset request answered without the email service accepting the message.',
            );
            invitationFailures++;
          }
        }
        continue;
      }
      const tempPassword = temporaryPasswords.get(r.id);
      if (tempPassword !== undefined) {
        r.temporaryPassword = tempPassword;
        r.delivery = 'temporary';
        delivery.temporary++;
      }
    }

    // ── Second pass — the manager links (#18028, ruling row 7) ──────────
    // It runs HERE, after `runImport` has returned, and that is the whole
    // point: a manager named in row 40 may be created by row 90, so every row
    // in the batch has to exist before any key is resolved. A resolve inside
    // `createData` would refuse exactly that input, and would happen to work
    // only on a file whose rows were already topologically ordered.
    if (managerWanted.some((w) => w !== undefined)) {
      // This batch's landed rows, indexed under BOTH spellings a manager cell
      // may name them by — a row carrying an email AND a phone is reachable
      // through either. `identityKey`'s `e:` / `p:` prefixes keep the two
      // namespaces from colliding.
      const idByKey = new Map<string, string>();
      for (let i = 0; i < results.length; i++) {
        const r = results[i];
        const ident = rowIdentities[i];
        if (!r || !r.id || !ident) continue;
        if (r.action !== 'created' && r.action !== 'updated') continue;
        if (ident.email) idByKey.set(identityKey(ident.email, undefined), r.id);
        if (ident.phone) idByKey.set(identityKey(undefined, ident.phone), r.id);
      }

      // A manager who is NOT in this file is still a valid manager — an org
      // chart is grown one batch at a time. Memoized per key: a file where 200
      // rows report to the same person is the ordinary case, not the exotic one.
      const fromTree = new Map<string, string | null>();
      const managerDeps: SetUserManagerDeps = {
        getDataEngine: () => engine,
        ...(deps.logger ? { logger: deps.logger } : {}),
      };

      for (let i = 0; i < results.length; i++) {
        const wanted = managerWanted[i];
        if (wanted === undefined) continue;
        const r = results[i];
        // A row that failed its own write has no id to hang a link on. Its
        // failure is already reported; the manager cell adds nothing.
        if (!r || !r.id || (r.action !== 'created' && r.action !== 'updated')) continue;

        if (wanted === 'unreadable') {
          noteManagerFailure(
            r,
            'unresolved',
            `The ${MANAGER_COLUMN} cell is neither an email address nor a phone number this deployment `
              + 'can read, so it names no identity. This row landed; only its manager link did not.',
          );
          managerLinks.unresolved++;
          continue;
        }

        let managerId = idByKey.get(wanted.key) ?? null;
        if (!managerId) {
          if (!fromTree.has(wanted.key)) {
            try {
              const where = wanted.email ? { email: wanted.email } : { phone_number: wanted.phone };
              const found = await engine.find('sys_user', {
                where, fields: ['id'], limit: 1, context: SYSTEM_CTX,
              });
              const hit = Array.isArray(found) ? found[0] : undefined;
              fromTree.set(wanted.key, hit?.id != null ? String(hit.id) : null);
            } catch (e) {
              // A read that FAILED is not the fact "no such user", and it must
              // not be spelled like one silently. The row is reported as
              // unresolved either way — the link genuinely was not written —
              // and the reason it could not be answered is said once, here.
              fromTree.set(wanted.key, null);
              deps.logger?.warn(
                `[AuthPlugin] import-users: the sys_user lookup for manager key '${wanted.key}' FAILED, so `
                  + 'that row is reported as an unresolved manager rather than a refused one. The user '
                  + 'itself was created. Remedy: restore read access to sys_user and re-run the manager '
                  + `link for the affected rows. Cause: ${(e as Error)?.message ?? e}`,
              );
            }
          }
          managerId = fromTree.get(wanted.key) ?? null;
        }

        if (!managerId) {
          noteManagerFailure(
            r,
            'unresolved',
            `No user matches this row's ${MANAGER_COLUMN} key, in this import or already in the `
              + 'directory, so the manager link was not written. The rest of this row landed.',
          );
          managerLinks.unresolved++;
          continue;
        }

        // ⛔ The five refusals are NOT re-derived here. `applyUserManagerLink`
        // is the same derivation `POST /admin/set-user-manager` runs, and its
        // refusal — status, code and the `reason` discriminator — is reported
        // as it came back.
        let refusal: SetUserManagerRefusal | null;
        try {
          refusal = await applyUserManagerLink(managerDeps, r.id, managerId);
        } catch (e) {
          // Every identity in this batch is ALREADY written by now. An engine
          // fault while linking them must not turn a 200 that created N users
          // into a 500 reporting none of them — that is exactly the
          // whole-import failure the ruling refuses. Per row, and loudly.
          noteManagerFailure(
            r,
            'unresolved',
            `The manager link could not be written: ${(e as Error)?.message ?? String(e)}. `
              + 'This row itself landed.',
          );
          managerLinks.unresolved++;
          continue;
        }
        if (refusal) {
          noteManagerFailure(r, refusal.reason, refusal.message);
          managerLinks.refused++;
          continue;
        }
        r.manager = 'linked';
        managerLinks.linked++;
      }
    }

    // ── Second pass — the business units (#44077) ────────────────────────
    // Before the positions, which are held in the unit the row names.
    await businessUnits.place(results, actorAccess, join?.organizationId, (i) => Array.isArray(positionsWanted[i]));

    // ── Second pass — the position assignments (#33113, ruling 6920428750) ──
    // After `runImport`, beside the manager pass: every row of the batch exists,
    // so each assignment names a real user id.
    for (let i = 0; i < results.length; i++) {
      const wanted = positionsWanted[i];
      if (wanted === undefined) continue;
      const r = results[i];
      // A row that failed its own write has nothing to assign to; its failure
      // is already reported.
      if (!r || !r.id || (r.action !== 'created' && r.action !== 'updated')) continue;
      if (wanted === 'unreadable') {
        r.positions = 'unreadable';
        if (r.error === undefined) {
          r.error = `The ${POSITIONS_COLUMN} cell is not a list of position names, so no position was assigned. `
            + 'This row landed; only its positions did not.';
        }
        positionLinks.unresolved++;
        continue;
      }
      // Exactly one of `grant` / `grantBlocked` is set here (read above).
      if (grantBlocked) {
        const blocked = grantBlocked;
        r.positions = wanted.map((position) => ({ position, outcome: 'refused' as const, code: blocked.code }));
        positionLinks.refused += wanted.length;
        if (r.error === undefined) r.error = blocked.message;
        continue;
      }
      const unit = businessUnits.unitOf(i);
      const outcomes = await assignRowPositions(
        grant!, r.id, wanted, unit, join?.organizationId, businessUnits.nameOf, deps.logger,
      );
      r.positions = outcomes;
      const failed: string[] = [];
      const oldKey: string[] = [];
      const oldKeyEnded: string[] = [];
      const noUnit: string[] = [];
      const ended: string[] = [];
      const notStarted: string[] = [];
      const laterStep: string[] = [];
      for (const o of outcomes) {
        if (o.outcome === 'assigned') {
          positionLinks.assigned++;
          if (o.cause === 'later_step_failed') laterStep.push(o.position);
        } else if (o.outcome === 'already_assigned') {
          positionLinks.alreadyAssigned++;
          if (o.cause === 'position_assignment_not_started') notStarted.push(o.position);
          else if (unit && !o.businessUnit) noUnit.push(o.position);
        } else if (o.outcome === 'unresolved') {
          positionLinks.unresolved++;
          failed.push(o.position);
        } else {
          positionLinks.refused++;
          // [#46339] One held with no unit is named here only when it has ended: otherwise it is `already_assigned`.
          (o.outcome === 'held_elsewhere' ? (o.businessUnit ? oldKey : oldKeyEnded)
            : o.cause === 'position_assignment_ended' ? ended : failed).push(o.position);
        }
      }
      if (r.error === undefined) {
        const notes: string[] = [];
        if (failed.length > 0) {
          notes.push(`${failed.length === 1 ? 'Position' : 'Positions'} ${failed.join(', ')} could not be assigned `
            + '(see rows[].positions for each reason). This row landed; only those assignments did not.');
        }
        // [#45334] Refused by the old key; [#44077] held already, with no unit.
        if (oldKey.length > 0) {
          notes.push(`${oldKey.join(', ')}: not added in the business unit this row names, because the user has `
            + `an assignment of it in another one (see rows[].positions for where). ${OLD_KEY_REMEDY}`);
        }
        if (oldKeyEnded.length > 0) {
          notes.push(`${oldKeyEnded.join(', ')}: not added in the business unit this row names, because the user has `
            + `an assignment of it with no business unit, which has ended. ${OLD_KEY_REMEDY}`);
        }
        if (noUnit.length > 0) {
          notes.push(`${noUnit.join(', ')}: already held, with no business unit, so nothing was added in the one this `
            + 'row names. The import does not change a position a user holds.');
        }
        // [#46339] An assignment outside its dates, and one stored before a later step failed.
        if (ended.length > 0) {
          notes.push(`${ended.join(', ')}: the user held this before, and that assignment has ended, so nothing was `
            + 'added. To give it again, clear its Valid Until date or move it to a later day.');
        }
        if (notStarted.length > 0) {
          notes.push(`${notStarted.join(', ')}: already assigned, but that assignment has not started: its Valid From `
            + 'date is still to come. Nothing was added.');
        }
        if (laterStep.length > 0) {
          notes.push(`${laterStep.join(', ')}: assigned, and the user holds it, but a later step failed (see `
            + 'rows[].positions for its code). Whatever that step does was not done.');
        }
        if (notes.length > 0) r.error = notes.join(' ');
      }
    }

    // ── Second pass — the fields an installed package adds (#42798) ──────
    await added.save(results, actorAccess);

    // Run-level audit. Best-effort; NO password material.
    //
    // Corrected rationale (#4940): this used to read "better-auth writes
    // bypass the ObjectQL hooks that plugin-audit subscribes to" — the stale
    // claim #4802 refuted (`AuthManagerOptions.databaseHooks` carries the
    // hop-by-hop correction). The hooks DO fire for the adapter's writes, and
    // each imported `sys_user` gets plugin-audit's own per-row `create` row;
    // this loop writes no explicit per-row row at all.
    //
    // What survives is a complement, not a duplicate. plugin-audit's
    // `actionFor` maps afterInsert/Update/Delete → create/update/delete and
    // nothing else, so `action: 'import'` with `record_id: null` is a shape
    // its writer structurally cannot emit — and it answers what no per-row
    // ledger can: who ran which import, and what the run did overall (totals,
    // policy, and the per-channel delivery split). It is still best-effort
    // because plugin-audit is OPTIONAL: with it uninstalled there is no
    // `sys_audit_log` table, and an import must not fail over its own audit.
    // Both facts are pinned in
    // `packages/qa/dogfood/test/admin-identity-audit-trail.dogfood.test.ts`.
    //
    // [#12981] "Best-effort" was doing two jobs and only one of them was
    // right. plugin-audit UNINSTALLED means no `sys_audit_log` object, so
    // nothing ever claimed the run would be audited — a declared skip, taken
    // silently by the probe below. A REFUSED write is the other thing
    // entirely, and it was wearing the same `catch`.
    const auditRegistered = !engine.getSchema || Boolean(engine.getSchema('sys_audit_log'));
    if (auditRegistered) {
      try {
        await engine.insert('sys_audit_log', {
          action: 'import',
          user_id: actor.id,
          actor: actor.id,
          object_name: 'sys_user',
          metadata: JSON.stringify({
            event: 'user.import_run',
            mode, matchBy, passwordPolicy: policy,
            total: prepared.rows.length,
            created: summary.created, updated: summary.updated,
            skipped: summary.skipped, errors: summary.errors + preErrors + invitationFailures,
            // How `auto` (and the fixed policies) split the batch across channels.
            delivery,
            // [#18028] And how the second pass's manager links went — a run
            // that linked nobody because every key was unresolved is the shape
            // an operator most needs to find later.
            manager: managerLinks,
            // [#33113] And the position assignments.
            positions: positionLinks,
            // [#44077] And the business units.
            businessUnits: businessUnits.counts,
            // [#42798] And the package-added fields.
            addedFields: added.counts,
            // [#34535] The organization a multi-org run joined its rows to.
            ...(join ? { organizationId: join.organizationId } : {}),
          }),
        }, { context: SYSTEM_CTX } as any);
      } catch (e) {
        // [#12981] An import must not fail over its own audit — control flow is
        // unchanged and the run still answers 200 with its summary. It must not
        // be SILENT either. `sys_audit_log` is registered (checked above), so
        // this is a refused write, and the run-level row is the ONLY record of
        // it: plugin-audit's `actionFor` maps afterInsert/Update/Delete to
        // create/update/delete and nothing else, so `action: 'import'` with a
        // null `record_id` is a shape its writer structurally cannot emit. The
        // per-row `create` rows survive, which is what makes this dangerous —
        // the trail looks populated while WHO ran the import, under WHICH
        // policy, and WHAT the run did overall is simply gone.
        deps.logger?.warn(
          `[AuthPlugin] the run-level sys_audit_log row for this user import was NOT written — `
            + `the import itself SUCCEEDED (created ${summary.created}, updated ${summary.updated}, `
            + `skipped ${summary.skipped}) and the endpoint answers 200, so nothing looks wrong. `
            + 'plugin-audit is installed (sys_audit_log is registered), so this is a REFUSED '
            + "write, not an absent plugin. plugin-audit's per-row create rows still landed, so "
            + 'the audit trail LOOKS complete while the only record of who ran this import, under '
            + 'which password policy, and what it did in aggregate is absent. Nothing retries it '
            + 'and no later boot reconstructs it. Remedy: restore write access to sys_audit_log '
            + `(permissions, driver connectivity) before the next import. Cause: ${
              (e as Error)?.message ?? e
            }`,
        );
      }
    }
  }

  // [#23598] A created row whose invitation failed counts here too: it is not
  // `ok` (see `noteInvitationFailure`), and `errors` agrees with the rows. It
  // is ALSO in `created` — the account exists — so `created + updated +
  // skipped + errors` exceeds `total` by exactly those rows.
  const errors = summary.errors + preErrors + invitationFailures;
  return {
    status: 200,
    body: {
      success: true,
      data: {
        summary: {
          total: prepared.rows.length,
          created: summary.created,
          updated: summary.updated,
          skipped: summary.skipped,
          errors,
          dryRun: prepared.dryRun,
          passwordPolicy: policy,
          // Per-channel split of the created rows — the value of `auto`: how
          // many rows were invited vs. fell back to a temporary password.
          // [#23598] Only deliveries that answered success: a failed
          // invitation is in `errors`, never in a channel's count.
          delivery,
          // [#18028] The second pass's split. `unresolved` and `refused` are
          // both per-row failures on rows that otherwise LANDED, so they are
          // reported here rather than folded into `errors`, which would make
          // `created` and `errors` disagree about the same row. (A failed
          // invitation IS folded in: the invitation was the row's ask, so the
          // row is not `ok` — see `errors` above. A manager link is not.)
          manager: managerLinks,
          // [#33113] Per named position; like `manager`, failures on rows that
          // landed are reported here and on the row, not folded into `errors`.
          positions: positionLinks,
          // [#44077] Per row that named a business unit, on the same terms.
          businessUnits: businessUnits.counts,
          // [#42798] Per added field, zeros on a dry run like the two above;
          // and the columns that held a value nothing took.
          addedFields: added.counts,
          ignoredColumns: ignoredColumns({
            rows: prepared.rows, results, addedFields: added.fields, matchBy, nullValues: prepared.nullValues,
          }),
          mode,
          matchBy,
        },
        rows: results,
      },
    },
  };
}
