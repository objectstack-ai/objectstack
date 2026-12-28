/**
 * objectstack#46444 — in a report with a period, the number of a balance
 * measure drills to the records it read: before the period, or through its last
 * day. A line that holds more than one of them stands for no one list.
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

const before = (lt: string) => ({ posted: { field: 'day', lt } });
const source = {
  queryDataset: vi.fn(async () => ({
    object: 'entry',
    rows: [{ item: 'bolt', site: 'north', opening: 110, moved: 15, closing: 125 }],
    dimensionFields: { item: 'item', site: 'site' },
    drillRawRows: [{ item: 'bolt', site: 'north' }],
    drillRanges: [{ posted: { field: 'day', gte: '2026-03-01', lt: '2026-04-01' } }],
    drillScopes: { opening: {}, moved: {}, closing: {} },
    balanceDrillRanges: [{ opening: before('2026-03-01'), closing: before('2026-04-01') }],
  })),
};
const draw = (report: Record<string, unknown>) => {
  const onDrill = vi.fn();
  render(<DatasetReportRenderer report={{ name: 'r', dataset: 'stock', ...report }} dataSource={source} runtimeFilter={{ kind: 'buy' }} onDrill={onDrill} />);
  return async (text: string) => {
    onDrill.mockClear();
    fireEvent.click(await screen.findByText(text));
    return onDrill.mock.calls[0]?.[0].objectFilter;
  };
};

describe('DatasetReportRenderer: a balance number drills to the records it read', () => {
  it.each([
    ['a summary', { type: 'summary', rows: ['item'], values: ['opening', 'moved', 'closing'] }, {}],
    ['a matrix', { type: 'matrix', rows: ['item'], columns: ['site'], values: ['opening', 'moved', 'closing'] }, { site: 'north' }],
  ])('%s', async (_name, report, across) => {
    const click = draw(report);
    const filterOf = async (text: string) => JSON.stringify(await click(text));
    for (const [text, own] of [['110', '"$lt":"2026-03-01"'], ['125', '"$lt":"2026-04-01"']]) {
      const filter = await filterOf(text);
      expect(filter).toContain(own);
      expect(filter).toContain('"kind":"buy"');
      expect(filter).not.toContain('$gte');
      for (const value of Object.values(across)) expect(filter).toContain(String(value));
    }
    expect(await filterOf('15')).toContain('"$gte":"2026-03-01"');
  });

  it('a line with an opening and a closing opens nothing', async () => {
    const click = draw({ type: 'summary', rows: ['item'], values: ['opening', 'closing'] });
    expect(await click('bolt')).toBeUndefined();
  });

  it('a line whose balances are of one end opens that list', async () => {
    const click = draw({ type: 'summary', rows: ['item'], values: ['closing'] });
    expect(JSON.stringify(await click('bolt'))).toContain('"$lt":"2026-04-01"');
  });
});
