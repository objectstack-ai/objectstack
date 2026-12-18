import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import React from 'react';
import { registerAllFields } from '@object-ui/fields';
import { SchemaRendererProvider } from '@object-ui/react';
import { LineItemsPanel } from './LineItemsPanel';

registerAllFields();

// One existing child line so load() populates `original` and an edit produces
// a diff. The panel edits details of an ALREADY-SAVED parent (parentId known),
// so there is never a $ref — children carry the parent id directly.
function makeDataSource(overrides: any = {}) {
  return {
    getObjectSchema: vi.fn().mockResolvedValue(null),
    find: vi.fn().mockResolvedValue({ data: [{ id: 'l1', amount: 10 }] }),
    create: vi.fn(async (_o: string, d: any) => ({ id: 'newline', ...d })),
    update: vi.fn(async (_o: string, id: string, d: any) => ({ id, ...d })),
    delete: vi.fn(async () => true),
    ...overrides,
  } as any;
}

const schema = {
  childObject: 'po_line',
  relationshipField: 'po',
  parentObject: 'po',
  parentId: 'p1',
  amountField: 'amount',
  totalField: 'total_amount',
  columns: [{ name: 'amount', label: 'Amount', type: 'number' }],
} as any;

function renderPanel(ds: any, panelSchema: any = schema) {
  return render(
    <SchemaRendererProvider dataSource={ds}>
      <LineItemsPanel schema={panelSchema} />
    </SchemaRendererProvider>,
  );
}

/** Wait for load() to finish, edit the first line's Amount → mark dirty. */
async function editFirstLine(to: string) {
  const cell = await waitFor(() => {
    const el = screen.getAllByLabelText('Amount')[0] as HTMLInputElement | undefined;
    if (!el) throw new Error('grid not ready');
    return el;
  });
  fireEvent.change(cell, { target: { value: to } });
}

describe('LineItemsPanel — save via batchTransaction (#2679)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('builds an edit batch (parent rollup as op 0 + child diff) and calls batchTransaction once', async () => {
    const batchTransaction = vi.fn().mockResolvedValue({ results: [] });
    const ds = makeDataSource({ batchTransaction });
    renderPanel(ds);

    await editFirstLine('15');
    fireEvent.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(batchTransaction).toHaveBeenCalledTimes(1));
    const ops = batchTransaction.mock.calls[0][0];
    // op 0 is the parent update carrying the rolled-up total (10 → 15).
    expect(ops[0]).toEqual({
      object: 'po',
      action: 'update',
      id: 'p1',
      data: { total_amount: 15 },
    });
    // The edited line is a child update carrying the parent FK directly.
    const childUpdate = ops.find((o: any) => o.object === 'po_line' && o.action === 'update');
    expect(childUpdate).toMatchObject({ id: 'l1', data: { po: 'p1', amount: 15 } });
  });

  it('still saves against an adapter without batchTransaction (emulation drives update primitives)', async () => {
    const ds = makeDataSource(); // no batchTransaction
    renderPanel(ds);

    await editFirstLine('20');
    fireEvent.click(screen.getByRole('button', { name: /save/i }));

    // Emulation applies op 0 (parent rollup) and the child update via the
    // adapter's own update() primitive.
    await waitFor(() =>
      expect(ds.update).toHaveBeenCalledWith('po', 'p1', { total_amount: 20 }),
    );
    await waitFor(() =>
      expect(ds.update).toHaveBeenCalledWith('po_line', 'l1', expect.objectContaining({ po: 'p1', amount: 20 })),
    );
  });
});

// objectstack#41466 — the spec refuses `totalField` without `amountField`, and
// the panel no longer fills the gap with the child column named `amount`: such
// off-spec input saves the lines, writes no parent total, says so once per
// save, and draws no footer.
describe('LineItemsPanel — `totalField` without `amountField` sums no column by name (objectstack#41466)', () => {
  beforeEach(() => vi.clearAllMocks());

  const { amountField: _omitted, ...withoutAmount } = schema;

  it('saves the lines with no parent rollup, warns, and draws no footer', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const batchTransaction = vi.fn().mockResolvedValue({ results: [] });
    const ds = makeDataSource({ batchTransaction });
    const view = renderPanel(ds, withoutAmount);

    await editFirstLine('15');
    expect(view.container.querySelector('tfoot')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(batchTransaction).toHaveBeenCalledTimes(1));
    const ops = batchTransaction.mock.calls[0][0] as Array<Record<string, any>>;
    expect(ops.some((o) => o.object === 'po' && o.data && 'total_amount' in o.data)).toBe(false);
    expect(ops.find((o) => o.object === 'po_line' && o.action === 'update')).toMatchObject({ id: 'l1', data: { amount: 15 } });
    expect(warn.mock.calls.some((c) => String(c[0]).includes('no amountField'))).toBe(true);
    warn.mockRestore();
  });

  it('CONTROL: with `amountField` the same save rolls the sum up and the grid draws its footer', async () => {
    const batchTransaction = vi.fn().mockResolvedValue({ results: [] });
    const view = renderPanel(makeDataSource({ batchTransaction }));
    await editFirstLine('15');
    expect(view.container.querySelector('tfoot')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(batchTransaction).toHaveBeenCalledTimes(1));
    expect(batchTransaction.mock.calls[0][0][0]).toMatchObject({ object: 'po', data: { total_amount: 15 } });
  });
});
