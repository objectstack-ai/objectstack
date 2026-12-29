/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#12292 — the grid's inline-edit saves carry each row's concurrency
 * token, so a stale grid edit is refused instead of silently overwriting a
 * concurrent write.
 *
 * ## What is real here
 *
 * The real `ObjectGrid` renders the real `data-table`, and every WRITE goes
 * through the real `@object-ui/data-objectstack` adapter and the real
 * `@objectstack/client`. Only `fetch` is stubbed, by a small server holding a
 * store with an `updated_at` per record. It answers a stale `If-Match` with the
 * envelope `@objectstack/types` 17.7.0 maps a `ConcurrentUpdateError` to
 * (`409`, `code: 'CONCURRENT_UPDATE'`, `currentVersion`, `currentRecord`), so
 * the error the grid handles is the one the console's adapter builds from that
 * answer.
 *
 * READS are stubbed on the data source, and they honour `$select` the way the
 * server does: a row carries only the keys the query asked for. That is
 * deliberate. A projection built from the columns alone leaves `updated_at`
 * off every row, and then a save has no token to send. So these pins fail
 * on that projection too, not only on a save that drops the token.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup, within, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, OpenRowEditsContext, SchemaRendererProvider, createOpenRowEdits, notifyDataChanged } from '@object-ui/react';
import { ObjectGrid } from '../ObjectGrid';
import { __clearRecordCrudVerdictCache } from '../hooks/useRecordCrudVerdicts';
import { rowVersionToSend, writtenAfter } from '../objectGridRowVersion';
import { installExplainDouble } from './explainDouble';

registerAllFields();

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn() as any;
  }
});

// The row menu asks the record-level verdict endpoint; serve it from a double.
beforeEach(() => {
  __clearRecordCrudVerdictCache();
  installExplainDouble();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const OBJECT = 'task_12292';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

interface Patch {
  id: string;
  ifMatch: string | undefined;
  body: Record<string, unknown>;
  status: number;
}

/**
 * The fake server. `writeAsOtherUser` is the concurrent write the card
 * reproduces with a second client; `freezeReads` makes every later read answer
 * the rows as they are now, which is how a re-read that has not landed yet
 * looks to the grid.
 */
function makeServer(seed: Array<Record<string, unknown> & { id: string }>) {
  let clock = 0;
  const stamp = () => `2026-10-13 00:00:${String(++clock).padStart(2, '0')}.000`;
  const store: Record<string, Record<string, unknown>> = {};
  for (const row of seed) store[row.id] = { ...row, updated_at: stamp() };
  const patches: Patch[] = [];
  let frozen: Record<string, unknown>[] | null = null;

  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.endsWith('/api/v1/discovery')) {
      return json(200, { success: true, data: { capabilities: {}, routes: {} } });
    }
    const match = url.match(/\/api\/v1\/data\/([^/?]+)\/([^/?]+)$/);
    if (!match || method !== 'PATCH') throw new Error(`unexpected request ${method} ${url}`);
    const [, object, rawId] = match;
    const id = decodeURIComponent(rawId);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const ifMatch = headers['If-Match'];
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    const current = store[id];
    if (ifMatch !== undefined && ifMatch !== current.updated_at) {
      patches.push({ id, ifMatch, body, status: 409 });
      return json(409, {
        error: 'Record was modified by another user',
        code: 'CONCURRENT_UPDATE',
        currentVersion: current.updated_at,
        currentRecord: { ...current },
        object,
      });
    }
    store[id] = { ...current, ...body, updated_at: stamp() };
    patches.push({ id, ifMatch, body, status: 200 });
    return json(200, { success: true, data: { object, id, record: { ...store[id] } } });
  });

  const adapter = new ObjectStackAdapter({ baseUrl: 'http://test.local', fetch, autoReconnect: false });

  const project = (row: Record<string, unknown>, select: unknown) =>
    Array.isArray(select)
      ? Object.fromEntries(select.filter((k) => k in row).map((k) => [k, row[k]]))
      : { ...row };

  const dataSource = {
    find: vi.fn(async (_object: string, params?: { $select?: unknown }) => {
      const rows = (frozen ?? Object.values(store)).map((r) => project(r, params?.$select));
      return { data: rows, total: rows.length, hasMore: false, pageSize: 50 };
    }),
    findOne: vi.fn(async (_object: string, id: string) => ({ ...store[id] })),
    update: vi.fn((object: string, id: string, data: any, opts?: { ifMatch?: string }) =>
      adapter.update(object, id, data, opts),
    ),
    getObjectSchema: vi.fn(async (name: string) => ({
      name,
      fields: {
        id: { type: 'text' },
        title: { type: 'text', label: 'Title' },
        estimate_hours: { type: 'number', label: 'Estimate' },
      },
    })),
  } as any;

  return {
    store,
    patches,
    dataSource,
    writeAsOtherUser(id: string, changes: Record<string, unknown>) {
      store[id] = { ...store[id], ...changes, updated_at: stamp() };
    },
    freezeReads() {
      frozen = Object.values(store).map((r) => ({ ...r }));
    },
  };
}

function renderGrid(server: ReturnType<typeof makeServer>, edits = createOpenRowEdits()) {
  const schema: any = {
    type: 'object-grid',
    objectName: OBJECT,
    editable: true,
    columns: [
      { field: 'title', label: 'Title', editable: false },
      { field: 'estimate_hours', label: 'Estimate', type: 'number' },
    ],
    pagination: { pageSize: 50 },
  };
  return render(
    <ActionProvider>
      <SchemaRendererProvider dataSource={server.dataSource}>
        <OpenRowEditsContext.Provider value={edits}>
          <ObjectGrid schema={schema} dataSource={server.dataSource} onEdit={() => {}} onDelete={() => {}} />
        </OpenRowEditsContext.Provider>
      </SchemaRendererProvider>
    </ActionProvider>,
  );
}

const rowOf = (title: string) => screen.getByText(title).closest('tr') as HTMLElement;

/**
 * Type a new Estimate on the row titled `title` and commit it with Enter, the
 * way a user does on the select-first grid: a click selects, a double-click
 * edits, and the commit is the save (objectstack#35827).
 */
async function editEstimate(title: string, from: string, to: string) {
  const td = await waitFor(() => {
    const cell = Array.from(rowOf(title).querySelectorAll('td')).find(
      (c) => c.textContent?.trim() === from,
    );
    if (!cell) throw new Error(`no ${from} cell on ${title}`);
    return cell as HTMLElement;
  });
  fireEvent.click(td);
  fireEvent.doubleClick(td);
  // The editor mounts on the cell's overlay layer (objectstack#35688): let it
  // settle, then read the input it holds.
  await waitFor(() => expect(td.querySelector('[data-slot="cell-editor-overlay"] input')).toBeTruthy());
  await act(async () => {});
  const input = td.querySelector('[data-slot="cell-editor-overlay"] input') as HTMLInputElement;
  fireEvent.change(input, { target: { value: to } });
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(within(rowOf(title)).getByText(to)).toBeInTheDocument());
}

const conflictDialog = () => screen.findByRole('alertdialog');

async function loaded(server: ReturnType<typeof makeServer>) {
  renderGrid(server);
  await waitFor(() => expect(screen.getByText('Ingest pipeline')).toBeInTheDocument());
}

describe('ObjectGrid inline edit carries the row token (objectui#12292)', () => {
  it('a stale row save sends If-Match and surfaces the 409 on the conflict dialog', async () => {
    const server = makeServer([{ id: 't1', title: 'Ingest pipeline', estimate_hours: 60 }]);
    await loaded(server);
    const readVersion = server.store.t1.updated_at;

    server.writeAsOtherUser('t1', { estimate_hours: 77 });
    await editEstimate('Ingest pipeline', '60', '61');

    const dialog = await conflictDialog();
    expect(server.patches).toEqual([
      { id: 't1', ifMatch: readVersion, body: { estimate_hours: 61 }, status: 409 },
    ]);
    // The record surfaces' dialog, naming the column and both values.
    expect(within(dialog).getByText('This record was modified by someone else')).toBeInTheDocument();
    expect(within(dialog).getByText('Estimate')).toBeInTheDocument();
    expect(within(dialog).getByText('61')).toBeInTheDocument();
    expect(within(dialog).getByText('77')).toBeInTheDocument();

    // Cancel: nothing is written, the edit is kept on its cell and says why.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Record was modified by another user'),
    );
    expect(server.store.t1.estimate_hours).toBe(77);
    expect(within(rowOf('Ingest pipeline')).getByText('61')).toBeInTheDocument();
    expect(server.patches).toHaveLength(1);
  });

  it('Overwrite re-sends the edit keyed to the version the 409 reported', async () => {
    const server = makeServer([{ id: 't1', title: 'Ingest pipeline', estimate_hours: 60 }]);
    await loaded(server);

    server.writeAsOtherUser('t1', { estimate_hours: 77 });
    const theirVersion = server.store.t1.updated_at;
    await editEstimate('Ingest pipeline', '60', '61');

    fireEvent.click(within(await conflictDialog()).getByRole('button', { name: 'Overwrite anyway' }));
    await waitFor(() => expect(server.store.t1.estimate_hours).toBe(61));
    expect(server.patches.map((p) => [p.ifMatch, p.status])).toEqual([
      [expect.any(String), 409],
      [theirVersion, 200],
    ]);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('Reload latest writes nothing and re-reads the record', async () => {
    const server = makeServer([{ id: 't1', title: 'Ingest pipeline', estimate_hours: 60 }]);
    await loaded(server);

    server.writeAsOtherUser('t1', { estimate_hours: 77 });
    await editEstimate('Ingest pipeline', '60', '61');

    fireEvent.click(within(await conflictDialog()).getByRole('button', { name: 'Reload latest' }));
    await waitFor(() => expect(within(rowOf('Ingest pipeline')).getByText('77')).toBeInTheDocument());
    expect(server.store.t1.estimate_hours).toBe(77);
    expect(server.patches).toHaveLength(1);
  });

  it('a fresh save succeeds, and the next save sends the token the server answered with', async () => {
    const server = makeServer([{ id: 't1', title: 'Ingest pipeline', estimate_hours: 60 }]);
    await loaded(server);
    const readVersion = server.store.t1.updated_at;
    // Reads keep answering the row as it was loaded, token and all: the next
    // save's token can only come from the write's own answer.
    server.freezeReads();

    await editEstimate('Ingest pipeline', '60', '61');
    await waitFor(() => expect(server.store.t1.estimate_hours).toBe(61));
    const answeredVersion = server.store.t1.updated_at;
    expect(server.patches[0]).toEqual({ id: 't1', ifMatch: readVersion, body: { estimate_hours: 61 }, status: 200 });

    // The row draws the write's answer in place; the second save must not 409
    // over the user's own first save.
    await editEstimate('Ingest pipeline', '61', '62');
    await waitFor(() => expect(server.store.t1.estimate_hours).toBe(62));
    expect(server.patches[1]).toEqual({ id: 't1', ifMatch: answeredVersion, body: { estimate_hours: 62 }, status: 200 });
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  // "a batch with one stale row" pinned Save All's per-row outcome; each
  // commit is its own save now (objectstack#35827), and a stale one is the
  // first case above.

  it('asks the server for the token even though no column shows it', async () => {
    const server = makeServer([{ id: 't1', title: 'Ingest pipeline', estimate_hours: 60 }]);
    await loaded(server);
    const select = server.dataSource.find.mock.calls.at(-1)?.[1]?.$select as string[];
    expect(select).toEqual(expect.arrayContaining(['id', 'title', 'estimate_hours', 'updated_at']));
  });
});

describe('ObjectGrid saves an edit against the row it began on (objectstack#44385)', () => {
  /** Open the editor on the Estimate cell that shows `from`, and leave it open. */
  async function openEditor(from: string) {
    const td = await waitFor(() => within(rowOf('Ingest pipeline')).getByText(from).closest('td') as HTMLElement);
    fireEvent.click(td);
    fireEvent.doubleClick(td);
    const input = await waitFor(() => {
      const found = td.querySelector<HTMLInputElement>('[data-slot="cell-editor-overlay"] input');
      expect(found).toBeTruthy();
      return found!;
    });
    await act(async () => {});
    return input;
  }

  it('asks when the row was read again, changed by someone else, under the open editor', async () => {
    const server = makeServer([{ id: 't1', title: 'Ingest pipeline', estimate_hours: 60 }]);
    await loaded(server);
    const begunOn = server.store.t1.updated_at;
    const input = await openEditor('60');
    server.writeAsOtherUser('t1', { estimate_hours: 77 });
    const reads = server.dataSource.find.mock.calls.length;
    await act(async () => notifyDataChanged({ objectName: OBJECT }));
    await waitFor(() => expect(server.dataSource.find.mock.calls.length).toBeGreaterThan(reads));
    await act(async () => {});
    fireEvent.change(input, { target: { value: '61' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await conflictDialog();
    expect(server.patches).toEqual([{ id: 't1', ifMatch: begunOn, body: { estimate_hours: 61 }, status: 409 }]);
  });

  it("does not ask about the reader's own save that landed under the open editor", async () => {
    const server = makeServer([{ id: 't1', title: 'Ingest pipeline', estimate_hours: 60 }]);
    await loaded(server);
    const send = server.dataSource.update.getMockImplementation();
    let land!: () => void;
    server.dataSource.update.mockImplementationOnce(async (...args: unknown[]) => {
      await new Promise<void>((resolve) => { land = resolve; });
      return send(...args);
    });
    await editEstimate('Ingest pipeline', '60', '61');
    const input = await openEditor('61');
    await act(async () => land());
    await waitFor(() => expect(server.store.t1.estimate_hours).toBe(61));
    await act(async () => {});
    fireEvent.change(input, { target: { value: '62' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(server.store.t1.estimate_hours).toBe(62));
    expect(server.patches.map((patch) => patch.status)).toEqual([200, 200]);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

describe('the version an edit is sent with (objectstack#44385)', () => {
  it('follows this grid\'s own writes for as long as nobody else wrote between them', () => {
    const first = writtenAfter(undefined, 'v1', 'v1', 'v2');
    const second = writtenAfter(first, 'v2', 'v2', 'v3');
    expect(['v1', 'v2', 'v3'].map((begunOn) => rowVersionToSend(second, begunOn))).toEqual(['v3', 'v3', 'v3']);
    // Someone wrote v4 in between, and the grid's next write was made on it.
    const later = writtenAfter(second, 'v4', 'v4', 'v5');
    expect(['v3', 'v4'].map((begunOn) => rowVersionToSend(later, begunOn))).toEqual(['v3', 'v5']);
  });
});

describe('ObjectGrid tells its list which row is being edited (objectstack#44385)', () => {
  it('from the moment the cell editor opens until it closes', async () => {
    const edits = createOpenRowEdits();
    renderGrid(makeServer([{ id: 't1', title: 'Ingest pipeline', estimate_hours: 60 }]), edits);
    const td = await waitFor(() => within(rowOf('Ingest pipeline')).getByText('60').closest('td') as HTMLElement);
    fireEvent.click(td);
    expect(edits.has('t1')).toBe(false);
    fireEvent.doubleClick(td);
    await waitFor(() => expect(edits.has('t1')).toBe(true));
    await act(async () => {});
    fireEvent.keyDown(td.querySelector('[data-slot="cell-editor-overlay"] input')!, { key: 'Escape' });
    await waitFor(() => expect(edits.has('t1')).toBe(false));
  });
});
