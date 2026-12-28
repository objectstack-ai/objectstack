/**
 * objectstack#46444 — the number of a balance measure opens the records it
 * read, on a tile and in a table: everything before the period, or through its
 * last day, never the records of the period.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DatasetWidget } from '../DatasetWidget';

const drawerProps: Array<Record<string, any>> = [];
vi.mock('../DrillDownDrawer', () => ({
  DrillDownDrawer: (props: Record<string, any>) => {
    if (props.open) drawerProps.push(props);
    return null;
  },
}));

beforeAll(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })));
});
afterEach(() => {
  cleanup();
  drawerProps.length = 0;
});

const before = (lt: string) => ({ posted: { field: 'day', lt } });
const source = (answer: Record<string, unknown> = {}) => ({
  queryDataset: vi.fn(async () => ({
    object: 'entry',
    rows: [{ item: 'bolt', opening: 110, moved: 15, closing: 125 }],
    fields: ['opening', 'moved', 'closing'].map((name) => ({ name, type: 'number', label: name })),
    dimensionFields: { item: 'item' },
    drillRawRows: [{ item: 'bolt' }],
    drillScopes: { opening: {}, moved: {}, closing: {} },
    balanceDrillRanges: [{ opening: before('2026-03-01'), closing: before('2026-04-01') }],
    ...answer,
  })),
  find: vi.fn(async () => ({ data: [] })),
});
const MARCH = { day: { $gte: '2026-03-01', $lte: '2026-03-31' }, kind: 'buy' };
const filterOf = async () => {
  await waitFor(() => expect(drawerProps.some((p) => p.filter)).toBe(true));
  const { filter } = drawerProps.at(-1)!;
  drawerProps.length = 0;
  return filter;
};
/** Every condition of a drill filter, however its conjunction is spelled. */
const conditions = (filter: any): unknown[] => (filter.$and ? filter.$and.flatMap(conditions) : Object.entries(filter).map(([k, v]) => ({ [k]: v })));

describe('a balance number drills to the records it read', () => {
  it('a tile', async () => {
    render(<DatasetWidget widget={{ type: 'metric', dataset: 'stock', values: ['opening'], filter: MARCH }} dataSource={source()} />);
    fireEvent.click(await screen.findByTestId('dataset-metric-drill'));
    const found = conditions(await filterOf());
    expect(found).toHaveLength(2);
    expect(found).toEqual(expect.arrayContaining([{ kind: 'buy' }, { day: { $lt: '2026-03-01' } }]));
  });

  it('a table: each number by its own range, and no list for the whole row', async () => {
    render(<DatasetWidget widget={{ type: 'table', dataset: 'stock', dimensions: ['item'], values: ['opening', 'moved', 'closing'], filter: MARCH }} dataSource={source()} />);
    const day = async (text: string) => {
      fireEvent.click(await screen.findByText(text));
      return conditions(await filterOf()).filter((c: any) => 'day' in c);
    };
    expect(await day('110')).toEqual([{ day: { $lt: '2026-03-01' } }]);
    expect(await day('125')).toEqual([{ day: { $lt: '2026-04-01' } }]);
    expect(JSON.stringify(await day('15'))).toContain('2026-03-31');
    fireEvent.click(screen.getByText('bolt'));
    expect(drawerProps).toHaveLength(0);
  });
});
