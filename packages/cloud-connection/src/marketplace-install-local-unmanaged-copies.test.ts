// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40004] The unmanaged-copy record over a real engine: `sys_unmanaged_copy`
 * registered on ObjectQL over one SQLite database file, read and written by two
 * records with ledger directories of their own (two containers, or a container
 * before and after a redeploy). The plugin-level doors over the same record
 * (listing, purge, count, uninstall cleanup, the move of on-disk records) are
 * pinned in `marketplace-install-local-install-modes.test.ts`.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '@objectstack/runtime';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import {
    UNMANAGED_COPY_OBJECT,
    UnmanagedCopyRecord,
    type UnmanagedCopyRecordEntry,
} from './marketplace-install-local-unmanaged-copies.js';

const dirs: string[] = [];
const kernels: ObjectKernel[] = [];
afterEach(async () => {
    for (const k of kernels.splice(0)) if (k.getState() === 'running') await k.shutdown().catch(() => {});
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const tempDir = (prefix: string) => {
    const d = mkdtempSync(join(tmpdir(), prefix));
    dirs.push(d);
    return d;
};

/**
 * One container: a kernel with the real ObjectQL plugin over the SQLite file at
 * `filename`, and the install-local door's `init()` run against its services,
 * so `sys_unmanaged_copy` is registered exactly as on a server (ObjectQL's
 * `manifest` service, namespace `sys`). `register: false` runs no door init:
 * the engine then does not hold the object.
 */
async function engineOver(filename: string, opts: { register?: boolean } = {}) {
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as never);
    kernels.push(kernel);
    await kernel.use(new ObjectQLPlugin());
    await kernel.bootstrap();
    const ql = kernel.getService<ObjectQL>('objectql');
    (ql.registry as { logLevel?: string }).logLevel = 'silent';
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename }, useNullAsDefault: true });
    await driver.connect();
    ql.registerDriver(driver, true);
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    if (opts.register !== false) {
        const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: tempDir('door-') });
        await plugin.init({ getService: (name: string) => kernel.getService(name), registerService: () => {}, logger } as never);
        expect(logger.error).not.toHaveBeenCalled();
    }
    await ql.syncSchemas();
    return { ql, logger, raw: async () => driver.find(UNMANAGED_COPY_OBJECT, {} as never) as Promise<Record<string, unknown>[]> };
}

const ENTRY: UnmanagedCopyRecordEntry = {
    baseId: 'com.example.starter-copy',
    sourcePackageId: 'com.example.starter',
    sourceVersion: '1.2.0',
    seeded: true,
    copiedAt: '2026-12-07T00:00:00.000Z',
    copiedBy: 'usr_40004',
    instance: { version: '1.0.0', createdAt: '2026-12-07 00:00:00' },
};

describe('[#40004] the copy record is one row in the environment database', () => {
    it('a record written by one container is what another, with an empty ledger directory, reads; nothing lands on either disk', async () => {
        const db = join(tempDir('unmanaged-copy-db-'), 'env.db');
        const a = await engineOver(db);
        const b = await engineOver(db);
        const dirA = tempDir('copy-a-');
        const dirB = tempDir('copy-b-');
        const recordA = new UnmanagedCopyRecord(dirA, () => a.ql);
        const recordB = new UnmanagedCopyRecord(dirB, () => b.ql);
        expect(recordA.where()).toBe('the environment database (sys_unmanaged_copy)');
        // Registered as the door registers it: a system object of the `sys` namespace, closed to the data API.
        expect(a.ql.registry.getObject(UNMANAGED_COPY_OBJECT)).toMatchObject({ name: UNMANAGED_COPY_OBJECT, isSystem: true });

        await recordA.write(ENTRY);
        expect(await recordB.read(ENTRY.baseId)).toEqual({ entry: ENTRY });
        expect(await recordB.copiesOf('com.example.starter')).toEqual([ENTRY]);
        expect(await recordB.copiesOf('com.example.other')).toEqual([]);
        expect(existsSync(join(dirA, 'unmanaged-copies'))).toBe(false);
        expect(existsSync(join(dirB, 'unmanaged-copies'))).toBe(false);

        // A second write of the same base replaces the row; it never adds one.
        const again = { ...ENTRY, seeded: false, copiedAt: '2026-12-07T01:00:00.000Z', instance: { version: '1.0.0', createdAt: '2026-12-07 01:00:00' } };
        await recordB.write(again);
        expect(await a.raw()).toHaveLength(1);
        expect(await recordA.read(ENTRY.baseId)).toEqual({ entry: again });

        // A record with no instance and no optional members round-trips as it was written.
        const bare: UnmanagedCopyRecordEntry = { baseId: 'starter_two', sourcePackageId: 'com.example.starter', seeded: false, copiedAt: '2026-12-07T02:00:00.000Z' };
        await recordA.write(bare);
        expect(await recordB.read('starter_two')).toEqual({ entry: bare });
        expect((await recordB.copiesOf('com.example.starter')).map((e) => e.baseId)).toEqual(['starter_two', ENTRY.baseId]);

        // Removed on one container, gone for both.
        expect(await recordB.remove(ENTRY.baseId)).toBe(true);
        expect(await recordA.read(ENTRY.baseId)).toEqual({ entry: null });
        expect(await recordA.remove(ENTRY.baseId)).toBe(false);
    });

    it('a record file from before the table is moved into it on first read, once, and its file removed', async () => {
        const db = join(tempDir('unmanaged-copy-db-'), 'env.db');
        const { ql, raw } = await engineOver(db);
        const old = tempDir('copy-old-');
        mkdirSync(join(old, 'unmanaged-copies'), { recursive: true });
        const file = join(old, 'unmanaged-copies', `${ENTRY.baseId}.json`);
        writeFileSync(file, JSON.stringify(ENTRY, null, 2) + '\n');

        const record = new UnmanagedCopyRecord(old, () => ql);
        expect(await record.read(ENTRY.baseId)).toEqual({ entry: ENTRY });
        expect(existsSync(file)).toBe(false);
        expect(await raw()).toHaveLength(1);
        // Read from the table by a container that never had the file.
        expect(await new UnmanagedCopyRecord(tempDir('copy-new-'), () => ql).read(ENTRY.baseId)).toEqual({ entry: ENTRY });
        expect(await record.read(ENTRY.baseId)).toEqual({ entry: ENTRY });
        expect(await raw()).toHaveLength(1);
    });

    it('a write that races another replica\'s insert of the same base lands on that row (the unique index\'s DUPLICATE_RECORD branch)', async () => {
        const db = join(tempDir('unmanaged-copy-db-'), 'env.db');
        const a = await engineOver(db);
        const b = await engineOver(db);
        await new UnmanagedCopyRecord(tempDir('copy-a-'), () => a.ql).write(ENTRY);
        // Replica B read the table before A's insert landed: its first read finds no row.
        let blind = true;
        const racing = new Proxy(b.ql, {
            get(target, key, receiver) {
                if (key === 'find') {
                    return async (object: string, query?: Record<string, unknown>) => {
                        if (blind && object === UNMANAGED_COPY_OBJECT) { blind = false; return []; }
                        return target.find(object as never, query as never);
                    };
                }
                const value = Reflect.get(target, key, receiver);
                return typeof value === 'function' ? value.bind(target) : value;
            },
        });
        const insert = vi.spyOn(b.ql, 'insert');
        const again = { ...ENTRY, seeded: false, copiedAt: '2026-12-07T03:00:00.000Z' };
        await new UnmanagedCopyRecord(tempDir('copy-b-'), () => racing).write(again);
        expect(blind).toBe(false);
        // The insert was tried and refused by the unique index, then the row was updated.
        expect(insert).toHaveBeenCalledTimes(1);
        await expect(insert.mock.results[0]!.value).rejects.toMatchObject({ code: 'DUPLICATE_RECORD' });
        expect(await a.raw()).toHaveLength(1);
        expect(await new UnmanagedCopyRecord(tempDir('copy-c-'), () => a.ql).read(ENTRY.baseId)).toEqual({ entry: again });
    });

    it('a move into the table that fails keeps the file, which still answers, and says so; a later read moves it', async () => {
        const db = join(tempDir('unmanaged-copy-db-'), 'env.db');
        const { ql, raw } = await engineOver(db);
        const old = tempDir('copy-old-');
        mkdirSync(join(old, 'unmanaged-copies'), { recursive: true });
        const file = join(old, 'unmanaged-copies', `${ENTRY.baseId}.json`);
        writeFileSync(file, JSON.stringify(ENTRY, null, 2) + '\n');
        const warn = vi.fn();
        const record = new UnmanagedCopyRecord(old, () => ql, warn);
        const insert = vi.spyOn(ql, 'insert').mockRejectedValueOnce(new Error('database is locked'));
        expect(await record.read(ENTRY.baseId)).toEqual({ entry: ENTRY });
        expect(existsSync(file)).toBe(true);
        expect(await raw()).toHaveLength(0);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining(`${file} could not be moved into sys_unmanaged_copy`));
        // The next read (here the listing's scan) moves it once the insert answers again.
        expect(await record.copiesOf(ENTRY.sourcePackageId)).toEqual([ENTRY]);
        expect(insert).toHaveBeenCalledTimes(2);
        expect(existsSync(file)).toBe(false);
        expect(await raw()).toHaveLength(1);
    });

    it('CONTROL: an engine that does not hold the object keeps the record in the ledger directory, as before', async () => {
        const db = join(tempDir('unmanaged-copy-db-'), 'env.db');
        const { ql } = await engineOver(db, { register: false });
        const dir = tempDir('copy-file-');
        const record = new UnmanagedCopyRecord(dir, () => ql);
        expect(record.where()).toBe(join(dir, 'unmanaged-copies'));
        await record.write(ENTRY);
        expect(readdirSync(join(dir, 'unmanaged-copies'))).toEqual([`${ENTRY.baseId}.json`]);
        expect(await record.read(ENTRY.baseId)).toEqual({ entry: ENTRY });
        // No engine at all: the same directory.
        expect(await new UnmanagedCopyRecord(dir).read(ENTRY.baseId)).toEqual({ entry: ENTRY });
    });
});
