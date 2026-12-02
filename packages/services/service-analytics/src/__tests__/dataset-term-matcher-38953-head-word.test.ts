// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0149 D3, the amendment note of 2026-11-17: which members are near
 * enough to offer is the executor's rule] A phrase near no member by itself is
 * read a second time, by its head word: the last word before "by", "per"…
 * that is not a total word ("total", "sum", 合计…). A member near the head is
 * offered as a CANDIDATE for the phrase, never a hit.
 *
 * The case is the order-to-cash scenario build
 * (`docs/qa/scenarios/builds/order_to_cash.json`, its three datasets copied
 * below member by member): asked "what is our booking total?", the client
 * sends the user's phrase "booking total", which is near no target of the
 * order book's `Booked amount`; its word "booking" is inside that measure's
 * synonym "bookings". The answer is `candidates_only` with that measure, so
 * the agent asks, where it used to be `no_measure` and an ungoverned figure.
 *
 * What is pinned:
 * - the card's case at the door (`decision`, `candidates`) and in the matcher;
 * - rule 1 unchanged: the phrase still matches nothing;
 * - the second reading never adds to the first: a phrase near a member by
 *   itself keeps exactly those members;
 * - total and joining words alone offer nothing, and a phrase whose head
 *   names nothing ("number of payments") still falls back;
 * - the head, not any word: a modifier ("billing orders") offers nothing of
 *   its own, a kind word ("booking count") stays the head, and what follows
 *   "by" is not the head;
 * - a phrase written without spaces (成交合计) loses its generic end word, and
 *   金额 / 合同金额 keep the first reading's answer;
 * - the per-term cap holds for the second reading.
 */

import { describe, it, expect } from 'vitest';
import { LIST_DATASETS_MAX_CANDIDATES_PER_TERM, ListDatasetsOutputSchema } from '@objectstack/spec/ai';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { AnalyticsServicePlugin } from '../plugin.js';
import type { AnalyticsService } from '../analytics-service.js';
import { findDatasetTermCandidates, matchDatasetTerms } from '../dataset-term-matcher.js';

const ADMIN = { userId: 'u_admin', tenantId: 'org_a' } as ExecutionContext;

/** The scenario build's datasets, member by member (names, labels, synonyms, fields). */
const BILLING = {
  name: 'billing', label: 'Billing', object: 'demoorder_invoice',
  measures: [
    { name: 'billed_amount', label: 'Billed amount', aggregate: 'sum', field: 'amount', synonyms: ['billings', 'revenue', '营收', '开票金额'] },
    { name: 'open_balance', label: 'Open balance', aggregate: 'sum', field: 'balance', synonyms: ['receivables', 'amount owed', '应收账款'] },
  ],
  dimensions: [{ name: 'aging', label: 'Aging bucket', field: 'aging_bucket', synonyms: ['aging'] }],
};
const ORDER_BOOK = {
  name: 'order_book', label: 'Order book', object: 'demoorder_sales_order',
  measures: [
    { name: 'booked_amount', label: 'Booked amount', aggregate: 'sum', field: 'total_amount', synonyms: ['bookings', 'revenue', '营收', '订单金额', '成交额'] },
    { name: 'order_count', label: 'Order count', aggregate: 'count', synonyms: ['number of orders', '订单数'] },
  ],
  dimensions: [{ name: 'order_status', label: 'Order status', field: 'status', synonyms: ['order stage'] }],
};
const RECEIVABLES_AGING = {
  name: 'receivables_aging', label: 'Receivables aging', object: 'demoorder_invoice',
  measures: [
    { name: 'outstanding_balance', label: 'Outstanding balance', aggregate: 'sum', field: 'balance', synonyms: ['outstanding', 'unpaid balance', '未收款'] },
    { name: 'open_invoice_count', label: 'Open invoices', aggregate: 'count', synonyms: ['unpaid invoices', '未结发票数'] },
  ],
  dimensions: [
    { name: 'aging_bucket', label: 'Days past due', field: 'aging_bucket', synonyms: ['past-due bucket', '账龄'] },
    { name: 'account', label: 'Account', field: 'account', synonyms: ['customer', '客户'] },
  ],
};
const BUILD = [BILLING, ORDER_BOOK, RECEIVABLES_AGING];

const OBJECTS: Record<string, { fields: Record<string, Record<string, unknown>> }> = {
  demoorder_invoice: {
    fields: {
      id: { type: 'text' },
      amount: { type: 'currency', label: 'Amount' },
      balance: { type: 'currency', label: 'Balance' },
      aging_bucket: { type: 'text', label: 'Aging bucket' },
      account: { type: 'lookup', reference: 'account', label: 'Account' },
    },
  },
  demoorder_sales_order: {
    fields: { id: { type: 'text' }, total_amount: { type: 'currency', label: 'Total amount' }, status: { type: 'text', label: 'Status' } },
  },
};

const security = {
  getReadFilter: async () => undefined,
  canReadObject: () => true,
  getReadableFields: async (object: string) => Object.keys(OBJECTS[object]?.fields ?? {}),
  getQueryableFields: async (object: string) => Object.keys(OBJECTS[object]?.fields ?? {}),
};

async function bootWired() {
  const engine = {
    execute: async () => ({ rows: [] }),
    hasObjectMiddleware: () => false,
    getObject: (name: string) => OBJECTS[name],
    resolveEffectiveDatasource: () => undefined,
  };
  const registered: Record<string, unknown> = {};
  const ctx = {
    getService: (name: string) => (name === 'security' ? security : name === 'data' ? engine : registered[name]),
    registerService: (name: string, svc: unknown) => { registered[name] = svc; },
    replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
    logger: { info() {}, warn() {}, error() {}, debug() {} },
  };
  await new AnalyticsServicePlugin({
    queryCapabilities: () => ({ nativeSql: true, objectqlAggregate: false, inMemory: false }),
  }).init(ctx as never);
  return registered.analytics as AnalyticsService;
}

type ListOut = Awaited<ReturnType<ReturnType<AnalyticsService['datasetTools']>['listDatasets']>>;

async function ask(terms: string[]): Promise<ListOut> {
  const service = await bootWired();
  const out = await service.datasetTools({
    loadDatasets: async () => BUILD,
    readFieldLabel: async (object: string, field: string) => ({ authored: OBJECTS[object]?.fields[field]?.label }),
  }).listDatasets({ terms }, ADMIN);
  expect(ListDatasetsOutputSchema.safeParse(out).success).toBe(true);
  return out;
}

const offered = (terms: string[], datasets: Parameters<typeof findDatasetTermCandidates>[1] = BUILD) =>
  findDatasetTermCandidates(terms, datasets).map((c) => `${c.term} → ${c.dataset}.${c.member}`);

describe('[#38953] a phrase near nothing by itself is read by its head word', () => {
  it('the card\'s case at the door: "booking total" ⇒ candidates_only with Booked amount, never a match', async () => {
    const out = await ask(['booking total']);
    expect(out.nextStep!.decision).toBe('candidates_only');
    expect(out.nextStep!.terms).toEqual(['booking total']);
    expect(out.candidates).toEqual([{ term: 'booking total', dataset: 'order_book', member: 'measures.booked_amount' }]);
    // Rule 1 stands: no entry reports a match for the phrase.
    for (const entry of out.datasets) expect(entry.matches).toEqual([]);
    // The note names the governed measure it offers.
    expect(out.nextStep!.note).toContain('Booked amount (dataset: Order book)');
  });

  it('the matcher: "booking" is inside the synonym "bookings", so the measure is a candidate and not a hit', () => {
    expect(offered(['booking total'])).toEqual(['booking total → order_book.measures.booked_amount']);
    expect(matchDatasetTerms(['booking total'], ORDER_BOOK)).toEqual([]);
    // The single word, the control the card names, answers as it did.
    expect(offered(['booking'])).toEqual(['booking → order_book.measures.booked_amount']);
  });

  it('the head word, not any word: the last that is not a total word, before "by"', () => {
    expect(offered(['total booking'])).toEqual(['total booking → order_book.measures.booked_amount']);
    expect(offered(['booking total by status'])).toEqual(['booking total by status → order_book.measures.booked_amount']);
    // A modifier offers nothing of its own: "billing orders" is read as orders.
    expect(offered(['billing orders'])).toEqual(['billing orders → order_book.measures.order_count']);
    // A word saying what kind of number stays the head: a count, not the booked amount.
    // (The members "count" is inside, as the single word "count" is offered them.)
    expect(offered(['booking count'])).toEqual(offered(['count']).map((c) => c.replace(/^count/, 'booking count')));
    expect(offered(['booking count'])).toContain('booking count → order_book.measures.order_count');
    expect(offered(['booking count'])).not.toContain('booking count → order_book.measures.booked_amount');
  });

  it('the second reading never adds to the first: a phrase near a member by itself keeps exactly those', () => {
    // "open balance total" contains the label "Open balance"; its word "balance" would add two more.
    expect(offered(['open balance total'])).toEqual(['open balance total → billing.measures.open_balance']);
    expect(offered(['total revenue'])).toEqual([
      'total revenue → billing.measures.billed_amount',
      'total revenue → order_book.measures.booked_amount',
    ]);
  });

  it('total and joining words alone offer nothing, and a head that names nothing still falls back', async () => {
    expect(offered(['number of payments', 'the total of all', 'total 合计', 'sum by status'])).toEqual([]);
    const out = await ask(['number of payments']);
    expect(out.nextStep!.decision).toBe('no_measure');
    expect(out.candidates).toBeUndefined();
  });

  it('a phrase written without spaces loses its total end word: 成交合计 ⇒ 成交, inside 成交额', () => {
    expect(offered(['成交合计'])).toEqual(['成交合计 → order_book.measures.booked_amount']);
    // 金额 and 合同金额 keep the first reading's answer.
    const contracts = {
      name: 'contracts',
      dimensions: [{ name: 'contract_type', label: '合同类型' }],
      measures: [{ name: 'contract_amount', label: { en: 'Contract amount', 'zh-CN': '合同金额' } }],
    };
    const payments = { name: 'payments', dimensions: [], measures: [{ name: 'paid', label: '金额', synonyms: ['回款'] }] };
    expect(offered(['金额'], [contracts])).toEqual(['金额 → contracts.measures.contract_amount']);
    expect(offered(['合同金额'], [payments])).toEqual(['合同金额 → payments.measures.paid']);
    // A one-code-point remainder is no word: 额合计 leaves 额.
    expect(offered(['额合计'], [payments])).toEqual([]);
  });

  it(`holds the second reading to ${LIST_DATASETS_MAX_CANDIDATES_PER_TERM} per term, the first in listing order`, () => {
    const many = {
      name: 'many',
      dimensions: [],
      measures: Array.from({ length: 7 }, (_, i) => ({ name: `booking_${i}`, label: `Booking ${i}` })),
    };
    const out = findDatasetTermCandidates(['booking total'], [many]);
    expect(out.map((c) => c.member)).toEqual(
      Array.from({ length: LIST_DATASETS_MAX_CANDIDATES_PER_TERM }, (_, i) => `measures.booking_${i}`),
    );
  });
});
