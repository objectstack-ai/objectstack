// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42784] A custom column on `sys_user` or `sys_organization` keeps its value
 * through every path in this package that writes those rows after they exist.
 *
 * ## The composition
 *
 * One real `ObjectKernel` for the file: a real ObjectQL engine on in-memory
 * SQLite, the real `AuthPlugin` with its routes mounted on a real Hono app
 * (organization, admin and SCIM plugins on), the real `SecurityPlugin` and
 * `SharingServicePlugin`. The one stand-in is the platform identity provider
 * a pending person signs in through: its HTTP endpoints are stubbed.
 *
 * The two columns come from an extension declared in this file, by a package
 * that exists only here, through the manifest path any package takes. Which
 * package holds such fields in a product is not this file's subject.
 *
 * ## How a verdict is read
 *
 * Each case writes a value first, runs the path through its HTTP door, and
 * reads the stored row back with the driver's own SQL, below the engine, by
 * email or slug: the row's `id` and the column. A path keeps the value when
 * both are what they were. Each case also asserts what the path itself did (a
 * column it wrote, a session it opened), so a door that did nothing cannot
 * read as one that kept the value.
 *
 * The control replaces a row by hand and reads the loss with the same reader.
 * One path loses the value today, asserted as it is: a pending person removed
 * with `admin/remove-sso-user` and added again is a new row.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel, resetCloudManagedForTesting, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { HonoHttpServer } from '@objectstack/plugin-hono-server';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { AuthPlugin } from './auth-plugin.js';
import { PLATFORM_IDP_PROVIDER_ID } from './implicit-account-linking.js';
import { PENDING_SSO_SOURCE } from './pending-sso-marker.js';
// Clocked windows measure behaviour, never loading (AGENTS.md, Build & Test).
import '@objectstack/core/egress';
import 'better-auth';
import 'better-auth/api';
import 'better-auth/plugins';
import 'better-auth/plugins/admin';
import 'better-auth/plugins/bearer';
import 'better-auth/plugins/custom-session';
import 'better-auth/plugins/generic-oauth';
import 'better-auth/plugins/organization';
import 'better-auth/plugins/organization/access';
import '@better-auth/oauth-provider';
import '@better-auth/scim';

const BASE = 'http://localhost:3000';
const AUTH = `${BASE}/api/v1/auth`;
const SECRET = 'test-secret-at-least-32-chars-long-42784';
const PASSWORD = 'S3cure!Passw0rd-42784';
const IDP = 'https://idp.example.test';
const ADMIN_EMAIL = 'admin.42784@example.com';
const SCIM_USER = 'urn:ietf:params:scim:schemas:core:2.0:User';
const SCIM_ENTERPRISE_USER = 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User';
const SCIM_PATCH = 'urn:ietf:params:scim:api:messages:2.0:PatchOp';
const SYSTEM = { context: { isSystem: true } } as const;

const USER_COLUMN = 'badge_no__c';
const ORG_COLUMN = 'cost_center__c';

/** The stored row's identity and its custom value: what a path has to leave alone. */
interface Kept {
  id: string;
  value: unknown;
}

const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
/** The real HTTP adapter, never listening: every request goes through `app.request`. */
const httpServer = new HonoHttpServer(0);
const app = httpServer.getRawApp();
let kernel: ObjectKernel;
let ql: ObjectQL;
let adminBearer: string;
let adminId: string;
/** The administrator's row as `sign-up/email` inserted it, before any case wrote to it. */
let signedUp: Kept;
let organizationId: string;
let scimToken: string;

function hostPlugin(): Plugin {
  return {
    name: 'test.host',
    type: 'standard',
    version: '1.0.0',
    async init(ctx: PluginContext) {
      ctx.registerService('driver.default', driver);
      ctx.registerService('http-server', httpServer);
    },
  };
}

/** One nullable text column on each identity table, declared as any package declares an extension. */
function identityColumnsPlugin(): Plugin {
  return {
    name: 'test.identity-columns',
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.identity-columns',
        namespace: 'qa_idc',
        version: '1.0.0',
        type: 'plugin',
        name: 'Identity columns fixture',
        objectExtensions: [
          { extend: 'sys_user', fields: { [USER_COLUMN]: { type: 'text', label: 'Badge number' } } },
          { extend: 'sys_organization', fields: { [ORG_COLUMN]: { type: 'text', label: 'Cost center' } } },
        ],
      });
    },
  };
}

// ── Environment ─────────────────────────────────────────────────────────────

const ENV_KEYS = [
  'OS_CLOUD_MANAGED', 'OS_AUTH_SSO_ONLY', 'OS_PLATFORM_OWNER_EMAIL', 'OS_TENANCY_POSTURE', 'OS_MULTI_ORG_ENABLED',
  'OS_SEED_ADMIN', 'OS_SCIM_ENABLED', 'OS_SSO_ENABLED',
] as const;
const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

/** The pending-person doors answer only on a cloud-managed environment; every door reads the switch per request. */
function setManaged(on: boolean): void {
  if (on) process.env.OS_CLOUD_MANAGED = '1';
  else delete process.env.OS_CLOUD_MANAGED;
  resetCloudManagedForTesting();
}

// ── Doors ───────────────────────────────────────────────────────────────────

const cookiesFrom = (res: Response): string[] =>
  (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]!).filter(Boolean);

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  app.request(`${AUTH}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE, ...headers },
    body: JSON.stringify(body),
  });

async function asAdmin(path: string, body: unknown, status = 200): Promise<any> {
  const res = await post(path, body, { authorization: `Bearer ${adminBearer}` });
  const text = await res.text();
  expect(res.status, `${path}: ${text}`).toBe(status);
  return JSON.parse(text);
}

async function scim(method: string, path: string, body: unknown, status: number): Promise<any> {
  const res = await app.request(`${AUTH}/scim/v2${path}`, {
    method,
    headers: { origin: BASE, authorization: `Bearer ${scimToken}`, 'content-type': 'application/scim+json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  expect(res.status, `${method} ${path}: ${text}`).toBe(status);
  return text ? JSON.parse(text) : undefined;
}

async function signIn(email: string): Promise<string> {
  const res = await post('/sign-in/email', { email, password: PASSWORD });
  expect(res.status, `sign-in ${email}: ${await res.clone().text()}`).toBe(200);
  const token = res.headers.get('set-auth-token');
  expect(token, `sign-in ${email} must mint a session`).toBeTruthy();
  return token!;
}

/** One OAuth round trip through the platform identity provider, which asserts `email`. */
async function signInThroughPlatform(email: string): Promise<URL> {
  vi.stubGlobal('fetch', async (input: unknown) => {
    const url = input instanceof Request ? input.url : String(input);
    const answer = url === `${IDP}/token`
      ? { access_token: 'at-42784', token_type: 'Bearer', expires_in: 3600 }
      : url === `${IDP}/userinfo`
        ? { id: `sub-${email}`, sub: `sub-${email}`, email, email_verified: true, name: 'Asserted Name' }
        : undefined;
    if (!answer) throw new Error(`unexpected outbound request: ${url}`);
    return new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  const begin = await post('/sign-in/social', { provider: PLATFORM_IDP_PROVIDER_ID, callbackURL: `${BASE}/after`, disableRedirect: true });
  expect(begin.status, await begin.clone().text()).toBe(200);
  const state = new URL(((await begin.json()) as { url: string }).url).searchParams.get('state');
  const callback = await app.request(
    `${AUTH}/callback/${PLATFORM_IDP_PROVIDER_ID}?code=code-1&state=${encodeURIComponent(state!)}`,
    { headers: { cookie: cookiesFrom(begin).join('; ') } },
  );
  expect(callback.status, await callback.clone().text()).toBe(302);
  return new URL(callback.headers.get('location')!, BASE);
}

// ── Storage, read and written below every door ──────────────────────────────

/** The one stored `sys_user` row at `email`, by the driver's own SQL. */
async function storedUser(email: string): Promise<Record<string, unknown>> {
  const rows = (await driver.getKnex()('sys_user').where({ email })) as Array<Record<string, unknown>>;
  expect(rows, `exactly one sys_user row holds ${email}`).toHaveLength(1);
  return rows[0]!;
}

async function storedOrganization(): Promise<Record<string, unknown>> {
  const rows = (await driver.getKnex()('sys_organization').where({ id: organizationId })) as Array<Record<string, unknown>>;
  expect(rows).toHaveLength(1);
  return rows[0]!;
}

const userKept = async (email: string): Promise<Kept> => {
  const row = await storedUser(email);
  return { id: String(row.id), value: row[USER_COLUMN] };
};

/** Give the person a value, and answer what every later read of a path that keeps it must equal. */
async function writeUserValue(email: string, value: string): Promise<Kept> {
  const { id } = await storedUser(email);
  await ql.update('sys_user', { id, [USER_COLUMN]: value }, SYSTEM);
  const kept = { id: String(id), value };
  expect(await userKept(email), 'the value must be stored before the path runs').toEqual(kept);
  return kept;
}

const signUp = async (email: string) => {
  const res = await post('/sign-up/email', { email, password: PASSWORD, name: 'Signed Up' });
  expect(res.status, `sign-up ${email}: ${await res.clone().text()}`).toBe(200);
};

/** People through the administrator's import door, with no password. */
const importPeople = (rows: Array<Record<string, unknown>>, mode: 'insert' | 'upsert' = 'insert') =>
  asAdmin('/admin/import-users', { format: 'json', passwordPolicy: 'none', mode, rows });

const addPending = async (email: string): Promise<string> =>
  (await asAdmin('/admin/add-sso-user', { email, name: 'Pending Person' }, 201)).data.userId;

const scimUserBody = (email: string, familyName: string, managerScimId?: string) => ({
  schemas: managerScimId ? [SCIM_USER, SCIM_ENTERPRISE_USER] : [SCIM_USER],
  userName: email,
  externalId: `ext-${email}`,
  name: { givenName: 'Dir', familyName },
  displayName: `Dir ${familyName}`,
  emails: [{ value: email, type: 'work', primary: true }],
  active: true,
  ...(managerScimId ? { [SCIM_ENTERPRISE_USER]: { manager: { value: managerScimId } } } : {}),
});
const provision = async (email: string): Promise<string> => (await scim('POST', '/Users', scimUserBody(email, 'Created'), 201)).id;
const scimPatch = (scimId: string, op: Record<string, unknown>) =>
  scim('PATCH', `/Users/${scimId}`, { schemas: [SCIM_PATCH], Operations: [op] }, 200);

// ── The deployment ──────────────────────────────────────────────────────────

beforeAll(async () => {
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  process.env.OS_PLATFORM_OWNER_EMAIL = ADMIN_EMAIL;
  setManaged(false);
  kernel = new ObjectKernel({ logger: { level: 'silent' } } as never);
  await kernel.use(hostPlugin());
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new AuthPlugin({
    secret: SECRET,
    baseUrl: BASE,
    plugins: { admin: true, organization: true, scim: true },
    oidcProviders: [{
      providerId: PLATFORM_IDP_PROVIDER_ID,
      clientId: 'client-42784',
      clientSecret: 'secret-42784',
      authorizationUrl: `${IDP}/authorize`,
      tokenUrl: `${IDP}/token`,
      userInfoUrl: `${IDP}/userinfo`,
      pkce: false,
    }],
  } as never));
  await kernel.use(new SecurityPlugin());
  await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
  await kernel.use(identityColumnsPlugin());
  await kernel.bootstrap();
  ql = kernel.getService<ObjectQL>('objectql');

  await signUp(ADMIN_EMAIL);
  signedUp = await userKept(ADMIN_EMAIL);
  adminId = signedUp.id;
  await ql.update('sys_user', { id: adminId, email_verified: true }, SYSTEM);
  adminBearer = await signIn(ADMIN_EMAIL);
  const organizations = (await driver.getKnex()('sys_organization').select('id')) as Array<{ id: string }>;
  expect(organizations, 'the single posture boots with its Default Organization').toHaveLength(1);
  organizationId = organizations[0]!.id;
  scimToken = (await asAdmin('/admin/scim/mint-credential', { connectionId: 'scim-42784', organizationId })).data.token;
}, 60_000);

afterAll(async () => {
  await kernel?.shutdown();
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  resetCloudManagedForTesting();
}, 30_000);

beforeEach(() => setManaged(false));
afterEach(() => vi.unstubAllGlobals());

// ── The premises ────────────────────────────────────────────────────────────

describe('the fixture columns', () => {
  it('are real columns of the two tables, and the auth library inserts rows that leave them NULL', async () => {
    const knex = driver.getKnex();
    expect(await knex.schema.hasColumn('sys_user', USER_COLUMN)).toBe(true);
    expect(await knex.schema.hasColumn('sys_organization', ORG_COLUMN)).toBe(true);

    expect(signedUp, 'sign-up/email').toEqual({ id: adminId, value: null });
    const first = await signInThroughPlatform('fresh.sign-in@example.com');
    expect(first.searchParams.get('error'), 'a sign-in that creates the person').toBeNull();
    await importPeople([{ email: 'fresh.import@example.com', name: 'Fresh Import' }]);
    await provision('fresh.scim@example.com');
    for (const email of ['fresh.sign-in@example.com', 'fresh.import@example.com', 'fresh.scim@example.com']) {
      expect((await userKept(email)).value, email).toBeNull();
    }
  });

  it('CONTROL: a row deleted and inserted again by hand reads as a loss, under the same id', async () => {
    const email = 'control@example.com';
    await importPeople([{ email, name: 'Control' }]);
    const kept = await writeUserValue(email, 'B-CONTROL');

    const knex = driver.getKnex();
    const { [USER_COLUMN]: _dropped, ...vendorColumns } = await storedUser(email);
    await knex('sys_user').where({ email }).del();
    await knex('sys_user').insert(vendorColumns);

    const after = await userKept(email);
    expect(after).not.toEqual(kept);
    expect(after).toEqual({ id: kept.id, value: null });
  });
});

// ── Signing in ──────────────────────────────────────────────────────────────

describe('a sign-in keeps the value on sys_user', () => {
  it('a password sign-in', async () => {
    const kept = await writeUserValue(ADMIN_EMAIL, 'B-SIGN-IN');
    await signIn(ADMIN_EMAIL);
    expect(await userKept(ADMIN_EMAIL)).toEqual(kept);
  });

  it('the first sign-in of a pending person, which binds to their row and keeps its id', async () => {
    setManaged(true);
    const email = 'pending.first@example.com';
    const addedId = await addPending(email);
    const kept = await writeUserValue(email, 'B-PENDING');
    expect(kept.id).toBe(addedId);

    const landed = await signInThroughPlatform(email);

    expect(landed.searchParams.get('error')).toBeNull();
    // The sign-in wrote this row: the pending marker is gone and the session is this person's.
    expect((await storedUser(email)).source).toBe('idp_provisioned');
    expect(await driver.getKnex()('sys_session').where({ user_id: addedId })).toHaveLength(1);
    expect(await userKept(email)).toEqual(kept);
  });
});

// ── SCIM ────────────────────────────────────────────────────────────────────

describe('a SCIM write keeps the value on sys_user', () => {
  it('PATCH of an attribute', async () => {
    const email = 'scim.patch@example.com';
    const scimId = await provision(email);
    const kept = await writeUserValue(email, 'B-SCIM-PATCH');

    await scimPatch(scimId, { op: 'replace', path: 'displayName', value: 'Patched Name' });

    expect((await storedUser(email)).name).toBe('Patched Name');
    expect(await userKept(email)).toEqual(kept);
  });

  it('PUT, which replaces the whole resource, manager included', async () => {
    const email = 'scim.put@example.com';
    const scimId = await provision(email);
    const bossScimId = await provision('scim.boss@example.com');
    const kept = await writeUserValue(email, 'B-SCIM-PUT');

    await scim('PUT', `/Users/${scimId}`, scimUserBody(email, 'Replaced', bossScimId), 200);

    expect(await storedUser(email)).toMatchObject({
      name: 'Dir Replaced',
      manager_id: (await storedUser('scim.boss@example.com')).id,
    });
    expect(await userKept(email)).toEqual(kept);
  });

  it('PATCH active: false, then active: true', async () => {
    const email = 'scim.active@example.com';
    const scimId = await provision(email);
    const kept = await writeUserValue(email, 'B-SCIM-ACTIVE');

    await scimPatch(scimId, { op: 'replace', path: 'active', value: false });
    expect(await storedUser(email)).toMatchObject({ banned: 1 });
    expect(await userKept(email)).toEqual(kept);

    await scimPatch(scimId, { op: 'replace', path: 'active', value: true });
    expect(await storedUser(email)).toMatchObject({ banned: 0 });
    expect(await userKept(email)).toEqual(kept);
  });

  it('DELETE, then POST of the same person, which binds to the row that stayed', async () => {
    const email = 'scim.rehired@example.com';
    const scimId = await provision(email);
    const kept = await writeUserValue(email, 'B-SCIM-DELETE');

    await scim('DELETE', `/Users/${scimId}`, undefined, 204);
    expect(await storedUser(email)).toMatchObject({ banned: 1 });
    expect(await userKept(email)).toEqual(kept);

    const againScimId = (await scim('POST', '/Users', scimUserBody(email, 'Rehired'), 201)).id;
    expect(againScimId).not.toBe(scimId);
    expect(await storedUser(email)).toMatchObject({ banned: 0, name: 'Dir Rehired' });
    expect(await userKept(email)).toEqual(kept);
  });
});

// ── The admin doors ─────────────────────────────────────────────────────────

describe('an admin door keeps the value on sys_user', () => {
  it('admin/set-user-manager, setting and clearing the manager', async () => {
    const email = 'door.manager@example.com';
    await importPeople([{ email, name: 'Managed' }]);
    const kept = await writeUserValue(email, 'B-MANAGER');

    await asAdmin('/admin/set-user-manager', { userId: kept.id, managerId: adminId });
    expect((await storedUser(email)).manager_id).toBe(adminId);
    expect(await userKept(email)).toEqual(kept);

    await asAdmin('/admin/set-user-manager', { userId: kept.id, managerId: null });
    expect((await storedUser(email)).manager_id).toBeNull();
    expect(await userKept(email)).toEqual(kept);
  });

  it('admin/import-users, updating a person who exists', async () => {
    const email = 'door.import@example.com';
    await importPeople([{ email, name: 'Before' }]);
    const kept = await writeUserValue(email, 'B-IMPORT');

    const answer = await importPeople([{ email, name: 'After', manager_id: ADMIN_EMAIL }], 'upsert');

    expect(answer.data.summary).toMatchObject({ created: 0, updated: 1, errors: 0 });
    expect(await storedUser(email)).toMatchObject({ name: 'After', manager_id: adminId });
    expect(await userKept(email)).toEqual(kept);
  });
});

// ── Organizations ───────────────────────────────────────────────────────────

describe('sys_organization', () => {
  it('organization/update keeps the value', async () => {
    await ql.update('sys_organization', { id: organizationId, [ORG_COLUMN]: 'CC-100' }, SYSTEM);

    await asAdmin('/organization/update', { organizationId, data: { name: 'Renamed' } });

    expect(await storedOrganization()).toMatchObject({ id: organizationId, name: 'Renamed', [ORG_COLUMN]: 'CC-100' });
  });
});

// ── The known loss ──────────────────────────────────────────────────────────

describe('the known loss, as it is today', () => {
  it('a pending person removed with admin/remove-sso-user and added again is a new row without the value', async () => {
    setManaged(true);
    const email = 'pending.again@example.com';
    const addedId = await addPending(email);
    await writeUserValue(email, 'B-REMOVED');

    await asAdmin('/admin/remove-sso-user', { userId: addedId });
    expect(await driver.getKnex()('sys_user').where({ email })).toEqual([]);
    const againId = await addPending(email);

    expect(againId).not.toBe(addedId);
    expect((await storedUser(email)).source).toBe(PENDING_SSO_SOURCE);
    expect(await userKept(email)).toEqual({ id: againId, value: null });
  });
});
