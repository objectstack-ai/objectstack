/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39085 (U3 of epic #39077) — the list page's comments column.
 * Through the real `ObjectView` and the real `ListView`; the data source
 * answers the threads read (`queryCommentThreads`) as the server would.
 *
 * Pinned: the comments icon in the header on a grid and a board of an object
 * whose discussion is on, and none where feeds are off or the data source
 * reads no threads; nothing read while the column is closed; pressed, it
 * opens a 380px column beside the list (in the content row, not over it) and
 * reads ONE page with the view's filter; the record name opens the record the
 * way a row click does; ✕ closes it and the closed state is remembered, as is
 * the open one; a comment write announced re-reads the page once.
 */

// Paid at collection, not inside a case's clock (check:test-source-alias):
// ObjectView reaches `import('@objectstack/lint')` through the CEL editor.
import '@objectstack/lint';
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, screen, waitFor, act, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';
import { notifyDataChanged } from '@object-ui/react';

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
import { VIEW_COMMENTS_OPEN_KEY } from './objectViewComments';

const FIELDS = {
  id: { type: 'text', label: 'Id' },
  title: { type: 'text', label: 'Title' },
  status: { type: 'select', label: 'Status', options: [{ value: 'open', label: 'Open' }, { value: 'done', label: 'Done' }] },
};

function taskObject(enable?: Record<string, unknown>) {
  return {
    name: 'tracker_task',
    label: 'Task',
    pluralLabel: 'Tasks',
    ...(enable ? { enable } : {}),
    fields: FIELDS,
    listViews: {
      all: { name: 'all', label: 'All', type: 'grid', columns: ['title'], filter: [['status', '=', 'open']] },
      board: { name: 'board', label: 'Board', type: 'kanban', columns: ['title'], kanban: { groupByField: 'status' } },
    },
  };
}

const ROWS = [
  { id: 't1', title: 'Write the spec', status: 'open' },
  { id: 't2', title: 'Review the plan', status: 'open' },
];

const THREADS = {
  threads: [{
    comment: { id: 'c1', body: 'Looks good @Ada', author_id: 'u2', author_name: 'Grace', created_at: '2026-12-02T09:00:00Z', is_resolved: false },
    record: { id: 't1', name: 'Write the spec' },
    replyCount: 2,
    repliers: [{ id: 'u3', name: 'Linus', avatarUrl: null }],
  }],
  nextCursor: null,
};

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location" data-href={`${location.pathname}${location.search}`} />;
}

beforeEach(() => {
  try { window.localStorage.removeItem(VIEW_COMMENTS_OPEN_KEY); } catch { /* none */ }
});

afterEach(() => {
  cleanup();
  try { window.localStorage.removeItem(VIEW_COMMENTS_OPEN_KEY); } catch { /* none */ }
});

function mount(opts: { enable?: Record<string, unknown>; door?: boolean; view?: string } = {}) {
  const object = taskObject(opts.enable);
  const i18n = createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false });
  const queryCommentThreads = vi.fn(async () => THREADS);
  const dataSource = {
    find: vi.fn(async (resource: string) => (resource === 'tracker_task' ? { data: ROWS, total: ROWS.length } : { data: [] })),
    findOne: vi.fn(async () => null),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
    getObjectSchema: vi.fn(async () => ({ name: 'tracker_task', label: 'Task', fields: FIELDS })),
    queryGroupHeaders: vi.fn(async () => []),
    ...(opts.door === false ? {} : { queryCommentThreads }),
  } as never;
  render(
    <I18nProvider instance={i18n}>
      <ExpressionProvider user={{ id: 'u1', name: 'Ada', positions: ['org_admin'] }} features={{}}>
        <MemoryRouter initialEntries={[`/apps/app.tracker/tracker_task/view/${opts.view ?? 'all'}`]}>
          <LocationProbe />
          <Routes>
            <Route
              path="/apps/:appName/:objectName/view/:viewId"
              element={<ObjectView dataSource={dataSource} objects={[object]} onEdit={() => {}} />}
            />
            <Route path="*" element={<div data-testid="elsewhere" />} />
          </Routes>
        </MemoryRouter>
      </ExpressionProvider>
    </I18nProvider>,
  );
  return { queryCommentThreads };
}

const settle = () => act(async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
});

const commentsButton = () => document.querySelector('[data-comments-button]') as HTMLElement | null;
const column = () => document.querySelector('[data-view-comments-column]') as HTMLElement | null;

describe('objectstack#39085 — the list page comments column', () => {
  it('offers the icon on a grid and reads nothing while the column is closed', async () => {
    const { queryCommentThreads } = mount();

    await screen.findByText('Write the spec', undefined, { timeout: 5000 });
    await settle();
    expect(commentsButton()).not.toBeNull();
    expect(commentsButton()!.getAttribute('aria-pressed')).toBe('false');
    expect(column()).toBeNull();
    expect(queryCommentThreads).not.toHaveBeenCalled();
  });

  it("opens a column beside the list that reads one page with the view's filter", async () => {
    const { queryCommentThreads } = mount();
    await screen.findByText('Write the spec', undefined, { timeout: 5000 });

    fireEvent.click(commentsButton()!);
    await waitFor(() => expect(document.querySelector('[data-view-comment-card="c1"]')).not.toBeNull(), { timeout: 5000 });
    await settle();

    expect(commentsButton()!.getAttribute('aria-pressed')).toBe('true');
    // Beside the list in the content row, narrowing it — not laid over it.
    const col = column()!;
    expect(col.className).toContain('w-[380px]');
    expect(col.className).toContain('shrink-0');
    expect(col.className).not.toContain('absolute');
    expect(col.parentElement!.className).toContain('flex-row');
    expect(col.parentElement!.textContent).toContain('Review the plan');
    // One threads request for the page, scoped by the view's filter.
    expect(queryCommentThreads).toHaveBeenCalledTimes(1);
    const request = (queryCommentThreads.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(request).toMatchObject({ object: 'tracker_task', limit: 25 });
    expect(JSON.stringify(request.filter)).toContain('open');
    expect(request.showResolved).toBeUndefined();
    expect(request.onlyMine).toBeUndefined();
    expect(window.localStorage.getItem(VIEW_COMMENTS_OPEN_KEY)).toBe('open');
  });

  it('opens the record from the card the way a row click does', async () => {
    mount();
    await screen.findByText('Write the spec', undefined, { timeout: 5000 });
    fireEvent.click(commentsButton()!);
    const open = await waitFor(() => {
      const el = document.querySelector('[data-view-comment-open-record="t1"]') as HTMLElement | null;
      expect(el).not.toBeNull();
      return el!;
    }, { timeout: 5000 });
    const before = screen.getByTestId('location').getAttribute('data-href');

    fireEvent.click(open);
    await waitFor(() => expect(screen.getByTestId('location').getAttribute('data-href')).not.toBe(before));
    expect(screen.getByTestId('location').getAttribute('data-href')).toContain('t1');
  });

  it('closes on ✕, remembers it, and reads nothing more', async () => {
    const { queryCommentThreads } = mount();
    await screen.findByText('Write the spec', undefined, { timeout: 5000 });
    fireEvent.click(commentsButton()!);
    await waitFor(() => expect(queryCommentThreads).toHaveBeenCalledTimes(1), { timeout: 5000 });

    fireEvent.click(document.querySelector('[data-comments-panel-close]') as HTMLElement);
    await settle();
    expect(column()).toBeNull();
    expect(commentsButton()!.getAttribute('aria-pressed')).toBe('false');
    expect(window.localStorage.getItem(VIEW_COMMENTS_OPEN_KEY)).toBeNull();

    act(() => notifyDataChanged({ objectName: 'sys_comment' }));
    await settle();
    expect(queryCommentThreads).toHaveBeenCalledTimes(1);
  });

  it('opens as it was left, and re-reads the page once when a comment write is announced', async () => {
    window.localStorage.setItem(VIEW_COMMENTS_OPEN_KEY, 'open');
    const { queryCommentThreads } = mount();

    await waitFor(() => expect(document.querySelector('[data-view-comment-card="c1"]')).not.toBeNull(), { timeout: 5000 });
    await settle();
    expect(queryCommentThreads).toHaveBeenCalledTimes(1);

    act(() => notifyDataChanged({ objectName: 'sys_comment', recordId: 'c1' }));
    await waitFor(() => expect(queryCommentThreads).toHaveBeenCalledTimes(2), { timeout: 5000 });
    await settle();
    expect(queryCommentThreads).toHaveBeenCalledTimes(2);
  });

  it('offers the icon on a board too', async () => {
    mount({ view: 'board' });
    await waitFor(() => expect(commentsButton()).not.toBeNull(), { timeout: 5000 });
  });

  it.each([
    ['feeds are off', { enable: { feeds: false } }],
    ['the data source reads no threads', { door: false }],
  ] as const)('offers no icon where %s', async (_case, opts) => {
    const { queryCommentThreads } = mount(opts);
    await screen.findByText('Write the spec', undefined, { timeout: 5000 });
    await settle();
    expect(commentsButton()).toBeNull();
    expect(queryCommentThreads).not.toHaveBeenCalled();
  });
});
