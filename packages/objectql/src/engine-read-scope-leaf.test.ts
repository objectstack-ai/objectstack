// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `ObjectQL#planReadScope` — the caller-run read of a target object, PLANNED,
 * handed back as the `$in` comparand for a column of another object that is
 * not a declared relation (a platform-stamped text pointer such as
 * `sys_comment.record_id`).
 *
 * This suite pins the engine's half with a recording driver, the harness
 * `engine-nested-relation-lowering.test.ts` uses for the same mechanism:
 *
 * - the planned path: the target read reaches its driver call and is
 *   captured, so it never runs; the outer read carries ONE composed leaf over
 *   the target whose scope is that read's final `where`;
 * - the fallback: wherever the planned read is not provably the id read (a
 *   read rule the target applies after its driver call), the answer is the
 *   ids of the target the caller reads, and the call is refused past the cap;
 * - the up-front refusal on a driver without `readableIdsLeaf`, before
 *   anything is planned or read, and `OBJECT_NOT_FOUND` for an unregistered
 *   outer object;
 * - forgery: a JSON copy of the answer in a `where` is refused as a non-list
 *   comparand, and a hand-written `ReadableIds.of(target)` is an ordinary
 *   ADR-0139 leaf, never the planned one.
 *
 * The rows each SQL dialect answers, with the real `sys_comment` gate and the
 * real security layer, are `@objectstack/plugin-security`'s
 * `comment-read-scope-semi-join.integration.test.ts` (SQLite, PostgreSQL).
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { isComposedReadableIds, isReadableIds, ReadableIds } from '@objectstack/spec/data';
import type { EngineQueryOptions, FilterCondition } from '@objectstack/spec/data';
import { ObjectQL } from './engine.js';
import { RELATION_FILTER_ID_CAP } from './relation-filter-lowering.js';

const COMMENT = 'scope_comment';
const ACCOUNT = 'scope_account';

const COMMENT_OBJECT = {
  name: COMMENT,
  label: 'Comment',
  fields: {
    object_name: { name: 'object_name', type: 'text' },
    // A text pointer, NOT a declared relation: the nested-relation form cannot reach it.
    record_id: { name: 'record_id', type: 'text' },
    body: { name: 'body', type: 'text' },
  },
};
const ACCOUNT_OBJECT = {
  name: ACCOUNT,
  label: 'Account',
  fields: { status: { name: 'status', type: 'text' }, region: { name: 'region', type: 'text' } },
};

interface SeenRead { object: string; ast: any }

function makeRecordingDriver(name = 'com.objectstack.driver.sql', supports: Record<string, unknown> = { readableIdsLeaf: true }) {
  const reads: SeenRead[] = [];
  const answers = new Map<string, Array<Record<string, unknown>>>();
  const rowsOf = (o: string) => answers.get(o) ?? [];
  const driver: any = {
    name, version: '0.0.0', supports,
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(o: string, ast: any) { reads.push({ object: o, ast }); return rowsOf(o); },
    async findOne(o: string, ast: any) { reads.push({ object: o, ast }); return rowsOf(o)[0] ?? null; },
    async count(o: string, ast: any) { reads.push({ object: o, ast }); return rowsOf(o).length; },
    async create(_o: string, data: Record<string, unknown>) { return { ...data, id: data.id ?? 'r_1' }; },
    async update(_o: string, id: string, data: Record<string, unknown>) { return { ...data, id }; },
    async updateMany() { return 0; },
    async delete() { return true; },
    async deleteMany() { return 0; },
    async bulkCreate(o: string, batch: Record<string, unknown>[]) { return Promise.all(batch.map((r) => this.create(o, r))); },
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  return { driver, reads, answers };
}

type Thrown = (Error & { code?: string; status?: number }) | null;
const refusalOf = async (p: Promise<unknown>): Promise<Thrown> => p.then(() => null, (e: any) => e);
const envelopeOf = (err: Thrown) => ({ code: err?.code, status: err?.status });
const INVALID_FILTER = { code: 'INVALID_FILTER', status: 400 };

const idRows = (...ids: string[]) => ids.map((id) => ({ id }));

/** `where` with every composed leaf respelled `{ SEMI_JOIN: object, scope }`. */
const normalized = (v: any): any => {
  if (isComposedReadableIds(v)) return { SEMI_JOIN: v.object, scope: normalized(v.scope) };
  if (Array.isArray(v)) return v.map(normalized);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, normalized(x)]));
  return v;
};

async function makeEngine(driverName?: string, supports?: Record<string, unknown>) {
  const rec = makeRecordingDriver(driverName, supports);
  const engine = new ObjectQL();
  engine.registerDriver(rec.driver, true);
  await engine.init();
  engine.registry.registerObject(COMMENT_OBJECT as any, 'test');
  engine.registry.registerObject(ACCOUNT_OBJECT as any, 'test');
  return { engine, rec };
}

/** The comment read's driver input with `record_id` scoped by `scope`. */
async function outerWhereWith(engine: ObjectQL, rec: ReturnType<typeof makeRecordingDriver>, scope: unknown) {
  rec.reads.length = 0;
  await engine.find(COMMENT, { where: { object_name: ACCOUNT, record_id: { $in: scope } } } as EngineQueryOptions);
  const outer = rec.reads.filter((r) => r.object === COMMENT);
  return outer[outer.length - 1]?.ast?.where;
}

describe('ObjectQL#planReadScope — a caller-run read of a target object as one $in comparand', () => {
  let engine: ObjectQL;
  let rec: ReturnType<typeof makeRecordingDriver>;

  beforeEach(async () => {
    ({ engine, rec } = await makeEngine());
  });

  it('the target read is PLANNED, never run: the answer is a branded leaf, and the outer read carries one composed leaf scoped by that read', async () => {
    rec.answers.set(ACCOUNT, idRows('a1', 'a2'));
    const scope = await engine.planReadScope(COMMENT, ACCOUNT, { where: { status: 'open' } });
    // Planned, not executed: the target's driver was never asked.
    expect(rec.reads).toEqual([]);
    expect(isReadableIds(scope)).toBe(true);
    expect((scope as ReadableIds).object).toBe(ACCOUNT);
    const where = await outerWhereWith(engine, rec, scope);
    // One driver call: the comment read. The subquery rides inside it.
    expect(rec.reads).toHaveLength(1);
    expect(normalized(where)).toEqual({ object_name: ACCOUNT, record_id: { $in: { SEMI_JOIN: ACCOUNT, scope: { status: 'open' } } } });
  });

  it('no where: the scope is the target\'s read scope alone; an empty where object likewise', async () => {
    for (const options of [undefined, {}, { where: undefined }]) {
      rec.reads.length = 0;
      const scope = await engine.planReadScope(COMMENT, ACCOUNT, options);
      expect(rec.reads, JSON.stringify(options)).toEqual([]);
      const where = await outerWhereWith(engine, rec, scope);
      expect(isComposedReadableIds(where?.record_id?.$in), JSON.stringify(options)).toBe(true);
      expect(where.record_id.$in.object).toBe(ACCOUNT);
    }
  });

  it('the target read runs as the caller: its middleware sees the caller\'s context, and the scope it injects is in the subquery', async () => {
    const seen: Array<{ object: string; userId: unknown }> = [];
    // A global middleware (not object-keyed) that narrows BEFORE the driver call, as a row-level scope does.
    engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
      seen.push({ object: opCtx.object, userId: opCtx.context?.userId });
      if (opCtx.object === ACCOUNT && opCtx.ast) {
        opCtx.ast.where = opCtx.ast.where ? { $and: [opCtx.ast.where, { region: 'NA' }] } : { region: 'NA' };
      }
      await next();
    });
    const context = { userId: 'u_member' } as any;
    const scope = await engine.planReadScope(COMMENT, ACCOUNT, { where: { status: 'open' }, context });
    expect(seen).toEqual([{ object: ACCOUNT, userId: 'u_member' }]);
    rec.reads.length = 0;
    await engine.find(COMMENT, { where: { record_id: { $in: scope } }, context } as EngineQueryOptions);
    expect(rec.reads).toHaveLength(1);
    expect(normalized(rec.reads[0].ast.where)).toEqual({
      record_id: { $in: { SEMI_JOIN: ACCOUNT, scope: { $and: [{ status: 'open' }, { region: 'NA' }] } } },
    });
  });

  it('a refusal from the target read is the answer: an unregistered target, a bad comparand, an unknown field', async () => {
    expect((await refusalOf(engine.planReadScope(COMMENT, 'scope_missing')))?.code).toBe('OBJECT_NOT_FOUND');
    expect(envelopeOf(await refusalOf(engine.planReadScope(COMMENT, ACCOUNT, { where: { status: { $in: 'open' } } as FilterCondition })))).toEqual(INVALID_FILTER);
    expect(rec.reads).toEqual([]);
  });

  it('an unregistered outer object is OBJECT_NOT_FOUND, before anything is planned or read', async () => {
    const err = await refusalOf(engine.planReadScope('scope_missing', ACCOUNT));
    expect(err?.code).toBe('OBJECT_NOT_FOUND');
    expect(rec.reads).toEqual([]);
  });

  it('a driver without the readableIdsLeaf bit is refused up front: INVALID_FILTER / 400, naming the driver, nothing read', async () => {
    for (const name of ['com.objectstack.driver.mongodb', 'com.objectstack.driver.odata', 'com.objectstack.driver.sql']) {
      for (const supports of [{}, { readableIdsLeaf: false }, { readableIdsLeaf: 'true' }]) {
        const label = `${name} ${JSON.stringify(supports)}`;
        const { engine: e, rec: r } = await makeEngine(name, supports);
        r.answers.set(ACCOUNT, idRows('a1'));
        const err = await refusalOf(e.planReadScope(COMMENT, ACCOUNT, { where: { status: 'open' } }));
        expect(envelopeOf(err), label).toEqual(INVALID_FILTER);
        expect(err?.message, label).toContain(`'${name}'`);
        expect(r.reads, `${label}: nothing read`).toEqual([]);
      }
    }
  });

  it('CONTROL the bit decides, not the name: a driver named MongoDB that declares readableIdsLeaf plans the read', async () => {
    const { engine: e, rec: r } = await makeEngine('com.objectstack.driver.mongodb', { readableIdsLeaf: true });
    const scope = await e.planReadScope(COMMENT, ACCOUNT, { where: { status: 'open' } });
    expect(isReadableIds(scope)).toBe(true);
    expect(r.reads).toEqual([]);
  });

  it('a read rule the target applies after its driver call (an afterFind hook) keeps the id read: the answer is the ids the caller reads', async () => {
    rec.answers.set(ACCOUNT, idRows('a1', 'a2'));
    engine.registerHook('afterFind', async (ctx: any) => {
      ctx.result = (ctx.result as any[]).filter((row) => row.id === 'a1');
    }, { object: ACCOUNT });
    const scope = await engine.planReadScope(COMMENT, ACCOUNT, { where: { status: 'open' } });
    expect(scope).toEqual(['a1']);
    // The id read is the relation lowering's: the target, the condition, `id` only, one past the cap.
    expect(rec.reads).toHaveLength(1);
    expect(rec.reads[0].object).toBe(ACCOUNT);
    expect(rec.reads[0].ast.where).toEqual({ status: 'open' });
    expect(rec.reads[0].ast.limit).toBe(RELATION_FILTER_ID_CAP + 1);
    // It reads as an ordinary list in the outer read.
    expect(await outerWhereWith(engine, rec, scope)).toEqual({ object_name: ACCOUNT, record_id: { $in: ['a1'] } });
  });

  it('an object-keyed middleware on the target keeps the id read, and that middleware runs on it', async () => {
    rec.answers.set(ACCOUNT, idRows('a1', 'a2'));
    engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
      await next();
      if (Array.isArray(opCtx.result)) opCtx.result = opCtx.result.filter((row: any) => row.id === 'a2');
    }, { object: ACCOUNT });
    expect(await engine.planReadScope(COMMENT, ACCOUNT, { where: { status: 'open' } })).toEqual(['a2']);
  });

  it('past the cap the fallback is REFUSED, never a cut-off list: INVALID_FILTER / 400 naming the target and the cap', async () => {
    rec.answers.set(ACCOUNT, Array.from({ length: RELATION_FILTER_ID_CAP + 1 }, (_, i) => ({ id: `a${i}` })));
    engine.registerHook('afterFind', async () => {}, { object: ACCOUNT });
    const err = await refusalOf(engine.planReadScope(COMMENT, ACCOUNT, { where: { status: 'open' } }));
    expect(envelopeOf(err)).toEqual(INVALID_FILTER);
    expect(err?.message).toContain(`'${ACCOUNT}'`);
    expect(err?.message).toContain(String(RELATION_FILTER_ID_CAP));
    // CONTROL exactly the cap is served.
    rec.answers.set(ACCOUNT, Array.from({ length: RELATION_FILTER_ID_CAP }, (_, i) => ({ id: `a${i}` })));
    expect(await engine.planReadScope(COMMENT, ACCOUNT, { where: { status: 'open' } })).toHaveLength(RELATION_FILTER_ID_CAP);
  });

  it('the planned path has no cap: however many target records match, the answer is the leaf and no id list is read', async () => {
    rec.answers.set(ACCOUNT, Array.from({ length: RELATION_FILTER_ID_CAP + 5 }, (_, i) => ({ id: `a${i}` })));
    const scope = await engine.planReadScope(COMMENT, ACCOUNT, { where: { status: 'open' } });
    expect(isReadableIds(scope)).toBe(true);
    expect(rec.reads).toEqual([]);
  });

  it('forgery: a JSON copy of the planned leaf in a where is refused as a non-list comparand (INVALID_FILTER / 400), nothing read', async () => {
    const scope = await engine.planReadScope(COMMENT, ACCOUNT, { where: { status: 'open' } });
    const copy = JSON.parse(JSON.stringify(scope));
    expect(copy).toEqual({ object: ACCOUNT });
    rec.reads.length = 0;
    const err = await refusalOf(engine.find(COMMENT, { where: { record_id: { $in: copy } } } as EngineQueryOptions));
    expect(envelopeOf(err)).toEqual(INVALID_FILTER);
    expect(rec.reads).toEqual([]);
    // A spread copy loses the brand too.
    expect(envelopeOf(await refusalOf(engine.find(COMMENT, { where: { record_id: { $in: { ...(scope as object) } } } } as EngineQueryOptions)))).toEqual(INVALID_FILTER);
  });

  it('forgery: a hand-written ReadableIds.of(target) is an ordinary ADR-0139 leaf, never the planned scope', async () => {
    const planned = await engine.planReadScope(COMMENT, ACCOUNT, { where: { status: 'open' } });
    const handWritten = ReadableIds.of(ACCOUNT);
    expect(handWritten).not.toBe(planned);
    // Without a security service, the ordinary leaf composes with no row restriction — not with the planned `where`.
    const where = await outerWhereWith(engine, rec, handWritten);
    expect(normalized(where)).not.toEqual({ object_name: ACCOUNT, record_id: { $in: { SEMI_JOIN: ACCOUNT, scope: { status: 'open' } } } });
  });

  it('a write verb refuses the leaf in its where, as it refuses any ReadableIds leaf: the composition-fault envelope, no driver asked', async () => {
    const scope = await engine.planReadScope(COMMENT, ACCOUNT, { where: { status: 'open' } });
    // ADR-0139 D1: no request can spell a leaf, so one in a write's predicate is in-process code at fault —
    // INTERNAL_ERROR / 500, the same refusal a hand-written `ReadableIds.of` gets there.
    for (const leaf of [scope, ReadableIds.of(ACCOUNT)]) {
      rec.reads.length = 0;
      const err = await refusalOf(engine.update(COMMENT, { body: 'x' }, { where: { record_id: { $in: leaf } }, multi: true } as any));
      expect(envelopeOf(err)).toEqual({ code: 'INTERNAL_ERROR', status: 500 });
      expect(rec.reads).toEqual([]);
    }
  });
});
