// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0149 D3 rule 1] The term matcher behind `list_datasets.matches`:
 * equality after the dataset schema's own normalization, over a member's
 * name, every locale of its label and each synonym — and nothing looser.
 */

import { describe, it, expect } from 'vitest';
import { LIST_DATASETS_MAX_CANDIDATES_PER_TERM, ListDatasetsOutputSchema } from '@objectstack/spec/ai';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { normalizeDatasetTerm } from '@objectstack/spec/ui';
import { AnalyticsServicePlugin } from '../plugin.js';
import type { AnalyticsService } from '../analytics-service.js';
import {
  findDatasetTermCandidates,
  isNearDatasetTerm,
  matchDatasetTerms,
  matchListedDatasetTerms,
  readDatasetTerms,
  type CandidateDataset,
} from '../dataset-term-matcher.js';

const members = {
  dimensions: [
    { name: 'close_date', label: 'Close date', synonyms: ['成交日期'] },
    { name: 'stage', label: { en: 'Stage', 'zh-CN': '阶段' } },
  ],
  measures: [
    { name: 'total_amount', label: 'Amount', synonyms: ['营收', 'Revenue', 'sales'] },
    { name: 'opp_count', synonyms: ['商机数'] },
  ],
};

describe('matchDatasetTerms', () => {
  it('matches a name, a label in any locale and a synonym, after normalization', () => {
    expect(
      matchDatasetTerms(['Total-Amount', '  阶段 ', 'REVENUE', 'close   date', 'ｓａｌｅｓ'], members),
    ).toEqual([
      { term: 'Total-Amount', member: 'measures.total_amount', matchedOn: 'name' },
      { term: '  阶段 ', member: 'dimensions.stage', matchedOn: 'label' },
      { term: 'REVENUE', member: 'measures.total_amount', matchedOn: 'synonym' },
      // `close_date` folds to "close date", so the name answers before the label.
      { term: 'close   date', member: 'dimensions.close_date', matchedOn: 'name' },
      // NFKC folds the full-width spelling.
      { term: 'ｓａｌｅｓ', member: 'measures.total_amount', matchedOn: 'synonym' },
    ]);
  });

  it('uses the schema\'s own normalization, so the validation and the matcher agree on every word', () => {
    for (const word of ['Total_Amount', 'total-amount', ' TOTAL  AMOUNT ']) {
      expect(normalizeDatasetTerm(word)).toBe(normalizeDatasetTerm('total_amount'));
      expect(matchDatasetTerms([word], members)).toHaveLength(1);
    }
  });

  it('does not hit on a substring, a stem or a near neighbour', () => {
    expect(matchDatasetTerms(['营', 'amounts', 'sale', 'total', 'opp'], members)).toEqual([]);
  });

  it('reports every member a term equals, so the caller can ask instead of picking', () => {
    const twice = {
      dimensions: [],
      measures: [
        { name: 'won_amount', label: 'Won', synonyms: ['营收'] },
        { name: 'booked_amount', label: 'Booked', synonyms: ['营收'] },
      ],
    };
    expect(matchDatasetTerms(['营收'], twice).map((m) => m.member)).toEqual([
      'measures.won_amount',
      'measures.booked_amount',
    ]);
  });

  it('matches nothing for a term that normalizes to nothing, or with no members', () => {
    expect(matchDatasetTerms(['', '   ', '__'], members)).toEqual([]);
    expect(matchDatasetTerms(['营收'], { dimensions: [], measures: [] })).toEqual([]);
  });
});

/**
 * [#34763, ADR-0149 D3 amendment note] `list_datasets.candidates`: the
 * members offered for a term with no hit anywhere. Near is containment either
 * way after the same normalization, on whole words in a script that spaces
 * them (the last suite of this file), both sides at least two code points; the
 * order is the listing order and the cap is the spec's.
 */
describe('findDatasetTermCandidates', () => {
  const contracts = {
    name: 'contracts',
    dimensions: [{ name: 'contract_type', label: '合同类型' }],
    measures: [{ name: 'contract_amount', label: { en: 'Contract amount', 'zh-CN': '合同金额' } }],
  };
  const payments = {
    name: 'payments',
    dimensions: [],
    measures: [{ name: 'paid', label: '金额', synonyms: ['回款'] }],
  };

  it('offers a member a target of which contains the term, and one the term contains', () => {
    expect(findDatasetTermCandidates(['金额'], [contracts])).toEqual([
      { term: '金额', dataset: 'contracts', member: 'measures.contract_amount' },
    ]);
    expect(findDatasetTermCandidates(['合同金额'], [payments])).toEqual([
      { term: '合同金额', dataset: 'payments', member: 'measures.paid' },
    ]);
    // A name, a label in any locale and a synonym are all targets, after normalization.
    expect(findDatasetTermCandidates(['CONTRACT-AMOUNTS', '回款额'], [contracts, payments])).toEqual([
      { term: 'CONTRACT-AMOUNTS', dataset: 'contracts', member: 'measures.contract_amount' },
      { term: '回款额', dataset: 'payments', member: 'measures.paid' },
    ]);
  });

  it('holds both sides to two code points', () => {
    const tiny = { name: 'tiny', dimensions: [], measures: [{ name: 'xx', label: '额', synonyms: ['金'] }] };
    // A one-code-point term is in too many words to offer any of them.
    expect(findDatasetTermCandidates(['额', '金'], [contracts, tiny])).toEqual([]);
    // A one-code-point target is never offered, though the term contains it.
    expect(findDatasetTermCandidates(['金额'], [tiny])).toEqual([]);
    // Two code points on each side are enough.
    expect(findDatasetTermCandidates(['xx总'], [tiny])).toEqual([
      { term: 'xx总', dataset: 'tiny', member: 'measures.xx' },
    ]);
  });

  it('offers nothing for a term with a hit in ANY dataset, and still offers for the other terms', () => {
    // `金额` equals `payments.paid`'s label: a hit, so `contracts` offers nothing for it.
    expect(findDatasetTermCandidates(['金额', '合同'], [contracts, payments])).toEqual([
      { term: '合同', dataset: 'contracts', member: 'measures.contract_amount' },
      { term: '合同', dataset: 'contracts', member: 'dimensions.contract_type' },
    ]);
    expect(matchDatasetTerms(['金额'], payments)).toHaveLength(1);
  });

  it('lists terms as sent, datasets as given, a dataset\'s measures before its dimensions', () => {
    const first = {
      name: 'first',
      // Declared first, listed after the measure.
      dimensions: [{ name: 'region_amount_band', label: 'Amount band' }],
      measures: [{ name: 'won_amount', label: 'Won amount' }],
    };
    const second = { name: 'second', dimensions: [], measures: [{ name: 'lost_amount', label: 'Lost amount' }] };
    expect(findDatasetTermCandidates(['lost', 'amount'], [first, second])).toEqual([
      { term: 'lost', dataset: 'second', member: 'measures.lost_amount' },
      { term: 'amount', dataset: 'first', member: 'measures.won_amount' },
      { term: 'amount', dataset: 'first', member: 'dimensions.region_amount_band' },
      { term: 'amount', dataset: 'second', member: 'measures.lost_amount' },
    ]);
  });

  it(`offers at most ${LIST_DATASETS_MAX_CANDIDATES_PER_TERM} per term, the first in listing order, with no cut marker`, () => {
    const many = (name: string, n: number) => ({
      name,
      dimensions: [{ name: `${name}_amount_band`, label: 'Amount band' }],
      measures: Array.from({ length: n }, (_, i) => ({ name: `${name}_amount_${i}`, label: `M${i}` })),
    });
    const out = findDatasetTermCandidates(['amount', 'band'], [many('a', 4), many('b', 4)]);
    expect(LIST_DATASETS_MAX_CANDIDATES_PER_TERM).toBe(5);
    expect(out.filter((c) => c.term === 'amount')).toEqual([
      { term: 'amount', dataset: 'a', member: 'measures.a_amount_0' },
      { term: 'amount', dataset: 'a', member: 'measures.a_amount_1' },
      { term: 'amount', dataset: 'a', member: 'measures.a_amount_2' },
      { term: 'amount', dataset: 'a', member: 'measures.a_amount_3' },
      { term: 'amount', dataset: 'a', member: 'dimensions.a_amount_band' },
    ]);
    // The cap is per term: the next term starts its own count.
    expect(out.filter((c) => c.term === 'band').map((c) => c.member)).toEqual([
      'dimensions.a_amount_band',
      'dimensions.b_amount_band',
    ]);
    // Every entry is the bare pointer: nothing says more were left out.
    for (const c of out) expect(Object.keys(c).sort()).toEqual(['dataset', 'member', 'term']);
  });

  it('offers a term sent twice once, and nothing for a term that normalizes to nothing or with no datasets', () => {
    expect(findDatasetTermCandidates(['合同', '合同'], [payments, contracts])).toHaveLength(2);
    expect(findDatasetTermCandidates(['', '  ', '__'], [contracts])).toEqual([]);
    expect(findDatasetTermCandidates(['合同'], [])).toEqual([]);
  });
});

/**
 * [ADR-0149 D3, the amendment note of 2026-11-17: which members are near
 * enough to offer is the executor's rule] A phrase near no member by itself is
 * read a second time, without its total words ("total", "sum", 合计…), its
 * joining words and what follows "by", "per"…. A measure near what remains is
 * offered as a CANDIDATE for the phrase, never a hit. The rule's first form
 * read the phrase by its last such word; the note of 2026-12-03, pinned in the
 * suite nested at the end of this one, takes off those words only and tests
 * what remains whole.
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
 * - total and joining words alone offer nothing, and a phrase that names
 *   nothing without them ("number of payments") still falls back;
 * - only those words are taken off: a phrase with a modifier ("billing
 *   orders") or a kind word ("booking count") beside its noun is not read by
 *   either word, and what follows "by" is not read;
 * - a phrase written without spaces (成交合计) loses its generic end word, and
 *   金额 / 合同金额 keep the first reading's answer;
 * - the per-term cap holds for the second reading;
 * - the second reading offers measures only: "past due total", near a
 *   dimension alone without its total word, has no candidate and falls back
 *   (rule 4);
 * - the 2026-12-01 field take-out still tests the whole term: "hours total"
 *   is asked about a filtered measure the second reading found, "hours" is
 *   answered from the field.
 */
describe('[#38953] a phrase near nothing by itself is read again without its total words', () => {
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
    timesheet: { fields: { id: { type: 'text' }, hours: { type: 'number', label: 'Hours' }, billable: { type: 'boolean', label: 'Billable' } } },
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

  async function ask(terms: string[], datasets: unknown[] = BUILD): Promise<ListOut> {
    const service = await bootWired();
    const out = await service.datasetTools({
      loadDatasets: async () => datasets,
      readFieldLabel: async (object: string, field: string) => ({ authored: OBJECTS[object]?.fields[field]?.label }),
    }).listDatasets({ terms }, ADMIN);
    expect(ListDatasetsOutputSchema.safeParse(out).success).toBe(true);
    return out;
  }

  const offered = (terms: string[], datasets: Parameters<typeof findDatasetTermCandidates>[1] = BUILD) =>
    findDatasetTermCandidates(terms, datasets).map((c) => `${c.term} → ${c.dataset}.${c.member}`);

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

  it('only total words, joining words and what follows "by" are taken off; any other word stays and is tested', () => {
    expect(offered(['total booking'])).toEqual(['total booking → order_book.measures.booked_amount']);
    expect(offered(['booking total by status'])).toEqual(['booking total by status → order_book.measures.booked_amount']);
    // [ADR-0149 D3, note of 2026-12-03] A modifier stays: "billing orders" is not read as "orders".
    expect(offered(['billing orders'])).toEqual([]);
    // A word saying what kind of number stays too: "booking count" is neither "count" nor "booking".
    expect(offered(['booking count'])).toEqual([]);
    // The controls: each word alone is still offered what it is near.
    expect(offered(['orders'])).toEqual(['orders → order_book.measures.order_count']);
    expect(offered(['count'])).toContain('count → order_book.measures.order_count');
  });

  it('the second reading never adds to the first: a phrase near a member by itself keeps exactly those', () => {
    // "open balance total" contains the label "Open balance"; its word "balance" would add two more.
    expect(offered(['open balance total'])).toEqual(['open balance total → billing.measures.open_balance']);
    expect(offered(['total revenue'])).toEqual([
      'total revenue → billing.measures.billed_amount',
      'total revenue → order_book.measures.booked_amount',
    ]);
  });

  it('total and joining words alone offer nothing, and a phrase that names nothing without them still falls back', async () => {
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

  it('the second reading offers measures only: a phrase near a dimension alone has no candidate (rule 4)', async () => {
    // "past due total": without its total word, "past due" is near only the dimension labelled "Days past due".
    const out = await ask(['past due total']);
    expect(out.nextStep!.decision).toBe('no_measure');
    expect(out.nextStep!.terms).toEqual(['past due total']);
    expect(out.candidates).toBeUndefined();
    expect(offered(['past due total'])).toEqual([]);
    // "balance due" loses no word, so it is read once, and it is near nothing.
    expect(offered(['balance due'])).toEqual([]);
    // "order total" keeps the measure "order" finds and loses only the dimension; its decision stays candidates_only.
    expect(offered(['order total'])).toEqual(['order total → order_book.measures.order_count']);
    expect((await ask(['order total'])).nextStep!.decision).toBe('candidates_only');
    // The first reading keeps both kinds: a term near a dimension by itself still offers it.
    expect(offered(['past due'])).toEqual(['past due → receivables_aging.dimensions.aging_bucket']);
  });

  it('a phrase that names the field a filtered measure aggregates only without its total word is asked about, the bare word answered from the field', async () => {
    // [ADR-0149 D3, note of 2026-12-01] "Named by the term" tests the WHOLE term:
    // "hours" is inside the field's label, "hours total" is not. So the phrase
    // keeps the measure the second reading found and asks about it (before the second
    // reading it was no_measure with no candidate), while the bare word is
    // answered from the field and asks nothing.
    const billable = {
      name: 'timesheets', label: 'Timesheets', object: 'timesheet', dimensions: [],
      measures: [{ name: 'billable_hours', label: 'Billable hours', aggregate: 'sum', field: 'hours', filter: { billable: true } }],
    };
    const phrase = await ask(['hours total'], [billable]);
    expect(phrase.nextStep!.decision).toBe('candidates_only');
    expect(phrase.candidates).toEqual([{ term: 'hours total', dataset: 'timesheets', member: 'measures.billable_hours' }]);
    expect(phrase.nextStep!.note).toContain('Billable hours (dataset: Timesheets)');
    expect(phrase.nextStep!.note).not.toContain('names the field');
    const word = await ask(['hours'], [billable]);
    expect(word.nextStep!.decision).toBe('no_measure');
    expect(word.candidates).toBeUndefined();
    expect(word.nextStep!.note).toContain('field "hours"');
  });

  /**
   * [ADR-0149 D3, amendment note of 2026-12-03; ruling record 7363768737] The
   * second reading takes off total words, joining words and what follows
   * "by", "per"…, and nothing else. A phrase that keeps another word beside
   * its noun ("overdue balance", "sales orders", "paid claims") is tested
   * with that word, so it is never read by its noun alone: it has no
   * candidate and takes rule 4's labelled fallback. The first form of the
   * rule read such a phrase by its last word, and a plain figure question
   * ("sales orders by status", "overdue balance by owner") was answered with
   * a question about a wider measure.
   *
   * The phrases are the ruling's, on the two committed scenario builds
   * (`docs/qa/scenarios/builds/order_to_cash.json` above,
   * `travel_expense.json` copied below member by member), pinned both ways:
   * the phrases that lose their candidate, and the ones that keep it.
   */
  describe('[#39152] a phrase that keeps another word beside its noun has no second reading', () => {
    const CLAIM_LINES = {
      name: 'claim_lines', label: 'Claim lines', object: 'demotravel_claim_line',
      measures: [{ name: 'line_amount', label: 'Line amount', aggregate: 'sum', field: 'amount', synonyms: ['line total', '明细金额'] }],
      dimensions: [
        { name: 'expense_type', label: 'Expense type', field: 'expense_type', synonyms: ['费用类型'] },
        { name: 'department', label: 'Department', field: 'department', synonyms: ['部门'] },
      ],
    };
    const REIMBURSEMENT = {
      name: 'reimbursement', label: 'Reimbursement', object: 'demotravel_expense_claim',
      measures: [
        { name: 'claimed_amount', label: 'Claimed amount', aggregate: 'sum', field: 'total_amount', synonyms: ['expense claims', 'travel spend', '差旅花费', '报销金额'] },
        { name: 'claim_count', label: 'Claim count', aggregate: 'count', synonyms: ['number of claims', '报销单数'] },
      ],
      dimensions: [{ name: 'claim_status', label: 'Claim status', field: 'status' }],
    };
    const TRIP_PLAN = {
      name: 'trip_plan', label: 'Trip plan', object: 'demotravel_trip_request',
      measures: [
        { name: 'estimated_spend', label: 'Estimated spend', aggregate: 'sum', field: 'estimated_cost', synonyms: ['estimated cost', 'trip cost', 'travel spend', '差旅花费', '预计费用'] },
        { name: 'trip_days', label: 'Trip days', aggregate: 'sum', field: 'days', synonyms: ['days on the road', '出差天数'] },
      ],
      dimensions: [{ name: 'trip_status', label: 'Trip status', field: 'status', synonyms: ['request status'] }],
    };
    const TRAVEL = [CLAIM_LINES, REIMBURSEMENT, TRIP_PLAN];

    it('a qualified phrase or a compound record noun is offered nothing, on both builds', () => {
      for (const phrase of [
        'sales orders', 'confirmed orders', 'overdue balance', 'overdue invoices', 'total booking amount',
        // What follows "by" is taken off, the qualifier before it is not.
        'overdue balance by owner',
      ]) {
        expect(offered([phrase]), phrase).toEqual([]);
      }
      for (const phrase of ['hotel spend', 'paid claims', 'approved claims', 'hotel spend on paid claims']) {
        expect(offered([phrase], TRAVEL), phrase).toEqual([]);
      }
    });

    it('the noun alone, and the noun with only total, joining or "by" words, keeps its candidates', () => {
      // The bare nouns of the phrases above still ask.
      expect(offered(['orders'])).toEqual(['orders → order_book.measures.order_count']);
      const balances = ['billing.measures.open_balance', 'receivables_aging.measures.outstanding_balance'];
      expect(offered(['balance'])).toEqual(balances.map((m) => `balance → ${m}`));
      expect(offered(['balance by owner'])).toEqual(balances.map((m) => `balance by owner → ${m}`));
      const claims = ['reimbursement.measures.claimed_amount', 'reimbursement.measures.claim_count'];
      expect(offered(['claims'], TRAVEL)).toEqual(claims.map((m) => `claims → ${m}`));
      expect(offered(['total claims'], TRAVEL)).toEqual(claims.map((m) => `total claims → ${m}`));
      // The near-miss questions of the two builds keep the measure they ask about.
      expect(offered(['booking total'])).toEqual(['booking total → order_book.measures.booked_amount']);
      expect(offered(['what is our booking total'])).toEqual(['what is our booking total → order_book.measures.booked_amount']);
      expect(offered(['成交合计'])).toEqual(['成交合计 → order_book.measures.booked_amount']);
      expect(offered(['order total'])).toEqual(['order total → order_book.measures.order_count']);
      expect(offered(['claimed so far'], TRAVEL)).toEqual(['claimed so far → reimbursement.measures.claimed_amount']);
    });

    it('what remains is tested whole, in a spaced script as in an unspaced one', () => {
      // An unspaced phrase was never read by its last word: 逾期余额 is not 余额, 销售订单 is not 订单.
      expect(offered(['逾期余额', '销售订单'])).toEqual([]);
      expect(offered(['住宿费'], TRAVEL)).toEqual([]);
      // Both scripts lose the total word and keep the qualifier, which the measure's own words carry.
      expect(offered(['未结发票合计'])).toEqual(['未结发票合计 → receivables_aging.measures.open_invoice_count']);
      expect(offered(['open invoice total'])).toEqual(['open invoice total → receivables_aging.measures.open_invoice_count']);
      // The same qualifier on a noun whose measure does not carry it finds nothing.
      expect(offered(['open order total'])).toEqual([]);
    });

    it('at the door: ["sales orders", "status"] beside an Order count measure falls back and asks nothing', async () => {
      const out = await ask(['sales orders', 'status']);
      // "status" is near a dimension only; "sales orders" has no candidate, so no measure is offered.
      expect(out.candidates).toEqual([{ term: 'status', dataset: 'order_book', member: 'dimensions.order_status' }]);
      expect(out.nextStep!.decision).toBe('candidates_only');
      expect(out.nextStep!.terms).toEqual(['status']);
      for (const entry of out.datasets) expect(entry.matches).toEqual([]);
      // The note sends "sales orders" to the object tools and names no measure to ask about.
      expect(out.nextStep!.note).toContain('"sales orders"');
      expect(out.nextStep!.note).toContain('aggregate_records');
      expect(out.nextStep!.note).not.toContain('Order count');
      // The control: the bare noun beside the same grouping is still asked about, with the measure named.
      const bare = await ask(['orders', 'status']);
      expect(bare.candidates).toContainEqual({ term: 'orders', dataset: 'order_book', member: 'measures.order_count' });
      expect(bare.nextStep!.terms).toContain('orders');
      expect(bare.nextStep!.note).toContain('Order count (dataset: Order book)');
    });

    it('at the door: "overdue balance" is answered from the records, and "balance" still asks between the two measures', async () => {
      const phrase = await ask(['overdue balance']);
      expect(phrase.nextStep!.decision).toBe('no_measure');
      expect(phrase.nextStep!.terms).toEqual(['overdue balance']);
      expect(phrase.candidates).toBeUndefined();
      const word = await ask(['balance']);
      expect(word.nextStep!.decision).toBe('candidates_only');
      expect(word.candidates).toEqual([
        { term: 'balance', dataset: 'billing', member: 'measures.open_balance' },
        { term: 'balance', dataset: 'receivables_aging', member: 'measures.outstanding_balance' },
      ]);
    });
  });
});

/**
 * [#47687] "Near" does not look inside a word. "accounts receivable" holds the
 * letters of `Counts` and was offered the number of stock counts; "still to
 * deliver", cut at "to", was offered every measure with "still" in it, inside
 * "Standstills" too. Containment now holds on whole words in the scripts that
 * space them, a plain plural apart, and is what it was in the ones that do not.
 */
describe('[#47687] a term is near a target on whole words, and never by a filler word alone', () => {
  const one = (label: string, over: Record<string, unknown> = {}) => ({
    name: 'd', dimensions: [], measures: [{ name: 'm_1', label, ...over }],
  });
  /** Whether `term` is offered the one measure labelled `label`. */
  const near = (term: string, label: string) => findDatasetTermCandidates([term], [one(label)]).length === 1;

  const STOCK_COUNTS = { name: 'stock_counts', dimensions: [], measures: [{ name: 'count_total', label: 'Counts', synonyms: ['stock counts'] }] };
  const MACHINES = {
    name: 'machines',
    dimensions: [],
    measures: [
      { name: 'machines_still', label: 'Machines Standing Still' },
      { name: 'standstill_events', label: 'Standstills' },
      { name: 'open_orders', label: 'Open', synonyms: ['still open'] },
    ],
  };

  it('the card: "accounts receivable" and "still to deliver" are offered nothing', () => {
    expect(findDatasetTermCandidates(['accounts receivable', 'still to deliver'], [STOCK_COUNTS, MACHINES])).toEqual([]);
    // The controls: the words themselves, and a phrase that holds them whole.
    expect(findDatasetTermCandidates(['count', 'counts of the week', 'standstill'], [STOCK_COUNTS, MACHINES])).toEqual([
      { term: 'count', dataset: 'stock_counts', member: 'measures.count_total' },
      { term: 'counts of the week', dataset: 'stock_counts', member: 'measures.count_total' },
      { term: 'standstill', dataset: 'machines', member: 'measures.standstill_events' },
    ]);
  });

  it('inside a word is not near, whichever side holds the other and at either end', () => {
    for (const [term, label] of [
      ['accounts receivable', 'Counts'], ['count', 'Accounts'],
      ['deadlines missed', 'Lines'], ['line', 'Pipeline value'],
      ['rate', 'Separate lots'], ['art', 'Parts'], ['order', 'Borders crossed'],
      ['заказ', 'Перезаказы'], ['2026', 'FY20261'],
    ]) expect(near(term, label), `${term} ~ ${label}`).toBe(false);
    // A later place in the same text is still found.
    expect(near('count', 'Account count')).toBe(true);
  });

  it('whole words are near in both directions, across any separator', () => {
    for (const [term, label] of [
      ['sales orders', 'Orders'], ['orders', 'Sales orders'], ['order', 'Work-order cost'],
      ['customer', "Customer's balance"], ['q1', 'Q1/Q2 revenue'], ['заказы', 'Новые заказы'],
    ]) expect(near(term, label), `${term} ~ ${label}`).toBe(true);
  });

  it('a plain plural ending is no other word, and no other ending is allowed', () => {
    for (const [term, label] of [
      ['booking', 'Bookings'], ['bookings', 'Booking'], ['contract amounts', 'Contract amount'],
      ['account', 'Accounts receivable'], ['box', 'Boxes'], ['branch', 'Branches opened'], ['address', 'Addresses'],
    ]) expect(near(term, label), `${term} ~ ${label}`).toBe(true);
    for (const [term, label] of [
      ['acces', 'Access'], ['not', 'Notes'], ['claim', 'Claimed'], ['bill', 'Billing'], ['sale', 'Salesmen'],
      // Plain containment did not find these either.
      ['category', 'Categories'], ['bookings', 'Booking count'],
    ]) expect(near(term, label), `${term} ~ ${label}`).toBe(false);
  });

  it('scripts without spaces, Korean, and mixed text keep containment, judged place by place', () => {
    for (const [term, label] of [
      ['金额', '合同金额'], ['合同金额', '金额'], ['売上', '月間売上高'], ['オーダー', 'セールスオーダー'],
      ['금액', '계약금액'], ['매출은', '매출'], ['ยอดขาย', 'รวมยอดขายสุทธิ'],
      ['VIP客户', '客户'], ['VIP', 'VIP客户数'], ['Q3 合同金额', '金额'], ['客户', 'CRM客户record'],
    ]) expect(near(term, label), `${term} ~ ${label}`).toBe(true);
    // The Latin half of a mixed text is still whole words.
    expect(near('IP', 'VIP客户数')).toBe(false);
  });

  it('a cut phrase of which only filler words are left offers nothing; a noun left of the cut is read', () => {
    const offer = (term: string) => findDatasetTermCandidates([term], [MACHINES]).map((c) => c.member);
    for (const term of ['still to deliver', 'what is still to deliver', 'left to bill', 'now in total']) {
      expect(offer(term), term).toEqual([]);
    }
    // A filler word beside another stays and is tested with it.
    expect(offer('still open by owner')).toEqual(['measures.open_orders']);
    expect(offer('standstills to date')).toEqual(['measures.standstill_events']);
  });

  it('the field take-out reads whole words too: "count" does not name the field "account"', () => {
    const measure = (field: string) => one('Count of key customers', {
      filter: { key: true }, aggregatedField: { object: 'deal', name: field, labels: [] },
    });
    expect(readDatasetTerms(['count'], [measure('account')])).toEqual({
      candidates: [{ term: 'count', dataset: 'd', member: 'measures.m_1' }], namedFields: [],
    });
    const named = readDatasetTerms(['count'], [measure('head_count')]);
    expect(named.candidates).toEqual([]);
    expect(named.namedFields).toEqual([expect.objectContaining({ term: 'count', object: 'deal', field: 'head_count' })]);
  });

  it('the host-side read stays as wide as the offer: every measure offered is near by isNearDatasetTerm', () => {
    const datasets = [STOCK_COUNTS, MACHINES, one('合同金额'), one('Bookings')];
    const terms = ['count', 'booking total', '金额合计', 'still open by owner', 'machines standing still today', 'standstill'];
    const offered = findDatasetTermCandidates(terms, datasets);
    expect(new Set(offered.map((c) => c.term))).toEqual(new Set(terms));
    for (const term of terms) {
      for (const dataset of datasets) {
        for (const measure of dataset.measures) {
          if (findDatasetTermCandidates([term], [{ ...dataset, measures: [measure] }]).length === 0) continue;
          expect(isNearDatasetTerm(term, measure), `${term} ~ ${measure.label}`).toBe(true);
        }
      }
    }
  });
});

/**
 * [#48225, ruling record 8300029900] A term with no hit in any dataset listed
 * is compared once more without 多少 and 的, on both sides: 欠我多少报销款 is the
 * declared 欠我的报销款. Nothing else comes off, and nothing looser is a hit.
 */
describe('[#48225] the second comparison: 多少 and 的 come off both sides', () => {
  const REIMBURSEMENT = {
    name: 'reimbursement',
    dimensions: [{ name: 'claim_status', label: '报销状态' }],
    measures: [
      { name: 'owed_to_me', label: 'Amount Owed to Me', synonyms: ['欠我的报销款', '没拿到的报销款'] },
      { name: 'owed_to_employees', label: 'Amount Owed to Employees', synonyms: ['欠员工的报销款'] },
      { name: 'paid_back', label: 'Amount Paid Back', synonyms: ['付给员工的报销款'] },
    ],
  };
  const one = (name: string, ...synonyms: string[]) => ({ name, dimensions: [], measures: [{ name: `${name}_m`, label: 'M', synonyms }] });
  const hits = (term: string, datasets: Parameters<typeof matchListedDatasetTerms>[1]) =>
    matchListedDatasetTerms([term], datasets).flat().map((m) => `${m.member} ${m.matchedOn}`);

  it('reaches the one declared word, also for a term that carries neither word', () => {
    for (const [term, measure] of [
      ['欠我多少报销款', 'owed_to_me'],
      ['没拿到多少报销款', 'owed_to_me'],
      ['欠员工多少报销款', 'owed_to_employees'],
      ['欠员工报销款', 'owed_to_employees'],
      ['付给员工多少报销款', 'paid_back'],
    ]) {
      expect(hits(term, [REIMBURSEMENT]), term).toEqual([`measures.${measure} synonym`]);
      expect(findDatasetTermCandidates([term], [REIMBURSEMENT]), term).toEqual([]);
    }
  });

  it('nothing looser is a hit: the noun alone, a word more, another verb, 几', () => {
    for (const term of ['报销款', '多少报销款', '还欠我多少报销款', '付了多少报销款', '没到手的报销款', '欠我几笔报销款']) {
      expect(hits(term, [REIMBURSEMENT]), term).toEqual([]);
    }
  });

  it('a term that is only these words, or keeps one code point, matches nothing', () => {
    const tiny = one('tiny', '款', '的款', '多少款');
    for (const term of ['多少', '的', '多少的', '多多少少', '款多少', '的 款']) expect(hits(term, [tiny, REIMBURSEMENT]), term).toEqual([]);
  });

  it('an exact hit in ANY dataset listed stops the second comparison in every one, whichever is listed first', () => {
    const exact = one('exact', '欠我多少报销款');
    for (const datasets of [[REIMBURSEMENT, exact], [exact, REIMBURSEMENT]]) {
      expect(hits('欠我多少报销款', datasets)).toEqual(['measures.exact_m synonym']);
    }
    // A hit on a dimension is an exact hit too.
    const grouping = { name: 'g', dimensions: [{ name: 'd', label: '欠员工报销款' }], measures: [] };
    expect(hits('欠员工报销款', [REIMBURSEMENT, grouping])).toEqual(['dimensions.d label']);
    // Without the exact one, the same term is the other dataset's.
    expect(hits('欠我多少报销款', [REIMBURSEMENT, one('other', '回款')])).toEqual(['measures.owed_to_me synonym']);
  });

  it('two measures equal only without the words are both reported', () => {
    expect(hits('欠我多少货款', [one('a', '欠我的货款'), one('b', '欠我货款')])).toEqual(['measures.a_m synonym', 'measures.b_m synonym']);
  });

  it('a word holding 的 inside keeps its exact hit, and is no other word', () => {
    const trips = { name: 'trips', dimensions: [{ name: 'destination', label: '目的地' }], measures: [] };
    expect(hits('目的地', [trips])).toEqual(['dimensions.destination label']);
    expect(hits('目的', [trips])).toEqual([]);
  });

  it('matchDatasetTerms is the same rule over one dataset', () => {
    const terms = ['欠我多少报销款', '报销状态', '报销款', '多少报销状态'];
    expect(matchDatasetTerms(terms, REIMBURSEMENT)).toEqual(matchListedDatasetTerms(terms, [REIMBURSEMENT])[0]);
    expect(matchDatasetTerms(terms, REIMBURSEMENT).map((m) => m.term)).toEqual(['欠我多少报销款', '报销状态']);
  });

  it('a term with 多少 that reaches only dimensions is no hit; with a measure anywhere, every one it reaches is', () => {
    const grouping = { name: 'g', dimensions: [{ name: 'customer', label: '客户' }], measures: [] };
    expect(hits('多少客户', [grouping])).toEqual([]);
    expect(matchDatasetTerms(['多少客户'], grouping)).toEqual([]);
    expect(findDatasetTermCandidates(['多少客户'], [grouping]).map((c) => c.member)).toEqual(['dimensions.customer']);
    for (const datasets of [[grouping, one('active', '客户')], [one('active', '客户'), grouping]]) {
      expect(hits('多少客户', datasets).sort()).toEqual(['dimensions.customer label', 'measures.active_m synonym']);
      expect(findDatasetTermCandidates(['多少客户'], datasets)).toEqual([]);
    }
    // Written in the dimension's own word, it is an exact hit, as before.
    expect(hits('多少客户', [{ ...grouping, dimensions: [{ name: 'd', label: '多少客户' }] }])).toEqual(['dimensions.d label']);
    // 的 alone asks for no number.
    expect(hits('报销的状态', [REIMBURSEMENT])).toEqual(['dimensions.claim_status label']);
  });

  it('a term reads as the same term without the two words: same hits, same candidates, same named field', () => {
    const pending: CandidateDataset = {
      name: 'claims',
      dimensions: [{ name: 'expense_type', label: '报销的类型' }],
      measures: [
        // 报销 is inside 多少报销款, and 报销款 is inside 欠供应商的报销款: both readings of one term.
        { name: 'claimed', label: '报销' },
        { name: 'supplier', label: '欠供应商的报销款' },
        { name: 'pending_amount', label: '待审的报销金额', filter: { status: 'pending' }, aggregatedField: { object: 'claim', name: 'amount', labels: ['报销的金额'] } },
      ],
    };
    const datasets: CandidateDataset[] = [REIMBURSEMENT, pending];
    const strip = (x: unknown) => JSON.parse(JSON.stringify(x, (k, v) => (k === 'term' ? undefined : v))) as unknown;
    for (const [term, without] of [
      ['多少报销款', '报销款'],
      ['还欠我多少报销款', '还欠我报销款'],
      ['欠员工多少报销款', '欠员工报销款'],
      ['没到手的报销款', '没到手报销款'],
      ['付了多少报销款', '付了报销款'],
      ['报销多少金额', '报销金额'],
      ['多少报销款合计', '报销款合计'],
      ['报销的状态', '报销状态'],
      ['多少', ''],
    ]) {
      expect(strip(matchListedDatasetTerms([term], datasets)), term).toEqual(strip(matchListedDatasetTerms([without], datasets)));
      expect(strip(readDatasetTerms([term], datasets)), term).toEqual(strip(readDatasetTerms([without], datasets)));
      // The host-side read stays as wide as the offer.
      for (const measure of datasets.flatMap((d) => d.measures)) {
        expect(isNearDatasetTerm(term, measure), `${term} ~ ${measure.name}`).toBe(isNearDatasetTerm(without, measure));
      }
    }
    expect(readDatasetTerms(['报销多少金额'], datasets).namedFields).toEqual([expect.objectContaining({ field: 'amount' })]);
    expect(findDatasetTermCandidates(['多少报销款'], datasets).map((c) => c.member)).toContain('measures.supplier');
  });
});
