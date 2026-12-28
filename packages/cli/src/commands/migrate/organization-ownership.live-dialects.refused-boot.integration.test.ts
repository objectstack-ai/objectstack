// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46668] A boot the ownership guard refuses adds no unique index to the
 * metadata history, on a real kernel and a real `SqlDriver`.
 *
 * 17.x numbers `event_seq` and an item's `version` per organization, and the
 * environment's own rows apart from them. The refused boot's schema sync used
 * to add `(event_seq)` and `(type, name, version)` as unique indexes, so the
 * operator who went back to 17.x had the first save in a second scope refused.
 * Measured with the published 17.7.0; the rows below are what it writes.
 *
 * Without `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` those cells are named
 * skips. The dogfood-live-databases job runs all three: it selects this file by
 * the `organization-ownership.live-dialects` in its name.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import { ORGANIZATION_OWNERSHIP_MIGRATION_ID, ORGANIZATION_OWNERSHIP_SHAPE_GENERATION } from '@objectstack/spec/system';
import '@objectstack/metadata';
import { DriverPlugin, ORGANIZATION_OWNERSHIP_BOOT_REFUSAL_CODE, OrganizationOwnershipBootGuardPlugin } from '@objectstack/runtime';

const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const MYSQL_URL = process.env.OS_TEST_MYSQL_URL;
const HISTORY = 'sys_metadata_history';
/** The two keys this release adds over the history, as `uniqueKeys` spells them. */
const NEW_KEYS = ['event_seq', 'type,name,version'];

class ProbeDriver extends SqlDriver {
    /** The columns of every unique index on `table`, the primary key left out. */
    async uniqueKeys(table: string): Promise<string[]> {
        return (await this.introspectIndexes(table)).filter((i) => i.unique && !i.primary).map((i) => i.columns.join(',')).sort();
    }
    async plainKeys(table: string): Promise<string[]> {
        return (await this.introspectIndexes(table)).filter((i) => !i.unique).map((i) => i.columns.join(','));
    }
}

const codeIn = (error: unknown): unknown => {
    for (let e = error; e && typeof e === 'object'; e = (e as { cause?: unknown }).cause) {
        if ((e as { code?: unknown }).code === ORGANIZATION_OWNERSHIP_BOOT_REFUSAL_CODE) return ORGANIZATION_OWNERSHIP_BOOT_REFUSAL_CODE;
    }
    return error ? String(error) : null;
};

for (const cell of [
    { id: 'sqlite', label: 'better-sqlite3', available: true },
    { id: 'pg', label: 'live postgres (OS_TEST_POSTGRES_URL)', available: !!PG_URL },
    { id: 'mysql', label: 'live mysql (OS_TEST_MYSQL_URL)', available: !!MYSQL_URL },
] as const) {
    describe.skipIf(!cell.available)(`the unique indexes a boot may not add yet — ${cell.label}`, { timeout: 120_000 }, () => {
        const cleanups: Array<() => Promise<void>> = [];
        afterEach(async () => {
            for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
        });

        /** Opens drivers over one new, empty database of this cell. */
        async function newDatabase(): Promise<() => ProbeDriver> {
            const name = `os_held_unique_${randomUUID().slice(0, 8)}`;
            if (cell.id === 'sqlite') {
                const dir = mkdtempSync(join(tmpdir(), 'os-held-unique-'));
                cleanups.push(async () => rmSync(dir, { recursive: true, force: true }));
                return () => new ProbeDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.db') }, useNullAsDefault: true });
            }
            const config = cell.id === 'pg' ? { client: 'pg', connection: PG_URL } : { client: 'mysql2', connection: MYSQL_URL };
            const [create, drop] = cell.id === 'pg'
                ? ['create schema ??', 'drop schema if exists ?? cascade']
                : ['create database ??', 'drop database if exists ??'];
            const admin = new SqlDriver(config);
            await admin.getKnex().raw(create, [name]);
            cleanups.push(async () => {
                await admin.getKnex().raw(drop, [name]);
                await admin.disconnect();
            });
            if (cell.id === 'pg') return () => new ProbeDriver({ ...config, searchPath: [name] });
            const url = new URL(MYSQL_URL!);
            url.pathname = `/${name}`;
            return () => new ProbeDriver({ client: 'mysql2', connection: url.toString() });
        }

        /** The history as 17.x left it, with the saves of one organization in it. */
        async function seed17(probe: ProbeDriver, opts: { certified?: boolean } = {}): Promise<void> {
            await probe.execute(
                `create table ${HISTORY} (id varchar(64) primary key, organization_id varchar(64), type varchar(64), `
                    + 'name varchar(100), version integer, event_seq integer)',
            );
            await probe.execute(`create unique index uniq_17_seq on ${HISTORY} (organization_id, event_seq)`);
            await save17(probe, 'r1', 'org_first', 'lead_list');
            if (!opts.certified) return;
            await probe.execute(
                'create table sys_migration (id varchar(191) primary key, last_run_at varchar(40), verified_at varchar(40), '
                    + 'applied_at varchar(40), blocking integer, details text)',
            );
            const at = '2026-10-14T00:00:00.000Z';
            const details = JSON.stringify({
                checkpoint: { ceremony: 'ADR-0131 D10', inventoryDigest: 'x', completed: {}, shapeGeneration: ORGANIZATION_OWNERSHIP_SHAPE_GENERATION },
            });
            await probe.getKnex()('sys_migration').insert({
                id: ORGANIZATION_OWNERSHIP_MIGRATION_ID, last_run_at: at, verified_at: at, applied_at: at, blocking: 0, details,
            });
        }

        /** The first save of an item in one scope: 17.x starts both numbers at 1 there. */
        const save17 = (probe: ProbeDriver, id: string, organization: string | null, name: string): Promise<unknown> =>
            probe.getKnex()(HISTORY).insert({ id, organization_id: organization, type: 'view', name, version: 1, event_seq: 1 }).then(() => 'stored');

        async function boot(driver: SqlDriver, opts: { guard: boolean }): Promise<unknown> {
            const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
            await kernel.use(new DriverPlugin(driver));
            await kernel.use(new ObjectQLPlugin());
            if (opts.guard) await kernel.use(new OrganizationOwnershipBootGuardPlugin());
            await kernel.use(new PlatformObjectsPlugin() as never);
            cleanups.push(async () => {
                if (kernel.getState() === 'running') await kernel.shutdown();
                else await driver.disconnect();
            });
            return kernel.bootstrap().then(() => null, codeIn);
        }

        async function rig(opts: { certified?: boolean } = {}) {
            const open = await newDatabase();
            const probe = open();
            cleanups.push(() => probe.disconnect());
            await seed17(probe, opts);
            return { probe, open };
        }

        it('a refused boot leaves both out, and 17.x still saves in every scope', async () => {
            const { probe, open } = await rig();
            expect(await boot(open(), { guard: true })).toBe(ORGANIZATION_OWNERSHIP_BOOT_REFUSAL_CODE);

            expect(await probe.uniqueKeys(HISTORY)).toEqual(['organization_id,event_seq']);
            // The sync did run: the ceremony's columns and the plain indexes are there.
            expect(await probe.plainKeys(HISTORY)).toContain('type,name,recorded_at');

            expect(await save17(probe, 'r2', 'org_second', 'lead_list')).toBe('stored');
            expect(await save17(probe, 'r3', null, 'lead_list')).toBe('stored');
        });

        it('a boot that goes on builds both: a host that composes no guard', async () => {
            const { probe, open } = await rig();
            expect(await boot(open(), { guard: false })).toBeNull();
            expect(await probe.uniqueKeys(HISTORY)).toEqual(expect.arrayContaining(NEW_KEYS));
        });

        it('a certified database builds both, whatever the column does', async () => {
            const { probe, open } = await rig({ certified: true });
            expect(await boot(open(), { guard: true })).toBeNull();
            expect(await probe.uniqueKeys(HISTORY)).toEqual(expect.arrayContaining(NEW_KEYS));
        });

        it('an index an earlier refused boot added stays', async () => {
            const { probe, open } = await rig();
            await probe.execute(`create unique index uniq_${HISTORY}_event_seq on ${HISTORY} (event_seq)`);
            expect(await boot(open(), { guard: true })).toBe(ORGANIZATION_OWNERSHIP_BOOT_REFUSAL_CODE);
            expect(await probe.uniqueKeys(HISTORY)).toEqual(['event_seq', 'organization_id,event_seq']);
        });
    });
}
