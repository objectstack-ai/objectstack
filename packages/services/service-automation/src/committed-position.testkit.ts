// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SyncRunLedger } from './sync-run-ledger.js';

/** A `sys_sync_run` ledger whose latest committed run stored `position` for the `crm_api` → `contact.synced_at` pull. */
export function ledgerCommittedAt(position: string | undefined): SyncRunLedger {
    return {
        open: async () => ({ id: 'sync_now' }),
        describe: async () => {},
        lastCommitted: async () => (position === undefined ? undefined : {
            runId: 'sync_before', source: 'crm_api', watermarkField: 'synced_at', targetObject: 'contact', position,
        }),
        commit: async () => {},
        close: async () => {},
    };
}
