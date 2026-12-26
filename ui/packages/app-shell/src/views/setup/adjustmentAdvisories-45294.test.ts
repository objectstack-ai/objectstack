// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45294 — what a change to an app's permission set or position
 * breaks is read off the adjustment door's answer (`advisories`, the metadata
 * save's key) and announced where the change was saved. The pages' own cases
 * are in `PermissionSetAdjust.test.tsx` and `SetupPositionsPage.test.tsx`.
 */

import { describe, expect, it, vi } from 'vitest';
import type { RuntimeAuthoringIssue } from '@object-ui/data-objectstack';
import { submitAdjustment } from './permission-sets/permissionSetAdjustmentWrites.js';
import type { ServedPermissionSetUsage } from './permission-sets/permissionSetsModel.js';
import { submitPositionAdjustment } from './positions/positionWrites.js';
import type { UpgradeFinding } from './upgradeNotices/upgradeNoticesModel.js';
import { runNoticeAction, type NoticeWriteIo } from './upgradeNotices/upgradeNoticesWrites.js';

const FINDING: RuntimeAuthoringIssue = {
  rule: 'flow-decider-write-ungranted',
  path: 'flows.request_approval.nodes[2]',
  where: 'flow "request_approval" › node "Set approved"',
  message: 'node "Set approved" runs as the approver',
  hint: "Declare `runAs: 'system'` on the flow",
  severity: 'warning',
  userMessage: '审批人没有编辑权限',
};
const answering = (data: Record<string, unknown>) => async () =>
  new Response(JSON.stringify({ success: true, data }), { status: 200 });

describe('[#45294] the findings of a saved adjustment', () => {
  it('a permission set: the answer\'s findings, and no key when there is none', async () => {
    const save = (data: Record<string, unknown>) =>
      submitAdjustment({ name: 'crm_sales_user' }, { name: 'crm_sales_user' }, {}, String, answering(data));
    expect(await save({ outcome: 'saved', advisories: [FINDING] })).toMatchObject({ kind: 'saved', advisories: [FINDING] });
    expect(await save({ outcome: 'saved' })).not.toHaveProperty('advisories');
  });

  it('a position: the same', async () => {
    expect(await submitPositionAdjustment('crm_sales_rep', {}, answering({ outcome: 'deleted', advisories: [FINDING] })))
      .toEqual({ kind: 'published', advisories: [FINDING] });
    expect(await submitPositionAdjustment('crm_sales_rep', {}, answering({ outcome: 'deleted' }))).toEqual({ kind: 'published' });
  });

  it('an upgrade notice that writes either row announces them under that row', async () => {
    const announceAdvisories = vi.fn();
    const served = { name: 'crm_sales_user', _packageId: 'crm', objects: {} } as unknown as ServedPermissionSetUsage;
    const io: NoticeWriteIo = {
      announceAdvisories,
      fetchImpl: answering({ outcome: 'deleted', advisories: [FINDING] }),
      sets: [served],
      pairOf: () => 'crm.custom',
      readPositionRow: async () => null,
      fallback: String,
    };
    const notice = (type: UpgradeFinding['type'], name: string) =>
      ({ class: 'orphan_harmless', type, name, package: 'crm', requiresAcknowledgement: false }) as UpgradeFinding;
    expect(await runNoticeAction(notice('permission_extension', 'crm_sales_user'), 'deleteAdjustment', io)).toEqual({ kind: 'done' });
    expect(await runNoticeAction(notice('position_extension', 'crm_sales_rep'), 'deleteAdjustment', io)).toEqual({ kind: 'done' });
    expect(announceAdvisories.mock.calls).toEqual([
      ['permission_extension', 'crm_sales_user', [FINDING]],
      ['position_extension', 'crm_sales_rep', [FINDING]],
    ]);
  });
});
