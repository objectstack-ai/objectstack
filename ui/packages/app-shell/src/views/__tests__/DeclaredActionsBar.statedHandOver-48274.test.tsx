// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A Reassign tells the server which hand-over the page showed
 * (objectstack#48274): the viewer's own place, or every place still waiting,
 * with the list as the page held it. The server refuses the one that no longer
 * fits; without the statement it read a page that had not refreshed as taking
 * over the whole request.
 *
 * Only the dispatch is stubbed, as in the sibling override suite.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
// Loaded at module top, so no case pays the first load inside its own time limit.
import '@objectstack/formula/eval-permissions';

const executeSpy = vi.fn().mockResolvedValue({ success: true });

// Same doubling strategy as the sibling DeclaredActionsBar suite: only the
// action DISPATCH is stubbed, while the predicate entry (`useCondition` /
// `toPredicateInput`) stays REAL — a stubbed gate would be a second copy of the
// semantics under test (objectui#3835).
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

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectLabel: () => ({
    actionLabel: (_o: unknown, _n: unknown, fallback: string) => fallback,
    actionConfirm: (_o: unknown, _n: unknown, fallback?: string) => fallback,
    actionSuccess: (_o: unknown, _n: unknown, fallback?: string) => fallback,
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

vi.mock('@object-ui/components', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    Button: ({ children, onClick, ...props }: any) => (
      <button onClick={onClick} {...props}>{children}</button>
    ),
    Separator: () => <hr />,
    cn: (...args: any[]) => args.filter(Boolean).join(' '),
  };
});

import { AdapterCtx } from '@object-ui/react';
import { DeclaredActionsBar } from '../DeclaredActionsBar';

const VISIBLE = 'record.viewer.can_act || record.viewer.can_override';
const action = (verb: string, extra: Record<string, unknown> = {}) => ({
  name: `approval_${verb}`, label: verb, type: 'api', method: 'POST',
  target: `/api/v1/approvals/requests/{id}/${verb}`,
  params: [
    { name: 'comment', label: 'Comment', type: 'textarea' },
    { name: 'handOver', type: 'text', visible: 'false' },
    { name: 'seenApprovers', type: 'tags', visible: 'false' },
  ],
  visible: VISIBLE, locations: ['record_section'], ...extra,
});

/** Press one declared action on a row, and read the values its dispatch carries beside the row. */
async function pressed(verb: string, viewer: Record<string, unknown>, extra?: Record<string, unknown>) {
  const view = render(
    <AdapterCtx.Provider value={null as never}>
      <DeclaredActionsBar
        objectName="sys_approval_request"
        record={{ id: 'req_1', status: 'pending', pending_approvers: ['u_ann', 'position:buyer'], viewer }}
        location="record_section"
        actions={[action(verb, extra)] as any[]}
      />
    </AdapterCtx.Provider>,
  );
  executeSpy.mockClear();
  fireEvent.click(screen.getByTestId(`declared-action-approval_${verb}`));
  await waitFor(() => expect(executeSpy).toHaveBeenCalledTimes(1));
  view.unmount();
  const { _rowRecord, ...carried } = executeSpy.mock.calls[0]![0].params;
  expect(_rowRecord.id).toBe('req_1');
  return carried;
}

const HOLDS_A_PLACE = { can_act: true, is_submitter: false, can_override: true };
const OVERRIDES = { can_act: false, is_submitter: false, can_override: true };

beforeEach(() => executeSpy.mockClear());

describe('DeclaredActionsBar: a Reassign states which hand-over it is (objectstack#48274)', () => {
  it('a viewer who holds a place hands over their own, an administrator who is an approver included', async () => {
    expect(await pressed('reassign', HOLDS_A_PLACE)).toEqual({ handOver: 'own_place' });
  });

  it('an administrator who holds none hands over the whole request, with the list the page showed', async () => {
    expect(await pressed('reassign', OVERRIDES)).toEqual({
      handOver: 'whole_request', seenApprovers: ['u_ann', 'position:buyer'],
    });
  });

  it('a row that does not say who the viewer is to it states nothing', async () => {
    expect(await pressed('reassign', { can_override: true })).toEqual({});
  });

  it('an action that declares no such param, from a server that predates it, states nothing', async () => {
    expect(await pressed('reassign', HOLDS_A_PLACE, { params: [{ name: 'comment', type: 'textarea' }] })).toEqual({});
  });

  it('the other decisions carry no such statement', async () => {
    expect(await pressed('approve', OVERRIDES)).toEqual({});
    expect(await pressed('reject', HOLDS_A_PLACE)).toEqual({});
  });
});
