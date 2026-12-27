// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A membership that ends takes the person's calendar links and AI client
 * connections of that organization with it, and nothing else of theirs.
 *
 * Real `ObjectQL` over sqlite with the plugin's own objects and the hooks
 * `auth-plugin.ts` registers. The rows are written as the calendar door and
 * the OAuth provider write them. The feed and MCP doors, a return, and a new
 * link and connection after it are driven over HTTP in dogfood
 * (`membership-ended-session-revoke.dogfood.test.ts`).
 */

import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL } from '@objectstack/objectql';
import { authIdentityObjects } from './manifest';
import { endLinksAndConnectionsOfEndedMembership } from './membership-ended-access-revocation';
import { registerMembershipEndedSessionTrigger } from './membership-ended-session';
import { sqliteEnginePool, type BootedSqliteEngine } from './__tests__/sqlite-engine-pool.testkit';

const SYS = { context: { isSystem: true } } as const;
const ORG_A = 'org_a';
const ORG_B = 'org_b';
const LINK = 'sys_calendar_feed';
const CONSENT = 'sys_oauth_consent';
const REFRESH = 'sys_oauth_refresh_token';
const ACCESS = 'sys_oauth_access_token';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

async function bootEngine(): Promise<BootedSqliteEngine> {
  const engine = new ObjectQL();
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  engine.registerDriver(driver, true);
  await engine.init();
  for (const object of authIdentityObjects) engine.registry.registerObject(object as never, '@objectstack/plugin-auth');
  await engine.syncSchemas();
  await engine.insert('sys_organization', { id: ORG_A, name: 'Alpha', slug: 'default' }, SYS);
  await engine.insert('sys_organization', { id: ORG_B, name: 'Beta', slug: 'beta' }, SYS);
  registerMembershipEndedSessionTrigger(engine as never, { packageId: 'test.membership-ended', logger });
  return { engine, driver };
}

const pool = sqliteEnginePool(bootEngine, { keepBootOrganizations: true });
afterEach(() => {
  pool.release();
  vi.restoreAllMocks();
  for (const fn of Object.values(logger)) fn.mockClear();
});
afterAll(pool.destroy);

async function person(engine: ObjectQL, id: string, ...orgs: string[]): Promise<void> {
  await engine.insert('sys_user', { id, email: `${id}@links.example`, name: id, email_verified: true, banned: false }, SYS);
  for (const org of orgs) {
    await engine.insert('sys_member', { id: `${id}_${org}`, user_id: id, organization_id: org, role: 'member' }, SYS);
  }
}

const endMembership = (engine: ObjectQL, userId: string, org: string) =>
  engine.delete('sys_member', { where: { id: `${userId}_${org}` }, ...SYS } as never);

const link = (engine: ObjectQL, id: string, userId: string, org: string) => engine.insert(LINK, {
  id, label: id, user_id: userId, organization_id: org, object_name: 'task', view_name: 'calendar',
  token_hash: `hash_${id}`, token_prefix: 'osc_test',
}, SYS);

const client = (engine: ObjectQL, id: string) =>
  engine.insert('sys_oauth_application', { id, client_id: id, name: id, redirect_uris: '[]' }, SYS);

const stamp = () => new Date();
const consent = (engine: ObjectQL, id: string, clientId: string, userId: string, org?: string) => engine.insert(CONSENT, {
  id, client_id: clientId, user_id: userId, scopes: '["data:read"]', created_at: stamp(), updated_at: stamp(),
  ...(org ? { reference_id: org } : {}),
}, SYS);
const refreshToken = (engine: ObjectQL, id: string, clientId: string, userId: string, org?: string) => engine.insert(REFRESH, {
  id, token: `token_${id}`, client_id: clientId, user_id: userId, scopes: '["data:read"]', created_at: stamp(),
  expires_at: new Date(Date.now() + 86_400_000), ...(org ? { reference_id: org } : {}),
}, SYS);
/** The grant the consent page and the token endpoint leave: a consent and a refresh token, in `org`. */
async function connect(engine: ObjectQL, id: string, clientId: string, userId: string, org?: string): Promise<void> {
  await consent(engine, `${id}_consent`, clientId, userId, org);
  await refreshToken(engine, `${id}_refresh`, clientId, userId, org);
}

const idsOf = async (engine: ObjectQL, object: string): Promise<string[]> =>
  ((await engine.find(object, { fields: ['id'] }, SYS)) as Array<{ id: string }>).map((row) => row.id).sort();
const grantIds = async (engine: ObjectQL) => [...(await idsOf(engine, CONSENT)), ...(await idsOf(engine, REFRESH))];

describe('which links and connections the end of a membership ends', () => {
  it('those of that organization, never those of another one, nor another person\'s', async () => {
    const engine = await pool.take();
    await person(engine, 'usr_ann', ORG_A, ORG_B);
    await person(engine, 'usr_bob', ORG_A);
    for (const id of ['claude', 'cursor']) await client(engine, id);
    await link(engine, 'ann_a1', 'usr_ann', ORG_A);
    await link(engine, 'ann_a2', 'usr_ann', ORG_A);
    await link(engine, 'ann_b', 'usr_ann', ORG_B);
    await link(engine, 'bob_a', 'usr_bob', ORG_A);
    await connect(engine, 'ann_a_claude', 'claude', 'usr_ann', ORG_A);
    await connect(engine, 'ann_a_cursor', 'cursor', 'usr_ann', ORG_A);
    // The same client, connected in both organizations: only one connection ends.
    await connect(engine, 'ann_b_claude', 'claude', 'usr_ann', ORG_B);
    await connect(engine, 'bob_a_claude', 'claude', 'usr_bob', ORG_A);
    await engine.insert(ACCESS, {
      id: 'ann_a_access', token: 'opaque', client_id: 'claude', user_id: 'usr_ann', refresh_id: 'ann_a_claude_refresh',
      reference_id: ORG_A, scopes: '["data:read"]', created_at: stamp(), expires_at: stamp(),
    }, SYS);

    await endMembership(engine, 'usr_ann', ORG_A);
    expect(await idsOf(engine, LINK)).toEqual(['ann_b', 'bob_a']);
    expect(await grantIds(engine)).toEqual(['ann_b_claude_consent', 'bob_a_claude_consent', 'ann_b_claude_refresh', 'bob_a_claude_refresh']);
    expect(await idsOf(engine, ACCESS)).toEqual([]);
    expect(await idsOf(engine, 'sys_oauth_application'), 'the client itself stays: others use it').toEqual(['claude', 'cursor']);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('a connection that names no organization only when no membership is left', async () => {
    const engine = await pool.take();
    await person(engine, 'usr_ann', ORG_A, ORG_B);
    await client(engine, 'claude');
    await connect(engine, 'none', 'claude', 'usr_ann');

    await endMembership(engine, 'usr_ann', ORG_A);
    expect(await grantIds(engine)).toEqual(['none_consent', 'none_refresh']);
    await endMembership(engine, 'usr_ann', ORG_B);
    expect(await grantIds(engine)).toEqual([]);
  });

  it('a refresh token whose consent is already gone', async () => {
    const engine = await pool.take();
    await person(engine, 'usr_ann', ORG_A);
    await client(engine, 'claude');
    await refreshToken(engine, 'orphan', 'claude', 'usr_ann', ORG_A);

    await endMembership(engine, 'usr_ann', ORG_A);
    expect(await grantIds(engine)).toEqual([]);
  });

  it('a membership moved to another organization ends in the one it left; a role change ends none', async () => {
    const engine = await pool.take();
    await person(engine, 'usr_ann', ORG_A);
    await client(engine, 'claude');
    await link(engine, 'ann_a', 'usr_ann', ORG_A);
    await connect(engine, 'ann_a', 'claude', 'usr_ann', ORG_A);

    await engine.update('sys_member', { id: `usr_ann_${ORG_A}`, role: 'admin' }, SYS);
    expect([...(await idsOf(engine, LINK)), ...(await grantIds(engine))]).toEqual(['ann_a', 'ann_a_consent', 'ann_a_refresh']);
    await engine.update('sys_member', { id: `usr_ann_${ORG_A}`, organization_id: ORG_B }, SYS);
    expect([...(await idsOf(engine, LINK)), ...(await grantIds(engine))]).toEqual([]);
  });

  it('answers what it ended, and finds nothing left when it runs again', async () => {
    const engine = await pool.take();
    await person(engine, 'usr_ann', ORG_B);
    await client(engine, 'claude');
    await link(engine, 'ann_a', 'usr_ann', ORG_A);
    await connect(engine, 'ann_a', 'claude', 'usr_ann', ORG_A);
    const ended = { userId: 'usr_ann', organizationId: ORG_A };
    expect(await endLinksAndConnectionsOfEndedMembership(engine, ended)).toEqual({ calendarLinks: 1, connections: 1, complete: true });
    expect(await endLinksAndConnectionsOfEndedMembership(engine, ended)).toEqual({ calendarLinks: 0, connections: 0, complete: true });
  });
});

describe('links or connections that could not be ended', () => {
  /** Refuse `method` on `object`; everything else runs for real. */
  function refuse(engine: ObjectQL, method: 'find' | 'delete', object: string): void {
    const target = engine as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    const real = target[method]!.bind(engine);
    vi.spyOn(target, method).mockImplementation((name, ...rest) =>
      name === object ? Promise.reject(new Error(`${object} ${method} refused`)) : real(name, ...rest));
  }

  it.each([
    ['a refused link delete', 'delete', LINK, LINK],
    ['a refused link read', 'find', LINK, LINK],
    ['a refused consent delete', 'delete', CONSENT, CONSENT],
    ['a refused consent read', 'find', CONSENT, CONSENT],
    ['a refused refresh token delete', 'delete', REFRESH, CONSENT],
  ] as const)('%s never fails the removal, leaves the other half done, and is reported once at error', async (_name, method, object, reported) => {
    const engine = await pool.take();
    await person(engine, 'usr_ann', ORG_A);
    await client(engine, 'claude');
    await link(engine, 'ann_a', 'usr_ann', ORG_A);
    await connect(engine, 'ann_a', 'claude', 'usr_ann', ORG_A);
    refuse(engine, method, object);

    await endMembership(engine, 'usr_ann', ORG_A);
    vi.restoreAllMocks();
    expect(await engine.find('sys_member', { where: { user_id: 'usr_ann' } }, SYS)).toEqual([]);
    expect(await idsOf(engine, object), 'what was refused is still there').toHaveLength(1);
    expect(await idsOf(engine, reported === LINK ? CONSENT : LINK), 'the other half ran').toEqual([]);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0]![2]).toMatchObject({ object: reported, userId: 'usr_ann', organizationId: ORG_A, complete: false });
  });

  it('a refused read of the memberships left keeps only the connection that names no organization', async () => {
    const engine = await pool.take();
    await person(engine, 'usr_ann', ORG_A);
    for (const id of ['claude', 'cursor']) await client(engine, id);
    await connect(engine, 'ann_a', 'claude', 'usr_ann', ORG_A);
    await connect(engine, 'none', 'cursor', 'usr_ann');
    refuse(engine, 'find', 'sys_member');

    await endMembership(engine, 'usr_ann', ORG_A);
    vi.restoreAllMocks();
    expect(await grantIds(engine)).toEqual(['none_consent', 'none_refresh']);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0]![1]).toMatchObject({ message: 'sys_member find refused' });
    expect(logger.error.mock.calls[0]![2]).toMatchObject({ connections: 1, complete: false });
  });

  it('an engine that cannot delete ends neither, and says so once for each', async () => {
    const engine = await pool.take();
    await person(engine, 'usr_ann', ORG_B);
    await client(engine, 'claude');
    await link(engine, 'ann_a', 'usr_ann', ORG_A);
    await connect(engine, 'ann_a', 'claude', 'usr_ann', ORG_A);
    const readOnly = { find: (object: string, query: unknown, options?: unknown) => engine.find(object, query as never, options as never) };

    expect(await endLinksAndConnectionsOfEndedMembership(readOnly, { userId: 'usr_ann', organizationId: ORG_A }, { logger }))
      .toEqual({ calendarLinks: 0, connections: 0, complete: false });
    expect([...(await idsOf(engine, LINK)), ...(await grantIds(engine))]).toEqual(['ann_a', 'ann_a_consent', 'ann_a_refresh']);
    expect(logger.error.mock.calls.map((call) => call[2].object)).toEqual([LINK, CONSENT]);
  });

  it('one client that cannot be ended does not keep the next one connected', async () => {
    const engine = await pool.take();
    await person(engine, 'usr_ann', ORG_A);
    for (const id of ['claude', 'cursor']) {
      await client(engine, id);
      await connect(engine, id, id, 'usr_ann', ORG_A);
    }
    const target = engine as unknown as Record<string, (...args: any[]) => Promise<unknown>>;
    const real = target.delete!.bind(engine);
    vi.spyOn(target, 'delete').mockImplementation((name, query) =>
      name === CONSENT && query.where.id === 'claude_consent' ? Promise.reject(new Error('refused')) : real(name, query));

    await endMembership(engine, 'usr_ann', ORG_A);
    vi.restoreAllMocks();
    expect(await grantIds(engine)).toEqual(['claude_consent', 'claude_refresh']);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0]![2]).toMatchObject({ connections: 1, complete: false });
  });
});
