// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44465] `engine.validate()` where the app may still fill a blank field.
 *
 * The write runs its `before` hooks and then validates; the preview runs none.
 * So where a hook the app declares would run for the write, a finding that says
 * "this field is blank" is a warning on an accepted row, and every other finding
 * stays a refusal. Pinned here: which hooks count, which findings move, and that
 * the preview still runs no hook and writes nothing.
 */

import { describe, expect, it } from 'vitest';
import { ObjectQL } from './engine.js';

const ORDER = {
  name: 'order_line',
  fields: {
    id: { type: 'text' },
    title: { type: 'text', required: true },
    status: { type: 'text' },
    approver: { type: 'text', requiredWhen: { dialect: 'cel', source: "record.status == 'sent'" } },
    score: { type: 'number', min: 0, max: 100 },
    net_weight: { type: 'number', unitConfig: { unitMode: 'record', unitField: 'net_unit' } },
    net_unit: { type: 'text', unitConfig: { unitMode: 'code' } },
    volume: { type: 'number', unitConfig: { unitMode: 'record', unitField: 'volume_unit' } },
    volume_unit: { type: 'text', unitConfig: { unitMode: 'code' } },
    price: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'price_code' } },
    price_code: { type: 'text', valueDomain: 'iso_4217_currency' },
    order_date: { type: 'date' },
    total: {
      type: 'currency',
      currencyConfig: {
        currencyMode: 'record', currencyField: 'total_code',
        homeAmount: { field: 'total_home', rateDate: 'order_date', rateField: 'total_rate' },
      },
    },
    total_code: { type: 'text', valueDomain: 'iso_4217_currency' },
    total_home: { type: 'currency', readonly: true },
    total_rate: { type: 'number', readonly: true },
  },
  validations: [{
    type: 'script', name: 'closed_needs_score', severity: 'error', message: 'A closed line needs a score',
    condition: { dialect: 'cel', source: "record.status == 'closed' && record.score == null" },
  }],
};
const HEADER = { name: 'parent_header', fields: { id: { type: 'text' }, currency_code: { type: 'text', valueDomain: 'iso_4217_currency' } } };
const CHILD = {
  name: 'child_line',
  fields: {
    id: { type: 'text' },
    title: { type: 'text' },
    header: { type: 'master_detail', reference: 'parent_header' },
    amount: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'header.currency_code' } },
  },
};

const STORED: Record<string, Array<Record<string, unknown>>> = {
  order_line: [{ id: 'o1', title: 'stored', net_weight: 5, net_unit: 'KGM' }],
  parent_header: [{ id: 'h1', currency_code: null }],
};

/** An engine over a read-only double that lists each write it is asked for. */
async function boot(register: (engine: ObjectQL, ran: string[]) => void = () => {}) {
  const writes: string[] = [];
  const ran: string[] = [];
  const rowsOf = (object: string, ast: any) => (STORED[object] ?? [])
    .filter((r) => JSON.stringify(ast?.where ?? {}).includes(`"${String(r.id)}"`)).map((r) => ({ ...r }));
  const write = (op: string) => async (object: string) => { writes.push(`${op}:${object}`); return { id: 'x' }; };
  const engine = new ObjectQL();
  engine.registerDriver({
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async count() { return 0; },
    async find(object: string, ast: any) { return rowsOf(object, ast); },
    async findOne(object: string, ast: any) { return rowsOf(object, ast)[0] ?? null; },
    create: write('create'), update: write('update'), delete: write('delete'), bulkCreate: write('bulkCreate'),
    async syncSchema() {}, async dropTable() {},
  } as any, true);
  await engine.init();
  for (const object of [ORDER, HEADER, CHILD]) engine.registry.registerObject(object as any);
  engine.setHomeLocalizationResolver(async () => ({ currency: 'CNY' }));
  register(engine, ran);
  return { engine, writes, ran };
}

/** Declares one app hook, as an app's metadata does. */
const declares = (over: Record<string, unknown> = {}) => (engine: ObjectQL, ran: string[]) => {
  engine.bindHooks([{
    name: 'app_fill', object: 'order_line', events: ['beforeInsert'],
    handler: async () => { ran.push('app_fill'); }, ...over,
  }], { packageId: 'com.example.app' });
};

type Verdict = Awaited<ReturnType<ObjectQL['validate']>>['results'][number];
const said = ({ valid, errors, warnings }: Verdict) => ({
  valid, errors: errors.map((e) => [e.field, e.code]), warnings: warnings.map((w) => [w.field, w.code]),
});

describe('which hooks may fill a blank', () => {
  const REFUSED = { valid: false, errors: [['title', 'required']], warnings: [] };
  const ADMITTED = { valid: true, errors: [], warnings: [['title', 'required']] };
  const preview = async (register?: Parameters<typeof boot>[0], options: Parameters<ObjectQL['validate']>[2] = {}) => {
    const t = await boot(register);
    const { results, valid } = await t.engine.validate('order_line', { status: 'open' }, options);
    expect(t.ran).toEqual([]);
    expect(t.writes).toEqual([]);
    expect(valid).toBe(results[0]!.valid);
    return results[0]!;
  };

  it('no hook: the blank is refused, as the write refuses it', async () => {
    expect(said(await preview())).toEqual(REFUSED);
  });

  it('a declared before hook of this write: the blank is a warning that says the app may fill it', async () => {
    const row = await preview(declares());
    expect(said(row)).toEqual(ADMITTED);
    expect(row.warnings[0]!.message).toBe(
      "'title' is blank. The app may fill it when the record is saved; if it does not, the record is refused.",
    );
  });

  it('a declared hook on every object counts', async () => {
    expect(said(await preview(declares({ object: '*' })))).toEqual(ADMITTED);
  });

  it.each([
    ['of another object', { object: 'child_line' }],
    ['of the other write', { events: ['beforeUpdate'] }],
    ['that runs after the write', { events: ['afterInsert'] }],
  ])('a declared hook %s does not count', async (_, over) => {
    expect(said(await preview(declares(over)))).toEqual(REFUSED);
  });

  it('a hook registered in code does not count, on this object or on every object', async () => {
    expect(said(await preview((engine, ran) => {
      const guard = async () => { ran.push('guard'); };
      engine.registerHook('beforeInsert', guard, { packageId: 'plugin-x' });
      engine.registerHook('beforeInsert', guard, { object: 'order_line', packageId: 'plugin-x' });
    }))).toEqual(REFUSED);
  });

  it('a write that skips automations runs no declared hook, so the blank is refused', async () => {
    expect(said(await preview(declares(), { context: { isSystem: true, skipAutomations: true } as any }))).toEqual(REFUSED);
  });
});

describe('which findings move', () => {
  const verdict = async (row: Record<string, unknown>, mode: 'insert' | 'update' = 'insert') => {
    const { engine } = await boot(declares({ events: ['beforeInsert', 'beforeUpdate'] }));
    return said((await engine.validate('order_line', row, { mode })).results[0]!);
  };

  it('a wrong value in the row is refused, and the blank beside it is no refusal', async () => {
    expect(await verdict({ score: 900 })).toEqual({
      valid: false, errors: [['score', 'max_value']], warnings: [['title', 'required']],
    });
  });

  it('a field required by its condition', async () => {
    expect(await verdict({ title: 't', status: 'sent' })).toEqual({
      valid: true, errors: [], warnings: [['approver', 'required']],
    });
  });

  it('an author\'s own rule stays a refusal, whatever it reads', async () => {
    expect(await verdict({ title: 't', status: 'closed' })).toMatchObject({ valid: false, errors: [['_record', 'rule_violation']] });
  });

  it('each blank unit beside a quantity, and a wrong unit after a blank one is refused', async () => {
    expect(await verdict({ title: 't', net_weight: 1, volume: 2 })).toEqual({
      valid: true, errors: [], warnings: [['net_unit', 'ERR_UNIT_CODE_REQUIRED'], ['volume_unit', 'ERR_UNIT_CODE_REQUIRED']],
    });
    expect(await verdict({ title: 't', net_weight: 1, volume: 2, volume_unit: 'KILO' })).toEqual({
      valid: false, errors: [['volume_unit', 'ERR_UNIT_CODE_UNKNOWN']], warnings: [['net_unit', 'ERR_UNIT_CODE_REQUIRED']],
    });
  });

  it('each blank currency code beside an amount', async () => {
    expect(await verdict({ title: 't', price: 1, total: 2 })).toEqual({
      valid: true, errors: [], warnings: [['price_code', 'ERR_CURRENCY_CODE_REQUIRED'], ['total_code', 'ERR_CURRENCY_CODE_REQUIRED']],
    });
  });

  it('a blank document date; a missing exchange rate stays a refusal', async () => {
    expect(await verdict({ title: 't', total: 2, total_code: 'USD' })).toEqual({
      valid: true, errors: [], warnings: [['order_date', 'required']],
    });
    expect(await verdict({ title: 't', total: 2, total_code: 'USD', order_date: '2026-03-01' })).toEqual({
      valid: false, errors: [['total', 'ERR_EXCHANGE_RATE_MISSING']], warnings: [],
    });
  });

  it('an update that clears a required field or a unit', async () => {
    expect(await verdict({ id: 'o1', title: null, net_unit: null }, 'update')).toEqual({
      valid: true, errors: [], warnings: [['title', 'required'], ['net_unit', 'ERR_UNIT_CODE_REQUIRED']],
    });
  });

  it('a code the row reads off its parent is no field a hook can fill', async () => {
    const { engine } = await boot(declares({ object: 'child_line' }));
    const [row] = (await engine.validate('child_line', { title: 't', header: 'h1', amount: 1 })).results;
    expect(said(row!)).toEqual({ valid: false, errors: [['header.currency_code', 'ERR_CURRENCY_CODE_REQUIRED']], warnings: [] });
  });
});
