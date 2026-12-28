// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44307] The showcase invoice, saved with ten lines through `POST /batch`,
// recomputes its total once. Its stored `amount` is calculated from that total
// and converted into the home currency, which used to hold the recompute at
// one per line. On the real app and the real HTTP stack, so this also goes red
// when the invoice is given a constraint, a rule or an expression that puts
// it back to a recompute per line. Each case runs twice on one build, once as
// shipped and once on an engine without `deferSummaryRecompute`, and both
// must store and answer alike.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';

const SYS = { isSystem: true } as const;

describe('[#44307] showcase: an invoice and its lines in one POST /batch', () => {
  let stack: VerifyStack;
  let ql: any;
  let admin: string;
  let shipped: unknown;
  let account: string;
  let product: string;
  const sql: string[] = [];

  beforeAll(async () => {
    stack = await bootShowcase();
    admin = await stack.signIn();
    ql = await stack.kernel.getServiceAsync('objectql');
    shipped = ql.deferSummaryRecompute;
    account = (await ql.insert('showcase_account', { name: 'Batch Co', status: 'active' }, { context: SYS })).id;
    product = (await ql.insert('showcase_product', { name: 'Widget' }, { context: SYS })).id;
    ql.getDriverForObject('showcase_invoice').knex.on('query', (q: { sql: string }) => { sql.push(q.sql); });
    // The first batch of a process also fills caches; it is not one to count.
    await save('once', newInvoice([1]));
  }, 180_000);

  afterAll(async () => { await stack?.stop(); });

  const line = (invoice: unknown, unit_price: number) => ({ object: 'showcase_invoice_line', action: 'create', data: { invoice, product, quantity: 1, unit_price, description: 'l' } });
  const newInvoice = (prices: number[], over = {}) => [
    { object: 'showcase_invoice', action: 'create', data: { name: 'INV-44307', account, status: 'draft', owner: 'admin@objectos.ai', currency_code: 'EUR', invoice_date: '2026-06-15', tax_rate: 10, ...over } },
    ...prices.map((price) => line({ $ref: 0 }, price)),
  ];

  /** Post `operations`; what the batch answered, the invoice it left, and what it cost. */
  async function save(mode: 'once' | 'per line', operations: unknown[], id?: string) {
    ql.deferSummaryRecompute = mode === 'once' ? shipped : undefined;
    const from = sql.length;
    try {
      const res = await stack.apiAs(admin, 'POST', '/batch', { operations });
      const body: any = await res.json();
      const ran = sql.slice(from);
      const stored = await ql.findOne('showcase_invoice', { where: { id: id ?? body.results?.[0]?.id ?? 'none' }, context: SYS });
      return {
        answer: {
          status: res.status, code: body.code ?? body.error?.code,
          stored: stored && { total: stored.total, amount: stored.amount, amount_home: stored.amount_home, amount_rate: stored.amount_rate },
        },
        id: stored?.id as string,
        writes: ran.filter((s) => /^update .showcase_invoice. /i.test(s)).length,
        statements: ran.length,
      };
    } finally {
      ql.deferSummaryRecompute = shipped;
    }
  }
  const TEN = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

  it('a new invoice with ten lines is written once for them', async () => {
    const before = await save('per line', newInvoice(TEN));
    const after = await save('once', newInvoice(TEN));
    expect(before.answer).toMatchObject({ status: 200, stored: { total: 55, amount: 60.5 } });
    expect(before.answer.stored.amount_home).toBeGreaterThan(0);
    expect(after.answer).toEqual(before.answer);
    expect([before.writes, after.writes]).toEqual([10, 1]);
    expect(after.statements).toBeLessThan(before.statements);
  });

  it('ten lines added to a stored invoice write it twice', async () => {
    const run = async (mode: 'once' | 'per line') => {
      const { id } = await save(mode, newInvoice([100]));
      return await save(mode, TEN.map((price) => line(id, price)), id);
    };
    const [before, after] = [await run('per line'), await run('once')];
    expect(before.answer).toMatchObject({ status: 200, stored: { total: 155 } });
    expect(after.answer).toEqual(before.answer);
    expect([before.writes, after.writes]).toEqual([10, 2]);
  });

  it('a currency without a rate on the document date is refused alike', async () => {
    const early = newInvoice([10, 20], { invoice_date: '1990-01-01' });
    const before = await save('per line', early);
    expect(before.answer.status).toBeGreaterThanOrEqual(400);
    expect((await save('once', early)).answer).toEqual(before.answer);
  });

  it('an invoice without a currency is not written for its unpriced lines, and refuses a priced one alike', async () => {
    const unpriced = newInvoice(TEN, { currency_code: null })
      .map((op, i) => (i === 0 ? op : { ...op, data: { ...op.data, unit_price: null } }));
    const [before, after] = [await save('per line', unpriced), await save('once', unpriced)];
    expect(before.answer).toMatchObject({ status: 200, stored: { total: 0, amount: null, amount_home: null } });
    expect(after.answer).toEqual(before.answer);
    // Its total is 0 before and after, and a total that has not moved is not written (#46412).
    expect([before.writes, after.writes]).toEqual([0, 0]);
    expect(after.statements).toBeLessThan(before.statements);
    const priced = newInvoice([10, 20], { currency_code: null });
    const refused = (await save('per line', priced)).answer;
    expect(refused).toMatchObject({ status: 400, code: 'ERR_CURRENCY_CODE_REQUIRED' });
    expect((await save('once', priced)).answer).toEqual(refused);
  });

  // [#44246] `increment` is an engine option with no door of its own in
  // `/batch`, so these run in the two scopes the batch doors open, inside one
  // transaction as they do.
  describe('changes by an amount (`increment`) in a batch', () => {
    type Step = (invoice: string, lines: string[]) => Promise<unknown>;
    const by = (object: string, id: string | undefined, increment: Record<string, number>) => ql.update(object, { id }, {
      context: SYS, increment: Object.fromEntries(Object.entries(increment).map(([field, amount]) => [field, { by: amount }])),
    });
    const qty = (n: number, amount: number): Step => (_invoice, lines) => by('showcase_invoice_line', lines[n], { quantity: amount });
    const tax = (amount: number): Step => (invoice) => by('showcase_invoice', invoice, { tax_rate: amount });
    const add = (unit_price: number): Step => (invoice) => ql.insert('showcase_invoice_line', { invoice, product, quantity: 1, unit_price, description: 'l' }, { context: SYS });

    async function run(steps: Step[], scope?: { readsCurrent: boolean }) {
      const { id } = await save('per line', newInvoice([10, 20, 30]));
      const lines = (await ql.find('showcase_invoice_line', { where: { invoice: id }, orderBy: [{ field: 'unit_price', order: 'asc' }], context: SYS })).map((r: any) => r.id);
      const work = async () => { for (const step of steps) await step(id, lines); };
      const from = sql.length;
      let refused: unknown;
      try {
        await ql.transaction(async () => { await (scope ? ql.deferSummaryRecompute(work, scope) : work()); });
      } catch (error: any) { refused = error.code ?? error.message; }
      const writes = sql.slice(from).filter((s) => /^update .showcase_invoice. /i.test(s)).length;
      const { total, amount, amount_home, amount_rate, tax_rate } = await ql.findOne('showcase_invoice', { where: { id }, context: SYS });
      return { answer: { refused, total, amount, amount_home, amount_rate, tax_rate }, writes };
    }

    it.each<[string, Step[], object, number[]]>([
      ['five line quantities write the invoice twice', [qty(0, 1), qty(1, 1), qty(2, 1), qty(0, 1), qty(1, 1)], { total: 150, amount: 165 }, [5, 2, 2]],
      ['among new lines', [add(1), qty(0, 1), add(2), qty(1, 1), add(3)], { total: 96, amount: 105.6 }, [5, 2, 2]],
      // The first line converts the invoice, so the second is pending when the rate moves.
      ['the tax rate of the invoice, between its lines', [add(1), add(4), tax(10), add(2)], { total: 67, amount: 80.4, tax_rate: 20 }, [4, 4, 4]],
      ['a line that is not there', [add(1), (invoice) => by('showcase_invoice_line', `no-${invoice}`, { quantity: 1 })], { refused: 'RECORD_NOT_FOUND', total: 60, amount: 66 }, []],
    ])('%s', async (_name, steps, stored, writes) => {
      const one = await run(steps);
      const [batch, bulk] = [await run(steps, { readsCurrent: true }), await run(steps, { readsCurrent: false })];
      expect(one.answer).toMatchObject(stored);
      expect(batch.answer).toEqual(one.answer);
      expect(bulk.answer).toEqual(one.answer);
      if (writes.length > 0) expect([one.writes, batch.writes, bulk.writes]).toEqual(writes);
    });
  });
});
