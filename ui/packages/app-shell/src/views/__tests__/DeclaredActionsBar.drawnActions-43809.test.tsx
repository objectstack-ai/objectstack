// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * DeclaredActionsBar tells the record header's host which approval levers the
 * header draws (objectstack#43809, `RecordHeaderState.drawnActions`), so the
 * ⌘K palette lists them ahead of the record's own entries. A lever folded into
 * a closed menu is reported like one drawn as a button; a bar outside the
 * header reports nothing.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, cleanup, waitFor } from '@testing-library/react';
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

import { AdapterCtx } from '@object-ui/react';
import {
  RecordHeaderStateContext,
  type RecordHeaderDrawnAction,
  type RecordHeaderDrawnActions,
} from '@object-ui/components';
// Reached through a dynamic import by the console sources under test: its first
// load is paid here, at collection (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import { DeclaredActionsBar } from '../DeclaredActionsBar';
import { resetApproverDirectoryCache } from '../../hooks/useApproverDirectory';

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
const DECISION_VISIBLE = 'record.viewer.can_act || record.viewer.can_override';
// Declared out of the header's order: the header puts the decisions first.
const ACTIONS = [
  lever('comment', 'Reply', 'record.viewer.can_act', { icon: 'reply' }),
  lever('approve', 'Approve', DECISION_VISIBLE, { variant: 'primary', icon: 'check' }),
  lever('reject', 'Reject', DECISION_VISIBLE, { variant: 'danger' }),
  lever('reassign', 'Reassign', DECISION_VISIBLE),
  lever('recall', 'Recall', 'record.viewer.is_submitter'),
] as any[];

const APPROVER = { can_act: true, is_submitter: false, can_override: false };
const OVERRIDE_ONLY = { can_act: false, is_submitter: false, can_override: true };

function recordingSink() {
  const held = new Map<object, { order: number; actions: readonly RecordHeaderDrawnAction[] }>();
  const sink: RecordHeaderDrawnActions = {
    report(source, actions, order) {
      if (actions) held.set(source, { order, actions });
      else held.delete(source);
    },
  };
  const entries = () => Array.from(held.values()).sort((a, b) => a.order - b.order);
  return { sink, entries, all: () => entries().flatMap((e) => e.actions) };
}

function bar(
  sink: RecordHeaderDrawnActions | undefined,
  viewer: Record<string, unknown>,
  { inHeader = true, actions = ACTIONS }: { inHeader?: boolean; actions?: any[] } = {},
) {
  return (
    <AdapterCtx.Provider value={null as never}>
      <RecordHeaderStateContext.Provider value={{ drawnActions: sink }}>
        <DeclaredActionsBar
          objectName="sys_approval_request"
          record={{
            id: 'req_1',
            status: 'pending',
            pending_approvers: ['u_sales_mgr'],
            pending_approver_names: { u_sales_mgr: 'Sales Manager' },
            viewer,
          }}
          location="record_section"
          actions={actions}
          foldOverrides
          headerParts={inHeader ? { recordRow: null, recordMenuItems: null, face: 'row' } : undefined}
        />
      </RecordHeaderStateContext.Provider>
    </AdapterCtx.Provider>
  );
}

beforeEach(() => {
  executeSpy.mockClear();
  resetApproverDirectoryCache();
});
afterEach(() => cleanup());

describe('the approval levers in the header are reported (objectstack#43809)', () => {
  it('an approver: the decisions, then the levers folded into the closed ⋯, all ahead of the record\'s entries', async () => {
    const { sink, entries, all } = recordingSink();
    render(bar(sink, APPROVER));
    await waitFor(() => expect(all().map((a) => a.key)).toEqual([
      'approval_approve', 'approval_reject', 'approval_comment', 'approval_reassign',
    ]));
    expect(entries().every((entry) => entry.order < 0)).toBe(true);
    // The folded two are drawn in no open menu.
    expect(screen.queryByRole('button', { name: 'Reply' })).toBeNull();
    expect(all()[0]).toMatchObject({ label: 'Approve', icon: 'check', disabled: false });
    expect(all()[0].destructive).toBeFalsy();
    expect(all()[1].destructive).toBe(true);
    // This viewer is not the submitter: no Recall.
    expect(all().some((a) => a.key === 'approval_recall')).toBe(false);
  });

  it('running a folded lever sends what the lever sends', async () => {
    const { sink, all } = recordingSink();
    render(bar(sink, APPROVER));
    await waitFor(() => expect(all().length).toBe(4));
    await act(async () => {
      all().find((a) => a.key === 'approval_comment')!.run();
    });
    await waitFor(() => expect(executeSpy).toHaveBeenCalledTimes(1));
    expect(executeSpy.mock.calls[0][0]).toMatchObject({ name: 'approval_comment' });
  });

  it('an administrator with the override alone: the override labels and mark, not the plain ones', async () => {
    const { sink, all } = recordingSink();
    render(bar(sink, OVERRIDE_ONLY));
    await waitFor(() => expect(all().length).toBe(3));
    for (const action of all()) {
      expect(action.icon).toBe('shield-alert');
      expect(action.label).toMatch(/override/i);
      expect(action.destructive).toBeFalsy();
    }
  });

  it('a lever whose disabled predicate holds is reported off, with its reason', async () => {
    const { sink, all } = recordingSink();
    render(bar(sink, APPROVER, {
      actions: [lever('approve', 'Approve', DECISION_VISIBLE, {
        variant: 'primary',
        disabled: "record.status == 'pending'",
        disabledReason: 'The budget is closed',
      })],
    }));
    await waitFor(() => expect(all()[0]?.disabled).toBe(true));
    expect(all()[0].disabledReason).toBe('The budget is closed');
  });

  it('CONTROL: a bar outside the header reports nothing, and leaving withdraws every lever', async () => {
    const outside = recordingSink();
    const view = render(bar(outside.sink, APPROVER, { inHeader: false }));
    expect(await screen.findByRole('button', { name: 'Approve' })).toBeInTheDocument();
    expect(outside.all()).toEqual([]);
    view.unmount();

    const { sink, all, entries } = recordingSink();
    const drawn = render(bar(sink, APPROVER));
    await waitFor(() => expect(all().length).toBe(4));
    drawn.unmount();
    expect(entries()).toEqual([]);
  });
});
