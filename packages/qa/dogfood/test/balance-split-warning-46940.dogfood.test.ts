// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// END-TO-END gate for #46940: a widget, a report or a report's chart that
// groups a balance measure in a way its query is refused for
// (`400 DATASET_INVALID`) is advised where it is saved
// (`balance-measure-split-refused`, a warning), and one whose query is answered
// is not. Each case asks the two doors about one selection and holds them to
// the same answer, so the rule cannot drift from the query it speaks for.
// Before the rule, every save here answered 200 and said nothing.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';
import { ensurePair } from './customization-pair.js';

const PAIR_PKG = 'com.example.showcase.custom';
const DATASET = 'os46940_budget';
const RULE = 'balance-measure-split-refused';

/** `started` and `started_month` read one column; `ended` is a second date. */
const dataset = {
  name: DATASET,
  label: 'Budget over time',
  object: 'showcase_project',
  dimensions: [
    { name: 'status', label: 'Status', field: 'status', type: 'string' },
    { name: 'started', label: 'Started', field: 'start_date', type: 'date' },
    { name: 'started_month', label: 'Start month', field: 'start_date', type: 'date', dateGranularity: 'month' },
    { name: 'ended', label: 'Ended', field: 'end_date', type: 'date', dateGranularity: 'month' },
  ],
  measures: [
    { name: 'total', label: 'Total', aggregate: 'sum', field: 'budget' },
    { name: 'opening', label: 'Opening', aggregate: 'sum', field: 'budget', balance: { at: 'start', dimension: 'started' } },
    { name: 'closing', label: 'Closing', aggregate: 'sum', field: 'budget', balance: { at: 'end', dimension: 'started' } },
    { name: 'owed', label: 'Owed', aggregate: 'sum', field: 'budget', balance: { at: 'end', dimension: 'ended' } },
    { name: 'change', label: 'Change', derived: { op: 'difference', of: ['closing', 'opening'] } },
  ],
};

interface Case { name: string; dimensions: string[]; values: string[]; refused: boolean; dateGranularity?: string }
const CASES: Case[] = [
  { name: 'the bare date', dimensions: ['started'], values: ['closing'], refused: true },
  { name: 'the bare date, through a derived measure', dimensions: ['status', 'started'], values: ['change'], refused: true },
  { name: 'the date in two columns', dimensions: ['started_month', 'started'], values: ['closing'], refused: true },
  { name: 'two balances on two dates, by both', dimensions: ['started_month', 'ended'], values: ['closing', 'owed'], refused: true },
  { name: 'the date in buckets', dimensions: ['started_month', 'status'], values: ['closing'], refused: false },
  { name: 'another date', dimensions: ['ended'], values: ['closing'], refused: false },
  { name: 'two balances, by one of the dates', dimensions: ['started_month'], values: ['closing', 'owed'], refused: false },
  { name: 'the bare date of a plain sum', dimensions: ['started'], values: ['total'], refused: false },
  { name: 'no date', dimensions: ['status'], values: ['closing', 'owed'], refused: false },
];
/** Only a widget has a bucket size of its own. */
const WIDGET_CASES: Case[] = [
  ...CASES,
  { name: 'the bare date, bucketed by the widget', dimensions: ['started'], values: ['closing'], dateGranularity: 'month', refused: false },
  { name: 'the date in two columns, bucketed by the widget', dimensions: ['started', 'started_month'], values: ['closing'], dateGranularity: 'month', refused: true },
];

describe('dogfood: a balance no query answers is advised at the save (#46940)', () => {
  let stack: VerifyStack;
  let token: string;

  beforeAll(async () => {
    stack = await bootShowcase();
    token = await stack.signIn();
    await ensurePair(stack, token, 'com.example.showcase');
    const saved = await call('PUT', `/meta/dataset/${DATASET}?package=${PAIR_PKG}`, dataset);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  }, 180_000);

  afterAll(async () => {
    await stack?.stop?.();
  });

  async function call(method: 'PUT' | 'POST', path: string, body: unknown) {
    const res = await stack.apiAs(token, method, path, body);
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  }

  /** Saves the item; answers the paths the rule names. */
  async function advised(type: string, item: { name: string } & Record<string, unknown>) {
    const res = await call('PUT', `/meta/${type}/${item.name}?package=${PAIR_PKG}`, item);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const advisories = (res.body.advisories ?? res.body.data?.advisories ?? []) as Array<{ rule: string; severity: string }>;
    return advisories.filter((a) => a.rule === RULE).map((a) => a.severity);
  }

  /** Whether the query the surface sends is refused. */
  async function refused({ dimensions, values, dateGranularity }: Case) {
    const res = await call('POST', '/analytics/dataset/query', {
      datasetName: DATASET,
      selection: { dimensions, measures: values, ...(dateGranularity ? { dateGranularity } : {}) },
    });
    if (res.status === 200) return false;
    expect([res.status, res.body.code], JSON.stringify(res.body)).toEqual([400, 'DATASET_INVALID']);
    return true;
  }

  it.each(WIDGET_CASES)('a dashboard widget: $name', async (c) => {
    expect(await refused(c)).toBe(c.refused);
    expect(await advised('dashboard', {
      name: 'os46940_board',
      label: 'Board',
      widgets: [{
        id: 'w1',
        title: 'Budget',
        type: 'table',
        dataset: DATASET,
        dimensions: c.dimensions,
        values: c.values,
        layout: { x: 0, y: 0, w: 6, h: 4 },
        ...(c.dateGranularity ? { options: { dateGranularity: c.dateGranularity } } : {}),
      }],
    })).toEqual(c.refused ? ['warning'] : []);
  });

  it.each(CASES)('a report: $name', async (c) => {
    expect(await refused(c)).toBe(c.refused);
    expect(await advised('report', {
      name: 'os46940_report',
      label: 'Budget',
      type: 'summary',
      dataset: DATASET,
      rows: c.dimensions,
      values: c.values,
    })).toEqual(c.refused ? ['warning'] : []);
  });

  it("a report's chart asks its own query: the table is answered and the chart is not", async () => {
    const report = (xAxis: string) => ({
      name: 'os46940_chart',
      label: 'Budget',
      type: 'summary',
      dataset: DATASET,
      rows: ['started_month'],
      values: ['closing'],
      chart: { type: 'line', xAxis, yAxis: 'closing' },
    });
    expect(await advised('report', report('started'))).toEqual(['warning']);
    expect(await advised('report', report('started_month'))).toEqual([]);
  });
});
