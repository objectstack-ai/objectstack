// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #46079: `validate()` judges a stored computed field on the value the write
 * would store.
 *
 * The preview did not compute these fields, so it called a `required` one
 * missing on every row the write stores. Most cases here run the same row both
 * ways, preview then write, and compare the two answers.
 *
 * Real engine, over a driver in the two shapes drivers have: `full` answers
 * every declared column of a row, as SQL does; `sparse` answers the keys that
 * were written, as memory and mongodb do. The import over HTTP and SQLite:
 * `packages/rest/src/import-dry-run-computed-required-46079.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
import { ObjectQL } from './engine.js';

type Row = Record<string, any>;

const PRODUCT = { name: 'vproduct', fields: { name: { type: 'text' }, price: { type: 'number' } } };

const LINE = {
  name: 'vline',
  fields: {
    note: { type: 'text' },
    q: { type: 'number' },
    d: { type: 'number' },
    share: { type: 'number', defaultValue: 2 },
    // Declared before the field it reads: only a second pass sees `net`.
    gross: { type: 'number', required: true, expression: 'record.net * 2' },
    net: { type: 'number', required: true, max: 100, expression: 'record.q * record.share - coalesce(record.d, 0)' },
  },
  validations: [{ name: 'net_not_13', type: 'script', message: 'Not 13.', condition: 'record.net == 13' }],
};

const PRICED = {
  name: 'vpriced',
  fields: {
    note: { type: 'text' },
    q: { type: 'number' },
    product: { type: 'lookup', reference: 'vproduct' },
    amount: { type: 'number', required: true, expression: 'record.q * record.product.price' },
  },
};

const NUMBERED = {
  name: 'vnumbered',
  fields: {
    subject: { type: 'text' },
    code: { type: 'autonumber', format: 'N-{000}' },
    title: { type: 'text', required: true, expression: 'record.code + " " + record.subject' },
    // Required by a condition, and not a reader of the number.
    must: { type: 'text', requiredWhen: 'record.subject == "strict"' },
    caption: { type: 'text', requiredWhen: 'record.subject != "loose"', expression: '"#" + record.code' },
  },
};

const STATED = {
  name: 'vstated',
  fields: {
    status: { type: 'select', options: [{ value: 'open', label: 'Open' }, { value: 'done', label: 'Done' }] },
    shown: { type: 'text', required: true, expression: 'label(record.status)' },
  },
};

const PLAIN = { name: 'vplain', fields: { name: { type: 'text', required: true }, size: { type: 'number' } } };

const ALL = [PRODUCT, LINE, PRICED, NUMBERED, STATED, PLAIN];

function makeDriver(shape: 'full' | 'sparse') {
  const stores = new Map<string, Map<string, Row>>();
  const storeFor = (o: string) => stores.get(o) ?? stores.set(o, new Map()).get(o)!;
  const reads: string[] = [];
  const answer = (object: string, row: Row | undefined): Row | null => {
    if (!row) return null;
    if (shape === 'sparse') return { ...row };
    const fields = ALL.find((o) => o.name === object)?.fields ?? {};
    return { ...Object.fromEntries(Object.keys(fields).map((n) => [n, null])), ...row };
  };
  const matches = (row: Row, where: any): boolean => !where || Object.entries(where).every(([k, v]: [string, any]) => {
    if (k === '$and') return v.every((w: any) => matches(row, w));
    if (v !== null && typeof v === 'object') {
      if ('$in' in v) return v.$in.includes(row[k]);
      throw new Error(`test driver: unsupported filter ${JSON.stringify(v)}`);
    }
    return (row[k] ?? null) === v;
  });
  let n = 0;
  const driver: any = {
    name: 'fake', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(object: string, ast: any) {
      reads.push(`find:${object}`);
      const rows = [...storeFor(object).values()].filter((r) => matches(r, ast?.where));
      const page = typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
      return page.map((r) => answer(object, r)!);
    },
    async findOne(object: string, ast: any) {
      reads.push(`findOne:${object}`);
      return answer(object, [...storeFor(object).values()].find((r) => matches(r, ast?.where)));
    },
    async create(object: string, data: Row) {
      const id = data.id ?? `r${(n += 1)}`;
      storeFor(object).set(id, { ...data, id });
      return answer(object, storeFor(object).get(id));
    },
    async update(object: string, id: string, data: Row) {
      storeFor(object).set(id, { ...storeFor(object).get(id), ...data, id });
      return answer(object, storeFor(object).get(id));
    },
    async delete(object: string, id: string) { return storeFor(object).delete(id); },
    async count(object: string) { return storeFor(object).size; },
    async bulkCreate(object: string, rows: Row[]) { return Promise.all(rows.map((r) => driver.create(object, r))); },
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  return { driver, storeFor, reads };
}

async function boot(shape: 'full' | 'sparse' = 'full') {
  const engine = new ObjectQL();
  const made = makeDriver(shape);
  engine.registerDriver(made.driver, true);
  await engine.init();
  for (const schema of ALL) engine.registry.registerObject(schema as any, 'test');
  made.storeFor('vproduct').set('p1', { id: 'p1', name: 'Pen', price: 4 });
  made.storeFor('vproduct').set('p0', { id: 'p0', name: 'Unpriced', price: null });
  const warn = vi.spyOn((engine as any).logger, 'warn').mockImplementation(() => undefined);
  const faults = () => warn.mock.calls
    .filter((call) => String(call[0]).includes('could not be evaluated, so it reads null'))
    .map((call: any[]) => call[1].field);
  made.reads.length = 0;
  return { engine, faults, ...made };
}

type Booted = Awaited<ReturnType<typeof boot>>;
const OK = 'ok';
/** `ok`, or the findings a row is refused with. */
const refusal = (e: any) => (e.fields ?? []).map((f: any) => `${f.field}:${f.code}`).join() || String(e.message);

async function previewed({ engine }: Booted, object: string, rows: Row | Row[], options: Row = {}) {
  const { results } = await engine.validate(object, rows as Row, options);
  return results!.map((r) => (r.valid ? OK : refusal({ fields: r.errors })));
}

/** The rows as one preview and then as one partial-mode batch. */
async function inserted(t: Booted, object: string, rows: Row[]) {
  const preview = await previewed(t, object, rows.map((r) => ({ ...r })));
  expect(t.storeFor(object).size).toBe(0);
  const outcomes = await t.engine.insertMany(object, rows.map((r) => ({ ...r })));
  expect(preview).toEqual(outcomes.map((o) => (o.ok ? OK : refusal(o.error))));
  return preview;
}

/**
 * One patch as a preview and then as the by-id update. The update validates its
 * first pass, where a field that reads another computed one still holds the old
 * value, so it may name fewer fields; it never names one the preview does not.
 */
async function updated(t: Booted, object: string, patch: Row, context?: Row) {
  const [preview] = await previewed(t, object, { ...patch }, { mode: 'update', context });
  const write = await t.engine.update(object, { ...patch }, { context } as any).then(() => OK, refusal);
  expect(preview === OK).toBe(write === OK);
  expect(preview!.split(',')).toEqual(expect.arrayContaining(write.split(',')));
  return preview;
}

describe.each(['full', 'sparse'] as const)('the preview answers what the write answers, over a driver answering %s rows', (shape) => {
  it('an insert: defaults first, a left-out field is empty, and the computed value is judged', async () => {
    const t = await boot(shape);
    expect(await inserted(t, 'vline', [
      { q: 5, d: 1 }, // 9
      { q: 5 }, // 10: `d` left out, `share` defaulted
      { d: 1 }, // no `q`: no value
      { q: 60 }, // 120, over the maximum
      { q: 5, d: -3 }, // 13, which the rule refuses
      { q: 5, share: 1 }, // 5
    ])).toEqual([OK, OK, 'gross:required,net:required', 'net:max_value', '_record:rule_violation', OK]);
    expect([...t.storeFor('vline').values()].map((r) => [r.net, r.gross])).toEqual([[9, 18], [10, 20], [5, 10]]);
  });

  it('a value the caller sends for a computed field never stands, and is reported as the write reports it', async () => {
    const t = await boot(shape);
    const rows = [{ q: 5, net: 999 }, { net: 7, gross: 14 }, { q: 5, net: null, gross: 20 }, { q: 5, net: 10 }];
    const drops: unknown[] = [];
    const { results } = await t.engine.validate('vline', rows.map((r) => ({ ...r })), { onFieldsDropped: (e) => { drops.push(e); } });
    const outcomes = await t.engine.insertMany('vline', rows.map((r) => ({ ...r })));
    expect(results!.map((r) => r.valid)).toEqual([true, false, true, true]);
    expect(outcomes.map((o) => o.ok)).toEqual([true, false, true, true]);
    expect(results!.map((r) => r.droppedFields)).toEqual(outcomes.map((o: any) => o.droppedFields));
    expect(results![0]!.droppedFields).toEqual([{ object: 'vline', fields: ['net'], reason: 'stored_expression' }]);
    expect(results![3]!.droppedFields).toBeUndefined();
    expect(drops).toHaveLength(1);
  });

  it('an update by id: over the stored row with the patch laid over it', async () => {
    const t = await boot(shape);
    t.storeFor('vline').set('a', { id: 'a', q: 5, share: 2, net: 10, gross: 20 });
    expect(await updated(t, 'vline', { id: 'a', note: 'x' })).toBe(OK);
    expect(await updated(t, 'vline', { id: 'a', d: 1 })).toBe(OK);
    expect(t.storeFor('vline').get('a')).toMatchObject({ net: 9, gross: 18 });
    expect(await updated(t, 'vline', { id: 'a', net: 999 })).toBe(OK);
    expect(await updated(t, 'vline', { id: 'a', q: null })).toMatch(/required/);
    expect(await updated(t, 'vline', { id: 'a', q: 60 })).toMatch(/^net:/);
    expect(await updated(t, 'vline', { id: 'a', d: -3 })).toBe('_record:rule_violation');
    expect(t.storeFor('vline').get('a')).toMatchObject({ net: 9, gross: 18 });
  });

  it('one hop through a reference: read once for a batch', async () => {
    const t = await boot(shape);
    const rows = [
      { q: 2, product: 'p1' }, { q: 3, product: 'p1' }, { q: 2, product: 'p0' }, { q: 2 }, { q: 2, product: 'nowhere' },
    ];
    const hop = vi.spyOn(t.engine as any, 'resolveFormulaRelated');
    await t.engine.validate('vpriced', rows);
    expect(hop.mock.calls.filter(([schema]: any) => schema.name === 'vpriced')).toHaveLength(1);
    hop.mockRestore();
    const verdicts = await inserted(t, 'vpriced', rows);
    expect(verdicts.map((v) => v === OK)).toEqual([true, true, false, false, false]);

    const [stored] = [...t.storeFor('vpriced').values()];
    expect(await updated(t, 'vpriced', { id: stored.id, q: 5 })).toBe(OK);
    expect(await updated(t, 'vpriced', { id: stored.id, product: 'p0' })).toBe('amount:required');
  });

  it('an option label', async () => {
    const t = await boot(shape);
    expect(await inserted(t, 'vstated', [{ status: 'open' }])).toEqual([OK]);
  });
});

describe('a record number that is not issued yet (#45535)', () => {
  it('does not refuse the row, conditional or not; the other requirements still do', async () => {
    const t = await boot();
    expect(await inserted(t, 'vnumbered', [{ subject: 'a' }, { subject: 'strict' }, { subject: 'loose' }]))
      .toEqual([OK, 'must:required', OK]);
    expect([...t.storeFor('vnumbered').values()].map((r) => r.title)).toEqual(['N-001 a', 'N-002 loose']);
  });

  it('draws no number, and reports no fault', async () => {
    const t = await boot();
    await previewed(t, 'vnumbered', [{ subject: 'a' }, { subject: 'b' }]);
    expect(t.faults()).toEqual([]);
    expect((await t.engine.insert('vnumbered', { subject: 'a' }) as Row).code).toBe('N-001');
  });

  it('a driver that issues it only inside `create()`: the preview refuses what the write refuses', async () => {
    const t = await boot();
    t.driver.supports = { autonumber: true };
    const [verdict] = await inserted(t, 'vnumbered', [{ subject: 'a' }]);
    expect(verdict).toContain('title:required');
  });
});

describe('what the preview may tell', () => {
  /** Hides `field` of the read rows from `clerk`, as field-level security does. */
  const hide = ({ engine }: Booted, object: string, field: string) => {
    engine.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
      await next();
      if (ctx.context?.userId !== 'clerk' || ctx.context?.isSystem || ctx.object !== object || !['find', 'findOne'].includes(ctx.operation)) return;
      for (const r of [ctx.result].flat()) if (r && typeof r === 'object') delete r[field];
    });
  };
  const CLERK = { userId: 'clerk' };

  it.each([['a value that computes', 5], ['a value that does not', null]])(
    'an update that reads a stored column hidden from the caller, holding %s: the same answer', async (_name, q) => {
      const t = await boot();
      hide(t, 'vline', 'q');
      t.storeFor('vline').set('a', { id: 'a', q, share: 2, net: 10, gross: 20 });
      expect(await previewed(t, 'vline', { id: 'a', d: 1 }, { mode: 'update', context: CLERK })).toEqual([OK]);
      expect(t.faults()).toEqual([]);
    });

  it('…and the write of such a row goes through', async () => {
    const t = await boot();
    hide(t, 'vline', 'q');
    t.storeFor('vline').set('a', { id: 'a', q: 5, share: 2, net: 10, gross: 20 });
    expect(await updated(t, 'vline', { id: 'a', d: 1 }, CLERK)).toBe(OK);
    expect(await updated(t, 'vline', { id: 'a', gross: null }, CLERK)).toBe(OK);
  });

  it('an update of a record the caller cannot find is given no computed value, and keeps none it sent', async () => {
    const t = await boot();
    expect(await previewed(t, 'vpriced', { id: 'nowhere', q: 60, amount: null }, { mode: 'update' })).toEqual([OK]);
  });

  it('a caller the write gate refuses has no linked record read', async () => {
    const t = await boot();
    t.engine.registerWriteGateProbe(async () => false);
    expect(await previewed(t, 'vpriced', { q: 2, product: 'p1' })).toEqual(['amount:required']);
    expect(await previewed(t, 'vline', { q: 5 })).toEqual([OK]);
    expect(t.reads).toEqual([]);
    expect(t.faults()).toEqual([]);
  });
});

describe('what it costs and what it reports', () => {
  it('an object with no computed field: an insert reads nothing, an update its row twice, as before', async () => {
    const t = await boot();
    t.storeFor('vplain').set('a', { id: 'a', name: 'A' });
    const related = vi.spyOn(t.engine as any, 'resolveFormulaRelated');
    const permissions = vi.spyOn(t.engine as any, 'resolveFormulaPermissions');
    const driver = vi.spyOn(t.engine as any, 'getDriver');
    expect(await previewed(t, 'vplain', [{ name: 'x' }, { size: 1 }])).toEqual([OK, 'name:required']);
    expect(t.reads).toEqual([]);
    for (const spy of [related, permissions, driver]) expect(spy).not.toHaveBeenCalled();
    expect(await previewed(t, 'vplain', { id: 'a', size: 1 }, { mode: 'update' })).toEqual([OK]);
    expect(t.reads).toEqual(['findOne:vplain', 'findOne:vplain']);
  });

  it('a computed field over the row\'s own fields adds no read either', async () => {
    const t = await boot();
    await previewed(t, 'vline', [{ q: 5 }, { q: 6 }]);
    expect(t.reads).toEqual([]);
  });

  it('a fault is reported once, and not where a hook of the app may still fill the input', async () => {
    const t = await boot();
    await previewed(t, 'vline', [{ d: 1 }, { d: 1 }]);
    expect(t.faults().sort()).toEqual(['gross', 'net']);

    const hooked = await boot();
    hooked.engine.bindHooks([{ name: 'fill_q', object: 'vline', events: ['beforeInsert'], handler: async () => {} }] as any, { packageId: 'com.example.app' });
    const { results } = await hooked.engine.validate('vline', { d: 1 });
    expect(results![0]!.valid).toBe(true);
    expect(results![0]!.warnings.map((w) => `${w.field}:${w.code}`).sort()).toEqual(['gross:required', 'net:required']);
    expect(hooked.faults()).toEqual([]);
  });
});
