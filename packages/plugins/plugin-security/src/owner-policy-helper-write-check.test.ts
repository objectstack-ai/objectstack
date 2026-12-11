// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The owner-row helper keeps a row with its owner: a policy built with
 * `RLS.ownerPolicy(object, ownerField)` judges the row an update writes, not
 * only the row it starts from.
 *
 * ## The rule this pins
 *
 * A member cannot hand a row they own to another user. The helper declares the
 * write check its row scope implies (`check` equal to `using`), so the row as
 * written must still name the caller in the owner column. Without a declared
 * `check`, the published composition (ADR-0058 D4, `rls.zod.ts` `check`)
 * judges the written row by every applicable `using`, OR-combined, the
 * platform's ownership floor (`owner_only_writes`, `created_by ==
 * current_user.id`) included, and a row the member created keeps
 * `created_by` whatever its owner column says.
 *
 * ## What else is pinned beside it
 *
 *  - The member still creates in their own name, edits their own row, and is
 *    refused a create in another user's name (controls, unchanged by the
 *    helper).
 *  - A position the allow-all helper names (`RLS.allowAllPolicy`) still edits
 *    and reassigns any row: that helper declares its own `check`, so once the
 *    owner helper declares one, the declared checks OR-combine and the
 *    allow-all position keeps the write access it had.
 *
 * ## The rig
 *
 * The `action-body-insert-owner-stamp` rig: the real `SecurityPlugin` over a
 * real `ObjectQL` and SQL driver (better-sqlite3, in memory), the real
 * `SharingService` with its middleware after this plugin's, and the
 * platform's `member_default` set, whose `'*'` ownership floor binds an
 * `org_member`. The object is a per-user row keyed on `user_id`, with no
 * per-record owner (`ownership: 'none'`), the shape of the platform's own
 * per-user tables. The two app sets are built with the helpers, as shipped.
 *
 * Refusals assert the wire `code` AND `status` the data door maps the engine's
 * error to (ADR-0112), and that the stored row did not move.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharingService, buildSharingMiddleware, SysRecordShare } from '@objectstack/plugin-sharing';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { PermissionSetSchema, RLS } from '@objectstack/spec/security';
import { mapDataError } from '@objectstack/types';
import { SecurityPlugin } from './security-plugin.js';
import { defaultPermissionSets } from './objects/default-permission-sets.js';
import { SysUserPosition } from './objects/sys-user-position.object.js';
import { SysUserPermissionSet } from './objects/sys-user-permission-set.object.js';
import { wireEngineSecuritySource } from './engine-security-source.testkit.js';

const SYS = { context: { isSystem: true } } as never;
const MEMBER_DEFAULT = defaultPermissionSets.find((p) => p.name === 'member_default')!;

const OBJ = 'orw_pref';
const ORG = 'org_orw';
/** A member who owns rows of {@link OBJ}. */
const ME = 'usr_orw_me';
/** Another member of the same organization. */
const OTHER = 'usr_orw_other';
/** A member who also holds the manager position the allow-all helper names. */
const BOSS = 'usr_orw_boss';
const MANAGER_POSITION = 'orw_manager';

const GRANT = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false } as const;
const OWNER_SET = PermissionSetSchema.parse({
  name: 'orw_owner_rows',
  objects: { [OBJ]: GRANT },
  rowLevelSecurity: [RLS.ownerPolicy(OBJ, 'user_id')],
});
const MANAGER_SET = PermissionSetSchema.parse({
  name: 'orw_manager_rows',
  objects: { [OBJ]: GRANT },
  rowLevelSecurity: [RLS.allowAllPolicy(OBJ, [MANAGER_POSITION])],
});
const SETS = [MEMBER_DEFAULT, OWNER_SET, MANAGER_SET];

/** The envelope `resolveAuthzContext` hands the middleware for an organization member. */
const memberOf = (userId: string, extra: { positions?: string[]; permissions?: string[] } = {}) => ({
  userId,
  tenantId: ORG,
  positions: ['org_member', ...(extra.positions ?? [])],
  permissions: [OWNER_SET.name, ...(extra.permissions ?? []), 'member_default'],
  posture: 'MEMBER',
});
const AS_ME = memberOf(ME);
const AS_BOSS = memberOf(BOSS, { positions: [MANAGER_POSITION], permissions: [MANAGER_SET.name] });

type Row = Record<string, unknown>;

let engine: ObjectQL;
let seq = 0;
const nextId = (tag: string) => `orw_${tag}_${++seq}`;

beforeAll(async () => {
  engine = new ObjectQL();
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as never,
    true,
  );
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.owner-policy-helper-write-check',
    name: 'The owner-row helper keeps a row with its owner',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: [
      SysRecordShare,
      SysUser,
      SysOrganization,
      SysMember,
      SysUserPosition,
      SysUserPermissionSet,
      {
        name: OBJ,
        label: 'Per-user setting',
        ownership: 'none',
        sharingModel: 'private',
        tenancy: { enabled: false },
        fields: {
          id: { name: 'id', type: 'text', primaryKey: true },
          user_id: { name: 'user_id', type: 'text' },
          value: { name: 'value', type: 'text' },
        },
      },
    ],
  } as never);
  await engine.syncSchemas();
  // A bare engine runs no `ObjectQLPlugin`, whose built-in audit hook stamps
  // `created_by` from the writing session on every insert. This is that
  // stamp, for the one object under test, so the floor names its creator as
  // it does on a kernel.
  engine.registerHook(
    'beforeInsert',
    async (hook: any) => {
      const data = hook?.input?.data;
      if (hook?.session?.userId && data && typeof data === 'object' && !Array.isArray(data)) data.created_by = hook.session.userId;
    },
    { object: OBJ, packageId: 'qa.owner-policy-helper-write-check' },
  );
  await engine.insert('sys_user', [ME, OTHER, BOSS].map((id) => ({ id, name: id, email: `${id}@orw.test` })), SYS);
  await engine.insert('sys_organization', [{ id: ORG, name: 'ORW', slug: 'orw' }], SYS);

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

afterAll(async () => {
  try { await engine?.destroy(); } catch { /* noop */ }
});

/** The stored row, read past every gate. */
const stored = async (id: string): Promise<Row | null> =>
  ((await engine.findOne(OBJ, { where: { id }, context: { isSystem: true } } as never)) ?? null) as Row | null;
const insertAs = (context: object, data: Row) => engine.insert(OBJ, data, { context: { ...context } } as never);
const updateAs = (context: object, id: string, data: Row) =>
  engine.update(OBJ, data, { where: { id }, context: { ...context } } as never);

/** The wire answer a refused engine call maps to, as the data door sends it. */
async function refusal(run: () => Promise<unknown>): Promise<{ status: number; code: string }> {
  let thrown: unknown;
  try {
    await run();
  } catch (e) {
    thrown = e;
  }
  expect(thrown, `the ${OBJ} write was refused`).toBeDefined();
  const wire = mapDataError(thrown, OBJ);
  return { status: wire.status, code: String(wire.body.code) };
}

describe('the rig the suite runs on', () => {
  it('the per-user object carries no per-record owner column', () => {
    const fields = Object.keys((engine.getSchema(OBJ) as { fields: Record<string, unknown> }).fields);
    expect(fields).toContain('user_id');
    expect(fields).not.toContain('owner_id');
  });

  it("a row the member creates records them as its creator, so the platform's ownership floor names it", async () => {
    const id = nextId('armed');
    await insertAs(AS_ME, { id, user_id: ME, value: 'mine' });
    expect(await stored(id)).toMatchObject({ user_id: ME, created_by: ME });
  });
});

describe('a member cannot hand a row they own to another user', () => {
  it('refuses moving a row they created to another member: 403 PERMISSION_DENIED, the row keeps its owner', async () => {
    const id = nextId('move');
    await insertAs(AS_ME, { id, user_id: ME, value: 'mine' });
    expect(await refusal(() => updateAs(AS_ME, id, { user_id: OTHER }))).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
    expect((await stored(id))?.user_id).toBe(ME);
  });

  it('refuses moving it beside an edit of another field: 403 PERMISSION_DENIED, nothing changes', async () => {
    const id = nextId('move-with-edit');
    await insertAs(AS_ME, { id, user_id: ME, value: 'before' });
    expect(await refusal(() => updateAs(AS_ME, id, { user_id: OTHER, value: 'after' }))).toEqual({
      status: 403,
      code: 'PERMISSION_DENIED',
    });
    expect(await stored(id)).toMatchObject({ user_id: ME, value: 'before' });
  });

  it('refuses emptying the owner of a row they created: 403 PERMISSION_DENIED', async () => {
    const id = nextId('disown');
    await insertAs(AS_ME, { id, user_id: ME, value: 'mine' });
    expect(await refusal(() => updateAs(AS_ME, id, { user_id: null }))).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
    expect((await stored(id))?.user_id).toBe(ME);
  });
});

describe('what the member keeps (controls)', () => {
  it('edits their own row, and an echo of their own id as owner saves', async () => {
    const id = nextId('edit');
    await insertAs(AS_ME, { id, user_id: ME, value: 'before' });
    await updateAs(AS_ME, id, { value: 'after' });
    await updateAs(AS_ME, id, { user_id: ME, value: 'echoed' });
    expect(await stored(id)).toMatchObject({ user_id: ME, value: 'echoed' });
  });

  it("is refused a create in another member's name: 403 PERMISSION_DENIED, nothing stored", async () => {
    const id = nextId('forge');
    expect(await refusal(() => insertAs(AS_ME, { id, user_id: OTHER, value: 'theirs' }))).toEqual({
      status: 403,
      code: 'PERMISSION_DENIED',
    });
    expect(await stored(id)).toBeNull();
  });
});

describe('a position the allow-all helper names keeps its write access beside the owner helper', () => {
  it("edits another member's row and moves it to a third member", async () => {
    const id = nextId('managed');
    await engine.insert(OBJ, { id, user_id: OTHER, value: 'theirs' }, SYS);
    await updateAs(AS_BOSS, id, { value: 'edited by a manager' });
    await updateAs(AS_BOSS, id, { user_id: ME });
    expect(await stored(id)).toMatchObject({ user_id: ME, value: 'edited by a manager' });
  });
});
