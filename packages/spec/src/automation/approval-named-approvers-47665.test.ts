// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47665] An approval step's `namedApproversOnly`, and [#47725] its
 * `standbyApprovers`. The protocol half; what the engine does with them is
 * `plugin-approvals`' `named-approvers` tests.
 */

import { describe, expect, it } from 'vitest';

import { ApprovalNodeApproverSchema, ApprovalNodeConfigSchema } from './approval.zod';
import { FlowSchema } from './flow.zod';

const BASE = { approvers: [{ type: 'manager' }] };
const ON = { ...BASE, namedApproversOnly: true };
const STANDBY = [{ type: 'position', value: 'chief_engineer' }];
const issues = (config: unknown) => ApprovalNodeConfigSchema.safeParse(config).error?.issues ?? [];
const paths = (config: unknown): string[] => issues(config).map((i) => i.path.join('.'));
const escalation = (action: string, extra: Record<string, unknown> = {}) =>
  ({ timeoutHours: 4, action, ...(action === 'reassign' ? { escalateTo: 'chief_engineer' } : {}), ...extra });

describe('[#47665] namedApproversOnly on an approval step', () => {
  it('is a switch, absent after the parse when it is not written', () => {
    expect(ApprovalNodeConfigSchema.parse(BASE)).not.toHaveProperty('namedApproversOnly');
    expect(ApprovalNodeConfigSchema.parse(ON).namedApproversOnly).toBe(true);
    expect(paths({ ...BASE, namedApproversOnly: 'yes' })).toEqual(['namedApproversOnly']);
  });

  it.each([
    ['escalation.action', { escalation: escalation('reassign') }, "'reassign'"],
    ['escalation.action', { escalation: escalation('auto_approve') }, "'auto_approve'"],
    ['escalation.action', { escalation: escalation('auto_reject') }, "'auto_reject'"],
    ['escalation.action', { escalation: escalation('auto_reject', { enabled: false }) }, "'auto_reject'"],
    ['onEmptyApprovers', { onEmptyApprovers: 'auto_approve' }, "'auto_approve'"],
    ['recallBy', { recallBy: 'record_editors' }, "'record_editors'"],
  ])('refuses what would open another way, at %s, naming both keys (%o)', (path, beside, value) => {
    const found = issues({ ...ON, ...beside });
    expect(found.map((i) => [i.code, i.path.join('.')])).toEqual([['custom', path]]);
    for (const named of ['namedApproversOnly', path, value]) expect(found[0]!.message).toContain(named);
    // CONTROL: the same setting stands with the switch off, or not written.
    expect(paths({ ...BASE, ...beside })).toEqual([]);
    expect(paths({ ...ON, ...beside, namedApproversOnly: false })).toEqual([]);
  });

  it('tells the author of the pair with auto_approve what the other routes do', () => {
    const [found] = issues({ ...ON, onEmptyApprovers: 'auto_approve' });
    expect(found!.message).toMatch(/'admin_rescue' \(the default: .* may not decide it themselves\), 'fail', or 'fallback'/);
    const help = String(ApprovalNodeConfigSchema.shape.namedApproversOnly.description);
    for (const said of ['never to themselves', "'admin_rescue'", "'fallback'", "'fail'"]) expect(help).toContain(said);
  });

  it('names every one of them at once', () => {
    expect(paths({ ...ON, escalation: escalation('auto_approve'), onEmptyApprovers: 'auto_approve', recallBy: 'record_editors' }).sort())
      .toEqual(['escalation.action', 'onEmptyApprovers', 'recallBy']);
  });

  it.each([
    ['a deadline that only tells people', { escalation: escalation('notify') }],
    ['the administrators of a step that finds nobody', { onEmptyApprovers: 'admin_rescue' }],
    ['a named fallback', { onEmptyApprovers: 'fallback', fallbackApprovers: [{ type: 'user', value: 'u1' }] }],
    ['a step that does not open', { onEmptyApprovers: 'fail' }],
    ['the submitter as the one who recalls', { recallBy: 'submitter' }],
    ['both exclusions', { excludeSubmitter: true, excludeUsersInFields: ['created_by'] }],
    ['stand-by approvers', { standbyApprovers: STANDBY }],
  ])('stands beside %s', (_label, beside) => {
    expect(paths({ ...ON, ...beside })).toEqual([]);
  });

  it('a flow is refused for the pair, at the key of its step', () => {
    const flow = {
      name: 'change_order', label: 'Change order', type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'gate', type: 'approval', label: 'Gate', config: { ...ON, recallBy: 'record_editors' } },
        { id: 'ok', type: 'end', label: 'Approved' },
        { id: 'no', type: 'end', label: 'Rejected' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'gate' },
        { id: 'e2', source: 'gate', target: 'ok', label: 'approve' },
        { id: 'e3', source: 'gate', target: 'no', label: 'reject' },
      ],
    };
    expect(FlowSchema.safeParse(flow).error?.issues.map((i) => i.path.join('.'))).toEqual(['nodes.1.config.recallBy']);
  });
});

describe('[#47725] standbyApprovers on an approval step', () => {
  it('takes the entries `approvers` takes, and is absent when it is not written', () => {
    expect(ApprovalNodeConfigSchema.parse(BASE)).not.toHaveProperty('standbyApprovers');
    expect(ApprovalNodeConfigSchema.parse({ ...BASE, standbyApprovers: STANDBY }).standbyApprovers)
      .toEqual(STANDBY.map((a) => ApprovalNodeApproverSchema.parse(a)));
  });

  it.each([
    ['an empty list', [], 'standbyApprovers'],
    ['a type no approver has', [{ type: 'anybody' }], 'standbyApprovers.0.type'],
  ])('refuses %s', (_label, value, path) => {
    expect(paths({ ...BASE, standbyApprovers: value })).toEqual([path]);
  });
});
