// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An app-authored UPDATE row policy on an owned `private` or `public_read`
 * object, read beside ruling of record 7403226966 (route B): beside an
 * authored update policy the whole update `allow` of the declared write
 * authority (the owner, someone above the owner by write depth, an `edit`
 * share, the record's queue) admits the row, as on an object without the
 * rule. Nobody gains a row they could not update without the rule, and the
 * Modify All bypass stays out (ADR-0066 ①).
 *
 * Before this file the platform floor stayed one OR term beside the authored
 * policy (ruling of record 7063130499, A) and the `allow` was otherwise
 * ignored, so on every row the policy does not admit the owner who did not
 * create it, an `edit`-share holder and a queue member were refused 403: the
 * policy, meant to widen update, took it away from them.
 *
 * One real stack, as `owner-beside-authored-delete-policy.test.ts` builds it:
 * an `ObjectKernel` with `ObjectQLPlugin` over better-sqlite3, the real
 * `SecurityPlugin` (the real `member_default` floor) and the real
 * `SharingServicePlugin` (ownership, shares, ownership queues). Every caller
 * holds the `org_member` position. The authored policy admits a `closed` row
 * to every member; every probed row is `open`, so the policy never admits it.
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

const ORG = 'org_rau';
/** Owns rows it did not create. */
const OWNER = 'usr_rau_owner';
/** Created rows it no longer owns. */
const CREATOR = 'usr_rau_creator';
/** Neither owns nor created the probed rows, holds no share and sits in no queue. */
const STRANGER = 'usr_rau_stranger';
/** Above {@link OWNER} by write depth (`own_and_reports`). */
const MANAGER = 'usr_rau_manager';
/** Write depth `org`, declared, without Modify All. */
const ORG_DEPTH = 'usr_rau_org_depth';
/** Holds an `edit` share on the row it is probed on. */
const EDITOR = 'usr_rau_editor';
/** Holds a `read` share on the row it is probed on: no write basis. */
const READER = 'usr_rau_reader';
/** A member of {@link QUEUE}. */
const QUEUER = 'usr_rau_queuer';
/** Holds Modify All on the probed objects. */
const MODIFY_ALL = 'usr_rau_modify_all';
const USERS = [OWNER, CREATOR, STRANGER, MANAGER, ORG_DEPTH, EDITOR, READER, QUEUER, MODIFY_ALL];
const QUEUE = 'rau_support';

/** `private`, owner column. */
const SECRET = 'qa_rau_secret';
/** `public_read`, otherwise identical. */
const NOTICE = 'qa_rau_notice';
/** `private` with NO owner column: the creator floor stays its row-level update gate. */
const MEMO = 'qa_rau_memo';
/** `private`, and the authored policy declares a `check` beside its `using`. */
const GUARDED = 'qa_rau_guarded';
const OWNED = [SECRET, NOTICE] as const;

const CRUD = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } as const;
/** The authored widener: any member updates a `closed` row, on each probed object. */
const CLOSED_EDITABLE = [SECRET, NOTICE, MEMO].map((object) => ({
  name: `${object}_closed_editable`,
  object,
  operation: 'update' as const,
  using: "stage == 'closed'",
}));
/** The same widener on {@link GUARDED}, with a declared post-image `check`. */
const GUARDED_POLICY = {
  name: `${GUARDED}_closed_editable`,
  object: GUARDED,
  operation: 'update' as const,
  using: "stage == 'closed'",
  check: "name != 'forbidden'",
};
const setWith = (name: string, extra: Record<string, unknown> = {}) =>
  PermissionSetSchema.parse({
    name,
    objects: Object.fromEntries([SECRET, NOTICE, MEMO, GUARDED].map((o) => [o, { ...CRUD, ...extra }])),
    rowLevelSecurity: [...CLOSED_EDITABLE, GUARDED_POLICY],
  });
/** Ordinary CRUD: every refusal below is row-level, never the object bit. */
const REP = setWith('qa_rau_rep');
/** Depth `own_and_reports`, read too, so the `private` row is visible to the manager. */
const LEAD = setWith('qa_rau_lead', { readScope: 'own_and_reports', writeScope: 'own_and_reports' });
/** Depth `org`, read too, and no Modify All. */
const WIDE = setWith('qa_rau_wide', { readScope: 'org', writeScope: 'org' });
/** Modify All Data on the probed objects. */
const ADMIN = setWith('qa_rau_admin', { viewAllRecords: true, modifyAllRecords: true });

const SYSTEM = { isSystem: true, tenantId: ORG } as const;
const SYS = { context: SYSTEM } as never;
const member = (userId: string, set: string) => ({ userId, tenantId: ORG, positions: ['org_member'], permissions: [set] });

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
});

function fixturePlugin(): Plugin {
  return {
    name: 'test.rau.fixture',
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.record-access-beside-authored-update-policy',
        namespace: 'qa_rau',
        version: '1.0.0',
        type: 'plugin',
        name: 'record access beside an authored update policy',
        objects: [
          SysUser, SysMember, SysOrganization,
          { name: SECRET, label: 'Secret', sharingModel: 'private', fields: fields() },
          { name: NOTICE, label: 'Notice', sharingModel: 'public_read', fields: fields() },
          { name: GUARDED, label: 'Guarded', sharingModel: 'private', fields: fields() },
          { name: MEMO, label: 'Memo', sharingModel: 'private', ownership: 'none', fields: fields() },
        ],
      });
      // [ADR-0057] The manager's `own_and_reports` reaches the owner; nobody
      // else reports to anyone.
      ctx.registerService('hierarchy-scope-resolver', {
        async resolveOwnerIds(scope: { userId: string }, depth: string) {
          if (scope.userId === MANAGER && depth === 'own_and_reports') return [MANAGER, OWNER];
          return [scope.userId];
        },
      });
    },
  };
}

describe('[ruling 7403226966, B] an authored update policy on an owned object: the whole update allow admits beside it', () => {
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
      defaultPermissionSets: [...defaultPermissionSets, REP, LEAD, WIDE, ADMIN],
      fallbackPermissionSet: 'member_default',
    }));
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    security = kernel.getService<Required<Pick<ISecurityService, 'explain'>>>('security');

    await ql.insert('sys_organization', { id: ORG, name: 'Acme', slug: 'acme' }, SYS);
    for (const userId of USERS) {
      await ql.insert('sys_user', { id: userId, name: userId, email: `${userId}@acme.test`, email_verified: true }, SYS);
      await ql.insert('sys_member', { user_id: userId, organization_id: ORG, role: 'member' }, SYS);
    }
    await ql.insert('sys_queue', { name: QUEUE, label: 'Support', organization_id: ORG }, SYS);
    await ql.insert('sys_queue_member', { queue: QUEUE, recipient_type: 'user', recipient_id: QUEUER, organization_id: ORG }, SYS);
  }, 120_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  /** One fresh row, `owner_id` and `created_by` set apart; `queue` parks it. */
  const seed = async (
    object: string,
    owner: string | null,
    creator: string | null,
    opts: { stage?: string; queue?: string } = {},
  ) => {
    const id = `rau_${++seq}`;
    await ql.insert(object, {
      id, name: id, stage: opts.stage ?? 'open',
      ...(object === MEMO ? {} : { owner_id: owner }),
      ...(opts.queue ? { queue: opts.queue } : {}),
      created_by: creator,
    }, SYS);
    return id;
  };
  const share = (object: string, id: string, recipient: string, level: 'read' | 'edit') =>
    ql.insert('sys_record_share', {
      object_name: object, record_id: id, recipient_type: 'user', recipient_id: recipient,
      access_level: level, source: 'manual', organization_id: ORG,
    }, SYS);
  const nameOf = async (object: string, id: string) =>
    ((await ql.findOne(object, { where: { id }, context: SYSTEM } as never)) as { name?: string } | null)?.name;
  const updateById = (object: string, id: string, data: Record<string, unknown>, context: unknown) =>
    outcomeOf(ql.update(object, data, { where: { id }, context } as never));
  const explainUpdate = async (object: string, id: string, context: unknown) =>
    (await security.explain({ object, operation: 'update', recordId: id }, context as never))?.record?.visible;

  /** The row each record-access basis reaches, seeded for one object. */
  const rowFor = async (object: string, who: string): Promise<string> => {
    switch (who) {
      case EDITOR: {
        const id = await seed(object, STRANGER, STRANGER);
        await share(object, id, EDITOR, 'edit');
        return id;
      }
      case READER: {
        const id = await seed(object, STRANGER, STRANGER);
        await share(object, id, READER, 'read');
        return id;
      }
      case QUEUER:
        return seed(object, null, STRANGER, { queue: QUEUE });
      case MODIFY_ALL:
        return seed(object, OWNER, CREATOR);
      default:
        return seed(object, OWNER, CREATOR);
    }
  };

  it('[integrity] the authored policy is in play: a stranger updates a closed row and is refused an open one', async () => {
    const closed = await seed(NOTICE, OWNER, CREATOR, { stage: 'closed' });
    expect(await updateById(NOTICE, closed, { name: 'by stranger' }, member(STRANGER, REP.name))).toEqual({ kind: 'landed' });
    const open = await seed(NOTICE, OWNER, CREATOR);
    expect(await updateById(NOTICE, open, { name: 'by stranger' }, member(STRANGER, REP.name))).toMatchObject({ kind: 'refused', status: 403 });
    expect(await nameOf(NOTICE, open)).toBe(open);
  });

  describe('by id, on a row the authored policy does not admit: every basis of the update allow admits it', () => {
    for (const [what, who, set] of [
      ['the owner (not the creator)', OWNER, REP.name],
      ['the manager above the owner (own_and_reports)', MANAGER, LEAD.name],
      ['a holder of write depth org, without Modify All', ORG_DEPTH, WIDE.name],
      ['an edit-share holder who neither owns nor created it', EDITOR, REP.name],
      ['a member of the queue the row sits in', QUEUER, REP.name],
    ] as const) {
      for (const object of OWNED) {
        it(`${object}: ${what} updates the row, and security/explain says so first`, async () => {
          const id = await rowFor(object, who);
          const context = member(who, set);
          expect(await explainUpdate(object, id, context), 'explain agrees with the door').toBe(true);
          expect(await updateById(object, id, { name: `by ${who}` }, context)).toEqual({ kind: 'landed' });
          expect(await nameOf(object, id), 'the row changed').toBe(`by ${who}`);
        });
      }
    }
  });

  describe('by id, on a row the authored policy does not admit: nobody without a write basis gains it', () => {
    for (const [what, who, set] of [
      ['the creator who no longer owns it', CREATOR, REP.name],
      ['a member who neither owns nor created it', STRANGER, REP.name],
      ['a read-share holder', READER, REP.name],
      ['a Modify All holder who neither owns nor created it (ADR-0066 ①)', MODIFY_ALL, ADMIN.name],
    ] as const) {
      for (const object of OWNED) {
        it(`${object}: ${what} is refused, the row stays, and security/explain says so first`, async () => {
          const id = await rowFor(object, who);
          const context = member(who, set);
          expect(await explainUpdate(object, id, context), 'explain agrees with the door').toBe(false);
          const out = await updateById(object, id, { name: `by ${who}` }, context);
          expect(out.kind).toBe('refused');
          expect([403, 404]).toContain((out as { status?: number }).status);
          expect(await nameOf(object, id), 'the row stays').toBe(id);
        });
      }
    }
  });

  // [ruling of record 7403226966 (B), as ruling of record 7403225870 (A) on
  // delete] Holding Modify All takes nothing away from owning the row: the
  // holder keeps the OWNER term beside the authored policy, read off the row,
  // and the bypass stays out (ADR-0066 ①).
  describe('a Modify All holder who owns the row keeps the owner term beside the authored policy', () => {
    for (const object of OWNED) {
      it(`${object}: by id, the holder updates an open row it owns and did not create, and security/explain says so first`, async () => {
        const id = await seed(object, MODIFY_ALL, CREATOR);
        const context = member(MODIFY_ALL, ADMIN.name);
        expect(await explainUpdate(object, id, context), 'explain agrees with the door').toBe(true);
        expect(await updateById(object, id, { name: 'by modify all' }, context)).toEqual({ kind: 'landed' });
        expect(await nameOf(object, id), 'the row changed').toBe('by modify all');
      });

      it(`${object}: the post-image check is the composition the row was admitted by, owner term included`, async () => {
        const id = await seed(object, MODIFY_ALL, CREATOR);
        expect(await updateById(object, id, { stage: 'archived' }, member(MODIFY_ALL, ADMIN.name))).toEqual({ kind: 'landed' });
      });

      it(`${object}: a predicate update reaches the row the holder owns and leaves one someone else owns`, async () => {
        const mine = await seed(object, MODIFY_ALL, CREATOR);
        const theirs = await seed(object, OWNER, CREATOR);
        const out = await outcomeOf(ql.update(object, { name: 'bulk' }, {
          where: { id: { $in: [mine, theirs] } }, multi: true, context: member(MODIFY_ALL, ADMIN.name),
        } as never));
        expect(out).toEqual({ kind: 'landed' });
        expect(await nameOf(object, mine), 'the row it owns').toBe('bulk');
        expect(await nameOf(object, theirs), 'a row someone else owns').toBe(theirs);
      });

      // [#40216] The rest of the update `allow` is the holder's too: an `edit`
      // share admits the holder as it admits a member without the bit (the
      // authority asked with the bypass withheld). The full matrix, queue and
      // by filter included, is `modify-all-holder-share-queue-beside-authored-update-40216.test.ts`.
      it(`${object}: an edit share admits the holder's update beside the authored policy, as a member's`, async () => {
        const id = await seed(object, STRANGER, STRANGER);
        await share(object, id, MODIFY_ALL, 'edit');
        const out = await updateById(object, id, { name: 'by modify all' }, member(MODIFY_ALL, ADMIN.name));
        expect(out).toEqual({ kind: 'landed' });
        expect(await nameOf(object, id), 'the row changed').toBe('by modify all');
      });
    }
  });

  it('the post-image: the owner moves its own open row to any stage, as without the rule', async () => {
    const id = await seed(SECRET, OWNER, CREATOR);
    expect(await updateById(SECRET, id, { stage: 'archived' }, member(OWNER, REP.name))).toEqual({ kind: 'landed' });
  });

  it('a declared check still bounds the owner beside the authored policy', async () => {
    const id = await seed(GUARDED, OWNER, CREATOR);
    expect(await updateById(GUARDED, id, { name: 'fine' }, member(OWNER, REP.name))).toEqual({ kind: 'landed' });
    expect(await updateById(GUARDED, id, { name: 'forbidden' }, member(OWNER, REP.name))).toMatchObject({ kind: 'refused' });
    expect(await nameOf(GUARDED, id)).toBe('fine');
  });

  it('an object with no owner column keeps the creator floor beside the authored policy', async () => {
    const open = await seed(MEMO, null, CREATOR);
    const out = await updateById(MEMO, open, { name: 'by stranger' }, member(STRANGER, REP.name));
    expect(out.kind).toBe('refused');
    expect(await nameOf(MEMO, open)).toBe(open);
    expect(await updateById(MEMO, open, { name: 'by creator' }, member(CREATOR, REP.name))).toEqual({ kind: 'landed' });
  });

  describe('a predicate update matches exactly the rows the by-id update admits (ruling A)', () => {
    for (const object of OWNED) {
      it(`${object}: the owner's predicate update reaches the row it owns and leaves the one it only created`, async () => {
        const owned = await seed(object, OWNER, CREATOR);
        const created = await seed(object, STRANGER, OWNER);
        const other = await seed(object, STRANGER, STRANGER);
        const out = await outcomeOf(ql.update(object, { name: 'bulk' }, {
          where: { id: { $in: [owned, created, other] } }, multi: true, context: member(OWNER, REP.name),
        } as never));
        expect(out).toEqual({ kind: 'landed' });
        expect(await nameOf(object, owned), 'the row it owns').toBe('bulk');
        expect(await nameOf(object, created), 'the row it created but does not own').toBe(created);
        expect(await nameOf(object, other), 'a stranger\'s row').toBe(other);
      });

      it(`${object}: the edit-share holder's predicate update reaches the shared row and no other`, async () => {
        const shared = await rowFor(object, EDITOR);
        const other = await seed(object, STRANGER, STRANGER);
        const out = await outcomeOf(ql.update(object, { name: 'bulk' }, {
          where: { id: { $in: [shared, other] } }, multi: true, context: member(EDITOR, REP.name),
        } as never));
        expect(out).toEqual({ kind: 'landed' });
        expect(await nameOf(object, shared)).toBe('bulk');
        expect(await nameOf(object, other)).toBe(other);
      });
    }
  });

  // A row the authored policy admits (`closed`) moved out of it (`open`): the
  // post-image is held to the composition the row was admitted by, and a
  // predicate update holds each row to the check its by-id write gets.
  describe('a move out of the authored predicate: by filter as by id', () => {
    const updateByFilter = (object: string, id: string, data: Record<string, unknown>, context: unknown) =>
      outcomeOf(ql.update(object, data, { where: { id: { $in: [id] } }, multi: true, context } as never));
    for (const [how, write] of [['by id', updateById], ['by filter', updateByFilter]] as const) {
      for (const object of OWNED) {
        it(`${object}: ${how}, the owner (not the creator) moves a closed row it owns to open: no stand-in check`, async () => {
          const id = await seed(object, OWNER, CREATOR, { stage: 'closed' });
          expect(await write(object, id, { stage: 'open', name: 'reopened' }, member(OWNER, REP.name))).toEqual({ kind: 'landed' });
          expect(await nameOf(object, id), 'the row changed').toBe('reopened');
        });

        it(`${object}: ${how}, a Modify All holder moves a closed row it owns and did not create to open: the owner term holds`, async () => {
          const id = await seed(object, MODIFY_ALL, CREATOR, { stage: 'closed' });
          expect(await write(object, id, { stage: 'open', name: 'reopened' }, member(MODIFY_ALL, ADMIN.name))).toEqual({ kind: 'landed' });
          expect(await nameOf(object, id), 'the row changed').toBe('reopened');
        });
      }

      // `public_read`, so the row is readable and the refusal is the check's.
      it(`${NOTICE}: ${how}, a member with no write basis is refused moving a closed row to open`, async () => {
        const id = await seed(NOTICE, OWNER, CREATOR, { stage: 'closed' });
        expect(await write(NOTICE, id, { stage: 'open', name: 'reopened' }, member(STRANGER, REP.name)))
          .toMatchObject({ kind: 'refused', status: 403 });
        expect(await nameOf(NOTICE, id), 'the row stays').toBe(id);
      });
    }
  });

  // A `read` share reads the row and writes nothing beside the authored
  // policy, whatever wrote it (by hand or by a sharing rule), on each path.
  describe('a read share admits no update beside the authored policy: by id, by filter and security/explain', () => {
    const readShared = async (object: string, source: 'manual' | 'rule') => {
      const id = await seed(object, STRANGER, STRANGER);
      await ql.insert('sys_record_share', {
        object_name: object, record_id: id, recipient_type: 'user', recipient_id: READER,
        access_level: 'read', source, organization_id: ORG,
      }, SYS);
      expect(await ql.findOne(object, { where: { id }, context: member(READER, REP.name) } as never), 'the share reads the row')
        .toBeTruthy();
      return id;
    };
    for (const object of OWNED) {
      for (const source of ['manual', 'rule'] as const) {
        const by = source === 'rule' ? 'by a sharing rule' : 'by hand';
        it(`${object}: written ${by}, security/explain answers no`, async () => {
          const id = await readShared(object, source);
          expect(await explainUpdate(object, id, member(READER, REP.name))).toBe(false);
        });

        it(`${object}: written ${by}, the update by id is refused and the row stays`, async () => {
          const id = await readShared(object, source);
          const out = await updateById(object, id, { name: 'by id' }, member(READER, REP.name));
          expect(out.kind).toBe('refused');
          expect([403, 404]).toContain((out as { status?: number }).status);
          expect(await nameOf(object, id)).toBe(id);
        });

        it(`${object}: written ${by}, the update by filter leaves the row`, async () => {
          const id = await readShared(object, source);
          await outcomeOf(ql.update(object, { name: 'by filter' }, {
            where: { id: { $in: [id] } }, multi: true, context: member(READER, REP.name),
          } as never));
          expect(await nameOf(object, id)).toBe(id);
        });
      }
    }
  });

  it('delete is untouched: the owner is still governed by the delete rules alone', async () => {
    const id = await seed(SECRET, OWNER, CREATOR);
    expect(await outcomeOf(ql.delete(SECRET, { where: { id }, context: member(EDITOR, REP.name) } as never)))
      .toMatchObject({ kind: 'refused' });
  });
});
