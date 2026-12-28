// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Who may hold a record with `lockRows`: a caller who may edit it.
 *
 * The real `SecurityPlugin` and `SharingService` over a real `ObjectQL` and an
 * in-memory SQLite. Everybody reads a note and only its owner edits it; a
 * secret is read by its owner alone. App automation runs as system, and holds
 * what its elevation may write.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { appAuthoredSystemContext } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharingService, buildSharingMiddleware, SysRecordShare } from '@objectstack/plugin-sharing';
import { SysInvitation, SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin } from './security-plugin.js';
import { defaultPermissionSets } from './objects/default-permission-sets.js';
import { SysUserPosition } from './objects/sys-user-position.object.js';
import { SysUserPermissionSet } from './objects/sys-user-permission-set.object.js';
import { wireEngineSecuritySource } from './engine-security-source.testkit.js';

const SYS = { context: { isSystem: true } } as never;
const MEMBER_DEFAULT = defaultPermissionSets.find((p) => p.name === 'member_default')!;
const NOTE = 'rhg_note';
const SECRET = 'rhg_secret';
const LEDGER = 'rhg_ledger';
const ORG = 'org_rhg';
const OWNER = 'usr_rhg_owner';
const READER = 'usr_rhg_reader';

const setOf = (name: string, allowEdit: boolean) => PermissionSetSchema.parse({
  name,
  objects: Object.fromEntries([NOTE, SECRET].map((o) => [o, { allowRead: true, allowCreate: true, allowEdit }])),
});
const EDITOR_SET = setOf('rhg_editor', true);
const READER_SET = setOf('rhg_reader', false);
const SETS = [MEMBER_DEFAULT, EDITOR_SET, READER_SET];
const callerOf = (userId: string, set = EDITOR_SET) => ({
  userId, tenantId: ORG, positions: ['org_member'], permissions: [set.name, 'member_default'], posture: 'MEMBER',
});

let engine: ObjectQL;
/** The driver's reads that asked for a lock. */
const locks: string[][] = [];

beforeAll(async () => {
  engine = new ObjectQL();
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  const find = driver.find.bind(driver);
  driver.find = (async (object: string, ast: any, options: any) => {
    const rows = await find(object, ast, options);
    if (options?.lockRows) locks.push(rows.map((r: any) => r.id));
    return rows;
  }) as never;
  engine.registerDriver(driver as never, true);
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.record-hold-gate', name: 'Record hold gate', version: '1.0.0', type: 'plugin', scope: 'system',
    objects: [
      SysRecordShare, SysUser, SysOrganization, SysMember, SysInvitation, SysUserPosition, SysUserPermissionSet,
      ...[[NOTE, 'public_read'], [SECRET, 'private']].map(([name, sharingModel]) => ({
        name, label: name, sharingModel, tenancy: { enabled: false },
        fields: { name: { name: 'name', type: 'text' } },
      })),
      {
        name: LEDGER, label: LEDGER, sharingModel: 'public_read', managedBy: 'append-only', tenancy: { enabled: false },
        fields: { name: { name: 'name', type: 'text' } },
      },
    ],
  } as never);
  await engine.syncSchemas();
  await engine.insert('sys_user', [OWNER, READER].map((id) => ({ id, name: id, email: `${id}@rhg.test` })), SYS);
  await engine.insert('sys_organization', [{ id: ORG, name: 'RHG', slug: 'rhg' }], SYS);
  for (const object of [NOTE, SECRET]) {
    await engine.insert(object, [{ id: 'mine', name: 'n', owner_id: READER }, { id: 'theirs', name: 'n', owner_id: OWNER }], SYS);
  }
  const own = { organization_id: ORG };
  await engine.insert(LEDGER, [{ id: 'kept', name: 'n' }], SYS);
  await engine.insert('sys_member', [{ id: 'kept', user_id: OWNER, role: 'member', ...own }], SYS);
  await engine.insert('sys_invitation', [{
    id: 'kept', email: 'new@rhg.test', role: 'member', status: 'pending', inviter_id: OWNER, expires_at: '2099-01-01T00:00:00.000Z', ...own,
  }], SYS);
  await engine.insert('sys_user_position', [{ id: 'kept', user_id: OWNER, position: 'rhg_position', ...own }], SYS);
  await engine.insert('sys_user_permission_set', [{ id: 'kept', user_id: OWNER, permission_set: 'rhg_editor', ...own }], SYS);

  let securityService: unknown;
  let sharing: SharingService | undefined;
  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata: {
      get: async (type: string, name: string) =>
        type === 'permission' ? SETS.find((s) => s.name === name) ?? null : engine.getSchema(name) ?? null,
      list: async () => SETS,
    },
    get sharing() { return sharing; },
  };
  const ctx = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerService: (name: string, svc: unknown) => { if (name === 'security') securityService = svc; },
    hook: () => undefined,
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
  await plugin.init(ctx as never);
  await plugin.start(ctx as never);
  wireEngineSecuritySource(engine, () => plugin);
  sharing = new SharingService({ engine: engine as never, securityService: () => securityService as never });
  engine.registerMiddleware(buildSharingMiddleware(sharing, ctx.logger) as never, { object: '*' });
});

afterAll(async () => { await engine?.destroy(); });
beforeEach(() => { locks.length = 0; });

/** Hold inside a transaction of `caller`'s, as a hook body of their write does. */
const hold = (caller: object, object: string, query: object): Promise<any> =>
  engine.transaction(async (context: any) => (engine as any).createContext(context).object(object).find({ ...query, lockRows: true }), caller as any);
const ids = (rows: any[]) => rows.map((r) => r.id).sort();

describe('holding a record is judged as an edit of it', () => {
  it('the owner holds it, by id and in a list', async () => {
    expect(ids(await hold(callerOf(OWNER), NOTE, { where: { id: 'theirs' } }))).toEqual(['theirs']);
    expect(locks).toEqual([['theirs']]);
  });

  it('a caller who may only read it is refused, and nothing is held', async () => {
    const refused = { code: 'PERMISSION_DENIED', statusCode: 403 };
    await expect(hold(callerOf(READER), NOTE, { where: { id: 'theirs' } })).rejects.toMatchObject(refused);
    await expect(hold(callerOf(READER), NOTE, {})).rejects.toMatchObject(refused);
    await expect(hold(callerOf(READER, READER_SET), NOTE, { where: { id: 'mine' } })).rejects.toMatchObject(refused);
    expect(locks).toEqual([]);
    // The same caller reads it.
    expect(ids(await engine.find(NOTE, {}, { context: callerOf(READER) } as never))).toEqual(['mine', 'theirs']);
  });

  it('a record the caller cannot read is answered as one that does not exist', async () => {
    const answers = [];
    for (const id of ['theirs', 'nowhere']) answers.push(await hold(callerOf(READER), SECRET, { where: { id } }));
    expect(answers).toEqual([[], []]);
    expect(ids(await hold(callerOf(READER), SECRET, { where: { id: { $in: ['mine', 'theirs'] } } }))).toEqual(['mine']);
    expect(locks.flat()).not.toContain('theirs');
  });

  it('a public form submission, admitted to read back its record, holds nothing', async () => {
    const form = { publicFormGrant: { object: NOTE }, tenantId: ORG };
    expect(ids(await engine.find(NOTE, { where: { id: 'mine' } }, { context: form } as never))).toEqual(['mine']);
    // Asked of the engine: the grant does not travel into `ctx.api`.
    const held = engine.transaction(async (context: any) =>
      engine.find(NOTE, { where: { id: 'mine' } }, { context: { ...context, ...form }, lockRows: true } as never), form as any);
    await expect(held).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(locks).toEqual([]);
  });

  it('a platform system context is not asked', async () => {
    expect(ids(await hold({ isSystem: true }, NOTE, {}))).toEqual(['mine', 'theirs']);
    expect(ids(await hold({ isSystem: true }, LEDGER, {}))).toEqual(['kept']);
  });
});

describe('a held read by app automation is judged as a write of that record', () => {
  const user = { ...callerOf(READER), accessible_org_ids: [ORG] };
  const AUTOMATIONS = [
    ['an action body', appAuthoredSystemContext('action', user)],
    ["a hook's runAs: 'system'", appAuthoredSystemContext('hook', user)],
    ["a flow's system run", { ...user, isSystem: true, flowRunId: 'run_rhg' }],
    ['a job', appAuthoredSystemContext('job')],
  ] as const;

  describe.each(AUTOMATIONS)('%s', (_label, context) => {
    it('holds a record its user may only read', async () => {
      expect(ids(await hold(context, NOTE, {}))).toEqual(['mine', 'theirs']);
      expect(locks[0]).toEqual(['mine', 'theirs']);
    });

    it.each(['sys_member', 'sys_invitation', 'sys_user_position', 'sys_user_permission_set', LEDGER])(
      'is refused a record of %s, which it may read and not change', async (object) => {
        expect(ids(await engine.find(object, { where: { id: 'kept' } }, { context } as never))).toEqual(['kept']);
        await expect(engine.update(object, { id: 'kept' }, { context } as never)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
        await expect(hold(context, object, { where: { id: 'kept' } })).rejects.toMatchObject({ code: 'PERMISSION_DENIED', statusCode: 403 });
        await expect(hold(context, object, {})).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
        expect(locks).toEqual([]);
      });
  });
});
