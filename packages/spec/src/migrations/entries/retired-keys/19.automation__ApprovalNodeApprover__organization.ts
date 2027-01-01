// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// ADR-0105 D9: the organization an approver was looked up in. It worked under the
// `group` tenancy posture, which no deployment can request, and in a stack that
// runs without a tenancy service. Tombstoned with
// `retiredKey()`. No D2 conversion: dropping it would ask people of the request's
// own organization whom nobody named. D3: `approval-approver-organization-retired`.
export const entry = 'automation/ApprovalNodeApprover:organization';
