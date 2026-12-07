// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40004] The unmanaged-copy record over a real engine: `sys_unmanaged_copy`
 * registered on ObjectQL over one SQLite database file, read and written by two
 * records with ledger directories of their own (two containers, or a container
 * before and after a redeploy). The plugin-level doors over the same record
 * (listing, purge, count, uninstall cleanup, the move of on-disk records) are
 * pinned in `marketplace-install-local-install-modes.test.ts`.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysUnmanagedCopy } from './sys-unmanaged-copy.object.js';
import {
    UNMANAGED_COPY_OBJECT,
    UnmanagedCopyRecord,
    type UnmanagedCopyRecordEntry,
} from './marketplace-install-local-unmanaged-copies.js';

const dirs: string[] = [];
const engines: ObjectQL[] = [];
afterEach(async () => {
    for (const e of engines.splice(0)) await e.close().catch(() => {});
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const tempDir = (prefix: string) => {
    const d = mkdtempSync(join(tmpdir(), prefix));
    dirs.push(d);
    return d;
};

/** One engine over the database file at `filename`, with the door's object registered as its init would. */
async function engineOver(filename: string, opts: { register?: boolean } = {}) {
    const ql = new ObjectQL();
    engines.push(ql);
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename }, useNullAsDefault: true });
    await driver.connect();
    ql.registerDriver(driver, true);
    await ql.init();
    if (opts.register !== false) (ql as any).registry.registerObject(SysUnmanagedCopy as never, 'test');
    await ql.syncSchemas();
    return { ql, raw: async () => driver.find(UNMANAGED_COPY_OBJECT, {} as never) as Promise<Record<string, unknown>[]> };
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
