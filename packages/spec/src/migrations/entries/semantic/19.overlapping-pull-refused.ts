// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// One pull of a mapping runs at a time (#44184). Notice only: no key changes,
// and a job needs no edit. No `relevantWhen`: what has to answer the refusal is
// host code that calls the service, which no stack shows.
export const entry: SemanticMigration = {
  id: 'overlapping-pull-refused',
  surface:
    'Host code that calls `IAutomationService.pullConnectorSource`, or reads the run of a job that declares `pull`, '
    + 'where two pulls of one mapping can start in one organization at the same time.',
  replacement:
    'Treat a `409 RESOURCE_CONFLICT` whose `details.reason` is `pull_running` or `sync_purge_running` as "not now" and '
    + 'call again later. A job needs no change: that run is skipped (`degraded`, a reason that starts `skipped:`) and '
    + 'its next run pulls.',
  reason:
    'The second pull used to run beside the first, and each could create the rows the source had added, so one source '
    + 'record became two rows and every later change of it was refused with `AMBIGUOUS_MATCH`. With a cluster lock that '
    + 'does not answer, no pull starts (`503 SERVICE_UNAVAILABLE`, `sync_lease_unavailable`).',
  acceptanceCriteria:
    'Two pulls of one mapping started together leave one row per source record, and the caller of the refused one '
    + 'handles `pull_running`.',
};
