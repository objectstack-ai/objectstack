// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47725 — the record header's button group for a stand-by approver
 * of the step (`viewer.can_decide_as_standby`): the two decisions lead, as for
 * an approver, and nothing else of the request is offered. Without the flag,
 * and on a server that predates it, the record keeps its own row.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import React from 'react';

const executeSpy = vi.fn().mockResolvedValue({ success: true });

// Only the dispatch is stubbed; the predicate entry stays real, as in the
// sibling DeclaredActionsBar suites.
vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/react')>();
  return {
    ...actual,
    ActionProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    useAction: () => ({ execute: executeSpy }),
  };
});

vi.mock('../../hooks/useConsoleActionRuntime', () => ({
  useConsoleActionRuntime: () => ({ actionProviderProps: {}, dialogs: null }),
}));
vi.mock('../../providers/AdapterProvider', () => ({ useAdapter: () => ({}) }));
vi.mock('../../providers/MetadataProvider', () => ({
  useMetadataItem: () => ({ item: null, loading: false, error: null }),
}));
vi.mock('../../utils/getIcon', () => ({
  getIcon: (name: string) => () => <i data-testid={`declared-icon-${name}`} />,
}));

// Interpolating `t` over `defaultValue`, so the status line and the override
// labels read as composed English.
vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectLabel: () => ({
    actionLabel: (_o: unknown, _n: unknown, fallback: string) => fallback,
    actionConfirm: (_o: unknown, _n: unknown, fallback?: string) => fallback,
    actionSuccess: (_o: unknown, _n: unknown, fallback?: string) => fallback,
    actionDisabledReason: (_o: unknown, _n: unknown, fallback?: string) => fallback,
  }),
  useObjectTranslation: () => ({
    t: (key: string, options?: any) =>
      String(options?.defaultValue ?? key).replace(
        /\{\{(\w+)\}\}/g,
        (_m: string, name: string) => String(options?.[name] ?? ''),
      ),
    language: 'en',
  }),
  pickLocalized: (value: unknown) => (typeof value === 'string' ? value : ''),
}));

// Reached through a dynamic import by the console sources under test: its first
// load is paid here, at collection (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import { AdapterCtx } from '@object-ui/react';
import { DeclaredActionsBar } from '../DeclaredActionsBar';

const lever = (verb: string, label: string, visible: string, extra: Record<string, unknown> = {}) => ({
  name: `approval_${verb}`,
  label,
  type: 'api',
  method: 'POST',
  target: `/api/v1/approvals/requests/{id}/${verb}`,
  visible,
  locations: ['record_section'],
  ...extra,
});
const DECIDES = 'record.viewer.can_act || has(record.viewer.can_decide_as_standby) && record.viewer.can_decide_as_standby == true';
const ACTIONS = [
  lever('approve', 'Approve', DECIDES, { variant: 'primary' }),
  lever('reject', 'Reject', DECIDES, { variant: 'danger' }),
  lever('reassign', 'Reassign', 'record.viewer.can_act || has(record.viewer.can_override_reassign) && record.viewer.can_override_reassign == true'),
  lever('remind', 'Remind', 'record.viewer.is_submitter'),
  lever('recall', 'Recall', 'record.viewer.is_submitter || record.viewer.can_override'),
] as any[];

function header(viewer: Record<string, unknown>) {
  render(
    <AdapterCtx.Provider value={null as never}>
      <DeclaredActionsBar
        objectName="sys_approval_request"
        record={{ id: 'req_1', status: 'pending', pending_approvers: ['u_chief'], viewer }}
        location="record_section"
        actions={ACTIONS}
        foldOverrides
        headerParts={{ recordRow: <div data-testid="record-row" />, recordMenuItems: null, face: 'row' }}
      />
    </AdapterCtx.Provider>,
  );
}

const NOBODY = { can_act: false, is_submitter: false, can_override: false };

afterEach(() => cleanup());

describe('the header of a record whose request a stand-by approver may decide (objectstack#47725)', () => {
  it('leads with the two decisions, and offers no other lever of the request', async () => {
    header({ ...NOBODY, can_decide_as_standby: true });
    expect(await screen.findByRole('button', { name: 'Approve' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reject' })).toBeInTheDocument();
    for (const name of ['Reassign', 'Remind', 'Recall']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
    expect(screen.queryByTestId('record-row')).toBeNull();
  });

  it.each([
    ['is no stand-by approver', { ...NOBODY, can_decide_as_standby: false }],
    ['is on a server that predates the flag', NOBODY],
  ])("keeps the record's own row for a viewer who %s", async (_who, viewer) => {
    header(viewer);
    await waitFor(() => expect(screen.getByTestId('record-row')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });
});

describe('the header for an administrator who may only hand the request on (objectstack#47665)', () => {
  it('leads with Reassign, and offers no decision', async () => {
    header({ ...NOBODY, named_approvers_only: true, can_override_reassign: true });
    expect(await screen.findByRole('button', { name: /Reassign/ })).toBeInTheDocument();
    for (const name of [/Approve/, /Reject/, /Recall/]) expect(screen.queryByRole('button', { name })).toBeNull();
  });
});
