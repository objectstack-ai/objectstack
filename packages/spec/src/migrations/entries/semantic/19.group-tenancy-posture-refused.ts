// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// ADR-0105 D1 (amended 2026-12-23) closes the `group` posture to deployments.
// Carries no relevance question: the posture is an environment variable of the
// deployment, so no stack can prove the notice irrelevant.
export const entry: SemanticMigration = {
  id: 'group-tenancy-posture-refused',
  surface: 'the environment variable OS_TENANCY_POSTURE set to group, on any host',
  replacement:
    'OS_TENANCY_POSTURE=isolated. Then declare organization on every time-triggered flow and packaged job, replace an '
    + 'API key that carries no organization with one minted in the organization it should reach, and remove '
    + 'organization from the approvers of an approval node. Do not set single on a deployment that holds several '
    + 'organizations: it draws no line between them.',
  reason:
    'The posture is no longer available. The boot is refused, naming the variable and the value to set, under os serve '
    + 'and in a composed kernel, with OS_ALLOW_DEGRADED_TENANCY as without it. The data and the memberships stay as '
    + 'they are and no migration runs; under isolated each person works in one organization at a time and reaches the '
    + 'records of another by switching to it. Companies that work as one organization are modelled as business units '
    + 'under single, on a deployment that holds one organization. A deployment that sets single, isolated, multi or '
    + 'nothing is not affected.',
  acceptanceCriteria:
    'os doctor reports no Tenancy posture error, and os serve starts with OS_TENANCY_POSTURE set to isolated and names '
    + 'no flow or job that declares no organization.',
};
