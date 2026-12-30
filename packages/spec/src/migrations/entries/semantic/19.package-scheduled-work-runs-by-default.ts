// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// Behaviour only, no shape moves: the default of a deployment variable flips.
// No D2 conversion: whether a deployment wants clock-driven work is its
// operator's decision, and nothing authored or stored records it.
export const entry: SemanticMigration = {
  id: 'package-scheduled-work-runs-by-default',
  surface:
    'jobs[], and every flow that starts on a schedule or a timeRelative sweep, on a deployment that never set '
    + 'OS_AUTOMATION_SCHEDULED_WORK_ENABLED',
  replacement:
    'Decide before the upgrade. To keep scheduled work off, set OS_AUTOMATION_SCHEDULED_WORK_ENABLED=false (also 0, '
    + 'off, no). A host that composes its own kernel may hand it a scheduledWorkPolicy that is off instead, the same one '
    + 'to AppPlugin, StoredPullJobsPlugin, AutomationServicePlugin, ScheduleTriggerPlugin, '
    + 'TimeRelativeTriggerPlugin and MarketplaceInstallLocalPlugin: one left out follows the variable. To run it, leave the variable unset or set it '
    + 'to true. A deployment of several servers also needs a cluster driver that they share, or the variable set to '
    + 'false on all but one. A hosted fleet sets one of the two for every environment before it takes this release.',
  reason:
    'Until now an unset variable meant off, as schedule-flow-acting-organization-required describes: an app that '
    + 'shipped a schedule looked complete and that part of it silently never ran. Unset now means on. A deployment '
    + 'that never set the variable starts running its packaged jobs, schedules and sweeps after the upgrade, and '
    + 'those can write records and send notifications. A value that is neither an on nor an off value still reads '
    + 'as off, and is now reported as a warning. Under the isolated tenancy posture, a pull job that declares no '
    + 'organization refuses the boot only where scheduled work was switched on by name; under the default it is not '
    + 'scheduled, with one error line. Jobs and time triggers now start only once the seed data of that start has '
    + 'finished loading. There is no mechanical rewrite: whether a deployment can afford work on a clock is its '
    + 'operator\'s decision.',
  acceptanceCriteria:
    'os doctor prints the state that was decided for Package-authored scheduled work, with no warning; it reads the variable '
    + 'alone, so where a host policy decided, read the startup summary instead. Where it is '
    + 'on, the startup summary counts the scheduled flows among the bound ones and sys_job lists the packaged jobs as '
    + 'active; where it is off, the startup summary lists the scheduled flows as disabled by deployment policy.',
  relevantWhen: { kind: 'stack-declares', keys: ['jobs', 'flows'] },
};
