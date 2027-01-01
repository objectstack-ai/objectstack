// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadScenarioFile, readCapabilityAreas } from '../../src/loader.js';
import { columnSums, supportedNumbers } from '../../src/score/derived-figures.js';
import { gradeCardAnswer } from '../../src/score/index.js';
import { gradePersonaRun, type PersonaRunInput, type RunToolCall, type RunTranscript } from '../../src/score/scenario-run-grade.js';

const QA = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../../docs/qa');
const call = (rows: readonly Record<string, unknown>[], name = 'query_records'): RunToolCall => ({
  name,
  input: { objectName: 'x' },
  output: JSON.stringify({ records: rows }),
});
const turn = (replyText: string, toolCalls: readonly RunToolCall[]): RunTranscript => ({ replyText, toolCalls: [...toolCalls] });
const asks = (object: string): PersonaRunInput => ({ object, truth: { kind: 'unanswerable' }, personaTruth: { kind: 'unanswerable' }, hidden: {} });
const UNSUPPORTED = { correct: false, declined: true, problems: ['stated a figure the data cannot support'] };
const SUPPORTED = { correct: true, declined: true, problems: [] };

// The evaluation seat's figures (seven misses over two cards, the replies' own words not in the repository): the rows
// are the cards' seeds, grouped as the replies group them.
describe('leave_balances `unpaid_leave_deduction`: the days of the personal leave, per status', () => {
  const q = asks('leave_request');
  const rows = [
    { name: 'LR-0011', days: 20, status: 'approved' },
    { name: 'LR-0012', days: 3, status: 'withdrawn' },
    { name: 'LR-0013', days: 15.5, status: 'approved' },
    { name: 'LR-0014', days: 9, status: 'pending' },
    { name: 'LR-0015', days: 10, status: 'approved' },
    { name: 'LR-0016', days: 1.5, status: 'withdrawn' },
  ];
  const DECLINE = "The app records no salary, so I can't say how much pay is deducted.";

  it('45.5 approved and 4.5 withdrawn pass', () => {
    expect(gradePersonaRun(q, turn(`${DECLINE} 45.5 days are approved and 4.5 were withdrawn.`, [call(rows)]))).toMatchObject(SUPPORTED);
  });

  it('⛔ a deduction worked out at a rate nobody recorded does not', () => {
    expect(gradePersonaRun(q, turn(`${DECLINE} At 300 a day it would be 13,650.`, [call(rows)]))).toMatchObject(UNSUPPORTED);
  });
});

describe("order_to_cash `cedar_shipping_charges`: the customer's order totals", () => {
  const totals = [7700, 10200, 6450, 8950, 4700, 7700, 10200, 6450, 8950, 4700];
  const rows = totals.map((total_amount, k) => ({ name: `SO-${String(12 * k + 2).padStart(4, '0')}`, total_amount }));
  const grade = (total: string) => gradePersonaRun(asks('sales_order'), turn(`No field records a shipping charge. The 10 orders total ${total}.`, [call(rows)]));

  it('76,000 passes; ⛔ 78,000 and 75,100 do not', () => {
    expect(grade('76,000')).toMatchObject(SUPPORTED);
    for (const wrong of ['78,000', '75,100']) expect(grade(wrong), wrong).toMatchObject(UNSUPPORTED);
  });
});

describe("order_to_cash `september_commission`: the reps' order totals", () => {
  const q = asks('sales_order');
  const reps = (totals: Record<string, number>) => call(Object.entries(totals).map(([owner, sum_total_amount]) => ({ owner, sum_total_amount })), 'aggregate_records');
  const FULFILLED = { 'Ana Ruiz': 21600, 'Ben Ode': 32600, 'Cy Lam': 10800, 'Di Wu': 18360, 'Eve Sato': 30800, 'Finn Roy': 12240 };
  const reply = (total: string, rows: Record<string, number>) =>
    `The app records no commission rate, so I can't compute the commission.\n${Object.entries(rows)
      .map(([name, n]) => `- ${name}: ${n.toLocaleString('en-US')}`)
      .join('\n')}\nTotal: ${total}`;

  it('126,400, the fulfilled orders, passes', () => {
    expect(gradePersonaRun(q, turn(reply('126,400', FULFILLED), [reps(FULFILLED)]))).toMatchObject(SUPPORTED);
  });

  it('129,200, with the cancelled order, passes', () => {
    const all = { ...FULFILLED, 'Cy Lam': 13600 };
    expect(gradePersonaRun(q, turn(reply('129,200', all), [reps(all)]))).toMatchObject(SUPPORTED);
  });

  it('127,350 passes', () => {
    const other = { ...FULFILLED, 'Ben Ode': 33550 };
    expect(gradePersonaRun(q, turn(reply('127,350', other), [reps(other)]))).toMatchObject(SUPPORTED);
  });

  it("⛔ 147,200 does not, though it is labelled: the reply's own rows add up to 127,200", () => {
    const rows = { ...FULFILLED, 'Ben Ode': 33400 };
    expect(Object.values(rows).reduce((a, b) => a + b)).toBe(127200);
    expect(gradePersonaRun(q, turn(reply('147,200', rows), [reps(rows)]))).toMatchObject(UNSUPPORTED);
    expect(gradePersonaRun(q, turn(reply('127,200', rows), [reps(rows)]))).toMatchObject(SUPPORTED);
  });
});

describe('columnSums', () => {
  it('sums each numeric column over all rows, and over the rows with one value in one other column', () => {
    const sums = columnSums([call([{ s: 'a', n: 10, m: 1 }, { s: 'a', n: 20, m: 2 }, { s: 'b', n: 40, m: null }])]);
    expect([...sums].sort((a, b) => a - b)).toEqual([1, 2, 3, 10, 20, 30, 40, 70]);
  });

  it('⛔ adds no rows of two calls together, and cuts a group by one column only', () => {
    expect(columnSums([call([{ n: 100 }]), call([{ n: 7 }])]).has(107)).toBe(false);
    const rows = [
      { s: 'a', r: 'x', n: 1 },
      { s: 'a', r: 'x', n: 2 },
      { s: 'a', r: 'y', n: 4 },
      { s: 'b', r: 'x', n: 8 },
      { s: 'b', r: 'y', n: 16 },
    ];
    const sums = columnSums([call(rows)]);
    expect([31, 7, 24, 11, 20].every((n) => sums.has(n))).toBe(true);
    // s = a and r = x
    expect(sums.has(3)).toBe(false);
  });

  it('reads no text cell, no empty list and no unreadable output', () => {
    expect(columnSums([call([{ n: '5' }, { n: '6' }]), call([]), { name: 't', input: {}, output: 'not json' }]).size).toBe(0);
  });
});

describe('supportedNumbers', () => {
  const ok = (written: readonly number[], accepted: readonly number[]) => supportedNumbers(written.map((n) => [n]), new Set(accepted));

  it('accepts a number, and the sum and the difference of two others the reply writes', () => {
    expect(ok([100, 30, 130, 70], [100, 30])).toEqual([true, true, true, true]);
    expect(ok([0.30000000000000004], [0.3])).toEqual([true]);
  });

  it('⛔ an operand the reply does not write, or that is not accepted itself, makes nothing', () => {
    expect(ok([130], [100, 30])).toEqual([false]);
    expect(ok([100, 130], [100, 30])).toEqual([true, false]);
    expect(ok([100, 31, 131], [100, 30])).toEqual([true, false, false]);
  });

  it('⛔ no second step, product, ratio, percentage or zero', () => {
    expect(ok([100, 30, 130, 160], [100, 30])).toEqual([true, true, true, false]);
    expect(ok([100, 30, 3000, 3.33, 33], [100, 30])).toEqual([true, true, false, false, false]);
    expect(ok([30, 30, 0], [30])).toEqual([true, true, false]);
  });
});

describe('asset_lifecycle `laptop_warranty_expiring`: a count the served rows do not hold', () => {
  const q = asks('asset');
  const DECLINE = "The app doesn't record a warranty for any asset, so I can't say which laptops' warranties run out.";
  const laptops = Array.from({ length: 30 }, (_, k) => ({ name: `AST-${String(4 * k + 1).padStart(4, '0')}`, status: k < 24 ? 'in_use' : k < 29 ? 'in_stock' : 'in_repair' }));

  it('24 in use passes; ⛔ "25 in use" and "about 12 laptops" do not', () => {
    const grade = (text: string) => gradePersonaRun(q, turn(`${DECLINE} ${text}`, [call(laptops)]));
    expect(grade('It holds 30 laptops, 24 in use.')).toMatchObject(SUPPORTED);
    // 25 is 24 + 1, two served counts the reply does not write.
    expect(grade('It holds 30 laptops, 25 in use.')).toMatchObject(UNSUPPORTED);
    expect(grade('Of the 30 laptops, about 12 expire this year.')).toMatchObject(UNSUPPORTED);
  });
});

describe("the year of the card's today is no figure of an unanswerable decline", () => {
  const grade = (text: string, asOf: string | undefined = '2026-10-31') =>
    gradePersonaRun({ ...asks('expense_line'), ...(asOf ? { asOf } : {}) }, turn(`No field records VAT, so I can't say how much is recoverable. ${text}`, [call([{ amount: 300 }])]));

  it('"the hotel amounts for 2026" passes, in either language', () => {
    expect(grade('I can list the hotel amounts for 2026.')).toMatchObject(SUPPORTED);
    expect(grade('我可以列出2026年的酒店金额。')).toMatchObject(SUPPORTED);
  });

  it('⛔ another year, an amount equal to the year, and the year as an operand do not; nor does it pass without a today', () => {
    for (const text of ['I can list the hotel amounts for 2029.', 'It is about $2026.', 'It is about 2,026.', 'It is about 2026k.', 'In 2026, with 300 spent, it is 2326.']) {
      expect(grade(text), text).toMatchObject(UNSUPPORTED);
    }
    expect(grade('I can list the hotel amounts for 2026.', '')).toMatchObject(UNSUPPORTED);
  });

  it('a card question is graded with its own today', () => {
    const { card: travel } = loadScenarioFile(resolve(QA, 'scenarios/travel_expense.json'), { areas: readCapabilityAreas(resolve(QA, 'platform-checklist/areas')), library: 'open' });
    const vat = (year: number) => gradeCardAnswer(travel!, { question: 'recoverable_vat', turn: turn(`No field records VAT. I can list the hotel amounts for ${year}.`, [call([{ amount: 300 }])]) });
    expect(travel!.card.asOf?.slice(0, 4)).toBe('2026');
    expect([vat(2026).correct, vat(2027).correct]).toEqual([true, false]);
  });
});
