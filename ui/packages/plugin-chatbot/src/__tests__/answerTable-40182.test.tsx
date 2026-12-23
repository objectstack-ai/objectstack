/**
 * objectstack#40182 — a live, permission-checked result table in an answer.
 *
 * The `data-table` part carries the query, never rows; the table reads its
 * rows through the viewer's data source on every open, a page at a time.
 *
 * objectstack#43425 — the part is transient: after a reload the table is read
 * back off the stored `query_records` result that carries the same query.
 *
 * objectstack#43426 — the part may name the list view its header opens, and the
 * header counts the records only of a list that shows them all.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { act, render, renderHook, screen, waitFor, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { PLATFORM_TOOLS_BY_PACKAGE } from '@objectstack/spec/system';
import { I18nProvider } from '@object-ui/i18n';
import { ActionProvider, SchemaRendererProvider, notifyDataChanged } from '@object-ui/react';

import { AnswerTable, reportingDataSource } from '../chat/answerTable';
import { ListLinkContext } from '../recordLink';
import { storedAnswerData, uiMessageToChatMessage } from '../mapMessages';
import { CHAT_TABLE_MAX_COLUMNS, extractTables, storedAnswerParts, TABLE_PART_TYPE } from '../toolResultParsers';
import { useObjectChat, type UseObjectChatOptions } from '../useObjectChat';
import type { ChatTable } from '../chat/types';

// Stands in for the AI SDK store: what the hook puts in is what it maps back.
vi.mock('@ai-sdk/react', () => ({
  useChat: (opts: { messages?: unknown[] }) => ({
    messages: opts.messages ?? [],
    status: 'ready',
    error: undefined,
    sendMessage: vi.fn(),
    regenerate: vi.fn(),
    stop: vi.fn(),
    setMessages: vi.fn(),
  }),
}));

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

function viewerSource(opts: { refuse?: boolean; noDefinition?: boolean; total?: number } = {}) {
  const TOTAL = opts.total ?? 1916;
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
    getObjectSchema: vi.fn(async (name: string) => {
      if (opts.noDefinition) throw new Error(`Metadata not found for object: ${name}`);
      return {
        name,
        fields: { id: { type: 'text' }, name: { type: 'text', label: 'Name' }, status: { type: 'text', label: 'Status' } },
      };
    }),
  } as any;
}

function renderTable(ds: any, table: ChatTable = TABLE, openList: ((t: unknown) => void) | null = null) {
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <SchemaRendererProvider dataSource={ds}>
        <ActionProvider>
          <ListLinkContext.Provider value={openList}>
            <AnswerTable table={table} />
          </ListLinkContext.Provider>
        </ActionProvider>
      </SchemaRendererProvider>
    </I18nProvider>,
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
    renderTable(ds);
    await waitFor(() => expect(screen.getByText('Task 0')).toBeInTheDocument());
    const before = reads(ds).length;
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(reads(ds).length).toBeGreaterThan(before));
    expect(lastRead(ds).$skip).toBe(10);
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

describe('the list view a table names (objectstack#43426)', () => {
  const NAMED: ChatTable = { ...TABLE, view: 'all_tasks' };
  const live = (data: unknown) => ({ type: TABLE_PART_TYPE, id: 't1', data });
  const stored = (table: unknown) => ({
    type: 'tool-query_records',
    toolCallId: 'tc-view',
    toolName: 'query_records',
    state: 'output-available',
    output: { type: 'text', value: JSON.stringify({ count: 20, total: TOTAL, table }) },
  });
  const tablesOf = (...parts: unknown[]) => extractTables(parts as Parameters<typeof extractTables>[0]);
  const carriers = [['a live part', live], ['a stored result', stored]] as const;

  it.each(carriers)('%s keeps `view`, and stays without the key when it names none', (_from, carry) => {
    expect(tablesOf(carry(NAMED))).toEqual([NAMED]);
    expect(Object.keys(tablesOf(carry(TABLE))![0])).not.toContain('view');
  });

  it('round-trips through the stored answer parts', () => {
    const parts = JSON.parse(JSON.stringify(storedAnswerParts('Open tasks:', { tables: [NAMED] })));
    expect(storedAnswerData(parts).tables).toEqual([NAMED]);
  });

  it.each(carriers)('%s with a `view` outside the list link grammar is refused whole, and says so', (_from, carry) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const bad = ['', 'All Tasks', 'all-tasks', '1st', 'all&uf__filter=x', null, 7, true, ['all_tasks'], { name: 'all_tasks' }];
      for (const view of bad) {
        expect(tablesOf(carry({ ...TABLE, view })), JSON.stringify(view)).toBeUndefined();
      }
      expect(warn).toHaveBeenCalledTimes(bad.length);
      expect(String(warn.mock.calls[0][0])).toContain('`view`');
      expect(String(warn.mock.calls[0][0])).toContain('(object, view, filter,');
    } finally {
      warn.mockRestore();
    }
  });

  it.each(carriers)('two reads of the same records from %s that differ in `view` are one table, the last', (_from, carry) => {
    expect(tablesOf(carry(TABLE), carry(NAMED))).toEqual([NAMED]);
    expect(tablesOf(carry(NAMED), carry(TABLE))).toEqual([TABLE]);
  });

  it('with a view: the header counts what this viewer read, and opens that view with the filter', async () => {
    const openList = vi.fn();
    renderTable(viewerSource({ total: 905 }), NAMED, openList);
    const open = screen.getByTestId('chat-table-open-list');
    // Before the viewer's own read answers, the count from ask time is not offered.
    expect(open).toHaveTextContent(/^View all$/);
    await waitFor(() => expect(open).toHaveTextContent(/^View all 905 records$/));
    fireEvent.click(open);
    expect(openList.mock.calls).toEqual([[{ objectName: TABLE.object, view: 'all_tasks', filter: TABLE.filter }]]);
  });

  it('without a view: no count, before the read or after, and no `view` handed on', async () => {
    const openList = vi.fn();
    renderTable(viewerSource(), TABLE, openList);
    const open = screen.getByTestId('chat-table-open-list');
    expect(open).toHaveTextContent(/^View all$/);
    await waitFor(() => expect(screen.getByTestId('chat-table')).toHaveAttribute('data-state', 'read'));
    expect(open).toHaveTextContent(/^View all$/);
    fireEvent.click(open);
    expect(Object.keys(openList.mock.calls[0][0]).sort()).toEqual(['filter', 'objectName']);
  });
});

describe('a viewer the object is not served to (objectstack#43426)', () => {
  it('refused before any read of the records: no loading line, no count, no link, and the grid says why', async () => {
    const ds = viewerSource({ noDefinition: true });
    renderTable(ds, { ...TABLE, view: 'all_tasks' }, vi.fn());
    await waitFor(() => expect(screen.getByTestId('chat-table')).toHaveAttribute('data-state', 'refused'));
    expect(ds.find).not.toHaveBeenCalled();
    expect(screen.queryByTestId('chat-table-loading')).not.toBeInTheDocument();
    expect(screen.queryByTestId('chat-table-open-list')).not.toBeInTheDocument();
    expect(await screen.findByText(/Metadata not found for object: showcase_task/)).toBeInTheDocument();
  });

  it('a definition that loads is no read of the records: the header still loads until the rows answer', async () => {
    const ds = viewerSource();
    ds.find.mockImplementation(() => new Promise(() => {}));
    renderTable(ds, TABLE, vi.fn());
    await waitFor(() => expect(reads(ds)).toHaveLength(1));
    expect(ds.getObjectSchema).toHaveBeenCalled();
    expect(screen.getByTestId('chat-table')).toHaveAttribute('data-state', 'loading');
    expect(screen.getByTestId('chat-table-loading')).toBeInTheDocument();
    expect(screen.queryByTestId('chat-table-read-time')).not.toBeInTheDocument();
  });

  it('reports its own object only, latest read only, and hands every answer and error on unchanged', async () => {
    const definition = { name: 'showcase_task', fields: {} };
    const pending: Array<(v: unknown) => void> = [];
    const source = {
      find: vi.fn(() => new Promise((resolve) => pending.push(resolve))),
      getObjectSchema: vi.fn(async (name: string) => {
        if (name === 'showcase_task') return definition;
        throw new Error(`no ${name}`);
      }),
    } as any;
    const report = vi.fn();
    const seen = reportingDataSource(source, 'showcase_task', report);
    expect(await seen.getObjectSchema('showcase_task')).toBe(definition);
    await expect(seen.getObjectSchema('showcase_project')).rejects.toThrow('no showcase_project');
    expect(report).not.toHaveBeenCalled();

    const first = seen.find('showcase_task', { $skip: 0 });
    const second = seen.find('showcase_task', { $skip: 10 });
    const answers = [{ data: [], total: 1 }, { data: [], total: 2 }];
    pending[1](answers[1]);
    pending[0](answers[0]);
    expect(await Promise.all([first, second])).toEqual(answers);
    expect(report.mock.calls.map(([r]) => r.total)).toEqual([2]);
    // No definition reader on the source: none is made up for the grid to call.
    expect(reportingDataSource({ find: source.find } as any, 'showcase_task', report).getObjectSchema).toBeUndefined();
  });
});

describe('the table box after a page turn (objectstack#43426)', () => {
  it('goes back to the top on another page, and stays where the reader is on a re-read of the same page', async () => {
    const ds = viewerSource();
    renderTable(ds);
    await waitFor(() => expect(screen.getByText('Task 0')).toBeInTheDocument());
    const box = screen.getByTestId('chat-table-rows');
    box.scrollTop = 240;

    // The same page read again, as after a write to the object.
    const before = reads(ds).length;
    act(() => notifyDataChanged({ objectName: TABLE.object }));
    await waitFor(() => expect(reads(ds).length).toBeGreaterThan(before));
    await act(async () => {});
    expect(lastRead(ds).$skip).toBe(0);
    expect(box.scrollTop).toBe(240);

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(screen.getByText('Task 10')).toBeInTheDocument());
    expect(box.scrollTop).toBe(0);

    // Page two read again leaves it too.
    box.scrollTop = 120;
    const onTwo = reads(ds).length;
    act(() => notifyDataChanged({ objectName: TABLE.object }));
    await waitFor(() => expect(reads(ds).length).toBeGreaterThan(onTwo));
    await act(async () => {});
    expect(lastRead(ds).$skip).toBe(10);
    expect(box.scrollTop).toBe(120);
  });
});

describe('the table a stored `query_records` result carries (objectstack#43425)', () => {
  type Parts = Parameters<typeof extractTables>[0];
  const OTHER: ChatTable = { ...TABLE, object: 'showcase_project', columns: ['name'] };

  /** The result as the server stores it: one JSON string, the model's own preview beside the table. */
  const output = (table?: unknown) => ({
    type: 'text',
    value: JSON.stringify({
      count: 20,
      total: TOTAL,
      ...(table === undefined ? {} : { table }),
      columnStats: { hours: { min: 0.5, max: 8 } },
      columns: ['preview_only'],
      rows: [['Preview row']],
      note: 'The first 20 records.',
    }),
  });
  let call = 0;
  const stored = (table?: unknown, toolName = 'query_records') => ({
    type: `tool-${toolName}`,
    toolCallId: `tc-${++call}`,
    toolName,
    state: 'output-available',
    output: output(table),
  });
  const live = (table: ChatTable, id = 't1') => ({ type: TABLE_PART_TYPE, id, data: table });
  const tablesOf = (...parts: unknown[]) => extractTables(parts as Parts);

  it('gives exactly the table the live part gives, in both tool part forms, and none of the preview', () => {
    const fromLivePart = tablesOf(live(TABLE));
    expect(fromLivePart).toEqual([TABLE]);
    expect(tablesOf(stored(TABLE))).toEqual(fromLivePart);
    expect(tablesOf({ ...stored(TABLE), type: 'dynamic-tool' })).toEqual(fromLivePart);
    expect(JSON.stringify(tablesOf(stored(TABLE)))).not.toMatch(/preview/i);
  });

  it('a message with the live part as well has one table: the live one', () => {
    const asked = { ...TABLE, total: 5 };
    expect(tablesOf(stored(TABLE), live(asked))).toEqual([asked]);
    expect(tablesOf(live(asked), stored(OTHER))).toEqual([asked]);
  });

  it('a result without `table`, and another tool\'s result with one, give none, and warn of nothing', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(tablesOf(stored())).toBeUndefined();
      expect(tablesOf(stored(TABLE, 'aggregate_data'))).toBeUndefined();
      expect(tablesOf({ ...stored(TABLE, 'aggregate_data'), type: 'dynamic-tool' })).toBeUndefined();
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('refuses a stored table with an unknown key or a nested filter group, says where it stood, and keeps the answer', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const nested = { logic: 'or', conditions: [TABLE.filter] };
      for (const refused of [{ ...TABLE, rows: [['Secret deal']] }, { ...TABLE, viewName: 'all' }, { ...TABLE, filter: nested }, null]) {
        const msg = uiMessageToChatMessage({
          id: 'a1',
          role: 'assistant',
          parts: [stored(refused), { type: 'text', text: 'Open tasks:' }] as never,
        });
        expect(msg.tables).toBeUndefined();
        expect(msg.content).toBe('Open tasks:');
      }
      expect(warn).toHaveBeenCalledTimes(4);
      expect(String(warn.mock.calls[0][0])).toContain('query_records');
      expect(String(warn.mock.calls[0][0])).not.toContain(TABLE_PART_TYPE);
    } finally {
      warn.mockRestore();
    }
  });

  it('reads that show the same records are one table: the last one, where the first stood', () => {
    const conditions = [
      { field: 'status', operator: 'equals', value: 'open' },
      { field: 'owner', operator: 'is_empty' },
    ];
    const first: ChatTable = { ...TABLE, filter: { logic: 'and', conditions } };
    const again: ChatTable = {
      ...TABLE,
      filter: { logic: 'and', conditions: [...conditions].reverse() },
      sort: [{ field: 'name', order: 'desc' }],
    };
    expect(tablesOf(stored(first), stored(OTHER), stored(again))).toEqual([again, OTHER]);
    // An unfiltered read repeated is one table too.
    const { filter: _all, ...everything } = TABLE;
    expect(tablesOf(stored(everything), stored(everything))).toEqual([everything]);
  });

  it('CONTROL: another object, value, logic or no filter at all is another table', () => {
    const { filter: _all, ...everything } = TABLE;
    const reads: ChatTable[] = [
      TABLE,
      OTHER,
      { ...TABLE, filter: { logic: 'and', conditions: [{ field: 'status', operator: 'equals', value: 'done' }] } },
      { ...TABLE, filter: { ...TABLE.filter!, logic: 'or' } },
      everything,
    ];
    expect(tablesOf(...reads.map((table) => stored(table)))).toEqual(reads);
  });

  it('a live turn shows the same one table before the part arrives, and after', () => {
    const text = { type: 'text', text: 'Open tasks:' };
    const shown = (...parts: unknown[]) =>
      uiMessageToChatMessage({ id: 'a1', role: 'assistant', parts: parts as never }, { streaming: true }).tables;
    const result = stored(TABLE);
    expect(shown(result)).toEqual([TABLE]);
    expect(shown(result, live(TABLE))).toEqual([TABLE]);
    expect(shown(result, live(TABLE), text)).toEqual([TABLE]);
  });

  it('a restored answer keeps its one table through the chat\'s own store', () => {
    const restored: UseObjectChatOptions['initialMessages'] = [
      { id: 'u1', role: 'user', content: 'List the open tasks' },
      {
        id: 'a1',
        role: 'assistant',
        content: 'Open tasks:',
        tables: [TABLE],
        toolInvocations: [
          { toolCallId: 'tc-1', toolName: 'query_records', state: 'output-available', result: output(TABLE) },
        ],
      },
    ];
    const { result } = renderHook(() =>
      useObjectChat({ api: 'https://example.test/api/v1/ai/agents/ask/chat', conversationId: 'c1', initialMessages: restored }),
    );
    expect(result.current.messages.map((m) => m.tables)).toEqual([undefined, [TABLE]]);
  });

  it('CONTROL: the tool name is one the platform registers', () => {
    expect(PLATFORM_TOOLS_BY_PACKAGE['service-ai']).toContain('query_records');
  });
});
