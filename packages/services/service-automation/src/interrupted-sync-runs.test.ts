// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D7] A server that boots closes the pulls and purges a stopped server
 * left `running`, and leaves those another server still runs. Two servers here
 * are two `SyncLeases` on one lock, over one database.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { MemoryLock } from '@objectstack/service-cluster';
import type { ILock } from '@objectstack/spec/contracts';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';
import { InterruptedSyncRuns } from './interrupted-sync-runs.js';
import { syncRunLeaseKey, type SyncRunLeaseScope } from './sync-lease.js';
import { testLeases } from './sync-lease.testkit.js';
import { ObjectStoreSyncRunLedger, SYNC_RUN_OBJECT } from './sync-run-ledger.js';
import { SysSyncRun } from './sys-sync-run.object.js';

type Rec = Record<string, any>;
const SYS = { isSystem: true, positions: [], permissions: [] };
const TTL = 300;
const ORG = DEFAULT_ORGANIZATION_ID;

const booted: InterruptedSyncRuns[] = [];
afterEach(() => { for (const runs of booted.splice(0)) runs.stop(); });

async function cluster(lock: ILock = new MemoryLock()) {
    const ql: any = new ObjectQL();
    ql.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await ql.init();
    ql.registry.registerObject(SysSyncRun);
    await ql.syncSchemas();
    await installDefaultOrganization(ql);
    const warns: string[] = [];
    const logger = { debug() {}, info() {}, warn: (m: string) => { warns.push(m); }, error() {} } as never;
    const server = () => {
        const leases = testLeases(lock, { ttlMs: TTL, unstatedOrganization: async () => ORG });
        const runs = new InterruptedSyncRuns(ql, leases, logger);
        booted.push(runs);
        return { leases, runs };
    };
    const ledger = new ObjectStoreSyncRunLedger(ql);
    return {
        ql, lock, server, warns,
        pull: async (mapping: string, mappingPackage?: string) => (await ledger.open({ mapping, ...(mappingPackage ? { mappingPackage } : {}) }, new Date(), undefined, 'copy')).id,
        status: async (id: string) => {
            const [row] = await ql.find(SYNC_RUN_OBJECT, { where: { id }, context: SYS }) as Rec[];
            return [row.status, row.failure_reason ?? null];
        },
    };
}

describe('InterruptedSyncRuns', () => {
    it('leaves the run another server holds, past several lives of its lease, and closes the one a stopped server left', async () => {
        const c = await cluster();
        const [running, left] = [await c.pull('live', 'com.acme'), await c.pull('dead', 'com.acme')];
        const lease = await c.server().leases.run({ kind: 'mapping', mapping: 'live', mappingPackage: 'com.acme' });
        const booting = c.server();
        expect(await booting.runs.close()).toBe(1);
        expect(await c.status(left)).toEqual(['failed', 'interrupted']);
        // Judged again once the lease's life is over (2 s here), and still held.
        await new Promise((r) => setTimeout(r, 2600));
        expect(await c.status(running)).toEqual(['running', null]);
        // The boot gave back what it took, so the mapping can be pulled.
        const next = await booting.leases.run({ kind: 'mapping', mapping: 'dead', mappingPackage: 'com.acme' });
        expect(next).not.toBeNull();
        await next!.release();
        await lease!.release();
    });

    it('a server restarted before its old lease lapsed closes its own run once it has', async () => {
        const c = await cluster();
        const id = await c.pull('m');
        // A server that died holding it: nothing renews.
        await c.lock.acquire(syncRunLeaseKey({ kind: 'mapping', mapping: 'm', organizationId: ORG }), { ttlMs: TTL });
        expect(await c.server().runs.close()).toBe(0);
        expect(await c.status(id)).toEqual(['running', null]);
        await vi.waitFor(async () => expect(await c.status(id)).toEqual(['failed', 'interrupted']), { timeout: 5000 });
    });

    it.each<[string, Rec, SyncRunLeaseScope]>([
        ['purge', { mapping: 'm', mapping_package: 'com.acme' }, { kind: 'mapping', mapping: 'm', mappingPackage: 'com.acme', organizationId: ORG }],
        ['purge_without_package', { mapping: 'm' }, { kind: 'without_package', mapping: 'm', organizationId: ORG }],
        ['purge_without_source', { mapping: '(no source)' }, { kind: 'without_source', object: 'copy', organizationId: ORG }],
    ])('leaves a running %s, by the lease that purge holds', async (operation, row, scope) => {
        const c = await cluster();
        await c.ql.insert(SYNC_RUN_OBJECT, {
            id: 'p', operation, target_object: 'copy', organization_id: ORG, status: 'running', started_at: new Date().toISOString(), holds_position: false, ...row,
        }, { context: SYS });
        const lease = await c.server().leases.run(scope);
        expect(await c.server().runs.close()).toBe(0);
        expect(await c.status('p')).toEqual(['running', null]);
        await lease!.release();
        expect(await c.server().runs.close()).toBe(1);
    });

    it('a lock that does not answer closes nothing, says so, and the rows are judged again', async () => {
        const real = new MemoryLock();
        let down = true;
        const c = await cluster({ acquire: async (key: string, opts: never) => { if (down) throw new Error('lock down'); return real.acquire(key, opts); } } as unknown as ILock);
        const id = await c.pull('m');
        expect(await c.server().runs.close()).toBe(0);
        expect(await c.status(id)).toEqual(['running', null]);
        expect(c.warns.join()).toContain('did not answer');
        down = false;
        await vi.waitFor(async () => expect(await c.status(id)).toEqual(['failed', 'interrupted']), { timeout: 5000 });
    });
});
