/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#28470 — a record open is ONE request: the record's streams and
 * the related rows' names ride in the page payload.
 *
 * Measured on main before this change (the console over `examples/app-crm`,
 * a production build): opening a contact sent the page payload, then the
 * discussion (`sys_comment`), the activity (`sys_activity`), the mention list
 * (`sys_user?top=50`) and one `?top=1` name read per object the related rows
 * point at — the related list's name fallback resolving the payload's bare
 * ids, the parent's own id among them.
 *
 * Pinned here, through the real adapter under StrictMode: one page request and
 * no `sys_comment`, `sys_comment_reaction`, `sys_activity`, `sys_attachment`,
 * `sys_user?top=50` or `?top=1` read; the feed, the attachments and the badge
 * draw the payload's parts; the mention list is read on the composer's first
 * focus; a refused part draws its refusal and is not read again. The ablations
 * show the detectors see each retired read when its part is not taken.
 */
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act, fireEvent } from '@testing-library/react';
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
import { RelatedCountStore } from '@object-ui/components';
import { announceActionWrite } from '@object-ui/core';
import { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { __clearRecordEditableCache } from '../../../plugin-detail/src/useRecordEditable';
import { __resetRecordApprovalsStore } from '../hooks/useRecordApprovals';
import { RecordDetailView } from './RecordDetailView';
// The loader's `import()` target, paid at collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';
import { recordAttachmentsCountField } from './recordPagePayload';
// The `record:attachments` block the synthesized page places for `enable.files`
// (registered by the package entry, which this file does not import).
import './record-attachments-renderer';

const BASE = 'http://test.local';
const OBJECT = 'os_28470_contact';
const CHILD = 'os_28470_task';

const contactDef = {
  name: OBJECT,
  label: 'Contact',
  enable: { files: true },
  fields: {
    id: { label: 'Id', type: 'text' },
    name: { label: 'Name', type: 'text' },
    account: { label: 'Account', type: 'lookup', reference: 'os_28470_account' },
  },
};
const accountDef = { name: 'os_28470_account', label: 'Account', fields: { id: { label: 'Id', type: 'text' }, name: { label: 'Name', type: 'text' } } };
const childDef = {
  name: CHILD,
  label: 'Task',
  fields: {
    id: { label: 'Id', type: 'text' },
    name: { label: 'Name', type: 'text' },
    contact: { label: 'Contact', type: 'lookup', reference: OBJECT },
    owner: { label: 'Owner', type: 'lookup', reference: 'sys_user' },
  },
};
const ALL = [contactDef, accountDef, childDef];

const COMMENT = { id: 'cm1', thread_id: `${OBJECT}:c1`, author_id: 'u2', author_name: 'Grace', body: 'hello from the payload', created_at: '2026-10-01T10:00:00.000Z' };
const ACTIVITY = { id: 'ac1', type: 'created', object_name: OBJECT, record_id: 'c1', actor_name: 'Grace', summary: 'created the contact', timestamp: '2026-09-30T10:00:00.000Z' };
const ATTACHMENT = { id: 'f1', parent_object: OBJECT, parent_id: 'c1', file_id: 'file-1', file_name: 'contract.pdf', created_at: '2026-10-02T10:00:00.000Z' };

interface Answers {
  activity?: unknown;
  comments?: Array<typeof COMMENT>;
  attachments?: Array<typeof ATTACHMENT>;
  recordName?: string;
}

interface Held { method: string; path: string; body: any; released: boolean; release: () => void }

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

function pageAnswer(id: string, body: any, answers: Answers) {
  return {
    success: true,
    data: {
      object: OBJECT,
      id,
      record: { id, name: answers.recordName ?? `Contact ${id}`, account: 'a1' },
      related: (body.related ?? []).map((r: any) => ({
        object: r.object,
        field: r.field,
        total: 2,
        records: [0, 1].slice(0, r.top).map((i) => ({
          id: `t${i}`,
          name: `Task ${i}`,
          contact: id,
          owner: r.expand?.includes('owner') ? { id: 'u9', name: 'Una Owner' } : 'u9',
        })),
      })),
      ...(body.fieldAccess ? { fieldAccess: { object: OBJECT, recordId: id, readable: ['name', 'account'], editable: ['name'], writable: true } } : {}),
      ...(body.explain ? { explain: Object.fromEntries(body.explain.map((op: string) => [op, { allowed: true, record: { recordId: id, visible: true } }])) } : {}),
      ...(body.approvals ? { approvals: { requests: [], lock: { locked: false } } } : {}),
      ...(body.discussion ? { discussion: { comments: answers.comments ?? [COMMENT], reactions: { records: [] } } } : {}),
      ...(body.activity ? { activity: answers.activity ?? { total: 1, records: [ACTIVITY] } } : {}),
      ...(body.attachments ? { attachments: answers.attachments ? { total: answers.attachments.length, records: answers.attachments } : { total: 3, records: [ATTACHMENT] } } : {}),
    },
  };
}

function answerFor(h: Held, answers: Answers): unknown {
  const meta = /\/api\/v1\/meta\/object\/([^/?]+)/.exec(h.path);
  if (meta) return { success: true, data: ALL.find((o) => o.name === meta[1]) ?? null };
  const page = /\/api\/v1\/data\/[^/?]+\/([^/?]+)\/page$/.exec(h.path);
  if (page) return pageAnswer(page[1], h.body, answers);
  const one = new RegExp(`/api/v1/data/${OBJECT}\\?.*\\["id","=","([^"]+)"\\]`).exec(h.path);
  if (one) return { success: true, data: { records: [{ id: one[1], name: `Contact ${one[1]}`, account: 'a1' }], total: 1 } };
  if (h.path.startsWith('/api/v1/data/sys_user?')) return { success: true, data: { records: [{ id: 'u9', name: 'Una Owner' }], total: 1 } };
  if (h.path.startsWith('/api/v1/data/sys_attachment?') && answers.attachments) {
    return { success: true, data: { records: answers.attachments, total: answers.attachments.length } };
  }
  return { success: true, data: { records: [], total: 0 } };
}

function heldTransport(answers: Answers) {
  const held: Held[] = [];
  const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const path = decodeURIComponent(url.replace(BASE, ''));
    if (path.endsWith('/api/v1/discovery')) return Promise.resolve(json({ success: true, data: { capabilities: {}, routes: {} } }));
    return new Promise<Response>((resolve) => {
      const h: Held = {
        method, path,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
        released: false,
        release: () => { if (h.released) return; h.released = true; resolve(json(answerFor(h, answers))); },
      };
      held.push(h);
    });
  });
  return { fetch, held };
}

async function idle() {
  await act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); });
}
async function settle(held: Held[]) {
  await idle();
  for (let round = 0; round < 12; round++) {
    const pending = held.filter((h) => !h.released);
    if (pending.length === 0) return;
    await act(async () => { for (const h of pending) h.release(); await new Promise((r) => setTimeout(r, 0)); });
    await idle();
  }
}

const isMeta = (h: Held) => h.path.startsWith('/api/v1/meta/');
const isPage = (h: Held) => h.method === 'POST' && /\/api\/v1\/data\/[^/?]+\/[^/?]+\/page$/.test(h.path);
const readsOf = (held: Held[], object: string) => held.filter((h) => h.method === 'GET' && h.path.startsWith(`/api/v1/data/${object}?`));
/** The retired stream reads, by object. */
const STREAMS = ['sys_comment', 'sys_comment_reaction', 'sys_activity', 'sys_attachment'];
const streamReads = (held: Held[]) => STREAMS.flatMap((o) => readsOf(held, o).map(() => o));
const mentionReads = (held: Held[]) => readsOf(held, 'sys_user').filter((h) => /[?&]\$?top=50\b/.test(h.path));
const nameProbes = (held: Held[]) => held.filter((h) => h.method === 'GET' && /[?&]\$?top=1\b/.test(h.path));

beforeEach(() => {
  cleanup();
  __clearRecordEditableCache();
  __resetRecordApprovalsStore();
  RelatedCountStore._reset();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  window.localStorage.clear();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.localStorage.clear(); });

/** objectstack#36075 — the record's comments are drawn in the comment panel, opened from the header's icon. */
async function openComments(container: HTMLElement, held: Held[]) {
  const button = container.querySelector('[data-comments-button]') as HTMLElement | null;
  expect(button, 'the header offers the comments icon').not.toBeNull();
  await act(async () => { fireEvent.click(button!); });
  await settle(held);
  return container.querySelector('[data-comments-panel]') as HTMLElement;
}

async function boot(answers: Answers = {}) {
  const { fetch, held } = heldTransport(answers);
  vi.stubGlobal('fetch', fetch);
  const ds = new ObjectStackAdapter({ baseUrl: BASE, fetch, autoReconnect: false });
  await ds.connect();
  const metadata = {
    objects: ALL, pages: [], loading: false, error: null,
    refresh: async () => {}, invalidate: () => {},
    ensureType: async () => [], getItem: async () => null, getItemsByType: () => [],
  } as never;
  const open = () => render(
    <React.StrictMode>
      <MemoryRouter initialEntries={[`/apps/demo/${OBJECT}/record/c1`]}>
        <MetadataCtx.Provider value={metadata}>
          <RecordDetailView dataSource={ds as never} objects={ALL as never} onEdit={() => {}} objectNameOverride={OBJECT} recordIdOverride="c1" />
        </MetadataCtx.Provider>
      </MemoryRouter>
    </React.StrictMode>,
  );
  return { held, open, ds };
}

describe('objectstack#28470 — one record open is one request', () => {
  it('sends its two page requests and no stream, attachment, mention or name read', async () => {
    const { held, open } = await boot();
    const view = open();
    await settle(held);

    const data = held.filter((h) => !isMeta(h));
    // objectstack#41788 — the first paint's request, then its follow-up.
    expect(data.map((h) => `${h.method} ${h.path}`)).toEqual([`POST /api/v1/data/${OBJECT}/c1/page`, `POST /api/v1/data/${OBJECT}/c1/page`]);
    expect(streamReads(held)).toEqual([]);
    expect(mentionReads(held)).toEqual([]);
    expect(nameProbes(held)).toEqual([]);

    // The follow-up names what else the page draws: the streams, and each
    // related list's lookups but the parent's.
    const [, page] = held.filter(isPage);
    // objectstack#28737 — the 动态 panel's rows, and the stream's count.
    expect(page.body).toMatchObject({
      discussion: true,
      activity: { top: 5 },
      attachments: { top: 100 },
      timeline: { discussion: true, activity: true, fieldChanges: false },
    });
    expect(page.body.related).toEqual([expect.objectContaining({ object: CHILD, field: 'contact', expand: ['owner'] })]);

    // Every part is drawn from the payload: the attachment badge's count at
    // open (objectstack#35890: no rail card draws the rows on 「详情」), and the
    // comment in the comment panel, which reads nothing more as it opens.
    expect(RelatedCountStore.get('sys_attachment', recordAttachmentsCountField(OBJECT), 'c1')).toBe(3);
    expect(view.container.querySelector('[data-record-summary-card]')).toBeNull();
    const before = held.length;
    const panel = await openComments(view.container, held);
    expect(panel.textContent).toContain('hello from the payload');
    expect(held.slice(before).filter((h) => !isMeta(h))).toEqual([]);
  });

  it('reads the mention list on the composer\'s first focus, once', async () => {
    const { held, open } = await boot();
    const view = open();
    await settle(held);
    expect(mentionReads(held)).toEqual([]);

    // Since objectstack#36075 the composer is the comment panel's.
    const panel = await openComments(view.container, held);
    expect(mentionReads(held)).toEqual([]);
    const editor = panel.querySelector('[data-comments-composer] textarea') as HTMLTextAreaElement | null;
    expect(editor, 'the comment panel draws the composer').not.toBeNull();
    await act(async () => { fireEvent.focus(editor!); });
    await settle(held);
    expect(mentionReads(held)).toHaveLength(1);

    await act(async () => { fireEvent.blur(editor!); fireEvent.focus(editor!); });
    await settle(held);
    expect(mentionReads(held)).toHaveLength(1);
  });

  it('a refused activity part draws the refusal, the discussion still draws, and nothing is read again', async () => {
    const { held, open } = await boot({ activity: { error: { code: 'PERMISSION_DENIED', status: 403, message: 'No.' } } });
    const view = open();
    await settle(held);
    const panel = await openComments(view.container, held);
    expect(panel.textContent).toContain('hello from the payload');
    expect(streamReads(held)).toEqual([]);
    // Drawn on the 动态 tab (objectstack#35890: no rail card on 「详情」).
    const tab = view.container.querySelector('[role="tab"][data-record-tab="timeline"]') as HTMLElement;
    await act(async () => { fireEvent.click(tab); });
    await settle(held);
    const face = view.container.querySelector('[data-related-enlarged="timeline"]') as HTMLElement;
    expect(face.querySelector('[data-denied-source="activity"]')).not.toBeNull();
    // The refused part is not asked again when its tab opens.
    expect(streamReads(held).filter((o) => o === 'sys_activity')).toEqual([]);
  });

  // ── Ablations: the detectors above see each retired read ──────────────

  it('ablation — an adapter without the payload reads each stream on its own, and the detectors see them', async () => {
    const { held, open, ds } = await boot();
    Object.assign(ds, { getRecordPage: undefined, prefetchRecordPage: undefined });
    open();
    await settle(held);
    expect(held.filter(isPage)).toEqual([]);
    expect([...new Set(streamReads(held))].sort()).toEqual(['sys_activity', 'sys_attachment', 'sys_comment']);
  });

  // objectstack#35596 retired the bare-id ablation, and objectstack#35890 the
  // rail itself: no surface on the page's open resolves a related row's owner
  // to probe for.
});

/**
 * objectstack#45464 — the assistant's turn wrote a comment, an activity entry or
 * an attachment, and left the record itself as it was. They come with the one
 * request the page sends after a turn, and only what differs is drawn again.
 */
describe("objectstack#45464 — the record's streams after the assistant's turn", () => {
  const REPLY = { ...COMMENT, id: 'cm2', author_name: 'Assistant', body: 'the price is agreed', created_at: '2026-10-03T10:00:00.000Z' };
  const CALL = { ...ACTIVITY, id: 'ac2', summary: 'logged a call', timestamp: '2026-10-03T10:00:00.000Z' };
  const QUOTE = { ...ATTACHMENT, id: 'f2', file_id: 'file-2', file_name: 'quote.pdf', created_at: '2026-10-03T10:00:00.000Z' };

  /** The turn is over; the data requests it caused. */
  async function turnOver(held: Held[]) {
    const before = held.length;
    await act(async () => announceActionWrite({ reread: true }));
    await settle(held);
    return held.slice(before).filter((h) => !isMeta(h));
  }
  const attachmentCount = () => RelatedCountStore.get('sys_attachment', recordAttachmentsCountField(OBJECT), 'c1');
  async function openTab(container: HTMLElement, held: Held[], id: string) {
    const tab = container.querySelector(`[role="tab"][data-record-tab="${id}"]`) as HTMLElement;
    await act(async () => { fireEvent.click(tab); });
    await settle(held);
    return container.querySelector(`[data-related-enlarged="${id}"]`) as HTMLElement;
  }

  it('the comment panel shows the added, the changed and the removed comment, from the one request', async () => {
    const answers: Answers = { comments: [COMMENT, { ...COMMENT, id: 'cm0', body: 'to be removed' }] };
    const { held, open } = await boot(answers);
    const view = open();
    await settle(held);
    const panel = await openComments(view.container, held);
    expect(panel.textContent).toContain('to be removed');
    answers.comments = [{ ...COMMENT, body: 'hello, edited' }, REPLY];
    const asked = await turnOver(held);
    expect(panel.textContent).toContain('the price is agreed');
    expect(panel.textContent).toContain('hello, edited');
    expect(panel.textContent).not.toContain('to be removed');
    expect(asked.map((h) => h.path)).toEqual([`/api/v1/data/${OBJECT}/c1/page`]);
    // The turn that removes the last one.
    answers.comments = [];
    await turnOver(held);
    expect(panel.textContent).not.toContain('the price is agreed');
  });

  it('the activity shows the added entry, from the one request', async () => {
    const answers: Answers = {};
    const { held, open } = await boot(answers);
    const view = open();
    await settle(held);
    const stream = await openTab(view.container, held, 'timeline');
    expect(stream.textContent).toContain('created the contact');
    answers.activity = { total: 2, records: [CALL, ACTIVITY] };
    const asked = await turnOver(held);
    expect(stream.textContent).toContain('logged a call');
    expect(asked.map((h) => h.path)).toEqual([`/api/v1/data/${OBJECT}/c1/page`]);
  });

  it('the attachments show the added file, and their number with the tab closed', async () => {
    const answers: Answers = { attachments: [ATTACHMENT] };
    const { held, open } = await boot(answers);
    const view = open();
    await settle(held);
    expect(attachmentCount()).toBe(1);
    answers.attachments = [QUOTE, ATTACHMENT];
    const [closed] = await turnOver(held);
    expect(attachmentCount()).toBe(2);
    expect(closed.body.attachments).toEqual({ top: 1 });

    const panel = await openTab(view.container, held, 'attachments');
    expect(panel.textContent).toContain('quote.pdf');
    answers.attachments = [QUOTE];
    const asked = await turnOver(held);
    expect(panel.textContent).not.toContain('contract.pdf');
    expect(attachmentCount()).toBe(1);
    // objectstack#46129 — the open list names another set of files, so it asks
    // their comment counts: one grouped read, and only with the tab open.
    expect(asked.map((h) => h.path)).toEqual([`/api/v1/data/${OBJECT}/c1/page`, '/api/v1/data/sys_comment/query']);
  });

  it('a turn that changed nothing moves nothing, for the one request', async () => {
    const { held, open } = await boot({ attachments: [ATTACHMENT] });
    const view = open();
    await settle(held);
    await openTab(view.container, held, 'attachments');
    await openComments(view.container, held);
    const moves: MutationRecord[] = [];
    const watch = new MutationObserver((seen) => moves.push(...seen));
    watch.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    const asked = await turnOver(held);
    watch.disconnect();
    expect(moves).toEqual([]);
    expect(asked.map((h) => h.path)).toEqual([`/api/v1/data/${OBJECT}/c1/page`]);
  });

  it('a turn that changed the record as well shows both, and asks the streams once', async () => {
    const answers: Answers = { attachments: [ATTACHMENT] };
    const { held, open } = await boot(answers);
    const view = open();
    await settle(held);
    const panel = await openTab(view.container, held, 'attachments');
    const comments = await openComments(view.container, held);
    answers.recordName = 'Contact renamed';
    answers.comments = [COMMENT, REPLY];
    answers.attachments = [QUOTE, ATTACHMENT];
    const asked = await turnOver(held);
    expect(view.container.textContent).toContain('Contact renamed');
    expect(comments.textContent).toContain('the price is agreed');
    expect(panel.textContent).toContain('quote.pdf');
    expect(asked.filter((h) => h.body?.discussion || h.body?.attachments)).toHaveLength(1);
  });
});
