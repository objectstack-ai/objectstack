/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `row-table` (#31856): the rows a page `api` binding answers, as a table,
 * rendered through the real `SchemaRenderer` with the binding read through the
 * host fetch on `SchemaRendererContext.apiFetch`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { ComponentRegistry, formatDate, formatDateTime, setDisplayTimeZone } from '@object-ui/core';
import { I18nProvider } from '@object-ui/i18n';
import { PreviewModeProvider, SchemaRenderer, SchemaRendererContext } from '@object-ui/react';
import type { DeclaredNode } from '@object-ui/types';
import { OBJECT_GRID_COMPACT_CELL_CLASS, OBJECT_GRID_COMPACT_HEAD_CLASS } from '@object-ui/plugin-grid/core';
import { RowTableBlockSchema, RowTableSecondaryPartSchema } from '@object-ui/types/zod';
import '../productBlocks';

const ACTORS = {
  success: true,
  data: {
    actors: [
      { name: 'Ada', status: 'active', lastRun: { at: '2026-11-09T08:30:00Z' } },
      { name: 'Grace', status: 'paused', lastRun: null },
      { name: 'Linus', status: 'retired' },
    ],
    none: [],
    summary: { count: 3 },
  },
};

const BINDING = { provider: 'api', read: { url: '/api/v1/ai/actors' }, path: 'data' } as const;

const COLUMNS = [
  { path: 'name', label: { en: 'Name', 'zh-CN': '名称' } },
  { path: 'status', label: 'Status', format: 'enum', enum: { active: { en: 'Active' }, paused: 'Paused' } },
  { path: 'lastRun.at', label: 'Last run', format: 'datetime' },
];

/** `designing` draws the block on a design surface, where its error panel carries the developer's line. */
function renderTable(properties: Record<string, unknown>, bound = true, designing = false) {
  const apiFetch = vi.fn(async () => new Response(JSON.stringify(ACTORS), { status: 200 }));
  const schema = { type: 'row-table', ...(bound ? { dataSource: BINDING } : {}), properties } as unknown as DeclaredNode;
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <MemoryRouter>
        <SchemaRendererContext.Provider value={{ dataSource: null, apiFetch }}>
          <PreviewModeProvider value={designing}>
            <SchemaRenderer schema={schema} />
          </PreviewModeProvider>
        </SchemaRendererContext.Provider>
      </MemoryRouter>
    </I18nProvider>,
  );
  return apiFetch;
}

/** The cell texts of one body row. */
function cells(row: number): string[] {
  return within(screen.getByTestId(`row-table-row-${row}`))
    .getAllByRole('cell')
    .map((cell) => cell.textContent ?? '');
}

afterEach(() => {
  cleanup();
  setDisplayTimeZone(undefined);
});

describe('row-table (#31856)', () => {
  it('registers with declared inputs and the API binding input', () => {
    const config = ComponentRegistry.getConfig('row-table');
    const names = (config?.inputs ?? []).map((input) => input.name);
    expect(names).toEqual(['rows', 'columns', 'emptyLabel', 'rowActions', 'rowActionsFallback', 'dataSource']);
    for (const input of config?.inputs ?? []) expect(input.description, input.name).toBeTruthy();
  });

  it('draws every row the binding answers, its columns in authored order', async () => {
    const apiFetch = renderTable({ rows: '${data.actors}', columns: COLUMNS });
    await waitFor(() => expect(screen.getByTestId('row-table-row-2')).toBeInTheDocument());
    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('columnheader').map((head) => head.textContent)).toEqual(['Name', 'Status', 'Last run']);
    expect(cells(0)[0]).toBe('Ada');
    expect(cells(1)[0]).toBe('Grace');
    expect(cells(2)[0]).toBe('Linus');
  });

  it('draws an enum value through its label map, and a value the map does not name as written', async () => {
    renderTable({ rows: '${data.actors}', columns: COLUMNS });
    await waitFor(() => expect(screen.getByTestId('row-table-row-2')).toBeInTheDocument());
    expect(cells(0)[1]).toBe('Active');
    expect(cells(1)[1]).toBe('Paused');
    expect(cells(2)[1]).toBe('retired');
  });

  it('draws a datetime as an instant in the display time zone', async () => {
    setDisplayTimeZone('Asia/Tokyo');
    renderTable({ rows: '${data.actors}', columns: COLUMNS });
    await waitFor(() => expect(screen.getByTestId('row-table-row-0')).toBeInTheDocument());
    const shown = cells(0)[2];
    // The one date-display path, in the declared zone: 08:30Z is 17:30 in Tokyo.
    expect(shown).toBe(formatDateTime('2026-11-09T08:30:00Z', { locale: 'en', style: 'compact' }));
    expect(shown).toMatch(/17:30|5:30/);
    expect(shown).not.toMatch(/08:30|8:30/);
  });

  it('draws "—" for a field the row lacks or holds null', async () => {
    renderTable({ rows: '${data.actors}', columns: COLUMNS });
    await waitFor(() => expect(screen.getByTestId('row-table-row-2')).toBeInTheDocument());
    expect(cells(1)[2]).toBe('—');
    expect(cells(2)[2]).toBe('—');
  });

  it('draws the authored empty label for an empty list, else the bundle\'s', async () => {
    renderTable({ rows: '${data.none}', columns: COLUMNS, emptyLabel: { en: 'No agents yet' } });
    expect((await screen.findByTestId('row-table-empty')).textContent).toBe('No agents yet');
    cleanup();
    renderTable({ rows: [], columns: COLUMNS }, false);
    expect(screen.getByTestId('row-table-empty').textContent).toBe('No rows to display');
  });

  it('refuses a hole that resolves to a non-list with the error panel, never the empty state', async () => {
    renderTable({ rows: '${data.summary}', columns: COLUMNS, emptyLabel: 'No agents yet' }, true, true);
    const panel = await screen.findByTestId('row-table-datasource-error');
    expect(panel).toHaveAttribute('role', 'alert');
    expect(panel.textContent).toContain('rows resolved to an object');
    expect(screen.queryByTestId('row-table-empty')).toBeNull();
  });

  it('refuses a column format it does not draw with the error panel', () => {
    renderTable({ rows: [{ name: 'Ada' }], columns: [{ path: 'name', label: 'Name', format: 'currency' }] }, false, true);
    const panel = screen.getByTestId('row-table-datasource-error');
    expect(panel.textContent).toContain('columns[0].format "currency"');
    expect(screen.queryByTestId('row-table-block')).toBeNull();
  });
});

describe('row-table badge column (#41439)', () => {
  const STATUS = {
    path: 'status',
    label: 'Status',
    format: 'badge',
    enum: { active: { en: 'Active', 'zh-CN': '活跃' }, paused: 'Paused' },
    tones: { active: 'success', paused: 'warning' },
  };
  const ROWS = [
    { name: 'Ada', status: 'active' },
    { name: 'Grace', status: 'paused' },
    { name: 'Linus', status: 'retired' },
    { name: 'Ken', status: null },
  ];

  /** The chip in one body row's badge column, or null. */
  function chip(row: number): HTMLElement | null {
    return within(screen.getByTestId(`row-table-row-${row}`)).getAllByRole('cell')[1].querySelector('[data-tone]');
  }

  it('draws each value as a chip in its tone, labelled through the enum map', () => {
    renderTable({ rows: ROWS, columns: [{ path: 'name', label: 'Name' }, STATUS] }, false);
    expect(cells(0)).toEqual(['Ada', 'Active']);
    expect(chip(0)?.getAttribute('data-tone')).toBe('success');
    expect(chip(0)?.className).toContain('bg-success-subtle');
    expect(cells(1)).toEqual(['Grace', 'Paused']);
    expect(chip(1)?.getAttribute('data-tone')).toBe('warning');
  });

  it('draws a value the maps do not name as written, in the neutral tone', () => {
    renderTable({ rows: ROWS, columns: [{ path: 'name', label: 'Name' }, STATUS] }, false);
    expect(cells(2)[1]).toBe('retired');
    expect(chip(2)?.getAttribute('data-tone')).toBe('neutral');
    expect(chip(2)?.className).toContain('bg-neutral-subtle');
  });

  it('draws a badge column with no tones or enum map as neutral chips of the raw value', () => {
    renderTable({ rows: ROWS, columns: [{ path: 'name', label: 'Name' }, { path: 'status', label: 'Status', format: 'badge' }] }, false);
    expect(cells(0)[1]).toBe('active');
    expect(chip(0)?.getAttribute('data-tone')).toBe('neutral');
  });

  it('draws "—" and no chip for a missing value', () => {
    renderTable({ rows: ROWS, columns: [{ path: 'name', label: 'Name' }, STATUS] }, false);
    expect(cells(3)[1]).toBe('—');
    expect(chip(3)).toBeNull();
  });

  it('refuses a tone outside the five words with the error panel', () => {
    renderTable({ rows: ROWS, columns: [{ ...STATUS, tones: { active: 'error' } }] }, false, true);
    const panel = screen.getByTestId('row-table-datasource-error');
    expect(panel.textContent).toContain('columns[0].tones["active"] "error"');
    expect(screen.queryByTestId('row-table-block')).toBeNull();
  });
});

describe('row-table compact rows (#41645)', () => {
  const tokens = (classes: string) => classes.split(' ');
  const ROWS = [
    { name: 'Ada', status: 'active', source: 'marketplace', at: '2026-11-09T08:30:00Z' },
    { name: 'Grace', status: 'paused', source: 'ai', at: null },
  ];
  const ALL_FORMATS = [
    { path: 'name', label: 'Name' },
    { path: 'status', label: 'Status', format: 'badge', tones: { active: 'success' } },
    { path: 'at', label: 'At', format: 'datetime' },
  ];
  const ACTIONS = {
    rowActions: [{ name: 'open', label: 'Open', type: 'url', target: '/x', visible: "record.source == 'marketplace'" }],
    rowActionsFallback: 'Managed elsewhere',
  };

  it('reads real class lists (floor)', () => {
    expect(tokens(OBJECT_GRID_COMPACT_CELL_CLASS)).toContain('h-9');
    expect(tokens(OBJECT_GRID_COMPACT_HEAD_CLASS)).toContain('h-9');
  });

  it("draws every body cell, the actions cell included, on the grid's compact row, still centred", () => {
    renderTable({ rows: ROWS, columns: ALL_FORMATS, ...ACTIONS }, false);
    for (const row of [0, 1]) {
      const tds = within(screen.getByTestId(`row-table-row-${row}`)).getAllByRole('cell');
      expect(tds).toHaveLength(ALL_FORMATS.length + 1);
      for (const td of tds) {
        for (const token of tokens(OBJECT_GRID_COMPACT_CELL_CLASS)) {
          expect(td.classList.contains(token), `row ${row} cell "${td.className}" lacks ${token}`).toBe(true);
        }
        expect(td.classList.contains('align-middle'), td.className).toBe(true);
      }
    }
    expect(screen.getByTestId('row-table-actions-0').querySelector('[data-testid="row-table-actions-trigger-0"]')).not.toBeNull();
    expect(screen.getByTestId('row-table-actions-1').textContent).toBe('Managed elsewhere');
  });

  it("draws every header cell, the actions head included, at the grid's compact header", () => {
    renderTable({ rows: ROWS, columns: ALL_FORMATS, ...ACTIONS }, false);
    const ths = [0, 1, 2].map((i) => screen.getByTestId(`row-table-head-${i}`));
    ths.push(screen.getByTestId('row-table-head-actions'));
    for (const th of ths) {
      for (const token of tokens(OBJECT_GRID_COMPACT_HEAD_CLASS)) {
        expect(th.classList.contains(token), `header "${th.className}" lacks ${token}`).toBe(true);
      }
      expect(th.classList.contains('h-12'), `header "${th.className}" keeps the primitive's 48px`).toBe(false);
    }
  });
});

describe('row-table date column (objectstack#41403)', () => {
  const INVITES = [
    { email: 'a@example.com', sentAt: '2026-12-10T23:30:00Z' },
    { email: 'b@example.com', sentAt: '2026-12-11' },
    { email: 'c@example.com', sentAt: null },
    { email: 'd@example.com', sentAt: 'soon' },
  ];
  const DATE_COLUMNS = [{ path: 'email', label: 'Email' }, { path: 'sentAt', label: 'Sent', format: 'date' }];
  const day = (value: string) => formatDate(value, undefined, { locale: 'en', alwaysShowYear: true });

  it('draws an ISO timestamp as its day in the display time zone, year written and no time', () => {
    setDisplayTimeZone('Asia/Tokyo');
    renderTable({ rows: INVITES, columns: DATE_COLUMNS }, false);
    // 23:30 UTC on the 10th is the 11th in Tokyo.
    expect(cells(0)[1]).toBe('Dec 11, 2026');
    cleanup();
    setDisplayTimeZone('America/New_York');
    renderTable({ rows: INVITES, columns: DATE_COLUMNS }, false);
    expect(cells(0)[1]).toBe('Dec 10, 2026');
    // The date half of the datetime face: one day is written one way.
    expect(formatDateTime(INVITES[0].sentAt as string, { locale: 'en', style: 'compact' })).toContain(cells(0)[1]);
  });

  it('draws a value with no time as the day it names in every zone, and "—" for no day at all', () => {
    setDisplayTimeZone('America/New_York');
    renderTable({ rows: INVITES, columns: DATE_COLUMNS }, false);
    expect(cells(1)[1]).toBe('Dec 11, 2026');
    expect(cells(2)[1]).toBe('—');
    expect(cells(3)[1]).toBe('—');
  });

  it('keeps a day on one line in the table, and draws it on the phone card too', () => {
    renderTable({ rows: INVITES, columns: DATE_COLUMNS }, false);
    const cell = within(screen.getByTestId('row-table-row-1')).getAllByRole('cell')[1];
    expect(cell.className.split(/\s+/)).toEqual(expect.arrayContaining(['tabular-nums', 'whitespace-nowrap']));
    expect(screen.getByTestId('row-table-card-value-1-1').textContent).toBe(day('2026-12-11'));
  });

  it('draws a second-line part as a day', () => {
    renderTable({
      rows: INVITES,
      columns: [{ path: 'email', label: 'Email', secondary: [{ path: 'sentAt', label: 'Sent', format: 'date' }] }],
    }, false);
    expect(screen.getByTestId('row-table-secondary-1-0').textContent).toBe(`Sent ${day('2026-12-11')}`);
    expect(screen.queryByTestId('row-table-secondary-2-0')).toBeNull();
  });
});

describe('row-table second line and phone cards (#41731)', () => {
  const PEOPLE = [
    { name: 'Ada', state: 'off', off: { byName: 'Li Xiaomei', reason: 'Wrong replies', at: '2026-11-09T08:30:00Z' } },
    { name: 'Grace', state: 'on', off: null },
    { name: 'Linus', state: 'off', off: { reason: 'Paused by audit' } },
  ];
  const STATE = {
    path: 'state',
    label: { en: 'Status', 'zh-CN': '状态' },
    format: 'badge',
    enum: { on: 'On', off: 'Off' },
    tones: { on: 'success', off: 'neutral' },
    secondary: [{ path: 'off.byName', label: { en: 'By', 'zh-CN': '操作人' } }, { path: 'off.reason' }],
  };
  const PEOPLE_COLUMNS = [{ path: 'name', label: 'Name' }, STATE];

  it('draws a column\'s second line, muted, under the value, only on the rows that have it', () => {
    renderTable({ rows: PEOPLE, columns: PEOPLE_COLUMNS }, false);
    const line = screen.getByTestId('row-table-secondary-0-1');
    expect(line.textContent).toBe('By Li Xiaomei · Wrong replies');
    expect(line.className).toContain('text-muted-foreground');
    // The value is still drawn above it, as the column's badge.
    expect(within(screen.getByTestId('row-table-row-0')).getByText('Off')).toHaveAttribute('data-tone', 'neutral');
    // A row whose parts hold nothing draws no line at all, not an empty one.
    expect(screen.queryByTestId('row-table-secondary-1-1')).toBeNull();
    expect(cells(1)[1]).toBe('On');
    // A part with no value is left out, and its word with it.
    expect(screen.getByTestId('row-table-secondary-2-1').textContent).toBe('Paused by audit');
  });

  it('draws a datetime part as an instant in the display time zone', () => {
    setDisplayTimeZone('Asia/Tokyo');
    renderTable({
      rows: PEOPLE,
      columns: [{ path: 'name', label: 'Name', secondary: [{ path: 'off.at', label: 'Since', format: 'datetime' }] }],
    }, false);
    expect(screen.getByTestId('row-table-secondary-0-0').textContent)
      .toBe(`Since ${formatDateTime('2026-11-09T08:30:00Z', { locale: 'en', style: 'compact' })}`);
    expect(screen.queryByTestId('row-table-secondary-1-0')).toBeNull();
  });

  it.each([
    [[], 'row-table: columns[1].secondary is not a list of 1 to 4 parts'],
    [[{ path: 'a' }, { path: 'b' }, { path: 'c' }, { path: 'd' }, { path: 'e' }], 'row-table: columns[1].secondary is not a list of 1 to 4 parts'],
    [[{ path: 'off.reason', tone: 'warning' }], 'row-table: columns[1].secondary[0].tone is not a key a second-line part reads: path, label, format.'],
    [[{ path: '${data.x}' }], 'row-table: columns[1].secondary[0].path is not a dotted path into the row.'],
    [[{ path: 'off.reason', label: ' ' }], 'row-table: columns[1].secondary[0].label is not a string or a translation map.'],
    [[{ path: 'off.reason', format: 'enum' }], 'row-table: columns[1].secondary[0].format "enum" is not one of text, date, datetime.'],
  ])('refuses a second line it cannot read with the error panel (%#)', (secondary, sentence) => {
    renderTable({ rows: PEOPLE, columns: [{ path: 'name', label: 'Name' }, { ...STATE, secondary }] }, false, true);
    expect(screen.getByTestId('row-table-datasource-error').textContent).toContain(sentence);
    expect(screen.queryByTestId('row-table-block')).toBeNull();
  });

  it('draws the table from md up and one card per row below it, the card holding every column', () => {
    renderTable({ rows: PEOPLE, columns: [...PEOPLE_COLUMNS, { path: 'off.reason', label: 'Reason' }] }, false);
    // Two faces of the same rows, switched by the viewport, never by a script.
    expect(screen.getByTestId('row-table-table-face').className.split(/\s+/)).toEqual(['hidden', 'md:block']);
    const cards = screen.getByTestId('row-table-cards');
    expect(cards.className.split(/\s+/)).toContain('md:hidden');
    expect(within(cards).getAllByRole('listitem')).toHaveLength(3);
    // The card leads with the first column, then lists every other column as
    // its label and its value, the second line included.
    expect(screen.getByTestId('row-table-card-lead-0').textContent).toBe('Ada');
    const terms = within(screen.getByTestId('row-table-card-0')).getAllByRole('term').map((t) => t.textContent);
    expect(terms).toEqual(['Status', 'Reason']);
    expect(within(screen.getByTestId('row-table-card-value-0-1')).getByText('Off')).toHaveAttribute('data-tone', 'neutral');
    expect(screen.getByTestId('row-table-card-secondary-0-1').textContent).toBe('By Li Xiaomei · Wrong replies');
    expect(screen.getByTestId('row-table-card-value-1-2').textContent).toBe('—');
  });

  it('keeps a row\'s menu in its card\'s top corner, beside the first column, with a 44px target', () => {
    renderTable({
      rows: PEOPLE,
      columns: PEOPLE_COLUMNS,
      rowActions: [{ name: 'turn_on', label: 'Turn on', visible: "record.state == 'off'", type: 'api', target: '/x' }],
      rowActionsFallback: 'Nothing to do',
    }, false);
    const corner = screen.getByTestId('row-table-card-actions-0');
    // In the card's first line, after the lead: the card's head is the lead and the corner.
    expect(corner.parentElement?.firstElementChild).toBe(screen.getByTestId('row-table-card-lead-0'));
    const trigger = within(corner).getByTestId('row-table-card-actions-trigger-0');
    expect(trigger.className.split(/\s+/)).toEqual(expect.arrayContaining(['h-11', 'w-11']));
    expect(trigger.className).not.toMatch(/\bsm:/);
    // A row that offers nothing shows the fallback on its own line under the
    // card's head, never in the corner box sized for the button (where a
    // sentence took the title's width), and the table face keeps its own ids.
    const fallback = screen.getByTestId('row-table-card-actions-fallback-1');
    expect(fallback.textContent).toBe('Nothing to do');
    expect(fallback.parentElement).toBe(screen.getByTestId('row-table-card-1'));
    expect(fallback.previousElementSibling).toBe(screen.getByTestId('row-table-card-lead-1').parentElement);
    expect(within(screen.getByTestId('row-table-card-actions-1')).queryByText('Nothing to do')).toBeNull();
    expect(screen.queryByTestId('row-table-card-actions-fallback-0')).toBeNull();
    expect(screen.getByTestId('row-table-actions-trigger-0')).toBeInTheDocument();
  });
});

describe('row-table second line — the zod arm (#41731)', () => {
  const node = (columns: unknown[]) => ({ type: 'row-table', properties: { rows: [], columns } });

  it('accepts a second line of parts, a word on each optional', () => {
    const parsed = RowTableBlockSchema.safeParse(node([{
      path: 'state',
      label: 'Status',
      format: 'badge',
      secondary: [{ path: 'off.byName', label: { en: 'By', 'zh-CN': '操作人' } }, { path: 'off.at', format: 'datetime' }],
    }]));
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  });

  it.each([
    [[], ['properties', 'columns', 0, 'secondary']],
    [[{ path: 'a' }, { path: 'b' }, { path: 'c' }, { path: 'd' }, { path: 'e' }], ['properties', 'columns', 0, 'secondary']],
    [[{ path: 'a..b' }], ['properties', 'columns', 0, 'secondary', 0, 'path']],
    [[{ path: 'a', label: ' ' }], ['properties', 'columns', 0, 'secondary', 0, 'label']],
    [[{ path: 'a', format: 'badge' }], ['properties', 'columns', 0, 'secondary', 0, 'format']],
  ])('refuses a malformed second line at its path (%#)', (secondary, path) => {
    const parsed = RowTableBlockSchema.safeParse(node([{ path: 'name', label: 'Name', secondary }]));
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.path)).toContainEqual(path);
  });

  it('refuses a part key it does not read', () => {
    const parsed = RowTableSecondaryPartSchema.safeParse({ path: 'a', tone: 'warning' });
    expect(parsed.error?.issues.map((issue) => issue.code)).toContain('unrecognized_keys');
  });
});
