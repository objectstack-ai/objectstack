/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39082 (epic #39077 rulings 7 and 8, Q4 and Q5 as recommended) —
 * on an object list drawn as a grid, a record with at least one open comment
 * thread shows a dot after its name. Through the real `ObjectView` and the
 * real `ListView`; the data source answers the grouped count read
 * (`queryGroupHeaders('sys_comment', …)`) as the server would.
 *
 * Pinned: one grouped read for the page of rows (never one per row), asking
 * top-level unresolved threads of the shown records only; the dot on the row
 * with threads and none on the row without; the dot gone after a comment
 * write is announced and the re-read answers none; nothing read and nothing
 * drawn on an object with `enable.feeds: false`; a refused read draws no dot
 * and no error. The wrapper's own halves (a board's cards are never read, the
 * dot composes with the host's other row node) are pinned on the module.
 */

// Paid at collection, not inside a case's clock (check:test-source-alias):
// ObjectView reaches `import('@objectstack/lint')` through the CEL editor.
import '@objectstack/lint';
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, waitFor, act, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';
import { notifyDataChanged } from '@object-ui/react';
import { toast } from 'sonner';

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  // Stable identities — `ListView` names `perms` in its fetch dependencies.
  const perms = {
    check: () => ({ allowed: true }),
    checkField: () => true,
    getFieldPermissions: () => [],
    getRowFilter: () => undefined,
    getObjectApiOperations: () => undefined,
    roles: [],
    isLoaded: false,
    hasCapabilities: () => true,
    can: () => true,
    cannot: () => false,
  };
  const fieldPerms = { canRead: () => true, canWrite: () => true, permissions: [] };
  return { ...actual, usePermissions: () => perms, useFieldPermissions: () => fieldPerms };
});

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada' }, activeOrganization: null }),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
  createAuthenticatedFetch: () => vi.fn(),
}));

vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRealtimeSubscription: () => ({ lastMessage: null }),
  useConflictResolution: () => ({ hasConflicts: false, resolveAllConflicts: () => {} }),
}));

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(), error: vi.fn(), info: vi.fn(),
    warning: vi.fn(), loading: vi.fn(), dismiss: vi.fn(),
  }),
}));

vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));
vi.mock('./RecordDetailView', () => ({ RecordDetailView: () => null }));

vi.mock('./metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => ({ save: vi.fn(async () => ({})), get: vi.fn(async () => null) }),
}));

import { ObjectView } from './ObjectView';
import { ExpressionProvider } from '../providers/ExpressionProvider';
import { RowCommentDots, composeRowAdornment, type RowCommentDotHandoff } from './objectViewRowCommentDot';

const FIELDS = {
  id: { type: 'text', label: 'Id' },
  title: { type: 'text', label: 'Title' },
};

function taskObject(enable?: Record<string, unknown>) {
  return {
    name: 'tracker_task',
    label: 'Task',
    pluralLabel: 'Tasks',
    ...(enable ? { enable } : {}),
    fields: FIELDS,
    listViews: {
      all: { name: 'all', label: 'All', type: 'grid', columns: ['title'] },
    },
  };
}

const ROWS = [
  { id: 't1', title: 'Write the spec' },
  { id: 't2', title: 'Review the plan' },
];

afterEach(() => {
  cleanup();
  vi.mocked(toast.error).mockClear();
});

type CountAnswer = () => Promise<unknown>;

function mount(opts: { enable?: Record<string, unknown>; answer: CountAnswer }) {
  const object = taskObject(opts.enable);
  const i18n = createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false });
  const queryGroupHeaders = vi.fn(async (resource: string, _query: unknown) =>
    resource === 'sys_comment' ? opts.answer() : []);
  const dataSource = {
    find: vi.fn(async () => ({ data: ROWS, total: ROWS.length })),
    findOne: vi.fn(async () => null),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
    getObjectSchema: vi.fn(async () => ({ name: 'tracker_task', label: 'Task', fields: FIELDS })),
    queryGroupHeaders,
  } as never;
  render(
    <I18nProvider instance={i18n}>
      <ExpressionProvider user={{ id: 'u1', name: 'Ada', positions: ['org_admin'] }} features={{}}>
        <MemoryRouter initialEntries={['/apps/app.tracker/tracker_task/view/all']}>
          <Routes>
            <Route
              path="/apps/:appName/:objectName/view/:viewId"
              element={<ObjectView dataSource={dataSource} objects={[object]} onEdit={() => {}} />}
            />
          </Routes>
        </MemoryRouter>
      </ExpressionProvider>
    </I18nProvider>,
  );
  const commentReads = () => queryGroupHeaders.mock.calls.filter(([resource]) => resource === 'sys_comment');
  return { commentReads };
}

/** The table row that draws `title`. */
function rowOf(title: string): HTMLElement {
  const row = screen.getByText(title).closest('tr');
  if (!row) throw new Error(`no table row draws "${title}"`);
  return row as HTMLElement;
}

describe('objectstack#39082 — the grid row dot for a record with open comment threads', () => {
  it('reads the page of rows in ONE grouped read and draws the dot only on the row with open threads', async () => {
    const { commentReads } = mount({ answer: async () => [{ record_id: 't1', count: 2 }] });

    await screen.findByText('Write the spec', undefined, { timeout: 5000 });
    const dot = await screen.findByTestId('grid-row-comment-dot', undefined, { timeout: 5000 });

    expect(within(rowOf('Write the spec')).getByTestId('grid-row-comment-dot')).toBe(dot);
    expect(dot.getAttribute('role')).toBe('img');
    expect(dot.getAttribute('aria-label')).toBe('Open comments: 2');
    expect(within(rowOf('Review the plan')).queryByTestId('grid-row-comment-dot')).toBeNull();

    expect(commentReads()).toHaveLength(1);
    const where = (commentReads()[0][1] as { where: Record<string, unknown> }).where;
    expect(where).toMatchObject({
      object_name: 'tracker_task',
      record_id: { $in: ['t1', 't2'] },
      parent_id: null,
      is_resolved: { $ne: true },
    });
  });

  it('drops the dot once a comment write is announced and the re-read answers no open thread', async () => {
    let answer: unknown[] = [{ record_id: 't1', count: 1 }];
    const { commentReads } = mount({ answer: async () => answer });

    await screen.findByTestId('grid-row-comment-dot', undefined, { timeout: 5000 });

    // The thread is resolved through the comment door, which announces it.
    answer = [];
    act(() => notifyDataChanged({ objectName: 'sys_comment' }));

    await waitFor(() => expect(screen.queryByTestId('grid-row-comment-dot')).toBeNull(), { timeout: 5000 });
    expect(commentReads()).toHaveLength(2);
  });

  it('reads nothing and draws no dot on an object with enable.feeds false', async () => {
    const { commentReads } = mount({ enable: { feeds: false }, answer: async () => [{ record_id: 't1', count: 3 }] });

    await screen.findByText('Write the spec', undefined, { timeout: 5000 });
    // Settle past the rows' report, where a read would have been asked.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(commentReads()).toHaveLength(0);
    expect(screen.queryByTestId('grid-row-comment-dot')).toBeNull();
  });

  it('draws no dot and no error when the member may not read comments', async () => {
    const { commentReads } = mount({
      answer: async () => {
        throw Object.assign(new Error('Permission denied on sys_comment'), { httpStatus: 403, code: 'PERMISSION_DENIED' });
      },
    });

    await screen.findByText('Write the spec', undefined, { timeout: 5000 });
    await waitFor(() => expect(commentReads()).toHaveLength(1), { timeout: 5000 });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(screen.queryByTestId('grid-row-comment-dot')).toBeNull();
    expect(screen.queryByTestId('list-error-state')).toBeNull();
    expect(screen.getByText('Review the plan')).toBeTruthy();
    expect(vi.mocked(toast.error)).not.toHaveBeenCalled();
  });
});

describe('objectstack#39082 — the dot wrapper (`RowCommentDots`, `composeRowAdornment`)', () => {
  function Reporter({ handoff, rows }: { handoff: RowCommentDotHandoff; rows: Array<Record<string, unknown>> }) {
    React.useEffect(() => {
      handoff.onRowsChange(rows);
    }, [handoff, rows]);
    return null;
  }

  it("never reads a board's cards, and still relays them to the host", async () => {
    const queryGroupHeaders = vi.fn(async () => [{ record_id: 't1', count: 1 }]);
    const hostRows = vi.fn();
    render(
      <RowCommentDots
        dataSource={{ queryGroupHeaders } as never}
        objectName="tracker_task"
        feedsOn
        drawsBoard
        reloadKey={0}
        hostAdornment={undefined}
        onRowsChange={hostRows}
        label={(count) => `Open comments: ${count}`}
      >
        {(handoff) => <Reporter handoff={handoff} rows={ROWS} />}
      </RowCommentDots>,
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(hostRows).toHaveBeenCalled();
    expect(queryGroupHeaders).not.toHaveBeenCalled();
  });

  it("reads neither layout's rows for the other across a switch between grid and board", async () => {
    const queryGroupHeaders = vi.fn(async () => [{ record_id: 't1', count: 1 }]);
    const tree = (drawsBoard: boolean, reloadKey: number, rows: Array<Record<string, unknown>> | null) => (
      <RowCommentDots
        dataSource={{ queryGroupHeaders } as never}
        objectName="tracker_task"
        feedsOn
        drawsBoard={drawsBoard}
        reloadKey={reloadKey}
        hostAdornment={undefined}
        onRowsChange={() => {}}
        label={(count) => `Open comments: ${count}`}
      >
        {(handoff) => (rows ? <Reporter handoff={handoff} rows={rows} /> : null)}
      </RowCommentDots>
    );
    const settle = () => act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    const { rerender } = render(tree(false, 0, ROWS));
    await settle();
    expect(queryGroupHeaders).toHaveBeenCalledTimes(1);

    // Switched to the board, which has not reported yet; the list re-reads.
    rerender(tree(true, 1, null));
    await settle();
    expect(queryGroupHeaders).toHaveBeenCalledTimes(1);

    // The board reports its cards, then the list goes back to the grid
    // before the grid reports: the cards are not read as grid rows.
    const cards = [{ id: 'c1' }, { id: 'c2' }];
    rerender(tree(true, 1, cards));
    await settle();
    rerender(tree(false, 2, null));
    await settle();
    expect(queryGroupHeaders).toHaveBeenCalledTimes(1);
  });

  it("composes the dot with the host's own row node: both draw when both apply", () => {
    const host = (row: Record<string, unknown>) => (row.id === 't1' ? <span data-testid="host-marker">Not authorized</span> : null);
    const adorn = composeRowAdornment(host, { t1: 2, t2: 1 }, (count) => `Open comments: ${count}`)!;

    const both = render(<div data-testid="cell-t1">{adorn({ id: 't1' })}</div>);
    expect(within(both.getByTestId('cell-t1')).getByTestId('host-marker')).toBeTruthy();
    expect(within(both.getByTestId('cell-t1')).getByTestId('grid-row-comment-dot')).toBeTruthy();
    both.unmount();

    const dotOnly = render(<div data-testid="cell-t2">{adorn({ id: 't2' })}</div>);
    expect(within(dotOnly.getByTestId('cell-t2')).queryByTestId('host-marker')).toBeNull();
    expect(within(dotOnly.getByTestId('cell-t2')).getByTestId('grid-row-comment-dot')).toBeTruthy();
    dotOnly.unmount();

    expect(adorn({ id: 't3' })).toBeNull();
    // No record with an open thread: the host's node alone, as before the dot.
    expect(composeRowAdornment(host, {}, () => '')).toBe(host);
    expect(composeRowAdornment(undefined, null, () => '')).toBeUndefined();
  });
});
