// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46496 — the Approvals tab for a colleague whom the step lets take
 * the request back because they may edit the record. The server serves them the
 * request's row and no history, so the tab says whom the record waits on and
 * draws no Activity part: "No actions yet." would not be true. The submitter
 * and an approver are served the history and see it, also an approver who may
 * edit the record as well.
 */

import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ApprovalRequestLite } from '../hooks/useRecordApprovals';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createAuthenticatedFetch: () => (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

import { RecordApprovalsPanel } from './RecordApprovalsPanel';

type Viewer = NonNullable<ApprovalRequestLite['viewer']>;

const SUBMITTED = {
  id: 'a1', request_id: 'req_1', action: 'submit',
  actor_id: 'u_sub', actor_name: 'Sara Lind', created_at: '2026-12-28T08:00:00Z',
};

/** The tab for one viewer, over what the server serves that viewer of the history. */
async function show(viewer: Viewer, served: Array<typeof SUBMITTED>) {
  const read = vi.fn(async () => new Response(JSON.stringify({ data: served }), {
    status: 200, headers: { 'content-type': 'application/json' },
  }));
  vi.stubGlobal('fetch', read);
  const request: ApprovalRequestLite = {
    id: 'req_1', process_name: 'flow:budget', process_label: 'Budget Approval',
    object_name: 'budget', record_id: 'rec_1', status: 'pending',
    submitter_id: 'u_sub', submitted_at: '2026-12-28T08:00:00Z',
    pending_approvers: ['u_mgr'], pending_approver_names: { u_mgr: 'Ana Ruiz' }, viewer,
  };
  render(
    <RecordApprovalsPanel
      approvals={{ available: true, requests: [request], pendingRequest: request } as unknown as
        React.ComponentProps<typeof RecordApprovalsPanel>['approvals']}
    />,
  );
  // The history was asked for and answered: what is absent below is absent by the answer.
  await waitFor(() => expect(read).toHaveBeenCalled());
  expect(await screen.findByText('Ana Ruiz')).toBeInTheDocument();
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the Approvals tab of a colleague who may take the request back (objectstack#46496)', () => {
  it('says whom the record waits on, and draws no Activity part', async () => {
    await show({ can_act: false, is_submitter: false, can_recall_as_editor: true }, []);
    await waitFor(() => expect(screen.queryByText('Activity')).toBeNull());
    expect(screen.queryByText('No actions yet.')).toBeNull();
  });

  it.each([
    ['the submitter', { can_act: false, is_submitter: true, can_recall_as_editor: false }],
    ['an approver', { can_act: true, is_submitter: false, can_recall_as_editor: false }],
    ['an approver who may edit the record as well', { can_act: true, is_submitter: false, can_recall_as_editor: true }],
    ['a viewer of a server that predates the flag', { can_act: false, is_submitter: true }],
  ] as Array<[string, Viewer]>)('%s sees the Activity they are served', async (_who, viewer) => {
    await show(viewer, [SUBMITTED]);
    expect(await screen.findByText('Sara Lind')).toBeInTheDocument();
    expect(screen.getByText('Activity')).toBeInTheDocument();
  });
});
