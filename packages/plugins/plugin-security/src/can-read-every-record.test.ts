// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `ISecurityService.canReadEveryRecord` agrees with the read door.
 *
 * The member answers from the layers of a read, one by one, so it could drift
 * from the read itself. The pin: for each caller and object below, with and
 * without the organization wall, it answers `true` exactly where a list the
 * same caller reads returns every record the wall leaves them.
 *
 * Real stack: an `ObjectKernel` with `ObjectQLPlugin` over SQLite, the real
 * `SecurityPlugin` and the real `SharingServicePlugin`. Every object holds a
 * record of somebody else, one of the other status and one in another
 * organization, so a rule that keeps records back always keeps one back here.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { PermissionSetSchema } from '@objectstack/spec/security';
import type { ISecurityService } from '@objectstack/spec/contracts';
import { SecurityPlugin } from './security-plugin.js';
import { defaultPermissionSets } from './objects/default-permission-sets.js';

const ORG = 'org_a';
const OTHER_ORG = 'org_b';
const ME = 'usr_me';
const OTHER = 'usr_other';
/** Holds {@link READER} by a stored grant, so an on-behalf-of read resolves it. */
const READING_PERSON = 'usr_reading';

const text = { type: 'text', label: 'Text' } as const;
const owner = { type: 'lookup', reference: 'sys_user', label: 'Owner' } as const;
const masterDetail = (reference: string, required = true) => ({ type: 'master_detail', reference, required, label: 'Parent' });
const object = (name: string, sharingModel: string, fields: Record<string, unknown>, more: Record<string, unknown> = {}) =>
  ({ name, label: name, sharingModel, fields: { status: text, ...fields }, ...more });

const OPEN = 'qa_er_open';
const SCOPED = 'qa_er_scoped';
const OWNED = 'qa_er_owned';
const RULED = 'qa_er_ruled';
const OPEN_LINE = 'qa_er_open_line';
const OWNED_LINE = 'qa_er_owned_line';
const OPEN_SUBLINE = 'qa_er_open_subline';
const OWNED_SUBLINE = 'qa_er_owned_subline';
const OPTIONAL_LINE = 'qa_er_optional_line';
/** Narrowed by a middleware registered for it, as the platform's own feeds are; and a detail of it. */
const GATED = 'qa_er_gated';
const GATED_LINE = 'qa_er_gated_line';

const OBJECTS = [
  object(OPEN, 'public_read_write', {}),
  object(SCOPED, 'public_read_write', {}, {
    defaultRowScope: { name: 'open_only', operation: 'select', using: "status == 'open'", enabled: true },
  }),
  object(OWNED, 'private', { owner_id: owner }),
  object(RULED, 'public_read_write', {}),
  object(OPEN_LINE, 'controlled_by_parent', { parent: masterDetail(OPEN) }),
  object(OWNED_LINE, 'controlled_by_parent', { parent: masterDetail(OWNED) }),
  object(OPEN_SUBLINE, 'controlled_by_parent', { parent: masterDetail(OPEN_LINE) }),
  object(OWNED_SUBLINE, 'controlled_by_parent', { parent: masterDetail(OWNED_LINE) }),
  object(OPTIONAL_LINE, 'controlled_by_parent', { parent: masterDetail(OPEN, false) }),
  object(GATED, 'public_read_write', {}),
];
const NAMES = OBJECTS.map((o) => o.name);
/** Outside the agreement: two details that name each other as parent, so no record is readable through one, and a detail of a gated master. */
const UNLISTED = [
  object('qa_er_loop_a', 'controlled_by_parent', { parent: masterDetail('qa_er_loop_b') }),
  object('qa_er_loop_b', 'controlled_by_parent', { parent: masterDetail('qa_er_loop_a') }),
  // The engine lists no detail of a gated master, so only the member's answer is pinned for it.
  object(GATED_LINE, 'controlled_by_parent', { parent: masterDetail(GATED) }),
];

const READ = { allowRead: true } as const;
const reads = (names: readonly string[]) => Object.fromEntries(names.map((n) => [n, READ]));
const READER = PermissionSetSchema.parse({ name: 'qa_er_reader', objects: reads([...NAMES, ...UNLISTED.map((o) => o.name)]) });
const RULED_READER = PermissionSetSchema.parse({
  name: 'qa_er_ruled_reader',
  objects: reads(NAMES),
  rowLevelSecurity: [{ name: 'open_only', object: RULED, operation: 'select', using: "status == 'open'", enabled: true }],
});
const NOTHING = PermissionSetSchema.parse({ name: 'qa_er_nothing', objects: {} });

const CALLERS = ['qa_er_reader', 'qa_er_ruled_reader', 'organization_admin', 'organization_admin_no_bypass', 'admin_full_access', 'qa_er_nothing'];
const as = (set: string, more: Record<string, unknown> = {}) => ({
  userId: ME, tenantId: ORG, positions: [], permissions: [set],
  accessible_org_ids: [ORG],
  posture: set === 'admin_full_access' ? 'PLATFORM_ADMIN' : set.startsWith('organization_admin') ? 'TENANT_ADMIN' : 'MEMBER', ...more,
});

type Posture = 'isolated' | 'group' | 'single';

const fixture = (posture: Posture): Plugin => ({
  name: 'test.every-record',
  type: 'standard',
  version: '1.0.0',
  dependencies: ['com.objectstack.engine.objectql'],
  async init(ctx: PluginContext) {
    ctx.registerService('tenancy', { posture });
    if (posture !== 'single') ctx.registerService('org-scoping', { name: 'com.objectstack.org-scoping' });
    ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
      id: 'test.every-record', namespace: 'qa_er', version: '1.0.0', type: 'plugin', name: 'Every record',
      objects: [SysUser, SysMember, SysOrganization, ...OBJECTS, ...UNLISTED],
    });
  },
});

const sqlite: Plugin = {
  name: 'test.driver.sqlite', type: 'standard', version: '1.0.0',
  async init(ctx: PluginContext) {
    ctx.registerService('driver.default', new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }));
  },
};

describe.each(['isolated', 'group', 'single'] as const)('canReadEveryRecord under %s', (posture) => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let security: ISecurityService;

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } } as never);
    await kernel.use(sqlite);
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(fixture(posture));
    await kernel.use(new SecurityPlugin({
      defaultPermissionSets: [...defaultPermissionSets, READER, RULED_READER, NOTHING],
      fallbackPermissionSet: 'qa_er_nothing',
    }));
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    security = kernel.getService<ISecurityService>('security');

    // Keeps a record back from everybody but the system and a platform administrator acting for themselves.
    ql.registerMiddleware(async (op: any, next: () => Promise<void>) => {
      if (op.ast && !op.context?.isSystem && (op.context?.onBehalfOf || op.context?.posture !== 'PLATFORM_ADMIN')) {
        op.ast.where = op.ast.where ? { $and: [op.ast.where, { status: 'open' }] } : { status: 'open' };
      }
      await next();
    }, { object: GATED });

    const system = (tenantId: string) => ({ context: { isSystem: true, tenantId } }) as never;
    for (const org of posture === 'single' ? [ORG] : [ORG, OTHER_ORG]) {
      await ql.insert('sys_organization', { id: org, name: org, slug: org }, system(org));
      if (org === ORG) {
        for (const id of [OTHER, READING_PERSON]) {
          await ql.insert('sys_user', { id, name: id, email: `${id}@example.com` }, system(org));
          await ql.insert('sys_member', { user_id: id, organization_id: org, role: 'member' }, system(org));
        }
        await ql.insert('sys_user_permission_set', { user_id: READING_PERSON, permission_set: READER.name, organization_id: org }, system(org));
      }
      const written = new Map<string, any[]>();
      for (const [name, parent] of [
        [OPEN], [SCOPED], [OWNED], [RULED], [OPEN_LINE, OPEN], [OWNED_LINE, OWNED],
        [OPEN_SUBLINE, OPEN_LINE], [OWNED_SUBLINE, OWNED_LINE], [OPTIONAL_LINE, OPEN],
        [GATED],
      ] as const) {
        const parents = parent ? written.get(parent)! : [];
        const rows = ['open', 'closed'].map((status, i) => ({
          status,
          organization_id: org,
          ...(name === OWNED ? { owner_id: OTHER } : {}),
          ...(parent ? { parent: parents[i].id } : {}),
        }));
        // A record under no parent, which only the optional reference allows.
        if (name === OPTIONAL_LINE) rows.push({ status: 'open', organization_id: org });
        written.set(name, await ql.insert(name, rows, system(org)) as any[]);
      }
    }
  }, 120_000);

  afterAll(async () => { await kernel?.shutdown(); });

  /** The records of `name` the wall leaves a caller of `ORG`, and those a list returns them. */
  async function measured(name: string, context: unknown): Promise<{ left: number; listed: number }> {
    const left = await ql.count(name, { where: { organization_id: ORG } }, { context: { isSystem: true, tenantId: ORG } } as never);
    try {
      return { left, listed: ((await ql.find(name, { where: { organization_id: ORG } }, { context } as never)) as unknown[]).length };
    } catch (e) {
      expect(e).toMatchObject({ code: 'PERMISSION_DENIED' });
      return { left, listed: 0 };
    }
  }

  it.each(CALLERS)('%s: yes exactly where a list returns every record the wall leaves', async (set) => {
    const answered: Record<string, boolean> = {};
    const listedAll: Record<string, boolean> = {};
    for (const name of NAMES) {
      answered[name] = await security.canReadEveryRecord!(name, as(set) as never);
      const { left, listed } = await measured(name, as(set));
      expect(left).toBeGreaterThanOrEqual(2);
      listedAll[name] = listed === left;
    }
    expect(answered).toEqual(listedAll);
  });

  it('says yes and no for the same caller, so the agreement above is not empty', async () => {
    const ask = (set: string, name: string) => security.canReadEveryRecord!(name, as(set) as never);
    expect(await ask('qa_er_reader', OPEN)).toBe(true);
    expect(await ask('qa_er_reader', OPEN_SUBLINE)).toBe(true);
    expect(await ask('qa_er_reader', SCOPED)).toBe(false);
    expect(await ask('qa_er_reader', OWNED)).toBe(false);
    expect(await ask('qa_er_reader', OWNED_SUBLINE)).toBe(false);
    expect(await ask('qa_er_reader', RULED)).toBe(true);
    expect(await ask('qa_er_ruled_reader', RULED)).toBe(false);
    expect(await ask('organization_admin', OWNED)).toBe(true);
    expect(await ask('organization_admin_no_bypass', OWNED)).toBe(false);
  });

  it('an object with a middleware of its own is read in full by a platform administrator only, and so is a detail of it', async () => {
    const ask = (set: string, name: string) => security.canReadEveryRecord!(name, as(set) as never);
    for (const name of [GATED, GATED_LINE]) {
      expect(await ask('qa_er_reader', name)).toBe(false);
      expect(await ask('organization_admin', name)).toBe(false);
      expect(await ask('admin_full_access', name)).toBe(true);
    }
    // An engine that cannot say is read as one that has such a middleware.
    const engine = ql as unknown as { hasObjectMiddleware: unknown };
    const has = engine.hasObjectMiddleware;
    engine.hasObjectMiddleware = undefined;
    try {
      expect(await ask('organization_admin', OPEN)).toBe(false);
      expect(await ask('admin_full_access', OPEN)).toBe(true);
    } finally {
      engine.hasObjectMiddleware = has;
    }
  });

  it.each(CALLERS)('%s for a person who reads: yes exactly where the delegated list returns every record', async (set) => {
    const context = as(set, { principalKind: 'agent', onBehalfOf: { userId: READING_PERSON } });
    const answered: Record<string, boolean> = {};
    const listedAll: Record<string, boolean> = {};
    for (const name of NAMES) {
      answered[name] = await security.canReadEveryRecord!(name, context as never);
      const { left, listed } = await measured(name, context);
      listedAll[name] = listed === left;
    }
    expect(answered).toEqual(listedAll);
  });

  it('an on-behalf-of caller is asked for both principals', async () => {
    const delegated = (set: string, person: string) => security.canReadEveryRecord!(
      OPEN, as(set, { principalKind: 'agent', onBehalfOf: { userId: person } }) as never,
    );
    expect(await delegated('qa_er_reader', READING_PERSON)).toBe(true);
    // The person acted for reads nothing; then the principal that acts does not.
    expect(await delegated('organization_admin', OTHER)).toBe(false);
    expect(await delegated('qa_er_nothing', READING_PERSON)).toBe(false);
    // A person who does not exist.
    expect(await delegated('organization_admin', 'usr_gone')).toBe(false);
  });

  it('answers no for every unknown, and throws nothing', async () => {
    const ask = (name: string, context?: unknown) => security.canReadEveryRecord!(name, context as never);
    expect(await ask('qa_er_loop_a', as('qa_er_reader'))).toBe(false);
    expect(await ask('qa_er_not_registered', as('organization_admin'))).toBe(false);
    expect(await ask('', as('organization_admin'))).toBe(false);
    expect(await ask(OPEN)).toBe(false);
    expect(await ask(OPEN, {})).toBe(false);
    expect(await ask(OPEN, as('qa_er_no_such_set'))).toBe(false);
    if (posture !== 'single') expect(await ask(OPEN, { ...as('qa_er_reader'), tenantId: undefined, accessible_org_ids: [] })).toBe(false);
  });

  it('a system context reads every record', async () => {
    expect(await security.canReadEveryRecord!(OWNED, { isSystem: true } as never)).toBe(true);
  });
});
