// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// Under a walled posture a pull writes rows of its job's organization only
// (ADR-0153 D8). A semantic entry and not a conversion: which organizations a
// source holds rows of, and so which jobs replace the one, is in the source's
// data and not in the stack.
export const entry: SemanticMigration = {
  id: 'pull-writes-its-jobs-organization-only',
  surface:
    'A `mapping` a job pulls (it has a `connectorSource` or a `datasourceSource`) whose `fieldMapping[].target` names '
    + 'the organization column of the target object (`organization_id`, or its `tenancy.tenantField`), on a deployment that runs the '
    + '`isolated` tenancy posture.',
  replacement:
    'Declare one job per organization, each with its own `organization` and reading that organization\'s rows only, and '
    + 'remove the `fieldMapping` entry that writes the organization column: every row a pull writes gets the '
    + 'organization of its job. An entry whose value is always the job\'s own organization may stay.',
  reason:
    'The job\'s organization is the one a pull writes into (ADR-0153 D8). Under `isolated`, where a mapping '
    + 'gives another organization, that row is refused and listed with the row code `ORGANIZATION_MISMATCH`, the other '
    + 'rows are written, and the run ends `degraded`. A pull that names no organization is refused there '
    + '(`job_organization_missing`). `single` has no such rule.',
  acceptanceCriteria:
    'On an `isolated` deployment, one pull of every sourced mapping that writes the organization column '
    + 'completes, and its `sys_sync_run` row lists no refused row with the code `ORGANIZATION_MISMATCH`.',
  relevantWhen: { kind: 'stack-declares', keys: ['mappings'] },
};
