/**
 * objectstack#40182 — a live, permission-checked result table in an answer.
 *
 * The `data-table` part carries the query, never rows; the table reads its
 * rows through the viewer's data source on every open, a page at a time.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';

import { AnswerTable } from '../chat/answerTable';
import { ListLinkContext } from '../recordLink';
import { storedAnswerData, uiMessageToChatMessage } from '../mapMessages';
import { CHAT_TABLE_MAX_COLUMNS, extractTables, storedAnswerParts, TABLE_PART_TYPE } from '../toolResultParsers';
import type { ChatTable } from '../chat/types';


beforeAll(() => {
  if (!Element.prototype.hasPointerCapture) Element.prototype.hasPointerCapture = vi.fn(() => false) as never;
  if (!Element.prototype.releasePointerCapture) Element.prototype.releasePointerCapture = vi.fn() as never;
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = vi.fn() as never;
});

const TOTAL = 1916;

const TABLE: ChatTable = {
  object: 'showcase_task',
  filter: { logic: 'and', conditions: [{ field: 'status', operator: 'equals', value: 'open' }] },
  sort: [{ field: 'name', order: 'asc' }],
  columns: ['name', 'status'],
  total: TOTAL,
  askedAt: '2026-12-13T10:00:00.000Z',
};

function viewerSource(opts: { refuse?: boolean } = {}) {
  const find = vi.fn(async (_object: string, params: Record<string, any> = {}) => {
    if (opts.refuse) throw new Error('Permission denied: you cannot read showcase_task');
    const top = params.$top ?? 10;
    const skip = params.$skip ?? 0;
    const rows = Array.from({ length: Math.max(0, Math.min(top, TOTAL - skip)) }, (_, i) => ({
      id: `t-${skip + i}`,
      name: `Task ${skip + i}`,
      status: 'open',
    }));
    return { data: rows, total: TOTAL, hasMore: skip + rows.length < TOTAL, pageSize: top };
  });
  return {
    find,
    findOne: vi.fn(async () => null),
    getObjectSchema: async (name: string) => ({
      name,
      fields: { id: { type: 'text' }, name: { type: 'text', label: 'Name' }, status: { type: 'text', label: 'Status' } },
    }),
  } as any;
}

function renderTable(ds: any, table: ChatTable = TABLE, openList: ((t: unknown) => void) | null = null) {
  return render(
    <SchemaRendererProvider dataSource={ds}>
      <ActionProvider>
        <ListLinkContext.Provider value={openList}>
          <AnswerTable table={table} />
        </ListLinkContext.Provider>
      </ActionProvider>
    </SchemaRendererProvider>,
  );
}

const reads = (ds: any) => ds.find.mock.calls.filter((c: any[]) => c[0] === TABLE.object);
const lastRead = (ds: any) => reads(ds)[reads(ds).length - 1][1];

describe('data-table part contract (objectstack#40182)', () => {
  it('round-trips through the stored answer parts with no row in them', () => {
    const parts = storedAnswerParts('Here are the open tasks.', { tables: [TABLE] });
    const tablePart = parts.find((p) => p.type === TABLE_PART_TYPE);
    expect(tablePart).toEqual({ type: TABLE_PART_TYPE, id: 'table-0', data: TABLE });
    expect(Object.keys((tablePart as { data: object }).data).sort()).toEqual(
      ['askedAt', 'columns', 'filter', 'object', 'sort', 'total'],
    );
    expect(storedAnswerData(parts as never).tables).toEqual([TABLE]);
  });

  it('the live mapper lifts the part onto the message', () => {
    const msg = uiMessageToChatMessage({
      id: 'a1',
      role: 'assistant',
      parts: [{ type: 'text', text: 'Open tasks:' }, { type: TABLE_PART_TYPE, id: 't1', data: TABLE }] as never,
    });
    expect(msg.tables).toEqual([TABLE]);
  });

  it('refuses a part that carries rows, too many columns, or no ask time', () => {
    expect(extractTables([{ type: TABLE_PART_TYPE, data: { ...TABLE, rows: [{ id: 1 }] } } as never])).toBeUndefined();
    const tooWide = Array.from({ length: CHAT_TABLE_MAX_COLUMNS + 1 }, (_, i) => `f_${i}`);
    expect(extractTables([{ type: TABLE_PART_TYPE, data: { ...TABLE, columns: tooWide } } as never])).toBeUndefined();
    const { askedAt: _dropped, ...noAskTime } = TABLE;
    expect(extractTables([{ type: TABLE_PART_TYPE, data: noAskTime } as never])).toBeUndefined();
    // …and a refused table is never written back into a stored answer.
    expect(storedAnswerParts('', { tables: [{ ...TABLE, rows: [] } as never] })).toEqual([]);
  });
});

describe('data-table part contract is closed below the top level (objectstack#40182)', () => {
  const withCondition = (condition: unknown, envelope: Record<string, unknown> = {}) => ({
    ...TABLE,
    filter: { logic: 'and', conditions: [condition], ...envelope },
  });
  const ROWS = [{ id: 'r1', name: 'Secret deal', amount: 900000 }];

  it('refuses a condition carrying rows: nothing reaches the stored parts, the history rebuild or the live mapper', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const smuggled = withCondition({ field: 'status', operator: 'equals', value: 'open', rows: ROWS });
      // the live mapper (useObjectChat's rebuild reads the message through it)
      const msg = uiMessageToChatMessage({
        id: 'a1',
        role: 'assistant',
        parts: [{ type: 'text', text: 'Open tasks:' }, { type: TABLE_PART_TYPE, id: 't1', data: smuggled }] as never,
      });
      expect(msg.tables).toBeUndefined();
      // the stored answer (what the browser cache and the server history keep)
      const parts = storedAnswerParts('Open tasks:', { tables: [smuggled as never] });
      expect(parts.some((p) => p.type === TABLE_PART_TYPE)).toBe(false);
      expect(JSON.stringify(parts)).not.toContain('Secret deal');
      // the /ai history rebuild over a stored row that already carries it
      expect(storedAnswerData([{ type: TABLE_PART_TYPE, id: 'table-0', data: smuggled }] as never).tables).toBeUndefined();
      // and each refusal says why in dev mode
      expect(warn).toHaveBeenCalled();
      expect(String(warn.mock.calls[0][0])).toContain('filter');
    } finally {
      warn.mockRestore();
    }
  });

  it('refuses an extra key on the filter envelope, a condition field outside the field grammar, and a row-shaped value', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const refused = [
        withCondition({ field: 'status', operator: 'equals', value: 'open' }, { rows: ROWS }),
        withCondition({ field: 'Status; drop', operator: 'equals', value: 'open' }),
        withCondition({ field: 'status', operator: 'in', value: ROWS }),
        withCondition({ field: 'status', operator: 'equals', value: { rows: ROWS } }),
      ];
      for (const data of refused) {
        expect(extractTables([{ type: TABLE_PART_TYPE, data } as never])).toBeUndefined();
      }
      expect(warn).toHaveBeenCalledTimes(refused.length);
    } finally {
      warn.mockRestore();
    }
  });

  it('keeps a well-formed condition, unary ones without a value included', () => {
    const data = { ...TABLE, filter: { logic: 'or', conditions: [
      { field: 'status', operator: 'in', value: ['open', 'blocked'] },
      { field: 'owner', operator: 'is_empty' },
    ] } };
    expect(extractTables([{ type: TABLE_PART_TYPE, data } as never])).toEqual([data]);
  });
});

describe('<AnswerTable> reads live, as the viewer (objectstack#40182)', () => {
  it('reads the first page through the viewer data source and states the read time and list link', async () => {
    const ds = viewerSource();
    const openList = vi.fn();
    renderTable(ds, TABLE, openList);
    await waitFor(() => expect(screen.getByText('Task 0')).toBeInTheDocument());
    const p = lastRead(ds);
    expect(p.$top).toBe(10);
    expect(p.$skip ?? 0).toBe(0);
    expect(JSON.stringify(p.$filter)).toContain('status');
    const table = screen.getByTestId('chat-table');
    expect(table).toHaveAttribute('data-state', 'read');
    expect(screen.getByTestId('chat-table-read-time').querySelector('time')).toHaveAttribute('dateTime');
    expect(screen.getByTestId('chat-table-read-time').querySelector('time')).toHaveAttribute('aria-label');
    fireEvent.click(screen.getByTestId('chat-table-open-list'));
    expect(openList).toHaveBeenCalledWith({ objectName: TABLE.object, filter: TABLE.filter });
  });

  it('pages: a later page is a new read with a skip, never rows held from the answer', async () => {
    const ds = viewerSource();
    const { container } = renderTable(ds);
    await waitFor(() => expect(screen.getByText('Task 0')).toBeInTheDocument());
    const before = reads(ds).length;
    const enabled = Array.from(container.querySelectorAll('button')).filter(
      (b) => !(b as HTMLButtonElement).disabled && !b.hasAttribute('data-testid'),
    );
    fireEvent.click(enabled[enabled.length - 1]);
    await waitFor(() => expect(reads(ds).length).toBeGreaterThan(before));
    expect(lastRead(ds).$skip).toBeGreaterThan(0);
    await waitFor(() => expect(screen.queryByText('Task 0')).not.toBeInTheDocument());
  });

  it('a viewer without read access sees the refusal and no rows', async () => {
    const ds = viewerSource({ refuse: true });
    renderTable(ds, TABLE, vi.fn());
    await waitFor(() => expect(screen.getByTestId('chat-table')).toHaveAttribute('data-state', 'refused'));
    await waitFor(() => expect(screen.getByText(/Permission denied/)).toBeInTheDocument());
    expect(screen.queryByText(/^Task \d+$/)).not.toBeInTheDocument();
    // nothing to open and no count to offer when the read was refused
    expect(screen.queryByTestId('chat-table-open-list')).not.toBeInTheDocument();
  });

  it('a reloaded conversation reads again: the stored query draws a table that re-reads', async () => {
    const parts = storedAnswerParts('Open tasks:', { tables: [TABLE] });
    const [restored] = storedAnswerData(JSON.parse(JSON.stringify(parts))).tables!;
    const first = viewerSource();
    const view = renderTable(first, restored);
    await waitFor(() => expect(screen.getByText('Task 0')).toBeInTheDocument());
    view.unmount();
    const afterReload = viewerSource();
    renderTable(afterReload, restored);
    await waitFor(() => expect(reads(afterReload).length).toBeGreaterThan(0));
    await waitFor(() => expect(screen.getByText('Task 0')).toBeInTheDocument());
  });
});
