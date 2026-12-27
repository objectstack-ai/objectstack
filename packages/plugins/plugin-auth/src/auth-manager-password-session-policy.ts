// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25224 cut 3] The password, auth-gate and session policy of `AuthManager`
 * (ADR-0069) — the complexity rule (D1), the password-history ring and the
 * `password_changed_at` stamp (D3), the per-user gate posture and the two
 * caches that keep its cheap check honest, the administrator's unlock (D2),
 * and the idle, absolute and concurrent session limits (D4) — moved out of
 * `auth-manager.ts` whole.
 *
 * A MOVE, not a redesign. Each function below is the body of the
 * `AuthManager` method of the same name as it stood, re-indented one level
 * and otherwise unedited: the same reads and writes, the same refusal with
 * the same code, the same revocations, failing open exactly where they did.
 *
 * ## How the moved bodies reach the class
 *
 * The shape #23050 set for `rest-server.ts` (its `data-action-routes.ts`
 * header carries the full reasoning), `auth-manager-actor-guards.ts` and
 * `auth-manager-sign-in-lockout.ts` follow, applied per method. The class
 * keeps every method — the published `dist/*.d.ts` lists each one's name,
 * docblock and position — and each body is one literal of exactly the
 * {@link PasswordSessionPolicyHost} members that method reads, plus a
 * `.call`. The methods are no longer `async`: each returns the moved
 * function's own promise, so a caller awaits the same promise the body
 * settles, with no extra wrapper. A method is handed over as a closure that
 * calls it on the manager at call time, so a test double or spy set on the
 * manager is still the one the body reaches — `parseHashes` and the two
 * cache refreshes included, which bodies here ask through the manager rather
 * than calling the function here directly.
 *
 * `config` goes as a GETTER: the class reassigns it after construction
 * (`setBaseUrl` and `applyConfigPatch`), and the bodies read it after an
 * `await`, so a value copied when the method was called could part from the
 * field the body used to read. The four cache fields (`_orgMfaCache`,
 * `_orgMfaRefreshing`, `_mustChangeCache`, `_mustChangeRefreshing`) go as
 * a getter, and as a get/set pair where the body assigns them: the cache
 * refreshes write them from a background task that settles after the method
 * returned, and the class's `isAuthGateActive` and
 * `noteMustChangePasswordIssued` read and write the same fields, so every
 * read and every write lands on the manager's own field, never on a copy.
 *
 * Nothing re-exports this module, so the published surface does not move.
 */

import type { AuthManager } from './auth-manager.js';
import type { AuthGate } from '@objectstack/core';
import { authSystemWriteContext } from './auth-actor-attribution.js';
import { recoverInternalFieldsForSystemRead } from './internal-field-readback.js';
import { effectiveMfaLevel, effectiveSessionLimits } from './organization-access-policy.js';

/**
 * The `AuthManager` members the functions below read — every one of them, and
 * no other; each function's `this` is the `Pick` of the members IT reads. Each
 * is typed AS the class member (an indexed access on the class), so a change
 * to a member's signature on the class is a change here too, and naming a
 * member the class does not have is a compile error. See the module header for
 * why `config` and the four cache fields are accessors.
 */
export interface PasswordSessionPolicyHost {
  readonly config: AuthManager['config'];
  _mustChangeCache: AuthManager['_mustChangeCache'];
  _mustChangeRefreshing: AuthManager['_mustChangeRefreshing'];
  _orgMfaCache: AuthManager['_orgMfaCache'];
  _orgMfaRefreshing: AuthManager['_orgMfaRefreshing'];
  anyOrganizationRequiresMfa: AuthManager['anyOrganizationRequiresMfa'];
  getDataEngine: AuthManager['getDataEngine'];
  getOrganizationAccessPolicy: AuthManager['getOrganizationAccessPolicy'];
  isOrganizationAdministrator: AuthManager['isOrganizationAdministrator'];
  judgeSessionScoping: AuthManager['judgeSessionScoping'];
  isTwoFactorEnabled: AuthManager['isTwoFactorEnabled'];
  logDurabilityDegradation: AuthManager['logDurabilityDegradation'];
  noteMfaRequirementWithoutEnrollment: AuthManager['noteMfaRequirementWithoutEnrollment'];
  parseHashes: AuthManager['parseHashes'];
  refreshMustChangeCacheIfStale: AuthManager['refreshMustChangeCacheIfStale'];
  refreshOrgMfaCacheIfStale: AuthManager['refreshOrgMfaCacheIfStale'];
  resolveActor: AuthManager['resolveActor'];
  cachedSessionControlsRow: AuthManager['cachedSessionControlsRow'];
}

/**
 * The MFA grace period in force, in whole days (ADR-0069 D3): the configured
 * `mfaGracePeriodDays` (the `auth.mfa_grace_period_days` setting), 7 when
 * unset, never below 0. The one reading of it: the gate's clock below and the
 * organization MFA guard's save notice (`AuthManager#getMfaGracePeriodDays`)
 * both ask here, so the number a saver is told is the number the gate holds to.
 */
export function resolveMfaGracePeriodDays(config: { mfaGracePeriodDays?: number }): number {
  return Math.max(0, Math.floor(Number(config.mfaGracePeriodDays ?? 7)));
}

/**
 * `details.cause` of the class-mix refusal. `PASSWORD_POLICY_VIOLATION` is
 * shared with the development seed password's refusal
 * (`DEV_SEED_PASSWORD_CAUSE`), so a client tells the two apart by the cause,
 * never by the English message.
 */
export const PASSWORD_COMPLEXITY_CAUSE = 'password_complexity';

/** The body of `AuthManager#assertPasswordComplexity`; the method's docblock there is its contract. */
export async function assertPasswordComplexity(this: Pick<PasswordSessionPolicyHost, 'config'>, password: string): Promise<void> {
  if (!this.config.passwordRequireComplexity) return;
  const min = Math.min(4, Math.max(1, Math.floor(Number(this.config.passwordMinClasses) || 3)));
  const classes =
    (/[a-z]/.test(password) ? 1 : 0) +
    (/[A-Z]/.test(password) ? 1 : 0) +
    (/[0-9]/.test(password) ? 1 : 0) +
    (/[^A-Za-z0-9]/.test(password) ? 1 : 0);
  if (classes < min) {
    const { APIError } = await import('better-auth/api');
    throw new APIError('BAD_REQUEST', {
      message:
        `Password must include at least ${min} of: uppercase, lowercase, ` +
        'digit, symbol.',
      code: 'PASSWORD_POLICY_VIOLATION',
      details: { cause: PASSWORD_COMPLEXITY_CAUSE },
    });
  }
}

/** The body of `AuthManager#refreshMustChangeCacheIfStale`; the method's docblock there is its contract. */
export function refreshMustChangeCacheIfStale(this: Pick<PasswordSessionPolicyHost, '_mustChangeCache' | '_mustChangeRefreshing' | 'getDataEngine'>): void {
  if (this._mustChangeRefreshing) return;
  if (Date.now() - this._mustChangeCache.at < 60_000) return;
  const engine = this.getDataEngine();
  if (!engine) return;
  this._mustChangeRefreshing = true;
  void (async () => {
    try {
      const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] };
      const n = await engine.count('sys_user', {
        where: { must_change_password: true }, context: SYSTEM_CTX,
      });
      this._mustChangeCache = { value: typeof n === 'number' && n > 0, at: Date.now() };
    } catch {
      // leave the prior value; try again after the TTL
    } finally {
      this._mustChangeRefreshing = false;
    }
  })();
}

/** The body of `AuthManager#refreshOrgMfaCacheIfStale`; the method's docblock there is its contract. */
export function refreshOrgMfaCacheIfStale(this: Pick<PasswordSessionPolicyHost, '_orgMfaCache' | '_orgMfaRefreshing' | 'anyOrganizationRequiresMfa' | 'config'>): void {
  // [ADR-0069 TL;DR 6] An organization can only strengthen the deployment's
  // level, so at `everyone` there is nothing an organization adds.
  if ((this.config.mfaRequirement ?? 'off') === 'everyone') return;
  if (this._orgMfaRefreshing) return;
  if (Date.now() - this._orgMfaCache.at < 60_000) return;
  this._orgMfaRefreshing = true;
  void (async () => {
    try {
      const value = await this.anyOrganizationRequiresMfa();
      this._orgMfaCache = { value: value === true, at: Date.now() };
    } catch {
      // leave the prior value; try again after the TTL
    } finally {
      this._orgMfaRefreshing = false;
    }
  })();
}

/** The body of `AuthManager#resolveUserAuthGates`; the method's docblock there is its contract. */
export async function resolveUserAuthGates(
  this: Pick<PasswordSessionPolicyHost, '_mustChangeCache' | '_orgMfaCache' | 'config' | 'getDataEngine' | 'getOrganizationAccessPolicy' | 'isOrganizationAdministrator' | 'isTwoFactorEnabled' | 'noteMfaRequirementWithoutEnrollment' | 'refreshMustChangeCacheIfStale' | 'refreshOrgMfaCacheIfStale'>,
  userId: string,
  options: { organizationId?: string } = {},
): Promise<AuthGate[]> {
  // The two lazily-refreshed caches below are kept warm by `isAuthGateActive()`
  // on the session path; a key seam may ask without that probe running first,
  // so this computation refreshes them itself (each is a no-op inside its TTL).
  this.refreshOrgMfaCacheIfStale();
  this.refreshMustChangeCacheIfStale();
  const activeOrgId = options.organizationId;
  const expiryDays = Math.floor(Number(this.config.passwordExpiryDays) || 0);
  // [ADR-0069 D3, ruling 「可以，按三档做（推荐）」] The deployment's level is
  // the floor; the session's organization may only strengthen it.
  const deploymentLevel = this.config.mfaRequirement ?? 'off';
  const orgMaybeRequires = deploymentLevel !== 'everyone' && !!activeOrgId && this._orgMfaCache.value;
  // #2766 V1 — an admin-issued must-change-password flag activates the gate
  // even with every config feature off (per-user state, cached like org MFA).
  const mustChangeMaybe = this._mustChangeCache.value;
  if (expiryDays <= 0 && deploymentLevel === 'off' && !orgMaybeRequires && !mustChangeMaybe) {
    return []; // no gate feature active
  }
  const engine = this.getDataEngine();
  if (!engine || !userId) return [];
  const gates: AuthGate[] = [];
  try {
    const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] };
    const u = await engine.findOne('sys_user', {
      where: { id: userId },
      fields: ['password_changed_at', 'two_factor_enabled', 'mfa_required_at', 'must_change_password'],
      context: SYSTEM_CTX,
    });

    // The level in force: the stronger of the deployment's and the active
    // organization's own (`organization-access-policy.ts`).
    const level = orgMaybeRequires
      ? effectiveMfaLevel({ mfaRequirement: deploymentLevel }, await this.getOrganizationAccessPolicy(activeOrgId))
      : deploymentLevel;

    // ── Admin-issued force change (#2766 V1) ──────────────────────────
    // [#23287, ruling C′ item 2] Its OWN code now, scope `credential`: it
    // used to reuse `PASSWORD_EXPIRED`, which made an administrator's reset
    // indistinguishable from natural expiry on the wire. The administrator's
    // act carries an explicit revocation switch instead
    // (`runAdminSetUserPassword`, `revokeSessionsAndKeys`).
    if (u?.must_change_password === true || u?.must_change_password === 1) {
      gates.push({
        code: 'PASSWORD_RESET_REQUIRED',
        message: 'You must change your password before continuing.',
      });
    }

    // ── Password expiry ───────────────────────────────────────────────
    if (expiryDays > 0) {
      const changed = u?.password_changed_at;
      // Null = never expires (existing accounts on upgrade) until next change.
      if (changed && Date.now() - new Date(changed).getTime() > expiryDays * 86_400_000) {
        gates.push({
          code: 'PASSWORD_EXPIRED',
          message: 'Your password has expired. Please change it to continue.',
        });
      }
    }

    // ── Enforced MFA ──────────────────────────────────────────────────
    // A user without TOTP enrolled is blocked once their grace window
    // elapses. The clock (`mfa_required_at`) starts the first time we see
    // them required-but-unenrolled (stamped lazily, best-effort).
    //
    // [#30201] Only while they CAN enroll. The twoFactor plugin's
    // `/two-factor/*` endpoints are the one enrollment path; with the plugin
    // off, a hold here answers `MFA_REQUIRED` to a user whose remediation
    // endpoint does not exist, which locks every member of the organization
    // out, the owner included, behind the very gate that guards Setup. So an
    // unenrollable requirement is not enforced (no hold, and no grace clock
    // started: the window opens when enrollment does) and is reported once.
    // The `require_mfa` write guard refuses a new requirement in that state
    // (`organization-mfa-enrollment-guard.ts`); this covers rows stored before
    // it, and an `OS_AUTH_TWO_FACTOR=false` pin under the global setting.
    const unenrolled = !(u?.two_factor_enabled === true || u?.two_factor_enabled === 1);
    // `administrators` holds ADR-0090 D12's three kinds and lets everyone else
    // through; asked only for an unenrolled user, the one it can hold.
    const mfaRequired =
      level === 'everyone' || (level === 'administrators' && unenrolled && (await this.isOrganizationAdministrator(userId, activeOrgId)));
    if (mfaRequired && unenrolled && !this.isTwoFactorEnabled()) {
      this.noteMfaRequirementWithoutEnrollment();
    } else if (mfaRequired && unenrolled) {
      const graceDays = resolveMfaGracePeriodDays(this.config);
      let requiredAt = u?.mfa_required_at;
      if (!requiredAt) {
        requiredAt = new Date();
        // Best-effort: start the grace clock; never block on the write.
        engine
          .update('sys_user', { id: userId, mfa_required_at: requiredAt }, { context: SYSTEM_CTX } as any)
          .catch(() => undefined);
      }
      const elapsedMs = Date.now() - new Date(requiredAt).getTime();
      if (elapsedMs > graceDays * 86_400_000) {
        gates.push({
          code: 'MFA_REQUIRED',
          message:
            'Multi-factor authentication is required. Please set up an authenticator app to continue.',
        });
      }
    }
  } catch {
    return []; // fail-open
  }
  return gates;
}

/** The body of `AuthManager#stampPasswordChangedAt`; the method's docblock there is its contract. */
export async function stampPasswordChangedAt(this: Pick<PasswordSessionPolicyHost, 'getDataEngine' | 'logDurabilityDegradation'>, userId: string): Promise<void> {
  const engine = this.getDataEngine();
  if (!engine || !userId) return;
  try {
    const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] };
    // The stamp is credited to the account's own holder when this request's
    // session names them (a `/change-password`, impersonation included):
    // the attribution seam's answer, attribution only, so the write still
    // authorizes as the system. A request whose session names nobody, or
    // somebody else (a token-carrying `/reset-password` sent beside another
    // account's cookie), stays the system's: the holder of that session did
    // not change this account's password.
    const attribution = await authSystemWriteContext();
    const context = attribution.attributedUserId === userId ? { ...SYSTEM_CTX, ...attribution } : SYSTEM_CTX;
    // #2766 V1 — a completed password change also satisfies any pending
    // admin-issued force-change flag, so clear it in the same write.
    await engine.update(
      'sys_user',
      { id: userId, password_changed_at: new Date(), must_change_password: false },
      { context } as any,
    );
  } catch (e) {
    // Never break a valid password change — the new password IS set.
    // [#12981] But this write carries two live flags, not just an audit stamp.
    this.logDurabilityDegradation(
      'AuthManager: password_changed_at / must_change_password were NOT written after a '
        + 'successful password change — the new password works, so the user sees nothing wrong. '
        + 'Two things are now stale: any admin-issued force-change flag stays SET, so '
        + 'this user is told to change their password again on the next sign-in even though they '
        + 'just did; and the password-age policy (ADR-0069 D1) keeps reading the OLD timestamp, '
        + 'so a rotation deadline is computed from a password that no longer exists. Remedy: '
        + 'make the sys_user update land; the next successful change re-stamps both.',
      e,
      { object: 'sys_user', fields: ['password_changed_at', 'must_change_password'] },
    );
  }
}

/** The body of `AuthManager#parseHashes`; the method's docblock there is its contract. */
export function parseHashes(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((h): h is string => typeof h === 'string' && !!h) : [];
  } catch {
    return [];
  }
}

/** The body of `AuthManager#resolvePasswordChangeUserId`; the method's docblock there is its contract. */
export async function resolvePasswordChangeUserId(this: Pick<PasswordSessionPolicyHost, 'resolveActor'>, ctx: any): Promise<string | undefined> {
  if (ctx?.path === '/change-password') {
    return (await this.resolveActor(ctx))?.userId;
  }
  if (ctx?.path === '/reset-password') {
    const token = typeof ctx?.body?.token === 'string' ? ctx.body.token : '';
    if (!token) return undefined;
    try {
      const v: any = await ctx.context.internalAdapter.findVerificationValue(`reset-password:${token}`);
      const raw = v?.value;
      if (!raw) return undefined;
      if (typeof raw === 'string') {
        const t = raw.trim();
        if (t.startsWith('{') || t.startsWith('"')) {
          try {
            const o = JSON.parse(t);
            return (typeof o === 'string' ? o : o?.userId) ?? undefined;
          } catch {
            return t;
          }
        }
        return t;
      }
      return raw?.userId ?? undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/**
 * The refusal a forced password change answers when the new password is the
 * one the administrator issued. The code is `PASSWORD_REUSE` — the condition
 * IS reuse of the current password — and the message names the case the user
 * is in, which the history ring's generic message does not.
 */
export const FORCED_ROTATION_REUSE_MESSAGE =
  'Choose a new password that is different from your temporary password.';

/**
 * Is an administrator's forced password change (`sys_user.must_change_password`,
 * issued by the admin create-user, set-user-password and import-users doors)
 * outstanding for `userId`? Read as the system; the column is `readonly`, not
 * `internal`, so the row carries it. Fails open (false) on a lookup error, as
 * every read in `assertPasswordNotReused` does, but never silently: the
 * failure is reported through the host's durability-degradation channel (the
 * one `stampPasswordChangedAt` reports its write through), because the
 * request then looks normal while a security control did not run.
 */
async function isForcedRotationPending(
  host: Pick<PasswordSessionPolicyHost, 'logDurabilityDegradation'>,
  engine: any,
  userId: string,
  context: unknown,
): Promise<boolean> {
  try {
    const u = await engine.findOne('sys_user', {
      where: { id: userId },
      fields: ['must_change_password'],
      context,
    });
    return u?.must_change_password === true || u?.must_change_password === 1;
  } catch (e) {
    host.logDurabilityDegradation(
      'AuthManager: the sys_user forced-change flag (must_change_password) could NOT be read '
        + 'for a password change or reset — the request goes on as though no forced change were '
        + 'outstanding, so the check that a forced change moves the user to a new password did not '
        + 'run for it, and nothing else looks wrong. Remedy: make the sys_user read succeed; the '
        + 'next change or reset reads the flag again.',
      e,
      { object: 'sys_user', fields: ['must_change_password'] },
    );
    return false;
  }
}

/** The body of `AuthManager#assertPasswordNotReused`; the method's docblock there is its contract. */
export async function assertPasswordNotReused(
  this: Pick<PasswordSessionPolicyHost, 'config' | 'getDataEngine' | 'logDurabilityDegradation' | 'parseHashes'>,
  userId: string,
  candidate: string,
  verify?: (data: { password: string; hash: string }) => Promise<boolean>,
  currentPassword?: string,
): Promise<string | undefined> {
  const count = Math.floor(Number(this.config.passwordHistoryCount) || 0);
  if (typeof verify !== 'function') return undefined;
  const engine = this.getDataEngine();
  if (!engine) return undefined;
  const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] };
  // A forced change exists to move the user OFF a password the administrator
  // knows, so while it is outstanding the current password is refused as the
  // new one whatever `passwordHistoryCount` says (0, the default, included).
  // Every door that clears the flag (`stampPasswordChangedAt`, from the
  // after-hook on `/change-password` and `/reset-password`) passes through
  // here first.
  const forced = await isForcedRotationPending(this, engine, userId, SYSTEM_CTX);
  if (count <= 0 && !forced) return undefined;
  let account: any;
  try {
    account = await engine.findOne('sys_account', {
      where: { user_id: userId, provider_id: 'credential' },
      fields: ['id', 'password', 'previous_password_hashes'],
      context: SYSTEM_CTX,
    });
    // [commit d6e80b28b] Both columns are `internal: true`, so the engine's read path
    // omits them from the row above — with no `isSystem` carve-out and in
    // spite of the explicit projection (#7728's design). Recover them
    // through the privileged accessor, or `compareList` below is empty and
    // this control silently passes every reused password.
    await recoverInternalFieldsForSystemRead(
      engine as never,
      'sys_account',
      account,
      ['password', 'previous_password_hashes'],
    );
  } catch {
    return undefined; // fail-open on lookup error
  }
  if (!account?.id) return undefined;
  const currentHash = typeof account.password === 'string' ? account.password : '';
  const matches = async (password: string, hash: string) => {
    try { return await verify({ password, hash }); } catch { return false; }
  };
  // `/change-password` carries the caller's claim of the current password, and
  // better-auth confirms that claim only AFTER this hook. Every reuse refusal
  // below — the forced change's and the history ring's — is given only once
  // the current password is confirmed; an unconfirmed claim is left to the
  // endpoint's own refusal (`INVALID_PASSWORD`). `/reset-password` carries no
  // claim (`currentPassword` undefined): its token is the caller's authority.
  const claimHolds = currentPassword === undefined
    || (!!currentHash && await matches(currentPassword, currentHash));
  if (!claimHolds) return undefined;
  if (forced && currentHash && await matches(candidate, currentHash)) {
    const { APIError } = await import('better-auth/api');
    throw new APIError('BAD_REQUEST', {
      message: FORCED_ROTATION_REUSE_MESSAGE,
      code: 'PASSWORD_REUSE',
    });
  }
  if (count <= 0) return undefined;
  const compareList = [currentHash, ...this.parseHashes(account.previous_password_hashes)].filter(Boolean);
  for (const h of compareList) {
    if (await matches(candidate, h)) {
      const { APIError } = await import('better-auth/api');
      throw new APIError('BAD_REQUEST', {
        message: `For security you can't reuse one of your last ${count} passwords. Please choose a different one.`,
        code: 'PASSWORD_REUSE',
      });
    }
  }
  return currentHash;
}

/** The body of `AuthManager#recordPasswordHistory`; the method's docblock there is its contract. */
export async function recordPasswordHistory(this: Pick<PasswordSessionPolicyHost, 'config' | 'getDataEngine' | 'logDurabilityDegradation' | 'parseHashes'>, userId: string, oldHash: string): Promise<void> {
  const count = Math.floor(Number(this.config.passwordHistoryCount) || 0);
  if (count <= 0 || !oldHash) return;
  const engine = this.getDataEngine();
  if (!engine) return;
  try {
    const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] };
    const account = await engine.findOne('sys_account', {
      where: { user_id: userId, provider_id: 'credential' },
      fields: ['id', 'previous_password_hashes'],
      context: SYSTEM_CTX,
    });
    if (!account?.id) return;
    // [commit d6e80b28b] As above — the flagged column is omitted from the read, so
    // recover it before extending the ring. Without this the ring is rebuilt
    // from an empty history on every change and never grows past one entry.
    await recoverInternalFieldsForSystemRead(
      engine as never,
      'sys_account',
      account,
      ['previous_password_hashes'],
    );
    const prev = this.parseHashes(account.previous_password_hashes);
    const next = [oldHash, ...prev.filter((h) => h !== oldHash)].slice(0, count);
    await engine.update(
      'sys_account',
      { id: account.id, previous_password_hashes: JSON.stringify(next) },
      { context: SYSTEM_CTX } as any,
    );
  } catch (e) {
    // Never break a valid password change. [#12981] But a reuse ring that
    // silently stops growing is a security control that stops enforcing.
    this.logDurabilityDegradation(
      'AuthManager: the password-history ring was NOT extended after a successful password '
        + 'change — the change itself succeeded, so nothing looks wrong. The password just '
        + 'replaced was never recorded, so `passwordHistoryCount` (ADR-0069 D1) will NOT refuse '
        + 'it on the next change: the deployment advertises "you cannot reuse your last N '
        + 'passwords" and, for this identity, does not enforce it. Remedy: make the sys_account '
        + 'update land — check the write permission on `previous_password_hashes` and driver '
        + 'connectivity. The ring is rebuilt from stored history, so it recovers on the next '
        + 'change that lands; the passwords skipped in between stay reusable.',
      e,
      { object: 'sys_account', field: 'previous_password_hashes', ringSize: count },
    );
  }
}

/** The body of `AuthManager#unlockUser`; the method's docblock there is its contract. */
export async function unlockUser(this: Pick<PasswordSessionPolicyHost, 'getDataEngine' | 'logDurabilityDegradation'>, userId: string): Promise<boolean> {
  const engine = this.getDataEngine();
  if (!engine || !userId) return false;
  const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] };
  const u = await engine.findOne('sys_user', {
    where: { id: userId }, fields: ['id'], context: SYSTEM_CTX,
  });
  if (!u?.id) return false;
  await engine.update(
    'sys_user',
    { id: userId, failed_login_count: 0, locked_until: null },
    { context: SYSTEM_CTX } as any,
  );
  // Best-effort and deliberately after the primary write: a user with no
  // enrolment (or an environment where 2FA was never switched on) must still
  // get a successful unlock, and the password-stage clear is the part the
  // admin asked for.
  try {
    const enrolments = await engine.find('sys_two_factor', {
      where: { user_id: String(userId) }, fields: ['id'], context: SYSTEM_CTX,
    });
    for (const row of (enrolments ?? []) as Array<{ id?: string }>) {
      if (!row?.id) continue;
      await engine.update(
        'sys_two_factor',
        { id: row.id, failed_verification_count: 0, locked_until: null },
        { context: SYSTEM_CTX } as any,
      );
    }
  } catch (e) {
    // Never turn a successful password-stage unlock into a failure — this
    // method still returns true, because the password stage IS cleared.
    // [#12981] That `true` is exactly why the silence had to go: it is the
    // admin's whole answer, and it was covering a half-completed unlock.
    this.logDurabilityDegradation(
      'AuthManager: the SECOND-FACTOR half of an admin unlock was NOT cleared — the '
        + 'password-stage counters were reset and this unlock reports SUCCESS to the admin, so '
        + 'the console shows the account unlocked. `sys_two_factor.failed_verification_count` / '
        + '`locked_until` are untouched, so a user locked at the second factor stays locked and '
        + 'must wait out the duration with no admin escape hatch at all. Remedy: make the '
        + 'sys_two_factor update land, then run Unlock again; it is idempotent.',
      e,
      { object: 'sys_two_factor', userId },
    );
  }
  return true;
}

/**
 * [#25343] The `last_activity_at` heartbeat's throttle: at most one write per
 * session per minute, and — when no session limit is configured — at most one
 * `sys_session` read per session per minute as well.
 */
const SESSION_HEARTBEAT_INTERVAL_MS = 60_000;
/**
 * [#25343] The most sessions one {@link SessionHeartbeatMemo} remembers. An
 * entry is worth keeping for one {@link SESSION_HEARTBEAT_INTERVAL_MS} only,
 * so the cap is a bound on memory, not on correctness: an evicted session is
 * read once more, exactly as if the memo had expired.
 */
export const SESSION_HEARTBEAT_MEMO_MAX = 10_000;

/**
 * [#25343] Per-process, per-session memo of "this session's row was read less
 * than a minute ago" (since #42465: a read was STARTED less than a minute ago,
 * so requests arriving together share it), consulted only when neither the idle nor the absolute
 * limit is configured (ADR-0069 D4). There the read exists only to feed the
 * heartbeat, which writes at most once a minute, so a read inside that minute
 * cannot lead to a write and is skipped. With a limit on, every request still
 * reads: enforcement needs the row's current state, and the memo is not asked.
 *
 * Bounded least-recently-noted: a `Map` keeps insertion order, `note` moves
 * the session to the end, and the oldest entry — the stalest — is dropped
 * past {@link SESSION_HEARTBEAT_MEMO_MAX}.
 */
class SessionHeartbeatMemo {
  private readonly readAt = new Map<string, number>();

  isFresh(sessionId: string, now: number): boolean {
    const at = this.readAt.get(sessionId);
    return at !== undefined && now - at <= SESSION_HEARTBEAT_INTERVAL_MS;
  }

  note(sessionId: string, now: number): void {
    this.readAt.delete(sessionId);
    this.readAt.set(sessionId, now);
    if (this.readAt.size > SESSION_HEARTBEAT_MEMO_MAX) {
      const oldest = this.readAt.keys().next().value;
      if (oldest !== undefined) this.readAt.delete(oldest);
    }
  }

  /** Drop the session's note: what it stood for did not happen, so the next request does it. */
  forget(sessionId: string): void {
    this.readAt.delete(sessionId);
  }
}

/**
 * [#25343] One memo per data engine, held weakly: in a running process that
 * is the one engine the manager is wired to (so the memo is per-process), and
 * a second engine — another manager, a test double — never answers from the
 * first one's memo.
 */
const sessionHeartbeatMemos = new WeakMap<object, SessionHeartbeatMemo>();

/**
 * [#42465] Per engine, per session: "this process started a heartbeat write
 * less than a minute ago". Asked before every heartbeat write, whatever the
 * limits. Requests that arrive together after a pause each judge the session
 * on the same `last_activity_at` — the held row (ADR-0127 D7) is patched only
 * when the write lands, and with the read cache off each request read the row
 * before any write landed — so each of them used to write the heartbeat: N
 * writes of one instant where the throttle promises one. The first claims the
 * write before it awaits it; the others leave it to that one. A write that
 * fails drops its claim, so the next request writes again, as before.
 *
 * Only the WRITE is shared. Every request still judges the idle, absolute and
 * IP-list limits on the row before it reaches the heartbeat, and a revocation
 * is never claimed or skipped: it is a different write, and it lands on the
 * request that found the session over its limit.
 */
const sessionHeartbeatWriteClaims = new WeakMap<object, SessionHeartbeatMemo>();

function memoFor(memos: WeakMap<object, SessionHeartbeatMemo>, engine: object): SessionHeartbeatMemo {
  let memo = memos.get(engine);
  if (!memo) {
    memo = new SessionHeartbeatMemo();
    memos.set(engine, memo);
  }
  return memo;
}

function sessionHeartbeatMemoFor(engine: object): SessionHeartbeatMemo {
  return memoFor(sessionHeartbeatMemos, engine);
}

/** The body of `AuthManager#enforceSessionControls`; the method's docblock there is its contract. */
export async function enforceSessionControls(
  this: Pick<PasswordSessionPolicyHost, 'config' | 'getDataEngine' | 'getOrganizationAccessPolicy' | 'judgeSessionScoping' | 'logDurabilityDegradation'>
    & Partial<Pick<PasswordSessionPolicyHost, 'cachedSessionControlsRow'>>,
  sessionId: string | undefined,
  createdAtHint: unknown,
  organizationId?: string,
  door?: { address: string | undefined },
): Promise<void> {
  // [ADR-0069 TL;DR 6] The limits in force for this session: the shorter of
  // the deployment's and those of the organization it is scoped to.
  const organization = await this.getOrganizationAccessPolicy(organizationId);
  const limits = effectiveSessionLimits(this.config, organization);
  const idleMin = limits.idleMinutes;
  const absHrs = limits.absoluteHours;
  // [ADR-0069 TL;DR 6, D5] On a request through the HTTP auth door (`door`,
  // carrying the address that door established), the organization's own IP
  // list is judged again, so a session that roams outside a list — or that a
  // tightened list no longer admits — is ended in place like one past its
  // idle limit; the next request is anonymous, and a new sign-in from there
  // is refused at the scoping (`judgeSessionScoping`).
  const judgesAddress = !!door && !!organizationId && organization.allowedIpRanges.length > 0;
  // [#25343] Both limits off no longer returns here: `last_activity_at` is
  // "the last request on this session" on every deployment, not only where an
  // idle timeout reads it (ruling 6358844136, letter A). What both-off buys
  // instead is the memo below, so the added read is throttled like the write.
  const limitsOff = idleMin <= 0 && absHrs <= 0 && !judgesAddress;
  const engine = this.getDataEngine();
  if (!engine || !sessionId) return;
  const memo = limitsOff ? sessionHeartbeatMemoFor(engine) : undefined;
  const startedAt = Date.now();
  if (memo?.isFresh(sessionId, startedAt)) return;
  // [#42465] Noted before the read, not after it: requests that arrive
  // together share one read, as they share one write below. A read that fails
  // drops the note (the `catch` at the end), so the next request reads again.
  memo?.note(sessionId, startedAt);
  try {
    const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] };
    // [#42430] With the session read cache on, the row this request's own
    // session read holds is the row judged here (the heartbeat keeps its
    // `last_activity_at` current, and any other write evicts it); with it
    // off, or no entry served, the table is read exactly as before.
    const readRow = () => engine.findOne('sys_session', {
      where: { id: sessionId },
      fields: ['id', 'user_id', 'created_at', 'last_activity_at', 'revoked_at'],
      context: SYSTEM_CTX,
    });
    const held = this.cachedSessionControlsRow?.(sessionId);
    let srow = held ?? await readRow();
    const now = Date.now();
    if (!srow?.id || srow.revoked_at) return;
    let reason: string | undefined;
    if (judgesAddress && typeof srow.user_id === 'string'
      && (await this.judgeSessionScoping(srow.user_id, organizationId!, door!.address)) === 'refused') {
      reason = 'ip_not_allowed';
    }
    if (!reason && absHrs > 0) {
      const created = srow.created_at ?? createdAtHint;
      if (created && now - new Date(created as any).getTime() > absHrs * 3_600_000) reason = 'absolute_max';
    }
    if (!reason && idleMin > 0) {
      const idleOf = (row: any) => {
        const last = row.last_activity_at ?? row.created_at ?? createdAtHint;
        return !!last && now - new Date(last as any).getTime() > idleMin * 60_000;
      };
      if (idleOf(srow)) reason = 'idle_timeout';
      // [#42430] The held row's `last_activity_at` is only what THIS process's
      // heartbeat advanced; another instance serving the same session stamps
      // the store, not this copy. So an idle verdict reached on the held row is
      // confirmed on the store before it revokes anything.
      if (reason === 'idle_timeout' && held) {
        const fresh = await readRow();
        if (!fresh?.id || fresh.revoked_at) return;
        srow = fresh;
        if (!idleOf(fresh)) reason = undefined;
      }
    }
    if (reason) {
      // [#12981] The per-call `.catch` stays — a revocation must not turn the
      // request it rides on into a 500 — but it no longer swallows. This is
      // the sharpest write in the file: a refused revocation leaves a session
      // that IS over its limit fully live.
      await engine.update(
        'sys_session',
        { id: sessionId, expires_at: new Date(now - 1000), revoked_at: new Date(now), revoke_reason: reason },
        { context: SYSTEM_CTX } as any,
      ).catch((e: unknown) => this.logDurabilityDegradation(
        'AuthManager: a session that exceeded its configured limit was NOT revoked — the '
          + 'revocation write was refused and the request continues normally, so nothing looks '
          + 'wrong. The session row is unchanged, so better-auth will keep answering with it: '
          + 'the idle / absolute session limits (ADR-0069 D4) are configured and, for this '
          + 'session, not enforced. Remedy: make the sys_session update land — check the write '
          + 'permission on `expires_at` / `revoked_at` / `revoke_reason`. Enforcement is '
          + 're-attempted on this session\'s next request, so it recovers once the write can '
          + 'land; until then the session stays usable.',
        e,
        { object: 'sys_session', sessionId, reason },
      ));
      return;
    }
    // [#25343] The heartbeat runs on every deployment, idle timeout or not.
    const la = srow.last_activity_at ? new Date(srow.last_activity_at as any).getTime() : 0;
    // [#42465] Once per session per minute in this process: a write another
    // request started (and claimed) inside that minute is this one's too.
    const claims = memoFor(sessionHeartbeatWriteClaims, engine);
    if (now - la > SESSION_HEARTBEAT_INTERVAL_MS && !claims.isFresh(sessionId, now)) {
      claims.note(sessionId, now);
      await engine.update('sys_session', { id: sessionId, last_activity_at: new Date(now) }, { context: SYSTEM_CTX } as any)
        .catch((e: unknown) => {
          claims.forget(sessionId);
          this.logDurabilityDegradation(
            'AuthManager: the session activity heartbeat was NOT written — the request '
              + 'succeeds and the session stays live, so nothing looks wrong. '
              + '`last_activity_at` keeps its older value, so the idle-timeout clock (ADR-0069 '
              + 'D4) keeps measuring from that older instant and this session will be revoked '
              + 'as idle EARLIER than the configured window — an active user signed out '
              + 'mid-session for no visible reason. Remedy: make the sys_session update land; '
              + 'the heartbeat retries on the next request past the one-minute throttle.',
            e,
            { object: 'sys_session', sessionId, field: 'last_activity_at' },
          );
        });
    }
  } catch (e) {
    // [#42465] The read noted before it ran did not complete: the next request reads again.
    memo?.forget(sessionId);
    // Never break a request. [#12981] But a control that silently stops
    // running is a control the operator still believes is on.
    this.logDurabilityDegradation(
      limitsOff
        // [#25343] With no limit configured the read feeds only the heartbeat,
        // so that is what was lost — saying "limits not evaluated" would name
        // a control this deployment never turned on.
        ? 'AuthManager: the session activity heartbeat did not run — the request succeeds, so '
          + 'nothing looks wrong. `last_activity_at` was not advanced for this session, so the '
          + 'Sessions list shows an older Last Activity than the session really has. Remedy: '
          + 'this is the LOOKUP half failing (the sys_session read), so check driver '
          + 'connectivity and read permission on sys_session; the heartbeat re-runs on the '
          + 'next request.'
        : 'AuthManager: the per-request session controls did not run to completion — the request '
          + 'succeeds, so nothing looks wrong. Idle and absolute session limits (ADR-0069 D4) '
          + 'were not evaluated for this session, so a session past its limit is neither revoked '
          + 'nor reported by the branch above. Remedy: this is the LOOKUP half failing (the '
          + 'sys_session read), so check driver connectivity and read permission on sys_session; '
          + 'the controls re-run on the next request.',
      e,
      { object: 'sys_session', sessionId, idleMinutes: idleMin, absoluteHours: absHrs },
    );
  }
}

/** The body of `AuthManager#enforceConcurrentCap`; the method's docblock there is its contract. */
export async function enforceConcurrentCap(
  this: Pick<PasswordSessionPolicyHost, 'config' | 'getDataEngine' | 'getOrganizationAccessPolicy' | 'logDurabilityDegradation'>,
  userId: string,
  organizationId?: string,
  keepSessionId?: string,
): Promise<void> {
  // [ADR-0069 TL;DR 6] Two caps, each counting its own population
  // (`organization-access-policy.ts`, "The concurrent cap"):
  //  - the deployment's counts EVERY live session of the user, whatever
  //    organization each is scoped to — its meaning before organizations had
  //    caps, so the floor never loosens;
  //  - the organization's own counts only the user's sessions scoped to that
  //    organization, and ends only those — a strict organization never evicts
  //    another organization's sessions.
  // `keepSessionId` is the session this sweep runs for (the new one at sign-in,
  // the switching one at an active-organization switch): it counts as scoped
  // to `organizationId` and is kept, the oldest others are ended first.
  const deploymentCap = Math.max(0, Math.floor(Number(this.config.maxConcurrentSessions) || 0));
  const organizationCap = organizationId
    ? (await this.getOrganizationAccessPolicy(organizationId)).maxConcurrentSessions
    : 0;
  if ((deploymentCap <= 0 && organizationCap <= 0) || !userId) return;
  const engine = this.getDataEngine();
  if (!engine) return;
  try {
    const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] };
    // The whole set, the ended ones left out by the store: a cap counts every
    // live session, however long the account's history is.
    const rows = await engine.find('sys_session', {
      where: { user_id: userId, revoked_at: null },
      fields: ['id', 'created_at', 'expires_at', 'revoked_at', 'active_organization_id'],
      context: SYSTEM_CTX,
    });
    const now = Date.now();
    const keptFirst = (a: any, b: any) =>
      (b.id === keepSessionId ? 1 : 0) - (a.id === keepSessionId ? 1 : 0)
      || new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime();
    const live = (Array.isArray(rows) ? rows : [])
      .filter((sn: any) => !sn.revoked_at && (!sn.expires_at || new Date(sn.expires_at).getTime() > now))
      .sort(keptFirst);
    const over: any[] = deploymentCap > 0 ? live.slice(deploymentCap) : [];
    if (organizationCap > 0) {
      const ended = new Set(over.map((sn: any) => sn.id));
      const scoped = live.filter(
        (sn: any) => !ended.has(sn.id) && (sn.id === keepSessionId || sn.active_organization_id === organizationId),
      );
      over.push(...scoped.slice(organizationCap));
    }
    for (const sn of over) {
      // [#12981] Per-session `.catch` so one refused revocation does not
      // abandon the rest of the sweep — but it reports instead of swallowing.
      await engine.update(
        'sys_session',
        { id: sn.id, expires_at: new Date(now - 1000), revoked_at: new Date(now), revoke_reason: 'concurrent_cap' },
        { context: SYSTEM_CTX } as any,
      ).catch((e: unknown) => this.logDurabilityDegradation(
        'AuthManager: a session over the concurrent-session cap was NOT revoked — the sign-in '
          + 'that triggered the sweep succeeded, so nothing looks wrong. This older session '
          + 'stays live, so the account holds MORE simultaneous sessions than '
          + '`maxConcurrentSessions` (ADR-0069 D4) allows: the cap is configured and, for this '
          + 'session, not enforced. Remedy: make the sys_session update land; the sweep re-runs '
          + 'on this user\'s next sign-in and will try this row again.',
        e,
        { object: 'sys_session', sessionId: sn.id, cap: deploymentCap, organizationCap, organizationId, userId },
      ));
    }
  } catch (e) {
    // Never break a successful sign-in. [#12981] But a cap that silently
    // stops sweeping is a cap the operator still believes is on.
    this.logDurabilityDegradation(
      'AuthManager: the concurrent-session cap sweep did not run — the sign-in succeeded, so '
        + 'nothing looks wrong. Sessions beyond `maxConcurrentSessions` (ADR-0069 D4) were '
        + 'neither enumerated nor revoked, so the account can hold unbounded simultaneous '
        + 'sessions while this persists. Remedy: this is the sys_session LOOKUP half failing, '
        + 'so check driver connectivity and read permission on sys_session; the sweep re-runs '
        + 'on the next sign-in.',
      e,
      { object: 'sys_session', userId, cap: deploymentCap, organizationCap, organizationId },
    );
  }
}
