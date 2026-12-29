/**
 * objectstack#46472 — in a report with a balance per month, a line drills to the
 * records through the end of ITS month, a subtotal to those of the total it
 * shows, and the line of undated records, which has no balance, to nothing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DatasetReportRenderer } from '../DatasetReportRenderer';

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const until = (lt: string) => ({ posted: { field: 'day', lt } });
const month = (gte: string, lt: string) => ({ posted: { field: 'day', gte, lt } });
const answer = {
  object: 'entry',
  rows: [
    { item: 'bolt', posted: '2026-03', closing: 125 },
    { item: 'bolt', posted: '2026-04', closing: 118 },
    { item: 'bolt', posted: null, closing: null },
    { item: 'nut', posted: '2026-03', closing: 40 },
    { item: 'nut', posted: '2026-04', closing: 41 },
  ],
  fields: [{ name: 'item', type: 'string' }, { name: 'posted', type: 'time' }, { name: 'closing', type: 'number' }],
  dimensionFields: { item: 'item' },
  drillRawRows: ['bolt', 'bolt', 'bolt', 'nut', 'nut'].map((item) => ({ item })),
  drillRanges: [month('2026-03-01', '2026-04-01'), month('2026-04-01', '2026-05-01'), {}, month('2026-03-01', '2026-04-01'), month('2026-04-01', '2026-05-01')],
  drillScopes: { closing: {} },
  balanceDrillRanges: [
    { closing: until('2026-04-01') }, { closing: until('2026-05-01') }, {}, { closing: until('2026-04-01') }, { closing: until('2026-05-01') },
  ],
  totals: [
    { dimensions: ['item'], rows: [{ item: 'nut', closing: 4141 }, { item: 'bolt', closing: 1181 }] },
    { dimensions: [], rows: [{ closing: 159 }] },
  ],
  balanceDrillTotals: [[{ closing: until('2026-05-01') }, { closing: until('2026-05-02') }], [{ closing: until('2026-05-01') }]],
};
const draw = (over: Record<string, unknown> = {}) => {
  const onDrill = vi.fn();
  const source = { queryDataset: vi.fn(async () => ({ ...answer, ...over })) };
  render(<DatasetReportRenderer report={{ name: 'r', dataset: 'stock', type: 'summary', rows: ['item', 'posted'], values: ['closing'] }} dataSource={source as never} onDrill={onDrill} />);
  return async (text: string) => {
    onDrill.mockClear();
    fireEvent.click(await screen.findByText(text));
    return onDrill.mock.calls[0] ? JSON.stringify(onDrill.mock.calls[0][0].objectFilter) : undefined;
  };
};

describe('DatasetReportRenderer: a balance per month drills by its own line', () => {
  it('each month to its own end', async () => {
    const click = draw();
    const march = await click('125');
    expect(march).toContain('"$lt":"2026-04-01"');
    expect(march).not.toContain('$gte');
    expect(march).toContain('bolt');
    expect(await click('118')).toContain('"$lt":"2026-05-01"');
  });

  it('a subtotal to the range of the total it shows, not of its first month', async () => {
    const click = draw();
    const bolt = await click('1181');
    expect(bolt).toContain('"$lt":"2026-05-02"');
    expect(bolt).toContain('bolt');
  });

  it('a subtotal the answer states no range for opens nothing', async () => {
    const click = draw({ balanceDrillTotals: [[{}, {}], [{}]] });
    expect(await click('1181')).toBeUndefined();
  });

  it('the undated line opens nothing and does not look clickable', async () => {
    draw();
    await screen.findByText('125');
    expect(screen.getAllByTestId('dataset-drill-row')).toHaveLength(4);
  });
});
