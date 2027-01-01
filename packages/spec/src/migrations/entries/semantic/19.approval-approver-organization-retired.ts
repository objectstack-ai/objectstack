// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// ADR-0105 D9 with its D1 as amended 2026-12-23: the D3 entry for the retired
// `automation/ApprovalNodeApprover:organization`. No D2 conversion carries it, by
// decision: the key is never dropped automatically, because the people to ask in
// its place are for somebody who knows the process to name. So a body already
// stored loads past it with a finding (`AT_REST_TOLERATED_RULES`, whose id is
// this entry's).
export const entry: SemanticMigration = {
  id: 'approval-approver-organization-retired',
  surface:
    '`organization` on an approver of an `approval` node, in `approvers` or `fallbackApprovers`, in any flow, '
    + 'and the exports that served it: `APPROVER_ORG_SYMBOLS`, `ApproverOrgSymbol`, '
    + '`approverTypeIsOrgScoped` from `@objectstack/spec/automation`, and '
    + '`APPROVAL_APPROVER_CROSS_ORG_UNSUPPORTED` from `@objectstack/lint`',
  replacement:
    'No key. Delete `organization` from the approver, and make its `type` and `value` name somebody of the '
    + 'organization the request belongs to. Where somebody at the group approved the request of one company, keep '
    + 'the companies as business units of one organization and name the group\'s position: '
    + '`{ type: \'position\', value: \'cfo\', organization: \'$root\' }` becomes `{ type: \'position\', value: \'cfo\' }`.',
  reason:
    'The key looked an approver up in another organization of the same group, under the `group` tenancy '
    + 'posture, which no deployment can request any more, and in a stack that runs without a tenancy service. Under `single` and `isolated` the '
    + 'step fails when it looks up an approver that carries it. Now a check, a build, a save and a publish refuse the key too. A flow '
    + 'already stored or installed keeps running: it loads with one finding for each such approver, and only the '
    + 'step that carries the key fails, when it looks up that approver. Nothing deletes the key: without it the step asks people of another '
    + 'directory than its author named. Requests that were open before keep the approvers they were opened with.',
  acceptanceCriteria:
    'No approver in any flow carries `organization`, `os validate` passes, no import names one of the removed '
    + 'exports, and the startup log has no line with `approval-approver-organization-retired`. A new request on each '
    + 'changed step is addressed to the people who should decide it.',
  relevantWhen: { kind: 'stack-declares', keys: ['flows'] },
};
