// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi } from 'vitest';

import { assembleMetadataProtocol } from './plugin.js';
import { ACTIVATION_LEDGER_TABLE } from './migrations/activation-ledger-packageless-index.js';
import { NOTIFICATION_PREFERENCE_TABLE } from './migrations/notification-preference-identity-index.js';
import { SYS_SETTING_TABLE } from './migrations/sys-setting-identity-index.js';
// Pays this dist-resolved dep's first load at collection, never inside a clocked case.
import '@objectstack/lint';

/**
 * `ensureNotificationPreferenceIdentityIndex` is ARMED from the one assembly
 * both protocol mounts share: after every schema-sync pass whatever
 * `runPlatformMigrations` says (#42938), and inside the gated `kernel:ready`
 * handler as the repair for a boot that ran no pass. Its two siblings, on
 * `sys_setting` and `sys_metadata_activation`, ride the same call. The build
 * itself is pinned in its own files; this pins the wiring, over a recording seam
 * (the claim is about which statements a hook issues).
 */
describe('armed from assembleMetadataProtocol', () => {
    /** The assembly over a recording seam; returns the statements each handler of `event` issued. */
    async function statementsOf(event: string, runPlatformMigrations: boolean): Promise<string[]> {
        const statements: string[] = [];
        const execute = async (sql: string) => {
            statements.push(String(sql));
            return [];
        };
        const driver = { execute, raw: execute, config: { client: 'better-sqlite3' } };
        const ql = { registerApp: () => {}, driver, getDriver: () => driver, getDriverForObject: () => driver };
        const hooks: Array<() => unknown> = [];
        const ctx = {
            logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
            registerService: vi.fn(),
            getService: vi.fn(() => undefined),
            getServices: () => new Map(),
            hook: (name: string, handler: () => unknown) => {
                if (name === event) hooks.push(handler);
            },
        } as any;
        assembleMetadataProtocol(ctx, ql, undefined, { runPlatformMigrations });
        for (const handler of hooks) await handler();
        return statements;
    }

    it('asks about sys_notification_preference at kernel:ready when the platform migrations are armed', async () => {
        const statements = await statementsOf('kernel:ready', true);
        expect(statements.some((sql) => sql.includes(NOTIFICATION_PREFERENCE_TABLE))).toBe(true);
    });

    it('issues nothing against it at kernel:ready when they are not (a per-project kernel)', async () => {
        const statements = await statementsOf('kernel:ready', false);
        expect(statements.filter((sql) => sql.includes(NOTIFICATION_PREFERENCE_TABLE))).toEqual([]);
    });

    it.each([true, false])('[#42938] asks about all three tables after a schema-sync pass, with runPlatformMigrations %s', async (gate) => {
        const statements = await statementsOf('objectql:schema-synced', gate);
        for (const table of [NOTIFICATION_PREFERENCE_TABLE, SYS_SETTING_TABLE, ACTIVATION_LEDGER_TABLE]) {
            expect(statements.some((sql) => sql.includes(table)), table).toBe(true);
        }
    });
});
