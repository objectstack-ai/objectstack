// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44307] A roll-up under a stored computed field is recomputed once per
// batch when no value the field takes on the way can be refused, and after
// each line otherwise. Every case runs one by one, in the `/batch` scope and
// in the bulk update's, and the answer is the one-by-one answer each time.

import { AsyncLocalStorage } from 'node:async_hooks';
import { describe, it, expect } from 'vitest';
import { ObjectQL } from './engine.js';
import { applyDriverQueryInMemory } from './driver-query-in-memory.js';
import { computedFieldClass, conversionsPassed, type ConvertingAmount } from './summary-computed-values.js';

type Row = Record<string, any>;
type Fields = Record<string, Row>;

function makeDriver() {
  const stores = new Map<string, Map<string, Row>>();
  const storeFor = (o: string) => {
    let s = stores.get(o);
    if (!s) { s = new Map(); stores.set(o, s); }
    return s;
  };
  const select = (o: string, ast: any) =>
    applyDriverQueryInMemory([...storeFor(o).values()], { where: ast?.where, orderBy: ast?.orderBy, limit: ast?.limit, offset: ast?.offset });
  let n = 0;
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async syncSchema() {},
    async execute(command: () => void) { command(); return null; },
    async find(o: string, ast: any) { return select(o, ast).map((r: Row) => ({ ...r })); },
    async findOne(o: string, ast: any) { const [r] = select(o, { ...ast, limit: 1 }); return r ? { ...r } : null; },
    async count(o: string, ast: any) { return select(o, ast).length; },
    async create(o: string, data: Row) { n += 1; const id = data.id ?? `r_${n}`; const row = { ...data, id }; storeFor(o).set(id, row); return { ...row }; },
    async update(o: string, id: string, data: Row) { const row = { ...storeFor(o).get(id), ...data, id }; storeFor(o).set(id, row); return { ...row }; },
    async delete(o: string, id: string) { return storeFor(o).delete(id); },
    async beginTransaction() { return { __trx: true }; }, async commit() {}, async rollback() {},
  };
  return { driver, storeFor };
}

/** `showcase_invoice.amount`, whole. */
const SHOWCASE_AMOUNT = "record.currency_code == null || record.currency_code == '' ? null : double(round((record.total == null ? 0 : record.total) * (1 + (record.tax_rate == null ? 0 : record.tax_rate) / 100) * 100)) / 100";
const RECORD_CURRENCY = { currencyMode: 'record', currencyField: 'currency_code' };
const HOME = { field: 'amount_home', rateDate: 'invoice_date', rateField: 'amount_rate' };
const TOTAL = { type: 'summary', summaryOperations: { object: 'line', field: 'amount', function: 'sum' } };
const INVOICE: Fields = {
  name: { type: 'text' },
  tax_rate: { type: 'number' },
  total: { ...TOTAL, currencyConfig: RECORD_CURRENCY },
  currency_code: { type: 'text', valueDomain: 'iso_4217_currency' },
  invoice_date: { type: 'date' },
  amount: { type: 'currency', expression: SHOWCASE_AMOUNT, currencyConfig: { ...RECORD_CURRENCY, homeAmount: HOME } },
  amount_home: { type: 'currency', readonly: true },
  amount_rate: { type: 'number', readonly: true },
};
const LINE: Fields = { amount: { type: 'number' }, note: { type: 'text' }, inv: { type: 'master_detail', reference: 'inv', deleteBehavior: 'cascade' } };
const USD = { id: 'i1', name: 'A', currency_code: 'USD', invoice_date: '2026-03-15', tax_rate: 10 };

interface Rig { engine: ObjectQL; storeFor: (o: string) => Map<string, Row>; /** Driver writes of `inv` rows. */ writes: () => number }
interface Case { inv?: Fields; line?: Fields; more?: Array<{ name: string } & Row>; header?: Row; lines?: number[]; setup?: (rig: Rig) => void }

async function rigOf({ inv = INVOICE, line = LINE, more = [], header = USD, lines = [], setup }: Case): Promise<Rig> {
  const { driver, storeFor } = makeDriver();
  let writes = 0;
  const update = driver.update;
  const notNull = Object.keys(inv).filter((name) => inv[name]!.storage?.notNull);
  driver.update = async (o: string, id: string, data: Row) => {
    if (o === 'inv') writes += 1;
    // What a column declared `storage: { notNull: true }` answers a null.
    const empty = o === 'inv' ? notNull.find((name) => data[name] === null) : undefined;
    if (empty) throw Object.assign(new Error(`NOT NULL constraint failed: inv.${empty}`), { code: 'SQLITE_CONSTRAINT_NOTNULL' });
    return await update(o, id, data);
  };
  const engine = new ObjectQL();
  engine.registerDriver(driver, true);
  await engine.init();
  engine.setHomeLocalizationResolver(async () => ({ currency: 'CNY' }));
  engine.registry.registerObject({ name: 'sys_exchange_rate', fields: { currency: { type: 'text' }, rate: { type: 'number' }, effective_date: { type: 'date' } } } as any);
  engine.registry.registerObject({ name: 'inv', fields: inv } as any);
  engine.registry.registerObject({ name: 'line', fields: line } as any);
  for (const object of more) engine.registry.registerObject(object as any);
  storeFor('sys_exchange_rate').set('usd', { id: 'usd', currency: 'USD', effective_date: '2026-01-01', rate: 0.5 });
  await engine.insert('inv', { ...header });
  for (const [i, amount] of lines.entries()) await engine.insert('line', { id: `s${i}`, inv: 'i1', amount });
  setup?.({ engine, storeFor, writes: () => writes });
  writes = 0;
  return { engine, storeFor, writes: () => writes };
}

/** What a caller sees of a refusal, and of the parent write inside a roll-up's. */
function reasonOf(error: any): string {
  const inner = error?.failures?.[0]?.error ?? error;
  return String(inner?.code ?? inner?.message);
}

/**
 * Node 22 copies every storage that ever ran onto each new promise, and an
 * engine owns several, so each engine of this file slows all later ones: the
 * 120 random batches below took 12.6 s without this, and 2.4 s with it.
 * Called once a run's outcome has been read.
 */
function release(engine: ObjectQL): void {
  for (const own of Object.values(engine)) if (own instanceof AsyncLocalStorage) own.disable();
}

type Batch = (rig: Rig, line: (amount: number, over?: Row) => Promise<unknown>) => Promise<unknown>;
interface Outcome { refused?: string; inv: Row[]; lines: Row[] }
const MODES = [['the /batch scope', true], ['the bulk update scope', false]] as const;

async function outcomeOf(on: Case, batch: Batch, readsCurrent?: boolean): Promise<Outcome & { writes: number }> {
  const rig = await rigOf(on);
  let n = 0;
  const work = () => batch(rig, (amount, over) => { n += 1; return rig.engine.insert('line', { id: `n${n}`, inv: 'i1', amount, ...over }); });
  let refused: string | undefined;
  try {
    await (readsCurrent === undefined ? work() : rig.engine.deferSummaryRecompute(work, { readsCurrent }));
  } catch (error) { refused = reasonOf(error); }
  const all = (o: string) => [...rig.storeFor(o).values()].map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !/^(created|updated)_/.test(k))));
  // A refused batch is rolled back by its caller, so only its reason counts.
  const outcome = { refused, inv: refused ? [] : all('inv'), lines: refused ? [] : all('line'), writes: rig.writes() };
  release(rig.engine);
  return outcome;
}

/** One by one, then in each scope: the same answer. Returns the parent writes of each. */
async function sameEveryWay(on: Case, batch: Batch): Promise<{ refused?: string; one: number; batch: number; bulk: number; inv: Row[] }> {
  const { writes: one, ...expected } = await outcomeOf(on, batch);
  const writes: number[] = [];
  for (const [name, readsCurrent] of MODES) {
    const { writes: w, ...outcome } = await outcomeOf(on, batch, readsCurrent);
    expect(outcome, name).toEqual(expected);
    writes.push(w);
  }
  return { refused: expected.refused, one, batch: writes[0]!, bulk: writes[1]!, inv: expected.inv };
}

const add = (...amounts: number[]): Batch => async (_rig, line) => { for (const amount of amounts) await line(amount); };

describe('[#44307] the showcase invoice in a batch', () => {
  it('ten lines on a stored invoice write it twice: the first line converts it, the end recomputes', async () => {
    const seen = await sameEveryWay({}, add(1, 2, 3, 4, 5, 6, 7, 8, 9, 10));
    expect(seen).toMatchObject({ one: 10, batch: 2, bulk: 2, refused: undefined });
    expect(seen.inv[0]).toMatchObject({ total: 55, amount: 60.5, amount_home: 121, amount_rate: 0.5 });
  });

  it('an invoice created in the batch has converted itself, so its lines write it once', async () => {
    const batch: Batch = async ({ engine }, line) => {
      await engine.insert('inv', { ...USD, id: 'i2' });
      for (let i = 1; i <= 10; i += 1) await line(i, { inv: 'i2' });
    };
    expect(await sameEveryWay({}, batch)).toMatchObject({ one: 10, batch: 1, bulk: 1, refused: undefined });
  });

  it('updated, moved and deleted lines count as added ones do', async () => {
    const batch: Batch = async ({ engine }) => {
      for (const i of [0, 1, 2, 3]) await engine.update('line', { id: `s${i}`, amount: 100 + i });
      await engine.update('line', { id: 's4', inv: null });
      for (const i of [5, 6]) await engine.delete('line', { where: { id: `s${i}` } });
    };
    const seen = await sameEveryWay({ lines: [1, 2, 3, 4, 5, 6, 7, 8] }, batch);
    expect(seen).toMatchObject({ one: 7, batch: 2, bulk: 2, refused: undefined });
    expect(seen.inv[0]).toMatchObject({ total: 414 });
  });

  it('a line change that names no field of the roll-up neither recomputes nor converts the invoice (#44309)', async () => {
    const setup: Case['setup'] = ({ storeFor }) => { storeFor('sys_exchange_rate').clear(); };
    const notes: Batch = async ({ engine }) => { for (const id of ['s0', 's1', 's2']) await engine.update('line', { id, note: 'x' }); };
    // With no rate left, one recompute would be refused.
    expect(await sameEveryWay({ lines: [1, 2, 3], setup }, notes)).toMatchObject({ one: 0, batch: 0, bulk: 0, refused: undefined });
    // Nor does it stand for the conversion the next line owes.
    expect((await sameEveryWay({ lines: [1, 2, 3], setup }, async (rig, line) => { await notes(rig, line); await line(10); await line(-10); })).refused).toBe('ERR_EXCHANGE_RATE_MISSING');
    expect(await sameEveryWay({ lines: [1, 2, 3] }, async (rig, line) => {
      await notes(rig, line);
      for (const id of ['s0', 's1', 's2']) await rig.engine.update('line', { id, note: 'y', amount: 5 });
    })).toMatchObject({ one: 3, batch: 2, bulk: 2, refused: undefined });
  });

  it('an invoice in the home currency converts at 1, and is written twice', async () => {
    expect(await sameEveryWay({ header: { ...USD, currency_code: 'CNY' } }, add(1, 2, 3, 4))).toMatchObject({ one: 4, batch: 2, bulk: 2 });
  });

  it.each([['null', null], ['empty', '']])('an invoice whose code is %s answers as one by one', async (_name, currency_code) => {
    const plain = { ...INVOICE, total: TOTAL };
    // Its amount is null whatever the lines are, so nothing is ever converted.
    expect(await sameEveryWay({ inv: plain, header: { ...USD, currency_code } }, add(1, 2, 3, 4))).toMatchObject({ one: 4, batch: 2, bulk: 2, refused: undefined });
    // …and with the roll-up in the invoice's currency, whatever the engine says of that.
    await sameEveryWay({ header: { ...USD, currency_code } }, add(10, -10));
  });

  it('two invoices whose lines alternate each convert once', async () => {
    const batch: Batch = async ({ engine }, line) => {
      await engine.insert('inv', { ...USD, id: 'i2', currency_code: 'CNY' });
      for (let i = 1; i <= 5; i += 1) { await line(i); await line(i * 2, { inv: 'i2' }); }
    };
    expect(await sameEveryWay({}, batch)).toMatchObject({ one: 10, batch: 3, bulk: 3, refused: undefined });
  });

  it('a read of the home amount in the middle of a /batch answers the lines before it', async () => {
    const rig = await rigOf({});
    await rig.engine.deferSummaryRecompute(async () => {
      for (const amount of [1, 2, 3]) await rig.engine.insert('line', { inv: 'i1', amount });
      const [row] = await rig.engine.find('inv', { where: { id: 'i1' }, fields: ['id', 'amount_home'] }) as Row[];
      expect(row!.amount_home).toBe(13.2);
    }, { readsCurrent: true });
  });
});

describe('[#44307] a refusal or a value one by one gives stays', () => {
  const noRate: Case['setup'] = ({ storeFor }) => { storeFor('sys_exchange_rate').clear(); };

  it.each<[string, Case, Batch, string | undefined]>([
    ['no rate, a line taken back', { setup: noRate }, add(10, -10), 'ERR_EXCHANGE_RATE_MISSING'],
    ['no rate, a first line of nothing', { setup: noRate }, add(0, 10, -10), 'ERR_EXCHANGE_RATE_MISSING'],
    ['no home currency', { setup: ({ engine }) => engine.setHomeLocalizationResolver(async () => undefined) }, add(10, -10), 'ERR_HOME_CURRENCY_UNSET'],
    ['no document date', { setup: ({ storeFor }) => { storeFor('inv').get('i1')!.invoice_date = null; } }, add(10, -10), 'VALIDATION_FAILED'],
    ['a rate corrected before the batch', { lines: [5], setup: ({ storeFor }) => { storeFor('sys_exchange_rate').get('usd')!.rate = 0.25; } }, add(10, -10), undefined],
    ['a rate deleted in the batch', {}, async ({ engine }, line) => {
      await line(1); await line(2);
      await engine.delete('sys_exchange_rate', { where: { id: 'usd' } });
      await line(10); await line(-10);
    }, 'ERR_EXCHANGE_RATE_MISSING'],
    ['a rate corrected in the batch', {}, async ({ engine }, line) => {
      await line(1); await line(2);
      await engine.update('sys_exchange_rate', { id: 'usd', rate: 0.25 });
      await line(10); await line(-10);
    }, undefined],
    ['a rate corrected and no line after it', {}, async ({ engine }, line) => {
      await line(1); await line(2);
      await engine.update('sys_exchange_rate', { id: 'usd', rate: 0.25 });
    }, undefined],
    ['a rate deleted by a raw command', {}, async ({ engine, storeFor }, line) => {
      await line(1); await line(2);
      await engine.execute((() => { storeFor('sys_exchange_rate').clear(); }) as never);
      await line(10); await line(-10);
    }, 'ERR_EXCHANGE_RATE_MISSING'],
    ['a rate deleted by a raw command with nothing pending', {}, async ({ engine, storeFor }, line) => {
      await line(1);
      await engine.execute((() => { storeFor('sys_exchange_rate').clear(); }) as never);
      await line(10); await line(-10);
    }, 'ERR_EXCHANGE_RATE_MISSING'],
    ['a refused update of the invoice, then a corrected rate', {}, async ({ engine }, line) => {
      await line(1); await line(2);
      await engine.update('inv', { id: 'i1', currency_code: 'EUR' }).catch(() => undefined);
      await engine.update('sys_exchange_rate', { id: 'usd', rate: 0.25 });
    }, undefined],
    ['an invoice updated to where it has no amount, under a currency without a rate', {
      inv: { ...INVOICE, amount: { ...INVOICE.amount, expression: 'record.total + record.tax_rate > 100.0 ? null : double(round(record.total))' } },
    }, async ({ engine }, line) => {
      await line(1);
      await engine.update('inv', { id: 'i1', tax_rate: 200, currency_code: 'EUR' });
      await line(-150); await line(150);
    }, 'ERR_EXCHANGE_RATE_MISSING'],
    ['the invoice given a currency without a rate', {}, async ({ engine }, line) => {
      await line(1); await line(2);
      await engine.update('inv', { id: 'i1', currency_code: 'EUR' });
    }, 'ERR_EXCHANGE_RATE_MISSING'],
    ['the invoice given a date before any rate, in the middle', { lines: [3] }, async ({ engine }, line) => {
      await line(1); await line(-1);
      await engine.update('inv', { id: 'i1', invoice_date: '2025-01-01' }).catch(() => undefined);
      await line(5); await line(-5);
    }, undefined],
    ['the invoice given a tax rate in the middle', {}, async ({ engine }, line) => {
      await line(1); await line(2);
      await engine.update('inv', { id: 'i1', tax_rate: 20 });
      await line(3); await line(4);
    }, undefined],
    ['the invoice deleted after its lines', {}, async ({ engine }, line) => {
      await line(1); await line(2);
      await engine.delete('inv', { where: { id: 'i1' } });
    }, undefined],
  ])('%s', async (_name, on, batch, refused) => {
    expect((await sameEveryWay(on, batch)).refused).toBe(refused);
  });

  it('an update that names a currency and is then refused proves nothing for the stored one', async () => {
    // The stored code has no rate; the refused update's code has one, and
    // converts before a rule of the invoice refuses the row.
    const on: Case = {
      inv: { ...INVOICE, name: { type: 'text', maxLength: 5 } },
      setup: ({ storeFor }) => { storeFor('inv').get('i1')!.currency_code = 'EUR'; },
    };
    const hook = (rig: Rig) => rig.engine.registerHook('afterUpdate', async (ctx: any) => { if (ctx.input.data.name === 'bad') throw new Error('refused after the write'); }, { object: 'inv' });
    const batch: Batch = async (rig, line) => {
      hook(rig);
      await rig.engine.update('inv', { id: 'i1', currency_code: 'USD', name: 'bad' }).catch(() => {
        rig.storeFor('inv').get('i1')!.currency_code = 'EUR'; // the caller's rollback
      });
      await line(10); await line(-10);
    };
    expect((await sameEveryWay(on, batch)).refused).toBe('ERR_EXCHANGE_RATE_MISSING');
  });

  it('an update rolled back with a transaction of its own proves nothing', async () => {
    const setup: Case['setup'] = ({ storeFor }) => { storeFor('inv').get('i1')!.currency_code = 'EUR'; };
    const batch: Batch = async ({ engine, storeFor }, line) => {
      await engine.transaction(async (ctx: any) => {
        await engine.update('inv', { id: 'i1', currency_code: 'USD' }, { context: ctx } as never);
        throw new Error('rolled back');
      }).catch(() => { storeFor('inv').get('i1')!.currency_code = 'EUR'; });
      await line(10); await line(-10);
    };
    expect((await sameEveryWay({ setup }, batch)).refused).toBe('ERR_EXCHANGE_RATE_MISSING');
  });

  it('a hook that deletes the rate while an invoice is created leaves it unproved', async () => {
    const batch: Batch = async ({ engine }, line) => {
      engine.registerHook('afterInsert', async () => { await engine.delete('sys_exchange_rate', { where: { id: 'usd' } }); }, { object: 'inv' });
      await engine.insert('inv', { ...USD, id: 'i2' });
      await line(10, { inv: 'i2' }); await line(-10, { inv: 'i2' });
    };
    expect((await sameEveryWay({}, batch)).refused).toBe('ERR_EXCHANGE_RATE_MISSING');
  });

  it('a hook on the invoice that deletes the rate ends the proof it runs beside', async () => {
    const batch: Batch = async (rig, line) => {
      rig.engine.registerHook('afterUpdate', async () => { rig.storeFor('sys_exchange_rate').size && await rig.engine.delete('sys_exchange_rate', { where: { id: 'usd' } }); }, { object: 'inv' });
      await line(1); await line(10); await line(-10);
    };
    expect((await sameEveryWay({}, batch)).refused).toBe('ERR_EXCHANGE_RATE_MISSING');
  });

  it('a hook run while the batch settles early ends the proofs too', async () => {
    // The read in the middle settles; that recompute's hook deletes the rate.
    const batch: Batch = async (rig, line) => {
      await line(1); await line(2);
      rig.engine.registerHook('afterUpdate', async (ctx: any) => { if (ctx.input.data.total === 6) await rig.engine.delete('sys_exchange_rate', { where: { id: 'usd' } }); }, { object: 'inv' });
      await line(3);
      await rig.engine.find('inv', { where: { id: 'i1' } });
      await line(10); await line(-10);
    };
    const { refused } = await outcomeOf({}, batch);
    expect(refused).toBe('ERR_EXCHANGE_RATE_MISSING');
    expect((await outcomeOf({}, batch, true)).refused).toBe(refused);
  });

  it('a line whose invoice lost its proof after it was saved is still converted before the rate goes', async () => {
    // The invoice's own hook saves the line while the update stands, then the update fails and proves nothing.
    const batch: Batch = async ({ engine }, line) => {
      engine.registerHook('afterUpdate', async (ctx: any) => {
        if (ctx.input.data.name !== 'bad') return;
        await line(10);
        throw new Error('refused after the write');
      }, { object: 'inv' });
      await engine.update('inv', { id: 'i1', currency_code: 'USD', name: 'bad' }).catch(() => {});
      await engine.delete('sys_exchange_rate', { where: { id: 'usd' } });
    };
    expect((await sameEveryWay({}, batch)).refused).toBeUndefined();
  });

  const NUMBER = (field: Row): Case => ({ inv: { name: { type: 'text' }, total: TOTAL, out: field }, header: { id: 'i1', name: 'A' } });
  it.each<[string, Case, Batch, boolean]>([
    ['a maximum', NUMBER({ type: 'number', max: 5, expression: 'double(round(record.total == null ? 0 : record.total))' }), add(9, -9), true],
    ['an unrounded quotient', NUMBER({ type: 'number', expression: 'double(record.total) / (double(record.total) - 1.0)' }), add(1, 1), true],
    ['a NOT NULL column', NUMBER({ type: 'number', storage: { notNull: true }, expression: 'record.total > 5 ? null : double(round(record.total))' }), add(9, -9), true],
    ['a unique index', { ...NUMBER({ type: 'number', unique: true, expression: 'double(round(record.total))' }) }, add(9, -9), false],
  ])('%s keeps the recompute per line', async (_name, on, batch, refuses) => {
    const seen = await sameEveryWay(on, batch);
    expect(seen.refused !== undefined).toBe(refuses);
    expect(seen).toMatchObject({ batch: seen.one, bulk: seen.one });
  });

  it.each<[string, Row]>([
    ['a yes/no', { type: 'boolean', expression: 'record.total > 5' }],
    ['a rounded number', { type: 'number', scale: 2, expression: 'record.total == null ? null : double(round(record.total * 1.1 * 100.0)) / 100' }],
  ])('%s with no constraint is recomputed once', async (_name, field) => {
    expect(await sameEveryWay(NUMBER(field), add(9, -9, 3, 4))).toMatchObject({ one: 4, batch: 1, bulk: 1, refused: undefined });
  });
});

describe('[#44307] a rule that reads the total or a field calculated from it is judged after each line', () => {
  const lineRule = (expression: string): Case => ({ line: { ...LINE, note: { type: 'text', requiredWhen: expression } } });
  const invRule = (expression: string): Case => ({ inv: { ...INVOICE, name: { type: 'text', requiredWhen: expression } }, header: { ...USD, name: null } });
  it.each<[string, Case, Batch]>([
    ['a line rule on `parent.total`', lineRule('parent.total > 5'), add(1, 50, 1)],
    ['a line rule on `parent.amount`', lineRule('parent.amount > 5'), add(1, 50, 1)],
    ['a line rule on `parent.amount_home`', lineRule('parent.amount_home > 5'), add(1, 50, 1)],
    ['a line rule on `parent.amount_rate`', { ...lineRule('parent.amount_rate == 0.5'), setup: ({ storeFor }) => { storeFor('inv').get('i1')!.amount_rate = null; } }, add(50, 1, 1)],
    ['the invoice\'s rule on its total', invRule('record.total > 5'), add(1, 50, -50)],
    ['the invoice\'s rule on its amount', invRule('record.amount > 5'), add(1, 50, -50)],
    ['the invoice\'s rule on its home amount', invRule('record.amount_home > 5'), add(1, 50, -50)],
  ])('%s', async (_name, on, batch) => {
    const seen = await sameEveryWay(on, batch);
    expect(seen.refused, JSON.stringify(seen)).toBeDefined();
    expect(seen).toMatchObject({ batch: seen.one, bulk: seen.one });
  });

  it.each<[string, Fields]>([
    ['the total', { total: { ...TOTAL, max: 5 } }],
    ['the total\'s column', { total: { ...TOTAL, storage: { notNull: true } } }],
    ['the amount', { amount: { ...INVOICE.amount, max: 5 } }],
    ['the home amount', { amount_home: { type: 'currency', readonly: true, max: 5 } }],
  ])('a bound on %s keeps the recompute per line', async (_name, over) => {
    const seen = await sameEveryWay({ inv: { ...INVOICE, ...over } }, add(1, 1, 1));
    expect(seen).toMatchObject({ one: 3, batch: 3, bulk: 3 });
  });

  it.each(['value', 'amount_home'])('a roll-up over rows of its own object, summing their %s, answers as one by one', async (field) => {
    const inv: Fields = {
      ...INVOICE, value: { type: 'number' }, up: { type: 'lookup', reference: 'inv' },
      total: { type: 'summary', summaryOperations: { object: 'inv', field, function: 'sum', relationshipField: 'up' } },
    };
    const batch: Batch = async ({ engine }) => {
      for (const [id, up, value] of [['a', 'i1', 5], ['b', 'a', 7], ['c', 'a', -7], ['d', 'i1', 1]] as const) await engine.insert('inv', { ...USD, id, up, value });
      await engine.update('inv', { id: 'b', value: 9 });
      await engine.update('inv', { id: 'c', up: 'i1' });
    };
    expect((await sameEveryWay({ inv }, batch)).refused).toBeUndefined();
  });

  it('a roll-up whose line roll-up feeds it is recomputed per write', async () => {
    // line → item.sum → inv.total → amount: the invoice moves through a row in between.
    const on: Case = {
      line: { inv: { type: 'master_detail', reference: 'inv' }, amount: { type: 'summary', summaryOperations: { object: 'part', field: 'price', function: 'sum' } } },
      more: [{ name: 'part', fields: { price: { type: 'number' }, line: { type: 'master_detail', reference: 'line' } } }],
      setup: ({ storeFor }) => { storeFor('line').set('l1', { id: 'l1', inv: 'i1', amount: 0 }); storeFor('sys_exchange_rate').clear(); },
    };
    const batch: Batch = async ({ engine }) => { for (const price of [10, -10]) await engine.insert('part', { line: 'l1', price }); };
    expect((await sameEveryWay(on, batch)).refused).toBeDefined();
  });
});

describe('[#44307] random batches answer as one by one', () => {
  /** A small deterministic generator, so a failure names its seed. */
  const random = (seed: number) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };

  // 120 seeds in four cases, so that a slow runner has the time limit four times.
  // The seeds are fixed: 4, 3, 6 and 5 of the 30 are refused.
  it.each([[1, 30], [31, 60], [61, 90], [91, 120]])('seeds %i to %i, over lines, currencies, dates and rates', async (first, last) => {
    let refusals = 0;
    for (let seed = first; seed <= last; seed += 1) {
      const draw = random(seed);
      const steps = Array.from({ length: 2 + Math.floor(draw() * 6) }, () => [draw(), draw(), draw()] as const);
      const currency_code = ['USD', 'CNY', 'EUR', null][Math.floor(draw() * 4)];
      const batch: Batch = async ({ engine, storeFor }, line) => {
        for (const [kind, size, pick] of steps) {
          const amount = [0, 10, -10, 0.005, 1e12, Math.round(size * 1000) / 10][Math.floor(pick * 6)]!;
          if (kind < 0.6) await line(amount);
          else if (kind < 0.7) await engine.update('line', { id: 's0', amount });
          else if (kind < 0.75 && storeFor('line').has('s1')) await engine.delete('line', { where: { id: 's1' } });
          else if (kind < 0.82) await engine.update('inv', { id: 'i1', tax_rate: Math.floor(size * 20) });
          else if (kind < 0.88) await engine.update('inv', { id: 'i1', currency_code: size < 0.5 ? 'USD' : 'CNY' });
          else if (kind < 0.94) await engine.update('sys_exchange_rate', { id: 'usd', rate: 0.1 + size });
          else await engine.update('sys_exchange_rate', { id: 'usd', effective_date: size < 0.5 ? '2026-01-01' : '2027-01-01' });
        }
      };
      // Laid under the engine, which refuses an invoice in euros: they have no rate.
      const setup: Case['setup'] = ({ storeFor }) => { storeFor('inv').get('i1')!.currency_code = currency_code; for (const id of ['s0', 's1']) storeFor('line').set(id, { id, inv: 'i1', amount: 0 }); };
      try {
        if ((await sameEveryWay({ inv: { ...INVOICE, total: TOTAL }, setup }, batch)).refused) refusals += 1;
      } catch (error) { throw new Error(`seed ${seed}: ${(error as Error).message}`); }
    }
    expect(refusals).toBeGreaterThanOrEqual(2);
    expect(refusals).toBeLessThanOrEqual(15);
  }, 60_000);
});

describe('[#44307] computedFieldClass', () => {
  const classOf = (def: Row, others: Fields = {}, indexed: string[] = []) =>
    computedFieldClass('inv', 'out', { total: TOTAL, base: { type: 'number' }, ...others, out: def } as never, new Set(indexed));
  const rounded = (over: Row = {}): Row => ({ type: 'number', expression: 'double(round(record.total * 100.0)) / 100', ...over });

  it.each<[string, Row, Fields?, string[]?]>([
    ['a comparison', { type: 'boolean', expression: "record.total > 5 && record.base != null || !(record.total in [1, 2])" }],
    ['a yes/no choice', { type: 'boolean', expression: 'record.total == null ? null : record.total > 5 ? true : false' }],
    ['a rounded number', rounded()],
    ['a rounded number with a scale', rounded({ scale: 2 })],
    ['floor and ceil', { type: 'currency', expression: 'record.total > 0 ? double(floor(record.total)) : double(ceil(record.total))' }],
    ['a computed field declared before it', rounded({ expression: 'double(round(record.net))' }), { net: rounded() }],
    ['a column that says it may be empty', rounded({ storage: { notNull: false } })],
    ['the CEL envelope', rounded({ expression: { dialect: 'cel', source: 'double(round(record.total))' } })],
  ])('%s rests', (_name, def, others, indexed) => {
    expect(classOf(def, others, indexed)).toBe('rests');
  });

  it.each<[string, Row, Fields?, string[]?]>([
    ['a sum', rounded({ expression: 'record.total + record.base' })],
    ['a division by a field', rounded({ expression: 'double(round(record.total)) / record.base' })],
    ['a division by less than one', rounded({ expression: 'double(round(record.total)) / 0.5' })],
    ['a rounded branch beside a raw one', rounded({ expression: 'record.base > 1 ? record.total : double(round(record.total))' })],
    ['a constraint', rounded({ min: 0 })],
    ['a NOT NULL column', rounded({ storage: { notNull: true } })],
    ['a unique index', rounded(), {}, ['out']],
    ['a text', { type: 'text', expression: "record.total > 5 ? 'a' : 'b'" }],
    ['a select', { type: 'select', options: [], expression: "record.total > 5 ? 'a' : 'b'" }],
    ['a yes/no type answering a number', { type: 'boolean', expression: 'record.total' }],
    ['another row', rounded({ expression: 'double(round(record.account.credit))' }), { account: { type: 'lookup', reference: 'account' } }],
    ['the clock', { type: 'boolean', expression: 'today() == null || record.total > 5' }],
    ['the user', { type: 'boolean', expression: "current_user.id == 'x' || record.total > 5" }],
    ['a field it does not have', rounded({ expression: 'double(round(record.nothing))' })],
    ['a formula', rounded({ expression: 'double(round(record.f))' }), { f: { type: 'formula', expression: 'record.total' } }],
    ['a computed field that counts', rounded({ expression: 'double(round(record.net))' }), { net: rounded({ max: 5 }) }],
    ['an expression that does not parse', rounded({ expression: 'double(round(' })],
  ])('%s counts', (_name, def, others, indexed) => {
    expect(classOf(def, others, indexed)).toBe('counts');
  });

  it('a computed field declared after the one that reads it counts: it is read as it was', () => {
    expect(computedFieldClass('inv', 'out', { total: TOTAL, out: rounded({ expression: 'double(round(record.net))' }), net: rounded() } as never, new Set())).toBe('counts');
  });

  const invoiceClass = (over: Fields = {}, indexed: string[] = []) => computedFieldClass('inv', 'amount', { ...INVOICE, ...over } as never, new Set(indexed));
  it('the showcase amount converts, from its code into its home amount', () => {
    expect(invoiceClass()).toEqual({ object: 'inv', amountField: 'amount', codeField: 'currency_code', homeField: 'amount_home', nullForCode: [null, ''] });
    expect(invoiceClass({ amount: { type: 'currency', expression: 'double(round(record.total))', currencyConfig: RECORD_CURRENCY } }))
      .toEqual({ object: 'inv', amountField: 'amount', codeField: 'currency_code', homeField: undefined, nullForCode: [] });
  });
  it.each<[string, Fields, string[]?]>([
    ['a bound on the home amount', { amount_home: { type: 'currency', max: 5 } }],
    ['a NOT NULL column for the rate', { amount_rate: { type: 'number', storage: { notNull: true } } }],
    ['a unique index on the rate', {}, ['amount_rate']],
    ['a code on the parent', { amount: { ...INVOICE.amount!, currencyConfig: { currencyMode: 'record', currencyField: 'parent.currency_code' } }, parent: { type: 'master_detail', reference: 'p' } }],
    ['a computed code', { currency_code: { type: 'text', expression: "record.total > 5 ? 'USD' : 'EUR'" } }],
    ['its own home amount', { amount: { ...INVOICE.amount!, expression: 'double(round(record.amount_home))' } }],
  ])('%s makes it count', (_name, over, indexed) => {
    expect(invoiceClass(over, indexed)).toBe('counts');
  });
});

describe('[#44307] conversionsPassed', () => {
  const amount: ConvertingAmount = { object: 'inv', amountField: 'amount', codeField: 'code', homeField: 'home', nullForCode: [null] };
  it.each<[string, ConvertingAmount, Row, Row, boolean]>([
    ['a home amount this write made', amount, { code: 'USD' }, { home: 2 }, true],
    ['a home amount only stored', amount, { code: 'USD', home: 2 }, {}, false],
    ['an amount of nothing', amount, { code: 'USD' }, { home: null }, false],
    ['no code, answered null', amount, { code: null }, {}, true],
    ['an empty code, not answered', amount, { code: '' }, {}, false],
    ['a blank code', amount, { code: ' ' }, {}, false],
    ['a row that does not carry its code', amount, {}, { home: 2 }, false],
    ['no home amount declared', { ...amount, homeField: undefined }, { code: 'USD' }, {}, true],
    ['a code that is none', { ...amount, homeField: undefined }, { code: 'XYZ1' }, {}, false],
  ])('%s', (_name, a, image, filled, passed) => {
    expect(conversionsPassed(a, image, filled)).toBe(passed);
  });
});
