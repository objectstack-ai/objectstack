// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#42999] One calendar range counts the same records on a dashboard and in a
// list. A KPI sends its range as explicit bare days on a `datetime` field, a
// click opens the list the answer states (`drillScopes`, `drillRanges`), and a
// person can filter a list by the same two days. The three must agree, in an
// organization east of UTC and in one west of it, and a preset must agree with
// the days it names.
//
// Everything is asked over REST of a server in this process. The records at
// each end of the range sit between UTC's midnight and the zone's, so a door
// that cuts at UTC's midnight answers another set.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';

const DEAL = 'odd_deal';
/** A quarter in the years of no other record here. */
const FROM = '2031-10-01';
const TO = '2031-12-31';

/** Each record's instant. The first two straddle the quarter's start, the last two its end. */
const QUARTER = {
  eve: '2031-09-30T20:00:00.000Z', // October in Shanghai only
  dawn: '2031-10-01T02:00:00.000Z', // still September in New York
  middle: '2031-11-15T12:00:00.000Z',
  dusk: '2031-12-31T20:00:00.000Z', // January in Shanghai
  after: '2032-01-01T02:00:00.000Z', // December in New York only
} as const;

const ZONES: ReadonlyArray<[zone: string, expected: string[]]> = [
  ['Asia/Shanghai', ['dawn', 'eve', 'middle']],
  ['America/New_York', ['after', 'dusk', 'middle']],
  ['UTC', ['dawn', 'dusk', 'middle']],
];

const dataset = {
  name: 'odd_deals', label: 'Deals', object: DEAL,
  dimensions: [{ name: 'closed', label: 'Closed', field: 'closed_at', type: 'date' }],
  measures: [{ name: 'won', label: 'Won', aggregate: 'count', filter: { stage: 'won' } }],
};

const fixture = defineStack({
  manifest: {
    id: 'com.dogfood.organization-day-dashboard', namespace: 'odd', version: '0.0.0', type: 'app',
    name: 'Organization Day Dashboard Fixture', description: 'One object with a date-time field to report on.',
  },
  objects: [ObjectSchema.create({
    name: DEAL, label: 'Deal', pluralLabel: 'Deals', sharingModel: 'public_read_write',
    fields: {
      name: Field.text({ label: 'Name', required: true }),
      stage: Field.text({ label: 'Stage' }),
      closed_at: Field.datetime({ label: 'Closed at' }),
    },
  } as never)],
});

interface Answer {
  rows: Array<{ won: number }>;
  drillScopes?: Record<string, Record<string, unknown>>;
  drillRanges?: Array<Record<string, { field: string; gte?: string; lt?: string }>>;
}

describe('a dashboard range, its drill and the same list filter count one set of records', () => {
  let stack: VerifyStack;
  let token: string;

  const ask = async (method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(token, method, path, body);
    const text = await res.text();
    expect(res.status, `${method} ${path}: ${text}`).toBeLessThan(300);
    return JSON.parse(text);
  };
  const setZone = async (timezone: string) => {
    const res = await stack.raw('/api/settings/localization', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ timezone }),
    });
    expect(res.status, await res.text()).toBe(200);
  };
  const listed = async (filter: Record<string, unknown>): Promise<string[]> => {
    const body = await ask('GET', `/data/${DEAL}?filter=${encodeURIComponent(JSON.stringify(filter))}`);
    return (body.records ?? body.data).map((row: { name: string }) => row.name).sort();
  };
  const report = (selection: Record<string, unknown>): Promise<Answer> =>
    ask('POST', '/analytics/dataset/query', { dataset, selection: { dimensions: [], measures: ['won'], ...selection } });
  /** The records a click on the KPI lists: the measure's scope and the answered window. */
  const drilled = (answer: Answer): Promise<string[]> => {
    const ranges = Object.values(answer.drillRanges?.[0] ?? {});
    expect(ranges, 'the answer states its window').toHaveLength(1);
    return listed({ ...answer.drillScopes?.won, [ranges[0].field]: { $gte: ranges[0].gte, $lt: ranges[0].lt } });
  };

  beforeAll(async () => {
    stack = await bootStack(fixture as never, { orgContext: true });
    token = await stack.signIn();
    const now = Date.now();
    const recent = Object.fromEntries([-24, 0, 24].map((h) => [`now${h}`, new Date(now + h * 3_600_000).toISOString()]));
    for (const [name, closed_at] of Object.entries({ ...QUARTER, ...recent })) {
      await ask('POST', `/data/${DEAL}`, { name, stage: 'won', closed_at });
    }
    await ask('POST', `/data/${DEAL}`, { name: 'lost', stage: 'lost', closed_at: QUARTER.middle });
  }, 240_000);

  afterAll(async () => { await stack?.stop(); });

  it.each(ZONES)('%s: an explicit range counts the organization\'s days', async (zone, expected) => {
    await setZone(zone);
    const window = await report({ timeDimensions: [{ dimension: 'closed', dateRange: [FROM, TO] }] });
    const filtered = await report({ runtimeFilter: { closed_at: { $gte: FROM, $lte: TO } } });
    expect({
      'the list under the same days': await listed({ stage: 'won', closed_at: { $gte: FROM, $lte: TO } }),
      'the drill': await drilled(window),
      'the KPI': window.rows[0].won,
      'the KPI under a dashboard filter': filtered.rows[0].won,
    }).toEqual({
      'the list under the same days': expected,
      'the drill': expected,
      'the KPI': expected.length,
      'the KPI under a dashboard filter': expected.length,
    });
  }, 60_000);

  it('a preset and the day it names count the same records, while UTC is on another day', async () => {
    // One of the two is always on another calendar day than UTC.
    const zone = new Date().getUTCHours() >= 10 ? 'Pacific/Kiritimati' : 'Pacific/Pago_Pago';
    await setZone(zone);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date());
    const preset = await report({ timeDimensions: [{ dimension: 'closed', dateRange: 'today' }] });
    const explicit = await report({ timeDimensions: [{ dimension: 'closed', dateRange: [today, today] }] });
    expect(await drilled(preset)).toEqual(['now0']);
    expect(await drilled(explicit)).toEqual(['now0']);
    expect([preset.rows[0].won, explicit.rows[0].won]).toEqual([1, 1]);
    expect(explicit.drillRanges).toEqual(preset.drillRanges);
  }, 60_000);
});
