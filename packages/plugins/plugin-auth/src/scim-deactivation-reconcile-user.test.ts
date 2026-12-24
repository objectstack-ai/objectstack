// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 20 — spawns the real producer once per single-cause fixture: a pooled real better-sqlite3 engine and a fresh AuthManager per case, each case's SCIM provision, ban, re-activation, last-administrator and sign-in sequence its subject; a LOCAL reading, taken because no CI reading of the 60-case file could be read where it was measured (the Test Core shard log of a PR run holds it past the readable tail): 10.52 s, the slowest of four local runs of this file alone (vitest tests time, shared box), x 1.25, rounded up; the last CI reading, 10.3 s at 38 cases (scheduled run 41237094739), gives the same budget

/**
 * [#14360] SCIM `active: false` disables the account again — end to end,
 * through `@better-auth/scim` itself.
 *
 * ## The defect
 *
 * `@better-auth/scim` 1.6.x mapped a SCIM `active: false` onto the admin
 * plugin's `banned` column. 1.7.0 removed that write (the substring `ban`
 * occurs zero times in the installed 1.7.2 package) and replaced it with an
 * OPTIONAL host callback, `identity.reconcileUser`, followed by the vendor's
 * own `deleteUserSessions`. `plugin-auth` passed no `identity` member, so an
 * identity provider deactivating a user revoked sessions and wrote nothing:
 * `sys_user.banned` stayed false, and a user holding a local password signed
 * straight back in. `auth-manager.ts` now passes the callback and routes it
 * to the platform's own ban write (`user-ban-write.ts`).
 *
 * ## Why every case drives the vendor and none simulates the write
 *
 * `last-admin-guard.test.ts`'s `deprovision()` helper writes `banned: true`
 * through the adapter in the vendor's NAME — and it stayed green across the
 * very release that stopped the vendor writing it (triage on #14360: ⛔ do not
 * extend it). So every case below goes through `AuthManager.handleRequest()`
 * with a real SCIM bearer: the `scim({ identity: { reconcileUser } })` wiring
 * in `auth-manager.ts` is inside the system under test, and so are the
 * vendor's transaction, its session revocation and its error mapping.
 *
 * ## Backend
 *
 * A real `ObjectQL` over `@objectstack/driver-sql` + better-sqlite3
 * `:memory:` — the backend `credential-at-rest-posture.test.ts` already boots
 * SCIM on. The break-glass last-administrator guard (ADR-0135 D5.2) and the
 * ADR-0092 identity write guard are registered on the engine the way
 * `auth-plugin.ts` registers them at `kernel:ready`, so the refusal in (c) is
 * the production hook, not a stand-in.
 *
 * ## Faces
 *
 *  (a) `active: false` ⇒ `sys_user.banned`, sessions revoked, sign-in refused
 *      with the vendor's `BANNED_USER` (status AND code, never a bare throw).
 *  (b) `active: true` ⇒ unbanned, and the re-activation restores no local
 *      password from before it, one set while the user was deactivated
 *      included (access returns through SSO only); a password set after the
 *      re-activation signs in.
 *  (c) the last administrator: refused THROUGH SCIM as a 403 SCIM error, the
 *      account stays active — plus the positive control (a second
 *      administrator makes the same request succeed) that proves the guard
 *      was the thing refusing. Both SCIM lifecycle verbs are driven:
 *      `PATCH active: false` and `DELETE /Users/{id}`, which on 1.7.2
 *      reach the guard through the SAME `beforeUpdate` ban write.
 *  (d) negative controls: a PATCH that does not change `active` touches no
 *      ban column and revokes nothing; an administrator's ban survives an
 *      IdP attribute sync and an explicit `active: true`; a deactivation
 *      makes an administrator's EXPIRING ban permanent — paired with the
 *      positive control that the SAME expiry, with no deactivation, DOES
 *      re-admit, so what holds the refusal is the `ban_expires` clearing
 *      and not an expiry that never elapsed.
 *  (e) a host that declines the admin plugin beside SCIM is still refused at
 *      construction (#13816 — unchanged by this card).
 *  (f) `DELETE /Users/{id}` leaves the tombstoned account disabled (the
 *      vendor no longer deletes the better-auth user on 1.7.2).
 *  (g) `POST /Users` with `active: false` provisions the account disabled.
 *  (h) ADR-0135 D4: a SCIM-provisioned user reads `idp_provisioned` from its
 *      create (and from a tombstone re-link), so `admin/set-user-manager`
 *      refuses it as directory-owned; a local password still flips it to
 *      `env_native` and a later sync leaves that; the boot backfill marks a
 *      user provisioned before the mark existed, once. The mark fails closed
 *      on a create (the request fails and nothing persists) and never undoes
 *      a deprovision (a deactivation still bans when the mark is refused);
 *      `admin/set-user-password` on a cloud-managed environment refuses the
 *      SCIM user.
 *      And, under (d): a deactivation makes an administrator's EXPIRING ban
 *      permanent, so the vendor's auto-lift cannot re-admit a deactivated
 *      principal.
 *  (k) an account disabled by any door keeps nothing running in its name: an
 *      administrator's ban suspends the AI service accounts the person is
 *      accountable for (its own reason; an unban, or a timed ban's expiry,
 *      resumes none); register, set-owner and resume refuse an owner disabled
 *      by either door; and a directory deactivation or delete disables the
 *      OAuth applications the person registered and revokes the SCIM
 *      credentials they minted, saying so once at error, which a
 *      re-activation restores none of.
 *  (l) a deactivation, a DELETE and any later inactive write remove the
 *      user's local password (`scim-deactivation-password-removal.ts`) and
 *      nothing else; the re-activation that lifts the directory's ban
 *      removes any local password left before it lifts the ban, so it
 *      restores no credential from before it, whatever the deactivation left
 *      in place (seeded directly); an administrator's ban and unban, an
 *      `active: true` over an administrator's ban, an active write for a user
 *      who is not banned and a user with no password are controls that remove
 *      nothing; a refused last-administrator deactivation attempts no
 *      removal; a removal rolls back with a failed deactivation, one that
 *      cannot be written on a deactivation is reported once at `error`, and
 *      one that cannot be written on a re-activation fails it, the user
 *      staying deactivated; a removal is complete only on a re-read that
 *      finds no local password, a row read without an id counting as not
 *      removed; and each delete is the SCIM connection's write. Since the removal, the faces above that drive
 *      the vendor's ban refusal through a password sign-in set the password
 *      again after the deactivation, as an administrator would.
 *  (t) a deactivation and a DELETE delete the user's calendar links, in every
 *      organization, and a re-activation restores none; an administrator's ban
 *      is a control that leaves them; a delete that cannot land is reported
 *      once at `error`, and the next inactive write ends the link.
 */

import { describe, it, expect, afterEach, afterAll, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ADMIN_FULL_ACCESS } from '@objectstack/spec/identity';
import { runAdminBanUser, runAdminUnbanUser } from './admin-ban-endpoints.js';
import { AuthManager } from './auth-manager.js';
import { AuthPlugin } from './auth-plugin.js';
import type { PluginContext } from '@objectstack/core';
import { authIdentityObjects } from './manifest.js';
import { createTenancyService } from './tenancy-service.js';
import { mintScimConnectionCredential, verifyScimBearerToken } from './scim-connection-service.js';
import { registerLastAdminGuard, type LastAdminGuardEngine } from './last-admin-guard.js';
import { registerIdentityWriteGuard, registerManagedUpdateWhitelist } from './identity-write-guard.js';
import { SYS_USER_PROFILE_EDIT_FIELDS } from './sys-user-writable-fields.js';
import { SCIM_DEACTIVATION_BAN_REASON } from './user-ban-write.js';
import { MANAGED_EXTENSION_EDITABLE_FIELDS } from './managed-extension-fields.js';
import { registerApiKeyRestoreGuard } from './api-key-restore-guard.js';
import { registerServiceAccountRowGuard } from './service-account-identity.js';
import {
  runOneTimeServiceAccountTimedBanHeal,
  SERVICE_ACCOUNT_TIMED_BAN_HEAL_MIGRATION_ID,
} from './service-account-timed-ban-heal.js';
import {
  runOneTimeDisabledOwnerSweep,
  SERVICE_ACCOUNT_DISABLED_OWNER_SWEEP_MIGRATION_ID,
} from './service-account-disabled-owner-sweep.js';
import { SysMigration } from '@objectstack/platform-objects/system';
import { FORCED_RESET_REVOKE_REASON } from './forced-reset-revocation.js';
import { MEMBERSHIP_ENDED_REVOKE_REASON } from './membership-ended-session.js';
import { SCIM_DEACTIVATION_REVOKE_REASON } from './scim-deactivation-key-revocation.js';
import { SERVICE_ACCOUNT_OWNER_LEFT_REASON } from './service-account-owner-leaves.js';
import {
  runResumeServiceAccount,
  runSetServiceAccountOwner,
  runSuspendServiceAccount,
  SERVICE_ACCOUNT_SUSPENDED_REASON,
  type ServiceAccountLifecycleDeps,
} from './service-account-lifecycle.js';
import { runRegisterServiceAccount } from './service-account-doors.js';
import { runSetUserManager } from './admin-set-user-manager.js';
import { runAdminSetUserPassword } from './admin-user-endpoints.js';
import { CLOUD_MANAGED_REFUSAL_CODE, CLOUD_MANAGED_REFUSAL_STATUS } from './cloud-managed.js';
import { hashApiKey, resetCloudManagedForTesting, resolveApiKeyAdmission } from '@objectstack/core';
import { backfillScimProvisionedIdentitySource, type ScimIdentitySourceEngine } from './scim-identity-source.js';
import { bindTestSecurityCatalog } from './__tests__/security-catalog.testkit.js';
import { memoizeScrypt } from './__tests__/scrypt-memo.testkit.js';
import { sqliteEnginePool, type BootedSqliteEngine } from './__tests__/sqlite-engine-pool.testkit.js';
// [#23184] better-auth's first module load is paid HERE, at module load, and
// not inside the first clocked case: clocked windows measure behaviour, never
// loading (AGENTS.md, Build & Test). `AuthManager` reaches every vendor module
// through a lazy `await import()`, so without these lines the file's first case
// paid most of a second of vendor module evaluation. The list is what the
// SCIM + organization + admin managers below boot through; a module it misses
// is still loaded in the first case, as before. The module cache hands
// `AuthManager` these same instances, and this file changes no environment the
// vendor reads at load, so nothing a case runs is different.
import 'better-auth';
import 'better-auth/api';
import 'better-auth/db';
import 'better-auth/plugins';
import 'better-auth/plugins/admin';
import 'better-auth/plugins/bearer';
import 'better-auth/plugins/organization';
import 'better-auth/plugins/organization/access';
import '@better-auth/core/context';
import '@better-auth/core/error';
import '@better-auth/oauth-provider';
import '@better-auth/scim';
// The SSO discovery egress guard the source loads with a dynamic import, paid
// here too, during collection (check-test-source-alias, "The source reach").
import '@objectstack/core/egress';

/**
 * [#23184] Every sign-in below verifies the password the case attached, which
 * re-derives the same production-parameter scrypt against the same salt; the
 * memo answers that repeat with the bytes the real derivation produced. A
 * wrong password, a fresh salt or other parameters still run the real call.
 */
const scrypt = memoizeScrypt();
afterAll(scrypt.restore);

const BASE = 'http://localhost:3000';
const AUTH = `${BASE}/api/v1/auth`;
const SECRET = 'test-secret-at-least-32-chars-long-14360';
const PASSWORD = 'correct-horse-battery-staple-14360';

const USER_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:User';
const PATCH_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:PatchOp';
const SCIM_ERROR_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:Error';

/** Every read below is a safety-proof read, never RLS-scoped to a caller. */
const SYSTEM = { context: { isSystem: true } } as const;

/**
 * The objects a deployment that mounts plugin-auth registers, imported from the
 * plugin's own manifest rather than re-spelled here, so this harness cannot
 * drift from what `auth-plugin.ts` registers at runtime (#14615). The
 * hand-written list this replaced omitted the OAuth objects, and the
 * oauth-provider's `session.delete.before` hook reads two of them
 * (`sys_oauth_access_token`, `sys_oauth_refresh_token`) on every session
 * revocation — which made every revocation this suite drives log a Better Auth
 * ERROR about a missing table.
 */
const AUTH_OBJECTS = authIdentityObjects;

/**
 * The two tables the break-glass guard enumerates platform administrators
 * from, declared down to the columns it reads — the same minimal fixtures
 * `last-admin-guard.test.ts` uses, so the guard's enumeration runs against
 * real tables rather than a hand-written `where` matcher.
 */
const sysPermissionSet = {
  name: 'sys_permission_set',
  label: 'Permission Set',
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    name: { name: 'name', type: 'text' as const },
    label: { name: 'label', type: 'text' as const },
    active: { name: 'active', type: 'boolean' as const },
  },
};

const sysUserPermissionSet = {
  name: 'sys_user_permission_set',
  label: 'User Permission Set',
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    user_id: { name: 'user_id', type: 'text' as const },
    permission_set_id: { name: 'permission_set_id', type: 'text' as const },
    // [ADR-0131 D4] The grant's set BY NAME — the column the guard reads.
    permission_set: { name: 'permission_set', type: 'text' as const },
    organization_id: { name: 'organization_id', type: 'text' as const },
    valid_from: { name: 'valid_from', type: 'datetime' as const },
    valid_until: { name: 'valid_until', type: 'datetime' as const },
  },
};

/**
 * The columns of `sys_audit_log` a revoked SCIM credential's row writes
 * (`scimCredentialAuditRow`): the fixture the plugin-auth harness carries, as
 * plugin-audit, the object's owner, is not a dependency of this package.
 */
const sysAuditLog = {
  name: 'sys_audit_log',
  label: 'Audit Log',
  systemFields: { tenant: false },
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    action: { name: 'action', type: 'text' as const },
    user_id: { name: 'user_id', type: 'text' as const },
    actor: { name: 'actor', type: 'text' as const },
    object_name: { name: 'object_name', type: 'text' as const },
    record_id: { name: 'record_id', type: 'text' as const },
    metadata: { name: 'metadata', type: 'textarea' as const },
  },
};

const PS_ADMIN = 'ps_admin_full_access';
/** [ADR-0131 D5] The Default Organization (`slug = 'default'`), the owner of the platform-admin grant. */
const DEFAULT_ORG = 'org_default';

// [#23184] A case that moved the wall clock with `passTime()` gets the real
// clock back before anything else runs; a no-op for every other case.
afterEach(() => {
  vi.useRealTimers();
});

/**
 * [#23184] The engine every case boots on, from a per-file pool: built once by
 * {@link bootEngine} — the same objects, the same two guards — and handed to
 * each case with its rows deleted (`sqlite-engine-pool.testkit.ts` says what a
 * reused engine does and does not carry). Its schema sync was about 80 ms of
 * every case. The manager and the SCIM credential stay per case, built fresh
 * by {@link boot} on the emptied database.
 */
const SERVICE_ACCOUNT_ROW_GUARD_PACKAGE = 'test.service-account-row';
const enginePool = sqliteEnginePool(bootEngine, { keepBootOrganizations: true });
afterEach(enginePool.release);
afterAll(enginePool.destroy);

interface Harness {
  engine: ObjectQL;
  manager: AuthManager;
  token: string;
  send: (request: Request) => Promise<Response>;
}

/**
 * The manager under test — built the way a deployment with SCIM turned on
 * builds it (`plugins.scim: true` forces the admin plugin on, which is what
 * supplies the `banned` column and the `BANNED_USER` sign-in refusal). The
 * `identity.reconcileUser` wiring comes from `AuthManager.buildPluginList()`;
 * nothing here names it.
 */
async function boot(plugins: Record<string, boolean> = {}): Promise<Harness> {
  const engine = await enginePool.take();

  const manager = new AuthManager({
    secret: SECRET,
    baseUrl: BASE,
    dataEngine: engine as never,
    getTenancy: () => createTenancyService({ requested: 'isolated', probeIsolation: () => true }),
    plugins: { scim: true, organization: true, ...plugins },
  } as never);

  // [C8 stage 8b] It carries an organization of its own: a system insert names
  // its owner (ADR-0131 D9) rather than leaning on the Default Organization.

  // The verifier reads the digest alone, so the organization changes nothing it answers.

  const { token } = await mintScimConnectionCredential(engine as never, SECRET, {
    connectionId: 'okta-14360',
    organizationId: 'org_scim_8b',
  });

  return { engine, manager, token, send: (request) => manager.handleRequest(request) };
}

/** The engine a SCIM deployment's identity objects live on, with its two write guards. */
async function bootEngine(): Promise<BootedSqliteEngine> {
  const engine = new ObjectQL();
  const driver = new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true,
  });
  engine.registerDriver(driver, true);
  await engine.init();
  for (const object of AUTH_OBJECTS) {
    engine.registry.registerObject(object as never, '@objectstack/plugin-auth');
  }
  for (const object of [sysPermissionSet, sysUserPermissionSet, sysAuditLog, SysMigration]) {
    engine.registry.registerObject(object as never, '@objectstack/plugin-auth');
  }
  await engine.syncSchemas();
  // [ADR-0131 D5] The Default Organization the platform-admin anchor is owned by,
  // as the `single` boot invariant creates it before any user exists.
  await engine.insert('sys_organization', { id: DEFAULT_ORG, name: 'Default Organization', slug: 'default' }, SYSTEM);
  // [ADR-0131 D3/D4] `admin_full_access` is a catalog definition — what the
  // break-glass guard, like the resolver, resolves a grant's set name to.
  bindTestSecurityCatalog(engine, { permissions: [{ name: ADMIN_FULL_ACCESS }] });

  // The engine guards `auth-plugin.ts` registers at `kernel:ready`, in the
  // same order (the service-account row guard at 4, ADR-0092 at priority 10, the API key restore guard at 15,
  // break-glass at 20), with the whitelists it registers before them.
  registerManagedUpdateWhitelist('sys_user', SYS_USER_PROFILE_EDIT_FIELDS);
  for (const [object, fields] of Object.entries(MANAGED_EXTENSION_EDITABLE_FIELDS)) {
    if (object !== 'sys_user') registerManagedUpdateWhitelist(object, fields);
  }
  registerServiceAccountRowGuard(engine, { packageId: SERVICE_ACCOUNT_ROW_GUARD_PACKAGE });
  registerIdentityWriteGuard(engine, { packageId: 'test.identity-write-guard' });
  registerApiKeyRestoreGuard(engine, { packageId: 'test.api-key-restore-guard' });
  registerLastAdminGuard(engine as unknown as LastAdminGuardEngine, {
    packageId: 'test.last-admin-guard',
  });
  return { engine, driver };
}

// ---------------------------------------------------------------------------
// SCIM 2.0 requests — the shapes an identity provider actually sends
// ---------------------------------------------------------------------------

function scimRequest(h: Harness, method: string, path: string, body?: unknown): Request {
  return new Request(`${AUTH}/scim/v2${path}`, {
    method,
    headers: {
      origin: BASE,
      authorization: `Bearer ${h.token}`,
      ...(body !== undefined ? { 'content-type': 'application/scim+json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

interface Provisioned {
  /** The SCIM resource id (what the IdP addresses). */
  scimId: string;
  /** The better-auth / `sys_user` id. */
  userId: string;
  email: string;
}

/** `POST /Users` — an IdP provisioning a user, active unless the case says otherwise. */
async function provision(h: Harness, localPart: string, active = true): Promise<Provisioned> {
  const email = `${localPart}@example.com`;
  const res = await h.send(
    scimRequest(h, 'POST', '/Users', {
      schemas: [USER_SCHEMA],
      userName: email,
      name: { givenName: localPart, familyName: 'Example' },
      displayName: `${localPart} Example`,
      emails: [{ value: email, primary: true, type: 'work' }],
      active,
    }),
  );
  expect(res.status, `SCIM POST /Users failed: ${await res.clone().text()}`).toBe(201);
  const body = (await res.json()) as { id: string; active?: boolean };
  expect(body.active).toBe(active);
  const row = await userRow(h, email);
  expect(row, 'the SCIM create must have landed a sys_user row').toBeTruthy();
  return { scimId: body.id, userId: String(row!.id), email };
}

async function patchUser(
  h: Harness,
  scimId: string,
  operations: Array<{ op: string; path?: string; value?: unknown }>,
): Promise<Response> {
  return h.send(
    scimRequest(h, 'PATCH', `/Users/${scimId}`, { schemas: [PATCH_SCHEMA], Operations: operations }),
  );
}

const setActive = (h: Harness, scimId: string, active: boolean) =>
  patchUser(h, scimId, [{ op: 'replace', path: 'active', value: active }]);

const setDisplayName = (h: Harness, scimId: string, displayName: string) =>
  patchUser(h, scimId, [{ op: 'replace', path: 'displayName', value: displayName }]);

async function scimActive(h: Harness, scimId: string): Promise<boolean | undefined> {
  const res = await h.send(scimRequest(h, 'GET', `/Users/${scimId}`));
  expect(res.status, `SCIM GET /Users/{id} failed: ${await res.clone().text()}`).toBe(200);
  return ((await res.json()) as { active?: boolean }).active;
}

// ---------------------------------------------------------------------------
// The platform side — rows read as system, the vendor's sign-in driven for real
// ---------------------------------------------------------------------------

/** #42235: the directory's deactivation records its closed code and no reason. */
const SCIM_DEACTIVATED_ROW = { ban_reason: null, ban_cause: 'scim_deactivated' };

async function userRow(h: Harness, email: string): Promise<Record<string, unknown> | null> {
  return h.engine.findOne(
    'sys_user',
    { where: { email }, fields: ['id', 'email', 'banned', 'ban_reason', 'ban_cause', 'ban_expires'] },
    SYSTEM,
  ) as Promise<Record<string, unknown> | null>;
}

/** sqlite hands the boolean back as 0/1; anything else is NOT a ban. */
const isBanned = (row: Record<string, unknown> | null): boolean =>
  row?.banned === true || row?.banned === 1;

async function sessionCount(h: Harness, userId: string): Promise<number> {
  const rows = await h.engine.find('sys_session', { where: { user_id: userId } }, SYSTEM);
  return Array.isArray(rows) ? rows.length : 0;
}

/**
 * The "local-password user" the card describes: an IdP-provisioned account an
 * administrator later gave a password. Written exactly as the platform's own
 * `/admin/set-user-password` mount writes it for an SSO/invite-onboarded user
 * (`admin-user-endpoints.ts`: hash, then `createAccount` with the local
 * credential issuer — 1.7.2's sign-in accepts no other credential row). The
 * address is marked verified because the IdP asserted it.
 *
 * [#23184] The hash is made once per file, by the first case's manager, and
 * the same stored value is written into each case's own database: every
 * manager here is built with the same options and the vendor's default
 * hasher, so the value is the one each would have produced, up to its random
 * salt. That salt is the only thing shared, and no case reads it; each
 * sign-in still verifies the stored hash through the vendor, for real.
 */
let passwordHash: Promise<string> | undefined;
async function attachPassword(h: Harness, user: Provisioned): Promise<void> {
  const ctx = await h.manager.getAuthContext();
  passwordHash ??= ctx.password.hash(PASSWORD);
  const hashed = await passwordHash;
  await ctx.internalAdapter.createAccount({
    userId: user.userId,
    providerId: 'credential',
    accountId: user.userId,
    password: hashed,
  });
  await h.engine.update('sys_user', { id: user.userId, email_verified: true }, SYSTEM);
}

async function signIn(h: Harness, email: string): Promise<Response> {
  return h.send(
    new Request(`${AUTH}/sign-in/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE },
      body: JSON.stringify({ email, password: PASSWORD }),
    }),
  );
}

async function expectSignInAccepted(h: Harness, email: string): Promise<void> {
  const res = await signIn(h, email);
  expect(res.status, `sign-in refused: ${await res.clone().text()}`).toBeLessThan(300);
}

/**
 * The vendor's refusal, pinned as status AND code: better-auth's admin
 * plugin throws `FORBIDDEN` / `BANNED_USER` from its `session.create` hook.
 * A bare "not 2xx" would also be satisfied by a wrong password or a broken
 * transport — neither is the fact under test.
 */
async function expectSignInBanned(h: Harness, email: string): Promise<void> {
  const res = await signIn(h, email);
  const body = (await res.json()) as { code?: string; message?: string };
  expect(res.status, `expected BANNED_USER, got ${res.status} ${JSON.stringify(body)}`).toBe(403);
  expect(body.code).toBe('BANNED_USER');
}

/** The user's local-password rows (`sys_account.provider_id = 'credential'`). */
async function localPasswordRows(h: Harness, userId: string): Promise<number> {
  const rows = await h.engine.find(
    'sys_account',
    { where: { user_id: userId, provider_id: 'credential' }, fields: ['id'] },
    SYSTEM,
  );
  return Array.isArray(rows) ? rows.length : 0;
}

/**
 * A password sign-in by an account that holds no local password: the vendor's
 * ordinary `401 INVALID_EMAIL_OR_PASSWORD`, status AND code — the same answer
 * as a wrong password, so it tells nothing about the account's state.
 */
async function expectSignInNoPassword(h: Harness, email: string): Promise<void> {
  const res = await signIn(h, email);
  const body = (await res.json()) as { code?: string; message?: string };
  expect(res.status, `expected INVALID_EMAIL_OR_PASSWORD, got ${res.status} ${JSON.stringify(body)}`).toBe(401);
  expect(body.code).toBe('INVALID_EMAIL_OR_PASSWORD');
}

/**
 * Give `userId` the Default Organization's `admin_full_access` grant — a
 * platform administrator, the row the `single` first-user promotion writes
 * (ADR-0131 D5).
 */
async function makePlatformAdmin(h: Harness, userId: string): Promise<void> {
  const existing = await h.engine.findOne(
    'sys_permission_set',
    { where: { id: PS_ADMIN }, fields: ['id'] },
    SYSTEM,
  );
  if (!existing) {
    await h.engine.insert(
      'sys_permission_set',
      { id: PS_ADMIN, name: ADMIN_FULL_ACCESS, organization_id: DEFAULT_ORG },
      SYSTEM,
    );
  }
  await h.engine.insert(
    'sys_user_permission_set',
    {
      id: `ups_${userId}`,
      user_id: userId,
      permission_set_id: PS_ADMIN,
      permission_set: ADMIN_FULL_ACCESS,
      organization_id: DEFAULT_ORG,
    },
    SYSTEM,
  );
}

// ---------------------------------------------------------------------------
// (a) + (b) — the contract: deactivation disables, reactivation re-enables
// ---------------------------------------------------------------------------

describe('[#14360] SCIM active:false disables the account through the platform ban write', () => {
  it('(a) active:false ⇒ banned with the SCIM reason, sessions revoked, sign-in refused as BANNED_USER', async () => {
    const h = await boot();
    const dana = await provision(h, 'dana');
    await attachPassword(h, dana);

    // Control: before the IdP deactivates, the local password works and
    // leaves a session behind — the row this card says must stop working.
    await expectSignInAccepted(h, dana.email);
    expect(await sessionCount(h, dana.userId)).toBeGreaterThan(0);
    expect(isBanned(await userRow(h, dana.email))).toBe(false);

    const res = await setActive(h, dana.scimId, false);
    expect(res.status, `SCIM PATCH active:false failed: ${await res.clone().text()}`).toBe(200);
    expect(((await res.json()) as { active?: boolean }).active).toBe(false);

    const row = await userRow(h, dana.email);
    expect(isBanned(row)).toBe(true);
    expect(row).toMatchObject(SCIM_DEACTIVATED_ROW);
    expect(row?.ban_expires ?? null).toBeNull();
    // The vendor's own revocation, after the callback returned.
    expect(await sessionCount(h, dana.userId)).toBe(0);
    // And the enforcement: the vendor's session hook reads `banned`. The
    // deactivation removed the local password (pinned in the local-password
    // describe below), so the hook is reached through a password an
    // administrator sets while the user is deactivated.
    await attachPassword(h, dana);
    await expectSignInBanned(h, dana.email);
  }, 60_000);

  it('(b) active:true ⇒ the SCIM ban is lifted, and the re-activation restores no local password from before it', async () => {
    const h = await boot();
    const dana = await provision(h, 'dana');
    await attachPassword(h, dana);

    expect((await setActive(h, dana.scimId, false)).status).toBe(200);
    expect(await localPasswordRows(h, dana.userId)).toBe(0);
    // A password an administrator sets while the directory holds the user
    // deactivated is a credential from before the re-activation too.
    await attachPassword(h, dana);
    expect(await localPasswordRows(h, dana.userId)).toBe(1);

    const res = await setActive(h, dana.scimId, true);
    expect(res.status, `SCIM PATCH active:true failed: ${await res.clone().text()}`).toBe(200);

    const row = await userRow(h, dana.email);
    expect(isBanned(row)).toBe(false);
    expect(row?.ban_reason ?? null).toBeNull();
    expect(row?.ban_expires ?? null).toBeNull();
    // The re-activation lifts the ban and restores no local password: access
    // returns through the directory's own sign-in.
    expect(await localPasswordRows(h, dana.userId)).toBe(0);
    expect(await sourceOf(h, dana.userId)).toBe('idp_provisioned');
    await expectSignInNoPassword(h, dana.email);
    // The ban really is lifted: a password set after the re-activation, on
    // purpose, signs in.
    await attachPassword(h, dana);
    await expectSignInAccepted(h, dana.email);
  }, 60_000);

  it('(a)+(b) are idempotent: repeating the same state writes nothing new and changes nothing', async () => {
    const h = await boot();
    const dana = await provision(h, 'dana');

    expect((await setActive(h, dana.scimId, false)).status).toBe(200);
    // The vendor answers an identical PATCH without the lifecycle callback; the
    // host then re-runs the inactive clean-up (the describe on a repeated
    // deactivation below), which must leave the row as it is.
    expect((await setActive(h, dana.scimId, false)).status).toBe(200);
    const banned = await userRow(h, dana.email);
    expect(isBanned(banned)).toBe(true);
    expect(banned).toMatchObject(SCIM_DEACTIVATED_ROW);

    expect((await setActive(h, dana.scimId, true)).status).toBe(200);
    expect((await setActive(h, dana.scimId, true)).status).toBe(200);
    expect(isBanned(await userRow(h, dana.email))).toBe(false);
  }, 60_000);
});

// ---------------------------------------------------------------------------
// The refusal's cause — a deactivation and an administrator's ban, told apart
// ---------------------------------------------------------------------------

/** A sign-in's answer, read once: the status and the parsed body. */
async function signInAnswer(
  h: Harness,
  email: string,
  password = PASSWORD,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await h.send(
    new Request(`${AUTH}/sign-in/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE },
      body: JSON.stringify({ email, password }),
    }),
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

/**
 * An administrator's ban, through the ban mount's own handler (the platform
 * administrator gate in front of it is not the subject). The target must not
 * be the last local-credential holder, or the mount refuses the ban.
 */
/**
 * `POST /admin/ban-user` by a platform administrator, through the door's own
 * handler with the data engine the mount hands it. Answers what the ban ended
 * beside itself (`data.revoked`).
 */
async function adminBan(
  h: Harness,
  userId: string,
  banReason?: string,
  banExpiresIn?: number,
): Promise<Record<string, unknown> | undefined> {
  const res = await runAdminBanUser(
    { getAuthContext: () => h.manager.getAuthContext(), getDataEngine: () => h.engine },
    { id: 'usr_platform_admin' } as never,
    new Request(`${AUTH}/admin/ban-user`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        userId,
        ...(banReason !== undefined ? { banReason } : {}),
        ...(banExpiresIn !== undefined ? { banExpiresIn } : {}),
      }),
    }),
  );
  expect(res.status, `admin ban failed: ${JSON.stringify(res.body)}`).toBe(200);
  return (res.body as { data?: { revoked?: Record<string, unknown> } }).data?.revoked;
}

/** `POST /admin/unban-user` by a platform administrator, through the door's own handler. */
async function adminUnban(h: Harness, userId: string): Promise<void> {
  const res = await runAdminUnbanUser(
    { getAuthContext: () => h.manager.getAuthContext(), getDataEngine: () => h.engine },
    { id: 'usr_platform_admin' } as never,
    new Request(`${AUTH}/admin/unban-user`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId }),
    }),
  );
  expect(res.status, `admin unban failed: ${JSON.stringify(res.body)}`).toBe(200);
}

describe('a sign-in refused for a SCIM deactivation names that cause; an administrator\'s ban does not', () => {
  it('SCIM active:false ⇒ 403 BANNED_USER with details.cause scim_deactivated, under any spelling of the address', async () => {
    const h = await boot();
    const dana = await provision(h, 'dana');
    expect((await setActive(h, dana.scimId, false)).status).toBe(200);
    expect(await userRow(h, dana.email)).toMatchObject(SCIM_DEACTIVATED_ROW);
    // A password an administrator sets while the user is deactivated: the
    // deactivation itself leaves none.
    await attachPassword(h, dana);

    for (const spelling of [dana.email, dana.email.toUpperCase()]) {
      const { status, body } = await signInAnswer(h, spelling);
      expect(status, `${spelling}: ${JSON.stringify(body)}`).toBe(403);
      expect(body.code).toBe('BANNED_USER');
      // The whole of `details`: one machine token, nothing about the directory.
      expect(body.details).toEqual({ cause: 'scim_deactivated' });
    }
  }, 60_000);

  it('SCIM DELETE /Users/{id} ⇒ the same cause', async () => {
    const h = await boot();
    const gus = await provision(h, 'gus');
    expect((await h.send(scimRequest(h, 'DELETE', `/Users/${gus.scimId}`))).status).toBe(204);
    await attachPassword(h, gus);

    const { status, body } = await signInAnswer(h, gus.email);
    expect(status, JSON.stringify(body)).toBe(403);
    expect(body.code).toBe('BANNED_USER');
    expect(body.details).toEqual({ cause: 'scim_deactivated' });
  }, 60_000);

  it('an administrator\'s ban ⇒ 403 BANNED_USER exactly as before: no details, the same message', async () => {
    const h = await boot();
    const frank = await provision(h, 'frank');
    await attachPassword(h, frank);
    // A second local-password holder, so the ban mount's last-credential guard lets the ban through.
    const dana = await provision(h, 'dana');
    await attachPassword(h, dana);
    await adminBan(h, frank.userId, 'Policy violation');
    await adminBan(h, dana.userId);
    // #42235: no reason given stores none, and an administrator's ban carries no cause.
    expect(await userRow(h, dana.email)).toMatchObject({ ban_reason: null, ban_cause: null });

    const withReason = await signInAnswer(h, frank.email);
    const noReason = await signInAnswer(h, dana.email);
    for (const { status, body } of [withReason, noReason]) {
      expect(status, JSON.stringify(body)).toBe(403);
      expect(body.code).toBe('BANNED_USER');
      expect(body).not.toHaveProperty('details');
    }

    // The deactivation's refusal differs from an administrator's by `details`
    // alone: the vendor's status, code and message are kept.
    expect((await setActive(h, dana.scimId, true)).status).toBe(200); // the IdP cannot lift an administrator's ban
    await h.engine.update('sys_user', { id: dana.userId, banned: false, ban_reason: null }, SYSTEM);
    expect((await setActive(h, dana.scimId, false)).status).toBe(200);
    // The deactivation removed dana's password; one set again reaches the refusal.
    await attachPassword(h, dana);
    const deactivated = await signInAnswer(h, dana.email);
    expect(deactivated.body.details).toEqual({ cause: 'scim_deactivated' });
    const { details: _cause, ...rest } = deactivated.body;
    expect(rest).toEqual(withReason.body);
  }, 60_000);

  it('a deactivation over an administrator\'s ban keeps the administrator\'s reason, and answers as that ban', async () => {
    const h = await boot();
    const frank = await provision(h, 'frank');
    await attachPassword(h, frank);
    const dana = await provision(h, 'dana');
    await attachPassword(h, dana);
    await adminBan(h, frank.userId, 'Policy violation');
    expect((await setActive(h, frank.scimId, false)).status).toBe(200);
    expect((await userRow(h, frank.email))?.ban_reason).toBe('Policy violation');
    // The deactivation removed frank's password; one set again reaches the refusal.
    await attachPassword(h, frank);

    const { status, body } = await signInAnswer(h, frank.email);
    expect(status, JSON.stringify(body)).toBe(403);
    expect(body.code).toBe('BANNED_USER');
    expect(body).not.toHaveProperty('details');
  }, 60_000);

  it('a wrong password for a deactivated account is the ordinary credential refusal: the cause is told only to the password holder', async () => {
    const h = await boot();
    const dana = await provision(h, 'dana');
    expect((await setActive(h, dana.scimId, false)).status).toBe(200);
    // A password holder (set while deactivated), so the wrong password is the subject.
    await attachPassword(h, dana);

    const { status, body } = await signInAnswer(h, dana.email, 'not-the-password-14360');
    expect(status, JSON.stringify(body)).toBe(401);
    expect(body.code).toBe('INVALID_EMAIL_OR_PASSWORD');
    expect(body).not.toHaveProperty('details');
  }, 60_000);

  it('#42235 a deactivation stored before the cause existed (the English reason, no cause) still names the cause, and the IdP still lifts it', async () => {
    const h = await boot();
    const dana = await provision(h, 'dana');
    expect((await setActive(h, dana.scimId, false)).status).toBe(200);
    // The row as the SCIM path wrote it before the cause existed.
    await h.engine.update('sys_user', { id: dana.userId, ban_reason: SCIM_DEACTIVATION_BAN_REASON, ban_cause: null }, SYSTEM);
    await attachPassword(h, dana);

    const { status, body } = await signInAnswer(h, dana.email);
    expect(status, JSON.stringify(body)).toBe(403);
    expect(body.code).toBe('BANNED_USER');
    expect(body.details).toEqual({ cause: 'scim_deactivated' });

    expect((await setActive(h, dana.scimId, true)).status).toBe(200);
    expect(isBanned(await userRow(h, dana.email)), 'the IdP lifts its own legacy ban').toBe(false);
  }, 60_000);

  it('#42235 a reason an administrator\'s general update wrote beside the directory\'s cause makes the ban theirs: no cause on the refusal, and the IdP does not lift it', async () => {
    const h = await boot();
    const dana = await provision(h, 'dana');
    expect((await setActive(h, dana.scimId, false)).status).toBe(200);
    // `/admin/update-user` writes the vendor's columns, never the cause.
    await h.engine.update('sys_user', { id: dana.userId, ban_reason: 'Policy violation' }, SYSTEM);
    expect(await userRow(h, dana.email)).toMatchObject({ ban_reason: 'Policy violation', ban_cause: 'scim_deactivated' });
    await attachPassword(h, dana);

    const { status, body } = await signInAnswer(h, dana.email);
    expect(status, JSON.stringify(body)).toBe(403);
    expect(body).not.toHaveProperty('details');

    expect((await setActive(h, dana.scimId, true)).status).toBe(200);
    expect(isBanned(await userRow(h, dana.email)), 'an administrator\'s ban is not the IdP\'s to lift').toBe(true);
  }, 60_000);

  it('#42235 an administrator\'s ban over the directory\'s carries no cause: it clears the directory\'s, so the IdP does not lift it', async () => {
    const h = await boot();
    const dana = await provision(h, 'dana');
    await attachPassword(h, dana);
    const frank = await provision(h, 'frank');
    await attachPassword(h, frank);
    expect((await setActive(h, dana.scimId, false)).status).toBe(200);
    await adminBan(h, dana.userId);
    expect(await userRow(h, dana.email)).toMatchObject({ ban_reason: null, ban_cause: null });
    expect((await setActive(h, dana.scimId, true)).status).toBe(200);
    expect(isBanned(await userRow(h, dana.email)), 'an administrator\'s ban is not the IdP\'s to lift').toBe(true);
  }, 60_000);

  it('#42235 an administrator\'s unban clears the directory\'s cause with the ban', async () => {
    const h = await boot();
    const dana = await provision(h, 'dana');
    expect((await setActive(h, dana.scimId, false)).status).toBe(200);
    await adminUnban(h, dana.userId);
    expect(await userRow(h, dana.email)).toMatchObject({ ban_reason: null, ban_cause: null });
    expect(isBanned(await userRow(h, dana.email))).toBe(false);
  }, 60_000);
});

// ---------------------------------------------------------------------------
// (c) — the break-glass guard holds on the REAL SCIM path
// ---------------------------------------------------------------------------

describe('[#14360] deactivating the last administrator is refused through SCIM, loudly', () => {
  it('(c) the IdP gets a 403 SCIM error naming the invariant, and the account stays active', async () => {
    const h = await boot();
    const owner = await provision(h, 'owner');
    await attachPassword(h, owner);
    await makePlatformAdmin(h, owner.userId);
    await expectSignInAccepted(h, owner.email);

    const res = await setActive(h, owner.scimId, false);
    const body = (await res.json()) as { schemas?: string[]; status?: string; detail?: string };
    // The SCIM 2.0 error envelope, status AND detail — never an opaque 500:
    // the guard's whole product is the explanation the IdP operator reads.
    expect(res.status, `expected the guard's 403, got ${res.status} ${JSON.stringify(body)}`).toBe(403);
    expect(body.schemas ?? []).toContain(SCIM_ERROR_SCHEMA);
    expect(String(body.status)).toBe('403');
    expect(body.detail).toMatch(/last administrator/i);
    expect(body.detail).toMatch(/ADR-0135 D5\.2/);
    expect(body.detail).toMatch(/SCIM deprovision is too broad/);

    // The ban did not land and the administrator still signs in — the
    // invariant the guard exists for.
    const row = await userRow(h, owner.email);
    expect(isBanned(row)).toBe(false);
    expect(row?.ban_reason ?? null).toBeNull();
    await expectSignInAccepted(h, owner.email);

    // [#14522] The vendor's own `scimUser.active = false` write, made BEFORE
    // the callback inside its transaction, is rolled back WITH the refusal:
    // the adapter's #3653 SCIM transaction scoping opens a real engine
    // transaction now that the scope is opened at `handleRequest` (it was
    // stamped with `enterWith` inside `verifyBearerToken` and never reached
    // the writes — measured as 0 `engine.transaction` calls across POST +
    // PATCH /Users). So the SCIM resource keeps reporting `active: true` for
    // the account that stayed enabled. This line read `false` on purpose
    // while that residual was open and was flipped DELIBERATELY with the fix;
    // the positive control below is the genuine `false`.
    expect(await scimActive(h, owner.scimId)).toBe(true);
  }, 60_000);

  it('(c) positive control: with a second administrator left behind, the same request succeeds', async () => {
    const h = await boot();
    const owner = await provision(h, 'owner');
    await makePlatformAdmin(h, owner.userId);
    // The survivor — provisioned by the same IdP, holding the same standing.
    const deputy = await provision(h, 'deputy');
    await makePlatformAdmin(h, deputy.userId);

    const res = await setActive(h, owner.scimId, false);
    expect(res.status, `expected the deactivation to proceed: ${await res.clone().text()}`).toBe(200);
    expect(isBanned(await userRow(h, owner.email))).toBe(true);
    expect(await scimActive(h, owner.scimId)).toBe(false);

    // …and the deputy is now the last one: refused.
    const last = await setActive(h, deputy.scimId, false);
    expect(last.status).toBe(403);
    expect(isBanned(await userRow(h, deputy.email))).toBe(false);
  }, 60_000);

  it('(c) DELETE /Users/{id} of the last administrator is refused the same way — a 1.7.2 deprovision is a ban, not a row delete', async () => {
    const h = await boot();
    const owner = await provision(h, 'owner');
    await attachPassword(h, owner);
    await makePlatformAdmin(h, owner.userId);
    await expectSignInAccepted(h, owner.email);

    // The other lifecycle verb an IdP deprovisions with, and the one the
    // guard's own header used to file under "deleting the `sys_user` row".
    // On 1.7.2 it is not a row delete: the vendor tombstones the SCIM source
    // and leaves the better-auth user in place (face (f)), the aggregate
    // turns inactive, and the deprovision arrives as the SAME ban write as
    // `active: false` — so it is `guardBan` on `beforeUpdate` that refuses
    // here, and `guardDelete` on `beforeDelete` never runs at all. The
    // mechanism covered this from the day #14360 landed; nothing drove it.
    const res = await h.send(scimRequest(h, 'DELETE', `/Users/${owner.scimId}`));
    const body = (await res.json()) as { schemas?: string[]; status?: string; detail?: string };
    expect(res.status, `expected the guard's 403, got ${res.status} ${JSON.stringify(body)}`).toBe(
      403,
    );
    expect(body.schemas ?? []).toContain(SCIM_ERROR_SCHEMA);
    expect(String(body.status)).toBe('403');
    expect(body.detail).toMatch(/last administrator/i);
    expect(body.detail).toMatch(/ADR-0135 D5\.2/);

    // Nothing landed: the row is still there, still unbanned, and the last
    // administrator still signs in — the lockout the guard exists to stop.
    const row = await userRow(h, owner.email);
    expect(row, 'the refusal must leave the sys_user row in place').toBeTruthy();
    expect(isBanned(row)).toBe(false);
    expect(row?.ban_reason ?? null).toBeNull();
    await expectSignInAccepted(h, owner.email);

    // …and the vendor's own tombstone rolled back with the refusal (#14522),
    // so the IdP still sees an active resource, not a half-deprovisioned one.
    expect(await scimActive(h, owner.scimId)).toBe(true);
  }, 60_000);
});

// ---------------------------------------------------------------------------
// (d) — negative controls
// ---------------------------------------------------------------------------

describe('[#14360] a SCIM update that does not change `active` touches no ban column', () => {
  it('(d) an attribute-only PATCH on an active user leaves `banned` alone and revokes nothing', async () => {
    const h = await boot();
    const erin = await provision(h, 'erin');
    await attachPassword(h, erin);
    await expectSignInAccepted(h, erin.email);
    const sessionsBefore = await sessionCount(h, erin.userId);
    expect(sessionsBefore).toBeGreaterThan(0);

    const res = await setDisplayName(h, erin.scimId, 'Erin Renamed');
    expect(res.status, `SCIM PATCH displayName failed: ${await res.clone().text()}`).toBe(200);

    const row = await userRow(h, erin.email);
    expect(isBanned(row)).toBe(false);
    expect(row?.ban_reason ?? null).toBeNull();
    // Still active ⇒ the vendor revoked nothing either.
    expect(await sessionCount(h, erin.userId)).toBe(sessionsBefore);
    await expectSignInAccepted(h, erin.email);
  }, 60_000);

  it("(d) an administrator's ban survives an IdP attribute sync AND an explicit active:true", async () => {
    const h = await boot();
    const frank = await provision(h, 'frank');
    await attachPassword(h, frank);

    // The ban an administrator placed for cause — the platform ban write's
    // effect, with a reason that is not the IdP's.
    await h.engine.update(
      'sys_user',
      { id: frank.userId, banned: true, ban_reason: 'Policy violation' },
      SYSTEM,
    );
    await expectSignInBanned(h, frank.email);

    // Every IdP PUT carries `active: true`; an attribute sync must not
    // silently re-admit a user banned for cause.
    expect((await setDisplayName(h, frank.scimId, 'Frank Renamed')).status).toBe(200);
    let row = await userRow(h, frank.email);
    expect(isBanned(row)).toBe(true);
    expect(row?.ban_reason).toBe('Policy violation');

    // Nor may an explicit reactivation: the reason is not SCIM's, so the ban
    // is not SCIM's to lift.
    expect((await setActive(h, frank.scimId, true)).status).toBe(200);
    row = await userRow(h, frank.email);
    expect(isBanned(row)).toBe(true);
    expect(row?.ban_reason).toBe('Policy violation');
    await expectSignInBanned(h, frank.email);

    // And a deactivation on an already-banned row overwrites nothing: the
    // administrator's reason is the record of why.
    expect((await setActive(h, frank.scimId, false)).status).toBe(200);
    row = await userRow(h, frank.email);
    expect(isBanned(row)).toBe(true);
    expect(row?.ban_reason).toBe('Policy violation');
  }, 60_000);

  /**
   * The administrator's timed ban in the face below and in its positive
   * control. Wide enough that the pre-PATCH sign-in — which has to land while
   * the ban is still in force — is not racing the clock: on a loaded CI shard
   * wall-clock time is not the test's progress (this file's own module import
   * alone measured 12.7 s on an uncontended box), and the 1.5 s this replaces
   * was a flake margin rather than a defect. Nothing either face proves
   * depends on the number: the proof is that the ban OUTLIVES the expiry
   * because `ban_expires` was nulled, and the control's is that the same
   * expiry, left alone, re-admits.
   */
  const TIMED_BAN_MS = 5_000;
  /** `expiry + 500 ms` — puts both faces past the expiry with margin to spare. */
  const TIMED_BAN_WAIT_MS = TIMED_BAN_MS + 500;

  /**
   * [#23184] Let `ms` of wall-clock time pass — by moving the clock, not by
   * waiting. The expiry is judged by the vendor's `session.create` hook against
   * `Date.now()` (better-auth's admin plugin: `banExpires < Date.now()`), the
   * global clock, so faking `Date` alone and setting it `ms` ahead is what the
   * real-time wait this replaces did, minus the 5.5 s of idle wall per face.
   * Timers and everything else stay real, and the clock keeps running from
   * there; the `afterEach` above puts the real one back. The positive control
   * below is the proof that the moved clock reaches the vendor: its sign-in is
   * admitted only because the hook read the expiry as past.
   */
  const passTime = (ms: number): void => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(Date.now() + ms);
  };

  it("(d) a deactivation makes an administrator's EXPIRING ban permanent — the expiry cannot re-admit a deactivated principal", async () => {
    const h = await boot();
    const hana = await provision(h, 'hana');
    await attachPassword(h, hana);

    // A timed administrator ban: the vendor's session hook auto-lifts it the
    // moment `banExpires` is in the past, and nothing re-invokes the SCIM
    // callback until the IdP mutates the user again — so an expiry left in
    // place would ADMIT a principal the IdP still holds deactivated.
    const expiresAt = new Date(Date.now() + TIMED_BAN_MS);
    await h.engine.update(
      'sys_user',
      { id: hana.userId, banned: true, ban_reason: 'Policy violation', ban_expires: expiresAt },
      SYSTEM,
    );
    expect((await userRow(h, hana.email))?.ban_expires ?? null).not.toBeNull();
    await expectSignInBanned(h, hana.email);

    const res = await setActive(h, hana.scimId, false);
    expect(res.status, `SCIM PATCH active:false failed: ${await res.clone().text()}`).toBe(200);
    let row = await userRow(h, hana.email);
    expect(isBanned(row)).toBe(true);
    // The administrator's reason is kept — the ban stays theirs to lift.
    expect(row?.ban_reason).toBe('Policy violation');
    // …and only the expiry is gone.
    expect(row?.ban_expires ?? null).toBeNull();
    // The deactivation removed the local password; one set again is what lets
    // the sign-in below reach the vendor's expiry check at all.
    await attachPassword(h, hana);

    // Let the administrator's expiry pass, then prove the refusal still holds
    // (status AND code): without the clearing above the vendor would have
    // auto-unbanned here and answered 2xx.
    passTime(TIMED_BAN_WAIT_MS);
    expect(Date.now()).toBeGreaterThan(expiresAt.getTime());
    await expectSignInBanned(h, hana.email);
    row = await userRow(h, hana.email);
    expect(isBanned(row)).toBe(true);
    expect(row?.ban_reason).toBe('Policy violation');
  }, 60_000);

  it('(d) positive control: with NO SCIM deactivation the same expiry DOES re-admit — so it is the `ban_expires` clearing that holds the refusal above', async () => {
    const h = await boot();
    const hana = await provision(h, 'hana');
    await attachPassword(h, hana);

    // Identical setup to the face above — same timed administrator ban, same
    // wait — with exactly one thing taken away: the SCIM deactivation. Without
    // this line a green face above is equally well explained by "the expiry
    // never elapsed", which is the ambiguity a WIDER window would otherwise
    // deepen: the refusal would be pinned by a clock rather than by the write
    // under test.
    const expiresAt = new Date(Date.now() + TIMED_BAN_MS);
    await h.engine.update(
      'sys_user',
      { id: hana.userId, banned: true, ban_reason: 'Policy violation', ban_expires: expiresAt },
      SYSTEM,
    );
    await expectSignInBanned(h, hana.email);

    passTime(TIMED_BAN_WAIT_MS);
    expect(Date.now()).toBeGreaterThan(expiresAt.getTime());

    // The vendor's `session.create` hook auto-lifts a ban whose `banExpires`
    // is in the past and lets the sign-in through — clearing the row as it
    // goes. That auto-lift is live here, which is exactly what the face above
    // disables by nulling the expiry.
    await expectSignInAccepted(h, hana.email);
    expect(isBanned(await userRow(h, hana.email))).toBe(false);
  }, 60_000);

  it("(d) a directory deactivation's ban holds on every door", async () => {
    const h = await boot();
    const hana = await provision(h, 'hana');
    await adminBan(h, hana.userId, 'Policy violation', 5);
    passTime(TIMED_BAN_WAIT_MS);
    expect(new Date(String((await userRow(h, hana.email))?.ban_expires)).getTime()).toBeLessThan(Date.now());

    const res = await setActive(h, hana.scimId, false);
    expect(res.status, `SCIM PATCH active:false failed: ${await res.clone().text()}`).toBe(200);
    const row = await userRow(h, hana.email);
    expect(isBanned(row)).toBe(true);
    expect(row?.ban_expires ?? null).toBeNull();
    // The deactivation removed no password here (none was set); one set now reaches the refusal.
    await attachPassword(h, hana);
    await expectSignInBanned(h, hana.email);
    const mint = await h.manager
      .mintPrincipalSession({ userId: hana.userId, principalKind: 'human' } as never, { ttlSeconds: 60 })
      .then(() => undefined, (e: { code?: string; status?: number }) => ({ code: e?.code, status: e?.status }));
    expect(mint).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
  }, 60_000);
});

// ---------------------------------------------------------------------------
// (e) — the #13816 construction-time refusal is untouched
// ---------------------------------------------------------------------------

describe('[#14360] a host that declines the admin plugin beside SCIM is still refused at construction', () => {
  it('(e) plugins.admin:false + plugins.scim:true throws the #13816 conflict', () => {
    expect(
      () =>
        new AuthManager({
          secret: SECRET,
          baseUrl: BASE,
          plugins: { scim: true, admin: false },
        } as never),
    ).toThrow(/conflicting auth plugin configuration/);
  });
});

// ---------------------------------------------------------------------------
// (g) — POST with active:false: provisioned disabled from the first write
// ---------------------------------------------------------------------------

describe('[#14360] POST /Users with active:false provisions the account disabled', () => {
  it('(g) the created user is banned with the SCIM reason and refused at sign-in', async () => {
    const h = await boot();
    // The vendor invokes the callback on create too; 1.6.x banned at
    // creation as well, so this is restored behaviour, pinned so it is
    // declared rather than incidental.
    const ivan = await provision(h, 'ivan', false);

    const row = await userRow(h, ivan.email);
    expect(isBanned(row)).toBe(true);
    expect(row).toMatchObject(SCIM_DEACTIVATED_ROW);
    expect(row?.ban_expires ?? null).toBeNull();

    // Even with a local password attached afterwards, the refusal holds —
    // status AND code.
    await attachPassword(h, ivan);
    await expectSignInBanned(h, ivan.email);
  }, 60_000);
});

// ---------------------------------------------------------------------------
// (f) — DELETE: the tombstoned account is disabled, not left signing in
// ---------------------------------------------------------------------------

describe('[#14360] DELETE /Users/{id} leaves the tombstoned account disabled', () => {
  it('(f) the sys_user row survives the vendor tombstone, banned with the SCIM reason, sign-in refused', async () => {
    const h = await boot();
    const gus = await provision(h, 'gus');
    await attachPassword(h, gus);
    await expectSignInAccepted(h, gus.email);

    const res = await h.send(scimRequest(h, 'DELETE', `/Users/${gus.scimId}`));
    expect(res.status, `SCIM DELETE /Users/{id} failed: ${await res.clone().text()}`).toBe(204);

    // 1.7.2 no longer deletes the better-auth user — it tombstones the SCIM
    // source and reports the aggregate state as inactive. Without this card
    // that account kept its password and kept signing in.
    const row = await userRow(h, gus.email);
    expect(row, 'the better-auth user row is tombstoned, not deleted, on 1.7.2').toBeTruthy();
    expect(isBanned(row)).toBe(true);
    expect(row).toMatchObject(SCIM_DEACTIVATED_ROW);
    expect(await sessionCount(h, gus.userId)).toBe(0);
    // The DELETE removed the local password; one set again reaches the ban.
    await attachPassword(h, gus);
    await expectSignInBanned(h, gus.email);
  }, 60_000);
});

// ---------------------------------------------------------------------------
// (i) — a directory deactivation revokes the user's API keys
// ---------------------------------------------------------------------------

/** Mint a key the way `POST /api/v1/keys` writes the row (system context, hash only). */
async function mintKey(h: Harness, userId: string, id: string): Promise<string> {
  const raw = `osk_${id}_${'x'.repeat(24)}`;
  await h.engine.insert(
    'sys_api_key',
    { id, name: id, key: hashApiKey(raw), prefix: raw.slice(0, 12), user_id: userId, revoked: false },
    SYSTEM,
  );
  return raw;
}

async function keyRow(h: Harness, id: string): Promise<{ revoked: boolean; revoked_reason: string | null }> {
  const found = (await h.engine.findOne(
    'sys_api_key',
    { where: { id }, fields: ['id', 'revoked', 'revoked_reason'] },
    SYSTEM,
  )) as Record<string, unknown> | null;
  expect(found, `sys_api_key '${id}' must still exist`).toBeTruthy();
  return {
    revoked: found!.revoked === true || found!.revoked === 1,
    revoked_reason: (found!.revoked_reason as string | null | undefined) ?? null,
  };
}

/** The key door's verdict for a raw key: `admitted`, a lifecycle code, or a refusal reason. */
async function keyDoor(h: Harness, raw: string): Promise<string> {
  const admission = await resolveApiKeyAdmission(h.engine, { 'x-api-key': raw }, Date.now(), undefined, undefined, undefined);
  if (admission.outcome === 'lifecycle') return admission.refusal.code;
  if (admission.outcome === 'refused') return `refused:${admission.reason}`;
  return admission.outcome;
}

const SCIM_REVOKED = { revoked: true, revoked_reason: SCIM_DEACTIVATION_REVOKE_REASON };
const LIVE = { revoked: false, revoked_reason: null };

/** The owner's own restore through the data path, as the Restore API Key action sends it. */
async function ownerRestore(h: Harness, userId: string, keyId: string): Promise<{ code?: string; status?: number } | undefined> {
  return h.engine
    .update('sys_api_key', { id: keyId, revoked: false }, { context: { userId, positions: [], permissions: [] } } as never)
    .then(() => undefined, (e: { code?: string; status?: number }) => ({ code: e?.code, status: e?.status }));
}

describe('a directory deactivation revokes the user\'s API keys, and a re-activation re-arms none of them', () => {
  it('(i) active:false revokes every key with scim_deactivated; active:true leaves them revoked and the key door refuses them', async () => {
    const h = await boot();
    const kai = await provision(h, 'kai');
    const rawA = await mintKey(h, kai.userId, 'key_kai_a');
    const rawB = await mintKey(h, kai.userId, 'key_kai_b');
    // Control: before the directory deactivates, both keys work.
    expect([await keyDoor(h, rawA), await keyDoor(h, rawB)]).toEqual(['admitted', 'admitted']);

    expect((await setActive(h, kai.scimId, false)).status).toBe(200);
    expect([await keyRow(h, 'key_kai_a'), await keyRow(h, 'key_kai_b')]).toEqual([SCIM_REVOKED, SCIM_REVOKED]);
    expect(await keyDoor(h, rawA)).toBe('API_KEY_REVOKED');

    const res = await setActive(h, kai.scimId, true);
    expect(res.status, `SCIM PATCH active:true failed: ${await res.clone().text()}`).toBe(200);
    // The ban is lifted (the directory's to lift) …
    expect(isBanned(await userRow(h, kai.email))).toBe(false);
    // … and the keys stay revoked: the door refuses them on their own state.
    expect([await keyRow(h, 'key_kai_a'), await keyRow(h, 'key_kai_b')]).toEqual([SCIM_REVOKED, SCIM_REVOKED]);
    expect([await keyDoor(h, rawA), await keyDoor(h, rawB)]).toEqual(['API_KEY_REVOKED', 'API_KEY_REVOKED']);

    // The re-activated owner cannot restore one either; a new key is the road.
    expect(await ownerRestore(h, kai.userId, 'key_kai_a')).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
    expect(await keyRow(h, 'key_kai_a')).toEqual(SCIM_REVOKED);
    const fresh = await mintKey(h, kai.userId, 'key_kai_new');
    expect(await keyDoor(h, fresh)).toBe('admitted');
  }, 60_000);

  it('(i) active:false revokes every key the user holds, however many', async () => {
    const h = await boot();
    const kim = await provision(h, 'kim');
    const ids = Array.from({ length: 1_010 }, (_, i) => `key_kim_${String(i).padStart(4, '0')}`);
    await h.engine.insert(
      'sys_api_key',
      ids.map((id) => ({ id, name: id, key: hashApiKey(`osk_${id}`), prefix: id.slice(0, 12), user_id: kim.userId, revoked: false })) as never,
      SYSTEM,
    );
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect((await setActive(h, kim.scimId, false)).status).toBe(200);
      expect(errors.mock.calls.filter(([m]) => String(m).includes('API key revocation INCOMPLETE'))).toEqual([]);
    } finally {
      errors.mockRestore();
    }
    const rows = (await h.engine.find(
      'sys_api_key', { where: { user_id: kim.userId }, fields: ['id', 'revoked', 'revoked_reason'], limit: 5_000 }, SYSTEM,
    )) as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(ids.length);
    expect(rows.filter((r) => !(r.revoked === true || r.revoked === 1) || r.revoked_reason !== SCIM_DEACTIVATION_REVOKE_REASON)).toEqual([]);
  }, 60_000);

  it('(i) a key revoked earlier with a reason someone could lift is restamped; organization_membership_ended is kept', async () => {
    const h = await boot();
    const lea = await provision(h, 'lea');
    await mintKey(h, lea.userId, 'key_lea_owner_revoked');
    await h.engine.update('sys_api_key', { id: 'key_lea_owner_revoked', revoked: true }, SYSTEM);
    await mintKey(h, lea.userId, 'key_lea_reset');
    await h.engine.update('sys_api_key', { id: 'key_lea_reset', revoked: true, revoked_reason: FORCED_RESET_REVOKE_REASON }, SYSTEM);
    await mintKey(h, lea.userId, 'key_lea_left');
    await h.engine.update('sys_api_key', { id: 'key_lea_left', revoked: true, revoked_reason: MEMBERSHIP_ENDED_REVOKE_REASON }, SYSTEM);

    expect((await setActive(h, lea.scimId, false)).status).toBe(200);

    expect(await keyRow(h, 'key_lea_owner_revoked')).toEqual(SCIM_REVOKED);
    expect(await keyRow(h, 'key_lea_reset')).toEqual(SCIM_REVOKED);
    expect(await keyRow(h, 'key_lea_left')).toEqual({ revoked: true, revoked_reason: MEMBERSHIP_ENDED_REVOKE_REASON });

    expect((await setActive(h, lea.scimId, true)).status).toBe(200);
    expect(await ownerRestore(h, lea.userId, 'key_lea_owner_revoked')).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
    expect(await keyRow(h, 'key_lea_owner_revoked')).toEqual(SCIM_REVOKED);
  }, 60_000);

  it('(i) DELETE /Users/{id} keeps the key rows and revokes them the same way; a re-link through the tombstone re-arms none', async () => {
    const h = await boot();
    const body = {
      schemas: [USER_SCHEMA],
      userName: 'mia@example.com',
      externalId: 'ext-mia',
      name: { givenName: 'mia', familyName: 'Example' },
      displayName: 'mia Example',
      emails: [{ value: 'mia@example.com', primary: true, type: 'work' }],
      active: true,
    };
    const created = await h.send(scimRequest(h, 'POST', '/Users', body));
    expect(created.status, `SCIM POST /Users failed: ${await created.clone().text()}`).toBe(201);
    const scimId = ((await created.json()) as { id: string }).id;
    const userId = String((await userRow(h, 'mia@example.com'))!.id);
    const raw = await mintKey(h, userId, 'key_mia');

    const del = await h.send(scimRequest(h, 'DELETE', `/Users/${scimId}`));
    expect(del.status, `SCIM DELETE /Users/{id} failed: ${await del.clone().text()}`).toBe(204);
    // The user row and its key rows survive the vendor's tombstone; the key is revoked.
    expect(await keyRow(h, 'key_mia')).toEqual(SCIM_REVOKED);
    expect(await keyDoor(h, raw)).toBe('API_KEY_REVOKED');

    const again = await h.send(scimRequest(h, 'POST', '/Users', body));
    expect(again.status, `SCIM re-link POST /Users failed: ${await again.clone().text()}`).toBe(201);
    expect(String((await userRow(h, 'mia@example.com'))!.id), 'the tombstone re-links the same user').toBe(userId);
    expect(isBanned(await userRow(h, 'mia@example.com'))).toBe(false);
    expect(await keyRow(h, 'key_mia')).toEqual(SCIM_REVOKED);
    expect(await keyDoor(h, raw)).toBe('API_KEY_REVOKED');
  }, 60_000);

  it('(i) CONTROL: an administrator\'s ban and unban leave the keys as they are, and the key works again after the unban', async () => {
    const h = await boot();
    const ned = await provision(h, 'ned');
    const raw = await mintKey(h, ned.userId, 'key_ned');

    await adminBan(h, ned.userId, 'Policy violation');
    expect(await keyRow(h, 'key_ned')).toEqual(LIVE);
    // Refused while the ban holds, on the owner's ban, not on the key.
    expect(await keyDoor(h, raw)).toBe('refused:owner_banned');

    const unban = await runAdminUnbanUser(
      { getAuthContext: () => h.manager.getAuthContext(), getDataEngine: () => h.engine },
      { id: 'usr_platform_admin' } as never,
      new Request(`${AUTH}/admin/unban-user`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ userId: ned.userId }),
      }),
    );
    expect(unban.status, `admin unban failed: ${JSON.stringify(unban.body)}`).toBe(200);
    expect(await keyRow(h, 'key_ned')).toEqual(LIVE);
    expect(await keyDoor(h, raw)).toBe('admitted');
  }, 60_000);

  it('(i) a key revocation that cannot be written still bans the account, and says so once at error', async () => {
    const h = await boot();
    const ora = await provision(h, 'ora');
    const raw = await mintKey(h, ora.userId, 'key_ora');
    let refused = 0;
    const real = h.engine;
    const refusing = new Proxy(real, {
      get(target, prop, receiver) {
        if (prop === 'update') {
          return (object: string, data: Record<string, unknown>, options?: unknown) => {
            if (object === 'sys_api_key') {
              refused += 1;
              throw new Error('key revocation write refused (test)');
            }
            return target.update(object, data as never, options as never);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    vi.spyOn(h.manager, 'getDataEngine').mockReturnValue(refusing as never);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = await setActive(h, ora.scimId, false);
      expect(res.status, `SCIM PATCH failed: ${await res.clone().text()}`).toBe(200);
      expect(refused).toBe(1);
      const row = await userRow(h, ora.email);
      expect(isBanned(row)).toBe(true);
      expect(row).toMatchObject(SCIM_DEACTIVATED_ROW);
      expect(await keyRow(h, 'key_ora')).toEqual(LIVE);
      expect(await keyDoor(h, raw)).toBe('refused:owner_banned');
      expect(errors.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('API key revocation INCOMPLETE'))).toHaveLength(1);
    } finally {
      errors.mockRestore();
    }
  }, 60_000);
});

// ---------------------------------------------------------------------------
// (t) — a directory deactivation ends the user's calendar links
// ---------------------------------------------------------------------------

/** A calendar link `userId` owns in `org`, as the create door writes the row (hash only). */
async function calendarLink(h: Harness, userId: string, id: string, org = 'org_scim_8b'): Promise<void> {
  await h.engine.insert(
    'sys_calendar_feed',
    { id, user_id: userId, label: id, object_name: 'task', view_source: 'package', view_name: 'calendar', token_prefix: 'osc_test00', token_hash: hashApiKey(id), organization_id: org },
    SYSTEM,
  );
}
async function calendarLinks(h: Harness): Promise<string[]> {
  const rows = (await h.engine.find('sys_calendar_feed', { fields: ['id'], orderBy: [{ field: 'id', order: 'asc' }] }, SYSTEM)) as Array<{ id: string }>;
  return rows.map((row) => String(row.id));
}
/** `engine` with every calendar link delete refused. */
function refusingLinkDeletes(real: ObjectQL): ObjectQL {
  return new Proxy(real, {
    get(target, prop, receiver) {
      if (prop === 'delete') {
        return (object: string, options?: unknown) => {
          if (object === 'sys_calendar_feed') throw new Error('calendar link delete refused (test)');
          return target.delete(object, options as never);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

describe('a directory deactivation ends the user\'s calendar links, as it ends their API keys, and a re-activation restores none', () => {
  it('(t) active:false deletes every link the user owns, in every organization, as the connection\'s write; active:true restores none', async () => {
    const h = await boot();
    const uma = await provision(h, 'uma');
    const val = await provision(h, 'val');
    await calendarLink(h, uma.userId, 'cal_uma_a');
    await calendarLink(h, uma.userId, 'cal_uma_b', 'org_scim_other');
    await calendarLink(h, val.userId, 'cal_val');
    // Restored before the case ends: the engine is pooled.
    const deletes = vi.spyOn(h.engine, 'delete');
    let writers: unknown[];
    try {
      expect((await setActive(h, uma.scimId, false)).status).toBe(200);
      writers = deletes.mock.calls
        .filter(([object]) => object === 'sys_calendar_feed')
        .map(([, options]) => (options as { context?: unknown }).context);
    } finally {
      deletes.mockRestore();
    }
    expect(await calendarLinks(h), 'another person\'s link is untouched').toEqual(['cal_val']);
    expect(writers).toHaveLength(2);
    for (const context of writers) expect(context).toMatchObject({ isSystem: true, actor: SCIM_CONNECTION_ACTOR });

    const res = await setActive(h, uma.scimId, true);
    expect(res.status, `SCIM PATCH active:true failed: ${await res.clone().text()}`).toBe(200);
    expect(isBanned(await userRow(h, uma.email))).toBe(false);
    expect(await calendarLinks(h)).toEqual(['cal_val']);
  }, 60_000);

  it('(t) DELETE /Users/{id} ends them the same way', async () => {
    const h = await boot();
    const wyn = await provision(h, 'wyn');
    await calendarLink(h, wyn.userId, 'cal_wyn');
    const del = await h.send(scimRequest(h, 'DELETE', `/Users/${wyn.scimId}`));
    expect(del.status, `SCIM DELETE /Users/{id} failed: ${await del.clone().text()}`).toBe(204);
    expect(await calendarLinks(h)).toEqual([]);
  }, 60_000);

  it('(t) CONTROL: an administrator\'s ban leaves the links as they are, as it leaves the keys', async () => {
    const h = await boot();
    const xan = await provision(h, 'xan');
    await calendarLink(h, xan.userId, 'cal_xan');
    await adminBan(h, xan.userId, 'Policy violation');
    expect(await calendarLinks(h)).toEqual(['cal_xan']);
  }, 60_000);

  it('(t) a link that cannot be deleted still deprovisions the person, is said once at error, and the next inactive write ends it', async () => {
    const h = await boot();
    const yul = await provision(h, 'yul');
    await calendarLink(h, yul.userId, 'cal_yul');
    await mintKey(h, yul.userId, 'key_yul');
    const real = h.engine;
    vi.spyOn(h.manager, 'getDataEngine').mockReturnValue(refusingLinkDeletes(real) as never);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = await setActive(h, yul.scimId, false);
      expect(res.status, `SCIM PATCH failed: ${await res.clone().text()}`).toBe(200);
      expect(isBanned(await userRow(h, yul.email))).toBe(true);
      expect(await keyRow(h, 'key_yul'), 'the steps beside it still run').toEqual(SCIM_REVOKED);
      expect(await calendarLinks(h)).toEqual(['cal_yul']);
      expect(errors.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('calendar link deletion INCOMPLETE'))).toHaveLength(1);
    } finally {
      errors.mockRestore();
    }
    vi.mocked(h.manager.getDataEngine).mockReturnValue(real as never);
    expect((await setActive(h, yul.scimId, false)).status).toBe(200);
    expect(await calendarLinks(h)).toEqual([]);
  }, 60_000);
});

// ---------------------------------------------------------------------------
// (j) — a directory deactivation suspends the person's AI service accounts
// ---------------------------------------------------------------------------

/** The organization the accounts below belong to (the SCIM connection's). */
const AGENT_ORG = 'org_scim_8b';
const AGENT_OTHER_ORG = 'org_agents_other';

/**
 * An AI service account `ownerId` is accountable for, a member of `org`, with
 * one key, written as the registration door writes it (system context). The
 * owner is made a member of `org` too, as registration requires.
 */
async function agentAccount(
  h: Harness,
  ownerId: string,
  id: string,
  org = AGENT_ORG,
  ban?: { banReason: string; banExpires: Date },
): Promise<string> {
  const insert = () =>
    h.engine.insert(
      'sys_user',
      {
        id,
        name: id,
        email: `${id}@agents.example`,
        email_verified: false,
        principal_kind: 'agent',
        accountable_user_id: ownerId,
        // A row written with a ban of its own, as one stopped before the stop guard was.
        ...(ban ? { banned: true, ban_reason: ban.banReason, ban_expires: ban.banExpires } : {}),
      },
      SYSTEM,
    );
  if (ban) {
    // A row from before the rule: written with the row guard, which refuses that expiry today, detached.
    h.engine.unregisterHooksByPackage(SERVICE_ACCOUNT_ROW_GUARD_PACKAGE);
    try {
      await insert();
    } finally {
      registerServiceAccountRowGuard(h.engine, { packageId: SERVICE_ACCOUNT_ROW_GUARD_PACKAGE });
    }
  } else {
    await insert();
  }
  await h.engine.insert('sys_member', { id: `mem_${id}`, user_id: id, organization_id: org, role: 'member' }, SYSTEM);
  const ownerThere = await h.engine.find('sys_member', { where: { user_id: ownerId, organization_id: org } }, SYSTEM);
  if (!Array.isArray(ownerThere) || ownerThere.length === 0) {
    await h.engine.insert('sys_member', { id: `mem_${ownerId}_${org}`, user_id: ownerId, organization_id: org, role: 'member' }, SYSTEM);
  }
  return mintKey(h, id, `key_${id}`);
}

async function accountBan(
  h: Harness,
  id: string,
): Promise<{ banned: boolean; ban_reason: string | null; ban_cause: string | null }> {
  const row = (await h.engine.findOne('sys_user', { where: { id }, fields: ['id', 'banned', 'ban_reason', 'ban_cause'] }, SYSTEM)) as
    | Record<string, unknown>
    | null;
  expect(row, `sys_user '${id}' must exist`).toBeTruthy();
  return {
    banned: isBanned(row),
    ban_reason: (row!.ban_reason as string | null | undefined) ?? null,
    ban_cause: (row!.ban_cause as string | null | undefined) ?? null,
  };
}

// #42235: a family suspension records its closed code in `ban_cause` and no reason.
const DIRECTORY_SUSPENDED = { banned: true, ban_reason: null, ban_cause: 'owner_deactivated' };
const BAN_SUSPENDED = { banned: true, ban_reason: null, ban_cause: 'owner_banned' };
const LEFT_SUSPENDED = { banned: true, ban_reason: null, ban_cause: 'owner_left' };
const RUNNING = { banned: false, ban_reason: null, ban_cause: null };
/** An administrator's stop: their words, no cause. */
const adminStop = (reason: string) => ({ banned: true, ban_reason: reason, ban_cause: null });

/** `POST /service-account/resume` by a platform administrator, through the door's own handler. */
async function platformResume(h: Harness, accountId: string): Promise<{ status: number; code?: string }> {
  const deps: ServiceAccountLifecycleDeps = {
    getDataEngine: () => h.engine as never,
    runAtomically: (work) => work(),
  };
  const res = await runResumeServiceAccount(
    deps,
    { id: 'usr_platform_admin', isPlatformAdmin: true, activeOrganizationId: AGENT_ORG } as never,
    new Request(`${AUTH}/service-account/resume`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId: accountId }),
    }),
  );
  const error = (res.body as { error?: { code?: string } }).error;
  return { status: res.status, ...(error?.code ? { code: error.code } : {}) };
}

describe('a directory deactivation suspends the AI service accounts the person is accountable for, and a re-activation resumes none', () => {
  it('(j) active:false suspends each account in every organization; active:true leaves them suspended; resume waits for the re-activation', async () => {
    const h = await boot();
    const pia = await provision(h, 'pia');
    const other = await provision(h, 'quinn');
    const rawA = await agentAccount(h, pia.userId, 'usr_agent_pia_a');
    const rawB = await agentAccount(h, pia.userId, 'usr_agent_pia_b', AGENT_OTHER_ORG);
    const rawOther = await agentAccount(h, other.userId, 'usr_agent_quinn');
    // Control: before the directory deactivates, every account's key works.
    expect([await keyDoor(h, rawA), await keyDoor(h, rawB), await keyDoor(h, rawOther)]).toEqual(['admitted', 'admitted', 'admitted']);

    expect((await setActive(h, pia.scimId, false)).status).toBe(200);
    expect([await accountBan(h, 'usr_agent_pia_a'), await accountBan(h, 'usr_agent_pia_b')]).toEqual([DIRECTORY_SUSPENDED, DIRECTORY_SUSPENDED]);
    // Suspension is the ban: nothing is revoked, and the keys are refused on it.
    expect([await keyRow(h, 'key_usr_agent_pia_a'), await keyRow(h, 'key_usr_agent_pia_b')]).toEqual([LIVE, LIVE]);
    expect([await keyDoor(h, rawA), await keyDoor(h, rawB)]).toEqual(['refused:owner_banned', 'refused:owner_banned']);
    // Another person's account is not this person's to stop.
    expect(await accountBan(h, 'usr_agent_quinn')).toEqual(RUNNING);
    expect(await keyDoor(h, rawOther)).toBe('admitted');

    // Resume is refused while the owner is still deactivated.
    expect(await platformResume(h, 'usr_agent_pia_a')).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
    expect(await accountBan(h, 'usr_agent_pia_a')).toEqual(DIRECTORY_SUSPENDED);

    const res = await setActive(h, pia.scimId, true);
    expect(res.status, `SCIM PATCH active:true failed: ${await res.clone().text()}`).toBe(200);
    // The person's ban is lifted (the directory's to lift) …
    expect(isBanned(await userRow(h, pia.email))).toBe(false);
    // … and the accounts stay suspended: a re-activation resumes none of them.
    expect([await accountBan(h, 'usr_agent_pia_a'), await accountBan(h, 'usr_agent_pia_b')]).toEqual([DIRECTORY_SUSPENDED, DIRECTORY_SUSPENDED]);
    expect([await keyDoor(h, rawA), await keyDoor(h, rawB)]).toEqual(['refused:owner_banned', 'refused:owner_banned']);

    // An administrator's resume, with the re-activated owner kept, lets the same key work again.
    expect(await platformResume(h, 'usr_agent_pia_a')).toEqual({ status: 200 });
    expect(await accountBan(h, 'usr_agent_pia_a')).toEqual(RUNNING);
    expect(await keyDoor(h, rawA)).toBe('admitted');
    expect(await accountBan(h, 'usr_agent_pia_b')).toEqual(DIRECTORY_SUSPENDED);
  }, 60_000);

  it('(j) DELETE /Users/{id} suspends them the same way; a re-link through the tombstone resumes none', async () => {
    const h = await boot();
    const body = {
      schemas: [USER_SCHEMA],
      userName: 'rio@example.com',
      externalId: 'ext-rio',
      name: { givenName: 'rio', familyName: 'Example' },
      displayName: 'rio Example',
      emails: [{ value: 'rio@example.com', primary: true, type: 'work' }],
      active: true,
    };
    const created = await h.send(scimRequest(h, 'POST', '/Users', body));
    expect(created.status, `SCIM POST /Users failed: ${await created.clone().text()}`).toBe(201);
    const scimId = ((await created.json()) as { id: string }).id;
    const userId = String((await userRow(h, 'rio@example.com'))!.id);
    const raw = await agentAccount(h, userId, 'usr_agent_rio');

    const del = await h.send(scimRequest(h, 'DELETE', `/Users/${scimId}`));
    expect(del.status, `SCIM DELETE /Users/{id} failed: ${await del.clone().text()}`).toBe(204);
    expect(await accountBan(h, 'usr_agent_rio')).toEqual(DIRECTORY_SUSPENDED);
    expect(await keyDoor(h, raw)).toBe('refused:owner_banned');

    const again = await h.send(scimRequest(h, 'POST', '/Users', body));
    expect(again.status, `SCIM re-link POST /Users failed: ${await again.clone().text()}`).toBe(201);
    expect(isBanned(await userRow(h, 'rio@example.com'))).toBe(false);
    expect(await accountBan(h, 'usr_agent_rio')).toEqual(DIRECTORY_SUSPENDED);
    expect(await keyDoor(h, raw)).toBe('refused:owner_banned');
  }, 60_000);

  it('(j) an account already suspended keeps its own reason', async () => {
    const h = await boot();
    const sol = await provision(h, 'sol');
    await agentAccount(h, sol.userId, 'usr_agent_sol_left');
    await h.engine.update('sys_user', { id: 'usr_agent_sol_left', banned: true, ban_reason: SERVICE_ACCOUNT_OWNER_LEFT_REASON, ban_expires: null }, SYSTEM);
    await agentAccount(h, sol.userId, 'usr_agent_sol_stopped');
    await h.engine.update('sys_user', { id: 'usr_agent_sol_stopped', banned: true, ban_reason: 'Stopped by a platform administrator', ban_expires: null }, SYSTEM);

    expect((await setActive(h, sol.scimId, false)).status).toBe(200);
    expect(await accountBan(h, 'usr_agent_sol_left')).toEqual({ banned: true, ban_reason: SERVICE_ACCOUNT_OWNER_LEFT_REASON, ban_cause: null });
    expect(await accountBan(h, 'usr_agent_sol_stopped')).toEqual(adminStop('Stopped by a platform administrator'));
  }, 60_000);

  it('(j) an administrator\'s ban of the owner suspends the account too, with its own reason, and an unban resumes none', async () => {
    const h = await boot();
    const tam = await provision(h, 'tam');
    const other = await provision(h, 'una');
    const raw = await agentAccount(h, tam.userId, 'usr_agent_tam');
    const rawB = await agentAccount(h, tam.userId, 'usr_agent_tam_b', AGENT_OTHER_ORG);
    const rawOther = await agentAccount(h, other.userId, 'usr_agent_una');

    expect(await adminBan(h, tam.userId, 'Policy violation')).toMatchObject({ serviceAccounts: 2, failed: 0, complete: true });
    expect([await accountBan(h, 'usr_agent_tam'), await accountBan(h, 'usr_agent_tam_b')]).toEqual([BAN_SUSPENDED, BAN_SUSPENDED]);
    // Suspension is the ban: nothing is revoked, and the keys are refused on it.
    expect([await keyRow(h, 'key_usr_agent_tam'), await keyRow(h, 'key_usr_agent_tam_b')]).toEqual([LIVE, LIVE]);
    expect([await keyDoor(h, raw), await keyDoor(h, rawB)]).toEqual(['refused:owner_banned', 'refused:owner_banned']);
    // Another person's account is not this person's to stop.
    expect(await accountBan(h, 'usr_agent_una')).toEqual(RUNNING);
    expect(await keyDoor(h, rawOther)).toBe('admitted');

    // Resume is refused while the owner is banned …
    expect(await platformResume(h, 'usr_agent_tam')).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
    // … an unban lifts the person's ban only …
    await adminUnban(h, tam.userId);
    expect(isBanned(await userRow(h, tam.email))).toBe(false);
    expect([await accountBan(h, 'usr_agent_tam'), await accountBan(h, 'usr_agent_tam_b')]).toEqual([BAN_SUSPENDED, BAN_SUSPENDED]);
    expect(await keyDoor(h, raw)).toBe('refused:owner_banned');
    // … and an administrator's resume, with the unbanned owner kept, lets the same key work again.
    expect(await platformResume(h, 'usr_agent_tam')).toEqual({ status: 200 });
    expect(await keyDoor(h, raw)).toBe('admitted');
    expect(await accountBan(h, 'usr_agent_tam_b')).toEqual(BAN_SUSPENDED);
  }, 60_000);

  it('(j) a suspension that cannot be written still deprovisions the person, and says so once at error', async () => {
    const h = await boot();
    const uma = await provision(h, 'uma');
    const raw = await agentAccount(h, uma.userId, 'usr_agent_uma');
    let refused = 0;
    const real = h.engine;
    const refusing = new Proxy(real, {
      get(target, prop, receiver) {
        if (prop === 'update') {
          return (object: string, data: Record<string, unknown>, options?: unknown) => {
            if (object === 'sys_user' && data?.id === 'usr_agent_uma') {
              refused += 1;
              throw new Error('account suspension write refused (test)');
            }
            return target.update(object, data as never, options as never);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    vi.spyOn(h.manager, 'getDataEngine').mockReturnValue(refusing as never);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = await setActive(h, uma.scimId, false);
      expect(res.status, `SCIM PATCH failed: ${await res.clone().text()}`).toBe(200);
      expect(refused).toBe(1);
      const row = await userRow(h, uma.email);
      expect(isBanned(row)).toBe(true);
      expect(row).toMatchObject(SCIM_DEACTIVATED_ROW);
      expect(await accountBan(h, 'usr_agent_uma')).toEqual(RUNNING);
      expect(await keyDoor(h, raw)).toBe('admitted');
      expect(errors.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('AI service account suspension INCOMPLETE'))).toHaveLength(1);
    } finally {
      errors.mockRestore();
    }

    // The next directory write that leaves the person inactive (here an
    // attribute sync) retries it.
    vi.mocked(h.manager.getDataEngine).mockReturnValue(real as never);
    expect((await setDisplayName(h, uma.scimId, 'uma Renamed')).status).toBe(200);
    expect(await accountBan(h, 'usr_agent_uma')).toEqual(DIRECTORY_SUSPENDED);
  }, 60_000);
});

// ---------------------------------------------------------------------------
// (k) — an account disabled by any door keeps nothing running in its name
// ---------------------------------------------------------------------------

/** The platform administrator's door deps for register and set-owner, over the harness engine. */
function doorDeps(h: Harness) {
  return {
    getDataEngine: () => h.engine as never,
    addMember: async ({ userId, organizationId }: { userId: string; organizationId: string }) => {
      await h.engine.insert('sys_member', { id: `mem_${userId}_${organizationId}`, user_id: userId, organization_id: organizationId, role: 'member' }, SYSTEM);
    },
    runAtomically: <T,>(work: () => Promise<T>) => work(),
  };
}
const PLATFORM_ADMIN = { id: 'usr_platform_admin', isPlatformAdmin: true, activeOrganizationId: AGENT_ORG } as never;
const doorRequest = (path: string, body: unknown) =>
  new Request(`${AUTH}/service-account/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const verdictOf = (res: { status: number; body: unknown }) => {
  const error = (res.body as { error?: { code?: string; fields?: Array<{ field: string }> } }).error;
  return { status: res.status, ...(error?.code ? { code: error.code } : {}), ...(error?.fields ? { fields: error.fields.map((f) => f.field) } : {}) };
};
/** `POST /service-account/register` by a platform administrator in {@link AGENT_ORG}, naming `ownerId`. */
const register = async (h: Harness, ownerId: string, name: string) =>
  verdictOf(await runRegisterServiceAccount(doorDeps(h), PLATFORM_ADMIN, doorRequest('register', { name, ownerId })));
/** `POST /service-account/set-owner` by a platform administrator. */
const setOwner = async (h: Harness, accountId: string, ownerId: string) =>
  verdictOf(await runSetServiceAccountOwner(doorDeps(h) as never, PLATFORM_ADMIN, doorRequest('set-owner', { userId: accountId, ownerId })));
/** A person the harness provisions, a member of {@link AGENT_ORG} as an owner must be. */
async function member(h: Harness, localPart: string): Promise<Provisioned> {
  const person = await provision(h, localPart);
  await h.engine.insert('sys_member', { id: `mem_${person.userId}_${AGENT_ORG}`, user_id: person.userId, organization_id: AGENT_ORG, role: 'member' }, SYSTEM);
  return person;
}
async function accountsOwnedBy(h: Harness, ownerId: string): Promise<number> {
  const rows = await h.engine.find('sys_user', { where: { accountable_user_id: ownerId }, fields: ['id'] }, SYSTEM);
  return Array.isArray(rows) ? rows.length : 0;
}

describe('an AI service account runs only while its accountable owner\'s account is active, whichever door disabled it', () => {
  it('(k) a timed ban that expires leaves the accounts suspended; resume is allowed once the owner\'s ban no longer holds', async () => {
    const h = await boot();
    const vic = await provision(h, 'vic');
    const raw = await agentAccount(h, vic.userId, 'usr_agent_vic');

    expect(await adminBan(h, vic.userId, 'Cooling off', 2)).toMatchObject({ serviceAccounts: 1, complete: true });
    expect(await accountBan(h, 'usr_agent_vic')).toEqual(BAN_SUSPENDED);
    expect(await platformResume(h, 'usr_agent_vic')).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });

    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(Date.now() + 5_000);
    // The owner's ban has expired; the account's suspension has none.
    expect(await accountBan(h, 'usr_agent_vic')).toEqual(BAN_SUSPENDED);
    expect(await keyDoor(h, raw)).toBe('refused:owner_banned');
    expect(await platformResume(h, 'usr_agent_vic')).toEqual({ status: 200 });
    expect(await keyDoor(h, raw)).toBe('admitted');
  }, 60_000);

  it('(k) a deactivation over an administrator\'s ban: the account keeps the ban\'s reason, and resume is refused while either holds', async () => {
    const h = await boot();
    const wes = await provision(h, 'wes');
    await agentAccount(h, wes.userId, 'usr_agent_wes');

    await adminBan(h, wes.userId, 'Policy violation');
    expect((await setActive(h, wes.scimId, false)).status).toBe(200);
    // The person's ban keeps the administrator's reason; the account its first suspension.
    expect((await userRow(h, wes.email))?.ban_reason).toBe('Policy violation');
    expect(await accountBan(h, 'usr_agent_wes')).toEqual(BAN_SUSPENDED);
    expect(await platformResume(h, 'usr_agent_wes')).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
  }, 60_000);

  it('(k) register refuses an owner banned by an administrator or deactivated by the directory, and writes nothing', async () => {
    const h = await boot();
    const banned = await member(h, 'xia');
    const deactivated = await member(h, 'yan');
    const active = await member(h, 'zed');
    await adminBan(h, banned.userId);
    expect((await setActive(h, deactivated.scimId, false)).status).toBe(200);

    for (const owner of [banned, deactivated]) {
      expect(await register(h, owner.userId, `agent of ${owner.email}`)).toEqual({ status: 400, code: 'VALIDATION_FAILED', fields: ['ownerId'] });
      expect(await accountsOwnedBy(h, owner.userId), 'no account is written').toBe(0);
    }
    // The control: an active member is accepted.
    expect(await register(h, active.userId, 'agent of zed')).toEqual({ status: 201 });
    expect(await accountsOwnedBy(h, active.userId)).toBe(1);

    // An owner whose ban is lifted is accountable again.
    await adminUnban(h, banned.userId);
    expect(await register(h, banned.userId, 'agent of xia')).toEqual({ status: 201 });
  }, 60_000);

  it('(k) set-owner refuses to name a disabled person, by either door; an active person is named', async () => {
    const h = await boot();
    const ada = await member(h, 'ada');
    await agentAccount(h, ada.userId, 'usr_agent_ada');
    const banned = await member(h, 'bea');
    const deactivated = await member(h, 'cyd');
    const active = await member(h, 'dov');
    await adminBan(h, banned.userId);
    expect((await setActive(h, deactivated.scimId, false)).status).toBe(200);

    for (const owner of [banned, deactivated]) {
      expect(await setOwner(h, 'usr_agent_ada', owner.userId)).toEqual({ status: 400, code: 'VALIDATION_FAILED', fields: ['ownerId'] });
    }
    const [account] = (await h.engine.find('sys_user', { where: { id: 'usr_agent_ada' }, fields: ['accountable_user_id'] }, SYSTEM)) as Array<Record<string, unknown>>;
    expect(account.accountable_user_id, 'the owner is unchanged').toBe(ada.userId);
    expect(await setOwner(h, 'usr_agent_ada', active.userId)).toEqual({ status: 200 });
  }, 60_000);

  it('(k) an AI service account is resumed only through the door that checks its owner: the administrator\'s unban refuses its row and writes nothing', async () => {
    const h = await boot();
    const banned = await member(h, 'eli');
    const deactivated = await member(h, 'fay');
    const rawBanned = await agentAccount(h, banned.userId, 'usr_agent_eli');
    const rawDeactivated = await agentAccount(h, deactivated.userId, 'usr_agent_fay');
    await adminBan(h, banned.userId, 'Policy violation');
    expect((await setActive(h, deactivated.scimId, false)).status).toBe(200);
    const before = [await accountBan(h, 'usr_agent_eli'), await accountBan(h, 'usr_agent_fay')];
    expect(before).toEqual([BAN_SUSPENDED, DIRECTORY_SUSPENDED]);

    // The account's own row, by either door that disabled its owner: refused, nothing lifted, nothing audited.
    const audited = [await auditRowsFor(h, 'usr_agent_eli'), await auditRowsFor(h, 'usr_agent_fay')];
    for (const id of ['usr_agent_eli', 'usr_agent_fay']) {
      expect(await adminUnbanVerdict(h, id)).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
    }
    expect([await accountBan(h, 'usr_agent_eli'), await accountBan(h, 'usr_agent_fay')]).toEqual(before);
    expect([await auditRowsFor(h, 'usr_agent_eli'), await auditRowsFor(h, 'usr_agent_fay')]).toEqual(audited);
    expect([await keyDoor(h, rawBanned), await keyDoor(h, rawDeactivated)]).toEqual(['refused:owner_banned', 'refused:owner_banned']);

    // With the owner active again the unban door still refuses the account's row; resume lifts it.
    await adminUnban(h, banned.userId);
    expect(await adminUnbanVerdict(h, 'usr_agent_eli')).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
    expect(await accountBan(h, 'usr_agent_eli')).toEqual(BAN_SUSPENDED);
    expect(await platformResume(h, 'usr_agent_eli')).toEqual({ status: 200 });
    expect(await keyDoor(h, rawBanned)).toBe('admitted');

    // The control: the same door still lifts a person's ban.
    expect(isBanned(await userRow(h, banned.email))).toBe(false);
  }, 60_000);
});

describe('an AI service account\'s stop is lifted only through resume, whichever writer reaches its row', () => {
  it('(k) the administrator\'s ban of a suspended account takes no expiry, and takes over the stop its owner\'s ban wrote: the key stays refused after the expiry it asked for', async () => {
    const h = await boot();
    const gus = await member(h, 'gus');
    const raw = await agentAccount(h, gus.userId, 'usr_agent_gus');
    await adminBan(h, gus.userId, 'Policy violation');
    expect(await accountBan(h, 'usr_agent_gus')).toEqual(BAN_SUSPENDED);
    expect(await auditRowsFor(h, gus.userId), 'the count sees a ban that committed').toBeGreaterThan(0);
    const audited = await auditRowsFor(h, 'usr_agent_gus');

    // A timed ban on the account's own row: refused, nothing written.
    expect(await adminBanVerdict(h, { userId: 'usr_agent_gus', banReason: 'Cooling off', banExpiresIn: 2 })).toEqual({
      status: 400,
      code: 'INVALID_REQUEST',
    });
    expect(await accountBan(h, 'usr_agent_gus')).toEqual(BAN_SUSPENDED);
    expect(await accountBanExpiry(h, 'usr_agent_gus')).toBeNull();
    expect(await auditRowsFor(h, 'usr_agent_gus'), 'a refused ban writes no audit row').toBe(audited);

    // A ban without an expiry on a stop its own family wrote: the administrator's reason replaces it, as on any
    // user, so only a platform administrator resumes it; the ban is audited.
    const again = await adminBanVerdict(h, { userId: 'usr_agent_gus', banReason: 'Rewritten' });
    expect(again).toMatchObject({ status: 200, data: { banned: true, banReason: 'Rewritten' } });
    expect(again.data?.alreadySuspended).toBeUndefined();
    expect(await accountBan(h, 'usr_agent_gus')).toEqual(adminStop('Rewritten'));
    expect(await accountBanExpiry(h, 'usr_agent_gus')).toBeNull();
    expect(await auditRowsFor(h, 'usr_agent_gus')).toBe(audited + 1);

    // A stop that is a platform administrator's already keeps its reason: answered as it stands, nothing written.
    const third = await adminBanVerdict(h, { userId: 'usr_agent_gus', banReason: 'Third' });
    expect(third).toMatchObject({ status: 200, data: { banned: true, banReason: 'Rewritten', alreadySuspended: true } });
    expect(await accountBan(h, 'usr_agent_gus')).toEqual(adminStop('Rewritten'));
    expect(await auditRowsFor(h, 'usr_agent_gus'), 'an unchanged ban writes no audit row').toBe(audited + 1);

    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(Date.now() + 5_000);
    expect(await keyDoor(h, raw)).toBe('refused:owner_banned');
    expect(await platformResume(h, 'usr_agent_gus')).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
  }, 60_000);

  it('(k) the vendor\'s user write lifts, times or relabels no account\'s stop; resume still lifts it once the owner is active', async () => {
    const h = await boot();
    const hal = await member(h, 'hal');
    const raw = await agentAccount(h, hal.userId, 'usr_agent_hal');
    await adminBan(h, hal.userId, 'Policy violation');
    const ctx = await h.manager.getAuthContext();

    // A write of the account's ban columns through the auth adapter, as any vendor route makes one.
    for (const data of [
      { banned: false, banReason: null, banExpires: null },
      { banExpires: new Date(Date.now() + 2_000) },
      { banReason: 'Relabelled' },
    ]) {
      const refused = await ctx.internalAdapter.updateUser('usr_agent_hal', data).then(
        () => undefined,
        (e: { statusCode?: number; body?: { code?: string } }) => ({ status: e?.statusCode, code: e?.body?.code }),
      );
      expect(refused, JSON.stringify(data)).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
    }
    expect(await accountBan(h, 'usr_agent_hal')).toEqual(BAN_SUSPENDED);
    expect(await accountBanExpiry(h, 'usr_agent_hal')).toBeNull();
    expect(await keyDoor(h, raw)).toBe('refused:owner_banned');

    // The control: the same write lifts a person's ban, and resume lifts the account's.
    await ctx.internalAdapter.updateUser(hal.userId, { banned: false, banReason: null, banExpires: null });
    expect(isBanned(await userRow(h, hal.email))).toBe(false);
    expect(await platformResume(h, 'usr_agent_hal')).toEqual({ status: 200 });
    expect(await keyDoor(h, raw)).toBe('admitted');
  }, 60_000);

  it('(k) the owner\'s ban suspends an account whose own timed ban has lapsed, and makes one still in force last', async () => {
    const h = await boot();
    const ivy = await member(h, 'ivy');
    const past = new Date(Date.now() - 60_000);
    const soon = new Date(Date.now() + 2_000);
    const rawLapsed = await agentAccount(h, ivy.userId, 'usr_agent_ivy_lapsed', AGENT_ORG, { banReason: 'Cooling off', banExpires: past });
    const rawTimed = await agentAccount(h, ivy.userId, 'usr_agent_ivy_timed', AGENT_ORG, { banReason: 'Cooling off', banExpires: soon });
    expect(await keyDoor(h, rawLapsed), 'CONTROL: the row as stored, before it is re-judged').toBe('admitted');

    expect(await adminBan(h, ivy.userId, 'Policy violation')).toMatchObject({ serviceAccounts: 2, complete: true });
    // The lapsed one is suspended for the owner's ban; the timed one keeps its reason and loses its expiry.
    expect(await accountBan(h, 'usr_agent_ivy_lapsed')).toEqual(BAN_SUSPENDED);
    expect(await accountBan(h, 'usr_agent_ivy_timed')).toEqual(adminStop('Cooling off'));
    expect(await accountBanExpiry(h, 'usr_agent_ivy_lapsed')).toBeNull();
    expect(await accountBanExpiry(h, 'usr_agent_ivy_timed')).toBeNull();

    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(Date.now() + 5_000);
    expect([await keyDoor(h, rawLapsed), await keyDoor(h, rawTimed)]).toEqual(['refused:owner_banned', 'refused:owner_banned']);
  }, 60_000);

  it('(k) a platform administrator\'s ban of an account its owner suspended takes the stop over: the organization administrator\'s resume is refused, the key with it', async () => {
    const h = await boot();
    const kim = await member(h, 'kim');
    const lee = await orgAdministrator(h, 'lee');
    const raw = await agentAccount(h, kim.userId, 'usr_agent_kim');
    expect(await lifecycleAs(h, 'suspend', kim.userId, 'usr_agent_kim')).toEqual({ status: 200 });
    expect(await accountBan(h, 'usr_agent_kim')).toEqual({ banned: true, ban_reason: null, ban_cause: 'service_account_suspended' });

    const ban = await adminBanVerdict(h, { userId: 'usr_agent_kim', banReason: 'Abuse' });
    expect(ban).toMatchObject({ status: 200, data: { banned: true, banReason: 'Abuse' } });
    expect(ban.data?.alreadySuspended).toBeUndefined();
    expect(await accountBan(h, 'usr_agent_kim')).toEqual(adminStop('Abuse'));

    // The stop is a platform administrator's now: the organization administrator lifts nothing, and the key stays refused.
    expect(await lifecycleAs(h, 'resume', lee.userId, 'usr_agent_kim')).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
    expect(await accountBan(h, 'usr_agent_kim')).toEqual(adminStop('Abuse'));
    expect(await keyDoor(h, raw)).toBe('refused:owner_banned');

    // The control: a platform administrator's resume, with the owner active, lifts it.
    expect(await platformResume(h, 'usr_agent_kim')).toEqual({ status: 200 });
    expect(await keyDoor(h, raw)).toBe('admitted');
  }, 60_000);

  it('#42235 (k) the same takeover of a stop stored before the cause existed (the English reason, no cause): the organization administrator\'s resume is refused after it', async () => {
    const h = await boot();
    const kai = await member(h, 'kai');
    const lee = await orgAdministrator(h, 'lee');
    const raw = await agentAccount(h, kai.userId, 'usr_agent_kai');
    await h.engine.update(
      'sys_user',
      { id: 'usr_agent_kai', banned: true, ban_reason: `${SERVICE_ACCOUNT_SUSPENDED_REASON}: Paused`, ban_cause: null, ban_expires: null },
      SYSTEM,
    );

    const ban = await adminBanVerdict(h, { userId: 'usr_agent_kai', banReason: 'Abuse' });
    expect(ban).toMatchObject({ status: 200, data: { banned: true, banReason: 'Abuse' } });
    expect(ban.data?.alreadySuspended).toBeUndefined();
    expect(await accountBan(h, 'usr_agent_kai')).toEqual(adminStop('Abuse'));
    expect(await lifecycleAs(h, 'resume', lee.userId, 'usr_agent_kai')).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
    expect(await keyDoor(h, raw)).toBe('refused:owner_banned');
  }, 60_000);

  it('#42235 (k) a takeover with no reason given stores none: the stop is a platform administrator\'s, with neither reason nor cause', async () => {
    const h = await boot();
    const kit = await member(h, 'kit');
    const lee = await orgAdministrator(h, 'lee');
    await agentAccount(h, kit.userId, 'usr_agent_kit');
    expect(await lifecycleAs(h, 'suspend', kit.userId, 'usr_agent_kit')).toEqual({ status: 200 });

    const ban = await adminBanVerdict(h, { userId: 'usr_agent_kit' });
    expect(ban).toMatchObject({ status: 200, data: { banned: true, banReason: null } });
    expect(await accountBan(h, 'usr_agent_kit')).toEqual({ banned: true, ban_reason: null, ban_cause: null });
    expect(await lifecycleAs(h, 'resume', lee.userId, 'usr_agent_kit')).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
  }, 60_000);

  it('(k) the administrator\'s ban clears an expiry from an account\'s own timed ban: a lapsed one is banned for good, one in force lasts and is audited', async () => {
    const h = await boot();
    const max = await member(h, 'max');
    const rawLapsed = await agentAccount(h, max.userId, 'usr_agent_max_lapsed', AGENT_ORG, {
      banReason: 'Cooling off',
      banExpires: new Date(Date.now() - 60_000),
    });
    const rawTimed = await agentAccount(h, max.userId, 'usr_agent_max_timed', AGENT_ORG, {
      banReason: 'Cooling off',
      banExpires: new Date(Date.now() + 2_000),
    });
    expect(await keyDoor(h, rawLapsed), 'CONTROL: the row as stored, before it is re-judged').toBe('admitted');

    // The lapsed ban: banned again, with no expiry left behind.
    expect(await adminBanVerdict(h, { userId: 'usr_agent_max_lapsed', banReason: 'Abuse' })).toMatchObject({
      status: 200,
      data: { banned: true, banReason: 'Abuse' },
    });
    expect(await accountBan(h, 'usr_agent_max_lapsed')).toEqual(adminStop('Abuse'));
    expect(await accountBanExpiry(h, 'usr_agent_max_lapsed')).toBeNull();
    expect(await keyDoor(h, rawLapsed)).toBe('refused:owner_banned');

    // The ban in force, a platform administrator's: its reason kept, its expiry cleared, and that write audited.
    const audited = await auditRowsFor(h, 'usr_agent_max_timed');
    expect(await adminBanVerdict(h, { userId: 'usr_agent_max_timed', banReason: 'Abuse' })).toMatchObject({
      status: 200,
      data: { banned: true, banReason: 'Cooling off', alreadySuspended: true },
    });
    expect(await accountBan(h, 'usr_agent_max_timed')).toEqual(adminStop('Cooling off'));
    expect(await accountBanExpiry(h, 'usr_agent_max_timed')).toBeNull();
    expect(await auditRowsFor(h, 'usr_agent_max_timed')).toBe(audited + 1);

    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(Date.now() + 5_000);
    expect(await keyDoor(h, rawTimed)).toBe('refused:owner_banned');
  }, 60_000);

  it('(k) a multi-row write of the ban columns is judged on each row it matches: the lift is refused and no row changes', async () => {
    const h = await boot();
    const oli = await member(h, 'oli');
    const rawA = await agentAccount(h, oli.userId, 'usr_agent_oli_a');
    await agentAccount(h, oli.userId, 'usr_agent_oli_b');
    await adminBan(h, oli.userId, 'Policy violation');

    const refused = await h.engine
      .update(
        'sys_user',
        { banned: false, ban_reason: null, ban_expires: null },
        { where: { accountable_user_id: oli.userId }, multi: true, ...SYSTEM } as never,
      )
      .then(() => undefined, (e: { code?: string; status?: number }) => ({ code: e?.code, status: e?.status }));
    expect(refused).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
    expect([await accountBan(h, 'usr_agent_oli_a'), await accountBan(h, 'usr_agent_oli_b')]).toEqual([BAN_SUSPENDED, BAN_SUSPENDED]);
    expect(await keyDoor(h, rawA)).toBe('refused:owner_banned');
  }, 60_000);
});

describe('an AI service account stored with a timed ban is re-judged at boot until the pass is recorded', () => {
  /** Disable `userId` the way a row from before the stop guard was: a direct write, no door suspending anything. */
  const disableDirectly = (h: Harness, userId: string, reason: string) =>
    h.engine.update('sys_user', { id: userId, banned: true, ban_reason: reason, ban_expires: null }, SYSTEM);
  const ledgerRow = (h: Harness) =>
    h.engine.findOne('sys_migration', { where: { id: SERVICE_ACCOUNT_TIMED_BAN_HEAL_MIGRATION_ID }, fields: ['id', 'details'] }, SYSTEM) as Promise<
      Record<string, unknown> | null
    >;
  const quietLogger = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

  it('(k) a ban in force lasts; a lapsed one is suspended when its owner is disabled and left when the owner is active; the pass is recorded and runs once', async () => {
    const h = await boot();
    const ana = await member(h, 'ana_heal');
    const ben = await member(h, 'ben_heal');
    const cy = await member(h, 'cy_heal');
    const past = new Date(Date.now() - 60_000);
    const soon = new Date(Date.now() + 2_000);
    const rawTimed = await agentAccount(h, ana.userId, 'usr_agent_heal_a_timed', AGENT_ORG, { banReason: 'Cooling off', banExpires: soon });
    const rawActive = await agentAccount(h, ana.userId, 'usr_agent_heal_b_active', AGENT_ORG, { banReason: 'Cooling off', banExpires: past });
    const rawBanned = await agentAccount(h, ben.userId, 'usr_agent_heal_c_banned', AGENT_ORG, { banReason: 'Cooling off', banExpires: past });
    const rawGone = await agentAccount(h, cy.userId, 'usr_agent_heal_d_deactivated', AGENT_ORG, { banReason: 'Cooling off', banExpires: past });
    await disableDirectly(h, ben.userId, 'Policy violation');
    await disableDirectly(h, cy.userId, SCIM_DEACTIVATION_BAN_REASON);
    expect([await keyDoor(h, rawBanned), await keyDoor(h, rawGone)], 'CONTROL: the row as stored, before it is re-judged').toEqual(['admitted', 'admitted']);

    const logger = quietLogger();
    // Two rows a page: the walk crosses page boundaries.
    const first = await runOneTimeServiceAccountTimedBanHeal(h.engine, logger, { pageSize: 2 });
    expect(first.status).toBe('ran');
    expect(first.summary).toMatchObject({
      scanned: 4,
      madeLasting: ['usr_agent_heal_a_timed'],
      suspended: ['usr_agent_heal_c_banned', 'usr_agent_heal_d_deactivated'],
      leftLapsed: ['usr_agent_heal_b_active'],
      failed: [],
    });
    expect(await accountBan(h, 'usr_agent_heal_a_timed')).toEqual(adminStop('Cooling off'));
    expect(await accountBanExpiry(h, 'usr_agent_heal_a_timed')).toBeNull();
    expect(await accountBan(h, 'usr_agent_heal_c_banned')).toEqual(BAN_SUSPENDED);
    expect(await accountBan(h, 'usr_agent_heal_d_deactivated')).toEqual(DIRECTORY_SUSPENDED);
    expect([await accountBanExpiry(h, 'usr_agent_heal_c_banned'), await accountBanExpiry(h, 'usr_agent_heal_d_deactivated')]).toEqual([null, null]);
    // The active owner's account is not resumed by the pass: its row is as it was, and it runs.
    expect(await accountBan(h, 'usr_agent_heal_b_active')).toEqual(adminStop('Cooling off'));
    expect(await accountBanExpiry(h, 'usr_agent_heal_b_active')).not.toBeNull();
    expect(await keyDoor(h, rawActive)).toBe('admitted');
    // Every verdict that changed or left a row names its accounts.
    const named = (phrase: string) =>
      logger.info.mock.calls.filter((c) => String(c[0]).includes(phrase)).map((c) => (c[1] as { accountIds?: string[] })?.accountIds);
    expect(named('timed ban in force now hold it')).toEqual([['usr_agent_heal_a_timed']]);
    expect(named('has lapsed were suspended')).toEqual([['usr_agent_heal_c_banned', 'usr_agent_heal_d_deactivated']]);
    expect(named('has lapsed were left')).toEqual([['usr_agent_heal_b_active']]);
    expect(await ledgerRow(h)).toMatchObject({ id: SERVICE_ACCOUNT_TIMED_BAN_HEAL_MIGRATION_ID });

    // Recorded: a later boot reads the record and changes nothing, even on a row the pass would have healed.
    await agentAccount(h, ana.userId, 'usr_agent_heal_e_later', AGENT_ORG, { banReason: 'Cooling off', banExpires: soon });
    expect((await runOneTimeServiceAccountTimedBanHeal(h.engine, logger)).status).toBe('already-run');
    expect(await accountBanExpiry(h, 'usr_agent_heal_e_later')).not.toBeNull();

    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(Date.now() + 5_000);
    expect([await keyDoor(h, rawTimed), await keyDoor(h, rawBanned), await keyDoor(h, rawGone)]).toEqual([
      'refused:owner_banned',
      'refused:owner_banned',
      'refused:owner_banned',
    ]);
  }, 60_000);

  it('(k) a lapsed ban whose owner holds no membership in the account\'s organization is suspended as the owner\'s leaving; a retired account is left', async () => {
    const h = await boot();
    const gil = await member(h, 'gil_heal');
    const hal = await member(h, 'hal_heal');
    const past = new Date(Date.now() - 60_000);
    const rawLeft = await agentAccount(h, gil.userId, 'usr_agent_heal_g_left', AGENT_ORG, { banReason: 'Cooling off', banExpires: past });
    await agentAccount(h, hal.userId, 'usr_agent_heal_h_retired', AGENT_ORG, { banReason: 'Cooling off', banExpires: past });
    // The owner's membership ends with no door suspending anything (a row from before the owner-leaves trigger):
    // the owner's account stays active, so only the membership says they are no longer accountable here.
    await h.engine.delete('sys_member', { where: { id: `mem_${gil.userId}_${AGENT_ORG}` }, ...SYSTEM } as never);
    // A retired account: no membership that holds now.
    await h.engine.delete('sys_member', { where: { id: 'mem_usr_agent_heal_h_retired' }, ...SYSTEM } as never);
    expect(await keyDoor(h, rawLeft), 'CONTROL: the row as stored, before it is re-judged').toBe('admitted');

    const pass = await runOneTimeServiceAccountTimedBanHeal(h.engine, quietLogger());
    expect(pass.status).toBe('ran');
    expect(pass.summary).toMatchObject({
      scanned: 2,
      madeLasting: [],
      suspended: ['usr_agent_heal_g_left'],
      leftLapsed: [],
      retired: ['usr_agent_heal_h_retired'],
      failed: [],
    });
    expect(await accountBan(h, 'usr_agent_heal_g_left')).toEqual(LEFT_SUSPENDED);
    expect(await accountBanExpiry(h, 'usr_agent_heal_g_left')).toBeNull();
    expect(await keyDoor(h, rawLeft)).toBe('refused:owner_banned');
    // The resume door judges the same owner the same way: nobody accountable in the organization.
    expect(await platformResume(h, 'usr_agent_heal_g_left')).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
    // The retired account's row is as it was.
    expect(await accountBan(h, 'usr_agent_heal_h_retired')).toEqual(adminStop('Cooling off'));
    expect(await accountBanExpiry(h, 'usr_agent_heal_h_retired')).not.toBeNull();
  }, 60_000);

  it('(k) a pass with a failed write records nothing and logs it at error; the next boot runs it again and finishes', async () => {
    const h = await boot();
    const dee = await member(h, 'dee_heal');
    await agentAccount(h, dee.userId, 'usr_agent_heal_e', AGENT_ORG, { banReason: 'Cooling off', banExpires: new Date(Date.now() + 60_000) });
    const failing = new Proxy(h.engine, {
      get(target, prop, receiver) {
        if (prop === 'update') {
          return async () => {
            throw new Error('the store is read-only');
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const logger = quietLogger();
    const failed = await runOneTimeServiceAccountTimedBanHeal(failing, logger);
    expect(failed.status).toBe('incomplete');
    expect(logger.error.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('timed-ban re-judgement did not finish'))).toHaveLength(1);
    expect(await ledgerRow(h)).toBeNull();
    expect(await accountBanExpiry(h, 'usr_agent_heal_e')).not.toBeNull();

    const again = await runOneTimeServiceAccountTimedBanHeal(h.engine, quietLogger());
    expect(again.status).toBe('ran');
    expect(await accountBanExpiry(h, 'usr_agent_heal_e')).toBeNull();
    expect(await ledgerRow(h)).toMatchObject({ id: SERVICE_ACCOUNT_TIMED_BAN_HEAL_MIGRATION_ID });
  }, 60_000);

  it('(k) a pass that cannot read the accounts throws nothing into boot, writes and records nothing, and logs it at error', async () => {
    const h = await boot();
    const fay = await member(h, 'fay_heal');
    await agentAccount(h, fay.userId, 'usr_agent_heal_f', AGENT_ORG, { banReason: 'Cooling off', banExpires: new Date(Date.now() + 60_000) });
    const unreadable = new Proxy(h.engine, {
      get(target, prop, receiver) {
        if (prop === 'find') {
          return async (object: string, ...rest: unknown[]) => {
            if (object === 'sys_user') throw new Error('the store is unreachable');
            return (target.find as (...a: unknown[]) => unknown).call(target, object, ...rest);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const logger = quietLogger();
    const pass = await runOneTimeServiceAccountTimedBanHeal(unreadable, logger);
    expect(pass.status).toBe('incomplete');
    expect(logger.error.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('could not be read in full'))).toHaveLength(1);
    expect(await ledgerRow(h)).toBeNull();
    expect(await accountBanExpiry(h, 'usr_agent_heal_f')).not.toBeNull();
  }, 60_000);

  /** `h.engine` seen through a ledger that is absent from the kernel, or whose read fails. */
  const withLedger = (h: Harness, ledger: 'unavailable' | 'unreadable', extra: { failUpdate?: boolean } = {}) =>
    new Proxy(h.engine, {
      get(target, prop, receiver) {
        if (prop === 'getObject' && ledger === 'unavailable') {
          return (name: string) => (name === 'sys_migration' ? undefined : (target.getObject as (n: string) => unknown).call(target, name));
        }
        if (prop === 'findOne' && ledger === 'unreadable') {
          return async (object: string, ...rest: unknown[]) => {
            if (object === 'sys_migration') throw new Error('the ledger is unreachable');
            return (target.findOne as (...a: unknown[]) => unknown).call(target, object, ...rest);
          };
        }
        if (prop === 'update' && extra.failUpdate) {
          return async () => {
            throw new Error('the store is read-only');
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });

  for (const ledger of ['unavailable', 'unreadable'] as const) {
    it(`(k) the pass runs when the ledger is ${ledger}: a ban in force lasts, a lapsed one whose owner is disabled is suspended, and only the record is skipped`, async () => {
      const h = await boot();
      const ivy = await member(h, `ivy_heal_${ledger}`);
      const jon = await member(h, `jon_heal_${ledger}`);
      const rawTimed = await agentAccount(h, ivy.userId, `usr_agent_heal_i_timed_${ledger}`, AGENT_ORG, {
        banReason: 'Cooling off',
        banExpires: new Date(Date.now() + 2_000),
      });
      const rawLapsed = await agentAccount(h, jon.userId, `usr_agent_heal_j_lapsed_${ledger}`, AGENT_ORG, {
        banReason: 'Cooling off',
        banExpires: new Date(Date.now() - 60_000),
      });
      await disableDirectly(h, jon.userId, 'Policy violation');

      const logger = quietLogger();
      const pass = await runOneTimeServiceAccountTimedBanHeal(withLedger(h, ledger), logger);
      expect(pass.status).toBe('ran-unrecorded');
      expect(pass.ledger).toBe(ledger);
      expect(pass.summary).toMatchObject({
        madeLasting: [`usr_agent_heal_i_timed_${ledger}`],
        suspended: [`usr_agent_heal_j_lapsed_${ledger}`],
        failed: [],
      });
      expect(await accountBan(h, `usr_agent_heal_i_timed_${ledger}`)).toEqual(adminStop('Cooling off'));
      expect(await accountBan(h, `usr_agent_heal_j_lapsed_${ledger}`)).toEqual(BAN_SUSPENDED);
      expect([
        await accountBanExpiry(h, `usr_agent_heal_i_timed_${ledger}`),
        await accountBanExpiry(h, `usr_agent_heal_j_lapsed_${ledger}`),
      ]).toEqual([null, null]);
      expect(logger.warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('could not be recorded'))).toHaveLength(1);
      expect(logger.error).not.toHaveBeenCalled();
      expect(await ledgerRow(h)).toBeNull();

      vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
      vi.setSystemTime(Date.now() + 5_000);
      expect([await keyDoor(h, rawTimed), await keyDoor(h, rawLapsed)]).toEqual(['refused:owner_banned', 'refused:owner_banned']);
    }, 60_000);
  }

  it('(k) with the ledger unavailable, a repeat of the pass changes nothing it already judged', async () => {
    const h = await boot();
    const lea = await member(h, 'lea_heal');
    const max = await member(h, 'max_heal');
    await agentAccount(h, lea.userId, 'usr_agent_heal_l_timed', AGENT_ORG, { banReason: 'Cooling off', banExpires: new Date(Date.now() + 60_000) });
    await agentAccount(h, max.userId, 'usr_agent_heal_m_lapsed', AGENT_ORG, { banReason: 'Cooling off', banExpires: new Date(Date.now() - 60_000) });
    await disableDirectly(h, max.userId, 'Policy violation');

    const first = await runOneTimeServiceAccountTimedBanHeal(withLedger(h, 'unavailable'), quietLogger());
    expect(first.status).toBe('ran-unrecorded');
    expect(first.summary).toMatchObject({ madeLasting: ['usr_agent_heal_l_timed'], suspended: ['usr_agent_heal_m_lapsed'], failed: [] });

    // The owner is enabled again, and the suspended account is resumed through the resume door.
    await h.engine.update('sys_user', { id: max.userId, banned: false, ban_reason: null, ban_expires: null }, SYSTEM);
    expect(await platformResume(h, 'usr_agent_heal_m_lapsed')).toEqual({ status: 200 });

    const second = await runOneTimeServiceAccountTimedBanHeal(withLedger(h, 'unavailable'), quietLogger());
    expect(second.status).toBe('ran-unrecorded');
    expect(second.summary).toMatchObject({ madeLasting: [], suspended: [], leftLapsed: [], retired: [], failed: [] });
    expect(await accountBan(h, 'usr_agent_heal_m_lapsed')).toEqual(RUNNING);
    expect(await accountBanExpiry(h, 'usr_agent_heal_m_lapsed')).toBeNull();
    expect(await accountBan(h, 'usr_agent_heal_l_timed')).toEqual(adminStop('Cooling off'));
    expect(await accountBanExpiry(h, 'usr_agent_heal_l_timed')).toBeNull();
  }, 60_000);

  it('(k) with the ledger unreadable, a pass with a failed write records nothing and logs it at error', async () => {
    const h = await boot();
    const kai = await member(h, 'kai_heal');
    await agentAccount(h, kai.userId, 'usr_agent_heal_k', AGENT_ORG, { banReason: 'Cooling off', banExpires: new Date(Date.now() + 60_000) });
    const logger = quietLogger();
    const pass = await runOneTimeServiceAccountTimedBanHeal(withLedger(h, 'unreadable', { failUpdate: true }), logger);
    expect(pass.status).toBe('incomplete');
    expect(logger.error.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('timed-ban re-judgement did not finish'))).toHaveLength(1);
    expect(await ledgerRow(h)).toBeNull();
    expect(await accountBanExpiry(h, 'usr_agent_heal_k')).not.toBeNull();
  }, 60_000);
});

/** A person who administers {@link AGENT_ORG}. */
async function orgAdministrator(h: Harness, localPart: string): Promise<Provisioned> {
  const person = await provision(h, localPart);
  await h.engine.insert('sys_member', { id: `mem_${person.userId}_${AGENT_ORG}`, user_id: person.userId, organization_id: AGENT_ORG, role: 'admin' }, SYSTEM);
  return person;
}

/** `POST /service-account/suspend` or `/resume` by `callerId`, who is not a platform administrator. */
async function lifecycleAs(
  h: Harness,
  door: 'suspend' | 'resume',
  callerId: string,
  accountId: string,
): Promise<{ status: number; code?: string }> {
  const deps: ServiceAccountLifecycleDeps = { getDataEngine: () => h.engine as never, runAtomically: (work) => work() };
  const run = door === 'suspend' ? runSuspendServiceAccount : runResumeServiceAccount;
  const res = await run(deps, { id: callerId, isPlatformAdmin: false, activeOrganizationId: AGENT_ORG } as never, doorRequest(door, { userId: accountId }));
  const error = (res.body as { error?: { code?: string } }).error;
  return { status: res.status, ...(error?.code ? { code: error.code } : {}) };
}

/** `POST /admin/ban-user` by a platform administrator; the verdict and the answer's data, whatever they are. */
async function adminBanVerdict(
  h: Harness,
  body: Record<string, unknown>,
): Promise<{ status: number; code?: string; data?: Record<string, unknown> }> {
  const res = await runAdminBanUser(
    { getAuthContext: () => h.manager.getAuthContext(), getDataEngine: () => h.engine },
    { id: 'usr_platform_admin' } as never,
    new Request(`${AUTH}/admin/ban-user`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
  const { error, data } = res.body as { error?: { code?: string }; data?: Record<string, unknown> };
  return { status: res.status, ...(error?.code ? { code: error.code } : {}), ...(data ? { data } : {}) };
}

/** The account's `ban_expires`, `null` when it carries none. */
async function accountBanExpiry(h: Harness, id: string): Promise<unknown> {
  const row = (await h.engine.findOne('sys_user', { where: { id }, fields: ['id', 'ban_expires'] }, SYSTEM)) as
    | Record<string, unknown>
    | null;
  return row?.ban_expires ?? null;
}

/** How many admin audit rows name `recordId`. */
async function auditRowsFor(h: Harness, recordId: string): Promise<number> {
  const rows = await h.engine.find('sys_audit_log', { where: { record_id: recordId }, fields: ['id'] }, SYSTEM);
  return Array.isArray(rows) ? rows.length : 0;
}

/** `POST /admin/unban-user` by a platform administrator; the verdict only, whatever it is. */
async function adminUnbanVerdict(h: Harness, userId: string): Promise<{ status: number; code?: string }> {
  const res = await runAdminUnbanUser(
    { getAuthContext: () => h.manager.getAuthContext(), getDataEngine: () => h.engine },
    { id: 'usr_platform_admin' } as never,
    new Request(`${AUTH}/admin/unban-user`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId }),
    }),
  );
  const error = (res.body as { error?: { code?: string } }).error;
  return { status: res.status, ...(error?.code ? { code: error.code } : {}) };
}

/** A SCIM credential for `connectionId`, minted by `mintedBy` through the mint door's own persist step. */
const mintCredentialBy = (h: Harness, mintedBy: string, label: string, connectionId = 'okta-14360') =>
  mintScimConnectionCredential(h.engine as never, SECRET, { connectionId, organizationId: AGENT_ORG, label, mintedByUserId: mintedBy });
/** Two OAuth applications `ownerId` registered (one whose flag was never written), as the Setup form's create door writes them. */
async function registeredApps(h: Harness, ownerId: string, tag: string): Promise<void> {
  for (const [id, disabled] of [[`app_${tag}_a`, undefined], [`app_${tag}_b`, false]] as const) {
    await h.engine.insert(
      'sys_oauth_application',
      { id, client_id: `${id}-client`, name: id, redirect_uris: JSON.stringify(['http://localhost:56789/cb']), user_id: ownerId, ...(disabled === undefined ? {} : { disabled }) },
      SYSTEM,
    );
  }
}
async function appsDisabled(h: Harness, tag: string): Promise<boolean[]> {
  const rows = (await h.engine.find('sys_oauth_application', { where: { id: { $in: [`app_${tag}_a`, `app_${tag}_b`] } }, orderBy: [{ field: 'id', order: 'asc' }] }, SYSTEM)) as Array<{ disabled?: unknown }>;
  return rows.map((row) => row.disabled === true || row.disabled === 1);
}
const scimAdmits = async (h: Harness, bearer: string) => (await verifyScimBearerToken(h.engine as never, SECRET, bearer)) !== null;
async function credentialRevokeTrail(h: Harness) {
  const rows = (await h.engine.find('sys_audit_log', { where: { object_name: 'sys_scim_connection_credential' } }, SYSTEM)) as Array<Record<string, unknown>>;
  return rows
    .map((row) => ({ user_id: row.user_id ?? null, actor: row.actor, record_id: row.record_id, metadata: JSON.parse(String(row.metadata)) }))
    .filter((row) => row.metadata.event === 'scim_credential_revoked');
}
const errorLines = (spy: { mock: { calls: unknown[][] } }, marker: string) => spy.mock.calls.map((c) => String(c[0])).filter((m) => m.includes(marker));

describe('a directory deactivation or delete disables the OAuth applications the person registered and revokes the SCIM credentials they minted', () => {
  it('(k) active:false ends them, recorded against the connection and said once at error; active:true restores none', async () => {
    const h = await boot();
    const eve = await provision(h, 'eve');
    const fay = await provision(h, 'fay');
    await registeredApps(h, eve.userId, 'eve');
    await registeredApps(h, fay.userId, 'fay');
    const minted = await mintCredentialBy(h, eve.userId, 'rotation');
    const othersCredential = await mintCredentialBy(h, fay.userId, 'primary');
    await h.engine.insert('sys_sso_provider', { id: 'sso_eve', provider_id: 'eve-okta', issuer: 'https://eve.okta.example', domain: 'eve.example', user_id: eve.userId }, SYSTEM);
    expect(await scimAdmits(h, minted.token)).toBe(true);

    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect((await setActive(h, eve.scimId, false)).status).toBe(200);
      const lines = errorLines(errors, 'they are revoked');
      expect(lines, 'one error line names the revoked credential and the remedy').toHaveLength(1);
      expect(lines[0]).toContain('okta-14360 (rotation)');
      expect(lines[0]).toContain('mints a new credential');
    } finally {
      errors.mockRestore();
    }
    expect(await appsDisabled(h, 'eve')).toEqual([true, true]);
    expect(await scimAdmits(h, minted.token), 'the credential the person minted no longer verifies').toBe(false);
    expect(await scimAdmits(h, h.token), "the connection's credential the request used still does").toBe(true);
    // An unrelated person's registrations are untouched.
    expect(await appsDisabled(h, 'fay')).toEqual([false, false]);
    expect(await scimAdmits(h, othersCredential.token)).toBe(true);
    // The single sign-on provider is kept, as a reset keeps it.
    expect((await h.engine.find('sys_sso_provider', { where: { id: 'sso_eve' } }, SYSTEM)) as unknown[]).toHaveLength(1);
    expect(await credentialRevokeTrail(h), 'the revoke is recorded against the connection, with no person').toEqual([
      {
        user_id: null,
        actor: 'svc:scim:okta-14360',
        record_id: minted.credentialId,
        metadata: { event: 'scim_credential_revoked', connectionId: 'okta-14360' },
      },
    ]);

    const res = await setActive(h, eve.scimId, true);
    expect(res.status, `SCIM PATCH active:true failed: ${await res.clone().text()}`).toBe(200);
    expect(isBanned(await userRow(h, eve.email))).toBe(false);
    expect(await appsDisabled(h, 'eve'), 'a re-activation enables no app').toEqual([true, true]);
    expect(await scimAdmits(h, minted.token), 'and restores no credential').toBe(false);
  }, 60_000);

  it('(k) DELETE /Users/{id} ends them the same way; a re-link through the tombstone restores none', async () => {
    const h = await boot();
    const gil = await provision(h, 'gil');
    await registeredApps(h, gil.userId, 'gil');
    const minted = await mintCredentialBy(h, gil.userId, 'rotation');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const del = await h.send(scimRequest(h, 'DELETE', `/Users/${gil.scimId}`));
      expect(del.status, `SCIM DELETE /Users/{id} failed: ${await del.clone().text()}`).toBe(204);
    } finally {
      errors.mockRestore();
    }
    expect(await appsDisabled(h, 'gil')).toEqual([true, true]);
    expect(await scimAdmits(h, minted.token)).toBe(false);
  }, 60_000);

  it('(k) an application that cannot be disabled still deprovisions the person and revokes the credential, says so once at error, and the next inactive write retries', async () => {
    const h = await boot();
    const hal = await provision(h, 'hal');
    await registeredApps(h, hal.userId, 'hal');
    const minted = await mintCredentialBy(h, hal.userId, 'rotation');
    const real = h.engine;
    const refusing = new Proxy(real, {
      get(target, prop, receiver) {
        if (prop === 'update') {
          return (object: string, data: Record<string, unknown>, options?: unknown) => {
            if (object === 'sys_oauth_application') throw new Error('sys_oauth_application cannot be written (test)');
            return target.update(object, data as never, options as never);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    vi.spyOn(h.manager, 'getDataEngine').mockReturnValue(refusing as never);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = await setActive(h, hal.scimId, false);
      expect(res.status, `SCIM PATCH failed: ${await res.clone().text()}`).toBe(200);
      expect(isBanned(await userRow(h, hal.email))).toBe(true);
      expect(await scimAdmits(h, minted.token), 'the credential is revoked though an app could not be disabled').toBe(false);
      expect(await appsDisabled(h, 'hal')).toEqual([false, false]);
      expect(errorLines(errors, 'ending the registrations of user')).toHaveLength(1);
    } finally {
      errors.mockRestore();
    }

    vi.mocked(h.manager.getDataEngine).mockReturnValue(real as never);
    expect((await setDisplayName(h, hal.scimId, 'hal Renamed')).status).toBe(200);
    expect(await appsDisabled(h, 'hal')).toEqual([true, true]);
  }, 60_000);
});

// ---------------------------------------------------------------------------
// (l) — a directory deactivation removes the user's local password
// ---------------------------------------------------------------------------

/** An SSO account link, as a federated sign-in writes it (a provider other than the local credential). */
async function attachSsoLink(h: Harness, user: Provisioned): Promise<void> {
  const ctx = await h.manager.getAuthContext();
  await ctx.internalAdapter.createAccount({
    userId: user.userId,
    providerId: 'okta-sso-14360',
    accountId: `ext-${user.userId}`,
  });
}

async function accountRows(h: Harness, userId: string): Promise<string[]> {
  const rows = (await h.engine.find(
    'sys_account',
    { where: { user_id: userId }, fields: ['id', 'provider_id'] },
    SYSTEM,
  )) as Array<{ provider_id?: unknown }>;
  return rows.map((r) => String(r.provider_id)).sort();
}

/**
 * Count the `sys_account` deletes the engine is handed, through the real
 * engine. The engine is pooled, so the spy is taken off by the caller.
 */
function countAccountDeletes(h: Harness): { count: () => number; restore: () => void } {
  let count = 0;
  const real = h.engine.delete.bind(h.engine);
  const spy = vi.spyOn(h.engine, 'delete').mockImplementation(((object: string, options?: unknown) => {
    if (object === 'sys_account') count += 1;
    return real(object, options as never);
  }) as never);
  return { count: () => count, restore: () => spy.mockRestore() };
}

/**
 * The context each `sys_account` delete is handed, through the real engine:
 * whom the removal attributes its write to. The spy is taken off by the caller.
 */
function recordAccountDeleteContexts(h: Harness): { contexts: () => Array<Record<string, unknown>>; restore: () => void } {
  const contexts: Array<Record<string, unknown>> = [];
  const real = h.engine.delete.bind(h.engine);
  const spy = vi.spyOn(h.engine, 'delete').mockImplementation(((object: string, options?: unknown) => {
    if (object === 'sys_account') contexts.push({ ...((options as { context?: Record<string, unknown> })?.context ?? {}) });
    return real(object, options as never);
  }) as never);
  return { contexts: () => contexts, restore: () => spy.mockRestore() };
}

/** The SCIM connection of this file's harness, as the service principal its writes are attributed to. */
const SCIM_CONNECTION_ACTOR = 'svc:scim:okta-14360';

const REMOVAL_INCOMPLETE = 'local password removal INCOMPLETE';
const REACTIVATION_REMOVAL_INCOMPLETE = 'SCIM re-activation of user';

describe('a directory deactivation removes the user\'s local password, and a re-activation restores access through SSO only', () => {
  it('(l) active:false removes the local password and keeps every other link; active:true lifts the ban and restores no password', async () => {
    const h = await boot();
    const kim = await provision(h, 'kim');
    await attachPassword(h, kim);
    await attachSsoLink(h, kim);
    // Control: before the directory deactivates, the password signs in.
    await expectSignInAccepted(h, kim.email);
    expect(await accountRows(h, kim.userId)).toEqual(['credential', 'okta-sso-14360']);
    expect(await sourceOf(h, kim.userId)).toBe('env_native');

    const recorded = recordAccountDeleteContexts(h);
    let res: Response;
    try {
      res = await setActive(h, kim.scimId, false);
    } finally {
      recorded.restore();
    }
    expect(res.status, `SCIM PATCH active:false failed: ${await res.clone().text()}`).toBe(200);
    expect(await accountRows(h, kim.userId)).toEqual(['okta-sso-14360']);
    // The removal is the SCIM connection's write, as a service principal: no
    // user is credited with it.
    expect(recorded.contexts()).toHaveLength(1);
    expect(recorded.contexts()[0]).toMatchObject({ isSystem: true, actor: SCIM_CONNECTION_ACTOR });
    expect(recorded.contexts()[0]).not.toHaveProperty('attributedUserId');
    expect(await sessionCount(h, kim.userId)).toBe(0);
    // [ADR-0135 D4] With no local password left, the mark after the
    // deprovision reads the user as the directory's.
    expect(await sourceOf(h, kim.userId)).toBe('idp_provisioned');
    await expectSignInNoPassword(h, kim.email);

    const back = await setActive(h, kim.scimId, true);
    expect(back.status, `SCIM PATCH active:true failed: ${await back.clone().text()}`).toBe(200);
    const row = await userRow(h, kim.email);
    expect(isBanned(row)).toBe(false);
    expect(row?.ban_reason ?? null).toBeNull();
    expect(await accountRows(h, kim.userId)).toEqual(['okta-sso-14360']);
    await expectSignInNoPassword(h, kim.email);
  }, 60_000);

  it('(l) DELETE /Users/{id} removes it the same way; a re-link through the tombstone restores none', async () => {
    const h = await boot();
    const body = {
      schemas: [USER_SCHEMA],
      userName: 'lou@example.com',
      externalId: 'ext-lou',
      name: { givenName: 'lou', familyName: 'Example' },
      displayName: 'lou Example',
      emails: [{ value: 'lou@example.com', primary: true, type: 'work' }],
      active: true,
    };
    const created = await h.send(scimRequest(h, 'POST', '/Users', body));
    expect(created.status, `SCIM POST /Users failed: ${await created.clone().text()}`).toBe(201);
    const scimId = ((await created.json()) as { id: string }).id;
    const lou: Provisioned = { scimId, userId: String((await userRow(h, 'lou@example.com'))!.id), email: 'lou@example.com' };
    await attachPassword(h, lou);
    await expectSignInAccepted(h, lou.email);

    const del = await h.send(scimRequest(h, 'DELETE', `/Users/${scimId}`));
    expect(del.status, `SCIM DELETE /Users/{id} failed: ${await del.clone().text()}`).toBe(204);
    expect(await localPasswordRows(h, lou.userId)).toBe(0);
    expect(await userRow(h, lou.email), 'the user row survives the tombstone').toBeTruthy();
    await expectSignInNoPassword(h, lou.email);

    const again = await h.send(scimRequest(h, 'POST', '/Users', body));
    expect(again.status, `SCIM re-link POST /Users failed: ${await again.clone().text()}`).toBe(201);
    expect(String((await userRow(h, lou.email))!.id), 'the tombstone re-links the same user').toBe(lou.userId);
    expect(isBanned(await userRow(h, lou.email))).toBe(false);
    expect(await localPasswordRows(h, lou.userId)).toBe(0);
    await expectSignInNoPassword(h, lou.email);
  }, 60_000);

  it('(l) a repeated inactive write finds nothing to remove and writes nothing', async () => {
    const h = await boot();
    const max = await provision(h, 'max');
    await attachPassword(h, max);
    expect((await setActive(h, max.scimId, false)).status).toBe(200);
    expect(await localPasswordRows(h, max.userId)).toBe(0);

    const deletes = countAccountDeletes(h);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect((await setActive(h, max.scimId, false)).status).toBe(200);
      expect((await setDisplayName(h, max.scimId, 'max Renamed')).status).toBe(200);
      expect(deletes.count()).toBe(0);
      expect(errors.mock.calls.map((c) => String(c[0])).filter((m) => m.includes(REMOVAL_INCOMPLETE))).toEqual([]);
      expect(isBanned(await userRow(h, max.email))).toBe(true);
    } finally {
      deletes.restore();
      errors.mockRestore();
    }
  }, 60_000);

  it('(l) a deactivation of a user an administrator already banned removes the password too, and keeps the administrator\'s reason', async () => {
    const h = await boot();
    const ida = await provision(h, 'ida');
    await attachPassword(h, ida);
    // A second local-password holder, so the ban mount's last-credential guard lets the ban through.
    const other = await provision(h, 'other');
    await attachPassword(h, other);
    await adminBan(h, ida.userId, 'Policy violation');
    expect(await localPasswordRows(h, ida.userId)).toBe(1);

    expect((await setActive(h, ida.scimId, false)).status).toBe(200);
    expect(await localPasswordRows(h, ida.userId)).toBe(0);
    expect((await userRow(h, ida.email))?.ban_reason).toBe('Policy violation');
    expect(await localPasswordRows(h, other.userId)).toBe(1);
  }, 60_000);

  it('(l) CONTROL: an administrator\'s ban and unban leave the local password alone, and it signs in after the unban', async () => {
    const h = await boot();
    const ned = await provision(h, 'ned');
    await attachPassword(h, ned);
    const other = await provision(h, 'other');
    await attachPassword(h, other);

    await adminBan(h, ned.userId, 'Policy violation');
    expect(await localPasswordRows(h, ned.userId)).toBe(1);
    await expectSignInBanned(h, ned.email);

    const unban = await runAdminUnbanUser(
      { getAuthContext: () => h.manager.getAuthContext(), getDataEngine: () => h.engine },
      { id: 'usr_platform_admin' } as never,
      new Request(`${AUTH}/admin/unban-user`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ userId: ned.userId }),
      }),
    );
    expect(unban.status, `admin unban failed: ${JSON.stringify(unban.body)}`).toBe(200);
    expect(await localPasswordRows(h, ned.userId)).toBe(1);
    await expectSignInAccepted(h, ned.email);
  }, 60_000);

  it('(l) CONTROL: an attribute sync or an active:true for a user who is not banned removes nothing; only lifting the directory\'s ban does', async () => {
    const h = await boot();
    const pat = await provision(h, 'pat');
    await attachPassword(h, pat);
    // The positive leg, in the same harness: a user the directory deactivated
    // who was given a password while deactivated.
    const quinn = await provision(h, 'quinn');
    expect((await setActive(h, quinn.scimId, false)).status).toBe(200);
    await attachPassword(h, quinn);

    const deletes = countAccountDeletes(h);
    try {
      expect((await setActive(h, pat.scimId, true)).status).toBe(200);
      expect((await setDisplayName(h, pat.scimId, 'pat Renamed')).status).toBe(200);
      expect(deletes.count()).toBe(0);
      expect((await setActive(h, quinn.scimId, true)).status).toBe(200);
      expect(deletes.count()).toBe(1);
    } finally {
      deletes.restore();
    }
    expect(await localPasswordRows(h, pat.userId)).toBe(1);
    await expectSignInAccepted(h, pat.email);
    expect(await localPasswordRows(h, quinn.userId)).toBe(0);
    expect(isBanned(await userRow(h, quinn.email))).toBe(false);
  }, 60_000);

  it('(l) a re-activation after a directory deactivation restores no credential from before it, whatever the deactivation left in place', async () => {
    const h = await boot();
    const vic = await provision(h, 'vic');
    await attachPassword(h, vic);
    await attachSsoLink(h, vic);
    // A directory deactivation's state, written directly and not through the
    // removal: the SCIM source inactive, the user banned with the directory's
    // reason, and a local password in place.
    await h.engine.update(
      'sys_user',
      { id: vic.userId, banned: true, ban_reason: SCIM_DEACTIVATION_BAN_REASON, ban_expires: null },
      SYSTEM,
    );
    await h.engine.update('sys_scim_user', { id: vic.scimId, active: false }, SYSTEM);
    expect(await scimActive(h, vic.scimId)).toBe(false);
    expect(await accountRows(h, vic.userId)).toEqual(['credential', 'okta-sso-14360']);
    expect(await sourceOf(h, vic.userId)).toBe('env_native');
    await expectSignInBanned(h, vic.email);

    const recorded = recordAccountDeleteContexts(h);
    let res: Response;
    try {
      res = await setActive(h, vic.scimId, true);
    } finally {
      recorded.restore();
    }
    expect(res.status, `SCIM PATCH active:true failed: ${await res.clone().text()}`).toBe(200);
    expect(recorded.contexts()).toHaveLength(1);
    expect(recorded.contexts()[0]).toMatchObject({ isSystem: true, actor: SCIM_CONNECTION_ACTOR });
    expect(recorded.contexts()[0]).not.toHaveProperty('attributedUserId');
    expect(await scimActive(h, vic.scimId)).toBe(true);
    const row = await userRow(h, vic.email);
    expect(isBanned(row)).toBe(false);
    expect(row?.ban_reason ?? null).toBeNull();
    // The local password is gone, every other link and the user row stay, and
    // [ADR-0135 D4] the mark after the removal reads the user as the directory's.
    expect(await accountRows(h, vic.userId)).toEqual(['okta-sso-14360']);
    expect(await sourceOf(h, vic.userId)).toBe('idp_provisioned');
    await expectSignInNoPassword(h, vic.email);
  }, 60_000);

  it('(l) CONTROL: active:true over an administrator\'s ban lifts nothing and removes nothing', async () => {
    const h = await boot();
    const ned = await provision(h, 'ned');
    await attachPassword(h, ned);
    // A second local-password holder, so the ban mount's last-credential guard lets the ban through.
    const other = await provision(h, 'other');
    await attachPassword(h, other);
    await adminBan(h, ned.userId, 'Policy violation');

    const deletes = countAccountDeletes(h);
    try {
      expect((await setActive(h, ned.scimId, true)).status).toBe(200);
      expect(deletes.count()).toBe(0);
    } finally {
      deletes.restore();
    }
    const row = await userRow(h, ned.email);
    expect(isBanned(row)).toBe(true);
    expect(row?.ban_reason).toBe('Policy violation');
    expect(await localPasswordRows(h, ned.userId)).toBe(1);
    await expectSignInBanned(h, ned.email);
  }, 60_000);

  it('(l) CONTROL: a user with no local password is a no-op — no delete, no notice', async () => {
    const h = await boot();
    const rex = await provision(h, 'rex');
    const deletes = countAccountDeletes(h);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect((await setActive(h, rex.scimId, false)).status).toBe(200);
      expect(deletes.count()).toBe(0);
      expect(errors.mock.calls.map((c) => String(c[0])).filter((m) => m.includes(REMOVAL_INCOMPLETE))).toEqual([]);
    } finally {
      deletes.restore();
      errors.mockRestore();
    }
    const row = await userRow(h, rex.email);
    expect(isBanned(row)).toBe(true);
    expect(row).toMatchObject(SCIM_DEACTIVATED_ROW);
  }, 60_000);

  it('(l) a refused deactivation of the last administrator removes nothing: the refusal comes before the removal', async () => {
    const h = await boot();
    const owner = await provision(h, 'owner');
    await attachPassword(h, owner);
    await makePlatformAdmin(h, owner.userId);

    const deletes = countAccountDeletes(h);
    try {
      const patched = await setActive(h, owner.scimId, false);
      expect(patched.status, await patched.clone().text()).toBe(403);
      const deleted = await h.send(scimRequest(h, 'DELETE', `/Users/${owner.scimId}`));
      expect(deleted.status, await deleted.clone().text()).toBe(403);
      // Not a delete rolled back: none was attempted.
      expect(deletes.count()).toBe(0);
    } finally {
      deletes.restore();
    }
    expect(await localPasswordRows(h, owner.userId)).toBe(1);
    expect(isBanned(await userRow(h, owner.email))).toBe(false);
    await expectSignInAccepted(h, owner.email);
  }, 60_000);

  it('(l) a deactivation that fails after the removal rolls the removal back with it', async () => {
    const h = await boot();
    const sam = await provision(h, 'sam');
    await attachPassword(h, sam);
    // A session, so the vendor's revocation after the callback has a row to delete.
    await expectSignInAccepted(h, sam.email);
    expect(await sessionCount(h, sam.userId)).toBeGreaterThan(0);

    let accountDeletes = 0;
    const real = h.engine.delete.bind(h.engine);
    const spy = vi.spyOn(h.engine, 'delete').mockImplementation(((object: string, options?: unknown) => {
      if (object === 'sys_account') accountDeletes += 1;
      if (object === 'sys_session') throw new Error('session revocation refused (test)');
      return real(object, options as never);
    }) as never);
    try {
      const res = await setActive(h, sam.scimId, false);
      expect(res.status, await res.clone().text()).toBeGreaterThanOrEqual(500);
      // The removal ran inside the request …
      expect(accountDeletes).toBe(1);
    } finally {
      spy.mockRestore();
    }
    // … and rolled back with it, together with the ban.
    expect(await localPasswordRows(h, sam.userId)).toBe(1);
    expect(isBanned(await userRow(h, sam.email))).toBe(false);
    expect(await scimActive(h, sam.scimId)).toBe(true);
  }, 60_000);

  it('(l) a removal that cannot be written still bans the account, says so once at error, and the next inactive write removes it', async () => {
    const h = await boot();
    const tess = await provision(h, 'tess');
    await attachPassword(h, tess);
    let refused = 0;
    const real = h.engine;
    const refusing = new Proxy(real, {
      get(target, prop, receiver) {
        if (prop === 'delete') {
          return (object: string, options?: unknown) => {
            if (object === 'sys_account') {
              refused += 1;
              throw new Error('local password removal refused (test)');
            }
            return target.delete(object, options as never);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    vi.spyOn(h.manager, 'getDataEngine').mockReturnValue(refusing as never);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = await setActive(h, tess.scimId, false);
      expect(res.status, `SCIM PATCH failed: ${await res.clone().text()}`).toBe(200);
      expect(refused).toBe(1);
      const row = await userRow(h, tess.email);
      expect(isBanned(row)).toBe(true);
      expect(row).toMatchObject(SCIM_DEACTIVATED_ROW);
      expect(await localPasswordRows(h, tess.userId)).toBe(1);
      expect(errors.mock.calls.map((c) => String(c[0])).filter((m) => m.includes(REMOVAL_INCOMPLETE))).toHaveLength(1);
    } finally {
      errors.mockRestore();
    }

    // The next directory write that leaves the person inactive (here an
    // attribute sync) removes it.
    vi.mocked(h.manager.getDataEngine).mockReturnValue(real as never);
    expect((await setDisplayName(h, tess.scimId, 'tess Renamed')).status).toBe(200);
    expect(await localPasswordRows(h, tess.userId)).toBe(0);
    expect(await sourceOf(h, tess.userId)).toBe('idp_provisioned');
  }, 60_000);

  it('(l) a re-activation whose removal cannot be written fails, says so once at error, and the user stays deactivated until it lands', async () => {
    const h = await boot();
    const uri = await provision(h, 'uri');
    expect((await setActive(h, uri.scimId, false)).status).toBe(200);
    // A password set while the directory holds the user deactivated.
    await attachPassword(h, uri);
    let refused = 0;
    const real = h.engine;
    const refusing = new Proxy(real, {
      get(target, prop, receiver) {
        if (prop === 'delete') {
          return (object: string, options?: unknown) => {
            if (object === 'sys_account') {
              refused += 1;
              throw new Error('local password removal refused (test)');
            }
            return target.delete(object, options as never);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    vi.spyOn(h.manager, 'getDataEngine').mockReturnValue(refusing as never);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = await setActive(h, uri.scimId, true);
      expect(res.status, `expected the re-activation to fail: ${await res.clone().text()}`).toBeGreaterThanOrEqual(500);
      expect(refused).toBe(1);
      expect(
        errors.mock.calls.map((c) => String(c[0])).filter((m) => m.includes(REACTIVATION_REMOVAL_INCOMPLETE)),
      ).toHaveLength(1);
    } finally {
      errors.mockRestore();
    }
    // Nothing the request wrote is kept: still banned with the directory's
    // reason, still inactive at the directory, the password row in place.
    let row = await userRow(h, uri.email);
    expect(isBanned(row)).toBe(true);
    expect(row).toMatchObject(SCIM_DEACTIVATED_ROW);
    expect(await scimActive(h, uri.scimId)).toBe(false);
    expect(await localPasswordRows(h, uri.userId)).toBe(1);
    await expectSignInBanned(h, uri.email);

    // The directory's retry, once the removal can land, re-activates.
    vi.mocked(h.manager.getDataEngine).mockReturnValue(real as never);
    expect((await setActive(h, uri.scimId, true)).status).toBe(200);
    row = await userRow(h, uri.email);
    expect(isBanned(row)).toBe(false);
    expect(await localPasswordRows(h, uri.userId)).toBe(0);
    await expectSignInNoPassword(h, uri.email);
  }, 60_000);

  it('(l) a removal is complete only when a re-read finds no local password: a delete that answers without removing is reported, and the re-activation waits for it', async () => {
    const h = await boot();
    const wes = await provision(h, 'wes');
    await attachPassword(h, wes);
    let answered = 0;
    const real = h.engine;
    // A delete that answers without an error and removes nothing.
    const silent = new Proxy(real, {
      get(target, prop, receiver) {
        if (prop === 'delete') {
          return (object: string, options?: unknown) => {
            if (object === 'sys_account') {
              answered += 1;
              return Promise.resolve(undefined);
            }
            return target.delete(object, options as never);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    vi.spyOn(h.manager, 'getDataEngine').mockReturnValue(silent as never);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      // The deactivation still lands, and says the removal is not complete.
      expect((await setActive(h, wes.scimId, false)).status).toBe(200);
      expect(isBanned(await userRow(h, wes.email))).toBe(true);
      expect(await localPasswordRows(h, wes.userId)).toBe(1);
      // The re-activation refuses to lift the ban over the row still there.
      const back = await setActive(h, wes.scimId, true);
      expect(back.status, `expected the re-activation to fail: ${await back.clone().text()}`).toBeGreaterThanOrEqual(500);
      expect(answered).toBe(2);
      const lines = errors.mock.calls.map((c) => String(c[0]));
      expect(lines.filter((m) => m.includes(REMOVAL_INCOMPLETE) && !m.includes(REACTIVATION_REMOVAL_INCOMPLETE))).toHaveLength(1);
      expect(lines.filter((m) => m.includes(REACTIVATION_REMOVAL_INCOMPLETE))).toHaveLength(1);
    } finally {
      errors.mockRestore();
    }
    const row = await userRow(h, wes.email);
    expect(isBanned(row)).toBe(true);
    expect(row).toMatchObject(SCIM_DEACTIVATED_ROW);
    expect(await localPasswordRows(h, wes.userId)).toBe(1);

    // With deletes that remove, the directory's retry re-activates.
    vi.mocked(h.manager.getDataEngine).mockReturnValue(real as never);
    expect((await setActive(h, wes.scimId, true)).status).toBe(200);
    expect(isBanned(await userRow(h, wes.email))).toBe(false);
    expect(await localPasswordRows(h, wes.userId)).toBe(0);
  }, 60_000);

  it('(l) a local-password row read without an id counts as not removed: the deactivation reports it, and the re-activation waits for it', async () => {
    const h = await boot();
    const ida = await provision(h, 'ida');
    await attachPassword(h, ida);
    const real = h.engine;
    // Reads of the account table answer their rows without the id column.
    const idless = new Proxy(real, {
      get(target, prop, receiver) {
        if (prop === 'find') {
          return async (object: string, query?: unknown, options?: unknown) => {
            const rows = await target.find(object, query as never, options as never);
            if (object !== 'sys_account' || !Array.isArray(rows)) return rows;
            return rows.map((row) => {
              const { id: _id, ...rest } = row as Record<string, unknown>;
              return rest;
            });
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    vi.spyOn(h.manager, 'getDataEngine').mockReturnValue(idless as never);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect((await setActive(h, ida.scimId, false)).status).toBe(200);
      expect(isBanned(await userRow(h, ida.email))).toBe(true);
      const back = await setActive(h, ida.scimId, true);
      expect(back.status, `expected the re-activation to fail: ${await back.clone().text()}`).toBeGreaterThanOrEqual(500);
      const lines = errors.mock.calls.map((c) => String(c[0]));
      expect(lines.filter((m) => m.includes(REMOVAL_INCOMPLETE) && !m.includes(REACTIVATION_REMOVAL_INCOMPLETE))).toHaveLength(1);
      expect(lines.filter((m) => m.includes(REACTIVATION_REMOVAL_INCOMPLETE))).toHaveLength(1);
    } finally {
      errors.mockRestore();
    }
    expect(isBanned(await userRow(h, ida.email))).toBe(true);
    expect(await localPasswordRows(h, ida.userId)).toBe(1);

    vi.mocked(h.manager.getDataEngine).mockReturnValue(real as never);
    expect((await setActive(h, ida.scimId, true)).status).toBe(200);
    expect(isBanned(await userRow(h, ida.email))).toBe(false);
    expect(await localPasswordRows(h, ida.userId)).toBe(0);
  }, 60_000);
});

// ---------------------------------------------------------------------------
// (h) — ADR-0135 D4: a SCIM-provisioned identity is marked directory-managed
// ---------------------------------------------------------------------------

async function sourceOf(h: Harness, userId: string): Promise<unknown> {
  const row = (await h.engine.findOne(
    'sys_user',
    { where: { id: userId }, fields: ['id', 'source'] },
    SYSTEM,
  )) as { source?: unknown } | null;
  return row?.source;
}

/** A row a directory provisioned before the SCIM write path carried the mark. */
async function unmark(h: Harness, userId: string): Promise<void> {
  await h.engine.update('sys_user', { id: userId, source: 'env_native' }, SYSTEM);
  expect(await sourceOf(h, userId)).toBe('env_native');
}

/** Count the `sys_user` writes a call makes, through the same real engine. */
function countingUserWrites(h: Harness): { engine: ScimIdentitySourceEngine; writes: () => number } {
  let writes = 0;
  return {
    engine: {
      find: (object, query) => h.engine.find(object, query as never) as Promise<unknown[]>,
      update: (object, data, options) => {
        if (object === 'sys_user') writes += 1;
        return h.engine.update(object, data as never, options as never);
      },
    },
    writes: () => writes,
  };
}

describe('[ADR-0135 D4] a user the directory provisions reads idp_provisioned from the moment SCIM creates it', () => {
  it('(h) POST /Users marks the created user directory-managed, with no sys_account row to key on', async () => {
    const h = await boot();
    const hana = await provision(h, 'hana');

    expect(await sourceOf(h, hana.userId)).toBe('idp_provisioned');
    // The mark does not wait for an account link: the vendor writes none.
    const accounts = await h.engine.find('sys_account', { where: { user_id: hana.userId } }, SYSTEM);
    expect(accounts).toHaveLength(0);
  }, 60_000);

  it('(h) POST /Users that re-links a deleted user through its tombstone marks that user directory-managed', async () => {
    const h = await boot();
    const body = {
      schemas: [USER_SCHEMA],
      userName: 'iris@example.com',
      externalId: 'ext-iris',
      name: { givenName: 'iris', familyName: 'Example' },
      displayName: 'iris Example',
      emails: [{ value: 'iris@example.com', primary: true, type: 'work' }],
      active: true,
    };
    const first = await h.send(scimRequest(h, 'POST', '/Users', body));
    expect(first.status, `SCIM POST /Users failed: ${await first.clone().text()}`).toBe(201);
    const scimId = ((await first.json()) as { id: string }).id;
    const userId = String((await userRow(h, 'iris@example.com'))!.id);

    const del = await h.send(scimRequest(h, 'DELETE', `/Users/${scimId}`));
    expect(del.status, `SCIM DELETE /Users/{id} failed: ${await del.clone().text()}`).toBe(204);
    await unmark(h, userId);

    const again = await h.send(scimRequest(h, 'POST', '/Users', body));
    expect(again.status, `SCIM re-link POST /Users failed: ${await again.clone().text()}`).toBe(201);
    expect(String((await userRow(h, 'iris@example.com'))!.id), 'the tombstone re-links the same user').toBe(userId);
    expect(await sourceOf(h, userId)).toBe('idp_provisioned');
  }, 60_000);

  it('(h) control: a directory-provisioned user who gains a local password reads env_native, and a later directory sync leaves it so', async () => {
    const h = await boot();
    const jo = await provision(h, 'jo');
    expect(await sourceOf(h, jo.userId)).toBe('idp_provisioned');

    // The credential branch of `stampIdentitySource` (ADR-0135 D4/D5.2): a
    // local password flips the row back.
    await attachPassword(h, jo);
    expect(await sourceOf(h, jo.userId)).toBe('env_native');

    // The SCIM mark holds the same exception, so a directory write after the
    // flip does not undo it.
    const res = await setDisplayName(h, jo.scimId, 'Jo Renamed');
    expect(res.status, `SCIM PATCH failed: ${await res.clone().text()}`).toBe(200);
    expect(await sourceOf(h, jo.userId)).toBe('env_native');
  }, 60_000);
});

describe('[ADR-0135 D4] set-user-manager refuses a SCIM-provisioned user as a directory-owned identity', () => {
  it('(h) the refusal is 403 PERMISSION_DENIED with reason idp_provisioned, and manager_id is not written', async () => {
    const h = await boot();
    const kai = await provision(h, 'kai');
    const lux = await provision(h, 'lux');

    const res = await runSetUserManager(
      { getDataEngine: () => h.engine as never },
      { id: 'usr_admin_32113' },
      new Request(`${AUTH}/admin/set-user-manager`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ userId: kai.userId, managerId: lux.userId }),
      }),
    );

    expect(res.status).toBe(403);
    expect(res.body.error?.code).toBe('PERMISSION_DENIED');
    expect(res.body.error?.details?.reason).toBe('idp_provisioned');
    const row = (await h.engine.findOne(
      'sys_user',
      { where: { id: kai.userId }, fields: ['id', 'manager_id'] },
      SYSTEM,
    )) as { manager_id?: unknown } | null;
    expect(row?.manager_id ?? null).toBeNull();
  }, 60_000);
});

describe('[ADR-0135 D4] the boot backfill marks directory-provisioned users once, from their stored SCIM subject rows', () => {
  it('(h) a pre-existing SCIM user is marked, a second pass writes nothing, a password holder and a non-SCIM user are untouched', async () => {
    const h = await boot();
    const mia = await provision(h, 'mia');
    await unmark(h, mia.userId);
    const ned = await provision(h, 'ned');
    await attachPassword(h, ned);
    expect(await sourceOf(h, ned.userId)).toBe('env_native');

    // A user no directory provisioned and with no local password either, so
    // the only thing keeping it out of the pass is the missing subject row.
    const local = { id: 'usr_local_ola' };
    await h.engine.insert(
      'sys_user',
      { id: local.id, email: 'ola@example.com', name: 'Ola Local', email_verified: false, source: 'env_native' },
      SYSTEM,
    );
    expect(await sourceOf(h, local.id)).toBe('env_native');

    const first = countingUserWrites(h);
    expect(await backfillScimProvisionedIdentitySource(first.engine)).toEqual({ directoryProvisioned: 2, marked: 1 });
    expect(first.writes()).toBe(1);
    expect(await sourceOf(h, mia.userId)).toBe('idp_provisioned');
    expect(await sourceOf(h, ned.userId)).toBe('env_native');
    expect(await sourceOf(h, local.id)).toBe('env_native');

    const second = countingUserWrites(h);
    expect(await backfillScimProvisionedIdentitySource(second.engine)).toEqual({ directoryProvisioned: 2, marked: 0 });
    expect(second.writes()).toBe(0);
  }, 60_000);

  it('(h) the backfill pages by subject id and reaches every page', async () => {
    const h = await boot();
    const users = [await provision(h, 'pia'), await provision(h, 'quin'), await provision(h, 'rae')];
    for (const u of users) await unmark(h, u.userId);

    const pass = countingUserWrites(h);
    expect(await backfillScimProvisionedIdentitySource(pass.engine, 2)).toEqual({ directoryProvisioned: 3, marked: 3 });
    for (const u of users) expect(await sourceOf(h, u.userId)).toBe('idp_provisioned');
  }, 60_000);

  it('(h) a subject row whose user row is gone is not counted as directory-provisioned', async () => {
    const h = await boot();
    const vic = await provision(h, 'vic');
    await unmark(h, vic.userId);
    await h.engine.insert(
      'sys_scim_subject',
      { id: 'zz_orphan_subject', user_id: 'usr_gone_32113', revision: 1, created_at: new Date(), updated_at: new Date() },
      SYSTEM,
    );
    const pass = countingUserWrites(h);
    expect(await backfillScimProvisionedIdentitySource(pass.engine)).toEqual({ directoryProvisioned: 1, marked: 1 });
    expect(await sourceOf(h, vic.userId)).toBe('idp_provisioned');
  }, 60_000);
});

/**
 * The manager's data engine with the directory-managed mark write refused —
 * a `sys_user` update carrying `source` throws, every other call reaches the
 * real engine (and so the vendor's ambient transaction) unchanged.
 */
function refuseMarkWrites(h: Harness): () => number {
  let refused = 0;
  const real = h.engine;
  const refusing = new Proxy(real, {
    get(target, prop, receiver) {
      if (prop === 'update') {
        return (object: string, data: Record<string, unknown>, options?: unknown) => {
          if (object === 'sys_user' && data && 'source' in data) {
            refused += 1;
            throw new Error('mark write refused (test)');
          }
          return target.update(object, data as never, options as never);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  vi.spyOn(h.manager, 'getDataEngine').mockReturnValue(refusing as never);
  return () => refused;
}

describe('[ADR-0135 D4] the SCIM create fails closed on the directory-managed mark', () => {
  it('(h) a mark that cannot be written fails POST /Users, and neither the user nor its SCIM source persists', async () => {
    const h = await boot();
    const refused = refuseMarkWrites(h);
    const res = await h.send(
      scimRequest(h, 'POST', '/Users', {
        schemas: [USER_SCHEMA],
        userName: 'sol@example.com',
        name: { givenName: 'sol', familyName: 'Example' },
        displayName: 'sol Example',
        emails: [{ value: 'sol@example.com', primary: true, type: 'work' }],
        active: true,
      }),
    );
    expect(refused()).toBeGreaterThan(0);
    expect(res.status, await res.clone().text()).toBe(500);
    const body = (await res.json()) as { schemas?: string[]; status?: string };
    expect(body.schemas).toContain(SCIM_ERROR_SCHEMA);
    expect(body.status).toBe('500');
    expect(await userRow(h, 'sol@example.com')).toBeNull();
    expect(await h.engine.find('sys_scim_user', { where: { user_name: 'sol@example.com' } }, SYSTEM)).toHaveLength(0);
    expect(await h.engine.find('sys_scim_subject', {}, SYSTEM)).toHaveLength(0);
  }, 60_000);
});

describe('[ADR-0135 D4] a SCIM deprovision lands even when the directory-managed mark cannot be written', () => {
  it('(h) PATCH active:false with the mark refused still bans the account with the SCIM reason', async () => {
    const h = await boot();
    const tia = await provision(h, 'tia');
    await unmark(h, tia.userId);
    const refused = refuseMarkWrites(h);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = await setActive(h, tia.scimId, false);
      expect(res.status, `SCIM PATCH failed: ${await res.clone().text()}`).toBe(200);
      expect(refused()).toBe(1);
      const row = await userRow(h, tia.email);
      expect(isBanned(row)).toBe(true);
      expect(row).toMatchObject(SCIM_DEACTIVATED_ROW);
      // The mark stayed unwritten, and said so once.
      expect(await sourceOf(h, tia.userId)).toBe('env_native');
      expect(errors.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('identity-source mark was NOT written'))).toHaveLength(1);
    } finally {
      errors.mockRestore();
    }
  }, 60_000);
});

describe('[ADR-0135 D4/D5.2] admin/set-user-password refuses a SCIM-provisioned user on a cloud-managed environment', () => {
  it('(h) the refusal is 409 RESOURCE_CONFLICT and no local credential is written', async () => {
    const h = await boot();
    const uma = await provision(h, 'uma');
    const prev = process.env.OS_CLOUD_MANAGED;
    process.env.OS_CLOUD_MANAGED = '1';
    resetCloudManagedForTesting();
    try {
      const res = await runAdminSetUserPassword(
        {
          getAuthApi: () => h.manager.getApi() as never,
          getAuthContext: () => h.manager.getAuthContext(),
          getDataEngine: () => h.engine as never,
          assertPasswordComplexity: async () => {},
          noteMustChangePasswordIssued: () => {},
        },
        new Request(`${AUTH}/admin/set-user-password`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ userId: uma.userId, newPassword: PASSWORD }),
        }),
        { id: 'usr_admin_32113' },
      );
      expect(res.status).toBe(CLOUD_MANAGED_REFUSAL_STATUS);
      expect(res.body.error?.code).toBe(CLOUD_MANAGED_REFUSAL_CODE);
      const credentials = await h.engine.find(
        'sys_account',
        { where: { user_id: uma.userId, provider_id: 'credential' } },
        SYSTEM,
      );
      expect(credentials).toHaveLength(0);
      expect(await sourceOf(h, uma.userId)).toBe('idp_provisioned');
    } finally {
      if (prev === undefined) delete process.env.OS_CLOUD_MANAGED;
      else process.env.OS_CLOUD_MANAGED = prev;
      resetCloudManagedForTesting();
    }
  }, 60_000);
});

// ---------------------------------------------------------------------------
// A repeated deactivation re-runs the clean-up an earlier one left unfinished
// ---------------------------------------------------------------------------

/** The directory's lifecycle callback on `h.manager`, spied through: each call still runs it. */
function spyLifecycle(h: Harness) {
  return vi.spyOn(
    h.manager as unknown as { reconcileScimUserLifecycle: (...a: unknown[]) => Promise<void> },
    'reconcileScimUserLifecycle',
  );
}

/** `h.engine` with every `sys_user` update of `accountId` refused, and how many were. */
function refuseAccountWrites(h: Harness, accountId: string): { engine: ObjectQL; refused: () => number } {
  let refused = 0;
  const engine = new Proxy(h.engine, {
    get(target, prop, receiver) {
      if (prop === 'update') {
        return (object: string, data: Record<string, unknown>, options?: unknown) => {
          if (object === 'sys_user' && data?.id === accountId) {
            refused += 1;
            throw new Error('account suspension write refused (test)');
          }
          return target.update(object, data as never, options as never);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { engine, refused: () => refused };
}

/** `PUT /Users/{id}` — the identity provider replacing the whole resource. */
const replaceUser = (h: Harness, person: Provisioned, active: boolean) =>
  h.send(
    scimRequest(h, 'PUT', `/Users/${person.scimId}`, {
      schemas: [USER_SCHEMA],
      userName: person.email,
      name: { givenName: person.email.split('@')[0], familyName: 'Example' },
      displayName: `${person.email.split('@')[0]} Example`,
      emails: [{ value: person.email, primary: true, type: 'work' }],
      active,
    }),
  );

describe('a SCIM write that leaves an already-inactive person inactive re-runs the deactivation clean-up, a repeated PATCH active:false included', () => {
  it('(r) a suspension left unfinished by the deactivation is completed by an identical repeated PATCH active:false', async () => {
    const h = await boot();
    const vic = await provision(h, 'vic');
    const raw = await agentAccount(h, vic.userId, 'usr_agent_vic');
    const real = h.engine;
    const refusing = refuseAccountWrites(h, 'usr_agent_vic');
    vi.spyOn(h.manager, 'getDataEngine').mockReturnValue(refusing.engine as never);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect((await setActive(h, vic.scimId, false)).status).toBe(200);
      expect(refusing.refused()).toBe(1);
      expect(isBanned(await userRow(h, vic.email))).toBe(true);
      expect(await accountBan(h, 'usr_agent_vic')).toEqual(RUNNING);
      expect(await keyDoor(h, raw)).toBe('admitted');
    } finally {
      errors.mockRestore();
    }

    vi.mocked(h.manager.getDataEngine).mockReturnValue(real as never);
    const lifecycle = spyLifecycle(h);
    const res = await setActive(h, vic.scimId, false);
    expect(res.status, `SCIM PATCH failed: ${await res.clone().text()}`).toBe(200);
    expect(((await res.json()) as { active?: boolean }).active).toBe(false);
    expect(lifecycle).toHaveBeenCalledTimes(1);
    expect(lifecycle.mock.calls[0]![0]).toMatchObject({ userId: vic.userId, active: false });
    expect(await accountBan(h, 'usr_agent_vic')).toEqual(DIRECTORY_SUSPENDED);
    expect(await keyDoor(h, raw)).toBe('refused:owner_banned');
    // The person stays deactivated with the directory's own reason.
    const row = await userRow(h, vic.email);
    expect(isBanned(row)).toBe(true);
    expect(row).toMatchObject(SCIM_DEACTIVATED_ROW);
  }, 60_000);

  it('(r) a key left unrevoked by the deactivation is revoked by the repeated PATCH, and the person\'s sessions end with it', async () => {
    const h = await boot();
    const wes = await provision(h, 'wes');
    await mintKey(h, wes.userId, 'key_wes');
    const real = h.engine;
    const refusing = new Proxy(real, {
      get(target, prop, receiver) {
        if (prop === 'update') {
          return (object: string, data: Record<string, unknown>, options?: unknown) => {
            if (object === 'sys_api_key') throw new Error('key revocation write refused (test)');
            return target.update(object, data as never, options as never);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    vi.spyOn(h.manager, 'getDataEngine').mockReturnValue(refusing as never);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect((await setActive(h, wes.scimId, false)).status).toBe(200);
      expect(await keyRow(h, 'key_wes')).toEqual(LIVE);
    } finally {
      errors.mockRestore();
    }
    vi.mocked(h.manager.getDataEngine).mockReturnValue(real as never);
    // A session opened while the directory's ban was lifted out of band, as
    // the vendor's own revocation after an inactive reconcile would end it.
    await h.engine.update('sys_user', { id: wes.userId, banned: false, ban_reason: null }, SYSTEM);
    await attachPassword(h, wes);
    await expectSignInAccepted(h, wes.email);
    expect(await sessionCount(h, wes.userId)).toBeGreaterThan(0);

    expect((await setActive(h, wes.scimId, false)).status).toBe(200);
    expect(await keyRow(h, 'key_wes')).toEqual(SCIM_REVOKED);
    const row = await userRow(h, wes.email);
    expect(isBanned(row)).toBe(true);
    expect(row).toMatchObject(SCIM_DEACTIVATED_ROW);
    expect(await sessionCount(h, wes.userId)).toBe(0);
  }, 60_000);

  it.each([
    { write: 'the PATCH that deactivates the person', repeated: false },
    { write: 'an identical repeated PATCH', repeated: true },
  ])('(r) $write takes the tokens issued in the sessions it ends, and tells the application holding one', async ({ repeated }) => {
    const h = await boot({ oidcProvider: true });
    const lou = await provision(h, 'lou');
    if (repeated) {
      expect((await setActive(h, lou.scimId, false)).status).toBe(200);
      // A session opened while the directory's ban was lifted out of band, as in the case above.
      await h.engine.update('sys_user', { id: lou.userId, banned: false, ban_reason: null }, SYSTEM);
    }
    await attachPassword(h, lou);
    await expectSignInAccepted(h, lou.email);
    const [session] = (await h.engine.find('sys_session', { where: { user_id: lou.userId } }, SYSTEM)) as Array<{ id: string }>;
    const logout = 'https://app.example.com/logout';
    await h.engine.insert('sys_oauth_application', {
      id: 'app_lou', client_id: 'client_lou', name: 'App', redirect_uris: '["https://app.example.com/cb"]',
      backchannel_logout_uri: logout,
    } as never, SYSTEM);
    await h.engine.insert('sys_oauth_access_token', {
      id: 'at_lou', token: 'hash_lou', client_id: 'client_lou', session_id: session!.id, user_id: lou.userId,
      expires_at: new Date(Date.now() + 3_600_000), scopes: '["openid"]',
    } as never, SYSTEM);
    const told: string[] = [];
    const fetched = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      told.push(String(input instanceof Request ? input.url : input));
      return new Response(null, { status: 200 });
    });
    try {
      expect((await setActive(h, lou.scimId, false)).status).toBe(200);
    } finally {
      fetched.mockRestore();
    }
    expect(isBanned(await userRow(h, lou.email))).toBe(true);
    expect(await sessionCount(h, lou.userId)).toBe(0);
    const token = (await h.engine.findOne('sys_oauth_access_token', { where: { id: 'at_lou' } }, SYSTEM)) as { revoked?: unknown } | null;
    expect(token === null || Boolean(token.revoked), 'the token ended with its session').toBe(true);
    expect(told).toEqual([logout]);
  }, 60_000);

  it('(r) CONTROL: an active person\'s repeated PATCH, and a deactivation that changes the resource, run the callback no more than the vendor does', async () => {
    const h = await boot();
    const xia = await provision(h, 'xia');
    await agentAccount(h, xia.userId, 'usr_agent_xia');
    const lifecycle = spyLifecycle(h);

    expect((await setActive(h, xia.scimId, true)).status).toBe(200);
    expect((await setDisplayName(h, xia.scimId, 'xia Example')).status).toBe(200);
    expect(lifecycle).not.toHaveBeenCalled();
    expect(isBanned(await userRow(h, xia.email))).toBe(false);
    expect(await accountBan(h, 'usr_agent_xia')).toEqual(RUNNING);

    // The deactivation itself changes the resource: the vendor's one call, no second.
    expect((await setActive(h, xia.scimId, false)).status).toBe(200);
    expect(lifecycle).toHaveBeenCalledTimes(1);
    expect(await accountBan(h, 'usr_agent_xia')).toEqual(DIRECTORY_SUSPENDED);
  }, 60_000);

  it('(r) CONTROL: a PUT and a DELETE on an inactive person run the callback once each, as before', async () => {
    const h = await boot();
    const yan = await provision(h, 'yan');
    expect((await setActive(h, yan.scimId, false)).status).toBe(200);
    const lifecycle = spyLifecycle(h);

    const put = await replaceUser(h, yan, false);
    expect(put.status, `SCIM PUT failed: ${await put.clone().text()}`).toBe(200);
    expect(lifecycle).toHaveBeenCalledTimes(1);

    const del = await h.send(scimRequest(h, 'DELETE', `/Users/${yan.scimId}`));
    expect(del.status, `SCIM DELETE failed: ${await del.clone().text()}`).toBe(204);
    expect(lifecycle).toHaveBeenCalledTimes(2);
    const row = await userRow(h, yan.email);
    expect(isBanned(row)).toBe(true);
    expect(row).toMatchObject(SCIM_DEACTIVATED_ROW);
  }, 60_000);

  it('(r) a clean-up that throws on the repeat keeps the answer served and says so once at error', async () => {
    const h = await boot();
    const zed = await provision(h, 'zed');
    expect((await setActive(h, zed.scimId, false)).status).toBe(200);
    const lifecycle = spyLifecycle(h).mockRejectedValueOnce(new Error('reconcile refused (test)'));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = await setActive(h, zed.scimId, false);
      expect(res.status, `SCIM PATCH failed: ${await res.clone().text()}`).toBe(200);
      expect(lifecycle).toHaveBeenCalledTimes(1);
      expect(errors.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('deactivation clean-up for user'))).toHaveLength(1);
    } finally {
      errors.mockRestore();
    }
    expect(isBanned(await userRow(h, zed.email))).toBe(true);
  }, 60_000);
});

// ---------------------------------------------------------------------------
// At the first boot, AI service accounts of owners disabled earlier are suspended once
// ---------------------------------------------------------------------------

describe('at the first boot on the release, a running AI service account whose owner is not accountable is suspended once', () => {
  const disableDirectly = (h: Harness, userId: string, reason: string) =>
    h.engine.update('sys_user', { id: userId, banned: true, ban_reason: reason, ban_expires: null }, SYSTEM);
  const sweepLedgerRow = (h: Harness) =>
    h.engine.findOne('sys_migration', { where: { id: SERVICE_ACCOUNT_DISABLED_OWNER_SWEEP_MIGRATION_ID }, fields: ['id', 'details'] }, SYSTEM) as Promise<
      Record<string, unknown> | null
    >;
  const quietLogger = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

  it('(s) accounts of an owner banned, deactivated or gone before the release are suspended with the reason the owner\'s state names, listed once; a second boot does nothing', async () => {
    const h = await boot();
    const ada = await member(h, 'ada_sweep');
    const bo = await member(h, 'bo_sweep');
    const cal = await member(h, 'cal_sweep');
    const rawBanned = await agentAccount(h, ada.userId, 'usr_agent_sweep_a_banned');
    const rawGone = await agentAccount(h, bo.userId, 'usr_agent_sweep_b_deactivated');
    const rawLeft = await agentAccount(h, cal.userId, 'usr_agent_sweep_c_left');
    // Owners disabled the way a row from before the doors suspended accounts was: a direct write, nothing suspended.
    await disableDirectly(h, ada.userId, 'Policy violation');
    await disableDirectly(h, bo.userId, SCIM_DEACTIVATION_BAN_REASON);
    await h.engine.delete('sys_member', { where: { id: `mem_${cal.userId}_${AGENT_ORG}` }, ...SYSTEM } as never);
    expect([await keyDoor(h, rawBanned), await keyDoor(h, rawGone), await keyDoor(h, rawLeft)], 'CONTROL: running before the sweep').toEqual([
      'admitted',
      'admitted',
      'admitted',
    ]);

    const logger = quietLogger();
    // Two rows a page: the walk crosses page boundaries.
    const first = await runOneTimeDisabledOwnerSweep(h.engine, logger, { pageSize: 2 });
    expect(first.status).toBe('ran');
    expect(first.summary).toMatchObject({
      scanned: 3,
      suspended: [
        { accountId: 'usr_agent_sweep_a_banned', cause: 'owner_banned' },
        { accountId: 'usr_agent_sweep_b_deactivated', cause: 'owner_deactivated' },
        { accountId: 'usr_agent_sweep_c_left', cause: 'owner_left' },
      ],
      failed: [],
    });
    expect(await accountBan(h, 'usr_agent_sweep_a_banned')).toEqual(BAN_SUSPENDED);
    expect(await accountBan(h, 'usr_agent_sweep_b_deactivated')).toEqual(DIRECTORY_SUSPENDED);
    expect(await accountBan(h, 'usr_agent_sweep_c_left')).toEqual(LEFT_SUSPENDED);
    expect([await keyDoor(h, rawBanned), await keyDoor(h, rawGone), await keyDoor(h, rawLeft)]).toEqual([
      'refused:owner_banned',
      'refused:owner_banned',
      'refused:owner_banned',
    ]);
    // Suspension is the ban: nothing is revoked.
    expect(await keyRow(h, 'key_usr_agent_sweep_a_banned')).toEqual(LIVE);
    const listed = logger.warn.mock.calls.filter((c) => String(c[0]).includes('were suspended at this boot'));
    expect(listed).toHaveLength(1);
    expect((listed[0]![1] as { accounts: { accountId: string }[] }).accounts.map((a) => a.accountId)).toEqual([
      'usr_agent_sweep_a_banned',
      'usr_agent_sweep_b_deactivated',
      'usr_agent_sweep_c_left',
    ]);
    expect(logger.error).not.toHaveBeenCalled();
    expect(await sweepLedgerRow(h)).toMatchObject({ id: SERVICE_ACCOUNT_DISABLED_OWNER_SWEEP_MIGRATION_ID });

    // Recorded: a later boot reads the record and changes nothing, even on an account the sweep would have suspended.
    // (A row written past the doors, which refuse a disabled owner at register.)
    await agentAccount(h, ada.userId, 'usr_agent_sweep_d_later');
    expect((await runOneTimeDisabledOwnerSweep(h.engine, logger)).status).toBe('already-run');
    expect(await accountBan(h, 'usr_agent_sweep_d_later')).toEqual(RUNNING);
  }, 60_000);

  it('(s) CONTROL: an active owner\'s account, an account already suspended and a retired account are left as they are', async () => {
    const h = await boot();
    const dov = await member(h, 'dov_sweep');
    const eli = await member(h, 'eli_sweep');
    const rawActive = await agentAccount(h, dov.userId, 'usr_agent_sweep_e_active');
    await agentAccount(h, eli.userId, 'usr_agent_sweep_f_stopped');
    await h.engine.update('sys_user', { id: 'usr_agent_sweep_f_stopped', banned: true, ban_reason: 'Stopped by a platform administrator', ban_expires: null }, SYSTEM);
    await agentAccount(h, eli.userId, 'usr_agent_sweep_g_retired');
    await h.engine.delete('sys_member', { where: { id: 'mem_usr_agent_sweep_g_retired' }, ...SYSTEM } as never);
    await disableDirectly(h, eli.userId, 'Policy violation');

    const pass = await runOneTimeDisabledOwnerSweep(h.engine, quietLogger());
    expect(pass.status).toBe('ran');
    expect(pass.summary).toMatchObject({
      scanned: 3,
      suspended: [],
      leftRunning: 1,
      retired: ['usr_agent_sweep_g_retired'],
      alreadyStopped: 1,
      failed: [],
    });
    expect(await accountBan(h, 'usr_agent_sweep_e_active')).toEqual(RUNNING);
    expect(await keyDoor(h, rawActive)).toBe('admitted');
    expect(await accountBan(h, 'usr_agent_sweep_f_stopped')).toEqual(adminStop('Stopped by a platform administrator'));
    expect(await accountBan(h, 'usr_agent_sweep_g_retired')).toEqual(RUNNING);
  }, 60_000);

  it('(s) a suspended account is resumed through the resume door once an administrator names an active owner', async () => {
    const h = await boot();
    const fay = await member(h, 'fay_sweep');
    const gus = await member(h, 'gus_sweep');
    const raw = await agentAccount(h, fay.userId, 'usr_agent_sweep_h');
    await disableDirectly(h, fay.userId, SCIM_DEACTIVATION_BAN_REASON);
    expect((await runOneTimeDisabledOwnerSweep(h.engine, quietLogger())).status).toBe('ran');
    expect(await accountBan(h, 'usr_agent_sweep_h')).toEqual(DIRECTORY_SUSPENDED);

    // Resume is refused while the owner is still deactivated …
    expect(await platformResume(h, 'usr_agent_sweep_h')).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
    // … and works once an active member is named the owner.
    expect(await setOwner(h, 'usr_agent_sweep_h', gus.userId)).toEqual({ status: 200 });
    expect(await platformResume(h, 'usr_agent_sweep_h')).toEqual({ status: 200 });
    expect(await accountBan(h, 'usr_agent_sweep_h')).toEqual(RUNNING);
    expect(await keyDoor(h, raw)).toBe('admitted');
  }, 60_000);

  it('#42235 (s) an owner the directory deactivated since the cause existed (its cause, no reason) is read as deactivated; one with an administrator\'s words beside the cause as banned', async () => {
    const h = await boot();
    const ora = await member(h, 'ora_sweep');
    const pat = await member(h, 'pat_sweep');
    await agentAccount(h, ora.userId, 'usr_agent_sweep_coded');
    await agentAccount(h, pat.userId, 'usr_agent_sweep_worded');
    await h.engine.update('sys_user', { id: ora.userId, banned: true, ban_reason: null, ban_cause: 'scim_deactivated', ban_expires: null }, SYSTEM);
    await h.engine.update('sys_user', { id: pat.userId, banned: true, ban_reason: 'Policy violation', ban_cause: 'scim_deactivated', ban_expires: null }, SYSTEM);
    expect((await runOneTimeDisabledOwnerSweep(h.engine, quietLogger())).status).toBe('ran');
    expect(await accountBan(h, 'usr_agent_sweep_coded')).toEqual(DIRECTORY_SUSPENDED);
    expect(await accountBan(h, 'usr_agent_sweep_worded')).toEqual(BAN_SUSPENDED);
  }, 60_000);

  it('(s) a sweep with a failed write records nothing and logs it at error; the next boot runs it again and finishes', async () => {
    const h = await boot();
    const hal = await member(h, 'hal_sweep');
    await agentAccount(h, hal.userId, 'usr_agent_sweep_i');
    await disableDirectly(h, hal.userId, 'Policy violation');
    const refusing = refuseAccountWrites(h, 'usr_agent_sweep_i');
    const logger = quietLogger();
    const failed = await runOneTimeDisabledOwnerSweep(refusing.engine, logger);
    expect(failed.status).toBe('incomplete');
    expect(logger.error.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('did not finish'))).toHaveLength(1);
    expect(await sweepLedgerRow(h)).toBeNull();
    expect(await accountBan(h, 'usr_agent_sweep_i')).toEqual(RUNNING);

    const again = await runOneTimeDisabledOwnerSweep(h.engine, quietLogger());
    expect(again.status).toBe('ran');
    expect(await accountBan(h, 'usr_agent_sweep_i')).toEqual(BAN_SUSPENDED);
    expect(await sweepLedgerRow(h)).toMatchObject({ id: SERVICE_ACCOUNT_DISABLED_OWNER_SWEEP_MIGRATION_ID });
  }, 60_000);
});

describe('the plugin\'s boot runs the timed-ban re-judgement and then the disabled-owner sweep on the kernel\'s engine', () => {
  /**
   * The kernel's `objectql` service as the plugin's `kernel:ready` hooks see
   * it: the harness engine, with hook registration a no-op so the pooled
   * engine does not gain a second copy of guards it already carries.
   */
  const kernelEngine = (h: Harness) =>
    new Proxy(h.engine, {
      get(target, key, receiver) {
        if (key === 'registerHook' || key === 'unregisterHooksByPackage') return () => undefined;
        const value = Reflect.get(target, key, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });

  async function bootPlugin(h: Harness) {
    const ready: Array<() => Promise<void>> = [];
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const engine = kernelEngine(h);
    const ctx = {
      registerService: vi.fn(),
      getService: vi.fn((name: string): unknown => {
        if (name === 'manifest') return { register: vi.fn() };
        if (name === 'objectql') return engine;
        return undefined;
      }),
      getServices: vi.fn(() => new Map()),
      hook: vi.fn((name: string, handler: () => Promise<void>) => {
        if (name === 'kernel:ready') ready.push(handler);
      }),
      trigger: vi.fn(),
      logger,
      getKernel: vi.fn(),
    } as unknown as PluginContext;
    const plugin = new AuthPlugin({ secret: SECRET, baseUrl: BASE });
    await plugin.init(ctx);
    await plugin.start(ctx);
    for (const handler of ready) {
      try {
        await handler();
      } catch {
        /* other kernel:ready work needs services this double does not offer */
      }
    }
    return logger;
  }

  it('(s) one boot suspends the running account of a disabled owner and lists it once, and makes a timed ban in force lasting', async () => {
    const h = await boot();
    const ivy = await member(h, 'ivy_boot');
    const jon = await member(h, 'jon_boot');
    const raw = await agentAccount(h, ivy.userId, 'usr_agent_boot_sweep');
    await agentAccount(h, jon.userId, 'usr_agent_boot_timed', AGENT_ORG, {
      banReason: 'Cooling off',
      banExpires: new Date(Date.now() + 3_600_000),
    });
    await h.engine.update('sys_user', { id: ivy.userId, banned: true, ban_reason: 'Policy violation', ban_expires: null }, SYSTEM);
    expect(await keyDoor(h, raw), 'CONTROL: running before the boot').toBe('admitted');
    expect(await accountBanExpiry(h, 'usr_agent_boot_timed'), 'CONTROL: the stored ban is timed').not.toBeNull();

    const logger = await bootPlugin(h);

    expect(await accountBan(h, 'usr_agent_boot_sweep')).toEqual(BAN_SUSPENDED);
    expect(await keyDoor(h, raw)).toBe('refused:owner_banned');
    const listed = logger.warn.mock.calls.filter((c) => String(c[0]).includes('were suspended at this boot'));
    expect(listed).toHaveLength(1);
    expect((listed[0]![1] as { accounts: { accountId: string }[] }).accounts.map((a) => a.accountId)).toEqual(['usr_agent_boot_sweep']);
    // The timed-ban re-judgement ran in the same boot: the ban in force now lasts.
    expect(await accountBan(h, 'usr_agent_boot_timed')).toEqual(adminStop('Cooling off'));
    expect(await accountBanExpiry(h, 'usr_agent_boot_timed')).toBeNull();
  }, 60_000);
});
