// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#36075 — the record's comments move out of the 动态 tab into a
 * panel of their own, opened from a comments icon in the record header.
 *
 * Pinned through the REAL `RecordDetailView`:
 *
 * - The icon is in the header of the default record page, with the number of
 *   top-level comments; a press opens 「评论」 and the next one closes it.
 * - Whether the panel is open is kept in this browser: a record opened later
 *   opens with the panel as it was left.
 * - Where it is drawn: beside the record from a 1280 window (the record gives
 *   way), over the record's right edge in a narrower one.
 * - The comments are the panel's: the page's 动态 stream no longer draws them.
 * - No icon where the panel is not offered: an object with feeds off, and a
 *   page authored by hand (option C, seat 13:24Z): that page keeps its own
 *   discussion block as it was. It is drawn on the desktop full page only
 *   (objectstack#36150).
 * - objectstack#36225 — the side preview (the record drawn embedded, in a
 *   drawer or pane) has no icon and no panel, whatever the page was left
 *   with, and its 动态 stream draws no comment and no composer either: the
 *   comments are the full page's. The CONTROL is the full page, whose icon,
 *   panel and composer stay.
 */

import * as React from 'react';
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, within, act, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u-ada', name: 'Ada', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => vi.fn(),
}));
vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  }),
}));
vi.mock('./ActionParamDialog', () => ({ ActionParamDialog: () => null }));
vi.mock('./ActionResultDialog', () => ({ ActionResultDialog: () => null }));
vi.mock('./FlowRunner', () => ({ FlowRunner: () => null }));
vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));

// The permission grammar these mounts judge with, loaded before the first one.
import '@objectstack/formula/eval-permissions';
import { I18nProvider } from '@object-ui/i18n';
import { MetadataCtx } from '@object-ui/react';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { toast } from 'sonner';
import { RecordDetailView } from './RecordDetailView';
import { COMMENTS_PANEL_OPEN_KEY } from './recordCommentsPanel';
import { __clearRecordEditableCache } from '../../../plugin-detail/src/useRecordEditable';

const OBJECT_NAME = 'crm_case';
const NO_FEEDS = 'crm_note';
const WITH_FILES = 'crm_deal';
const RECORD_ID = 'case-41';
const THREAD = `${OBJECT_NAME}:${RECORD_ID}`;

const ADA_BODY = 'Ada: customer called back about the outage';
const GRACE_BODY = 'Grace: escalated to tier two';
const REPLY_BODY = 'Grace: tier two confirmed';

const ROWS = [
  { id: 'c-ada', thread_id: THREAD, author_id: 'u-ada', author_name: 'Ada', body: ADA_BODY, created_at: '2026-10-01T08:00:00.000Z' },
  { id: 'c-grace', thread_id: THREAD, author_id: 'u-grace', author_name: 'Grace', body: GRACE_BODY, created_at: '2026-10-01T09:00:00.000Z' },
  {
    id: 'c-reply',
    thread_id: THREAD,
    parent_id: 'c-ada',
    author_id: 'u-grace',
    author_name: 'Grace',
    body: REPLY_BODY,
    created_at: '2026-10-01T10:00:00.000Z',
  },
];

const FIELDS = { id: { type: 'text', label: 'Id' }, subject: { type: 'text', label: 'Subject' } };
const OBJECTS = [
  { name: OBJECT_NAME, label: 'Case', fields: FIELDS },
  { name: NO_FEEDS, label: 'Note', fields: FIELDS, enable: { feeds: false } },
  { name: WITH_FILES, label: 'Deal', fields: FIELDS, enable: { files: true } },
];

const AUTHORED_PAGE = {
  name: 'case_detail_page',
  type: 'record',
  object: OBJECT_NAME,
  regions: [
    {
      name: 'main',
      components: [{ type: 'page:header', properties: { title: '{subject}' } }, { type: 'record:discussion' }],
    },
  ],
};

function makeDataSource() {
  return {
    find: vi.fn(async (objectName: string) => {
      if (objectName === 'sys_comment') return { data: ROWS.map((r) => ({ ...r })) };
      return { data: [] };
    }),
    findOne: vi.fn(async (_o: string, id: string) => ({ id, subject: `Case ${id}` })),
    create: vi.fn(async (_o: string, data: any) => ({ id: 'c-new', ...data })),
    update: vi.fn(async (_o: string, id: string, patch: any) => ({ id, ...patch })),
    delete: vi.fn(async () => true),
  } as any;
}

function metadataFor(pages: unknown[]) {
  return {
    objects: OBJECTS,
    pages,
    loading: false,
    error: null,
    refresh: async () => {},
    invalidate: () => {},
    ensureType: async () => pages,
    getItem: async () => null,
    getItemsByType: (type: string) => (type === 'page' ? pages : type === 'object' ? OBJECTS : []),
    getTypeStatus: () => 'ready',
  } as any;
}

const FULL = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const PERMS = {
  authenticated: true,
  userId: 'u-ada',
  tenantId: null,
  positions: ['member'],
  hasAnyQueue: false,
  objectsUsingQueues: [],
  permissionSets: ['member'],
  objects: { [OBJECT_NAME]: FULL, [NO_FEEDS]: FULL, [WITH_FILES]: FULL, sys_comment: FULL },
  fields: {},
} as MePermissionsAuthenticatedResponse;

interface MountOptions {
  objectName?: string;
  pages?: unknown[];
  embedded?: boolean;
  /** The record route's query, `?comments=…` for the phone's comment page. */
  search?: string;
  dataSource?: ReturnType<typeof makeDataSource>;
}

/** The router's location now, for the phone's `?comments=` entries. */
function LocationProbe() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <span data-testid="location" data-search={location.search} data-pushed={String(!!(location.state as any)?.__commentsPushed)} />
      <button type="button" data-testid="follow-link" onClick={() => navigate('?attachment=a1&comments=c1')} />
      <button type="button" data-testid="browser-back" onClick={() => navigate(-1)} />
    </>
  );
}

async function mount({ objectName = OBJECT_NAME, pages = [], embedded = false, search = '', dataSource = makeDataSource() }: MountOptions = {}) {
  const rendered = render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MePermissionsProvider initialPermissions={PERMS}>
        <MemoryRouter initialEntries={[`/app/service/${objectName}/${RECORD_ID}${search}`]}>
          <LocationProbe />
          <MetadataCtx.Provider value={metadataFor(pages)}>
            <RecordDetailView
              dataSource={dataSource}
              objects={OBJECTS}
              onEdit={() => {}}
              objectNameOverride={objectName}
              recordIdOverride={RECORD_ID}
              embedded={embedded}
            />
          </MetadataCtx.Provider>
        </MemoryRouter>
      </MePermissionsProvider>
    </I18nProvider>,
  );
  await within(rendered.container).findByText(`Case ${RECORD_ID}`, undefined, { timeout: 4000 }).catch(() => undefined);
  await act(async () => {});
  return rendered;
}

const button = (root: HTMLElement) => root.querySelector('[data-comments-button]') as HTMLButtonElement | null;
const panel = (root: HTMLElement) => root.querySelector('[data-comments-panel]') as HTMLElement | null;
const placement = (root: HTMLElement) =>
  root.querySelector('[data-comments-placement]')?.getAttribute('data-comments-placement') ?? null;

function setWindowWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
  window.dispatchEvent(new Event('resize'));
}

beforeEach(() => {
  window.localStorage.clear();
  setWindowWidth(1440);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('the record comment panel (objectstack#36075)', () => {
  it('the default page header carries the icon with the number of top-level comments', async () => {
    const { container } = await mount();
    await waitFor(() => expect(button(container)).not.toBeNull());
    await waitFor(() => expect(button(container)!.querySelector('[data-comments-count]')).toHaveTextContent('2'));
    expect(button(container)).toHaveAttribute('aria-pressed', 'false');
    expect(panel(container)).toBeNull();
  });

  it('a press opens the panel beside the record from a 1280 window, the next press closes it', async () => {
    const { container } = await mount();
    await waitFor(() => expect(button(container)).not.toBeNull());
    fireEvent.click(button(container)!);
    expect(panel(container)).not.toBeNull();
    expect(placement(container)).toBe('beside');
    expect(button(container)).toHaveAttribute('aria-pressed', 'true');
    const p = within(panel(container)!);
    expect(await p.findByText(ADA_BODY)).toBeInTheDocument();
    expect(p.getByText(GRACE_BODY)).toBeInTheDocument();
    fireEvent.click(button(container)!);
    expect(panel(container)).toBeNull();
  });

  it('the panel draws over the record in a window under 1280', async () => {
    setWindowWidth(1100);
    const { container } = await mount();
    await waitFor(() => expect(button(container)).not.toBeNull());
    fireEvent.click(button(container)!);
    expect(placement(container)).toBe('over');
  });

  it('the panel is kept open in this browser for the next record opened', async () => {
    const first = await mount();
    await waitFor(() => expect(button(first.container)).not.toBeNull());
    fireEvent.click(button(first.container)!);
    cleanup();
    const second = await mount();
    await waitFor(() => expect(panel(second.container)).not.toBeNull());
  });

  it('the 动态 stream no longer draws the comments', async () => {
    const { container } = await mount();
    await waitFor(() => expect(button(container)).not.toBeNull());
    await act(async () => {});
    expect(within(container).queryByText(ADA_BODY)).toBeNull();
    fireEvent.click(button(container)!);
    expect(await within(panel(container)!).findByText(ADA_BODY)).toBeInTheDocument();
    // Exactly once on the page: in the panel.
    expect(within(container).getAllByText(ADA_BODY)).toHaveLength(1);
  });

  it("Delete in the panel goes through the page's confirm and says it went through (#36070's toast)", async () => {
    const { container } = await mount();
    await waitFor(() => expect(button(container)).not.toBeNull());
    fireEvent.click(button(container)!);
    const p = panel(container)!;
    await within(p).findByText(ADA_BODY);
    const own = Array.from(p.querySelectorAll('[data-comment-item]')).find((el) => el.textContent?.includes(ADA_BODY)) as HTMLElement;
    fireEvent.pointerDown(own.querySelector('[data-comment-action="more"]')!, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    fireEvent.click(await within(document.body).findByRole('menuitem', { name: 'Delete' }));
    const dialog = await within(document.body).findByRole('alertdialog');
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    });
    await waitFor(() => expect(within(panel(container)!).queryByText(ADA_BODY)).toBeNull());
    expect(toast.success).toHaveBeenCalledWith('Comment deleted');
  });

  it('no icon on an object with feeds off', async () => {
    const { container } = await mount({ objectName: NO_FEEDS });
    await act(async () => {});
    expect(button(container)).toBeNull();
  });

  it('no icon on a hand-written page, which keeps its own discussion block', async () => {
    // objectstack#36150 — the full page: an authored page is drawn there only.
    const { container } = await mount({ pages: [AUTHORED_PAGE] });
    expect(await within(container).findByText(ADA_BODY)).toBeInTheDocument();
    expect(button(container)).toBeNull();
    expect(panel(container)).toBeNull();
  });

  it('a comment written in the panel is posted on the record (objectstack#36225 CONTROL: the full page keeps the panel)', async () => {
    const dataSource = makeDataSource();
    const { container } = await mount({ dataSource });
    await waitFor(() => expect(button(container)).not.toBeNull());
    fireEvent.click(button(container)!);
    const box = within(panel(container)!.querySelector('[data-comments-composer]') as HTMLElement).getByRole('textbox');
    fireEvent.change(box, { target: { value: 'Ada: written on the full page' } });
    await act(async () => {
      fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true });
    });
    await waitFor(() =>
      expect(dataSource.create).toHaveBeenCalledWith(
        'sys_comment',
        expect.objectContaining({ thread_id: THREAD, body: 'Ada: written on the full page' }),
        expect.anything(),
      ),
    );
    expect(await within(panel(container)!).findByText('Ada: written on the full page')).toBeInTheDocument();
  });
});

/**
 * objectstack#36225 — the side preview: a record drawn embedded (the list's
 * drawer or pane, a record page's drawer) shows no comments at all. To read
 * or write one, the reader opens the full page.
 */
describe('the side preview has no comments (objectstack#36225)', () => {
  it('no icon and no panel, though the page was left with the panel open', async () => {
    const page = await mount();
    await waitFor(() => expect(button(page.container)).not.toBeNull());
    fireEvent.click(button(page.container)!);
    expect(panel(page.container)).not.toBeNull();
    cleanup();
    const preview = await mount({ embedded: true });
    await act(async () => {});
    expect(within(preview.container).getByText(`Case ${RECORD_ID}`)).toBeInTheDocument();
    expect(button(preview.container)).toBeNull();
    expect(panel(preview.container)).toBeNull();
    expect(document.querySelector('[data-comments-button]')).toBeNull();
    expect(document.querySelector('[data-comments-panel]')).toBeNull();
  });

  it('its 动态 stream draws no comment and no composer', async () => {
    const preview = await mount({ embedded: true });
    const activityTab = await within(preview.container).findByRole('tab', { name: /^Activity/ });
    fireEvent.mouseDown(activityTab, { button: 0 });
    fireEvent.click(activityTab);
    await act(async () => {});
    expect(activityTab).toHaveAttribute('aria-selected', 'true');
    expect(within(preview.container).queryByText(ADA_BODY)).toBeNull();
    expect(within(preview.container).queryByText(GRACE_BODY)).toBeNull();
    expect(preview.container.querySelector('[data-comments-composer]')).toBeNull();
    expect(within(preview.container).queryByRole('textbox')).toBeNull();
    expect(button(preview.container)).toBeNull();
  });

  it('a hand-written page’s object: the preview draws the standard page, with no icon (objectstack#36150)', async () => {
    // The reader left the full page's panel open.
    window.localStorage.setItem(COMMENTS_PANEL_OPEN_KEY, 'open');
    const { container } = await mount({ pages: [AUTHORED_PAGE], embedded: true });
    // The standard page is laid out (its tab row is drawn) before anything is asked of it.
    await within(container).findByRole('tab', { name: /^Activity/ });
    await act(async () => {});
    expect(within(container).getByText(`Case ${RECORD_ID}`)).toBeInTheDocument();
    expect(button(container)).toBeNull();
    expect(panel(container)).toBeNull();
    expect(within(container).queryByText(ADA_BODY)).toBeNull();
  });
});

/**
 * objectstack#36076 — the phone's comment page, through the REAL
 * `RecordDetailView` at 375 wide:
 *
 * - The icon is in the phone's top bar with the number of threads; a press
 *   pushes `?comments=` and draws the page over the record, which stays
 *   mounted under it.
 * - The list shows top-level comments only; a tap pushes the thread
 *   (`?comments=<id>`), which shows the comment and its reply. 「‹」 pops back
 *   to the list, then to the record, and the focus returns to the icon.
 * - A link or a reload straight to a thread: 「‹」 replaces the URL one level up.
 * - The 动态 tab keeps the system entries alone, as on the desktop.
 * - No icon on an object with feeds off.
 */
describe("the phone's comment page (objectstack#36076)", () => {
  beforeEach(() => setWindowWidth(375));

  const page = () => document.querySelector('[data-comments-page]') as HTMLElement | null;
  const search = () => document.querySelector('[data-testid="location"]')!.getAttribute('data-search');

  it('the top bar carries the icon with the thread count; a press pushes the page over the record', async () => {
    const { container } = await mount();
    await waitFor(() => expect(button(container)).not.toBeNull());
    expect(button(container)!.closest('[data-record-top-bar]')).not.toBeNull();
    await waitFor(() => expect(button(container)!.querySelector('[data-comments-count]')).toHaveTextContent('2'));
    expect(panel(container)).toBeNull();
    fireEvent.click(button(container)!);
    await waitFor(() => expect(page()).toHaveAttribute('data-comments-page', 'list'));
    expect(search()).toBe('?comments=');
    expect(document.querySelector('[data-testid="location"]')).toHaveAttribute('data-pushed', 'true');
    const list = within(page()!);
    expect(await list.findByText(ADA_BODY)).toBeInTheDocument();
    expect(list.getByText(GRACE_BODY)).toBeInTheDocument();
    expect(list.queryByText(REPLY_BODY)).toBeNull();
    expect(list.getByRole('button', { name: /1 reply/ })).toBeInTheDocument();
    // The record is still there, under the page.
    expect(within(container).getAllByText(`Case ${RECORD_ID}`).length).toBeGreaterThan(0);
  });

  it('a tap opens the thread; 「‹」 goes back to the list, then to the record, focus on the icon', async () => {
    const { container } = await mount();
    await waitFor(() => expect(button(container)).not.toBeNull());
    fireEvent.click(button(container)!);
    fireEvent.click(await within(page()!).findByText(ADA_BODY));
    await waitFor(() => expect(page()).toHaveAttribute('data-comments-page', 'thread'));
    expect(search()).toBe('?comments=c-ada');
    expect(within(page()!).getByText(REPLY_BODY)).toBeInTheDocument();
    fireEvent.click(page()!.querySelector('[data-comments-page-back]')!);
    await waitFor(() => expect(page()).toHaveAttribute('data-comments-page', 'list'));
    expect(search()).toBe('?comments=');
    fireEvent.click(page()!.querySelector('[data-comments-page-back]')!);
    await waitFor(() => expect(page()).toBeNull());
    expect(search()).toBe('');
    await waitFor(() => expect(document.activeElement).toBe(button(container)));
  });

  it('a link straight to a thread: 「‹」 replaces the URL one level up', async () => {
    await mount({ search: '?comments=c-ada' });
    await waitFor(() => expect(page()).toHaveAttribute('data-comments-page', 'thread'));
    fireEvent.click(page()!.querySelector('[data-comments-page-back]')!);
    await waitFor(() => expect(page()).toHaveAttribute('data-comments-page', 'list'));
    expect(search()).toBe('?comments=');
    fireEvent.click(page()!.querySelector('[data-comments-page-back]')!);
    await waitFor(() => expect(page()).toBeNull());
    expect(search()).toBe('');
  });

  it('the 动态 tab keeps the system entries alone', async () => {
    const { container } = await mount({ search: '?tab=activity' });
    await waitFor(() => expect(button(container)).not.toBeNull());
    await act(async () => {});
    expect(within(container).queryByText(ADA_BODY)).toBeNull();
    expect(within(container).queryByText('Ctrl+Enter', { exact: false })).toBeNull();
  });

  it("a moderator's first long press on another's comment: the sheet gains Edit when the late answer lands", async () => {
    __clearRecordEditableCache();
    // The record's update is answered at once (the viewer moderates); the row
    // floor's answer for a comment the viewer did not write comes later.
    let answerFloor!: () => void;
    const floor = new Promise<void>((resolve) => {
      answerFloor = resolve;
    });
    const explained: string[] = [];
    const allow = () =>
      new Response(JSON.stringify({ allowed: true, record: { visible: true } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (String(url).endsWith('/security/explain')) {
          const body = JSON.parse(String(init?.body ?? '{}'));
          explained.push(body.object);
          if (body.object === 'sys_comment') await floor;
          return allow();
        }
        return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      }),
    );
    try {
      await mount({ search: '?comments=' });
      await waitFor(() => expect(page()).toHaveAttribute('data-comments-page', 'list'));
      const grace = (await within(page()!).findByText(GRACE_BODY)).closest('[data-comment-id]') as HTMLElement;
      // Opening the page asks nothing about other people's comments.
      await act(async () => {});
      expect(explained).not.toContain('sys_comment');
      vi.useFakeTimers();
      fireEvent.pointerDown(grace, { pointerType: 'touch', button: 0, clientX: 10, clientY: 10 });
      act(() => {
        vi.advanceTimersByTime(600);
      });
      fireEvent.pointerUp(grace, { pointerType: 'touch' });
      vi.useRealTimers();
      // The press asked; the hold opened before the answer.
      expect(explained).toContain('sys_comment');
      const sheet = () => document.querySelector('[data-comment-action-sheet]') as HTMLElement | null;
      const rows = () =>
        Array.from(sheet()?.querySelectorAll('[data-comment-action]') ?? []).map((row) => row.getAttribute('data-comment-action'));
      await waitFor(() => expect(rows()).toEqual(['delete']));
      await act(async () => {
        answerFloor();
      });
      await waitFor(() => expect(rows()).toEqual(['edit', 'delete']));
    } finally {
      vi.useRealTimers();
      __clearRecordEditableCache();
    }
  });

  it('no icon on an object with feeds off', async () => {
    const { container } = await mount({ objectName: NO_FEEDS });
    await act(async () => {});
    expect(button(container)).toBeNull();
  });
});

/**
 * objectstack#36410 — a comment notice's link (`/{object}/{id}?comments=
 * {thread}&comment={reply}`, written by plugin-audit) opens the record with
 * its comments at that comment, with no further click:
 *
 * - Desktop: the panel opens at the thread, whatever this browser last chose
 *   (and the choice is left as it was); the thread's replies are open, the
 *   reply is marked and the list is scrolled to it. ✕ drops the link's
 *   params, so the panel stays closed. CONTROL: an empty `?comments=` on the
 *   desktop opens nothing.
 * - Phone: the page opens at the thread, scrolled to the reply, marked; 「‹」
 *   drops the reply with the thread.
 *
 * jsdom lays nothing out, so the list and the reply are given a box: the
 * list 400 px tall at y=100, the reply 40 px tall at y=700. Centred, the list
 * scrolls 700 - 100 - (400 - 40) / 2 = 420.
 */
function layOut(listSelector: string, commentId: string): () => void {
  const box = (top: number, height: number) =>
    ({ top, height, bottom: top + height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
  const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.matches(listSelector)) return box(100, 400);
    if (this.getAttribute('data-comment-id') === commentId) return box(700, 40);
    return box(0, 0);
  });
  const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.matches(listSelector) ? 400 : 0;
  });
  return () => {
    rect.mockRestore();
    height.mockRestore();
  };
}

describe('a comment notice opens the comments at its comment (objectstack#36410)', () => {
  const search = () => document.querySelector('[data-testid="location"]')!.getAttribute('data-search');
  const target = () => document.querySelector('[data-comment-target="true"]') as HTMLElement | null;

  it('desktop: the panel opens at the thread, its replies open, scrolled to the reply, the stored choice untouched', async () => {
    const restore = layOut('[data-comments-panel] [data-comments-list]', 'c-reply');
    try {
      const { container } = await mount({ search: '?comments=c-ada&comment=c-reply' });
      await waitFor(() => expect(panel(container)).not.toBeNull());
      const p = within(panel(container)!);
      expect(await p.findByText(REPLY_BODY)).toBeInTheDocument();
      expect(target()).toHaveAttribute('data-comment-id', 'c-reply');
      await waitFor(() => expect(panel(container)!.querySelector<HTMLElement>('[data-comments-list]')!.scrollTop).toBe(420));
      expect(button(container)).toHaveAttribute('aria-pressed', 'true');
      expect(window.localStorage.getItem(COMMENTS_PANEL_OPEN_KEY)).toBeNull();
    } finally {
      restore();
    }
  });

  it('desktop: ✕ on a panel a link opened drops the link and the panel stays closed', async () => {
    const { container } = await mount({ search: '?comments=c-ada&comment=c-reply' });
    await waitFor(() => expect(panel(container)).not.toBeNull());
    fireEvent.click(panel(container)!.querySelector('[data-comments-panel-close]')!);
    await waitFor(() => expect(panel(container)).toBeNull());
    expect(search()).toBe('');
  });

  it("a link to one of the record's files: the attachments tab, and neither of the record's own comment surfaces (objectstack#46129)", async () => {
    const { container } = await mount({ objectName: WITH_FILES, search: '?attachment=a1&comments=c-ada' });
    expect(await within(container).findByRole('tab', { name: /Attachments/, selected: true })).toBeInTheDocument();
    expect(panel(container)).toBeNull();
    fireEvent.click(button(container)!);
    await waitFor(() => expect(panel(container)).not.toBeNull());
    expect(panel(container)!.querySelector('[data-comment-target="true"]')).toBeNull();
    expect(search()).toBe('?attachment=a1&comments=c-ada');
  });

  it('a page of two strips: a link followed on the open record opens the attachments tab, Back returns; a tab picked moves its own strip alone (objectstack#46129)', async () => {
    const strip = (id: string, items: Array<[string, string]>) => ({
      type: 'page:tabs',
      id,
      properties: { items: items.map(([label, value]) => ({ label, value, children: [] })) },
    });
    const page = {
      ...AUTHORED_PAGE,
      name: 'deal_detail_page',
      object: WITH_FILES,
      regions: [{
        name: 'main',
        components: [
          strip('one', [['First', 'first'], ['Second', 'second'], ['Attachments', 'attachments']]),
          strip('two', [['Alpha', 'first'], ['Beta', 'second']]),
        ],
      }],
    };
    const { container } = await mount({ objectName: WITH_FILES, pages: [page] });
    const tabs = within(container);
    const selected = () => tabs.getAllByRole('tab', { selected: true }).map((tab) => tab.textContent);
    await waitFor(() => expect(selected()).toEqual(['First', 'Alpha']));
    fireEvent.mouseDown(tabs.getByRole('tab', { name: 'Second' }), { button: 0 });
    await waitFor(() => expect(search()).toBe('?tab=second'));
    expect(selected()).toEqual(['Second', 'Alpha']);
    fireEvent.click(tabs.getByTestId('follow-link'));
    await waitFor(() => expect(selected()[0]).toBe('Attachments'));
    fireEvent.click(tabs.getByTestId('browser-back'));
    await waitFor(() => expect(selected()[0]).toBe('Second'));
    expect(search()).toBe('?tab=second');
  });

  it('desktop CONTROL: an empty ?comments= opens nothing', async () => {
    const { container } = await mount({ search: '?comments=' });
    await waitFor(() => expect(button(container)).not.toBeNull());
    await act(async () => {});
    expect(panel(container)).toBeNull();
  });

  it("phone: the page opens at the thread, scrolled to the reply, marked; 「‹」 drops the reply with the thread", async () => {
    setWindowWidth(375);
    const restore = layOut('[data-comments-thread]', 'c-reply');
    try {
      await mount({ search: '?comments=c-ada&comment=c-reply' });
      const page = () => document.querySelector('[data-comments-page]') as HTMLElement | null;
      await waitFor(() => expect(page()).toHaveAttribute('data-comments-page', 'thread'));
      expect(target()).toHaveAttribute('data-comment-id', 'c-reply');
      await waitFor(() => expect(page()!.querySelector<HTMLElement>('[data-comments-thread]')!.scrollTop).toBe(420));
      fireEvent.click(page()!.querySelector('[data-comments-page-back]')!);
      await waitFor(() => expect(page()).toHaveAttribute('data-comments-page', 'list'));
      expect(search()).toBe('?comments=');
    } finally {
      restore();
    }
  });
});
