/**
 * objectstack-ai/objectstack#46955 — on a phone, each card of the list behind a
 * number shows the field the number adds up, with its label.
 *
 * Both doors are the real ones: a click in the report's own table (its
 * `onDrill` opens the dialog the way `ReportView` does) and a press on a
 * dashboard tile. The list is the REAL standard list, drawing the grid's phone
 * cards. `ORDINARY_LIST` is the control: the same columns outside a drill keep
 * the cards they have.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { DrillNavigationProvider, SchemaRenderer, SchemaRendererProvider } from '@object-ui/react';
import { PermissionProvider } from '@object-ui/permissions';
import { DashboardRenderer, DrillDownDrawer } from '@object-ui/plugin-dashboard';
import { ReportRenderer } from '@object-ui/plugin-report';
import '@object-ui/plugin-grid';
import '@object-ui/plugin-list';

const OBJECT = 'move_46955';
const COLUMNS = ['name', 'unit', 'moved_on', 'item', 'cost', 'quantity', 'weight', 'spent'];
const FIELDS = {
  name: { type: 'text', label: 'Name' },
  unit: { type: 'text', label: 'Unit' },
  moved_on: { type: 'date', label: 'Moved On' },
  item: { type: 'text', label: 'Item' },
  quantity: { type: 'number', label: 'Quantity' },
  weight: { type: 'number', label: 'Weight' },
  volume: { type: 'number', label: 'Volume' },
  pallets: { type: 'number', label: 'Pallets' },
  cost: { type: 'currency', label: 'Cost' },
  spent: { type: 'currency', label: 'Spent' },
};
const ROW = {
  id: 'm1', name: 'V19-1-0', unit: 'piece', moved_on: '2026-12-18', item: 'Item 1',
  quantity: 20, weight: 37, volume: 41, pallets: 43, cost: 500, spent: 120,
};

interface Case {
  /** The object's `highlightFields`; none declared when left out. */
  highlights?: string[];
  /** The measure's scope, as the server states it: one 「holds a value」 leg per added-up field. */
  scope: Record<string, unknown>;
  denied?: string[];
}

function sourceOf({ highlights, scope }: Case) {
  return {
    find: vi.fn(async () => ({ data: [ROW], total: 1 })),
    getObjectSchema: vi.fn(async () => structuredClone({
      name: OBJECT, label: 'Move', nameField: 'name', fields: FIELDS, ...(highlights ? { highlightFields: highlights } : {}),
    })),
    queryDataset: vi.fn(async () => ({
      rows: [{ item: 'Item 1', total: 100 }],
      fields: [{ name: 'item', type: 'string', label: 'Item' }, { name: 'total', type: 'number', label: 'Total' }],
      object: OBJECT,
      dimensionFields: { item: 'item' },
      drillRawRows: [{ item: 'Item 1' }],
      drillScopes: { total: scope },
    })),
  };
}

function Providers({ ds, denied = [], children }: { ds: unknown; denied?: string[]; children: React.ReactNode }) {
  const permissions = [{
    object: OBJECT,
    roles: { viewer: { actions: ['read'], fieldPermissions: denied.map((field) => ({ field, read: false })) } },
  }];
  return (
    <PermissionProvider roles={[]} userRoles={['viewer']} permissions={permissions as never}>
      <SchemaRendererProvider dataSource={ds as never}>
        <DrillNavigationProvider value={{ openRecord: vi.fn() }}>{children}</DrillNavigationProvider>
      </SchemaRendererProvider>
    </PermissionProvider>
  );
}

/** The report's body and its drill dialog, wired as `ReportView` wires them. */
function Report({ ds }: { ds: unknown }) {
  const [drill, setDrill] = React.useState<{ object?: string; objectFilter?: Record<string, unknown>; fields?: string[] } | null>(null);
  return (
    <>
      <ReportRenderer
        schema={{ name: 'moves', label: 'Moves', type: 'summary', dataset: 'move_metrics', rows: ['item'], values: ['total'] } as never}
        dataSource={ds as never}
        onDrill={setDrill}
      />
      <DrillDownDrawer
        open={!!drill}
        onClose={vi.fn()}
        title="Item 1"
        objectName={drill?.object ?? ''}
        filter={drill?.objectFilter}
        defaultColumns={drill?.fields}
        target="dialog"
        dataSource={ds}
      />
    </>
  );
}

async function firstCard() {
  const card = (await screen.findAllByTestId('grid-mobile-card'))[0];
  await within(card).findByText('V19-1-0');
  return card;
}

async function reportCard(input: Case) {
  const ds = sourceOf(input);
  render(<Providers ds={ds} denied={input.denied}><Report ds={ds} /></Providers>);
  fireEvent.click(await screen.findByTestId('dataset-drill-row'));
  return firstCard();
}

async function dashboardCard(input: Case) {
  const ds = sourceOf(input);
  const dashboard = {
    type: 'dashboard',
    name: 'moves',
    widgets: [{ id: 'total', type: 'metric', title: 'Total', dataset: 'move_metrics', values: ['total'], layout: { x: 0, y: 0, w: 3, h: 2 } }],
  };
  render(<Providers ds={ds} denied={input.denied}><DashboardRenderer schema={dashboard as never} dataSource={ds} /></Providers>);
  fireEvent.click(await screen.findByTestId('dataset-metric-drill'));
  return firstCard();
}

const partsOf = (card: HTMLElement) => within(card).getAllByTestId('grid-card-subtitle-part').map((part) => part.textContent);
const amountOf = (card: HTMLElement) => within(card).getByTestId('grid-card-amount').textContent;

const heldBy = (...fields: string[]) => ({ $and: fields.map((field) => ({ [field]: { $null: false } })) });
const width = window.innerWidth;

beforeEach(() => {
  window.innerWidth = 390;
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })));
});
afterEach(() => {
  cleanup();
  window.innerWidth = width;
  vi.unstubAllGlobals();
});

const DOORS = [['a report', reportCard], ['a dashboard', dashboardCard]] as const;

describe.each(DOORS)('the phone card of the list behind a number of %s (#46955)', (_door, cardOf) => {
  it('shows the added-up field with its label, first', async () => {
    const card = await cardOf({ highlights: ['unit', 'moved_on', 'item', 'quantity'], scope: { quantity: { $null: false } } });
    expect(partsOf(card)[0]).toBe('Quantity 20');
    expect(partsOf(card)).toHaveLength(3);
  });

  it('shows it on an object that names no highlight fields', async () => {
    const card = await cardOf({ scope: { quantity: { $null: false } } });
    expect(partsOf(card)[0]).toBe('Quantity 20');
  });

  it('draws added-up money once, on the line money has', async () => {
    const card = await cardOf({ highlights: ['unit', 'moved_on', 'item', 'quantity', 'cost'], scope: { cost: { $null: false } } });
    expect(amountOf(card)).toContain('500');
    expect(partsOf(card).join()).not.toContain('500');
  });

  it("draws added-up money that is not the list's first under its label", async () => {
    const card = await cardOf({ highlights: ['cost', 'unit', 'moved_on', 'item', 'spent'], scope: { spent: { $null: false } } });
    expect(amountOf(card)).toContain('500');
    expect(partsOf(card)[0]).toMatch(/^Spent .*120/);
  });

  it('shows each of several added-up fields', async () => {
    const card = await cardOf({ highlights: ['unit'], scope: heldBy('quantity', 'weight', 'volume', 'pallets') });
    expect(partsOf(card)).toEqual(['Quantity 20', 'Weight 37', 'Volume 41', 'Pallets 43']);
  });

  it('is unchanged for a count, of records or of a field that is no number', async () => {
    const highlights = ['unit', 'moved_on', 'item', 'quantity'];
    const records = partsOf(await cardOf({ highlights, scope: {} }));
    expect(records[0]).toBe('piece');
    expect(records[2]).toBe('Item 1');
    cleanup();
    expect(partsOf(await cardOf({ highlights, scope: { item: { $null: false } } }))).toEqual(records);
  });

  it('leaves out an added-up field the reader may not read', async () => {
    const card = await cardOf({
      highlights: ['unit', 'moved_on', 'item', 'quantity'], scope: { quantity: { $null: false } }, denied: ['quantity'],
    });
    expect(card).not.toHaveTextContent('Quantity');
    expect(partsOf(card)[0]).toBe('piece');
  });
});

describe('a column the reader hides (#46955)', () => {
  it('leaves the cards too', async () => {
    // Narrow enough for cards, wide enough for the list's Display menu.
    window.innerWidth = 700;
    await dashboardCard({ highlights: ['unit', 'moved_on', 'item', 'quantity'], scope: { quantity: { $null: false } } });
    fireEvent.click(await screen.findByTestId('toolbar-display-trigger'));
    fireEvent.click(within(await screen.findByTestId('options-columns-list-row-quantity')).getByRole('button', { name: /Quantity/ }));
    await waitFor(() => expect(screen.getAllByTestId('grid-mobile-card')[0]).not.toHaveTextContent('Quantity'));
    expect(partsOf(await firstCard())[0]).toBe('piece');
  });
});

describe('ORDINARY_LIST (#46955)', () => {
  it('keeps the first columns of its own', async () => {
    const ds = sourceOf({ highlights: ['quantity'], scope: {} });
    render(<Providers ds={ds}><SchemaRenderer schema={{ type: 'list-view', dataSource: { object: OBJECT }, columns: COLUMNS } as never} /></Providers>);
    const card = await firstCard();
    expect(partsOf(card)[0]).toBe('piece');
    expect(card).not.toHaveTextContent('Quantity');
  });
});
