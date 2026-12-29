/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39086 (U4 of epic #39077) — the phone list page's comments.
 * Through the real `ObjectView` and the real `ListView` at phone width; the
 * data source answers the threads read (`queryCommentThreads`) and the
 * record's discussion (`sys_comment`) as the server would.
 *
 * Pinned: the comments icon in the phone page bar's end, before ⋮, where the
 * object's discussion is on, and none where feeds are off or the data source
 * reads no threads; nothing read while the page is closed; pressed, a page
 * over the list addressed by `?comments=` with the same threads read the
 * desktop column sends for the same view and member, and no comment box;
 * Back closes it with the list still the same mounted list (its scroll kept);
 * a reload on the page, and on a thread, reopens it; a card opens its thread
 * as the record phone page's thread level, with the docked reply box (a reply
 * is written as the record page writes it), a long press raising the
 * comment's actions, and 「‹」 back to the cards; a thread gone from its
 * record's discussion falls back to the cards.
 */

// Paid at collection, not inside a case's clock (check:test-source-alias):
// ObjectView reaches `import('@objectstack/lint')` through the CEL editor.
import '@objectstack/lint';
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, screen, waitFor, act, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';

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

/** The page's phone verdict: a phone, except where a case compares with the desktop. */
let phoneViewport = true;
vi.mock('../hooks/usePhoneViewport.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePhoneViewport: () => phoneViewport,
}));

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
import { PhonePageBarProvider, PhonePageBarEnd } from '../layout/PhonePageBar';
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
    replyCount: 1,
    repliers: [{ id: 'u3', name: 'Linus', avatarUrl: null }],
  }],
  nextCursor: null,
};

/** The record's discussion, as `sys_comment` answers for `tracker_task:t1`. */
const DISCUSSION = [
  { id: 'c1', thread_id: 'tracker_task:t1', author_id: 'u2', author_name: 'Grace', body: 'Looks good @Ada', parent_id: null, created_at: '2026-12-02T09:00:00Z', is_resolved: false },
  { id: 'r1', thread_id: 'tracker_task:t1', author_id: 'u3', author_name: 'Linus', body: 'Agreed', parent_id: 'c1', created_at: '2026-12-02T09:05:00Z' },
];

function LocationProbe() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <div data-testid="location" data-href={`${location.pathname}${location.search}`} />
      <button type="button" data-testid="history-back" onClick={() => navigate(-1)} />
    </>
  );
}

beforeEach(() => {
  phoneViewport = true;
  try { window.localStorage.removeItem(VIEW_COMMENTS_OPEN_KEY); } catch { /* none */ }
  // The thread's record verdicts (may the viewer moderate, update others'
  // comments) ask the explain engine, as on the record page; it answers no.
  // Any other request is a defect of the test, not a double to grow.
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (String(url).endsWith('/api/v1/security/explain')) {
      return { ok: true, status: 200, json: async () => ({ allowed: false }) };
    }
    throw new Error(`unexpected request: ${String(url)}`);
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  try { window.localStorage.removeItem(VIEW_COMMENTS_OPEN_KEY); } catch { /* none */ }
});

/** The client's rejection of a read past the deployment's row budget: the server's code and status. */
const rowBudgetRefusal = () =>
  Object.assign(new Error('HTTP 400 QUERY_ROW_BUDGET_EXCEEDED'), { status: 400, code: 'QUERY_ROW_BUDGET_EXCEEDED' });

function mount(opts: {
  enable?: Record<string, unknown>;
  door?: boolean;
  search?: string;
  discussion?: unknown[];
  threads?: unknown;
  /** The deployment's data page size: a read naming no `$top` gets this many rows and `hasMore`. */
  pageCap?: number;
  /**
   * The deployment's row budget: a read whose `$skip` plus `$top` walks past it is refused with a 400;
   * with no page size, a read naming no page is the whole set, refused whole when it is longer.
   */
  rowBudget?: number;
} = {}) {
  const object = taskObject(opts.enable);
  const i18n = createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false });
  const queryCommentThreads = vi.fn(async () => opts.threads ?? THREADS);
  const discussion = opts.discussion ?? DISCUSSION;
  const find = vi.fn(async (resource: string, params?: { $top?: number; $skip?: number }) => {
    if (resource === 'tracker_task') return { data: ROWS, total: ROWS.length };
    if (resource === 'sys_comment') {
      if (opts.pageCap === undefined) {
        if (opts.rowBudget !== undefined && discussion.length > opts.rowBudget) throw rowBudgetRefusal();
        return { data: discussion };
      }
      const skip = params?.$skip ?? 0;
      const top = params?.$top ?? opts.pageCap;
      if (top > opts.pageCap) throw Object.assign(new Error('HTTP 400 MAX_RECORDS_EXCEEDED'), { status: 400 });
      if (opts.rowBudget !== undefined && skip + top > opts.rowBudget) throw rowBudgetRefusal();
      const data = discussion.slice(skip, skip + top);
      return { data, total: discussion.length, hasMore: skip + data.length < discussion.length };
    }
    return { data: [] };
  });
  // The comment by its id, as the data door answers it: `null` once it is deleted.
  const findOne = vi.fn(async (resource: string, id: string) =>
    resource === 'sys_comment'
      ? (discussion as Array<{ id: string }>).find((row) => row.id === id) ?? null
      : null);
  const create = vi.fn(async (_resource: string, data: Record<string, unknown>) => ({ ...data }));
  const dataSource = {
    find,
    findOne,
    create,
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
    getObjectSchema: vi.fn(async () => ({ name: 'tracker_task', label: 'Task', fields: FIELDS })),
    queryGroupHeaders: vi.fn(async () => []),
    ...(opts.door === false ? {} : { queryCommentThreads }),
  } as never;
  render(
    <I18nProvider instance={i18n}>
      <ExpressionProvider user={{ id: 'u1', name: 'Ada', positions: ['org_admin'] }} features={{}}>
        <PhonePageBarProvider>
          <PhonePageBarEnd />
          <MemoryRouter initialEntries={[`/apps/app.tracker/tracker_task/view/all${opts.search ?? ''}`]}>
            <LocationProbe />
            <Routes>
              <Route
                path="/apps/:appName/:objectName/view/:viewId"
                element={<ObjectView dataSource={dataSource} objects={[object]} onEdit={() => {}} />}
              />
              <Route path="*" element={<div data-testid="elsewhere" />} />
            </Routes>
          </MemoryRouter>
        </PhonePageBarProvider>
      </ExpressionProvider>
    </I18nProvider>,
  );
  return { queryCommentThreads, find, findOne, create };
}

const settle = () => act(async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
});

const barEnd = () => screen.queryByTestId('phone-page-bar-end');
const phoneIcon = () => barEnd()?.querySelector('[data-comments-button]') as HTMLElement | null;
const page = () => document.querySelector('[data-view-comments-page]') as HTMLElement | null;
const threadPage = () => document.querySelector('[data-comments-page]') as HTMLElement | null;
const href = () => screen.getByTestId('location').getAttribute('data-href') ?? '';
const listRow = () => screen.getByText('Review the plan');

async function openPage() {
  await screen.findByText('Write the spec', undefined, { timeout: 5000 });
  await waitFor(() => expect(phoneIcon()).not.toBeNull());
  fireEvent.click(phoneIcon()!);
  await waitFor(() => expect(document.querySelector('[data-view-comment-card="c1"]')).not.toBeNull(), { timeout: 5000 });
}

describe('objectstack#39086 — the phone list page comments page', () => {
  it('puts the icon in the phone page bar before ⋮, and reads nothing while the page is closed', async () => {
    const { queryCommentThreads } = mount();
    await screen.findByText('Write the spec', undefined, { timeout: 5000 });
    await settle();

    const icon = phoneIcon();
    expect(icon).not.toBeNull();
    // Before the bar's ⋮ More: the icon is the end's first control.
    expect(barEnd()!.querySelector('button')).toBe(icon);
    expect(barEnd()!.querySelectorAll('button').length).toBeGreaterThan(1);
    expect(page()).toBeNull();
    expect(queryCommentThreads).not.toHaveBeenCalled();
  });

  it.each([
    ['feeds are off', { enable: { feeds: false } }],
    ['the data source reads no threads', { door: false }],
  ] as const)('offers no icon where %s', async (_case, opts) => {
    const { queryCommentThreads } = mount(opts);
    await screen.findByText('Write the spec', undefined, { timeout: 5000 });
    await settle();
    expect(barEnd()).not.toBeNull();
    expect(phoneIcon()).toBeNull();
    expect(document.querySelector('[data-comments-button]')).toBeNull();
    expect(queryCommentThreads).not.toHaveBeenCalled();
  });

  it("opens a page addressed by ?comments= with the desktop column's read, and no comment box", async () => {
    // The desktop column's request for this view and member, for comparison.
    phoneViewport = false;
    const desktop = mount();
    await screen.findByText('Write the spec', undefined, { timeout: 5000 });
    fireEvent.click(document.querySelector('[data-comments-button]') as HTMLElement);
    await waitFor(() => expect(desktop.queryCommentThreads).toHaveBeenCalledTimes(1), { timeout: 5000 });
    const desktopRequest = (desktop.queryCommentThreads.mock.calls[0] as unknown[])[0];
    cleanup();
    window.localStorage.removeItem(VIEW_COMMENTS_OPEN_KEY);

    phoneViewport = true;
    const { queryCommentThreads } = mount();
    await openPage();
    await settle();

    expect(new URLSearchParams(href().split('?')[1]).get('comments')).toBe('');
    expect(page()!.getAttribute('data-view-comments-page')).toBe('list');
    expect(page()!.getAttribute('role')).toBe('dialog');
    // Over the list, not in its row: the list stays mounted under it.
    expect(page()!.className).toContain('fixed');
    expect(listRow()).toBeTruthy();
    // The same one request the desktop column sends.
    expect(queryCommentThreads).toHaveBeenCalledTimes(1);
    expect((queryCommentThreads.mock.calls[0] as unknown[])[0]).toEqual(desktopRequest);
    // The card, and no box anywhere for a new comment.
    expect(page()!.textContent).toContain('Write the spec');
    expect(page()!.textContent).toContain('Grace');
    expect(page()!.querySelector('textarea, [contenteditable="true"], [data-comments-composer]')).toBeNull();
    expect(window.localStorage.getItem(VIEW_COMMENTS_OPEN_KEY)).toBeNull();
  });

  it('closes on Back with the same list still mounted, and on ✕ too', async () => {
    mount();
    await screen.findByText('Write the spec', undefined, { timeout: 5000 });
    const rowBefore = listRow();
    await openPage();

    fireEvent.click(screen.getByTestId('history-back'));
    await waitFor(() => expect(page()).toBeNull());
    expect(href()).not.toContain('comments');
    // Not remounted: the very same row element, so the list's scroller kept its place.
    expect(listRow()).toBe(rowBefore);

    fireEvent.click(phoneIcon()!);
    await waitFor(() => expect(page()).not.toBeNull());
    fireEvent.click(page()!.querySelector('[data-comments-panel-close]') as HTMLElement);
    await waitFor(() => expect(page()).toBeNull());
    expect(href()).not.toContain('comments');
    expect(listRow()).toBe(rowBefore);
  });

  it('reopens on a reload of the page, and leaves by replacing the URL', async () => {
    const { queryCommentThreads } = mount({ search: '?comments=' });
    await waitFor(() => expect(document.querySelector('[data-view-comment-card="c1"]')).not.toBeNull(), { timeout: 5000 });
    expect(queryCommentThreads).toHaveBeenCalledTimes(1);

    fireEvent.click(page()!.querySelector('[data-comments-panel-close]') as HTMLElement);
    await waitFor(() => expect(page()).toBeNull());
    expect(href()).toBe('/apps/app.tracker/tracker_task/view/all');
  });

  it("opens a card's thread with the docked reply box, writes a reply, and 「‹」 returns to the cards", async () => {
    const { create } = mount();
    await openPage();

    fireEvent.click(document.querySelector('[data-view-comment-card="c1"] [data-view-comment-expand]') as HTMLElement);
    await waitFor(() => expect(threadPage()?.getAttribute('data-comments-page')).toBe('thread'), { timeout: 5000 });
    const sp = new URLSearchParams(href().split('?')[1]);
    expect(sp.get('comments')).toBe('c1');
    expect(sp.get('commentsRecord')).toBe('t1');
    // The cards stay mounted under the thread, inert.
    expect(page()!.getAttribute('data-view-comments-page')).toBe('thread');
    expect(page()!.hasAttribute('inert')).toBe(true);
    expect(threadPage()!.textContent).toContain('Agreed');
    // A reply box, and no box for a new thread.
    expect(threadPage()!.querySelector('[data-comments-composer="reply"]')).not.toBeNull();
    expect(threadPage()!.querySelector('[data-comments-composer="comment"]')).toBeNull();

    const box = threadPage()!.querySelector('[data-comments-composer="reply"] textarea') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'On it' } });
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(create).toHaveBeenCalledWith('sys_comment', expect.objectContaining({
      body: 'On it',
      parent_id: 'c1',
      thread_id: 'tracker_task:t1',
    }), expect.anything()), { timeout: 5000 });

    fireEvent.click(threadPage()!.querySelector('[data-comments-page-back]') as HTMLElement);
    await waitFor(() => expect(threadPage()).toBeNull());
    expect(page()!.getAttribute('data-view-comments-page')).toBe('list');
    expect(new URLSearchParams(href().split('?')[1]).get('comments')).toBe('');
  });

  it("raises the comment's actions on a long press in the thread", async () => {
    mount({ search: '?comments=c1&commentsRecord=t1' });
    await waitFor(() => expect(threadPage()?.getAttribute('data-comments-page')).toBe('thread'), { timeout: 5000 });
    const reply = await waitFor(() => {
      const el = threadPage()!.querySelector('[data-comment-id="r1"]') as HTMLElement | null;
      expect(el).not.toBeNull();
      return el!;
    });

    // The context menu is the press's other door to the same actions.
    fireEvent.contextMenu(reply);
    const sheet = await waitFor(() => {
      const el = document.querySelector('[data-comment-action-sheet]') as HTMLElement | null;
      expect(el).not.toBeNull();
      return el!;
    });
    expect(sheet.querySelector('[data-comment-sheet-emojis]')).not.toBeNull();
  });

  it("names the thread's record in its header, which opens the record; Back returns to the thread (objectstack#39171)", async () => {
    mount();
    await openPage();
    fireEvent.click(document.querySelector('[data-view-comment-card="c1"] [data-view-comment-expand]') as HTMLElement);
    await waitFor(() => expect(threadPage()?.getAttribute('data-comments-page')).toBe('thread'), { timeout: 5000 });
    const title = threadPage()!.querySelector('header h2') as HTMLElement;
    expect(title).toHaveTextContent('Write the spec');
    expect(title).not.toHaveTextContent('Thread');
    expect(threadPage()).toHaveAttribute('aria-label', 'Write the spec');
    const threadHref = href();

    fireEvent.click(within(title).getByRole('button', { name: 'Write the spec' }));
    await waitFor(() => expect(href()).toBe('/apps/app.tracker/tracker_task/record/t1'));
    expect(screen.getByTestId('elsewhere')).toBeInTheDocument();
    expect(threadPage()).toBeNull();

    fireEvent.click(screen.getByTestId('history-back'));
    await waitFor(() => expect(threadPage()?.getAttribute('data-comments-page')).toBe('thread'), { timeout: 5000 });
    expect(href()).toBe(threadHref);
    await waitFor(() => expect(threadPage()!.querySelector('header h2')).toHaveTextContent('Write the spec'), { timeout: 5000 });
  });

  it("CONTROL: a thread whose card is not among the view's cards keeps the generic header (objectstack#39171)", async () => {
    mount({ search: '?comments=c1&commentsRecord=t1', threads: { threads: [], nextCursor: null } });
    await waitFor(() => expect(threadPage()?.querySelector('[data-comment-id="r1"]')).not.toBeNull(), { timeout: 5000 });
    const title = threadPage()!.querySelector('header h2') as HTMLElement;
    expect(title).toHaveTextContent('Thread');
    expect(within(title).queryByRole('button')).toBeNull();
  });

  it('falls back to the cards when the thread is gone from its record', async () => {
    mount({ search: '?comments=c9&commentsRecord=t1' });
    await waitFor(() => expect(document.querySelector('[data-view-comment-card="c1"]')).not.toBeNull(), { timeout: 5000 });
    await waitFor(() => expect(threadPage()).toBeNull(), { timeout: 5000 });
    expect(page()!.getAttribute('data-view-comments-page')).toBe('list');
    expect(new URLSearchParams(href().split('?')[1]).get('comments')).toBe('');
  });
});

/**
 * objectstack#39195 — on a deployment with a data page size, a record's
 * discussion is read past its first page, and a thread is judged gone by its
 * own top-level comment, never by its absence from a page.
 */
describe('objectstack#39195 — a thread past the first page of its record discussion', () => {
  /** Three threads on `tracker_task:t1`, oldest first; `c3` starts past a two-row page. */
  const LONG_DISCUSSION = [
    ...DISCUSSION,
    { id: 'c2', thread_id: 'tracker_task:t1', author_id: 'u3', author_name: 'Linus', body: 'Second thread', parent_id: null, created_at: '2026-12-02T10:00:00Z', is_resolved: false },
    { id: 'c3', thread_id: 'tracker_task:t1', author_id: 'u2', author_name: 'Grace', body: 'Third thread', parent_id: null, created_at: '2026-12-02T11:00:00Z', is_resolved: false },
    { id: 'r3', thread_id: 'tracker_task:t1', author_id: 'u3', author_name: 'Linus', body: 'Late reply', parent_id: 'c3', created_at: '2026-12-02T11:05:00Z' },
  ];

  it('opens a thread that starts past the first page, with its replies, and stays on it', async () => {
    const { find } = mount({ search: '?comments=c3&commentsRecord=t1', discussion: LONG_DISCUSSION, pageCap: 2 });
    await waitFor(() => expect(threadPage()?.getAttribute('data-comments-page')).toBe('thread'), { timeout: 5000 });
    await waitFor(() => expect(threadPage()!.querySelector('[data-comment-id="r3"]')).not.toBeNull(), { timeout: 5000 });
    expect(threadPage()!.textContent).toContain('Third thread');
    await settle();
    expect(threadPage()?.getAttribute('data-comments-page')).toBe('thread');
    expect(new URLSearchParams(href().split('?')[1]).get('comments')).toBe('c3');
    // Read page after page, each the first page's size, from where the rows read end.
    const pages = find.mock.calls
      .filter(([resource]) => resource === 'sys_comment')
      .map(([, params]) => [params?.$skip, params?.$top]);
    expect(pages).toEqual(expect.arrayContaining([[undefined, undefined], [2, 2], [4, 2]]));
  });

  it('still falls back to the cards for a deleted thread, judged by its own comment', async () => {
    const { findOne } = mount({ search: '?comments=c9&commentsRecord=t1', discussion: LONG_DISCUSSION, pageCap: 2 });
    await waitFor(() => expect(document.querySelector('[data-view-comment-card="c1"]')).not.toBeNull(), { timeout: 5000 });
    await waitFor(() => expect(threadPage()).toBeNull(), { timeout: 5000 });
    expect(page()!.getAttribute('data-view-comments-page')).toBe('list');
    expect(new URLSearchParams(href().split('?')[1]).get('comments')).toBe('');
    expect(findOne).toHaveBeenCalledWith('sys_comment', 'c9');
  });

  it("does not report gone a thread the deployment's row budget keeps out of the read", async () => {
    const { findOne } = mount({ search: '?comments=c3&commentsRecord=t1', discussion: LONG_DISCUSSION, pageCap: 2, rowBudget: 2 });
    // objectstack#39296: a discussion past the budget is declined whole, as
    // the record page payload answers it, never the pages read before it.
    await waitFor(() => expect(threadPage()?.textContent).toContain("We couldn't load the comments for this record."), { timeout: 5000 });
    await settle();
    // A declined read says nothing about the thread: it is not judged gone,
    // and the page stays on the thread's record, not back on the cards.
    expect(findOne).not.toHaveBeenCalledWith('sys_comment', 'c3');
    expect(threadPage()).not.toBeNull();
    expect(page()!.getAttribute('data-view-comments-page')).toBe('thread');
    expect(new URLSearchParams(href().split('?')[1]).get('comments')).toBe('c3');
  });

  it('falls back to the cards for a link that names a reply, not a thread', async () => {
    mount({ search: '?comments=r3&commentsRecord=t1', discussion: LONG_DISCUSSION, pageCap: 2 });
    await waitFor(() => expect(document.querySelector('[data-view-comment-card="c1"]')).not.toBeNull(), { timeout: 5000 });
    await waitFor(() => expect(threadPage()).toBeNull(), { timeout: 5000 });
    expect(new URLSearchParams(href().split('?')[1]).get('comments')).toBe('');
  });
});

/**
 * objectstack#39272 — on a deployment with a row budget and no page size, a
 * record's discussion longer than the budget is refused whole. The page says
 * the comments could not be loaded, never that there are none.
 */
describe('objectstack#39272 — a discussion longer than the row budget, with no page size', () => {
  it('says the comments could not be loaded, with no Retry, and stays on the thread', async () => {
    const { findOne } = mount({ search: '?comments=c1&commentsRecord=t1', rowBudget: 1 });
    await waitFor(() => expect(threadPage()?.textContent).toContain("We couldn't load the comments for this record."), { timeout: 5000 });
    await settle();
    expect(threadPage()!.querySelector('[data-comments-empty]')).toBeNull();
    expect(threadPage()!.textContent).not.toContain('No comments yet');
    expect(within(threadPage()!).queryByRole('button', { name: 'Retry' })).toBeNull();
    // A declined read says nothing about the thread: it is not judged gone.
    expect(findOne).not.toHaveBeenCalledWith('sys_comment', 'c1');
    expect(new URLSearchParams(href().split('?')[1]).get('comments')).toBe('c1');
  });
});
