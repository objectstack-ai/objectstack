/**
 * objectstack#42428 — a record opened from a list draws the row the list showed
 * (its title and the fields it carries) before the record's own read answers,
 * marked provisional; the read's answer replaces it. Mounted over the REAL page
 * and the REAL adapter, with the record read HELD on the wire, so what is drawn
 * before the answer is measured, not assumed.
 */
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', image: null }, activeOrganization: null }),
}));
vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(), error: vi.fn(), info: vi.fn(),
    warning: vi.fn(), loading: vi.fn(), dismiss: vi.fn(),
  }),
}));

import { MetadataCtx } from '@object-ui/react';
import { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { __clearRecordEditableCache } from '../../../plugin-detail/src/useRecordEditable';
import { __resetRecordApprovalsStore } from '../hooks/useRecordApprovals';
import { RecordDetailView } from './RecordDetailView';
import { RECORD_LIST_ROW_STATE } from './recordListRowState';
// The loader's `import()` target, paid at collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';

const BASE = 'http://test.local';
const OBJECT = 'os_42428_deal';
const REC = 'rec-42428';
const REQUEST_ID = 'req-42428';

const objectDef = {
  name: OBJECT,
  label: 'Deal',
  managedBy: 'platform',
  fields: {
    id: { label: 'Id', type: 'text' },
    title: { label: 'Title', type: 'text' },
    stage: { label: 'Stage', type: 'text' },
    account: { label: 'Account', type: 'lookup', reference: 'os_42428_account' },
    owner: { label: 'Owner', type: 'lookup', reference: 'sys_user' },
    // Expanded by the page, drawn by no section — HotCRM's audit relations.
    // It is what makes the body's own read a DIFFERENT URL from the page's,
    // as measured; with equal lists the adapter's in-flight sharing would
    // fold the two into one and hide the body's read.
    created_by: { label: 'Created by', type: 'lookup', reference: 'sys_user' },
  },
};

const RECORD = { id: REC, title: 'Lattice renewal', stage: 'prospecting', account: 'a1', owner: 'u1', created_by: 'u1' };

/** One pending, record-locking request, as `listRequests` sends it. */
const PENDING = {
  id: REQUEST_ID,
  process_name: 'flow:deal_approval',
  object_name: OBJECT,
  record_id: REC,
  status: 'pending',
  lock_record: true,
  submitter_id: 'u1',
  submitted_at: '2026-10-16T10:00:00Z',
  process_label: 'Large Deal Approval',
  step_label: 'Manager Review',
  pending_approvers: ['u2'],
};

/**
 * An authored record page: its header and its details body.
 */
const RECORD_PAGE = {
  name: 'os_42428_deal_detail',
  label: 'Deal',
  type: 'record',
  object: OBJECT,
  kind: 'full',
  template: 'default',
  isDefault: true,
  regions: [{
    name: 'main',
    width: 'full',
    components: [
      { type: 'page:header', properties: {} },
      {
        type: 'record:details',
        properties: {
          sections: [{ name: 'overview', label: 'Overview', columns: 2, fields: ['title', 'stage', 'account', 'owner'] }],
        },
      },
    ],
  }],
};

interface Held {
  method: string;
  path: string;
  body?: any;
  released: boolean;
  release: () => void;
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

const APPROVALS_LIST = `/api/v1/approvals/requests?object=${OBJECT}&recordId=${REC}`;
const APPROVAL_SINGLE = `/api/v1/approvals/requests/${REQUEST_ID}`;
const PAGE = `/api/v1/data/${OBJECT}/${REC}/page`;
/** Either of the open's page requests (objectstack#41788: the first paint's, then its follow-up). */
const isPageRequest = (h: Held) => h.method === 'POST' && h.path === PAGE;
/** objectstack#41788 — the follow-up: it carries the approvals, and the page draws no record off it. */
const isFollowUp = (h: Held) => isPageRequest(h) && h.body?.approvals === true;
/** The first paint's page request: the one whose record the page draws. */
const isPageRead = (h: Held) => isPageRequest(h) && !isFollowUp(h);
/** Every read of the record: the open's payload, the `populate` read, or `GET /data/OBJ/ID`. */
const isRecordRead = (h: Held) => isPageRead(h) || (h.method === 'GET' && h.path.startsWith(`/api/v1/data/${OBJECT}`));
const isApprovalsRead = (h: Held) => h.path === APPROVALS_LIST;
const isActivityRead = (h: Held) => h.method === 'GET' && h.path.startsWith('/api/v1/data/sys_activity');
/** The relations a record read asked the server to expand, sorted. */
const expansionOf = (h: Held) =>
  (isPageRead(h)
    ? [...(h.body?.expand ?? [])]
    : (new URLSearchParams(h.path.slice(h.path.indexOf('?') + 1)).get('populate') ?? '').split(',').filter(Boolean)
  ).sort();

function answerFor(h: Held): unknown {
  if (isPageRequest(h)) {
    return {
      success: true,
      data: {
        object: OBJECT,
        id: REC,
        record: RECORD,
        related: [],
        explain: Object.fromEntries((h.body?.explain ?? []).map((op: string) => [op, { allowed: true, record: { recordId: REC, visible: true } }])),
        // The pending row comes enriched by its single read, as the route folds it.
        approvals: { requests: [{ ...PENDING, viewer: { can_act: false, is_submitter: true } }], lock: { locked: true } },
      },
    };
  }
  if (h.path.endsWith('/security/explain')) return { allowed: true, record: { recordId: REC, visible: true } };
  if (h.path === APPROVALS_LIST) return { data: [PENDING] };
  if (h.path === APPROVAL_SINGLE) return { ...PENDING, viewer: { can_act: false, is_submitter: true } };
  if (h.path === `${APPROVAL_SINGLE}/actions`) return { data: [] };
  if (h.path.startsWith(`/api/v1/data/${OBJECT}/${REC}`)) return { success: true, data: { object: OBJECT, id: REC, record: RECORD } };
  if (h.path.startsWith(`/api/v1/data/${OBJECT}?`)) return { success: true, data: { records: [RECORD], total: 1 } };
  if (h.path.startsWith('/api/v1/data/')) return { success: true, data: { records: [], total: 0 } };
  return { success: true, data: [] };
}

function heldTransport() {
  const held: Held[] = [];
  const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET')).toUpperCase();
    const path = decodeURIComponent(url.replace(BASE, ''));
    if (path.endsWith('/api/v1/discovery')) {
      return Promise.resolve(json({ success: true, data: { capabilities: {}, routes: {} } }));
    }
    return new Promise<Response>((resolve) => {
      const h: Held = {
        method,
        path,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
        released: false,
        release: () => {
          if (h.released) return;
          h.released = true;
          resolve(json(answerFor(h)));
        },
      };
      held.push(h);
    });
  });
  return { fetch, held };
}

async function releaseWhere(held: Held[], pred: (h: Held) => boolean) {
  await act(async () => {
    for (const h of held) if (!h.released && pred(h)) h.release();
    await new Promise((r) => setTimeout(r, 0));
  });
}

async function idle() {
  await act(async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  });
}

/** Answer everything, and anything that sets off, until the page asks for nothing more. */
async function drain(held: Held[]) {
  for (let round = 0; round < 10 && held.some((h) => !h.released); round++) {
    await releaseWhere(held, () => true);
    await idle();
  }
  expect(held.filter((h) => !h.released)).toEqual([]);
}

/** Mount the real record page under StrictMode, as the console's `main.tsx` does. */
async function openRecordPage(routeState: unknown, page: unknown = RECORD_PAGE) {
  const { fetch, held } = heldTransport();
  vi.stubGlobal('fetch', fetch);
  const ds = new ObjectStackAdapter({ baseUrl: BASE, fetch, autoReconnect: false });
  await ds.connect();
  (ds as unknown as { getObjectSchema: () => Promise<unknown> }).getObjectSchema = async () => objectDef;

  let objects: unknown[] = [objectDef];
  const pages = [page];
  const tree = () => {
    const metadata = {
      objects, pages, loading: false, error: null,
      refresh: async () => {}, invalidate: () => {},
      ensureType: async () => pages, getItem: async () => null,
      getItemsByType: () => pages,
    } as never;
    return (
      <React.StrictMode>
        <MemoryRouter initialEntries={[{ pathname: `/apps/demo/${OBJECT}/record/${REC}`, state: routeState }]}>
          <MetadataCtx.Provider value={metadata}>
            <RecordDetailView
              dataSource={ds as never}
              objects={objects as never}
              onEdit={() => {}}
              objectNameOverride={OBJECT}
              recordIdOverride={REC}
            />
          </MetadataCtx.Provider>
        </MemoryRouter>
      </React.StrictMode>
    );
  };
  const { rerender } = render(tree());
  const show = async (next: { objects?: unknown[] }) => {
    if (next.objects) objects = next.objects;
    await act(async () => {
      rerender(tree());
    });
    await drain(held);
  };

  // The page's own record read is on the wire; answer every OTHER read (its
  // metadata, its side reads) so the page draws everything but the record.
  await waitFor(() => expect(held.some(isPageRead)).toBe(true));
  for (let round = 0; round < 6; round++) {
    await releaseWhere(held, (h) => !isPageRequest(h));
    await idle();
  }
  return { held, show };
}


beforeEach(() => {
  cleanup();
  __clearRecordEditableCache();
  __resetRecordApprovalsStore();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  __resetRecordApprovalsStore();
});

/** The row a list showed: the title and the stage, as the list loaded them, nothing else. */
const LIST_ROW = { id: REC, title: 'Lattice renewal (list)', stage: 'qualification' };
const fromList = (row: unknown = LIST_ROW, object = OBJECT, id = REC) => ({
  from: { pathname: `/apps/demo/${OBJECT}`, label: 'All deals' },
  [RECORD_LIST_ROW_STATE]: { object, id, row },
});

describe('a record opened from a list draws the list row until its read answers (#42428)', () => {
  it('draws the row\'s title and fields while the read is out, marked provisional; the answer replaces them', async () => {
    const { held } = await openRecordPage(fromList());
    // The read is still on the wire.
    expect(held.filter(isPageRead).every((h) => !h.released)).toBe(true);
    expect((await screen.findAllByText(LIST_ROW.title)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(LIST_ROW.stage).length).toBeGreaterThan(0);
    expect(document.querySelector('[data-record-provisional]')).not.toBeNull();
    // The top bar shows the header's name for the record (it is the route's).
    const barTitle = document.querySelector('[data-record-bar-title]');
    expect(barTitle?.textContent).toContain(LIST_ROW.title);
    expect(barTitle?.hasAttribute('hidden')).toBe(false);
    // A field the row does not carry is loading, not empty.
    expect(document.querySelectorAll('[data-detail-field-pending]').length).toBeGreaterThan(0);

    await drain(held);
    await waitFor(() => expect(screen.getAllByText(RECORD.stage).length).toBeGreaterThan(0));
    expect(screen.queryAllByText(LIST_ROW.title)).toHaveLength(0);
    expect(screen.queryAllByText(LIST_ROW.stage)).toHaveLength(0);
    expect(document.querySelector('[data-record-provisional]')).toBeNull();
    expect(document.querySelectorAll('[data-detail-field-pending]')).toHaveLength(0);
    // Still one first-paint read: the row costs no request.
    expect(held.filter(isPageRead)).toHaveLength(1);
  });

  it('a row carried for another record or another object is not drawn', async () => {
    for (const state of [fromList(LIST_ROW, OBJECT, 'rec-other'), fromList(LIST_ROW, 'os_other_object', REC)]) {
      const { held } = await openRecordPage(state);
      expect(screen.queryAllByText(LIST_ROW.title)).toHaveLength(0);
      expect(document.querySelector('[data-record-provisional]')).toBeNull();
      await drain(held);
      cleanup();
      vi.unstubAllGlobals();
    }
  });

  it('CONTROL: opened with no row, the page waits for its read as before', async () => {
    const { held } = await openRecordPage({ from: { pathname: `/apps/demo/${OBJECT}`, label: 'All deals' } });
    expect(screen.queryAllByText(RECORD.stage)).toHaveLength(0);
    expect(document.querySelector('[data-record-provisional]')).toBeNull();
    await drain(held);
    await waitFor(() => expect(screen.getAllByText(RECORD.stage).length).toBeGreaterThan(0));
  });
});
