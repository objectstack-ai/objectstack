// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// ADR-0153 D8 narrows a job's organization for the pull form only: required
// under every walled posture, where `group` used to arm the job without one. No
// D2 conversion: which organization a sync writes into is a fact about the
// deployment, and a guessed one is worse than a refusal.
export const entry: SemanticMigration = {
  id: 'pull-job-organization-required-under-walled-posture',
  surface:
    'jobs[].organization on an enabled job with a pull, on a deployment whose tenancy posture is isolated or group',
  replacement:
    "Declare the organization the pull runs in on the job: organization: '<sys_organization.id>'. Rows wanted in "
    + 'several organizations are one pull job per organization.',
  reason:
    'A scheduled pull has no session to inherit an organization from. Under group such a job was armed with none and '
    + 'every run of it failed when it opened its run record, before anything was read; under isolated it was skipped with an error '
    + 'line. With packaged scheduled work switched on by name (OS_AUTOMATION_SCHEDULED_WORK_ENABLED=true, or a host policy) the boot is '
    + 'now refused, naming the jobs; where it runs only by default the server starts, the job alone is not scheduled, and one error '
    + 'line names it; and the package install door refuses such a package 422 VALIDATION_ERROR whether or not it is '
    + 'switched on. A package an earlier release installed still loads after a restart: its job is not scheduled, with '
    + 'one error line. body and handler jobs keep their rule, and a single deployment owes no declaration. There is no '
    + 'mechanical rewrite: which organization a sync writes into is the deployment\'s own fact.',
  acceptanceCriteria:
    'With OS_TENANCY_POSTURE set to the deployment\'s posture and OS_AUTOMATION_SCHEDULED_WORK_ENABLED=true, os start '
    + 'comes up and its log carries no NOT SCHEDULED line for a pull job; os package install of the package answers '
    + 'success.',
  relevantWhen: { kind: 'stack-declares', keys: ['jobs'] },
};
