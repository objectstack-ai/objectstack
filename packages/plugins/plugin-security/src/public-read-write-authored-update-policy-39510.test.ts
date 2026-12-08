// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An app-authored UPDATE row policy on a `public_read_write` object, read
 * beside ruling of record 7403479935 (route B): on such an object the sharing
 * model's own edit grant ("every member may edit") is a term beside the
 * authored update policy, so the policy only widens. A member's update is
 * admitted exactly as on the same object without the rule; the rule still
 * bounds an external principal, for whom every object is owner-only and the
 * rule is a real grant.
 *
 * Before this file the platform floor yielded to the open model (#8023) and the
 * authored policy was then the only term left, so it refused every member on
 * every row it did not match: the owner who created the row, a plain member
 * and a Modify All holder alike, and no member could move a draft out of the
 * policy's reach.
 *
 * What the open model gives a member is kept whole, including its one bound:
 * a member whose `select` policies narrow what it reads still writes only what
 * it can read (#7665), by id and by predicate.
 *
 * One real stack: an `ObjectKernel` with `ObjectQLPlugin` over better-sqlite3,
 * the real `SecurityPlugin` (the real `member_default` floor) and the real
 * `SharingServicePlugin`. The authored policy admits a `draft` row; every
 * probed row is `published` unless a case says otherwise.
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

const ORG = 'org_prwu';
/** Owns and created the probed rows. */
const AUTHOR = 'usr_prwu_author';
/** Owns rows it did not create. */
const OWNER = 'usr_prwu_owner';
/** Created rows it no longer owns. */
const CREATOR = 'usr_prwu_creator';
/** Neither owns nor created the probed rows. */
const MEMBER = 'usr_prwu_member';
/** Holds Modify All on the probed objects. */
const MODIFY_ALL = 'usr_prwu_modify_all';
/** Reads only `east` rows (a `select` policy narrows it). */
const NARROW = 'usr_prwu_narrow';
/** An external principal (`org_external`). */
const EXTERNAL = 'usr_prwu_external';
const USERS = [AUTHOR, OWNER, CREATOR, MEMBER, MODIFY_ALL, NARROW, EXTERNAL];

/** `public_read_write`, owner column. */
const ARTICLE = 'qa_prwu_article';
/** `public_read_write`, and the authored policy declares a `check` beside its `using`. */
const GUARDED = 'qa_prwu_guarded';
/** `public_read`: the same rule on an owner-edits model (ruling 7403226966's object). */
const NOTICE = 'qa_prwu_notice';

const CRUD = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } as const;
/** The authored rule: anyone may edit a draft. */
const DRAFT_EDITABLE = [ARTICLE, NOTICE].map((object) => ({
  name: `${object}_draft_editable`,
  object,
  operation: 'update' as const,
  using: "stage == 'draft'",
}));
const GUARDED_POLICY = {
  name: `${GUARDED}_draft_editable`,
  object: GUARDED,
  operation: 'update' as const,
  using: "stage == 'draft'",
  check: "name != 'forbidden'",
};
/** A read narrowing, on the probed objects. */
const EAST_ONLY = [ARTICLE, NOTICE, GUARDED].map((object) => ({
  name: `${object}_east_only`,
  object,
  operation: 'select' as const,
  using: "region == 'east'",
}));
const setWith = (name: string, extra: Record<string, unknown> = {}, rls: unknown[] = []) =>
  PermissionSetSchema.parse({
    name,
    objects: Object.fromEntries([ARTICLE, NOTICE, GUARDED].map((o) => [o, { ...CRUD, ...extra }])),
    rowLevelSecurity: [...DRAFT_EDITABLE, GUARDED_POLICY, ...rls],
  });
const REP = setWith('qa_prwu_rep');
/** The same object grants and no row policy at all: the object without the rule. */
const BASE = PermissionSetSchema.parse({
  name: 'qa_prwu_base',
  objects: Object.fromEntries([ARTICLE, NOTICE, GUARDED].map((o) => [o, { ...CRUD }])),
});
const ADMIN = setWith('qa_prwu_admin', { viewAllRecords: true, modifyAllRecords: true });
const NARROWED = setWith('qa_prwu_narrowed', {}, EAST_ONLY);
/**
 * The external's grant: a `select` predicate that speaks for the article, so
 * the external reads the `east` rows (ruling of record 6355206139), and the
 * authored update rule beside it.
 */
const PORTAL = setWith('qa_prwu_portal', {}, EAST_ONLY);

const SYSTEM = { isSystem: true, tenantId: ORG } as const;
const SYS = { context: SYSTEM } as never;
const member = (userId: string, set: string) => ({ userId, tenantId: ORG, positions: ['org_member'], permissions: [set] });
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
  region: { type: 'text', label: 'Region' },
});

function fixturePlugin(): Plugin {
  return {
    name: 'test.prwu.fixture',
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.public-read-write-authored-update-policy',
        namespace: 'qa_prwu',
        version: '1.0.0',
        type: 'plugin',
        name: 'an authored update policy on an everyone-edits object',
        objects: [
          SysUser, SysMember, SysOrganization,
          { name: ARTICLE, label: 'Article', sharingModel: 'public_read_write', fields: fields() },
          { name: GUARDED, label: 'Guarded', sharingModel: 'public_read_write', fields: fields() },
          { name: NOTICE, label: 'Notice', sharingModel: 'public_read', fields: fields() },
        ],
      });
    },
  };
}

describe('[ruling 7403479935, B] an authored update policy on a public_read_write object only widens', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let security: Required<Pick<ISecurityService, 'explain' | 'checkAuthoredRowWrite'>>;
  let seq = 0;

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } } as never);
    await kernel.use(sqliteDriverPlugin());
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(fixturePlugin());
    await kernel.use(new SecurityPlugin({
      defaultPermissionSets: [...defaultPermissionSets, REP, ADMIN, NARROWED, BASE, PORTAL],
      fallbackPermissionSet: 'member_default',
    }));
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    security = kernel.getService<Required<Pick<ISecurityService, 'explain' | 'checkAuthoredRowWrite'>>>('security');

    await ql.insert('sys_organization', { id: ORG, name: 'Acme', slug: 'acme' }, SYS);
    for (const userId of USERS) {
      await ql.insert('sys_user', { id: userId, name: userId, email: `${userId}@acme.test`, email_verified: true }, SYS);
      await ql.insert('sys_member', {
        user_id: userId, organization_id: ORG, role: userId === EXTERNAL ? 'external' : 'member',
      }, SYS);
    }
  }, 120_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  const seed = async (
    object: string,
    owner: string | null,
    creator: string | null,
    opts: { stage?: string; region?: string } = {},
  ) => {
    const id = `prwu_${++seq}`;
    await ql.insert(object, {
      id, name: id, stage: opts.stage ?? 'published', region: opts.region ?? 'east', owner_id: owner, created_by: creator,
    }, SYS);
    return id;
  };
  const rowOf = async (object: string, id: string) =>
    (await ql.findOne(object, { where: { id }, context: SYSTEM } as never)) as { name?: string; stage?: string } | null;
  const updateById = (object: string, id: string, data: Record<string, unknown>, context: unknown) =>
    outcomeOf(ql.update(object, data, { where: { id }, context } as never));
  const explainUpdate = async (object: string, id: string, context: unknown) =>
    (await security.explain({ object, operation: 'update', recordId: id }, context as never))?.record?.visible;

  it('[integrity] without the rule a member edits every article: a member holding no authored policy updates a published row', async () => {
    const id = await seed(ARTICLE, AUTHOR, AUTHOR);
    expect(await updateById(ARTICLE, id, { name: 'by baseline' }, member(MEMBER, BASE.name))).toEqual({ kind: 'landed' });
  });

  describe('by id, on a published row the rule does not match: every member updates it, as without the rule', () => {
    for (const [what, who, set, owner, creator] of [
      ['the owner who created it', AUTHOR, REP.name, AUTHOR, AUTHOR],
      ['the owner (not the creator)', OWNER, REP.name, OWNER, AUTHOR],
      ['the creator who no longer owns it', CREATOR, REP.name, AUTHOR, CREATOR],
      ['a member who neither owns nor created it', MEMBER, REP.name, AUTHOR, AUTHOR],
      ['a Modify All holder who neither owns nor created it', MODIFY_ALL, ADMIN.name, AUTHOR, AUTHOR],
    ] as const) {
      it(`${what} updates the row, and security/explain says so first`, async () => {
        const id = await seed(ARTICLE, owner, creator);
        const context = member(who, set);
        expect(await explainUpdate(ARTICLE, id, context), 'explain agrees with the door').toBe(true);
        expect(await updateById(ARTICLE, id, { name: `by ${who}` }, context)).toEqual({ kind: 'landed' });
        expect((await rowOf(ARTICLE, id))?.name).toBe(`by ${who}`);
      });
    }
  });

  it('a member who neither owns nor created a draft publishes it (the stand-in check no longer refuses)', async () => {
    const id = await seed(ARTICLE, AUTHOR, AUTHOR, { stage: 'draft' });
    expect(await updateById(ARTICLE, id, { stage: 'published' }, member(MEMBER, REP.name))).toEqual({ kind: 'landed' });
    expect((await rowOf(ARTICLE, id))?.stage).toBe('published');
  });

  it('a member\'s predicate update reaches the published and the draft row alike', async () => {
    const published = await seed(ARTICLE, AUTHOR, AUTHOR);
    const draft = await seed(ARTICLE, AUTHOR, AUTHOR, { stage: 'draft' });
    const out = await outcomeOf(ql.update(ARTICLE, { name: 'bulk' }, {
      where: { id: { $in: [published, draft] } }, multi: true, context: member(MEMBER, REP.name),
    } as never));
    expect(out).toEqual({ kind: 'landed' });
    expect((await rowOf(ARTICLE, published))?.name).toBe('bulk');
    expect((await rowOf(ARTICLE, draft))?.name).toBe('bulk');
  });

  it('a declared check still bounds a member beside the authored policy', async () => {
    const id = await seed(GUARDED, AUTHOR, AUTHOR);
    expect(await updateById(GUARDED, id, { name: 'fine' }, member(MEMBER, REP.name))).toEqual({ kind: 'landed' });
    expect(await updateById(GUARDED, id, { name: 'forbidden' }, member(MEMBER, REP.name))).toMatchObject({ kind: 'refused' });
    expect((await rowOf(GUARDED, id))?.name).toBe('fine');
  });

  describe('a member narrowed by a select policy still writes only what it reads (#7665)', () => {
    it('by id: a readable published row updates, an unreadable published row is refused', async () => {
      const east = await seed(ARTICLE, AUTHOR, AUTHOR, { region: 'east' });
      const west = await seed(ARTICLE, AUTHOR, AUTHOR, { region: 'west' });
      const context = member(NARROW, NARROWED.name);
      expect(await updateById(ARTICLE, east, { name: 'by narrow' }, context)).toEqual({ kind: 'landed' });
      const out = await updateById(ARTICLE, west, { name: 'by narrow' }, context);
      expect(out.kind).toBe('refused');
      expect([403, 404]).toContain((out as { status?: number }).status);
      expect((await rowOf(ARTICLE, west))?.name).toBe(west);
    });

    it('by predicate: the readable row updates and the unreadable one does not', async () => {
      const east = await seed(ARTICLE, AUTHOR, AUTHOR, { region: 'east' });
      const west = await seed(ARTICLE, AUTHOR, AUTHOR, { region: 'west' });
      await outcomeOf(ql.update(ARTICLE, { name: 'bulk' }, {
        where: { id: { $in: [east, west] } }, multi: true, context: member(NARROW, NARROWED.name),
      } as never));
      expect((await rowOf(ARTICLE, east))?.name).toBe('bulk');
      expect((await rowOf(ARTICLE, west))?.name).toBe(west);
    });
  });

  describe('an external principal is still bounded by the rule (every object is owner-only for it)', () => {
    it('the rule admits a readable draft row to the external, and refuses it a readable published row it does not own', async () => {
      const draft = await seed(ARTICLE, AUTHOR, AUTHOR, { stage: 'draft' });
      expect(await updateById(ARTICLE, draft, { name: 'by external' }, external(EXTERNAL, PORTAL.name))).toEqual({ kind: 'landed' });
      const published = await seed(ARTICLE, AUTHOR, AUTHOR);
      const out = await updateById(ARTICLE, published, { name: 'by external' }, external(EXTERNAL, PORTAL.name));
      expect(out.kind).toBe('refused');
      expect((await rowOf(ARTICLE, published))?.name).toBe(published);
    });
  });

  it('the open model\'s grant is record access, never an authored admission: checkAuthoredRowWrite still reads the rule alone', async () => {
    const published = await seed(ARTICLE, AUTHOR, AUTHOR);
    const draft = await seed(ARTICLE, AUTHOR, AUTHOR, { stage: 'draft' });
    const context = member(MEMBER, REP.name);
    expect(await security.checkAuthoredRowWrite(ARTICLE, published, 'update', context as never)).toBe('abstain');
    expect(await security.checkAuthoredRowWrite(ARTICLE, draft, 'update', context as never)).toBe('admit');
  });

  it('unchanged on an owner-edits model: the same rule on a public_read object refuses a non-owner a published row', async () => {
    const id = await seed(NOTICE, AUTHOR, AUTHOR);
    expect(await updateById(NOTICE, id, { name: 'by member' }, member(MEMBER, REP.name))).toMatchObject({ kind: 'refused', status: 403 });
    expect(await updateById(NOTICE, id, { name: 'by author' }, member(AUTHOR, REP.name))).toEqual({ kind: 'landed' });
  });

  it('delete is untouched: a member who neither owns nor created a row still cannot delete it', async () => {
    const id = await seed(ARTICLE, AUTHOR, AUTHOR);
    expect(await outcomeOf(ql.delete(ARTICLE, { where: { id }, context: member(MEMBER, REP.name) } as never)))
      .toMatchObject({ kind: 'refused' });
    expect(await rowOf(ARTICLE, id)).not.toBeNull();
  });
});
