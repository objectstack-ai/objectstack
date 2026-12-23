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

  it('an invoice without a currency is written once for its unpriced lines, and refuses a priced one alike', async () => {
    const unpriced = newInvoice(TEN, { currency_code: null })
      .map((op, i) => (i === 0 ? op : { ...op, data: { ...op.data, unit_price: null } }));
    const [before, after] = [await save('per line', unpriced), await save('once', unpriced)];
    expect(before.answer).toMatchObject({ status: 200, stored: { total: 0, amount: null, amount_home: null } });
    expect(after.answer).toEqual(before.answer);
    expect([before.writes, after.writes]).toEqual([10, 1]);
    const priced = newInvoice([10, 20], { currency_code: null });
    const refused = (await save('per line', priced)).answer;
    expect(refused).toMatchObject({ status: 400, code: 'ERR_CURRENCY_CODE_REQUIRED' });
    expect((await save('once', priced)).answer).toEqual(refused);
  });
});
