/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The approval decision panel draws the request's own route, `flow_route`
 * (objectstack#26668), never the flow graph's trunk (objectstack#26563).
 *
 * The panel used to draw the bound row's `flow_steps` through
 * `ApprovalStepLine` (objectui#12491). That field is the flow graph's trunk:
 * the server walks the flow from its start preferring `approve`, then `true`,
 * then the first edge. So a request a decision routed elsewhere was drawn on
 * rungs it never visits. The reported case, hotclm's `contract_approval`
 * routed manager → finance only, read "直属上级 · 法务负责人 + 财务负责人（会签） ·
 * 分管领导 · 总经理" while the request waited on the finance controller. #26563
 * stopped drawing the line; the approvals get now serves the route itself, so
 * the line is back, drawn from that.
 *
 * ## What is asserted
 *
 * The reported row, served its trunk and its route, draws the route's two
 * rungs and none of the trunk's others; a decided row draws its route; a row
 * served no route draws no line, whatever its trunk reads; the line sits above
 * the tally and the decisions. The step line's own layout contract (vertical,
 * no width pinning, no scroller, the same classes at every step count, the
 * connector tint) is pinned over the same `ApprovalStepLine` markup in
 * `RecordApprovalsPanel.stepProgressVertical.test.tsx`. The declared actions
 * bar is doubled.
 *
 * objectstack#35863: a decided request's route carries `outcome`, where the
 * record's approval stands now; one line under the decided step says it, and
 * nothing is drawn when no outcome is served.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';

vi.mock('../DeclaredActionsBar.js', () => ({
  DeclaredActionsBar: () => <div data-testid="declared-actions-probe" />,
}));

// The submitted-record card's lazy detail surface: loaded here, at collection,
// so no clocked case pays its first transform.
import '@object-ui/plugin-detail';
import { RecordContextProvider } from '@object-ui/react';
import { builtInLocales } from '@object-ui/i18n/locales';
import { ApprovalDecisionRenderer } from './ApprovalDecisionPanel';
import type { ApprovalRequestLite } from '../../hooks/useRecordApprovals';

type Step = NonNullable<ApprovalRequestLite['flow_steps']>[number];
type Route = NonNullable<ApprovalRequestLite['flow_route']>;

/** The line's accessible name: the `en` pack's `approvalsInbox.stepProgress` row. */
const STEP_LINE_NAME = (builtInLocales as unknown as { en: { approvalsInbox: { stepProgress: string } } })
  .en.approvalsInbox.stepProgress;

/** The reported route's rungs, labels verbatim from the hotclm report. */
const MANAGER = '直属上级';
const JOINT = '法务负责人 + 财务负责人（会签）';
const EXECUTIVE = '分管领导';
const GM = '总经理';
const FINANCE = '财务负责人';

/**
 * The trunk `attachFlowSteps` served for that request: its walk takes the
 * first branch of the routing decision, so the request's own node
 * (`finance_only`) is not on it and nothing is marked current.
 */
const SERVED_TRUNK: Step[] = [
  { id: 'manager_review', label: MANAGER, state: 'upcoming' },
  { id: 'legal_finance_joint', label: JOINT, state: 'upcoming' },
  { id: 'executive_signoff', label: EXECUTIVE, state: 'upcoming' },
  { id: 'gm_signoff', label: GM, state: 'upcoming' },
];

/** The route the get serves for that request: the manager passed, finance current, a gateway ahead. */
const SERVED_ROUTE: Route = {
  steps: [
    { id: 'manager_review', label: MANAGER, state: 'done' },
    { id: 'finance_only', label: FINANCE, state: 'current' },
  ],
  ahead: 'undecided',
};

/** The request as the approvals get serves it to the page. */
function requestRow(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'areq_26563',
    process_name: 'flow:contract_approval',
    process_label: '合同审批',
    object_name: 'contract',
    record_id: 'ctr_1',
    status: 'pending',
    submitter_id: 'u_submitter',
    submitter_name: 'Zhou Ming',
    flow_run_id: 'run_1',
    flow_node_id: 'finance_only',
    current_step: 'finance_only',
    step_label: FINANCE,
    pending_approvers: [],
    viewer: { can_act: false, is_submitter: false, can_override: false },
    flow_steps: SERVED_TRUNK,
    flow_route: SERVED_ROUTE,
    ...extra,
  };
}

function mount(data: Record<string, unknown>): HTMLElement {
  render(
    <RecordContextProvider objectName="sys_approval_request" recordId={String(data.id)} data={data}>
      <ApprovalDecisionRenderer />
    </RecordContextProvider>,
  );
  return screen.getByTestId('approval-decision-panel');
}

afterEach(() => {
  cleanup();
});

/** Each drawn step's label, in order. */
function lineLabels(panel: HTMLElement): string[] {
  const line = within(panel).getByLabelText(STEP_LINE_NAME);
  // A row is the marker column, then the label.
  return within(line).getAllByRole('listitem').map((li) => li.children[1]?.textContent ?? '');
}

describe('ApprovalDecisionPanel — the step line draws the served route (objectstack#26668)', () => {
  it('the reported request draws its route, manager then finance only, and none of the trunk\'s other rungs', () => {
    const panel = mount(requestRow());
    expect(lineLabels(panel)).toEqual([MANAGER, FINANCE]);
    const line = within(panel).getByLabelText(STEP_LINE_NAME);
    for (const rung of [JOINT, EXECUTIVE, GM]) {
      expect(within(line).queryByText(rung)).toBeNull();
    }
    // The bound request's rung is the current one: bold, numbered, not checked.
    const rows = within(line).getAllByRole('listitem');
    expect(within(rows[1]).getByText(FINANCE).className).toContain('font-medium');
    expect(rows[1]).toHaveTextContent('2');
  });

  it('a decided request draws its route too, every step done', () => {
    const panel = mount(requestRow({
      status: 'approved',
      flow_steps: SERVED_TRUNK.map((s) => ({ ...s, state: 'done' })),
      flow_route: { steps: SERVED_ROUTE.steps.map((s) => ({ ...s, state: 'done' })), ahead: 'decided' },
    }));
    expect(lineLabels(panel)).toEqual([MANAGER, FINANCE]);
  });

  it('a row served no route draws no line, whatever its trunk reads', () => {
    const panel = mount(requestRow({ flow_route: undefined }));
    expect(within(panel).queryByLabelText(STEP_LINE_NAME)).toBeNull();
    for (const rung of [MANAGER, JOINT, EXECUTIVE, GM]) {
      expect(within(panel).queryByText(rung)).toBeNull();
    }
    expect(within(panel).getByTestId('declared-actions-probe')).toBeTruthy();
  });

  it('the decisions sit on top; the line sits above the tally, both in the progress card of the rail (objectstack#34588)', () => {
    const panel = mount(requestRow({ decision_progress: { behavior: 'quorum', got: 1, need: 2 } }));
    const progressCard = within(panel).getByTestId('approval-decision-progress');
    const line = within(progressCard).getByLabelText(STEP_LINE_NAME);
    const bar = within(progressCard).getByRole('progressbar');
    const actions = within(panel).getByTestId('declared-actions-probe');
    // DOCUMENT_POSITION_FOLLOWING: the argument comes after the receiver.
    expect(actions.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(line.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('ApprovalDecisionPanel — a decided request draws its own step and its decision (objectstack#35730)', () => {
  const EN = (builtInLocales as unknown as { en: { approvalsInbox: Record<string, string> } }).en.approvalsInbox;
  /** A decided first step, or a decided one-step flow: the route is the request's own step alone. */
  const decided = (status: string, steps: Route['steps'] = [{ id: 'finance_only', label: FINANCE, state: 'current' }]) =>
    requestRow({
      status,
      flow_route: { steps: steps.map((s, i) => (i === steps.length - 1 && status === 'approved' ? { ...s, state: 'done' } : s)), ahead: 'decided' },
    });

  it.each([
    ['approved', EN.statusApproved],
    ['rejected', EN.statusRejected],
    ['returned', EN.statusReturned],
    ['recalled', EN.statusRecalled],
    ['cancelled', EN.statusCancelled],
  ])('a single-step request decided %s draws its one step, marked with the decision', (status, word) => {
    const card = within(mount(decided(status))).getByTestId('approval-decision-progress');
    const rows = within(within(card).getByLabelText(STEP_LINE_NAME)).getAllByRole('listitem');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveAttribute('data-decision', status);
    expect(rows[0]).toHaveTextContent(FINANCE);
    expect(word).toBeTruthy();
    expect(within(rows[0]).getByText(word)).toBeTruthy();
    // Decided, so never drawn as the step in progress: no amber marker, no number.
    expect(rows[0].innerHTML).not.toContain('bg-amber-500');
    expect(rows[0]).not.toHaveTextContent('1');
  });

  it('a request rejected at its second step draws the passed step done and its own step rejected', () => {
    const panel = mount(decided('rejected', [
      { id: 'manager_review', label: MANAGER, state: 'done' },
      { id: 'finance_only', label: FINANCE, state: 'current' },
    ]));
    const rows = within(within(panel).getByLabelText(STEP_LINE_NAME)).getAllByRole('listitem');
    expect(rows.map((r) => r.getAttribute('data-decision'))).toEqual([null, 'rejected']);
    expect(within(rows[1]).getByText(FINANCE).className).not.toContain('font-medium');
  });

  it('a decision word wraps with the column: no width pinning at phone width', () => {
    const panel = mount(decided('returned'));
    const word = within(panel).getByText(EN.statusReturned);
    expect(word.className.split(/\s+/)).not.toContain('shrink-0');
    expect(word.className.split(/\s+/)).not.toContain('whitespace-nowrap');
    expect(word.className.split(/\s+/)).toContain('break-words');
  });

  it('a pending request with one step still draws no line', () => {
    const panel = mount(requestRow({
      decision_progress: { behavior: 'quorum', got: 0, need: 2 },
      flow_route: { steps: [{ id: 'finance_only', label: FINANCE, state: 'current' }], ahead: 'end' },
    }));
    expect(within(panel).getByTestId('approval-decision-progress')).toBeTruthy();
    expect(within(panel).queryByLabelText(STEP_LINE_NAME)).toBeNull();
  });

  it('a progress card with nothing to show is not drawn', () => {
    const pendingAlone = mount(requestRow({
      flow_route: { steps: [{ id: 'finance_only', label: FINANCE, state: 'current' }], ahead: 'end' },
    }));
    expect(within(pendingAlone).queryByTestId('approval-decision-progress')).toBeNull();
    cleanup();
    const decidedNoRoute = mount(requestRow({ status: 'rejected', flow_route: undefined }));
    expect(within(decidedNoRoute).queryByTestId('approval-decision-progress')).toBeNull();
  });
});

describe('ApprovalDecisionPanel — a decided request says where the approval stands now (objectstack#35863)', () => {
  const EN = (builtInLocales as unknown as { en: { approvalsInbox: Record<string, string> } }).en.approvalsInbox;
  const fill = (key: string, vars: Record<string, string>) =>
    EN[key].replace(/\{\{(\w+)\}\}/g, (_, name: string) => vars[name] ?? '');
  /** The manager's request, decided at the first step of the reported route. */
  const decidedAtManager = (status: string, outcome: Route['outcome']) => requestRow({
    id: 'areq_mgr',
    status,
    flow_node_id: 'manager_review',
    current_step: 'manager_review',
    step_label: MANAGER,
    flow_route: {
      steps: [{ id: 'manager_review', label: MANAGER, state: status === 'approved' ? 'done' : 'current' }],
      ahead: 'decided',
      ...(outcome ? { outcome } : {}),
    },
  });
  const outcomeLine = (panel: HTMLElement) => within(panel).queryByTestId('approval-step-outcome');

  it('decided at step 1 while step 2 is pending: the line names step 2 and that it waits on a decision', () => {
    const panel = mount(decidedAtManager('approved', {
      step: { id: 'finance_only', label: FINANCE }, status: 'pending', ended: false,
    }));
    const line = outcomeLine(panel);
    expect(line).toHaveTextContent(fill('outcomeWaiting', { step: FINANCE }));
    // Under the step line, and never one of its steps.
    const steps = within(panel).getByLabelText(STEP_LINE_NAME);
    expect(steps.compareDocumentPosition(line!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(steps).getAllByRole('listitem')).toHaveLength(1);
  });

  it('decided at the last step and the run ended: the line says the approval ended here', () => {
    const panel = mount(decidedAtManager('approved', { status: 'approved', ended: true }));
    expect(outcomeLine(panel)).toHaveTextContent(EN.outcomeEndedHere);
  });

  it('went on and ended at a later step: the line names that step and its decision', () => {
    const panel = mount(decidedAtManager('approved', {
      step: { id: 'finance_only', label: FINANCE }, status: 'rejected', ended: true,
    }));
    expect(outcomeLine(panel)).toHaveTextContent(fill('outcomeEndedAt', { step: FINANCE, decision: EN.statusRejected }));
  });

  it('went on and a later step stands decided while the run goes on: the line names that step and its decision', () => {
    const panel = mount(decidedAtManager('approved', {
      step: { id: 'finance_only', label: FINANCE }, status: 'returned', ended: false,
    }));
    expect(outcomeLine(panel)).toHaveTextContent(fill('outcomeNow', { step: FINANCE, decision: EN.statusReturned }));
  });

  it('no outcome served, or an outcome with nothing to say: no line, and the step line as before', () => {
    const none = mount(decidedAtManager('approved', undefined));
    expect(outcomeLine(none)).toBeNull();
    expect(within(none).getByLabelText(STEP_LINE_NAME)).toBeTruthy();
    cleanup();
    const notEnded = mount(decidedAtManager('rejected', { status: 'rejected', ended: false }));
    expect(outcomeLine(notEnded)).toBeNull();
  });

  it('a pending route never draws the line, even if an outcome were served', () => {
    const panel = mount(requestRow({
      flow_route: { ...SERVED_ROUTE, outcome: { step: { id: 'x', label: 'X' }, status: 'pending', ended: false } },
    }));
    expect(within(panel).getByLabelText(STEP_LINE_NAME)).toBeTruthy();
    expect(outcomeLine(panel)).toBeNull();
  });

  it('every locale pack carries the four outcome rows', () => {
    const packs = builtInLocales as unknown as Record<string, { approvalsInbox?: Record<string, string> }>;
    for (const [locale, pack] of Object.entries(packs)) {
      for (const key of ['outcomeWaiting', 'outcomeNow', 'outcomeEndedAt', 'outcomeEndedHere']) {
        expect(pack.approvalsInbox?.[key], `${locale} approvalsInbox.${key}`).toBeTruthy();
      }
    }
  });
});
