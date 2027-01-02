// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40216] A Modify All holder beside an app-authored UPDATE row policy gets
 * exactly the record access a member without the bit gets: an `edit` share or
 * the record's queue admits the update, by id, by filter and in
 * `security/explain`, and nothing the bit adds does (ADR-0066 ①). Delete has
 * no share or queue basis for anyone (ADR-0111 D3, ADR-0142 D3), holder or
 * not, and stays so.
 *
 * Measured on main e090bdd9 before the fix: every holder share/queue update
 * case below was refused (403 by id, row unchanged by filter) while the plain
 * member with the same share or queue was admitted; the delete cases already
 * held. The fix asks the declared write authority again with the bypass
 * withheld (`modify-all-holder-record-access.ts`).
 *
 * One real stack, as `record-access-beside-authored-update-policy-39467.test.ts`
 * builds it: `ObjectQLPlugin` over better-sqlite3, the real `SecurityPlugin`
 * and the real `SharingServicePlugin` (shares, ownership queues). The
 * authored update policy admits a `closed` row to every member; every probed
 * row is `open`.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { MOVE_OWNING_COMPANY, ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { MULTI_COMPANY_GATE_SERVICE, type IMultiCompanyGate, type ISecurityService } from '@objectstack/spec/contracts';
import { SecurityPlugin } from './security-plugin.js';
import { defaultPermissionSets } from './objects/default-permission-sets.js';
import { withWriteBypassWithheld } from './modify-all-holder-record-access.js';

const ORG = 'org_mah';
/** Owns rows it did not create. */
const OWNER = 'usr_mah_owner';
/** Created rows it no longer owns. */
const CREATOR = 'usr_mah_creator';
/** Neither owns nor created the probed rows, holds no share and sits in no queue. */
const STRANGER = 'usr_mah_stranger';
/** Above {@link OWNER} by write depth (`own_and_reports`). */
const MANAGER = 'usr_mah_manager';
/** Write depth `org`, declared, without Modify All. */
const ORG_DEPTH = 'usr_mah_org_depth';
/** Holds an `edit` share on the row it is probed on. */
const EDITOR = 'usr_mah_editor';
/** Holds a `read` share on the row it is probed on: no write basis. */
const READER = 'usr_mah_reader';
/** A member of {@link QUEUE}, without Modify All. */
const QUEUER = 'usr_mah_queuer';
/** Holds Modify All on the probed objects, and is a member of {@link QUEUE}. */
const MODIFY_ALL = 'usr_mah_modify_all';
const USERS = [OWNER, CREATOR, STRANGER, MANAGER, ORG_DEPTH, EDITOR, READER, QUEUER, MODIFY_ALL];
const QUEUE = 'mah_support';
/** A second queue, the target of a move. */
const OTHER_QUEUE = 'mah_billing';
/** Two companies of the organization ([#44086]). */
const COMPANIES = ['mah_east', 'mah_south'] as const;

/** `private`, owner column. */
const SECRET = 'qa_mah_secret';
/** `public_read`, otherwise identical. */
const NOTICE = 'qa_mah_notice';
/** `private` with NO owner column: the creator floor stays its row-level update gate. */
const MEMO = 'qa_mah_memo';
/** `private`, and the authored policy declares a `check` beside its `using`. */
const GUARDED = 'qa_mah_guarded';
const OWNED = [SECRET, NOTICE] as const;
/** A `controlled_by_parent` detail of {@link SECRET}: its master gate judges every write. */
const LINE = 'qa_mah_line';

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
/** The delete widener on {@link SECRET}: any member deletes a `closed` row. */
const CLOSED_DELETABLE = { name: `${SECRET}_closed_deletable`, object: SECRET, operation: 'delete' as const, using: "stage == 'closed'" };
const setWith = (name: string, extra: Record<string, unknown> = {}) =>
  PermissionSetSchema.parse({
    name,
    objects: {
      ...Object.fromEntries([SECRET, NOTICE, MEMO, GUARDED, LINE].map((o) => [o, { ...CRUD, ...extra }])),
      // An owner change names a user: the reference check asks the caller's own read door.
      sys_user: { allowRead: true, viewAllRecords: true },
      sys_business_unit: { allowRead: true, viewAllRecords: true },
    },
    rowLevelSecurity: [...CLOSED_EDITABLE, GUARDED_POLICY, CLOSED_DELETABLE],
  });
/** Ordinary CRUD: every refusal below is row-level, never the object bit. */
const REP = setWith('qa_mah_rep');
/** Depth `own_and_reports`, read too, so the `private` row is visible to the manager. */
const LEAD = setWith('qa_mah_lead', { readScope: 'own_and_reports', writeScope: 'own_and_reports' });
/** Depth `org`, read too, and no Modify All. */
const WIDE = setWith('qa_mah_wide', { readScope: 'org', writeScope: 'org' });
/** Modify All Data on the probed objects. */
const ADMIN = setWith('qa_mah_admin', { viewAllRecords: true, modifyAllRecords: true });
/** Ordinary CRUD plus an explicit transfer grant. */
const REP_TRANSFER = setWith('qa_mah_rep_transfer', { allowTransfer: true });
/** Modify All plus an explicit transfer grant. */
const ADMIN_TRANSFER = setWith('qa_mah_admin_transfer', { viewAllRecords: true, modifyAllRecords: true, allowTransfer: true });
/** Read on the handed-over objects and nothing else: what a person needs to be given a row. */
const RECEIVES = PermissionSetSchema.parse({
  name: 'qa_mah_receives', objects: Object.fromEntries([...OWNED, GUARDED].map((object) => [object, { allowRead: true }])),
});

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
    name: 'test.mah.fixture',
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.modify-all-holder-share-queue',
        namespace: 'qa_mah',
        version: '1.0.0',
        type: 'plugin',
        name: 'record access beside an authored update policy',
        objects: [
          SysUser, SysMember, SysOrganization,
          { name: SECRET, label: 'Secret', sharingModel: 'private', fields: fields() },
          { name: NOTICE, label: 'Notice', sharingModel: 'public_read', fields: fields() },
          { name: GUARDED, label: 'Guarded', sharingModel: 'private', fields: fields() },
          { name: MEMO, label: 'Memo', sharingModel: 'private', ownership: 'none', fields: fields() },
          {
            name: LINE, label: 'Line', sharingModel: 'controlled_by_parent',
            fields: { name: { type: 'text', label: 'Name' }, master: { type: 'master_detail', label: 'Master', reference: SECRET, required: true } },
          },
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
      // [ADR-0117 D9] A record moves between companies here, and one organization may have only one without this.
      const anyNumber: IMultiCompanyGate = { companiesAllowed: () => ({ allowed: 'unlimited' }) };
      ctx.registerService(MULTI_COMPANY_GATE_SERVICE, anyNumber);
    },
  };
}

describe('[#40216] a Modify All holder beside an authored update policy: an edit share or the record queue admits it as it admits a plain user', () => {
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
      defaultPermissionSets: [...defaultPermissionSets, REP, LEAD, WIDE, ADMIN, REP_TRANSFER, ADMIN_TRANSFER, RECEIVES],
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
    // The two people the rows below are handed to may read them, so each refusal is about the writer's own right.
    for (const receiver of [OWNER, STRANGER]) await ql.insert('sys_user_permission_set', { user_id: receiver, permission_set: RECEIVES.name }, SYS);
    await ql.insert('sys_queue', { name: QUEUE, label: 'Support', organization_id: ORG }, SYS);
    await ql.insert('sys_queue', { name: OTHER_QUEUE, label: 'Billing', organization_id: ORG }, SYS);
    for (const id of COMPANIES) {
      await ql.insert('sys_business_unit', { id, name: id, kind: 'company', active: true, organization_id: ORG }, SYS);
      // [#46272] A plain mover belongs to both companies, so the transfer grant is what is judged.
      for (const userId of [EDITOR, QUEUER]) await ql.insert('sys_business_unit_member', { user_id: userId, business_unit_id: id }, SYS);
    }
    for (const recipient of [QUEUER, MODIFY_ALL]) {
      await ql.insert('sys_queue_member', { queue: QUEUE, recipient_type: 'user', recipient_id: recipient, organization_id: ORG }, SYS);
    }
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
    const id = `mah_${++seq}`;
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
  const updateByFilter = (object: string, id: string, data: Record<string, unknown>, context: unknown) =>
    outcomeOf(ql.update(object, data, { where: { id: { $in: [id] } }, multi: true, context } as never));
  const deleteById = (object: string, id: string, context: unknown) =>
    outcomeOf(ql.delete(object, { where: { id }, context } as never));
  const deleteByFilter = (object: string, id: string, context: unknown) =>
    outcomeOf(ql.delete(object, { where: { id: { $in: [id] } }, multi: true, context } as never));
  const ownerOf = async (object: string, id: string) =>
    ((await ql.findOne(object, { where: { id }, context: SYSTEM } as never)) as { owner_id?: unknown } | null)?.owner_id;
  const queueOf = async (object: string, id: string) =>
    ((await ql.findOne(object, { where: { id }, context: SYSTEM } as never)) as { queue?: unknown } | null)?.queue;
  const stageOf = async (object: string, id: string) =>
    ((await ql.findOne(object, { where: { id }, context: SYSTEM } as never)) as { stage?: unknown } | null)?.stage;
  const exists = async (object: string, id: string) =>
    !!(await ql.findOne(object, { where: { id }, context: SYSTEM } as never));
  const explainOf = async (object: string, operation: 'update' | 'delete', id: string, context: unknown) =>
    (await security.explain({ object, operation, recordId: id }, context as never))?.record?.visible;

  /** A row someone else owns and created, open (the authored policy does not admit it), reached by `basis` alone. */
  const basisRow = async (object: string, basis: 'edit share' | 'queue' | 'read share' | 'none', recipient: string) => {
    if (basis === 'queue') return seed(object, null, STRANGER, { queue: QUEUE });
    const id = await seed(object, STRANGER, STRANGER);
    if (basis === 'edit share') await share(object, id, recipient, 'edit');
    if (basis === 'read share') await share(object, id, recipient, 'read');
    return id;
  };
  const holder = () => member(MODIFY_ALL, ADMIN.name);

  it('[integrity] the withheld key is what the sharing service hears: hasWriteBypass answers no for it, yes without it', async () => {
    const probe = kernel.getService<Required<Pick<ISecurityService, 'hasWriteBypass'>>>('security');
    expect(await probe.hasWriteBypass(SECRET, holder())).toBe(true);
    expect(await probe.hasWriteBypass(SECRET, withWriteBypassWithheld(holder()))).toBe(false);
  });

  it('[integrity] the authored policy is in play: the holder updates a closed row of someone else and is refused an open one', async () => {
    const closed = await seed(SECRET, STRANGER, STRANGER, { stage: 'closed' });
    expect(await updateById(SECRET, closed, { name: 'by holder' }, holder())).toEqual({ kind: 'landed' });
    const open = await seed(SECRET, STRANGER, STRANGER);
    expect((await updateById(SECRET, open, { name: 'by holder' }, holder())).kind).toBe('refused');
    expect(await nameOf(SECRET, open)).toBe(open);
  });

  for (const [how, write] of [['by id', updateById], ['by filter', updateByFilter]] as const) {
    describe(`update ${how}, on an open row the authored policy does not admit`, () => {
      for (const object of OWNED) {
        for (const [basis, plain] of [['edit share', EDITOR], ['queue', QUEUER]] as const) {
          it(`${object}: a plain member admitted by the ${basis} updates the row (the parity baseline)`, async () => {
            const id = await basisRow(object, basis, plain);
            expect(await write(object, id, { name: `by ${plain}` }, member(plain, REP.name))).toEqual({ kind: 'landed' });
            expect(await nameOf(object, id)).toBe(`by ${plain}`);
          });

          it(`${object}: the Modify All holder admitted by the ${basis} updates the row, and security/explain says so first`, async () => {
            const id = await basisRow(object, basis, MODIFY_ALL);
            expect(await explainOf(object, 'update', id, holder()), 'explain agrees with the door').toBe(true);
            expect(await write(object, id, { name: 'by holder' }, holder())).toEqual({ kind: 'landed' });
            expect(await nameOf(object, id), 'the row changed').toBe('by holder');
          });

          it(`${object}: the holder admitted by the ${basis} moves the row out of the policy's reach: no stand-in check, as for the plain member`, async () => {
            const id = await basisRow(object, basis, MODIFY_ALL);
            expect(await write(object, id, { stage: 'archived', name: 'moved' }, holder())).toEqual({ kind: 'landed' });
            expect(await nameOf(object, id)).toBe('moved');
          });
        }

        for (const basis of ['read share', 'none'] as const) {
          it(`${object}: the holder with ${basis === 'none' ? 'no basis' : 'a read share'} is still refused (ADR-0066 ①), and security/explain says so first`, async () => {
            const id = await basisRow(object, basis, MODIFY_ALL);
            expect(await explainOf(object, 'update', id, holder()), 'explain agrees with the door').toBe(false);
            const out = await write(object, id, { name: 'by holder' }, holder());
            if (how === 'by id') expect(out.kind).toBe('refused');
            expect(await nameOf(object, id), 'the row stays').toBe(id);
          });
        }
      }

      it(`${GUARDED}: a declared check still bounds the holder admitted by an edit share`, async () => {
        const id = await basisRow(GUARDED, 'edit share', MODIFY_ALL);
        expect(await write(GUARDED, id, { name: 'fine' }, holder())).toEqual({ kind: 'landed' });
        expect((await write(GUARDED, id, { name: 'forbidden' }, holder())).kind).toBe('refused');
        expect(await nameOf(GUARDED, id)).toBe('fine');
      });
    });
  }

  // [#40217, ruling of record 7879726543] A row the holder owns but did not
  // create is written as a plain owner's row is: no stand-in check on its new
  // image, so the holder may hand it to someone else. The transfer the bit
  // implies is enough. Measured before the fix: every owner change below was
  // refused (403), by id and by filter, with and without an explicit grant.
  for (const [how, write] of [['by id', updateById], ['by filter', updateByFilter]] as const) {
    describe(`a holder hands over a row it owns but did not create, ${how}`, () => {
      for (const object of OWNED) {
        it(`${object}: a plain owner with a transfer grant hands its row over (the parity baseline)`, async () => {
          const id = await seed(object, OWNER, CREATOR);
          expect(await write(object, id, { owner_id: STRANGER }, member(OWNER, REP_TRANSFER.name))).toEqual({ kind: 'landed' });
          expect(await ownerOf(object, id)).toBe(STRANGER);
        });

        for (const [grant, set] of [['the implied transfer', ADMIN], ['an explicit transfer grant', ADMIN_TRANSFER]] as const) {
          it(`${object}: with ${grant}, an ordinary edit and the hand-over both land`, async () => {
            const id = await seed(object, MODIFY_ALL, CREATOR);
            const context = member(MODIFY_ALL, set.name);
            expect(await write(object, id, { name: 'kept mine' }, context)).toEqual({ kind: 'landed' });
            expect(await ownerOf(object, id)).toBe(MODIFY_ALL);
            expect(await write(object, id, { owner_id: STRANGER, name: 'handed over' }, context)).toEqual({ kind: 'landed' });
            expect(await ownerOf(object, id)).toBe(STRANGER);
            expect(await nameOf(object, id)).toBe('handed over');
          });
        }

        it(`${object}: an edit share beside the ownership changes nothing: the implied transfer still moves the row`, async () => {
          const id = await seed(object, MODIFY_ALL, CREATOR);
          await share(object, id, MODIFY_ALL, 'edit');
          expect(await write(object, id, { owner_id: STRANGER }, holder())).toEqual({ kind: 'landed' });
          expect(await ownerOf(object, id)).toBe(STRANGER);
        });

        it(`${object}: once handed over, the row is no longer the holder's to write`, async () => {
          const id = await seed(object, MODIFY_ALL, CREATOR);
          expect(await write(object, id, { owner_id: STRANGER }, holder())).toEqual({ kind: 'landed' });
          await write(object, id, { owner_id: OWNER, name: 'taken back' }, holder());
          expect(await ownerOf(object, id)).toBe(STRANGER);
          expect(await nameOf(object, id)).toBe(id);
        });

        it(`${object}: a row someone else owns is still refused, taken or handed on`, async () => {
          for (const target of [MODIFY_ALL, OWNER]) {
            const id = await seed(object, STRANGER, CREATOR);
            const out = await write(object, id, { owner_id: target }, holder());
            if (how === 'by id') expect(out.kind).toBe('refused');
            expect(await ownerOf(object, id), `to ${target}`).toBe(STRANGER);
          }
        });
      }

      it(`${GUARDED}: a declared check still bounds the hand-over`, async () => {
        const id = await seed(GUARDED, MODIFY_ALL, CREATOR);
        expect((await write(GUARDED, id, { owner_id: STRANGER, name: 'forbidden' }, holder())).kind).toBe('refused');
        expect(await ownerOf(GUARDED, id)).toBe(MODIFY_ALL);
        expect(await write(GUARDED, id, { owner_id: STRANGER, name: 'fine' }, holder())).toEqual({ kind: 'landed' });
        expect(await ownerOf(GUARDED, id)).toBe(STRANGER);
      });
    });
  }

  it('by filter, one hand-over: the owned row moves; shared, queued and unrelated rows stay without an explicit transfer grant', async () => {
    for (const object of OWNED) {
      const owned = await seed(object, MODIFY_ALL, CREATOR);
      const others = [
        await basisRow(object, 'edit share', MODIFY_ALL),
        await basisRow(object, 'queue', MODIFY_ALL),
        await basisRow(object, 'none', MODIFY_ALL),
      ];
      const before = await Promise.all(others.map((id) => ownerOf(object, id)));
      expect(await outcomeOf(ql.update(object, { owner_id: OWNER }, {
        where: { id: { $in: [owned, ...others] } }, multi: true, context: holder(),
      } as never))).toEqual({ kind: 'landed' });
      expect(await ownerOf(object, owned), `${object}: the owned row`).toBe(OWNER);
      expect(await Promise.all(others.map((id) => ownerOf(object, id))), `${object}: the other rows`).toEqual(before);
    }
  });

  // On a delegated write the floor and the stand-in check of the caller's own
  // sets stay, and the other user's half is asked as their own write is
  // (#46791), whichever side the holder is on.
  const grantInStore = (id: string, userId: string, set: string) =>
    (ql as unknown as { getDriver(o: string): { create(o: string, r: unknown): Promise<unknown> } })
      .getDriver('sys_user_permission_set')
      .create('sys_user_permission_set', { id, user_id: userId, permission_set: set, organization_id: ORG })
      .catch(() => undefined);

  for (const [how, write] of [['by id', updateById], ['by filter', updateByFilter]] as const) {
    it(`${how}, a holder who owns the row acts on someone else's behalf: the stand-in check still refuses the hand-over`, async () => {
      // READER created the row and may make this write itself (an `edit`
      // share, an explicit transfer grant), so it bounds nothing here. The
      // stored row is closed, so the policy admits it: what refuses is the
      // holder's own check on the new image, which no longer matches it.
      await grantInStore('ups_mah_reader_transfer', READER, REP_TRANSFER.name);
      const closedRow = async () => {
        const id = await seed(SECRET, MODIFY_ALL, READER, { stage: 'closed' });
        await share(SECRET, id, READER, 'edit');
        return id;
      };
      const handOver = { owner_id: OWNER, stage: 'archived' };
      const delegated = { ...holder(), onBehalfOf: { userId: READER } };

      const direct = await closedRow();
      expect(await write(SECRET, direct, handOver, holder()), 'the holder itself').toEqual({ kind: 'landed' });
      expect(await ownerOf(SECRET, direct)).toBe(OWNER);
      const delegatorsOwn = await closedRow();
      expect(await write(SECRET, delegatorsOwn, handOver, member(READER, REP_TRANSFER.name)), 'the delegator itself').toEqual({ kind: 'landed' });

      const id = await closedRow();
      expect(await write(SECRET, id, { name: 'delegated' }, delegated), 'an edit the policy admits').toEqual({ kind: 'landed' });
      expect(await write(SECRET, id, handOver, delegated)).toEqual({ kind: 'refused', code: 'PERMISSION_DENIED', status: 403 });
      expect(await ownerOf(SECRET, id)).toBe(MODIFY_ALL);
      expect(await stageOf(SECRET, id)).toBe('closed');
    });
  }

  it('a hand-over someone else makes on the behalf of a holder who owns the row leaves the row as it was', async () => {
    await grantInStore('ups_mah_holder', MODIFY_ALL, ADMIN.name);
    const context = { ...member(ORG_DEPTH, ADMIN.name), onBehalfOf: { userId: MODIFY_ALL } };
    const byId = await seed(SECRET, MODIFY_ALL, CREATOR);
    expect((await updateById(SECRET, byId, { owner_id: STRANGER }, context)).kind).toBe('refused');
    expect(await ownerOf(SECRET, byId)).toBe(MODIFY_ALL);
    const byFilter = await seed(SECRET, MODIFY_ALL, CREATOR);
    await updateByFilter(SECRET, byFilter, { owner_id: STRANGER }, context);
    expect(await ownerOf(SECRET, byFilter)).toBe(MODIFY_ALL);
  });

  // On a row an `edit` share or the queue admits, the holder changes its owner
  // exactly as a member with the same share or queue membership does: refused
  // without an explicit transfer grant, admitted with one.
  describe('changing the owner of a row an edit share or the queue admits: the holder gets the member\'s answer', () => {
    for (const object of OWNED) {
      for (const [basis, plain] of [['edit share', EDITOR], ['queue', QUEUER]] as const) {
        for (const [target, label] of [[OWNER, 'to someone else'], [null, 'to the writer itself']] as const) {
          it(`${object}: by id, ${basis}, owner ${label}, no transfer grant: the same refusal for both`, async () => {
            const plainRow = await basisRow(object, basis, plain);
            const holderRow = await basisRow(object, basis, MODIFY_ALL);
            const plainOut = await updateById(object, plainRow, { owner_id: target ?? plain, name: 'moved' }, member(plain, REP.name));
            const holderOut = await updateById(object, holderRow, { owner_id: target ?? MODIFY_ALL, name: 'moved' }, holder());
            if (basis === 'queue' && target === null) {
              // Taking a queued row for oneself is a claim (ADR-0142 D4): both are admitted.
              expect(plainOut).toEqual({ kind: 'landed' });
              expect(holderOut).toEqual({ kind: 'landed' });
              return;
            }
            expect(plainOut.kind).toBe('refused');
            expect(holderOut).toEqual(plainOut);
            expect(await nameOf(object, holderRow), 'the row stays').toBe(holderRow);
          });
        }

        it(`${object}: by id, ${basis}, moved to another queue, no transfer grant: the same refusal for both`, async () => {
          const plainRow = await basisRow(object, basis, plain);
          const holderRow = await basisRow(object, basis, MODIFY_ALL);
          const plainOut = await updateById(object, plainRow, { queue: OTHER_QUEUE }, member(plain, REP.name));
          const holderOut = await updateById(object, holderRow, { queue: OTHER_QUEUE }, holder());
          expect(plainOut.kind).toBe('refused');
          expect(holderOut).toEqual(plainOut);
        });

        it(`${object}: by filter, ${basis}, moved to another queue, no transfer grant: the queue stays for both`, async () => {
          const plainRow = await basisRow(object, basis, plain);
          const holderRow = await basisRow(object, basis, MODIFY_ALL);
          // The member is refused at the object's transfer grant; the holder's
          // filter write matches no row it may move, as a filter matching
          // nothing answers.
          expect(await updateByFilter(object, plainRow, { queue: OTHER_QUEUE }, member(plain, REP.name)))
            .toEqual({ kind: 'refused', code: 'PERMISSION_DENIED', status: 403 });
          expect(await updateByFilter(object, holderRow, { queue: OTHER_QUEUE }, holder())).toEqual({ kind: 'landed' });
          expect(await queueOf(object, plainRow)).not.toBe(OTHER_QUEUE);
          expect(await queueOf(object, holderRow)).not.toBe(OTHER_QUEUE);
        });

        it(`${object}: by id, ${basis}, owner to someone else, with an explicit transfer grant: admitted for both`, async () => {
          const plainRow = await basisRow(object, basis, plain);
          const holderRow = await basisRow(object, basis, MODIFY_ALL);
          expect(await updateById(object, plainRow, { owner_id: OWNER }, member(plain, REP_TRANSFER.name))).toEqual({ kind: 'landed' });
          expect(await updateById(object, holderRow, { owner_id: OWNER }, member(MODIFY_ALL, ADMIN_TRANSFER.name))).toEqual({ kind: 'landed' });
          expect(await ownerOf(object, holderRow)).toBe(OWNER);
        });

        it(`${object}: by filter, ${basis}, owner to someone else: unchanged without a transfer grant, moved with one, for both`, async () => {
          const plainRow = await basisRow(object, basis, plain);
          const holderRow = await basisRow(object, basis, MODIFY_ALL);
          await updateByFilter(object, plainRow, { owner_id: OWNER }, member(plain, REP.name));
          await updateByFilter(object, holderRow, { owner_id: OWNER }, holder());
          expect(await ownerOf(object, plainRow)).not.toBe(OWNER);
          expect(await ownerOf(object, holderRow)).not.toBe(OWNER);
          const grantedPlain = await basisRow(object, basis, plain);
          const grantedHolder = await basisRow(object, basis, MODIFY_ALL);
          expect(await updateByFilter(object, grantedPlain, { owner_id: OWNER }, member(plain, REP_TRANSFER.name))).toEqual({ kind: 'landed' });
          expect(await updateByFilter(object, grantedHolder, { owner_id: OWNER }, member(MODIFY_ALL, ADMIN_TRANSFER.name))).toEqual({ kind: 'landed' });
          expect(await ownerOf(object, grantedPlain)).toBe(OWNER);
          expect(await ownerOf(object, grantedHolder)).toBe(OWNER);
        });
      }
    }
  });

  // A row the authored policy admits anyway keeps the answer it had: an
  // `edit` share or the queue beside it takes nothing from the holder, whose
  // Modify All still moves its owner or queue there, by id and by filter.
  describe('a row the policy admits anyway, with an edit share or in the queue beside it: the holder moves it as before', () => {
    for (const object of OWNED) {
      for (const basis of ['edit share', 'queue'] as const) {
        for (const [how, write] of [['by id', updateById], ['by filter', updateByFilter]] as const) {
          const closedRow = async () => {
            if (basis === 'queue') return seed(object, null, STRANGER, { stage: 'closed', queue: QUEUE });
            const id = await seed(object, STRANGER, STRANGER, { stage: 'closed' });
            await share(object, id, MODIFY_ALL, 'edit');
            return id;
          };
          it(`${object}: ${how}, ${basis}, owner to someone else: landed`, async () => {
            const id = await closedRow();
            expect(await write(object, id, { owner_id: OWNER }, holder())).toEqual({ kind: 'landed' });
            expect(await ownerOf(object, id)).toBe(OWNER);
          });
          it(`${object}: ${how}, ${basis}, moved to another queue: landed`, async () => {
            const id = await closedRow();
            expect(await write(object, id, { queue: OTHER_QUEUE }, holder())).toEqual({ kind: 'landed' });
            expect(await queueOf(object, id)).toBe(OTHER_QUEUE);
          });
        }
      }
    }
  });

  // A row the policy admits anyway, with a share or the queue beside it: an
  // owner change made with the transfer the bit implies is judged by the
  // holder's own composition, the policy's check on the saved row included.
  describe('a row the policy admits anyway, with an edit share or in the queue beside it: an owner change that leaves the policy is refused', () => {
    for (const object of OWNED) {
      for (const basis of ['edit share', 'queue'] as const) {
        for (const [how, write] of [['by id', updateById], ['by filter', updateByFilter]] as const) {
          it(`${object}: ${how}, ${basis}: refused, the row unchanged`, async () => {
            const id = basis === 'queue'
              ? await seed(object, null, STRANGER, { stage: 'closed', queue: QUEUE })
              : await seed(object, STRANGER, STRANGER, { stage: 'closed' });
            if (basis === 'edit share') await share(object, id, MODIFY_ALL, 'edit');
            const before = await ownerOf(object, id);
            expect((await write(object, id, { owner_id: OWNER, stage: 'archived' }, holder())).kind).toBe('refused');
            expect(await ownerOf(object, id)).toBe(before);
            expect(await stageOf(object, id)).toBe('closed');
          });
        }
      }
    }
  });

  // [#44086] Moving a record to another company asks for the transfer grant, so a
  // company move is judged like a change of owner on every row above.
  describe('a company move is judged like a change of owner', () => {
    const [EAST, SOUTH] = COMPANIES;
    const move = (object: string, id: string, context: unknown, more: Record<string, unknown> = {}) =>
      outcomeOf(ql.update(object, { owning_company_id: SOUTH, ...more }, {
        where: { id }, context, strictReadonlyWrites: true, [MOVE_OWNING_COMPANY]: true,
      } as never));
    const companyOf = async (object: string, id: string) =>
      ((await ql.findOne(object, { where: { id }, context: SYSTEM } as never)) as { owning_company_id?: unknown } | null)?.owning_company_id;
    /** The row, in {@link EAST}. */
    const inEast = async (object: string, id: string) => {
      await ql.update(object, { owning_company_id: EAST }, { where: { id }, context: SYSTEM } as never);
      expect(await companyOf(object, id)).toBe(EAST);
      return id;
    };

    for (const object of OWNED) {
      for (const [basis, plain] of [['edit share', EDITOR], ['queue', QUEUER]] as const) {
        it(`${object}: ${basis} alone, no transfer grant: the same refusal for the member and the holder`, async () => {
          const plainRow = await inEast(object, await basisRow(object, basis, plain));
          const holderRow = await inEast(object, await basisRow(object, basis, MODIFY_ALL));
          const plainOut = await move(object, plainRow, member(plain, REP.name));
          expect(plainOut).toEqual({ kind: 'refused', code: 'PERMISSION_DENIED', status: 403 });
          expect(await move(object, holderRow, holder())).toEqual(plainOut);
          expect(await companyOf(object, holderRow)).toBe(EAST);
        });

        it(`${object}: ${basis} alone, with an explicit transfer grant: landed for both`, async () => {
          for (const [who, set] of [[plain, REP_TRANSFER], [MODIFY_ALL, ADMIN_TRANSFER]] as const) {
            const id = await inEast(object, await basisRow(object, basis, who));
            expect(await move(object, id, member(who, set.name))).toEqual({ kind: 'landed' });
            expect(await companyOf(object, id)).toBe(SOUTH);
          }
        });

        it(`${object}: ${basis} beside a policy that admits the row: the holder moves it, unless the new image leaves the policy`, async () => {
          const closedRow = async () => {
            const id = basis === 'queue'
              ? await seed(object, null, STRANGER, { stage: 'closed', queue: QUEUE })
              : await seed(object, STRANGER, STRANGER, { stage: 'closed' });
            if (basis === 'edit share') await share(object, id, MODIFY_ALL, 'edit');
            return inEast(object, id);
          };
          const moved = await closedRow();
          expect(await move(object, moved, holder())).toEqual({ kind: 'landed' });
          expect(await companyOf(object, moved)).toBe(SOUTH);
          const left = await closedRow();
          expect((await move(object, left, holder(), { stage: 'archived' })).kind).toBe('refused');
          expect([await companyOf(object, left), await stageOf(object, left)]).toEqual([EAST, 'closed']);
        });
      }

      it(`${object}: a row the holder owns moves under the transfer the bit implies`, async () => {
        const id = await inEast(object, await seed(object, MODIFY_ALL, CREATOR));
        expect(await move(object, id, holder())).toEqual({ kind: 'landed' });
        expect(await companyOf(object, id)).toBe(SOUTH);
      });
    }
  });

  // The write depth another set declares is not read for the holder here:
  // it is asked at `own` (an under-grant, the composition as it stood), where
  // the same depth admits a member without the bit.
  describe('a holder\'s write depth from another set reaches no row beside the policy', () => {
    const ctxOf = (userId: string, sets: string[]) => ({ userId, tenantId: ORG, positions: ['org_member'], permissions: sets });
    for (const [userId, depthSet, label] of [[MANAGER, LEAD, 'own_and_reports'], [ORG_DEPTH, WIDE, 'org']] as const) {
      it(`depth ${label}: the member is admitted, the holder is refused by id and leaves the row by filter`, async () => {
        const plainRow = await seed(SECRET, OWNER, OWNER);
        expect(await updateById(SECRET, plainRow, { name: 'by member' }, ctxOf(userId, [depthSet.name]))).toEqual({ kind: 'landed' });
        const byId = await seed(SECRET, OWNER, OWNER);
        const byFilter = await seed(SECRET, OWNER, OWNER);
        expect(await updateById(SECRET, byId, { name: 'by holder' }, ctxOf(userId, [ADMIN.name, depthSet.name])))
          .toEqual({ kind: 'refused', code: 'PERMISSION_DENIED', status: 403 });
        await updateByFilter(SECRET, byFilter, { name: 'by holder' }, ctxOf(userId, [ADMIN.name, depthSet.name]));
        expect(await nameOf(SECRET, byId)).toBe(byId);
        expect(await nameOf(SECRET, byFilter)).toBe(byFilter);
      });
    }
  });

  // A delegated write made for a holder gains nothing from the holder's
  // `edit` share: it gets the answer the same write made for a member with
  // that share gets.
  it('a delegated write made for a holder with an edit share gets the answer one made for a member with it gets', async () => {
    const grant = (id: string, userId: string, set: string) =>
      (ql as unknown as { getDriver(o: string): { create(o: string, r: unknown): Promise<unknown> } })
        .getDriver('sys_user_permission_set')
        .create('sys_user_permission_set', { id, user_id: userId, permission_set: set, organization_id: ORG })
        .catch(() => undefined);
    await grant('ups_mah_holder', MODIFY_ALL, ADMIN.name);
    await grant('ups_mah_editor', EDITOR, REP.name);
    const outcomes: Outcome[] = [];
    for (const delegator of [EDITOR, MODIFY_ALL]) {
      const context = { ...member(ORG_DEPTH, WIDE.name), onBehalfOf: { userId: delegator } };
      const byId = await basisRow(SECRET, 'edit share', delegator);
      const byFilter = await basisRow(SECRET, 'edit share', delegator);
      outcomes.push(await updateById(SECRET, byId, { name: 'delegated' }, context));
      await updateByFilter(SECRET, byFilter, { name: 'delegated' }, context);
      expect(await nameOf(SECRET, byId), `for ${delegator}: the row stays`).toBe(byId);
      expect(await nameOf(SECRET, byFilter), `for ${delegator}: the row stays`).toBe(byFilter);
    }
    expect(outcomes[1]).toEqual(outcomes[0]);
    expect(outcomes[1].kind).toBe('refused');
  });

  // A `controlled_by_parent` detail is written by whoever may edit its master
  // (ADR-0055): an `edit` share on the master or the master's queue lets the
  // holder write its details exactly as it lets a member with that share.
  describe('a controlled_by_parent detail: the holder writes it as a member with the same basis on the master', () => {
    const BASES = [
      ['edit share', EDITOR, 'landed'],
      ['queue', QUEUER, 'landed'],
      ['read share', READER, 'refused'],
      ['none', CREATOR, 'refused'],
    ] as const;
    const detailOf = async (basis: (typeof BASES)[number][0], recipient: string) => {
      const master = await basisRow(SECRET, basis, recipient);
      const line = `line_${++seq}`;
      await ql.insert(LINE, { id: line, name: line, master }, SYS);
      return { master, line };
    };
    for (const [basis, plain, expected] of BASES) {
      const actors = [['the member', plain, () => member(plain, REP.name)], ['the holder', MODIFY_ALL, holder]] as const;
      for (const [who, recipient, ctx] of actors) {
        it(`${basis} on the master, ${who}: insert, one row and a batch: ${expected}`, async () => {
          const { master } = await detailOf(basis, recipient);
          const one = `line_${++seq}`;
          const two = `line_${++seq}`;
          expect((await outcomeOf(ql.insert(LINE, { id: one, name: one, master }, { context: ctx() } as never))).kind).toBe(expected);
          expect((await outcomeOf(ql.insert(LINE, [{ id: two, name: two, master }], { context: ctx() } as never))).kind).toBe(expected);
          expect(await exists(LINE, one)).toBe(expected === 'landed');
          expect(await exists(LINE, two)).toBe(expected === 'landed');
        });
        for (const [how, write] of [['by id', updateById], ['by filter', updateByFilter]] as const) {
          it(`${basis} on the master, ${who}: update ${how}: ${expected}`, async () => {
            const { line } = await detailOf(basis, recipient);
            const out = await write(LINE, line, { name: 'written' }, ctx());
            if (how === 'by id' || expected === 'landed') expect(out.kind).toBe(expected);
            expect(await nameOf(LINE, line)).toBe(expected === 'landed' ? 'written' : line);
          });
        }
        for (const [how, del] of [['by id', deleteById], ['by filter', deleteByFilter]] as const) {
          it(`${basis} on the master, ${who}: delete ${how}: ${expected}`, async () => {
            const { line } = await detailOf(basis, recipient);
            const out = await del(LINE, line, ctx());
            if (how === 'by id' || expected === 'landed') expect(out.kind).toBe(expected);
            expect(await exists(LINE, line)).toBe(expected !== 'landed');
          });
        }
        it(`${basis} on the master, ${who}: security/explain answers ${expected === 'landed'} for edit`, async () => {
          const { line } = await detailOf(basis, recipient);
          expect(await explainOf(LINE, 'update', line, ctx())).toBe(expected === 'landed');
        });
      }
    }
  });

  // A delegated write of a detail, made for a holder with an `edit` share on
  // the master, gains nothing through the master gate: it gets the answer
  // the same write made for a member with that share gets.
  it('a delegated detail write made for a holder with an edit share on the master gets the answer one made for a member with it gets', async () => {
    const grant = (id: string, userId: string, set: string) =>
      (ql as unknown as { getDriver(o: string): { create(o: string, r: unknown): Promise<unknown> } })
        .getDriver('sys_user_permission_set')
        .create('sys_user_permission_set', { id, user_id: userId, permission_set: set, organization_id: ORG })
        .catch(() => undefined);
    await grant('ups_mah_holder', MODIFY_ALL, ADMIN.name);
    await grant('ups_mah_editor', EDITOR, REP.name);
    const answers: Outcome[][] = [];
    for (const delegator of [EDITOR, MODIFY_ALL]) {
      const master = await basisRow(SECRET, 'edit share', delegator);
      const line = `line_${++seq}`;
      await ql.insert(LINE, { id: line, name: line, master }, SYS);
      const context = { ...member(ORG_DEPTH, WIDE.name), onBehalfOf: { userId: delegator } };
      const inserted = `line_${++seq}`;
      answers.push([
        await updateById(LINE, line, { name: 'delegated' }, context),
        await outcomeOf(ql.insert(LINE, { id: inserted, name: inserted, master }, { context } as never)),
        await deleteById(LINE, line, context),
      ]);
      expect(await nameOf(LINE, line), `for ${delegator}: the detail stays`).toBe(line);
      expect(await exists(LINE, inserted), `for ${delegator}: nothing inserted`).toBe(false);
    }
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[1].every((a) => a.kind === 'refused')).toBe(true);
  });

  it('by filter, one predicate update: the shared row, the queued row and the owned row move, a row with no basis stays', async () => {
    for (const object of OWNED) {
      const shared = await basisRow(object, 'edit share', MODIFY_ALL);
      const queued = await basisRow(object, 'queue', MODIFY_ALL);
      const owned = await seed(object, MODIFY_ALL, CREATOR);
      const none = await basisRow(object, 'none', MODIFY_ALL);
      const out = await outcomeOf(ql.update(object, { name: 'bulk' }, {
        where: { id: { $in: [shared, queued, owned, none] } }, multi: true, context: holder(),
      } as never));
      expect(out).toEqual({ kind: 'landed' });
      expect(await nameOf(object, shared), `${object}: the shared row`).toBe('bulk');
      expect(await nameOf(object, queued), `${object}: the queued row`).toBe('bulk');
      expect(await nameOf(object, owned), `${object}: the owned row`).toBe('bulk');
      expect(await nameOf(object, none), `${object}: the row with no basis`).toBe(none);
    }
  });

  // Delete has no share or queue basis for anyone (ADR-0111 D3, ADR-0142 D3):
  // the holder gets exactly what the plain member gets, by id and by filter.
  for (const [how, del] of [['by id', deleteById], ['by filter', deleteByFilter]] as const) {
    describe(`delete ${how} (parity): an edit share or the queue admits no delete, holder or not`, () => {
      const DELETE_POLICY_OBJECT = SECRET;
      for (const [basis, plain] of [['edit share', EDITOR], ['queue', QUEUER]] as const) {
        it(`the plain member admitted by the ${basis} is refused the delete`, async () => {
          const id = await basisRow(DELETE_POLICY_OBJECT, basis, plain);
          const out = await del(DELETE_POLICY_OBJECT, id, member(plain, REP.name));
          if (how === 'by id') expect(out.kind).toBe('refused');
          expect(await exists(DELETE_POLICY_OBJECT, id)).toBe(true);
        });

        it(`the Modify All holder admitted by the ${basis} is refused the delete too, and security/explain says so first`, async () => {
          const id = await basisRow(DELETE_POLICY_OBJECT, basis, MODIFY_ALL);
          expect(await explainOf(DELETE_POLICY_OBJECT, 'delete', id, holder())).toBe(false);
          const out = await del(DELETE_POLICY_OBJECT, id, holder());
          if (how === 'by id') expect(out.kind).toBe('refused');
          expect(await exists(DELETE_POLICY_OBJECT, id)).toBe(true);
        });
      }

      it('[integrity] the authored delete policy is in play: the holder deletes a closed row of someone else, and its own open row', async () => {
        const closed = await seed(DELETE_POLICY_OBJECT, STRANGER, STRANGER, { stage: 'closed' });
        expect(await del(DELETE_POLICY_OBJECT, closed, holder())).toEqual({ kind: 'landed' });
        expect(await exists(DELETE_POLICY_OBJECT, closed)).toBe(false);
        const own = await seed(DELETE_POLICY_OBJECT, MODIFY_ALL, CREATOR);
        expect(await del(DELETE_POLICY_OBJECT, own, holder())).toEqual({ kind: 'landed' });
        expect(await exists(DELETE_POLICY_OBJECT, own)).toBe(false);
      });
    });
  }
});
