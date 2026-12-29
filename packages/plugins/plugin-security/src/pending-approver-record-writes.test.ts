// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ruling 6429330267] A step that waits on a person opens their READ of one
// record. A write of the record, of the details controlled by it and of its
// shares answers as it does with no step waiting, for each read and write depth
// and each audience below, except that a write by id says "refused" where it
// said "not found", because the row is one they now read.
//
// Whoever reads the record by another right (owner, share, View All, Modify All)
// keeps every one of these writes, a step waiting on them or not.
//
// The details that ask for READ on their master by declaration are
// `pending-approver-read-admission.test.ts`'s, and so is a share link on each
// sharing model.

import { describe, it, expect, afterEach, vi } from 'vitest';
import { SysBusinessUnit, SysBusinessUnitMember } from '@objectstack/platform-objects/identity';
import { askedByAWrite } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { ShareLinkService, SysRecordShare, SysShareLink } from '@objectstack/plugin-sharing';
import { defaultPermissionSets } from './objects/index.js';
import { DEFAULT_ORGANIZATION_ID } from './default-organization.testkit.js';
import { bootApprovals, closeEngines, grantsOf, outcome, textField, type Harness } from './__tests__/pending-approver.testkit.js';

const SYS = { isSystem: true } as const;
const CASE = 'qa_pd_case';
const NOTICE = 'qa_pd_notice';
/** Its default lets the record's own company read and change it. */
const ORDER = 'qa_pd_order';
const lineOf = (record: string) => `${record}_line`;

afterEach(async () => {
  vi.restoreAllMocks();
  await closeEngines();
});

const CRUD = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, allowTransfer: true } as const;
const NOTHING = { name: 'qa_pd_nothing', label: 'Nothing', objects: { sys_user: { allowRead: true } } };
const setWith = (name: string, record: Record<string, unknown>) => ({
  name, label: name,
  objects: { sys_user: { allowRead: true }, ...Object.fromEntries([CASE, NOTICE, ORDER].flatMap((r) => [[r, { ...CRUD, ...record }], [lineOf(r), CRUD]])) },
});
const EVERY_ROW = setWith('qa_pd_writes_every_row', { readScope: 'own', writeScope: 'org' });
const REPORTS = setWith('qa_pd_writes_reports_rows', { readScope: 'own', writeScope: 'own_and_reports' });
const VIEW_ALL = setWith('qa_pd_view_all', { readScope: 'own', writeScope: 'own_and_reports', viewAllRecords: true });
const MODIFY_ALL = setWith('qa_pd_modify_all', { readScope: 'own', writeScope: 'own', modifyAllRecords: true });
const OWN = setWith('qa_pd_own', { readScope: 'own', writeScope: 'own' });
/** The same, without reading who owns an `ORDER`. */
const OWNER_HIDDEN = { ...setWith('qa_pd_owner_hidden', { readScope: 'own', writeScope: 'own' }), fields: { [`${ORDER}.owner_id`]: { readable: false, editable: true } } };
const COMPANY = setWith('qa_pd_company', { readScope: 'company', writeScope: 'company' });
const COMPANY_WRITE = setWith('qa_pd_company_write', { readScope: 'own', writeScope: 'company' });
/** Row rules on the write verbs. */
const MEMBER = {
  ...setWith('qa_pd_member', {}),
  rowLevelSecurity: ['update', 'delete'].map((operation) => ({ name: `named_${operation}`, object: NOTICE, operation, using: "name != ''" })),
};

const context = (set: { name: string }, extra: Record<string, unknown> = {}) =>
  ({ userId: 'u_approver', positions: [], permissions: [set.name], tenantId: DEFAULT_ORGANIZATION_ID, ...extra });

/** Two companies side by side; the approver is a member of the South. The records of `d_review` are the East's; the others name none, or on `ORDER` the South. */
const [EAST, SOUTH] = ['u_east', 'u_south'];
/** Holds a set with the `company` depth at a post there. */
const atPostIn = (unit: string, set = COMPANY) => context(set, { permissionSetAddresses: [{ packageId: null, name: set.name, posts: [{ position: 'qa_pd_post', unit }] }] });

/** `d_review` and `d_shared` are someone else's, `d_own` is the approver's, and each has a second record; a step waits on both of `waitingOn`. */
const boot = async (waitingOn: readonly string[]) => {
  const h = await bootApprovals({
    permissions: [...defaultPermissionSets, NOTHING, EVERY_ROW, REPORTS, VIEW_ALL, MODIFY_ALL, OWN, OWNER_HIDDEN, COMPANY, COMPANY_WRITE, MEMBER],
    fallbackPermissionSet: NOTHING.name,
    objects: [SysRecordShare, SysShareLink, SysBusinessUnit, SysBusinessUnitMember, ...([[CASE, 'private'], [NOTICE, 'public_read_write'], [ORDER, 'company_read_write']] as const).flatMap(([record, sharingModel]) => [
      { name: record, label: record, sharingModel, publicSharing: { enabled: true }, fields: { name: textField('name') } },
      {
        name: lineOf(record), label: lineOf(record), sharingModel: 'controlled_by_parent',
        fields: {
          name: textField('name'),
          record: { name: 'record', type: 'master_detail', reference: record, required: true },
          about: { name: 'about', type: 'lookup', reference: record },
        },
      },
    ])],
    seed: async (engine) => {
      const put = (object: string, row: Record<string, unknown>) =>
        engine.insert(object, { owner_id: 'u_submitter', organization_id: DEFAULT_ORGANIZATION_ID, name: String(row.id), ...row }, { context: SYS });
      for (const id of [EAST, SOUTH]) await engine.insert('sys_business_unit', { id, name: id, kind: 'company', active: true, organization_id: DEFAULT_ORGANIZATION_ID }, { context: SYS });
      await engine.insert('sys_business_unit_member', { user_id: 'u_approver', business_unit_id: SOUTH, organization_id: DEFAULT_ORGANIZATION_ID }, { context: SYS });
      for (const record of [CASE, NOTICE, ORDER]) {
        for (const key of ['review', 'own', 'shared']) {
          for (const id of [`d_${key}`, `d_${key}_2`]) await put(record, { id, owner_id: key === 'own' ? 'u_approver' : 'u_submitter', owning_company_id: key === 'review' ? EAST : record === ORDER ? SOUTH : null });
          for (const n of [1, 2]) await put(lineOf(record), { id: `l_${key}_${n}`, record: `d_${key}` });
        }
      }
      for (const [id, record_id, recipient_id] of [['s_read', 'd_shared', 'u_approver'], ['s_read_2', 'd_shared_2', 'u_approver'], ['s_standing', 'd_review', 'u_other'], ['s_standing_own', 'd_own', 'u_other']]) {
        await engine.insert('sys_record_share', {
          id, object_name: CASE, record_id, recipient_type: 'user', recipient_id, access_level: 'read', source: 'manual', organization_id: DEFAULT_ORGANIZATION_ID,
        }, { context: SYS });
      }
    },
    hierarchyResolver: () => ({
      resolveOwnerIds: async (scope: { userId: string }, depth: string) => (depth === 'own_and_reports' ? [scope.userId, 'u_submitter'] : [scope.userId]),
    }) as never,
  });
  for (const record of [CASE, NOTICE, ORDER]) h.vouched[record] = grantsOf(waitingOn.flatMap((id) => [id, `${id}_2`]).map((id) => [id, [`req_${id}`]]));
  return h;
};

const stored = async (h: Harness, record: string) => ({
  records: (await h.engine.find(record, { context: SYS })).map((r: any) => `${r.id}=${r.name}/${r.owner_id}`).sort(),
  lines: (await h.engine.find(lineOf(record), { context: SYS })).map((r: any) => `${r.id}=${r.name}/${r.record}`).sort(),
  shares: (await h.engine.find('sys_record_share', { context: SYS })).map((r: any) => `${r.record_id}/${r.recipient_id}`).sort(),
  links: (await h.engine.find('sys_share_link', { context: SYS })).map((r: any) => r.record_id),
});

/** Every write of the record `d_<key>` and of its lines; the last two leave no record. */
const writes = (record: string, key: string, ctx: any): Record<string, (h: Harness) => Promise<unknown>> => {
  const [line, id] = [lineOf(record), `d_${key}`];
  const where = (key: string) => ({ where: { [key]: id }, multi: true, context: ctx }) as any;
  return {
    'edit it': (h) => h.engine.update(record, { id, name: 'x' }, { context: ctx }),
    'edit it by condition': (h) => h.engine.update(record, { name: 'y' }, { ...where('id'), where: { id: { $in: [id] } } }),
    'edit a line': (h) => h.engine.update(line, { id: `l_${key}_1`, name: 'x' }, { context: ctx }),
    'edit the lines by condition': (h) => h.engine.update(line, { name: 'y' }, where('record')),
    'add a line': (h) => h.engine.insert(line, { id: 'l_new', name: 'x', record: id }, { context: ctx }),
    'add lines in one call': (h) => h.engine.insert(line, [{ id: 'l_a', name: 'x', record: id }, { id: 'l_b', name: 'x', record: id }] as any, { context: ctx }),
    'add lines in one call, one of which only mentions it': (h) =>
      h.engine.insert(line, [{ id: 'l_c', name: 'x', record: id }, { id: 'l_d', name: 'x', record: 'd_own', about: id }] as any, { context: ctx }),
    'move a line away': (h) => h.engine.update(line, { id: `l_${key}_2`, record: 'd_own' }, { context: ctx }),
    'move a line under it': (h) => h.engine.update(line, { id: 'l_own_2', record: id }, { context: ctx }),
    'delete a line': (h) => h.engine.delete(line, { where: { id: `l_${key}_1` }, context: ctx }),
    'delete the lines by condition': (h) => h.engine.delete(line, where('record')),
    'take it over': (h) => h.engine.update(record, { id, owner_id: 'u_approver' }, { context: ctx }),
    'delete it by condition': (h) => h.engine.delete(record, { ...where('id'), where: { id: { $in: [`${id}_2`] } } }),
    'delete it': (h) => h.engine.delete(record, { where: { id }, context: ctx }),
  };
};
/** Writes of a row that was theirs to read before the step: they answer the same, not "refused" for "not found". */
const OF_THEIR_OWN_ROW: readonly string[] = ['move a line under it'];

/** What is said of those writes before one is made: explain, a form's "may I edit this row", and the preview of a new line. */
const foretold = async (h: Harness, record: string, key: string, ctx: any) => {
  const answers: Record<string, unknown> = {};
  for (const [object, recordId] of [[record, `d_${key}`], [lineOf(record), `l_${key}_1`]] as const) {
    for (const operation of ['update', 'delete'] as const) {
      const answer = (await h.plugin.explainAccessForCaller({ object, operation, recordId }, ctx)) as any;
      answers[`explain ${operation} ${object}`] = [answer.allowed, answer.record?.visible];
    }
    answers[`edit ${object}`] = (await h.plugin.getRecordFieldAccess(object, recordId, ctx))?.writable ?? false;
  }
  answers['add a line'] = (await h.engine.validate(lineOf(record), { name: 'x', record: `d_${key}` }, { mode: 'insert', context: ctx })).valid;
  return answers;
};

const SCENES = [
  ['private record, read depth own, write depth org', CASE, context(EVERY_ROW)],
  ['private record, read depth own, write depth own_and_reports', CASE, context(REPORTS)],
  ['private record of a company their post is not in', CASE, atPostIn(SOUTH)],
  ['private record of the company their post is in, read depth own, write depth company', CASE, atPostIn(EAST, COMPANY_WRITE)],
  ['company_read_write record of a company they are not in', ORDER, context(OWN)],
  ['public_read_write record, an external member', NOTICE, context(MEMBER, { audience: 'external', posture: 'EXTERNAL' })],
] as const;

describe('a step on a record opens its read, and no write of the record or of its lines', () => {
  for (const [scene, record, ctx] of SCENES) {
    it(`${scene}: each write answers as if no step waited, and nothing lands`, async () => {
      const [waiting, none] = [await boot(['d_review']), await boot([])];
      expect(await waiting.engine.findOne(record, { where: { id: 'd_review' }, context: ctx }), 'the scene: the step opens the read').toMatchObject({ id: 'd_review' });
      expect(await none.engine.findOne(record, { where: { id: 'd_review' }, context: ctx }), 'and nothing else does').toBeNull();
      const said = await foretold(waiting, record, 'review', ctx);
      expect.soft(said, 'said as with no step waiting').toEqual(await foretold(none, record, 'review', ctx));
      expect.soft([said[`explain update ${record}`], said[`edit ${record}`]], 'and what the write door says').toEqual([[true, false], false]);
      const told = (await waiting.plugin.explainAccessForCaller({ object: record, operation: 'update', recordId: 'd_review' }, ctx)) as any;
      expect.soft(told.record.decidedBy, 'the layer that stops it').toBe('sharing');
      expect.soft(JSON.stringify(told.layers), 'a record they read is not called unreadable').not.toContain('cannot read this record');
      const before = await stored(waiting, record);
      for (const [what, write] of Object.entries(writes(record, 'review', ctx))) {
        const [a, b] = [await outcome(() => write(waiting)), await outcome(() => write(none))];
        if (b.status === 404 && !OF_THEIR_OWN_ROW.includes(what)) expect.soft([a.status, a.code], what).toEqual([403, 'PERMISSION_DENIED']);
        else expect.soft(a, what).toEqual(b);
        expect.soft(await stored(waiting, record), `${what}: stored`).toEqual(before);
      }
    });
  }

  for (const [right, key, ctx] of [
    ['they own it', 'own', context(EVERY_ROW)],
    ['it is shared with them', 'shared', context(EVERY_ROW)],
    ['they hold View All', 'review', context(VIEW_ALL)],
    ['they hold Modify All', 'review', context(MODIFY_ALL)],
    ['it is a record of the company their post is in', 'review', atPostIn(EAST)],
  ] as const) {
    it(`who reads the record by another right (${right}) keeps every write, a step waiting on them or not`, async () => {
      const [waiting, none] = [await boot([`d_${key}`]), await boot([])];
      const said = await foretold(waiting, CASE, key, ctx);
      expect(said).toEqual(await foretold(none, CASE, key, ctx));
      expect([said[`explain update ${CASE}`], said[`edit ${CASE}`], said['add a line']]).toEqual([[true, true], true, true]);
      for (const [what, write] of Object.entries(writes(CASE, key, ctx))) {
        const [a, b] = [await outcome(() => write(waiting)), await outcome(() => write(none))];
        expect([a.status, a.code, b.status, b.code], what).toEqual([200, undefined, 200, undefined]);
        expect(await stored(waiting, CASE), `${what}: stored`).toEqual(await stored(none, CASE));
      }
      expect((await stored(waiting, CASE)).records.some((r) => r.startsWith(`d_${key}`)), 'both were deleted').toBe(false);
    });
  }

  it('who reads and changes the record because its default says "own company" keeps that and gets no more, a step waiting on them or not', async () => {
    const ctx = context(OWN);
    const [waiting, none] = [await boot(['d_shared']), await boot([])];
    const said = await foretold(waiting, ORDER, 'shared', ctx);
    expect(said).toEqual(await foretold(none, ORDER, 'shared', ctx));
    expect([said[`explain update ${ORDER}`], said[`edit ${ORDER}`], said['add a line']]).toEqual([[true, true], true, true]);
    const landed: Record<string, boolean> = {};
    for (const [what, write] of Object.entries(writes(ORDER, 'shared', ctx))) {
      const before = await stored(waiting, ORDER);
      const [a, b] = [await outcome(() => write(waiting)), await outcome(() => write(none))];
      expect([a.status, a.code], what).toEqual([b.status, b.code]);
      const after = await stored(waiting, ORDER);
      expect(after, `${what}: stored`).toEqual(await stored(none, ORDER));
      landed[what] = JSON.stringify(after) !== JSON.stringify(before);
    }
    // Neither a change of owner nor a delete is part of the default, and the transfer grant they hold does not make it one.
    expect(Object.keys(landed).filter((what) => !landed[what]).sort()).toEqual(['delete it', 'delete it by condition', 'take it over']);
  });

  it('an owner beside "own company" counts as sent back only where the caller reads it and their row carries it', async () => {
    const { owner_id, ...without } = { id: 'd_shared', name: 'd_shared', owner_id: 'u_submitter', owning_company_id: SOUTH, organization_id: DEFAULT_ORGANIZATION_ID };
    const saves = async (set: { name: string }, row: Record<string, unknown>, sent: string | null) => {
      const h = await boot([]);
      vi.spyOn(h.plugin as any, 'getCallerPreImage').mockResolvedValue(row);
      const { code } = await outcome(() => h.engine.update(ORDER, { id: 'd_shared', name: 'x', owner_id: sent }, { context: context(set) }));
      expect((await stored(h, ORDER)).records, String(code)).toContain(`d_shared=${code === undefined ? 'x' : 'd_shared'}/u_submitter`);
      return code === undefined;
    };
    expect(await saves(OWN, { ...without, owner_id }, owner_id), 'CONTROL: read, and carried').toBe(true);
    expect(await saves(OWNER_HIDDEN, { ...without, owner_id }, owner_id), 'carried, and not read').toBe(false);
    expect(await saves(OWN, without, null), 'read, and not carried').toBe(false);
  });
});

describe('a step on a record opens its read, and no change of its shares and links', () => {
  const shareWrites = (key: string, standing: string, ctx: any): Record<string, (h: Harness) => Promise<unknown>> => ({
    'share it': (h) => h.sharing.grant({ object: CASE, recordId: `d_${key}`, recipientType: 'user', recipientId: 'u_approver', accessLevel: 'edit' }, ctx),
    'take a share away': (h) => h.sharing.revoke(standing, ctx),
    'make a link to it': (h) => new ShareLinkService({ engine: h.engine as any }).createLink({ object: CASE, recordId: `d_${key}` }, ctx),
  });
  /** The code a share door leads its message with. */
  const answer = async (run: () => Promise<unknown>) => {
    try { await run(); return 'done'; } catch (e) { return String((e as Error).message).split(':')[0]; }
  };

  for (const [scene, ctx] of [
    ['write depth own_and_reports', context(REPORTS)],
    ['of a company their post is not in', atPostIn(SOUTH)],
    ['of the company their post is in, read depth own, write depth company', atPostIn(EAST, COMPANY_WRITE)],
  ] as const) it(`private record, ${scene}: its shares and links change as if no step waited`, async () => {
    const [waiting, none] = [await boot(['d_review']), await boot([])];
    const before = await stored(waiting, CASE);
    for (const [what, write] of Object.entries(shareWrites('review', 's_standing', ctx))) {
      const [a, b] = [await answer(() => write(waiting)), await answer(() => write(none))];
      if (what === 'make a link to it') expect.soft([a, b], what).toEqual(Array(2).fill(`Not permitted to share ${CASE}/d_review`));
      else expect.soft([a, b], what).toEqual(['PERMISSION_DENIED', 'NOT_FOUND']);
      expect.soft(await stored(waiting, CASE), `${what}: stored`).toEqual(before);
    }
  });

  it('who reads it by another right shares it, unshares it and makes a link to it, a step waiting on them or not', async () => {
    for (const [right, key, standing, ctx] of [
      ['their own', 'own', 's_standing_own', context(REPORTS)],
      ['View All', 'review', 's_standing', context(VIEW_ALL)],
      ['company', 'review', 's_standing', atPostIn(EAST)],
    ] as const) {
      const [waiting, none] = [await boot([`d_${key}`]), await boot([])];
      for (const [what, write] of Object.entries(shareWrites(key, standing, ctx))) {
        expect([await answer(() => write(waiting)), await answer(() => write(none))], `${right}: ${what}`).toEqual(['done', 'done']);
        expect(await stored(waiting, CASE), `${right}: ${what}: stored`).toEqual(await stored(none, CASE));
      }
    }
  });
});

describe('[#46763] what lets the caller read a record: the answer the write doors give, in one word', () => {
  /** Every read that reaches the database while `run` runs. */
  const reads = async <T,>(run: () => Promise<T>) => {
    const spies = (['find', 'findOne', 'count', 'aggregate', 'execute'] as const)
      .filter((verb) => typeof (SqlDriver.prototype as any)[verb] === 'function')
      .map((verb) => vi.spyOn(SqlDriver.prototype as any, verb));
    const value = await run();
    const asked = spies.reduce((sum, spy) => sum + spy.mock.calls.length, 0);
    spies.forEach((spy) => spy.mockRestore());
    return { value, asked };
  };

  for (const [scene, record, ctx] of SCENES) {
    it(`${scene}: only the step, for the record and for its line`, async () => {
      const h = await boot(['d_review']);
      expect(await h.security.getRecordReadBasis(record, 'd_review', ctx)).toBe('approval_step');
      expect(await h.security.getRecordReadBasis(lineOf(record), 'l_review_1', ctx)).toBe('approval_step');
      expect(await h.security.getRecordReadBasis(record, 'd_own', ctx), 'another record, which is theirs').toBe('own');
    });
  }

  it('an approver whose sets grant neither the object nor its line: only the step, for both', async () => {
    const h = await boot(['d_review']);
    expect(await h.security.getRecordReadBasis(CASE, 'd_review', context(NOTHING))).toBe('approval_step');
    expect(await h.security.getRecordReadBasis(lineOf(CASE), 'l_review_1', context(NOTHING))).toBe('approval_step');
  });

  for (const [right, key, ctx] of [
    ['they own it', 'own', context(EVERY_ROW)],
    ['it is shared with them', 'shared', context(EVERY_ROW)],
    ['they hold View All', 'review', context(VIEW_ALL)],
    ['it is a record of the company their post is in', 'review', atPostIn(EAST)],
  ] as const) {
    it(`a step waits on them and ${right}: a right of their own`, async () => {
      const h = await boot([`d_${key}`]);
      expect(await h.security.getRecordReadBasis(CASE, `d_${key}`, ctx)).toBe('own');
      expect(await h.security.getRecordReadBasis(lineOf(CASE), `l_${key}_1`, ctx)).toBe('own');
    });
  }

  it('reads nothing for a caller no step waits on, or for a record none waits on, and one row where one does', async () => {
    const [waiting, none] = [await boot(['d_review']), await boot([])];
    const ctx = context(EVERY_ROW);
    await none.security.getRecordReadBasis(CASE, 'd_own', ctx); // what a first call of the plugin itself loads
    await waiting.security.getRecordReadBasis(CASE, 'd_own', ctx);
    for (const [what, h, object, id] of [
      ['no step waits on them', none, CASE, 'd_own'],
      ['no step waits on them, a line', none, lineOf(CASE), 'l_own_1'],
      ['a step waits on another record', waiting, CASE, 'd_own'],
    ] as const) {
      expect(await reads(() => h.security.getRecordReadBasis(object, id, ctx)), what).toEqual({ value: 'own', asked: 0 });
    }
    const alone = await reads(() => askedByAWrite(() => waiting.engine.findOne(CASE, { where: { id: 'd_review' }, context: ctx })));
    expect(alone.asked, 'the scene: a read by id reaches the database').toBeGreaterThan(0);
    expect(await reads(() => waiting.security.getRecordReadBasis(CASE, 'd_review', ctx))).toEqual({ value: 'approval_step', asked: alone.asked });
  });

  it('a failing database is no answer: it rejects, and is never read as "only the step"', async () => {
    const h = await boot(['d_review']);
    vi.spyOn(h.plugin as any, 'readRowById').mockRejectedValue(new Error('the database is away'));
    await expect(h.security.getRecordReadBasis(CASE, 'd_review', context(EVERY_ROW))).rejects.toThrow('the database is away');
  });
});
