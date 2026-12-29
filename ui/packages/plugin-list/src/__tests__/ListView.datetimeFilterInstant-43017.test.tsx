/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43017 — a time typed in a `datetime` filter is the time the page
 * shows, and a filter saved before that keeps the rows it always found.
 *
 * The filter editors stored the clock a person typed with no zone, and the
 * server reads such a text as UTC. In an Asia/Shanghai workspace a range typed
 * from 12:30 AM started at 8:30 AM. An editor writes an instant now.
 *
 * ⛔ The premise the seat ruled on: no STORED filter may change its rows. The
 * data source below picks rows the way the server does, with the platform's own
 * reading of a comparand (`utcInstantMs`), and the text sent to it is checked
 * too: a stored value goes out exactly as it was saved, before its editor is
 * opened, while it is open and after it is closed.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import type { DataSource, ListViewSchema } from '@object-ui/types';
import { setDisplayTimeZone } from '@object-ui/core';
import { SchemaRendererProvider } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
import { utcInstantMs } from '@objectstack/spec/browser-safe';
import { ListView } from '../ListView';
import { FilterValuePanel } from '../conditions/FilterValuePanel';
import { formatConditionDate } from '../conditions/conditionDates';
import { openAdvancedFilter } from './conditionPanels';

registerAllFields();

beforeAll(() => {
  Element.prototype.scrollIntoView ??= vi.fn() as never;
  Element.prototype.hasPointerCapture ??= (() => false) as never;
  Element.prototype.setPointerCapture ??= (() => {}) as never;
  Element.prototype.releasePointerCapture ??= (() => {}) as never;
});
beforeEach(() => setDisplayTimeZone('Asia/Shanghai'));
afterEach(() => {
  cleanup();
  setDisplayTimeZone(undefined);
});

/** Named by the Shanghai clock the record page shows them on. */
const ROWS = [
  { id: 'dec23-0100', name: 'Dec 23, 1:00 am', starts_at: '2026-12-22T17:00:00.000Z' },
  { id: 'dec24-0030', name: 'Dec 24, 12:30 am', starts_at: '2026-12-23T16:30:00.000Z' },
  { id: 'dec25-0130', name: 'Dec 25, 1:30 am', starts_at: '2026-12-24T17:30:00.000Z' },
];
const FIELDS = { name: { type: 'text', label: 'Name' }, starts_at: { type: 'datetime', label: 'Starts at' } };

type Range = [string, string];

/** The one `between` range in a query's `$filter`, wherever it is nested. */
function rangeIn(node: unknown): Range | undefined {
  if (!Array.isArray(node)) return undefined;
  if (node[0] === 'starts_at' && node[1] === 'between') return node[2] as Range;
  for (const child of node) {
    const found = rangeIn(child);
    if (found) return found;
  }
  return undefined;
}

/** The rows the server answers for a range: both sides read by its one rule. */
function serverRows([from, to]: Range): string[] {
  return ROWS.filter((r) => {
    const at = utcInstantMs(r.starts_at)!;
    return at >= utcInstantMs(from)! && at <= utcInstantMs(to)!;
  }).map((r) => r.id);
}

function mount(value: unknown) {
  const sent: Range[] = [];
  const dataSource = {
    find: vi.fn(async (_object: string, params?: { $filter?: unknown }) => {
      const range = rangeIn(params?.$filter);
      if (range) sent.push(range);
      const ids = range ? serverRows(range) : ROWS.map((r) => r.id);
      return { data: ROWS.filter((r) => ids.includes(r.id)), total: ids.length };
    }),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn().mockResolvedValue({ name: 'os_task_43017', fields: FIELDS }),
  };
  const onFilterChange = vi.fn();
  const schema = {
    type: 'list-view',
    objectName: 'os_task_43017',
    viewType: 'grid',
    columns: Object.entries(FIELDS).map(([field, def]) => ({ field, label: def.label })),
    compactToolbar: false,
  } as unknown as ListViewSchema;
  render(
    <SchemaRendererProvider dataSource={dataSource as unknown as DataSource}>
      <ListView
        schema={schema}
        dataSource={dataSource as unknown as DataSource}
        initialFilters={{ id: 'root', logic: 'and', conditions: [{ id: 'c1', field: 'starts_at', operator: 'between', value }] } as never}
        onFilterChange={onFilterChange}
      />
    </SchemaRendererProvider>,
  );
  return { sent, onFilterChange };
}

async function openEditor(): Promise<HTMLInputElement[]> {
  fireEvent.click(await screen.findByTestId('condition-add-filter'));
  const dialog = await screen.findByRole('dialog');
  await openAdvancedFilter();
  return waitFor(
    () => {
      const inputs = [...dialog.querySelectorAll<HTMLInputElement>('[data-slot="date-picker"] input')];
      if (inputs.length !== 2) throw new Error('the two pickers are not there yet');
      return inputs;
    },
    { timeout: 5000 },
  );
}

const STORED: Range = ['2026-12-23T00:30', '2026-12-25T00:30'];

describe('a filter saved with no zone (objectstack#43017)', () => {
  it('finds the same rows as before: its text is sent as saved, also with its editor opened and closed', async () => {
    const { sent, onFilterChange } = mount(STORED);
    await waitFor(() => expect(sent.length).toBeGreaterThan(0));
    // What it found before this change: 00:30Z to 00:30Z.
    expect(serverRows(sent.at(-1)!)).toEqual(['dec24-0030', 'dec25-0130']);

    const [from, to] = await openEditor();
    // Shown as the moments the server compares with, on the page's clock.
    expect(from.value).toBe('12/23/2026, 08:30 AM');
    expect(to.value).toBe('12/25/2026, 08:30 AM');
    from.focus();
    fireEvent.blur(from);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

    expect(onFilterChange).not.toHaveBeenCalled();
    for (const range of sent) expect(range).toEqual(STORED);
  });

  it('keeps the bound nobody edited as it was saved', async () => {
    const { onFilterChange } = mount(STORED);
    const [from] = await openEditor();
    from.focus();
    fireEvent.change(from, { target: { value: '12/23/2026, 12:30 AM' } });
    fireEvent.blur(from);
    const rows = onFilterChange.mock.calls.at(-1)![0].conditions;
    expect(rows[0].value).toEqual(['2026-12-22T16:30:00.000Z', STORED[1]]);
  });

  it('the chip shows the bound the server uses, not the browser clock of the text', () => {
    expect(formatConditionDate('2026-12-23T00:30', 'datetime', 'en-US')).toBe(
      formatConditionDate('2026-12-23T00:30:00.000Z', 'datetime', 'en-US'),
    );
    expect(formatConditionDate('2026-12-23T00:30', 'datetime', 'en-US')).toMatch(/Dec 23, 2026.*08:30 AM/);
  });
});

describe('a time typed in the quick filter panel (objectstack#43017)', () => {
  const FIELD = { value: 'starts_at', label: 'Starts at', type: 'datetime' };
  function Panel({ initial, operator, onRow }: { initial: unknown; operator: string; onRow: (v: unknown) => void }) {
    const [row, setRow] = React.useState({ id: 'r', field: 'starts_at', operator, value: initial } as never);
    return (
      <FilterValuePanel
        field={FIELD}
        row={row}
        onChange={(next) => {
          setRow(next as never);
          onRow(next.value);
        }}
      />
    );
  }

  it('a range is stored as instants, finds the rows of the typed range, and reads back as typed', () => {
    const onRow = vi.fn();
    render(<Panel initial={['', '']} operator="between" onRow={onRow} />);
    fireEvent.change(screen.getByTestId('filter-values-date-from'), { target: { value: '2026-12-23T00:30' } });
    fireEvent.change(screen.getByTestId('filter-values-date-to'), { target: { value: '2026-12-25T00:30' } });
    const stored = onRow.mock.calls.at(-1)![0] as Range;
    expect(stored).toEqual(['2026-12-22T16:30:00.000Z', '2026-12-24T16:30:00.000Z']);
    expect(serverRows(stored)).toEqual(['dec23-0100', 'dec24-0030']);
    expect((screen.getByTestId('filter-values-date-from') as HTMLInputElement).value).toBe('2026-12-23T00:30');
    expect((screen.getByTestId('filter-values-date-to') as HTMLInputElement).value).toBe('2026-12-25T00:30');
    expect(formatConditionDate(stored[0], 'datetime', 'en-US')).toMatch(/Dec 23, 2026.*12:30 AM/);
  });

  it('one bound is an instant too, and clearing it leaves no value', () => {
    const onRow = vi.fn();
    render(<Panel initial="" operator="after" onRow={onRow} />);
    const input = screen.getByTestId('filter-values-date') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '2026-12-23T00:30' } });
    expect(onRow).toHaveBeenLastCalledWith('2026-12-22T16:30:00.000Z');
    fireEvent.change(input, { target: { value: '' } });
    expect(onRow).toHaveBeenLastCalledWith('');
  });
});
