// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45182] A multi-row insert reads the records its rows name in batches
 * (`reference-check-batch.ts`), and every row answers what it answers when it
 * is inserted alone.
 *
 * ## The rig
 *
 * A store-backed driver, and a synthetic read scope shaped like the security
 * and sharing middlewares (as in `engine-unreadable-reference-target.test.ts`):
 * a non-system caller reads only the target rows it owns. Every read of a
 * target object that reaches the engine's middleware is recorded with the ids
 * it names.
 *
 * ## Pins
 *
 *  - the count of reads: 200 rows of one parent, 1,200 rows of as many
 *    parents, and the caller's door ahead of the elevated read;
 *  - the answers, row by row, equal those of one insert per row: missing,
 *    unreadable, banned, one bad member of a multi-valued field, a `tree`
 *    parent, a vouched reference, a flow run's write;
 *  - a read that fails refuses the rows it was asked for, and no other;
 *  CONTROLS: an external target is asked by id, a single-row insert and a
 *  system write read what they read before.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { markFlowWriteReferenceCheck, vouchForReference } from '@objectstack/core';
import { ObjectQL } from './engine.js';
import { DatasourceUnavailableError } from './driver-connect-errors.js';
import { REFERENCE_BATCH_IDS } from './reference-check-batch.js';

const PARENT = 'rcb_order';
const REMOTE = 'rcb_remote';
const USER = 'sys_user';
const LINE = 'rcb_line';

const ownerField = { owner_name: { name: 'owner_name', label: 'Owner', type: 'text' } };
const OBJECTS = [
  { name: PARENT, label: 'Order', fields: { name: { name: 'name', label: 'Name', type: 'text' }, ...ownerField } },
  { name: REMOTE, label: 'Remote', external: { remoteName: 'remote' }, fields: { name: { name: 'name', label: 'Name', type: 'text' }, ...ownerField } },
  {
    name: USER,
    label: 'User',
    fields: {
      name: { name: 'name', label: 'Name', type: 'text' },
      banned: { name: 'banned', label: 'Banned', type: 'boolean' },
      ban_expires: { name: 'ban_expires', label: 'Ban expires', type: 'datetime' },
      ...ownerField,
    },
  },
  {
    name: LINE,
    label: 'Line',
    fields: {
      title: { name: 'title', label: 'Title', type: 'text' },
      order: { name: 'order', label: 'Order', type: 'lookup', reference: PARENT },
      orders: { name: 'orders', label: 'Orders', type: 'lookup', reference: PARENT, multiple: true },
      header: { name: 'header', label: 'Header', type: 'master_detail', reference: PARENT },
      remote: { name: 'remote', label: 'Remote', type: 'lookup', reference: REMOTE },
      assignee: { name: 'assignee', label: 'Assignee', type: 'user' },
      above: { name: 'above', label: 'Above', type: 'tree', reference: LINE },
    },
  },
];

function makeStoreDriver() {
  const stores = new Map<string, Map<string, Record<string, any>>>();
  const storeFor = (o: string) => {
    let s = stores.get(o);
    if (!s) { s = new Map(); stores.set(o, s); }
    return s;
  };
  const matches = (row: any, where: any): boolean => {
    if (!where || typeof where !== 'object') return true;
    return Object.entries(where).every(([k, v]: [string, any]) => {
      if (k === '$and') return (v as any[]).every((w) => matches(row, w));
      if (k.startsWith('$')) throw new Error(`store driver: unsupported combinator ${k}`);
      if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
        return Object.entries(v).every(([op, target]) => {
          if (op === '$eq') return row?.[k] === target;
          if (op === '$in') return Array.isArray(target) && target.includes(row?.[k]);
          throw new Error(`store driver: unsupported operator ${op}`);
        });
      }
      return row?.[k] === v;
    });
  };
  // Only the columns a read asks for come back, as from a SQL driver: a check
  // that needs a user's ban has to ask for its columns.
  const project = (row: Record<string, any>, fields: unknown) => (Array.isArray(fields) && fields.length > 0
    ? Object.fromEntries(Object.entries(row).filter(([k]) => fields.includes(k)))
    : { ...row });
  let n = 0;
  const driver: any = {
    name: 'rcb-store', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; },
    async syncSchema() {},
    async find(o: string, ast: any) {
      const hits = Array.from(storeFor(o).values()).filter((r) => matches(r, ast?.where));
      return (typeof ast?.limit === 'number' ? hits.slice(0, ast.limit) : hits).map((r) => project(r, ast?.fields));
    },
    async findOne(o: string, ast: any) {
      for (const r of storeFor(o).values()) if (matches(r, ast?.where)) return project(r, ast?.fields);
      return null;
    },
    async create(o: string, data: Record<string, unknown>) {
      n += 1;
      const id = (data.id as string) ?? `rec_${n}`;
      const row = { ...data, id };
      storeFor(o).set(id, row);
      return { ...row };
    },
    async delete(o: string, id: string) { return storeFor(o).delete(id); },
    async count(o: string, ast: any) {
      return Array.from(storeFor(o).values()).filter((r) => matches(r, ast?.where)).length;
    },
  };
  return { driver, storeFor };
}

/** The ids a read of a target names in its `id` predicate, whatever the scope added beside it. */
function idsOf(where: any): unknown[] {
  const id = where?.id ?? where?.$and?.map((w: any) => w?.id).find((v: unknown) => v !== undefined);
  return id !== null && typeof id === 'object' ? id.$in ?? [id.$eq] : [id];
}

type TargetRead = { object: string; elevated: boolean; ids: unknown[] };

const ALICE = { userId: 'alice' };
const SYSTEM = { isSystem: true, userId: 'alice' };

describe('[#45182] a multi-row insert reads the records its references name in batches', () => {
  let engine: ObjectQL;
  let storeFor: (o: string) => Map<string, Record<string, any>>;
  let reads: TargetRead[];
  /** Set by a test: throw for a read it picks. */
  let failRead: (read: TargetRead) => unknown;

  beforeEach(() => {
    const store = makeStoreDriver();
    storeFor = store.storeFor;
    reads = [];
    failRead = () => undefined;
    engine = new ObjectQL();
    engine.registerDriver(store.driver, true);
    engine.registerApp({ id: 'rcb', name: 'Reference check batch', objects: OBJECTS } as any);
    engine.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
      if ([PARENT, REMOTE, USER].includes(ctx.object) && ['find', 'findOne'].includes(ctx.operation)) {
        const read = { object: ctx.object, elevated: ctx.context?.isSystem === true, ids: idsOf(ctx.ast?.where) };
        reads.push(read);
        const failure = failRead(read);
        if (failure) throw failure;
        if (!read.elevated && ctx.context?.userId) {
          ctx.ast = { ...ctx.ast, where: { $and: [ctx.ast.where, { owner_name: ctx.context.userId }] } };
        }
      }
      await next();
    });
    for (const object of [PARENT, REMOTE, USER]) {
      const rows = storeFor(object);
      rows.set('mine', { id: 'mine', name: 'mine', owner_name: 'alice' });
      rows.set('mine_2', { id: 'mine_2', name: 'mine too', owner_name: 'alice' });
      rows.set('other', { id: 'other', name: 'other', owner_name: 'bob' });
    }
    storeFor(USER).set('banned', { id: 'banned', name: 'Banned', owner_name: 'alice', banned: true });
    storeFor(USER).set('banned_other', { id: 'banned_other', name: 'Banned', owner_name: 'bob', banned: true });
  });

  const insertAll = (rows: Array<Record<string, unknown>>, context: unknown = ALICE) =>
    engine.insert(LINE, rows, { context } as any);

  /** What each row answers: `stored`, or the refusal as a caller reads it. */
  const answerOf = (error: any) => ({
    code: error?.code,
    message: error?.message,
    fields: (error?.fields ?? []).map((f: any) => ({ field: f.field, code: f.code, message: f.message })),
  });
  const together = async (rows: Array<Record<string, unknown>>, context: unknown = ALICE) =>
    (await engine.insertMany(LINE, rows, { context } as any)).map((o) => (o.ok ? 'stored' : answerOf(o.error)));
  const alone = async (rows: Array<Record<string, unknown>>, context: unknown = ALICE) => {
    const answers: unknown[] = [];
    for (const row of rows) {
      answers.push(await engine.insert(LINE, row, { context } as any).then(() => 'stored', answerOf));
    }
    return answers;
  };

  describe('the reads', () => {
    it('200 rows of one parent read it twice: the caller\'s door, then the elevated read', async () => {
      await insertAll(Array.from({ length: 200 }, (_, i) => ({ title: `t${i}`, order: 'mine' })));
      expect(storeFor(LINE).size).toBe(200);
      expect(reads).toEqual([
        { object: PARENT, elevated: false, ids: ['mine'] },
        { object: PARENT, elevated: true, ids: ['mine'] },
      ]);
    });

    it('as many parents as rows are read by two statements per batch of ids, each door first', async () => {
      const count = REFERENCE_BATCH_IDS * 2 + 200;
      for (let i = 0; i < count; i++) storeFor(PARENT).set(`p${i}`, { id: `p${i}`, owner_name: 'alice' });
      await insertAll(Array.from({ length: count }, (_, i) => ({ title: `t${i}`, order: `p${i}` })));
      expect(storeFor(LINE).size).toBe(count);
      expect(reads.map((r) => [r.elevated, r.ids.length])).toEqual([
        [false, 500], [true, 500], [false, 500], [true, 500], [false, 200], [true, 200],
      ]);
    });

    it('two fields and a multi-valued one that name the same object share its reads', async () => {
      await insertAll([{ order: 'mine', header: 'mine_2' }, { orders: ['mine', 'mine_2'] }, { orders: 'mine' }]);
      expect(reads.map((r) => [r.elevated, r.ids])).toEqual([[false, ['mine', 'mine_2']], [true, ['mine', 'mine_2']]]);
    });

    it('the elevated read is asked only for what the caller\'s door returned', async () => {
      const outcomes = await together([{ order: 'mine' }, { order: 'mine_2' }, { order: 'other' }]);
      expect(outcomes.map((o) => o === 'stored')).toEqual([true, true, false]);
      expect(reads.filter((r) => r.elevated).flatMap((r) => r.ids)).not.toContain('other');
    });

    it('control: a single-row insert reads what it read before', async () => {
      await engine.insert(LINE, { order: 'mine' }, { context: ALICE } as any);
      await insertAll([{ order: 'mine' }]);
      const once = [{ object: PARENT, elevated: false, ids: ['mine'] }, { object: PARENT, elevated: true, ids: ['mine'] }];
      expect(reads).toEqual([...once, ...once]);
    });

    it('control: a system write is not checked, so it reads nothing', async () => {
      await insertAll([{ order: 'mine' }, { order: 'nowhere' }], SYSTEM);
      expect(reads).toEqual([]);
    });

    it('control: an external target is asked by id, each found record once', async () => {
      await insertAll([{ remote: 'mine' }, { remote: 'mine_2' }, { remote: 'mine' }]);
      expect(reads.map((r) => [r.object, r.elevated, r.ids])).toEqual([
        [REMOTE, false, ['mine']], [REMOTE, true, ['mine']], [REMOTE, false, ['mine_2']], [REMOTE, true, ['mine_2']],
      ]);
    });
  });

  describe('every row answers what it answers alone', () => {
    const MIXED = [
      { title: 'a', order: 'mine', assignee: 'mine' },
      { title: 'b', order: 'nowhere' },
      { title: 'c', order: 'other' },
      { title: 'd', header: 'mine_2', assignee: 'mine_2' },
      { title: 'e', header: 'other' },
      { title: 'f', orders: ['mine', 'other', 'mine_2'] },
      { title: 'g', orders: ['mine', 'mine_2'] },
      { title: 'h', assignee: 'banned' },
      { title: 'i', assignee: 'banned_other' },
      { title: 'j', assignee: 'nowhere', order: 'nowhere' },
      { title: 'k', order: null, assignee: '' },
      { title: 'l', order: 'mine' },
      { title: 'm', remote: 'other' },
      { title: 'n', above: 'nowhere' },
    ];

    it('a caller: missing, unreadable, banned, one bad member, a tree parent', async () => {
      const single = await alone(MIXED);
      const codes = single.map((a: any) => (a === 'stored' ? a : a.fields.map((f: any) => `${f.field}:${f.code}`).join()));
      expect(codes).toEqual([
        'stored', 'order:reference_not_found', 'order:reference_not_found', 'stored', 'header:reference_not_found',
        'orders:reference_not_found', 'stored', 'assignee:reference_user_banned', 'assignee:reference_not_found',
        'order:reference_not_found,assignee:reference_not_found', 'stored', 'stored', 'remote:reference_not_found',
        'above:reference_not_found',
      ]);
      expect(await together(MIXED)).toEqual(single);
    });

    it('a flow run\'s system write, which reads past the caller\'s door', async () => {
      const flow = markFlowWriteReferenceCheck({ ...SYSTEM });
      const single = await alone(MIXED, flow);
      expect(single.filter((a) => a === 'stored').length).toBeGreaterThan(6);
      expect(await together(MIXED, flow)).toEqual(single);
      expect(reads.every((r) => r.elevated)).toBe(true);
    });

    it('a reference the write vouches for lands, and the same record in another field is refused', async () => {
      const vouched = vouchForReference({ ...ALICE }, { object: LINE, field: 'order', id: 'other' } as any);
      const rows = [{ order: 'other' }, { order: 'mine' }, { order: 'mine_2' }, { header: 'other' }];
      const single = await alone(rows, vouched);
      expect(single.map((a) => a === 'stored')).toEqual([true, true, true, false]);
      expect(await together(rows, vouched)).toEqual(single);
    });

    it('a whole-batch insert is refused for its first bad row, and stores nothing', async () => {
      const refused = await insertAll([{ order: 'mine' }, { order: 'nowhere' }, { header: 'other' }]).then(() => 'stored', answerOf);
      expect(refused).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'order', code: 'reference_not_found' }] });
      expect(storeFor(LINE).size).toBe(0);
    });
  });

  describe('a read that fails', () => {
    const rows = [{ order: 'mine' }, { order: 'mine_2' }, { order: 'mine' }];

    it('a failed batch read refuses nothing: each reference is asked alone', async () => {
      failRead = (read) => (read.ids.length > 1 ? new Error('statement too long') : undefined);
      expect(await together(rows)).toEqual(['stored', 'stored', 'stored']);
    });

    it('a door that fails once refuses the row it was asked for, and no later one', async () => {
      let left = 1;
      failRead = (read) => (read.ids.length > 1 || (!read.elevated && left-- > 0) ? new Error('connection reset') : undefined);
      expect((await together([{ order: 'mine' }, { order: 'mine' }, { order: 'mine_2' }])).map((a) => a === 'stored'))
        .toEqual([false, true, true]);
    });

    it('a declared server fault is the row\'s own answer, as it is alone', async () => {
      failRead = (read) => (read.ids.includes('mine_2') ? new DatasourceUnavailableError('default', PARENT, 'remote') : undefined);
      const single = await alone(rows);
      expect(single[1]).not.toBe('stored');
      expect((single[1] as any).fields).toEqual([]);
      expect(await together(rows)).toEqual(single);
    });
  });
});
