// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Ruling of record 7288570890, option C (「删除统一跟着负责人走」): on an
 * object that DECLARES `sharingModel: 'public_read_write'` and carries an
 * owner column, DELETE is answered by the authority that answers it on
 * `private` and `public_read` — the record's owner, someone above the owner
 * by write depth, a Modify All holder. The platform's `created_by` floor
 * (`owner_only_deletes`) stops deciding it there.
 *
 * Before the ruling the sharing service ABSTAINED on every delete of such an
 * object, so the creator floor was its only row-level delete gate: the owner
 * of a row it had not typed in (assigned, imported, handed over, written by
 * the system) was refused, while the row's former creator kept the delete.
 *
 * Principals the floor never binds (a custom membership role, and a session
 * with no organization at all) are pinned at the door too, with explain.
 *
 * Every case here is read off ONE real stack — an `ObjectKernel` with
 * `ObjectQLPlugin` over better-sqlite3, the real `SecurityPlugin` (the real
 * `member_default` seed, whose `owner_only_deletes` is the floor in question)
 * and the real `SharingServicePlugin` — and the callers hold the `org_member`
 * position, the floor's applicability domain, so the floor is in play for
 * every one of them (the `[integrity]` case proves it).
 *
 * `qa_prwd_deal` and `qa_prwd_secret` are byte-identical but for their
 * `sharingModel`: whatever separates their answers is the OWD and nothing
 * else. After the ruling they answer every delete alike.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { PermissionSetSchema } from '@objectstack/spec/security';
import type { ISecurityService } from '@objectstack/spec/contracts';
import { SecurityPlugin } from './security-plugin.js';
import { defaultPermissionSets } from './objects/default-permission-sets.js';

const ORG = 'org_prwd';
/** Owns rows it did not create. */
const OWNER = 'usr_prwd_owner';
/** Created rows it no longer owns. */
const CREATOR = 'usr_prwd_creator';
/** Neither owns nor created anything here. */
const STRANGER = 'usr_prwd_stranger';
/** Above {@link OWNER} by write depth (`own_and_reports`). */
const MANAGER = 'usr_prwd_manager';
/** Holds Modify All on the probed objects. */
const MODIFY_ALL = 'usr_prwd_modify_all';
/** An external principal (`org_external`). */
const EXTERNAL = 'usr_prwd_external';
/** An organization admin on a wall-less posture: `organization_admin_no_bypass`, no Modify All. */
const ORG_ADMIN = 'usr_prwd_org_admin';
const USERS = [OWNER, CREATOR, STRANGER, MANAGER, MODIFY_ALL, EXTERNAL, ORG_ADMIN];

/** `public_read_write`, owner column: the object the ruling governs. */
const DEAL = 'qa_prwd_deal';
/** `private`, otherwise identical: the authority the ruling hands delete to. */
const SECRET = 'qa_prwd_secret';
/** `public_read_write` with NO owner column: unchanged, the creator floor stays its only delete gate. */
const MEMO = 'qa_prwd_memo';
/** `public_read_write`, owner column, a cascade child of {@link SECRET}: the cascade leg of the ruling. */
const LINE = 'qa_prwd_line';

const CRUD = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } as const;
const objectsWith = (extra: Record<string, unknown> = {}) => ({
  [DEAL]: { ...CRUD, ...extra },
  [SECRET]: { ...CRUD, ...extra },
  [MEMO]: { ...CRUD, ...extra },
  [LINE]: { ...CRUD, ...extra },
});
/** Ordinary CRUD: every refusal below is row-level, never the object bit. */
const REP = PermissionSetSchema.parse({ name: 'qa_prwd_rep', objects: objectsWith() });
/**
 * The same, at depth `own_and_reports` — read depth too, so the `private`
 * control's row is visible to the manager it is deleted by.
 */
const LEAD = PermissionSetSchema.parse({
  name: 'qa_prwd_lead',
  objects: objectsWith({ readScope: 'own_and_reports', writeScope: 'own_and_reports' }),
});
/** Ordinary CRUD plus the recycle bin's removal bit on the deal: the permanent delete's object gate. */
const BIN = PermissionSetSchema.parse({
  name: 'qa_prwd_bin',
  objects: { ...objectsWith(), [DEAL]: { ...CRUD, manageRecycleBin: true } },
});
/** Modify All Data on the probed objects. */
const ADMIN = PermissionSetSchema.parse({ name: 'qa_prwd_admin', objects: objectsWith({ viewAllRecords: true, modifyAllRecords: true }) });
/**
 * An external's grant whose RLS SPEAKS for the deal (a `select` predicate,
 * which speaks for the write class too), so the deal's own OWD stands for it
 * instead of the owner_only floor every external meets otherwise (ruling of
 * record 6355206139). Every probed row is `open`, so the predicate admits it.
 */
const PORTAL = PermissionSetSchema.parse({
  name: 'qa_prwd_portal',
  objects: objectsWith(),
  rowLevelSecurity: [{ name: 'qa_prwd_portal_open_deals', object: DEAL, operation: 'select', using: "stage == 'open'" }],
});

/**
 * The refusal a caller meets on a row it may not delete: 403 where it reads
 * the row (the `public_read_write` deal), 404 where it cannot (the `private`
 * control hides another owner's row from a member, as it always has).
 */
const REFUSED = (object: string) => ({ kind: 'refused', status: object === SECRET ? 404 : 403 });

const SYSTEM = { isSystem: true, tenantId: ORG } as const;
const SYS = { context: SYSTEM } as never;
const member = (userId: string, set: string) => ({ userId, tenantId: ORG, positions: ['org_member'], permissions: [set] });
/** [Ruling of record 7363759845] A member whose membership role is a custom string: the creator floor never binds it. */
const customRole = (userId: string, set: string) => ({ userId, tenantId: ORG, positions: ['qa_custom_role'], permissions: [set] });
/** [Ruling of record 7363759845] A session with no organization: no tenant, no position, so the creator floor never binds it. */
const orgLess = (userId: string, set: string) => ({ userId, positions: [], permissions: [set] });
/** [ADR-0105 D4] An org admin on a wall-less posture holds the no-bypass admin set, never `org_member`. */
const orgAdmin = (userId: string) => ({ userId, tenantId: ORG, positions: ['org_admin'], permissions: ['organization_admin_no_bypass'] });
const external = (userId: string, set: string) => ({
  userId, tenantId: ORG, positions: ['org_external'], audience: 'external', permissions: [set],
});

type Outcome = { kind: 'landed' } | { kind: 'refused'; code?: string; status?: number };
const outcomeOf = (p: Promise<unknown>): Promise<Outcome> =>
  p.then(
    () => ({ kind: 'landed' as const }),
    (e: { code?: unknown; status?: unknown; statusCode?: unknown } | null) => {
      const status = e?.statusCode ?? e?.status;
      return {
        kind: 'refused' as const,
        code: e?.code == null ? undefined : String(e.code),
        status: status == null ? undefined : Number(status),
      };
    },
  );

function sqliteDriverPlugin(): Plugin {
  return {
    name: 'test.driver.sqlite',
    type: 'standard',
    version: '1.0.0',
    async init(ctx: PluginContext) {
      ctx.registerService(
        'driver.default',
        new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
      );
    },
  };
}

const fields = () => ({
  name: { type: 'text', label: 'Name' },
  stage: { type: 'text', label: 'Stage' },
  owner_id: { type: 'lookup', reference: 'sys_user', label: 'Owner' },
});

function fixturePlugin(): Plugin {
  return {
    name: 'test.prwd.fixture',
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.public-read-write-owner-delete',
        namespace: 'qa_prwd',
        version: '1.0.0',
        type: 'plugin',
        name: 'public_read_write owner delete',
        objects: [
          SysUser, SysMember, SysOrganization,
          { name: DEAL, label: 'Deal', sharingModel: 'public_read_write', fields: fields() },
          { name: SECRET, label: 'Secret', sharingModel: 'private', fields: fields() },
          {
            name: LINE,
            label: 'Line',
            sharingModel: 'public_read_write',
            fields: { ...fields(), account: { type: 'lookup', reference: SECRET, deleteBehavior: 'cascade', label: 'Account' } },
          },
          {
            name: MEMO,
            label: 'Memo',
            sharingModel: 'public_read_write',
            ownership: 'none',
            fields: { name: { type: 'text', label: 'Name' }, stage: { type: 'text', label: 'Stage' } },
          },
        ],
      });
      // [ADR-0057] The hierarchy resolver: the manager's `own_and_reports`
      // reaches the owner. Nobody else reports to anyone.
      ctx.registerService('hierarchy-scope-resolver', {
        async resolveOwnerIds(scope: { userId: string }, depth: string) {
          if (scope.userId === MANAGER && depth === 'own_and_reports') return [MANAGER, OWNER];
          return [scope.userId];
        },
      });
    },
  };
}

describe('[ruling 7288570890 C] delete on an owned public_read_write object follows the record\'s owner', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let security: Required<Pick<ISecurityService, 'explain'>>;
  let seq = 0;

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } } as never);
    await kernel.use(sqliteDriverPlugin());
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(fixturePlugin());
    await kernel.use(new SecurityPlugin({
      defaultPermissionSets: [...defaultPermissionSets, REP, LEAD, ADMIN, PORTAL, BIN],
      fallbackPermissionSet: 'member_default',
    }));
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    security = kernel.getService<Required<Pick<ISecurityService, 'explain'>>>('security');

    await ql.insert('sys_organization', { id: ORG, name: 'Acme', slug: 'acme' }, SYS);
    for (const userId of USERS) {
      await ql.insert('sys_user', { id: userId, name: userId, email: `${userId}@acme.test`, email_verified: true }, SYS);
      await ql.insert('sys_member', {
        user_id: userId, organization_id: ORG, role: userId === EXTERNAL ? 'external' : userId === ORG_ADMIN ? 'admin' : 'member',
      }, SYS);
    }
  }, 120_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  /** One fresh row: `owner_id` and `created_by` set apart, as assignment, Change Owner and imports leave them. */
  const seed = async (object: string, owner: string | null, creator: string | null, stage = 'open') => {
    const id = `prwd_${++seq}`;
    await ql.insert(object, {
      id, name: id, stage,
      ...(object === MEMO ? {} : { owner_id: owner }),
      created_by: creator,
    }, SYS);
    return id;
  };
  const exists = async (object: string, id: string) =>
    (await ql.findOne(object, { where: { id }, context: SYSTEM } as never)) != null;
  const deleteById = (object: string, id: string, context: unknown) =>
    outcomeOf(ql.delete(object, { where: { id }, context } as never));
  /** `security/explain`'s record-grained delete verdict for `context`'s own user. */
  const explainDelete = async (object: string, id: string, context: unknown) =>
    (await security.explain({ object, operation: 'delete', recordId: id }, context as never))?.record?.visible;

  it('[integrity] the rows carry the owner and creator they were seeded with, and the floor binds the callers', async () => {
    const id = await seed(DEAL, OWNER, CREATOR);
    const row = await ql.findOne(DEAL, { where: { id }, context: SYSTEM } as never) as Record<string, unknown>;
    expect(row?.owner_id, 'owner').toBe(OWNER);
    expect(row?.created_by, 'creator — the column the floor keys on').toBe(CREATOR);
    // The floor is in play: on the owner-less object, where record sharing
    // never answers, a member who did not create the row is refused and the
    // creator is not. Without the `org_member` position both would land.
    const memo = await seed(MEMO, null, CREATOR);
    expect(await deleteById(MEMO, memo, member(STRANGER, REP.name))).toMatchObject({ kind: 'refused', status: 403 });
    expect(await exists(MEMO, memo)).toBe(true);
    expect(await deleteById(MEMO, memo, member(CREATOR, REP.name))).toEqual({ kind: 'landed' });
  });

  describe('by id: the owner, the manager above the owner and a Modify All holder delete', () => {
    for (const [what, context] of [
      ['the owner (not the creator)', member(OWNER, REP.name)],
      ['the manager above the owner (own_and_reports)', member(MANAGER, LEAD.name)],
      ['a Modify All holder', member(MODIFY_ALL, ADMIN.name)],
    ] as const) {
      for (const object of [DEAL, SECRET]) {
        it(`${object}: ${what} deletes the row, and security/explain says so first`, async () => {
          const id = await seed(object, OWNER, CREATOR);
          expect(await explainDelete(object, id, context), 'explain agrees with the door').toBe(true);
          expect(await deleteById(object, id, context)).toEqual({ kind: 'landed' });
          expect(await exists(object, id), 'the row is gone').toBe(false);
        });
      }
    }
  });

  describe('by id: a creator who no longer owns the row, and a stranger, are refused', () => {
    for (const [what, context] of [
      ['the creator who no longer owns it (the narrowing)', member(CREATOR, REP.name)],
      ['a member who neither owns nor created it', member(STRANGER, REP.name)],
      ['a manager above someone else', member(MANAGER, LEAD.name)],
    ] as const) {
      for (const object of [DEAL, SECRET]) {
        it(`${object}: ${what} is refused 403, the row stays, and security/explain says so first`, async () => {
          const id = await seed(object, what.startsWith('a manager') ? STRANGER : OWNER, CREATOR);
          expect(await explainDelete(object, id, context), 'explain agrees with the door').toBe(false);
          expect(await deleteById(object, id, context)).toMatchObject(REFUSED(object));
          expect(await exists(object, id), 'the row stays').toBe(true);
        });
      }
    }
  });

  describe('a row with no owner is deleted only by a Modify All holder', () => {
    for (const object of [DEAL, SECRET]) {
      it(`${object}: its creator and a stranger are refused, the Modify All holder deletes it`, async () => {
        const id = await seed(object, null, CREATOR);
        for (const context of [member(CREATOR, REP.name), member(STRANGER, REP.name)]) {
          expect(await explainDelete(object, id, context)).toBe(false);
          expect(await deleteById(object, id, context)).toMatchObject(REFUSED(object));
        }
        expect(await exists(object, id)).toBe(true);
        const admin = member(MODIFY_ALL, ADMIN.name);
        expect(await explainDelete(object, id, admin)).toBe(true);
        expect(await deleteById(object, id, admin)).toEqual({ kind: 'landed' });
      });
    }
  });

  it('edit on the same object is unchanged: everyone with edit edits every row', async () => {
    const id = await seed(DEAL, OWNER, CREATOR);
    for (const userId of [OWNER, CREATOR, STRANGER]) {
      const out = await outcomeOf(ql.update(DEAL, { name: `edited by ${userId}` }, { where: { id }, context: member(userId, REP.name) } as never));
      expect(out, `${userId} edits`).toEqual({ kind: 'landed' });
    }
  });

  it('security/explain reads the deal\'s baseline per verb: delete is owner-scoped, update stays org-wide', async () => {
    const layer = async (operation: string, object: string) =>
      ((await security.explain({ object, operation: operation as never }, member(STRANGER, REP.name) as never))?.layers ?? [])
        .find((l: { layer: string }) => l.layer === 'owd_baseline')?.verdict;
    expect(await layer('delete', DEAL), 'delete meets the owner-writes baseline').toBe('narrows');
    expect(await layer('update', DEAL), 'update stays open').toBe('neutral');
    expect(await layer('delete', MEMO), 'no owner column: unchanged').toBe('neutral');
  });

  it('an object with no owner column keeps the creator floor', async () => {
    const id = await seed(MEMO, null, CREATOR);
    expect(await deleteById(MEMO, id, member(OWNER, REP.name))).toMatchObject({ kind: 'refused', status: 403 });
    expect(await exists(MEMO, id)).toBe(true);
    expect(await deleteById(MEMO, id, member(CREATOR, REP.name))).toEqual({ kind: 'landed' });
  });

  describe('a predicate delete matches exactly the rows the by-id delete admits', () => {
    for (const object of [DEAL, SECRET]) {
      it(`${object}: the owner's predicate delete removes its rows and leaves the creator's and a stranger's`, async () => {
        const owned = await seed(object, OWNER, CREATOR, 'bulk');
        const created = await seed(object, STRANGER, OWNER, 'bulk');
        const other = await seed(object, STRANGER, STRANGER, 'bulk');
        const out = await outcomeOf(ql.delete(object, {
          where: { id: { $in: [owned, created, other] } }, multi: true, context: member(OWNER, REP.name),
        } as never));
        expect(out).toEqual({ kind: 'landed' });
        expect(await exists(object, owned), 'the row it owns is gone').toBe(false);
        expect(await exists(object, created), 'the row it created but does not own stays').toBe(true);
        expect(await exists(object, other), 'a stranger\'s row stays').toBe(true);
      });

      it(`${object}: a Modify All holder's predicate delete removes every matched row`, async () => {
        const a = await seed(object, OWNER, CREATOR, 'bulk');
        const b = await seed(object, null, CREATOR, 'bulk');
        const out = await outcomeOf(ql.delete(object, {
          where: { id: { $in: [a, b] } }, multi: true, context: member(MODIFY_ALL, ADMIN.name),
        } as never));
        expect(out).toEqual({ kind: 'landed' });
        expect(await exists(object, a)).toBe(false);
        expect(await exists(object, b)).toBe(false);
      });
    }
  });

  describe('principals the creator floor never binds follow the owner too (ruling of record 7363759845)', () => {
    for (const object of [DEAL, SECRET]) {
      it(`${object}: a custom-role member deletes the row it owns and is refused another user's`, async () => {
        const own = await seed(object, STRANGER, OWNER);
        expect(await deleteById(object, own, customRole(STRANGER, REP.name))).toEqual({ kind: 'landed' });
        const others = await seed(object, OWNER, STRANGER);
        expect(await explainDelete(object, others, customRole(STRANGER, REP.name)), 'explain agrees').toBe(false);
        expect(await deleteById(object, others, customRole(STRANGER, REP.name))).toMatchObject(REFUSED(object));
        expect(await exists(object, others)).toBe(true);
      });
    }

    it(`${DEAL}: an org-less session is refused another user's row at the door, and explain agrees`, async () => {
      const others = await seed(DEAL, OWNER, CREATOR);
      expect(await explainDelete(DEAL, others, orgLess(STRANGER, REP.name)), 'explain agrees').toBe(false);
      expect(await deleteById(DEAL, others, orgLess(STRANGER, REP.name))).toMatchObject(REFUSED(DEAL));
      expect(await exists(DEAL, others)).toBe(true);
    });

    it(`control: ${DEAL}: the same org-less session deletes the row it owns`, async () => {
      const own = await seed(DEAL, STRANGER, OWNER);
      expect(await explainDelete(DEAL, own, orgLess(STRANGER, REP.name))).toBe(true);
      expect(await deleteById(DEAL, own, orgLess(STRANGER, REP.name))).toEqual({ kind: 'landed' });
    });

    it('control: on the object with no owner column the custom-role member is still unbound and deletes any row', async () => {
      const memo = await seed(MEMO, null, CREATOR);
      expect(await deleteById(MEMO, memo, customRole(STRANGER, REP.name))).toEqual({ kind: 'landed' });
    });
  });

  describe('an org admin on a wall-less posture follows the owner, as on private', () => {
    for (const object of [DEAL, SECRET]) {
      it(`${object}: the no-bypass org admin deletes its own row and is refused a colleague's, and explain agrees`, async () => {
        const own = await seed(object, ORG_ADMIN, CREATOR);
        expect(await explainDelete(object, own, orgAdmin(ORG_ADMIN))).toBe(true);
        expect(await deleteById(object, own, orgAdmin(ORG_ADMIN))).toEqual({ kind: 'landed' });
        const colleagues = await seed(object, OWNER, ORG_ADMIN);
        expect(await explainDelete(object, colleagues, orgAdmin(ORG_ADMIN))).toBe(false);
        expect(await deleteById(object, colleagues, orgAdmin(ORG_ADMIN))).toMatchObject(REFUSED(object));
        expect(await exists(object, colleagues)).toBe(true);
      });
    }
  });

  describe('a cascade into an owned public_read_write child follows the child\'s owner', () => {
    const seedLine = async (account: string, owner: string, creator: string) => {
      const id = `prwd_${++seq}`;
      await ql.insert(LINE, { id, name: id, stage: 'open', owner_id: owner, created_by: creator, account }, SYS);
      return id;
    };

    it('the parent\'s owner deleting it is refused whole when a child is another user\'s, even one it created', async () => {
      const account = await seed(SECRET, OWNER, OWNER);
      const line = await seedLine(account, STRANGER, OWNER);
      const out = await deleteById(SECRET, account, member(OWNER, REP.name));
      expect(out.kind, JSON.stringify(out)).toBe('refused');
      expect(await exists(SECRET, account), 'the parent stays').toBe(true);
      expect(await exists(LINE, line), 'the child stays').toBe(true);
    });

    it('control: with every child its own, the cascade removes parent and children', async () => {
      const account = await seed(SECRET, OWNER, OWNER);
      const line = await seedLine(account, OWNER, CREATOR);
      expect(await deleteById(SECRET, account, member(OWNER, REP.name))).toEqual({ kind: 'landed' });
      expect(await exists(SECRET, account)).toBe(false);
      expect(await exists(LINE, line)).toBe(false);
    });
  });

  describe('the permanent delete (the recycle bin\'s by-id purge) follows the owner', () => {
    const purge = (id: string, context: unknown) =>
      outcomeOf(ql.delete(DEAL, { where: { id }, permanent: true, context } as never));

    it('the owner with the bin\'s removal bit purges its row; the creator who no longer owns it is refused', async () => {
      const id = await seed(DEAL, OWNER, CREATOR);
      expect(await purge(id, member(CREATOR, BIN.name))).toMatchObject({ kind: 'refused', status: 403 });
      expect(await exists(DEAL, id)).toBe(true);
      expect(await purge(id, member(OWNER, BIN.name))).toEqual({ kind: 'landed' });
      expect(await exists(DEAL, id)).toBe(false);
    });
  });

  describe('externals follow the same rule (ruling of record 6355206139)', () => {
    it('with no grant speaking for the deal, the owner_only floor stands: the external owner deletes, its former creator does not', async () => {
      const owned = await seed(DEAL, EXTERNAL, CREATOR);
      expect(await deleteById(DEAL, owned, external(EXTERNAL, REP.name))).toEqual({ kind: 'landed' });
      const created = await seed(DEAL, OWNER, EXTERNAL);
      // Unchanged by the ruling: the floor already hides a row it does not own.
      expect(await deleteById(DEAL, created, external(EXTERNAL, REP.name))).toMatchObject({ kind: 'refused', status: 404 });
      expect(await exists(DEAL, created)).toBe(true);
    });

    it('with a grant speaking for the deal, the external meets the members\' rule: the owner deletes, the former creator does not', async () => {
      const owned = await seed(DEAL, EXTERNAL, CREATOR);
      expect(await deleteById(DEAL, owned, external(EXTERNAL, PORTAL.name))).toEqual({ kind: 'landed' });
      const created = await seed(DEAL, OWNER, EXTERNAL);
      expect(await deleteById(DEAL, created, external(EXTERNAL, PORTAL.name))).toMatchObject({ kind: 'refused', status: 403 });
      expect(await exists(DEAL, created)).toBe(true);
    });

    it('the external owner of a row outside its grant\'s predicate is refused, and explain agrees', async () => {
      const closed = await seed(DEAL, EXTERNAL, CREATOR, 'closed');
      expect(await explainDelete(DEAL, closed, external(EXTERNAL, PORTAL.name))).toBe(false);
      const out = await deleteById(DEAL, closed, external(EXTERNAL, PORTAL.name));
      expect(out.kind, JSON.stringify(out)).toBe('refused');
      expect(await exists(DEAL, closed)).toBe(true);
    });
  });
});
