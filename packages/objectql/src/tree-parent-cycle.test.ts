// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43730] A write that would make a record its own ancestor through a `tree`
 * field is refused, through a real `ObjectQL` over a driver that keeps rows.
 * The rule and its limits are stated in `tree-parent-cycle.ts`.
 */

import { describe, it, expect } from 'vitest';
import { ObjectQL } from './engine.js';
import { TREE_PARENT_MAX_DEPTH } from './tree-parent-cycle.js';

type Row = Record<string, any>;

function makeDriver() {
  const stores = new Map<string, Map<string, Row>>();
  const storeFor = (o: string) => {
    let s = stores.get(o);
    if (!s) { s = new Map(); stores.set(o, s); }
    return s;
  };
  let nextId = 0;
  const matches = (row: Row, where: any): boolean => Object.entries(where ?? {}).every(([k, v]: [string, any]) => {
    if (k === '$and') return (v as any[]).every((w) => matches(row, w));
    if (k.startsWith('$')) throw new Error(`this driver double does not implement ${k}`);
    if (v && typeof v === 'object' && Array.isArray(v.$in)) return v.$in.map(String).includes(String(row[k]));
    return String(row[k] ?? '') === String(v ?? '');
  });
  const driver: any = {
    name: 'primary', version: '0.0.0', supports: {},
    /** The ids asked for by a one-row `find`, which is how the chain is read. */
    chainReads: [] as unknown[],
    failFind: undefined as string | undefined,
    seed(o: string, row: Row) { storeFor(o).set(String(row.id), { ...row }); },
    rowOf: (o: string, id: string) => storeFor(o).get(id),
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async syncSchema() {},
    async find(o: string, ast: any, options: any) {
      if (ast?.limit === 1) driver.chainReads.push(ast.where?.id);
      if (driver.failFind !== undefined && ast?.where?.id === driver.failFind) throw new Error('the store did not answer');
      const rows = [...storeFor(o).values()].filter((r) => matches(r, ast?.where)
        && (options?.tenantId === undefined || !('organization_id' in r) || r.organization_id === options.tenantId));
      return (typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows).map((r) => ({ ...r }));
    },
    async findOne(o: string, ast: any, options: any) { return (await driver.find(o, { ...ast, limit: undefined }, options))[0] ?? null; },
    async create(o: string, data: Row) {
      const id = data.id ?? `r_${(nextId += 1)}`;
      storeFor(o).set(String(id), { ...data, id });
      return { ...data, id };
    },
    async update(o: string, id: string, data: Row) {
      const up = { ...storeFor(o).get(String(id)), ...data, id };
      storeFor(o).set(String(id), up);
      return { ...up };
    },
    async updateMany(o: string, ast: any, data: Row, options: any) {
      const rows = await driver.find(o, { where: ast.where }, options);
      for (const r of rows) await driver.update(o, r.id, data);
      return rows.length;
    },
    async delete(o: string, id: string) { return storeFor(o).delete(String(id)); },
    async count(o: string, ast: any, options: any) { return (await driver.find(o, ast, options)).length; },
  };
  return driver;
}

const text = (name: string) => ({ name, type: 'text' as const });
const area = {
  name: 'area', label: 'Area', systemFields: false,
  fields: {
    id: text('id'),
    name: { name: 'name', type: 'text' as const, maxLength: 20 },
    parent: { name: 'parent', type: 'tree' as const, label: 'Parent Area' },
    /** A plain self-lookup, which may loop on purpose. */
    replaced_by: { name: 'replaced_by', type: 'lookup' as const, reference: 'area' },
  },
};
/** No `tree` field: the check costs it nothing. */
const note = { name: 'note', label: 'Note', systemFields: false, fields: { id: text('id'), about: { name: 'about', type: 'lookup' as const, reference: 'note' } } };

const USER = { userId: 'u1' } as any;
const SYSTEM = { isSystem: true } as any;

/** a on top, b under a, c under b, and x on top. */
async function boot(rows: Row[] = [{ id: 'a', parent: null }, { id: 'b', parent: 'a' }, { id: 'c', parent: 'b' }, { id: 'x', parent: null }]) {
  const engine = new ObjectQL();
  const driver = makeDriver();
  engine.registerDriver(driver, true);
  await engine.init();
  for (const o of [area, note]) engine.registry.registerObject(o as any, '__test__');
  for (const row of rows) driver.seed('area', { name: String(row.id).toUpperCase(), ...row });
  const move = (id: string, parent: unknown, context = USER) =>
    engine.update('area', { id, parent } as any, { where: { id }, context } as any);
  const parentOf = (id: string) => driver.rowOf('area', id)?.parent ?? null;
  return { engine, driver, move, parentOf };
}

const LOOP = { code: 'VALIDATION_FAILED', fields: [expect.objectContaining({ field: 'parent', code: 'invalid_value', label: 'Parent Area' })] };

describe('an update by id', () => {
  for (const [who, context] of [['a person', USER], ['a system write', SYSTEM]] as const) {
    it(`refuses a parent below the record, for ${who}`, async () => {
      const { move, parentOf } = await boot();
      await expect(move('a', 'c', context)).rejects.toMatchObject(LOOP);
      expect(parentOf('a')).toBeNull();
    });
    it(`refuses the record as its own parent, for ${who}`, async () => {
      const { move, parentOf } = await boot();
      await expect(move('b', 'b', context)).rejects.toMatchObject(LOOP);
      expect(parentOf('b')).toBe('a');
    });
  }

  it('names the field, the value sent and what to do', async () => {
    const { move } = await boot();
    await expect(move('a', 'c')).rejects.toThrow(
      "Parent Area cannot be set to 'c': that record sits below this one, so the change would put a record under itself. "
      + 'Choose a record that is not below this one, or leave Parent Area empty to make this a top-level record.',
    );
    await expect(move('b', 'b')).rejects.toThrow("Parent Area cannot be set to 'b': it is this record itself.");
  });

  it('stores a move that closes no loop, and a move to the top', async () => {
    const { move, parentOf } = await boot();
    await move('b', 'x');
    expect(parentOf('b')).toBe('x');
    await move('a', 'c');
    expect(parentOf('a')).toBe('c');
    await move('a', null);
    expect(parentOf('a')).toBeNull();
  });

  it('judges the parent a before hook writes', async () => {
    const { engine, parentOf } = await boot();
    engine.registerHook('beforeUpdate', async (ctx: any) => { ctx.input.data.parent = 'c'; }, { object: 'area' });
    await expect(engine.update('area', { id: 'a', name: 'A2' } as any, { where: { id: 'a' }, context: USER } as any)).rejects.toMatchObject(LOOP);
    expect(parentOf('a')).toBeNull();
  });

  it('leaves a plain self-lookup alone', async () => {
    const { engine, driver } = await boot();
    await engine.update('area', { id: 'a', replaced_by: 'b' } as any, { where: { id: 'a' }, context: USER } as any);
    await engine.update('area', { id: 'b', replaced_by: 'a' } as any, { where: { id: 'b' }, context: USER } as any);
    expect(driver.rowOf('area', 'b').replaced_by).toBe('a');
  });

  it('judges number ids', async () => {
    const { move } = await boot([{ id: 1, parent: null }, { id: 2, parent: 1 }]);
    await expect(move(1 as any, 2)).rejects.toMatchObject(LOOP);
  });
});

describe('a loop that is already stored', () => {
  const stored = [{ id: 'a', parent: 'b' }, { id: 'b', parent: 'a' }, { id: 'x', parent: null }];

  it('lets a record of it be saved with its parent unchanged', async () => {
    const { engine, driver } = await boot(stored);
    await engine.update('area', { id: 'a', name: 'New', parent: 'b' } as any, { where: { id: 'a' }, context: USER } as any);
    expect(driver.rowOf('area', 'a').name).toBe('New');
  });

  it('lets the move that opens it through', async () => {
    const { move, parentOf } = await boot(stored);
    await move('a', 'x');
    expect(parentOf('a')).toBe('x');
  });

  it('ends the walk of a record placed below it', async () => {
    const { move, parentOf } = await boot(stored);
    await move('x', 'a');
    expect(parentOf('x')).toBe('a');
  });
});

describe('an update of every matched record', () => {
  it('refuses when the parent sits below one of them, and writes none', async () => {
    const { engine, parentOf } = await boot();
    const write = engine.update('area', { parent: 'c' } as any, { where: { id: { $in: ['a', 'x'] } }, multi: true, context: USER } as any);
    await expect(write).rejects.toMatchObject(LOOP);
    expect([parentOf('a'), parentOf('x')]).toEqual([null, null]);
  });

  it('refuses when the parent is one of them', async () => {
    const { engine } = await boot();
    await expect(engine.update('area', { parent: 'x' } as any, { where: { id: { $in: ['a', 'x'] } }, multi: true, context: USER } as any))
      .rejects.toThrow('it is one of the records being changed');
  });

  it('stores one parent for records it is not below', async () => {
    const { engine, parentOf } = await boot();
    await engine.update('area', { parent: 'x' } as any, { where: { id: { $in: ['a', 'c'] } }, multi: true, context: USER } as any);
    expect([parentOf('a'), parentOf('c')]).toEqual(['x', 'x']);
  });
});

describe('an insert', () => {
  it('refuses a new record under itself, and new records under each other', async () => {
    const { engine, driver } = await boot();
    await expect(engine.insert('area', { id: 'n', parent: 'n' }, { context: SYSTEM } as any)).rejects.toMatchObject(LOOP);
    await expect(engine.insert('area', [{ id: 'm', parent: 'n' }, { id: 'n', parent: 'm' }], { context: SYSTEM } as any)).rejects.toMatchObject(LOOP);
    expect([driver.rowOf('area', 'm'), driver.rowOf('area', 'n')]).toEqual([undefined, undefined]);
  });

  it('refuses a new record that a stored one already names, when that closes the loop', async () => {
    const { engine } = await boot([{ id: 'p', parent: 'n' }]);
    await expect(engine.insert('area', { id: 'n', parent: 'p' }, { context: SYSTEM } as any)).rejects.toMatchObject(LOOP);
  });

  it('stores a tree given child first', async () => {
    const { engine, parentOf } = await boot([]);
    await engine.insert('area', [{ id: 'c', parent: 'b' }, { id: 'b', parent: 'a' }, { id: 'a' }], { context: SYSTEM } as any);
    expect([parentOf('c'), parentOf('b'), parentOf('a')]).toEqual(['b', 'a', null]);
  });

  it('judges a row over the rows admitted, not over one refused before it', async () => {
    const { engine, driver } = await boot();
    const outcomes = await engine.insertMany('area', [{ id: 'm', name: 'far too long for a name', parent: 'n' }, { id: 'n', parent: 'm' }] as any, { context: SYSTEM } as any);
    expect(outcomes.map((o: any) => o.ok)).toEqual([false, true]);
    expect(driver.rowOf('area', 'n').parent).toBe('m');
  });

  it('reads no chain for a new record that has no id yet', async () => {
    const { engine, driver } = await boot();
    driver.chainReads.length = 0;
    await engine.insert('area', { name: 'New', parent: 'c' }, { context: SYSTEM } as any);
    expect(driver.chainReads).toEqual([]);
  });
});

describe('what the walk reads', () => {
  it('reads each record of a chain once for a whole batch', async () => {
    const { engine, driver } = await boot();
    driver.chainReads.length = 0;
    await engine.insert('area', [{ id: 'm', parent: 'c' }, { id: 'n', parent: 'c' }], { context: SYSTEM } as any);
    expect(driver.chainReads).toEqual(['c', 'b', 'a']);
  });

  it('refuses a chain it cannot judge within the bound', async () => {
    const chain = Array.from({ length: TREE_PARENT_MAX_DEPTH + 1 }, (_, i) => ({ id: `n${i}`, parent: `n${i + 1}` }));
    const { move, parentOf } = await boot([...chain, { id: `n${chain.length}`, parent: null }, { id: 'x', parent: null }]);
    await expect(move('x', 'n0')).rejects.toThrow(`more than ${TREE_PARENT_MAX_DEPTH} levels deep`);
    expect(parentOf('x')).toBeNull();
    await move('x', 'n5');
    expect(parentOf('x')).toBe('n5');
  });

  it('fails the write with the read error when the chain cannot be read', async () => {
    const { move, driver, parentOf } = await boot();
    driver.failFind = 'b';
    await expect(move('x', 'c', SYSTEM)).rejects.toThrow('the store did not answer');
    expect(parentOf('x')).toBeNull();
  });
});

describe('a chain that runs through another organization', () => {
  it('answers like a parent that does not exist, and tells nothing of the loop', async () => {
    const engine = new ObjectQL();
    engine.setTenancyPostureProvider(() => 'isolated');
    const driver = makeDriver();
    engine.registerDriver(driver, true);
    await engine.init();
    engine.registry.registerObject({ ...area, fields: { ...area.fields, organization_id: text('organization_id') } } as any, '__test__');
    driver.seed('area', { id: 'a', parent: null, organization_id: 'org_1' });
    driver.seed('area', { id: 'f', parent: 'a', organization_id: 'org_2' });
    await expect(engine.update('area', { id: 'a', parent: 'f' } as any, { where: { id: 'a' }, context: { userId: 'u1', tenantId: 'org_1' } } as any))
      .rejects.toMatchObject({ fields: [expect.objectContaining({ field: 'parent', code: 'reference_not_found' })] });
  });
});

describe('the preview of a write', () => {
  const verdicts = async (engine: ObjectQL, mode: 'insert' | 'update', data: Row[], context = USER) =>
    ((await (engine as any).validate('area', data, { mode, context })).results as any[])
      .map((r) => (r.valid ? 'ok' : r.errors.map((e: any) => `${e.field}:${e.code}`).join()));

  it('refuses the update the write refuses, and passes the one it passes', async () => {
    const { engine } = await boot();
    expect(await verdicts(engine, 'update', [{ id: 'a', parent: 'c' }])).toEqual(['parent:invalid_value']);
    expect(await verdicts(engine, 'update', [{ id: 'b', parent: 'x' }])).toEqual(['ok']);
    expect(await verdicts(engine, 'update', [{ id: 'b', parent: 'a' }])).toEqual(['ok']);
  });

  it('judges each update over the ones before it', async () => {
    const { engine } = await boot();
    expect(await verdicts(engine, 'update', [{ id: 'x', parent: 'c' }, { id: 'a', parent: 'x' }])).toEqual(['ok', 'parent:invalid_value']);
    expect(await verdicts(engine, 'update', [{ id: 'b', parent: 'x' }, { id: 'a', parent: 'c' }])).toEqual(['ok', 'ok']);
  });

  it('judges a batch of new records as the insert does', async () => {
    const { engine } = await boot();
    expect(await verdicts(engine, 'insert', [{ id: 'm', parent: 'n' }, { id: 'n', parent: 'm' }], SYSTEM)).toEqual(['ok', 'parent:invalid_value']);
  });
});
