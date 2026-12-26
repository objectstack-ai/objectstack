// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The engine read path refuses a query name the object does not declare, at
 * `find` and `aggregate`, in every position — before the field-level guards
 * run — so the engine and the REST data door give the same `INVALID_FIELD` /
 * 400. The forms the object DOES resolve (a platform column, a relation
 * hop, a date group, an aggregation alias ordered by) still work, and an
 * object whose schema this process cannot read is refused for an external
 * caller and served for a system one.
 *
 * Against a REAL {@link ObjectQL} engine over a minimal recording driver: a
 * refusal leaves the driver unasked.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { ObjectQL } from './engine.js';
import { rejectUndeclaredFieldEvaluation } from './undeclared-field-evaluation-guard.js';
import type { EngineAggregateOptions, EngineQueryOptions } from '@objectstack/spec/data';

function makeRecordingDriver() {
  const rows = new Map<string, Record<string, unknown>[]>();
  const calls: string[] = [];
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: { readableIdsLeaf: true },
    async connect() {}, async disconnect() {}, async checkHealth() { return true; },
    async execute() { return null; },
    async find(object: string) { calls.push(`find:${object}`); return (rows.get(object) ?? []).map((r) => ({ ...r })); },
    async findOne(object: string) { calls.push(`findOne:${object}`); const r = (rows.get(object) ?? [])[0]; return r ? { ...r } : null; },
    async count(object: string) { calls.push(`count:${object}`); return (rows.get(object) ?? []).length; },
    async aggregate(object: string) { calls.push(`aggregate:${object}`); return [{ n: (rows.get(object) ?? []).length }]; },
    async create(object: string, data: Record<string, unknown>) { const l = rows.get(object) ?? []; const row = { id: `r${l.length + 1}`, ...data }; l.push(row); rows.set(object, l); return { ...row }; },
    async update(_o: string, id: string, data: Record<string, unknown>) { return { id, ...data }; },
    async updateMany() { return 0; },
    async delete() { return true; },
    async deleteMany() { return 0; },
    async upsert(_o: string, data: Record<string, unknown>) { return data; },
    async bulkCreate() { return []; }, async bulkUpdate() { return []; }, async bulkDelete() {},
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  return { driver, rows, calls };
}

// A plain object: a declared text, number, date, picklist and a relation. No
// name here is the demonstration of anything — the undeclared name below is a
// benign one the object simply never declares.
const invoice = {
  name: 'ufg_invoice', label: 'Invoice',
  fields: {
    id: { name: 'id', label: 'ID', type: 'text' as const },
    name: { name: 'name', label: 'Name', type: 'text' as const },
    amount: { name: 'amount', label: 'Amount', type: 'number' as const },
    opened_on: { name: 'opened_on', label: 'Opened', type: 'date' as const },
    status: { name: 'status', label: 'Status', type: 'text' as const },
    holder: { name: 'holder', label: 'Holder', type: 'lookup' as const, reference: 'ufg_person' },
  },
};
const person = {
  name: 'ufg_person', label: 'Person',
  fields: {
    id: { name: 'id', label: 'ID', type: 'text' as const },
    name: { name: 'name', label: 'Name', type: 'text' as const },
  },
};

const USER: EngineQueryOptions['context'] = { userId: 'u1' };
const SYSTEM: EngineQueryOptions['context'] = { isSystem: true };

/** A name the object does not declare. */
const UNDECLARED = 'ufg_not_a_field';

/** `levels` nested `$and` groups wrapping `leaf`. */
function nest(levels: number, leaf: Record<string, unknown>): Record<string, unknown> {
  let node: Record<string, unknown> = leaf;
  for (let i = 0; i < levels; i++) node = { $and: [node] };
  return node;
}

async function buildEngine() {
  const engine = new ObjectQL();
  const recording = makeRecordingDriver();
  engine.registerDriver(recording.driver, true);
  await engine.init();
  engine.registry.registerObject(person as any);
  engine.registry.registerObject(invoice as any);
  recording.rows.set('ufg_invoice', [{ id: 'i1', name: 'a', amount: 10, opened_on: '2026-01-01', status: 'open', holder: 'p1' }]);
  recording.rows.set('ufg_person', [{ id: 'p1', name: 'Pat' }]);
  return { engine, ...recording };
}

async function expectRefused(run: () => Promise<unknown>, field: string, param: string, code: string = 'INVALID_FIELD') {
  let thrown: any;
  try { await run(); } catch (e) { thrown = e; }
  expect(thrown, 'the call was refused').toBeDefined();
  expect(thrown.code).toBe(code);
  expect(thrown.status).toBe(400);
  expect(thrown.httpStatus).toBe(400);
  expect(thrown.field).toBe(field);
  expect(thrown.param).toBe(param);
}

describe('engine refuses a field the object does not declare — find', () => {
  let ctx: Awaited<ReturnType<typeof buildEngine>>;
  beforeEach(async () => { ctx = await buildEngine(); });

  it('refuses an undeclared name in where, before the driver is asked', async () => {
    await expectRefused(() => ctx.engine.find('ufg_invoice', { where: { [UNDECLARED]: 1 }, context: USER }), UNDECLARED, 'where');
    expect(ctx.calls).toEqual([]);
  });

  it('refuses an undeclared name in orderBy (INVALID_SORT, the sort door’s code)', async () => {
    await expectRefused(() => ctx.engine.find('ufg_invoice', { orderBy: [{ field: UNDECLARED }], context: USER }), UNDECLARED, 'orderBy', 'INVALID_SORT');
    expect(ctx.calls).toEqual([]);
  });

  it('refuses on findOne and count too', async () => {
    await expectRefused(() => ctx.engine.findOne('ufg_invoice', { where: { [UNDECLARED]: 1 }, context: USER }), UNDECLARED, 'where');
    await expectRefused(() => ctx.engine.count('ufg_invoice', { where: { [UNDECLARED]: 1 }, context: USER }), UNDECLARED, 'where');
    expect(ctx.calls).toEqual([]);
  });

  it('serves a declared field and a platform column it resolves without declaring', async () => {
    await expect(ctx.engine.find('ufg_invoice', { where: { status: 'open' }, context: USER })).resolves.toBeInstanceOf(Array);
    await expect(ctx.engine.find('ufg_invoice', { orderBy: [{ field: 'created_at', order: 'desc' }], context: USER })).resolves.toBeInstanceOf(Array);
    expect(ctx.calls).toContain('find:ufg_invoice');
  });
});

describe('engine refuses a field the object does not declare — aggregate', () => {
  let ctx: Awaited<ReturnType<typeof buildEngine>>;
  beforeEach(async () => { ctx = await buildEngine(); });

  it('refuses an undeclared name in where', async () => {
    await expectRefused(
      () => ctx.engine.aggregate('ufg_invoice', { where: { [UNDECLARED]: 1 }, aggregations: [{ function: 'count', alias: 'n' }] } satisfies EngineAggregateOptions, { context: USER }),
      UNDECLARED, 'where',
    );
    expect(ctx.calls).toEqual([]);
  });

  it('refuses an undeclared name as a group key', async () => {
    await expectRefused(
      () => ctx.engine.aggregate('ufg_invoice', { groupBy: [UNDECLARED], aggregations: [{ function: 'count', alias: 'n' }] } satisfies EngineAggregateOptions, { context: USER }),
      UNDECLARED, 'groupBy',
    );
    expect(ctx.calls).toEqual([]);
  });

  it('refuses an undeclared name as an aggregation operand', async () => {
    await expectRefused(
      () => ctx.engine.aggregate('ufg_invoice', { aggregations: [{ function: 'sum', field: UNDECLARED, alias: 't' }] } satisfies EngineAggregateOptions, { context: USER }),
      UNDECLARED, 'aggregations[0].field',
    );
    expect(ctx.calls).toEqual([]);
  });

  it('refuses an undeclared name in an aggregation’s own filter', async () => {
    await expectRefused(
      () => ctx.engine.aggregate('ufg_invoice', { aggregations: [{ function: 'count', alias: 'n', filter: { [UNDECLARED]: 1 } }] } satisfies EngineAggregateOptions, { context: USER }),
      UNDECLARED, 'aggregations[0].filter',
    );
    expect(ctx.calls).toEqual([]);
  });

  it('serves the allowed forms: a platform column grouped, and a date group', async () => {
    await expect(ctx.engine.aggregate('ufg_invoice', { groupBy: ['created_at'], aggregations: [{ function: 'count', alias: 'n' }] } satisfies EngineAggregateOptions, { context: USER })).resolves.toBeInstanceOf(Array);
    await expect(ctx.engine.aggregate('ufg_invoice', { groupBy: [{ field: 'opened_on', dateGranularity: 'month' }], aggregations: [{ function: 'count', alias: 'n' }] } satisfies EngineAggregateOptions, { context: USER })).resolves.toBeInstanceOf(Array);
    // Both were SERVED — the driver was asked (the group reaches it, by the
    // native aggregate or the in-memory fallback's row read), not refused.
    expect(ctx.calls.length).toBeGreaterThan(0);
  });

  it('refuses an undeclared name for a SYSTEM caller too (not exempt)', async () => {
    await expectRefused(
      () => ctx.engine.aggregate('ufg_invoice', { groupBy: [UNDECLARED], aggregations: [{ function: 'count', alias: 'n' }] } satisfies EngineAggregateOptions, { context: SYSTEM }),
      UNDECLARED, 'groupBy',
    );
  });
});

describe('engine refuses a field the object does not declare — write by condition', () => {
  let ctx: Awaited<ReturnType<typeof buildEngine>>;
  beforeEach(async () => { ctx = await buildEngine(); });

  it('refuses an undeclared name in an update-by-filter where, before the credential guard', async () => {
    await expectRefused(
      () => ctx.engine.update('ufg_invoice', { status: 'closed' }, { where: { [UNDECLARED]: 1 }, multi: true, context: USER }),
      UNDECLARED, 'where',
    );
  });

  it('refuses an undeclared name in a delete-by-filter where', async () => {
    await expectRefused(
      () => ctx.engine.delete('ufg_invoice', { where: { [UNDECLARED]: 1 }, multi: true, context: USER }),
      UNDECLARED, 'where',
    );
  });

  it('a by-id write is not refused by this guard: id resolves without declaration', async () => {
    // The control for the refusal above: the guard refuses only
    // names the object does not declare, not every predicate write. `id`
    // resolves without a declaration, so a by-id write proceeds past this door
    // — if anything throws, it is not this guard's undeclared-field refusal.
    let thrown: any;
    try { await ctx.engine.update('ufg_invoice', { status: 'closed' }, { where: { id: 'i1' }, context: USER }); } catch (e) { thrown = e; }
    if (thrown) expect(thrown.field).not.toBe(UNDECLARED);
  });
});

describe('the filter name check has no depth limit — engine read path', () => {
  let ctx: Awaited<ReturnType<typeof buildEngine>>;
  beforeEach(async () => { ctx = await buildEngine(); });

  for (const levels of [33, 40] as const) {
    it(`refuses an undeclared name nested beneath ${levels} combinator levels`, async () => {
      await expectRefused(
        () => ctx.engine.find('ufg_invoice', { where: nest(levels, { [UNDECLARED]: 1 }), context: USER }),
        UNDECLARED, 'where',
      );
      expect(ctx.calls).toEqual([]);
    });

    it(`CONTROL: a declared name nested beneath ${levels} levels is served`, async () => {
      await expect(ctx.engine.find('ufg_invoice', { where: nest(levels, { status: 'open' }), context: USER })).resolves.toBeInstanceOf(Array);
      expect(ctx.calls).toContain('find:ufg_invoice');
    });
  }
});

describe('the guard’s contract directly — positions the engine verb has no wire slot for', () => {
  const invSchema = invoice;

  // An external-datasource object that declares a schema is judged by it like
  // any other object — only an object with NO readable schema is refused, and
  // only for an external caller. The marker (`datasource`) does not change the
  // decision: having a field map is what makes a name judgeable.
  const externalWithSchema = {
    name: 'ext_with_schema', label: 'External', datasource: 'ext_ds',
    fields: {
      id: { name: 'id', label: 'ID', type: 'text' as const },
      amount: { name: 'amount', label: 'Amount', type: 'number' as const },
    },
  };

  it('an external object WITH a declared schema serves an aggregate over a declared field (positive control)', () => {
    expect(() => rejectUndeclaredFieldEvaluation('ext_with_schema', 'aggregate', {
      aggregations: [{ function: 'sum', field: 'amount', alias: 't' }],
    } as any, externalWithSchema, 'aggregate')).not.toThrow();
    // …and an undeclared name on it is still refused, judged by its own schema.
    expect(() => rejectUndeclaredFieldEvaluation('ext_with_schema', 'aggregate', {
      aggregations: [{ function: 'sum', field: UNDECLARED, alias: 't' }],
    } as any, externalWithSchema, 'aggregate')).toThrow();
  });

  it('allows an aggregation alias, and a group column, named in orderBy', () => {
    expect(() => rejectUndeclaredFieldEvaluation('ufg_invoice', 'aggregate', {
      groupBy: ['status'],
      aggregations: [{ function: 'sum', field: 'amount', alias: 'total' }],
      orderBy: [{ field: 'total' }, { field: 'status' }],
    } as any, invSchema, 'aggregate')).not.toThrow();
  });

  it('refuses an undeclared name in an aggregate orderBy', () => {
    let thrown: any;
    try {
      rejectUndeclaredFieldEvaluation('ufg_invoice', 'aggregate', {
        aggregations: [{ function: 'count', alias: 'n' }],
        orderBy: [{ field: UNDECLARED }],
      } as any, invSchema, 'aggregate');
    } catch (e) { thrown = e; }
    expect(thrown?.code).toBe('INVALID_SORT');
    expect(thrown?.param).toBe('orderBy');
  });

  it('allows a relation field named at the head of a nested condition', () => {
    expect(() => rejectUndeclaredFieldEvaluation('ufg_invoice', 'find', {
      where: { holder: { name: 'Pat' } },
    } as any, invSchema, 'find')).not.toThrow();
  });

  it('the generic read path serves an object with no readable field schema (left to the MCP tools)', () => {
    expect(() => rejectUndeclaredFieldEvaluation('ext_obj', 'aggregate', { aggregations: [{ function: 'count', alias: 'n' }] } as any, undefined, 'aggregate')).not.toThrow();
  });
});

describe('a path starts at a declared field and leads away from the object', () => {
  // The lookup shares the object's name; the binding names a remote table.
  const unit = {
    name: 'ufg_unit', label: 'Unit', external: { remoteName: 'src.units' },
    fields: {
      name: { name: 'name', label: 'Name', type: 'text' as const },
      ufg_unit: { name: 'ufg_unit', label: 'Parent', type: 'lookup' as const, reference: 'ufg_unit' },
      units: { name: 'units', label: 'Units', type: 'json' as const },
      detail: { name: 'detail', label: 'Detail', type: 'json' as const },
      holder: { name: 'holder', label: 'Holder', type: 'lookup' as const, reference: 'ufg_person' },
    },
  };
  type Query = Parameters<typeof rejectUndeclaredFieldEvaluation>[2];
  const CLAUSES: ReadonlyArray<readonly [string, 'find' | 'aggregate', string, (name: string) => Query]> = [
    ['where', 'find', 'INVALID_FIELD', (n) => ({ where: { [n]: 'x' } })],
    ['orderBy', 'find', 'INVALID_SORT', (n) => ({ orderBy: [{ field: n, order: 'asc' }] })],
    ['orderBy, one node', 'find', 'INVALID_SORT', (n) => ({ orderBy: { field: n, order: 'asc' } })],
    ['aggregate where', 'aggregate', 'INVALID_FIELD', (n) => ({ where: { [n]: 'x' } })],
    ['aggregation filter', 'aggregate', 'INVALID_FIELD', (n) => ({ aggregations: [{ function: 'count', alias: 'n', filter: { [n]: 'x' } }] })],
    ['aggregate orderBy', 'aggregate', 'INVALID_SORT', (n) => ({ aggregations: [{ function: 'count', alias: 'n' }], orderBy: [{ field: n }] })],
  ];
  const OUT = [
    [unit.name, 'name'], ['units', 'name'], ['detail', unit.name, 'name'], ['detail', 'src', 'units', 'name'], ['holder', ''], [''],
    ['detail', unit.name.toUpperCase(), 'name'],
    // The segment before the last is a plain ASCII name.
    ...['\uff55fg_unit', 'u\u0301fg_unit', 'ufg_un\u0130t', '\u540d\u79f0'].map((segment) => ['detail', segment, 'name']),
    ['detail', 'src', '\uff55nits', 'name'],
    // A segment is a plain name.
    ...['"', '`', '[', ']', "'", ' ', '\n', '\0', ';', '(', ',', '/', '$', '\u201d'].map((char) => ['detail', `na${char}me`]),
  ].map((path) => path.join('.'));
  const IN = [
    ['name'], [unit.name], ['units'], ['holder', 'name'], ['holder', unit.name],
    // A structured value: an index, any key, any depth, and a key named like the object elsewhere in the path.
    ['detail', '0', 'name'], ['detail', 'long-name'], ['detail', '\u540d\u79f0'], ['detail', '\u540d\u79f0', 'a', 'name'], [unit.name, 'a', 'name'],
    ['detail', unit.name], ['detail', unit.name, 'a', 'name'], ['detail', 'a', 'b', unit.name, 'name'],
  ].map((path) => path.join('.'));

  for (const [clause, kind, code, query] of CLAUSES) {
    it(`${clause}: a path that does not is refused`, () => {
      for (const name of OUT) {
        let thrown: any;
        try { rejectUndeclaredFieldEvaluation(unit.name, kind, query(name), unit, kind); } catch (e) { thrown = e; }
        expect({ name, code: thrown?.code, status: thrown?.status, field: thrown?.field }).toEqual({ name, code, status: 400, field: name });
      }
    });

    it(`${clause}: a declared field, and a path that does, resolve`, () => {
      for (const name of IN) {
        expect(() => rejectUndeclaredFieldEvaluation(unit.name, kind, query(name), unit, kind), name).not.toThrow();
      }
    });
  }

  // The bound table's name, the paths it refuses, the paths it admits.
  const TABLES: ReadonlyArray<readonly [string, string, readonly string[], readonly string[]]> = [
    ['longer than 63 characters', `t${'a'.repeat(69)}`, [`t${'a'.repeat(62)}`, `t${'a'.repeat(69)}`, `t${'a'.repeat(62)}b`], [`t${'a'.repeat(61)}`]],
    ['exactly 63 characters', `t${'a'.repeat(62)}`, [`t${'a'.repeat(62)}`, `t${'a'.repeat(62)}b`], [`t${'a'.repeat(61)}b`]],
    ['not plain ASCII', '\u8ba2\u5355', ['other', '\u8ba2\u5355'], []],
  ];
  for (const [title, table, out, within] of TABLES) {
    it(`a bound table whose name is ${title}: a path of three or four segments is judged against it`, () => {
      const bound = { ...unit, external: { remoteName: `src.${table}` } };
      const resolves = (path: readonly string[]) => {
        try { rejectUndeclaredFieldEvaluation(bound.name, 'find', { orderBy: [{ field: path.join('.') }] }, bound, 'find'); return true; } catch { return false; }
      };
      for (const qualifier of out) {
        expect({ qualifier, three: resolves(['detail', qualifier, 'name']), four: resolves(['detail', 'src', qualifier, 'name']) })
          .toEqual({ qualifier, three: false, four: false });
      }
      for (const qualifier of within) expect({ qualifier, three: resolves(['detail', qualifier, 'name']) }).toEqual({ qualifier, three: true });
      expect([['name'], ['detail', 'name'], ['detail', 'a', 'b', 'c', 'name']].map(resolves)).toEqual([true, true, true]);
    });
  }

  it('a group entry with a blank field is refused', () => {
    for (const groupBy of [[''], [{ field: '' }]]) {
      let thrown: any;
      try { rejectUndeclaredFieldEvaluation(unit.name, 'aggregate', { groupBy }, unit, 'aggregate'); } catch (e) { thrown = e; }
      expect({ code: thrown?.code, status: thrown?.status, field: thrown?.field, param: thrown?.param })
        .toEqual({ code: 'INVALID_FIELD', status: 400, field: '', param: 'groupBy' });
    }
  });
});
