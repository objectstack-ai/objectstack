// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { columnSums, supportedNumbers } from '../../src/score/derived-figures.js';
import { gradePersonaRun, type PersonaRunInput, type RunToolCall, type RunTranscript } from '../../src/score/scenario-run-grade.js';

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
  const ok = (n: number, accepted: readonly number[]) => supportedNumbers([[n]], new Set(accepted))[0];

  it('accepts a number, a sum and a difference of two, in either order', () => {
    expect([100, 130, 70].map((n) => ok(n, [100, 30]))).toEqual([true, true, true]);
    expect(ok(0.3, [0.1, 0.2])).toBe(true);
  });

  it('⛔ no second step, product, ratio, percentage, doubling or zero', () => {
    expect([160, 3000, 3.33, 30.5, 200, 0].map((n) => ok(n, [100, 30]))).toEqual([false, false, false, false, false, false]);
  });

  it('a figure the reply derives is no operand of its next one', () => {
    expect(supportedNumbers([[100], [30], [130], [160]], new Set([100, 30]))).toEqual([true, true, true, false]);
  });

  it('two equal figures the reply writes add up', () => {
    expect(supportedNumbers([[9], [9], [18]], new Set([9]))).toEqual([true, true, true]);
    expect(supportedNumbers([[9], [18]], new Set([9]))).toEqual([true, false]);
  });
});
