/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * RecordApprovalsPanel — the record page's read-only approval surface
 * (objectui#3461).
 *
 * The bug this pins: a record in approval showed NOTHING about who it was
 * waiting on to anyone but the pending approver — the pending-approver list
 * and the decision timeline lived only in the Approval Center (a `setup`-app
 * surface business roles can't reach). These tests assert the panel:
 *
 *   1. renders the waiting-on chips with server-RESOLVED names and 会签 group
 *      labels for a viewer who is NOT an approver — read-gated visibility is
 *      the whole point, so no `canDecide` anywhere near the render gate;
 *   2. merges the action threads of EVERY request on the record (a
 *      multi-level flow opens one request per node) into one chronological
 *      timeline;
 *   3. offers remind to the submitter only — `viewer.is_submitter` from the
 *      server, id-match fallback for older backends — and POSTs the
 *      documented endpoint;
 *   4. renders no chrome at all for a record with no requests.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';
import type { ApprovalRequestLite } from '../hooks/useRecordApprovals';
import { builtInLocales } from '@object-ui/i18n/locales';
import { AdapterCtx, RelatedRecordActionsProvider, SchemaRendererProvider } from '@object-ui/react';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  // The wire is the global `fetch` this file stubs; the authenticated fetch hands its requests to it.
  createAuthenticatedFetch: () => (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
}));

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
  }),
}));

import { toast } from 'sonner';
import {
  RecordApprovalsPanel,
  adminRescueTagParts,
  adminRescueTagText,
  approverChips,
  mergeActionTimelines,
  waitsOnAdministratorsOnly,
} from './RecordApprovalsPanel';
import { resetApproverDirectoryCache } from '../hooks/useApproverDirectory';

/** Level-1 request — finalized; its thread carries the level-1 decision. */
const REQ_L1: ApprovalRequestLite = {
  id: 'req_l1',
  process_name: 'flow:qif_review',
  process_label: 'QIF Review',
  object_name: 'qif_report',
  record_id: 'rec_1',
  status: 'approved',
  submitter_id: 'u_submitter',
  submitter_name: 'Zhou Ming',
  submitted_at: '2026-08-01T08:00:00Z',
  completed_at: '2026-08-02T08:00:00Z',
};

/** Level-2 request — pending 会签 across two groups, enriched single read. */
const REQ_L2: ApprovalRequestLite = {
  id: 'req_l2',
  process_name: 'flow:qif_review',
  process_label: 'QIF Review',
  object_name: 'qif_report',
  record_id: 'rec_1',
  status: 'pending',
  current_step: 'joint_signoff',
  step_label: 'Joint Sign-off',
  submitter_id: 'u_submitter',
  submitter_name: 'Zhou Ming',
  submitted_at: '2026-08-02T08:05:00Z',
  pending_approvers: ['u_qa_head', 'u_prod_head', 'u_prod_head'],
  pending_approver_names: { u_qa_head: 'Qian Hua', u_prod_head: 'Li Lei' },
  pending_approver_groups: { u_qa_head: ['quality'], u_prod_head: ['production'] },
  decision_progress: {
    behavior: 'per_group',
    got: 1,
    need: 2,
    groups: [
      { group: 'quality', got: 1, need: 1, satisfied: true },
      { group: 'production', got: 0, need: 1, satisfied: false },
    ],
  },
  viewer: { can_act: false, is_submitter: false },
};

const ACTIONS_BY_REQUEST: Record<string, any[]> = {
  req_l1: [
    { id: 'a1', request_id: 'req_l1', action: 'submit', actor_id: 'u_submitter', actor_name: 'Zhou Ming', created_at: '2026-08-01T08:00:00Z' },
    { id: 'a2', request_id: 'req_l1', action: 'approve', actor_id: 'u_dept_head', actor_name: 'Wang Fang', comment: 'Level 1 OK', created_at: '2026-08-02T08:00:00Z' },
  ],
  req_l2: [
    { id: 'a3', request_id: 'req_l2', action: 'submit', actor_id: 'u_submitter', actor_name: 'Zhou Ming', created_at: '2026-08-02T08:05:00Z' },
  ],
};

/** Every request the stub answered, plus every POST body it captured. */
let actionGets: string[];
let remindPosts: string[];

function stubApi() {
  actionGets = [];
  remindPosts = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      if (init?.method === 'POST' && /\/approvals\/requests\/[^/]+\/remind$/.test(u)) {
        remindPosts.push(u);
        return { ok: true, json: async () => ({ notified: 2 }) } as any;
      }
      const m = u.match(/\/approvals\/requests\/([^/]+)\/actions$/);
      if (m) {
        actionGets.push(m[1]);
        return { ok: true, json: async () => ({ data: ACTIONS_BY_REQUEST[m[1]] ?? [] }) } as any;
      }
      return { ok: false, status: 404, json: async () => ({}) } as any;
    }),
  );
}

function renderPanel(overrides: {
  requests?: ApprovalRequestLite[];
  pendingRequest?: ApprovalRequestLite | null;
  available?: boolean;
  currentUserId?: string;
} = {}) {
  const requests = overrides.requests ?? [REQ_L2, REQ_L1];
  return render(
    <RecordApprovalsPanel
      approvals={{
        available: overrides.available ?? true,
        requests,
        pendingRequest:
          overrides.pendingRequest !== undefined
            ? overrides.pendingRequest
            : requests.find((r) => r.status === 'pending') ?? null,
      }}
      currentUserId={overrides.currentUserId ?? 'u_viewer'}
    />,
  );
}

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  stubApi();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('RecordApprovalsPanel — read-gated approval visibility (objectui#3461)', () => {
  it('shows resolved waiting-on chips with 会签 groups to a non-approver viewer', async () => {
    renderPanel(); // u_viewer holds no approver slot and did not submit
    expect(await screen.findByTestId('record-approvals-panel')).toBeTruthy();
    expect(screen.getByText('Waiting on')).toBeTruthy();
    // Server-resolved display names — never the raw ids the API row carries.
    expect(screen.getByText('Qian Hua')).toBeTruthy();
    expect(screen.getByText('Li Lei')).toBeTruthy();
    expect(screen.queryByText('u_qa_head')).toBeNull();
    // Group label + the collapsed count for the double-slot approver, in the
    // words of the slot family's count-invariant row (this render runs with no
    // i18next instance, so the inline default, which is that row, is drawn).
    expect(screen.getByText('· production')).toBeTruthy();
    expect(
      screen.getByText(`· ${builtInLocales.en.approvalsInbox.approverSlots.replace('{{count}}', '2')}`),
    ).toBeTruthy();
    expect(screen.queryByText('×2')).toBeNull();
    // The per-group branch of the tally copy. (The literal counts are
    // interpolated by i18next, which this render intentionally runs without —
    // the group badges below carry the numbers.)
    expect(screen.getByText(/Sign-off progress/)).toBeTruthy();
    expect(screen.getByText(/quality 1\/1/)).toBeTruthy();
    expect(screen.getByText(/production 0\/1/)).toBeTruthy();
    // Header carries the flow label, current step, and pending status.
    expect(screen.getByText(/QIF Review/)).toBeTruthy();
    expect(screen.getByText('Pending')).toBeTruthy();
  });

  it('merges every request\'s action thread into one chronological timeline', async () => {
    renderPanel();
    await waitFor(() => expect(screen.getByText('Wang Fang')).toBeTruthy());
    // Both requests were read — the level-1 decision is part of the story.
    expect(actionGets.sort()).toEqual(['req_l1', 'req_l2']);
    expect(screen.getByText('"Level 1 OK"')).toBeTruthy();
    // Chronological: level-1 submit first, level-2 submit last.
    const items = screen.getAllByRole('listitem');
    expect(items[0].textContent).toContain('Zhou Ming');
    expect(items[1].textContent).toContain('Wang Fang');
    expect(items).toHaveLength(3);
  });

  it('offers remind to the submitter and POSTs the remind endpoint', async () => {
    const pending = {
      ...REQ_L2,
      viewer: { can_act: false, is_submitter: true },
    };
    renderPanel({ requests: [pending, REQ_L1], pendingRequest: pending });
    const btn = await screen.findByRole('button', { name: /Send reminder/ });
    fireEvent.click(btn);
    await waitFor(() => expect(remindPosts).toHaveLength(1));
    expect(remindPosts[0]).toMatch(/\/approvals\/requests\/req_l2\/remind$/);
    await waitFor(() => expect((toast as any).success).toHaveBeenCalled());
  });

  // objectstack#40392 — a remind refused inside the cool-down answers 429
  // THROTTLED; when the server marks the localized wait as `userMessage`, the
  // panel's own Send reminder shows that text instead of the static line.
  describe('a throttled remind (objectstack#40392)', () => {
    const WAITED = '此请求刚刚已发送过催办。3 小时 5 分钟后可再次催办。';
    const STATIC = 'A reminder was sent recently — try again later.';
    async function remindRefused(body: Record<string, unknown>) {
      vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => (
        init?.method === 'POST' && /\/remind$/.test(String(url))
          ? { ok: false, status: 429, json: async () => body }
          : { ok: true, json: async () => ({ data: [] }) }
      ) as any));
      const pending = { ...REQ_L2, viewer: { can_act: false, is_submitter: true } };
      renderPanel({ requests: [pending, REQ_L1], pendingRequest: pending });
      fireEvent.click(await screen.findByRole('button', { name: /Send reminder/ }));
      await waitFor(() => expect((toast as any).error).toHaveBeenCalledTimes(1));
      return (toast as any).error.mock.calls[0][0];
    }

    it('shows the refusal\'s userMessage', async () => {
      expect(await remindRefused({ code: 'THROTTLED', error: 'a reminder was already sent recently', userMessage: WAITED }))
        .toBe(WAITED);
    });

    it('CONTROL: with no userMessage (or a blank one) it keeps the static line', async () => {
      for (const extra of [{}, { userMessage: '  ' }]) {
        vi.clearAllMocks();
        cleanup();
        expect(await remindRefused({ code: 'THROTTLED', error: 'a reminder was already sent recently', ...extra }))
          .toBe(STATIC);
      }
    });
  });

  it('falls back to a submitter-id match when the backend sends no viewer', async () => {
    const pending = { ...REQ_L2, viewer: undefined };
    renderPanel({
      requests: [pending, REQ_L1],
      pendingRequest: pending,
      currentUserId: 'u_submitter',
    });
    expect(await screen.findByRole('button', { name: /Send reminder/ })).toBeTruthy();
  });

  it('hides remind from a viewer who is not the submitter', async () => {
    renderPanel(); // viewer.is_submitter false, id mismatch
    await screen.findByTestId('record-approvals-panel');
    expect(screen.queryByRole('button', { name: /Send reminder/ })).toBeNull();
  });

  it('renders nothing for a record with no approval requests', () => {
    renderPanel({ requests: [], pendingRequest: null });
    expect(screen.queryByTestId('record-approvals-panel')).toBeNull();
  });

  it('renders nothing when the approvals plugin is unavailable', () => {
    renderPanel({ available: false });
    expect(screen.queryByTestId('record-approvals-panel')).toBeNull();
  });
});

describe('approverChips', () => {
  it('keeps the same person as separate chips per group, collapsing duplicates within one', () => {
    const chips = approverChips({
      ...REQ_L2,
      pending_approvers: ['u_a', 'u_a', 'u_a'],
      pending_approver_names: { u_a: 'Ann' },
      pending_approver_groups: { u_a: ['finance'] },
    });
    expect(chips).toEqual([
      { label: 'Ann', group: 'finance', count: 3, person: { id: 'u_a', name: 'Ann' } },
    ]);
  });

  it('names a slot\'s group by the label its tally entry carries', () => {
    const [chip] = approverChips({
      ...REQ_L2,
      pending_approvers: ['u_a'],
      pending_approver_names: { u_a: 'Ann' },
      pending_approver_groups: { u_a: ['finance', 'legal'] },
      decision_progress: {
        behavior: 'per_group',
        got: 0,
        need: 2,
        groups: [
          { group: 'finance', label: '财务', got: 0, need: 1, satisfied: false },
          { group: 'legal', got: 0, need: 1, satisfied: false },
        ],
      },
    });
    expect(chip.group).toBe('财务 / legal');
  });

  it('keeps the raw slot for the hover only where nothing named it', () => {
    const chips = approverChips(
      { ...REQ_L2, pending_approvers: ['position:sales_manager', 'position:cfo'], pending_approver_names: { 'position:cfo': 'CFO' }, pending_approver_groups: null },
    );
    expect(chips.map((c) => [c.label, c.title])).toEqual([['Sales Manager', 'position:sales_manager'], ['CFO', undefined]]);
  });

  it('degrades to plain name chips when no group data exists', () => {
    const chips = approverChips({
      ...REQ_L2,
      pending_approvers: ['u_a', 'u_b'],
      pending_approver_names: { u_a: 'Ann' },
      pending_approver_groups: null,
    });
    expect(chips.map((c) => c.label)).toEqual(['Ann', 'u_b']);
    expect(chips.every((c) => c.group === undefined)).toBe(true);
  });
});

describe('mergeActionTimelines', () => {
  it('sorts merged threads chronologically regardless of per-thread order', () => {
    const merged = mergeActionTimelines([
      [
        { id: 'b', request_id: 'r2', action: 'submit', created_at: '2026-08-02T00:00:00Z' },
      ],
      [
        { id: 'c', request_id: 'r1', action: 'approve', created_at: '2026-08-03T00:00:00Z' },
        { id: 'a', request_id: 'r1', action: 'submit', created_at: '2026-08-01T00:00:00Z' },
      ],
    ]);
    expect(merged.map((a) => a.id)).toEqual(['a', 'b', 'c']);
  });
});

/**
 * objectstack#39438 — a pending PERSON is a user reference, drawn the way the
 * record page draws its owner field: the server's name, linking to the user,
 * and the bare id only when nothing could name the person, marked as such.
 * The served shape is the one measured on the approvals door: a bare
 * `sys_user` id in `pending_approvers`, its name in `pending_approver_names`.
 */
describe('pending person approvers as user references (objectstack#39438)', () => {
  const DEV_ADMIN = 'NtuycZI8vm72eGLktSsTzUPmGWkWk8To';
  const personRequest = (over: Partial<ApprovalRequestLite>): ApprovalRequestLite => ({
    ...REQ_L2,
    pending_approver_groups: null,
    decision_progress: undefined,
    ...over,
  });

  function renderWith(pending: ApprovalRequestLite, opts: { findOne?: (object: string, id: string) => unknown } = {}) {
    const recordHref = vi.fn((objectName: string, id: string | number) => `/apps/x/${objectName}/record/${id}`);
    const openRecord = vi.fn();
    const panel = (
      <RelatedRecordActionsProvider value={{ resolve: () => ({}) as any, recordHref, openRecord }}>
        <RecordApprovalsPanel
          approvals={{ available: true, requests: [pending], pendingRequest: pending }}
          currentUserId="u_viewer"
        />
      </RelatedRecordActionsProvider>
    );
    const utils = render(
      opts.findOne
        ? <SchemaRendererProvider dataSource={{ findOne: opts.findOne, find: vi.fn() } as any}>{panel}</SchemaRendererProvider>
        : panel,
    );
    return { ...utils, recordHref, openRecord };
  }

  it('draws the server-named approver as a link to the user, never the raw id', async () => {
    const { recordHref, openRecord } = renderWith(personRequest({
      pending_approvers: [DEV_ADMIN],
      pending_approver_names: { [DEV_ADMIN]: 'Dev Admin' },
    }));
    const chip = await screen.findByTestId('approver-chip');
    const link = chip.querySelector('a[data-record-link]') as HTMLAnchorElement | null;
    expect(link).not.toBeNull();
    expect(link!.textContent).toBe('Dev Admin');
    expect(link!.getAttribute('href')).toBe(`/apps/x/sys_user/record/${DEV_ADMIN}`);
    expect(recordHref).toHaveBeenCalledWith('sys_user', DEV_ADMIN);
    expect(chip.textContent).not.toContain(DEV_ADMIN);
    expect(chip.textContent).not.toContain(DEV_ADMIN.slice(0, 6));
    fireEvent.click(link!);
    expect(openRecord).toHaveBeenCalledWith('sys_user', DEV_ADMIN);
  });

  it('names an approver the server left unnamed through the user reference\'s own lookup', async () => {
    const id = 'u_unnamed_by_server';
    const findOne = vi.fn(async (_object: string, _id: string) => ({ id, name: 'Wu Gang' }));
    renderWith(personRequest({ pending_approvers: [id], pending_approver_names: undefined }), { findOne });
    const chip = await screen.findByTestId('approver-chip');
    await waitFor(() => expect(chip.textContent).toContain('Wu Gang'));
    expect(findOne).toHaveBeenCalledWith('sys_user', id);
    expect(chip.querySelector('a[data-record-link]')?.textContent).toBe('Wu Gang');
    expect(chip.querySelector('[data-slot="unresolved-reference"]')).toBeNull();
  });

  it('shows the raw id only when nothing names the person, and marks it unresolved', async () => {
    const id = 'u_gone_7f3a9c2e5d1b';
    renderWith(personRequest({ pending_approvers: [id], pending_approver_names: undefined }));
    const chip = await screen.findByTestId('approver-chip');
    const mark = chip.querySelector('[data-slot="unresolved-reference"]') as HTMLElement | null;
    expect(mark).not.toBeNull();
    expect(mark!.textContent).toBe(id);
    expect(mark!.getAttribute('title')).toContain(id);
    // As on the owner field, the mark stays inside the link to the user: an id
    // this screen did not name is still one a reader may open.
    expect(chip.querySelector('a[data-record-link]')?.getAttribute('href')).toBe(`/apps/x/sys_user/record/${id}`);
  });

  it('keeps a position seat on its label: only a person slot is a user reference', async () => {
    renderWith(personRequest({
      pending_approvers: ['position:sales_manager'],
      pending_approver_names: { 'position:sales_manager': 'Sales Manager' },
    }));
    const chip = await screen.findByTestId('approver-chip');
    expect(chip.textContent).toBe('Sales Manager');
    expect(chip.querySelector('a')).toBeNull();
    expect(chip.querySelector('[data-slot="unresolved-reference"]')).toBeNull();
  });

  it('names one user per chip: two people of one name are two chips, each a link', () => {
    const chips = approverChips(personRequest({
      pending_approvers: ['u_x', 'u_y', 'position:qa', 'ann@example.com'],
      pending_approver_names: { u_x: 'Ann', u_y: 'Ann', 'ann@example.com': 'Ann E' },
    }));
    expect(chips.map((c) => [c.label, c.person?.id, c.count])).toEqual([
      ['Ann', 'u_x', 1],
      ['Ann', 'u_y', 1],
      ['Qa', undefined, 1],
      ['Ann E', undefined, 1],
    ]);
  });
});

describe('two approvers of one name (objectstack#47141)', () => {
  const NAMES = { u_admin: 'Dev Admin', u_q1: 'QA Contributor', u_q2: 'QA Contributor' };
  const USERS = [
    { id: 'u_q1', name: 'QA Contributor', email: 'qa.one@example.com' },
    { id: 'u_q2', name: 'QA Contributor', email: 'qa.two@example.com' },
  ];
  const slate = (pending: string[]): ApprovalRequestLite => ({
    ...REQ_L2,
    id: 'req_same_name',
    pending_approvers: pending,
    pending_approver_names: NAMES,
    pending_approver_groups: null,
    decision_progress: undefined,
  });

  function renderSlate(pending: string[], find: (...args: any[]) => Promise<unknown> = async () => ({ data: USERS })) {
    resetApproverDirectoryCache();
    const spy = vi.fn(find);
    const request = slate(pending);
    render(
      <AdapterCtx.Provider value={{ find: spy } as never}>
        <RecordApprovalsPanel
          approvals={{ available: true, requests: [request], pendingRequest: request }}
          currentUserId="u_viewer"
        />
      </AdapterCtx.Provider>,
    );
    return spy;
  }
  const chipTexts = () => screen.getAllByTestId('approver-chip').map((c) => c.textContent);

  afterEach(() => { delete ACTIONS_BY_REQUEST.req_same_name; });

  it('draws two people, told apart by their email', async () => {
    renderSlate(['u_admin', 'u_q1', 'u_q2']);
    await waitFor(() => expect(chipTexts()).toEqual([
      'Dev Admin',
      'QA Contributor· qa.one@example.com',
      'QA Contributor· qa.two@example.com',
    ]));
  });

  it('draws one person who fills several slots once, with the count, and reads no email', async () => {
    const find = renderSlate(['u_q1', 'u_q1']);
    await waitFor(() => expect(actionGets).toEqual(['req_same_name']));
    expect(chipTexts()).toEqual(['QA Contributor· holds 2 approver slot(s)']);
    expect(find).not.toHaveBeenCalled();
  });

  it('says which of the two approved and which is still waited on', async () => {
    ACTIONS_BY_REQUEST.req_same_name = [
      { id: 'n1', request_id: 'req_same_name', action: 'approve', actor_id: 'u_q1', actor_name: 'QA Contributor', created_at: '2026-08-02T09:00:00Z' },
    ];
    renderSlate(['u_admin', 'u_q2']);
    await waitFor(() => expect(chipTexts()).toEqual(['Dev Admin', 'QA Contributor· qa.two@example.com']));
    expect(screen.getByTestId('approval-action-actor-email').textContent).toBe('· qa.one@example.com');
  });

  it('still draws two people when the reader may not read their emails', async () => {
    const find = renderSlate(['u_q1', 'u_q2'], async () => { throw new Error('denied'); });
    await waitFor(() => expect(find).toHaveBeenCalled());
    expect(chipTexts()).toEqual(['QA Contributor', 'QA Contributor']);
  });

  it('keeps an id slot and an email slot of one person as one chip, once the email is known', () => {
    const request = {
      ...slate(['u_q1', 'QA.One@example.com']),
      pending_approver_names: { u_q1: 'QA Contributor', 'QA.One@example.com': 'QA Contributor' },
    };
    const chips = approverChips(request, { emails: { u_q1: 'qa.one@example.com', 'QA.One@example.com': 'QA.One@example.com' } });
    expect(chips.map((c) => [c.label, c.email, c.count])).toEqual([['QA Contributor', 'qa.one@example.com', 2]]);
  });
});

// ── a request that waits on no one (objectstack#42901) ────────────────────

/**
 * objectstack#42901 — a step can be left with no approver at all (its one
 * approver is the submitter it excludes, and no one else administers the
 * organization). The panel offers no reminder then, and says what the reader
 * can do: the submitter whom to ask, an administrator to hand it on.
 */
describe('a pending request that waits on no one (objectstack#42901)', () => {
  const STUCK: ApprovalRequestLite = {
    ...REQ_L2,
    id: 'req_stuck',
    pending_approvers: [],
    pending_approver_names: null,
    pending_approver_groups: null,
    decision_progress: undefined,
    viewer: { can_act: false, is_submitter: true, can_override: false },
  };
  const as = (viewer: ApprovalRequestLite['viewer'], over: Partial<ApprovalRequestLite> = {}): ApprovalRequestLite =>
    ({ ...STUCK, viewer, ...over });
  const ADMIN = { can_act: false, is_submitter: false, can_override: true };
  const READER = { can_act: false, is_submitter: false, can_override: false };
  const en = builtInLocales.en;

  it('tells the submitter whom to ask, and offers no reminder', async () => {
    renderPanel({ requests: [STUCK] });
    const notice = await screen.findByTestId('approval-no-approver-notice');
    expect(notice.textContent).toContain(en.approvalsInbox.noApproverNotice);
    expect(screen.getByTestId('approval-no-approver-next').textContent).toBe(en.approvalsInbox.noApproverAsk);
    expect(screen.queryByRole('button', { name: /Send reminder/ })).toBeNull();
  });

  it('tells an administrator to hand it on, their own request included', async () => {
    renderPanel({ requests: [as({ ...ADMIN, is_submitter: true })] });
    expect((await screen.findByTestId('approval-no-approver-next')).textContent).toBe(en.approvalsInbox.noApproverHandOn);
  });

  it('tells any other reader the fact alone', async () => {
    renderPanel({ requests: [as(READER)] });
    await screen.findByTestId('approval-no-approver-notice');
    expect(screen.queryByTestId('approval-no-approver-next')).toBeNull();
  });

  it('CONTROL: a request that waits on a person draws no notice and keeps the reminder', async () => {
    renderPanel({ requests: [as(STUCK.viewer, { pending_approvers: ['u_boss'] })] });
    expect(await screen.findByRole('button', { name: /Send reminder/ })).toBeTruthy();
    expect(screen.queryByTestId('approval-no-approver-notice')).toBeNull();
  });

  it('offers no reminder on a slate of positions alone, which names no person', async () => {
    renderPanel({ requests: [as(STUCK.viewer, { pending_approvers: ['position:legal'] })] });
    expect(await screen.findByTestId('approver-chip')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Send reminder/ })).toBeNull();
  });

  it('the record header tag gives each reader their own next step, in every pack', () => {
    for (const [locale, pack] of Object.entries(builtInLocales)) {
      const packT = (key: string) => key.split('.').reduce((at: any, part) => at[part], pack);
      const texts = [ADMIN, STUCK.viewer, READER].map((viewer) => adminRescueTagText(packT, as(viewer), 'Legal'));
      expect(texts, locale).toEqual([
        pack.detail.approvalNoApproverHandOn, pack.detail.approvalNoApproverAsk, pack.detail.approvalNoApprover,
      ]);
      expect(new Set(texts).size, locale).toBe(3);
    }
    // CONTROL: a request that waits on a person keeps the header's own tag.
    expect(adminRescueTagText(() => 'x', as(ADMIN, { pending_approvers: ['u_boss'] }), 'Legal')).toBeUndefined();
  });
});

// ── a request that went to the administrators (objectstack#39801) ──────────

/**
 * objectstack#39801 — an approval step whose approvers named no one (a
 * position nobody holds) opens on the organization's administrators, and the
 * server serves `admin_rescue: true` on that pending request. The panel says
 * so to every reader where it says who the request waits on; a reader who may
 * hand the request on (an administrator on the slate, or one who may override)
 * also reads what to do. The record header's tag reads the same flag.
 */
describe('a pending request that went to the administrators (objectstack#39801)', () => {
  const RESCUED: ApprovalRequestLite = {
    ...REQ_L2,
    id: 'req_rescued',
    current_step: 'manager_review',
    step_label: 'Sales Manager Review',
    pending_approvers: ['u_admin'],
    pending_approver_names: { u_admin: 'Dev Admin' },
    pending_approver_groups: null,
    decision_progress: undefined,
    admin_rescue: true,
    viewer: { can_act: false, is_submitter: true },
  };
  const as = (viewer: ApprovalRequestLite['viewer'], over: Partial<ApprovalRequestLite> = {}): ApprovalRequestLite =>
    ({ ...RESCUED, viewer, ...over });

  it('tells the submitter the request went to the administrators, and offers them no administrator step', async () => {
    renderPanel({ requests: [RESCUED] });
    const notice = await screen.findByTestId('approval-admin-rescue-notice');
    expect(notice.getAttribute('role')).toBe('status');
    expect(notice.textContent).toContain(builtInLocales.en.approvalsInbox.adminRescueNotice);
    expect(screen.queryByTestId('approval-admin-rescue-hint')).toBeNull();
  });

  it('tells the administrator on the slate what to do: give the step its approvers, hand this one on', async () => {
    renderPanel({ requests: [as({ can_act: true, is_submitter: false })] });
    await screen.findByTestId('approval-admin-rescue-notice');
    expect(screen.getByTestId('approval-admin-rescue-hint').textContent)
      .toBe(builtInLocales.en.approvalsInbox.adminRescueHint);
  });

  it('tells an administrator who may override the same', async () => {
    renderPanel({ requests: [as({ can_act: false, is_submitter: false, can_override: true })] });
    expect(await screen.findByTestId('approval-admin-rescue-hint')).toBeTruthy();
  });

  it('CONTROL: a pending request the server did not flag draws no notice', async () => {
    renderPanel({ requests: [{ ...RESCUED, admin_rescue: undefined }] });
    expect(await screen.findByTestId('record-approvals-panel')).toBeTruthy();
    expect(screen.queryByTestId('approval-admin-rescue-notice')).toBeNull();
  });

  it('reads the flag on a pending request only', () => {
    expect(waitsOnAdministratorsOnly(RESCUED)).toBe(true);
    expect(waitsOnAdministratorsOnly({ ...RESCUED, status: 'approved' })).toBe(false);
    expect(waitsOnAdministratorsOnly({ ...RESCUED, admin_rescue: undefined })).toBe(false);
    expect(waitsOnAdministratorsOnly(null)).toBe(false);
  });

  describe('the record header tag', () => {
    const t = (key: string, opts: Record<string, unknown>) => `${key}|${String(opts.step ?? '')}`;

    it('an administrator who may only hand it on reads to reassign it (objectstack#47665)', () => {
      const request = { ...RESCUED, viewer: { can_act: false, is_submitter: false, can_override: false, can_override_reassign: true } } as ApprovalRequestLite;
      expect(adminRescueTagText(t, request, 'Legal')).toBe('detail.approvalNoApproverHandOn|');
      expect(adminRescueTagParts(t, request, 'Legal')).toBeUndefined();
    });

    it('names the step and the administrators to the submitter', () => {
      expect(adminRescueTagText(t, RESCUED, 'Sales Manager Review'))
        .toBe('detail.approvalAdminRescueStep|Sales Manager Review');
      expect(adminRescueTagText(t, RESCUED, '')).toBe('detail.approvalAdminRescue|');
    });

    it('tells the acting administrator the approvers were not found', () => {
      expect(adminRescueTagText(t, as({ can_act: true, is_submitter: false }), 'Sales Manager Review'))
        .toBe('detail.approvalAdminRescueYours|');
    });

    it('leaves the header its own tag for any other request', () => {
      expect(adminRescueTagText(t, { ...RESCUED, admin_rescue: undefined }, 'Sales Manager Review')).toBeUndefined();
      expect(adminRescueTagText(t, null, '')).toBeUndefined();
    });

    it('draws the pack text when no translation is loaded', () => {
      const defaults = (_key: string, opts: Record<string, unknown>) =>
        String(opts.defaultValue).replace('{{step}}', String(opts.step ?? ''));
      expect(adminRescueTagText(defaults, RESCUED, 'Sales Manager Review'))
        .toBe(builtInLocales.en.detail.approvalAdminRescueStep.replace('{{step}}', 'Sales Manager Review'));
      expect(adminRescueTagText(defaults, as({ can_act: true, is_submitter: false }), ''))
        .toBe(builtInLocales.en.detail.approvalAdminRescueYours);
    });

    it('cuts the submitter\'s tag around its step, in every pack, so the step alone can truncate', () => {
      for (const [locale, pack] of Object.entries(builtInLocales)) {
        const sentence = (pack as any).detail.approvalAdminRescueStep as string;
        const packT = (_key: string, opts: Record<string, unknown>) => sentence.replace('{{step}}', String(opts.step));
        const parts = adminRescueTagParts(packT, RESCUED, 'Sales Manager Review');
        expect(parts, locale).toBeDefined();
        expect(parts!.step).toBe('Sales Manager Review');
        expect(parts!.lead + parts!.step + parts!.tail, locale)
          .toBe(adminRescueTagText(packT, RESCUED, 'Sales Manager Review'));
        expect(parts!.tail.trim().length, locale).toBeGreaterThan(0);
      }
    });

    it('CONTROL: no parts where the tag names no step', () => {
      const defaults = (_key: string, opts: Record<string, unknown>) =>
        String(opts.defaultValue).replace('{{step}}', String(opts.step ?? ''));
      expect(adminRescueTagParts(defaults, RESCUED, '')).toBeUndefined();
      expect(adminRescueTagParts(defaults, as({ can_act: true, is_submitter: false }), 'Sales Manager Review')).toBeUndefined();
      expect(adminRescueTagParts(defaults, { ...RESCUED, admin_rescue: undefined }, 'Sales Manager Review')).toBeUndefined();
    });
  });
});
