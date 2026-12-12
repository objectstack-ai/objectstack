// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The owner-row helper keeps a row with its owner: a policy built with
 * `RLS.ownerPolicy(object, ownerField)` judges the row a write leaves, not only
 * the row it starts from.
 *
 * ## The rule this pins, and its bound
 *
 * A member cannot hand a row they own to another user, where the applicable
 * policies' write check is the helper's. The helper declares `check` equal to
 * its `using`. The policies that apply to a caller, across every permission
 * set they hold, combine with OR, for the row scope and the write check alike
 * (`rls.zod.ts` `check`, ADR-0058 D4): a broader policy that applies to the
 * caller, in any of their sets, widens what they may read and write, including
 * rows they do not own, so the helper's rule holds only where no applicable
 * broader policy admits the write. Organization-wide visibility that should
 * leave the owner rule standing for writes belongs in a select-only policy.
 * Both check-declaring helpers are pinned here as broader policies: the
 * allow-all helper, held in a set of its own, and the tenant helper, held in
 * the owner helper's set.
 *
 * ## What stops being admitted beside the helper
 *
 * Once the helper declares a check, a write that something other than a
 * declared check admitted is held to the owner check. Each holds here as a
 * pair: the same set built with the helper's earlier shape (no `check`, as a
 * set stored from the earlier helper keeps it until rebuilt) lands, the helper
 * refuses:
 *  - an `edit`-share holder holding the set;
 *  - a member on an open-model (`public_read_write`) object holding the set;
 *  - a Modify All holder on a non-private object holding the set;
 *  - a sibling policy that declares no `check`, in an app set or a platform
 *    set (remedy: give it a `check`).
 *
 * ## The rig
 *
 * The `action-body-insert-owner-stamp` rig: the real `SecurityPlugin` over a
 * real `ObjectQL` and SQL driver (better-sqlite3, in memory), the real
 * `SharingService` with its middleware after this plugin's, and the
 * platform's `member_default` set, which an `org_member` binds. The per-user
 * objects key their rows on `user_id`; the owned one also carries a
 * per-record owner. The app sets are built with the helpers, as shipped.
 *
 * Refusals assert the wire `code` AND `status` the data door maps the engine's
 * error to (ADR-0112), and that the stored row did not move.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharingService, buildSharingMiddleware, SysRecordShare } from '@objectstack/plugin-sharing';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { PermissionSetSchema, RLS, type RowLevelSecurityPolicy } from '@objectstack/spec/security';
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
/** A member who holds Modify All on {@link DEAL}. */
const ADMIN = 'usr_orw_admin';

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

/** Per-user rows beside a broader sibling policy in the same set (a check-declaring one, on `org_ref`). */
const TEAM = 'orw_team_pref';
const TEAM_SET = PermissionSetSchema.parse({
  name: 'orw_team_rows',
  objects: { [TEAM]: GRANT },
  rowLevelSecurity: [RLS.ownerPolicy(TEAM, 'user_id'), RLS.tenantPolicy(TEAM, 'org_ref')],
});

/** An owned `private` object with tenancy on: per-user rows that also carry a per-record owner (`owner_id`). */
const DEAL = 'orw_deal';
/** An open-model (`public_read_write`) object with per-user rows. */
const BOARD = 'orw_board';
/**
 * The value a row carries to be read beside the helper. The helper scopes
 * reads too, and a row the caller cannot read is not found whatever the write
 * check says, so each set below reads `pinned` rows through a select sibling.
 */
const PINNED = 'pinned';
const pinnedRead = (object: string) => ({
  name: `${object}_pinned_read`,
  object,
  operation: 'select' as const,
  using: `value == '${PINNED}'`,
});

type Policy = RowLevelSecurityPolicy;
/** The helper's earlier shape: no `check`, as a set stored from the earlier helper keeps it until rebuilt. */
const earlierShape = (p: Policy): Policy => {
  const { check: _check, ...rest } = p;
  return rest as Policy;
};
/**
 * One set as shipped (`helper`) and the same set with the owner helper in its
 * earlier shape (`earlier`), so a pair shows what the helper's check changes.
 */
const pairOf = (name: string, object: string, grant: Record<string, unknown>, siblings: Policy[] = []) => {
  const build = (setName: string, owner: Policy) =>
    PermissionSetSchema.parse({
      name: setName,
      objects: { [object]: grant },
      rowLevelSecurity: [owner, pinnedRead(object), ...siblings],
    });
  const helper = RLS.ownerPolicy(object, 'user_id');
  return { helper: build(name, helper), earlier: build(`${name}_earlier`, earlierShape(helper)) };
};
/** A USING-only sibling update policy: any member edits a `pinned` row. */
const PINNED_EDITABLE = { name: `${OBJ}_pinned_editable`, object: OBJ, operation: 'update' as const, using: `value == '${PINNED}'` };

const PLATFORM_SIBLING = pairOf('orw_platform_sibling', OBJ, GRANT);
const WIDENED = pairOf('orw_widened', OBJ, GRANT, [PINNED_EDITABLE]);
/** The remedy: the sibling declares its own `check`, which the declared checks OR-combine with the helper's. */
const WIDENED_WITH_CHECK = PermissionSetSchema.parse({
  name: 'orw_widened_checked',
  objects: { [OBJ]: GRANT },
  rowLevelSecurity: [RLS.ownerPolicy(OBJ, 'user_id'), pinnedRead(OBJ), { ...PINNED_EDITABLE, check: PINNED_EDITABLE.using }],
});
const SHARED = pairOf('orw_shared', DEAL, GRANT);
const MODIFY_ALL = pairOf('orw_modify_all', DEAL, { ...GRANT, allowDelete: true, viewAllRecords: true, modifyAllRecords: true });
const OPEN_MODEL = pairOf('orw_open_model', BOARD, GRANT);

const SETS = [
  MEMBER_DEFAULT,
  OWNER_SET,
  MANAGER_SET,
  TEAM_SET,
  WIDENED_WITH_CHECK,
  ...[PLATFORM_SIBLING, WIDENED, SHARED, MODIFY_ALL, OPEN_MODEL].flatMap((p) => [p.helper, p.earlier]),
];

/** The envelope `resolveAuthzContext` hands the middleware for an organization member. */
const memberOf = (userId: string, sets: string[], positions: string[] = []) => ({
  userId,
  tenantId: ORG,
  positions: ['org_member', ...positions],
  permissions: [...sets, 'member_default'],
  posture: 'MEMBER',
});
const AS_ME = memberOf(ME, [OWNER_SET.name]);
const AS_BOSS = memberOf(BOSS, [OWNER_SET.name, MANAGER_SET.name], [MANAGER_POSITION]);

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
          note: { name: 'note', type: 'text' },
        },
      },
      {
        name: TEAM,
        label: 'Per-user team setting',
        ownership: 'none',
        sharingModel: 'private',
        tenancy: { enabled: false },
        fields: {
          id: { name: 'id', type: 'text', primaryKey: true },
          user_id: { name: 'user_id', type: 'text' },
          org_ref: { name: 'org_ref', type: 'text' },
          note: { name: 'note', type: 'text' },
        },
      },
      {
        name: DEAL,
        label: 'Per-user deal',
        sharingModel: 'private',
        fields: {
          id: { name: 'id', type: 'text', primaryKey: true },
          organization_id: { name: 'organization_id', type: 'text' },
          owner_id: { name: 'owner_id', type: 'text' },
          user_id: { name: 'user_id', type: 'text' },
          value: { name: 'value', type: 'text' },
          note: { name: 'note', type: 'text' },
        },
      },
      {
        name: BOARD,
        label: 'Per-user board card',
        ownership: 'none',
        sharingModel: 'public_read_write',
        tenancy: { enabled: false },
        fields: {
          id: { name: 'id', type: 'text', primaryKey: true },
          user_id: { name: 'user_id', type: 'text' },
          value: { name: 'value', type: 'text' },
          note: { name: 'note', type: 'text' },
        },
      },
    ],
  } as never);
  await engine.syncSchemas();
  // A bare engine runs no `ObjectQLPlugin`, whose built-in audit hook stamps
  // `created_by` from the writing session on every insert. This is that
  // stamp, for the objects under test, as it is on a kernel. A system write
  // names no session and keeps the `created_by` it is given, so a row can be
  // seeded with another `created_by`.
  for (const object of [OBJ, TEAM, DEAL, BOARD]) {
    engine.registerHook(
      'beforeInsert',
      async (hook: any) => {
        const data = hook?.input?.data;
        if (hook?.session?.userId && data && typeof data === 'object' && !Array.isArray(data)) data.created_by = hook.session.userId;
      },
      { object, packageId: 'qa.owner-policy-helper-write-check' },
    );
  }
  await engine.insert('sys_user', [ME, OTHER, BOSS, ADMIN].map((id) => ({ id, name: id, email: `${id}@orw.test` })), SYS);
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
const stored = async (id: string, object: string = OBJ): Promise<Row | null> =>
  ((await engine.findOne(object, { where: { id }, context: { isSystem: true } } as never)) ?? null) as Row | null;
const insertAs = (context: object, data: Row) => engine.insert(OBJ, data, { context: { ...context } } as never);
const updateAs = (context: object, id: string, data: Row, object: string = OBJ) =>
  engine.update(object, data, { where: { id }, context: { ...context } } as never);

/** The wire answer a refused engine call maps to, as the data door sends it. */
async function refusal(run: () => Promise<unknown>, object: string = OBJ): Promise<{ status: number; code: string }> {
  let thrown: unknown;
  try {
    await run();
  } catch (e) {
    thrown = e;
  }
  expect(thrown, `the ${object} write was refused`).toBeDefined();
  const wire = mapDataError(thrown, object);
  return { status: wire.status, code: String(wire.body.code) };
}

describe('the rig the suite runs on', () => {
  it('the per-user object carries no per-record owner column', () => {
    const fields = Object.keys((engine.getSchema(OBJ) as { fields: Record<string, unknown> }).fields);
    expect(fields).toContain('user_id');
    expect(fields).not.toContain('owner_id');
  });

  it('a row the member creates records them as its `created_by`', async () => {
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

describe('the policies that apply to a caller OR-combine across their sets: a broader one widens writes (the bound of the rule)', () => {
  const seedTeamRow = async () => {
    const id = nextId('team');
    await engine.insert(TEAM, { id, user_id: ME, org_ref: ORG, note: 'mine', created_by: ME }, SYS);
    return id;
  };
  const AS_TEAM_ME = memberOf(ME, [TEAM_SET.name]);

  it('admits a write the broader sibling admits, including a row the member no longer owns', async () => {
    const id = await seedTeamRow();
    await updateAs(AS_TEAM_ME, id, { user_id: OTHER }, TEAM);
    expect(await stored(id, TEAM)).toMatchObject({ user_id: OTHER, org_ref: ORG });
  });

  it('refuses a move that also leaves the organization: 403 PERMISSION_DENIED, the row stays', async () => {
    const id = await seedTeamRow();
    expect(await refusal(() => updateAs(AS_TEAM_ME, id, { user_id: OTHER, org_ref: 'org_orw_elsewhere' }, TEAM), TEAM)).toEqual({
      status: 403,
      code: 'PERMISSION_DENIED',
    });
    expect(await stored(id, TEAM)).toMatchObject({ user_id: ME, org_ref: ORG });
  });
});

describe('what stops being admitted beside the helper: the earlier shape lands, the helper refuses', () => {
  type Pair = { helper: { name: string }; earlier: { name: string } };
  type Case = {
    label: string;
    pair: Pair;
    object: string;
    who: string;
    seed: Row;
    shareWith?: string;
  };
  const cases: Case[] = [
    {
      label: 'a member a sibling policy in a platform set, declaring no check, admits',
      pair: PLATFORM_SIBLING,
      object: OBJ,
      who: ME,
      seed: { user_id: OTHER, created_by: ME, value: PINNED },
    },
    {
      label: 'a member a sibling update policy in an app set, declaring no check, admits',
      pair: WIDENED,
      object: OBJ,
      who: ME,
      seed: { user_id: OTHER, created_by: OTHER, value: PINNED },
    },
    {
      label: 'an edit-share holder',
      pair: SHARED,
      object: DEAL,
      who: ME,
      seed: { organization_id: ORG, owner_id: OTHER, user_id: OTHER, created_by: OTHER, value: PINNED },
      shareWith: ME,
    },
    {
      label: 'a Modify All holder on a non-private object, on a row it owns',
      pair: MODIFY_ALL,
      object: DEAL,
      who: ADMIN,
      seed: { organization_id: ORG, owner_id: ADMIN, user_id: OTHER, created_by: OTHER, value: PINNED },
    },
    {
      label: 'a member on an open-model object',
      pair: OPEN_MODEL,
      object: BOARD,
      who: ME,
      seed: { user_id: OTHER, created_by: OTHER, value: PINNED },
    },
  ];

  const seedRow = async (c: Case, tag: string) => {
    const id = nextId(tag);
    await engine.insert(c.object, { id, note: 'before', ...c.seed }, SYS);
    if (c.shareWith) {
      await engine.insert(
        'sys_record_share',
        {
          object_name: c.object,
          record_id: id,
          recipient_type: 'user',
          recipient_id: c.shareWith,
          access_level: 'edit',
          source: 'manual',
          organization_id: ORG,
        },
        SYS,
      );
    }
    expect(await stored(id, c.object), 'the row was seeded as written').toMatchObject({ note: 'before', ...c.seed });
    return id;
  };

  for (const c of cases) {
    it(`${c.label}: with the earlier shape the edit lands`, async () => {
      const id = await seedRow(c, 'earlier');
      await updateAs(memberOf(c.who, [c.pair.earlier.name]), id, { note: 'after' }, c.object);
      expect((await stored(id, c.object))?.note).toBe('after');
    });

    it(`${c.label}: with the helper the edit is refused: 403 PERMISSION_DENIED, the row stays`, async () => {
      const id = await seedRow(c, 'helper');
      expect(await refusal(() => updateAs(memberOf(c.who, [c.pair.helper.name]), id, { note: 'after' }, c.object), c.object)).toEqual({
        status: 403,
        code: 'PERMISSION_DENIED',
      });
      expect((await stored(id, c.object))?.note).toBe('before');
    });
  }

  it('the remedy for a USING-only sibling: given a check of its own, it admits beside the helper again', async () => {
    const id = await seedRow(cases[1], 'remedy');
    await updateAs(memberOf(ME, [WIDENED_WITH_CHECK.name]), id, { note: 'after' });
    expect((await stored(id))?.note).toBe('after');
  });
});
