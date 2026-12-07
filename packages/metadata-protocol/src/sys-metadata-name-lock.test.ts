// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39998 follow-up] `lockMetadataName` without a server: which transaction
 * and which dialect it takes the lock on, and the key. The interleaving it
 * exists for runs on a live PostgreSQL in
 * `sys-metadata-name-lock.live-postgres.test.ts`.
 */

import { describe, expect, it, vi } from 'vitest';
import { lockMetadataName, metadataNameLockKey, METADATA_NAME_LOCK_SQL } from './sys-metadata-name-lock.js';

function engineWith(dialectName: string, ambient?: unknown) {
    const execute = vi.fn(async () => []);
    const driver = { dialectName, execute };
    const engine = {
        getDriverForObject: (object: string) => (object === 'sys_metadata' ? driver : undefined),
        txStore: { getStore: () => (ambient === undefined ? undefined : { transaction: ambient }) },
    };
    return { engine, execute };
}

const REF = { type: 'view', name: 'account_list' };

describe('lockMetadataName', () => {
    it('on PostgreSQL, takes the advisory lock on the transaction the context threads', async () => {
        const trx = { trx: 'explicit' };
        const { engine, execute } = engineWith('postgres', { trx: 'ambient' });
        expect(await lockMetadataName(engine, REF, { transaction: trx })).toBe(true);
        expect(execute).toHaveBeenCalledTimes(1);
        expect(execute).toHaveBeenCalledWith(METADATA_NAME_LOCK_SQL, [metadataNameLockKey(REF)], { transaction: trx });
    });

    it('with no context, joins the engine\'s ambient transaction', async () => {
        const ambient = { trx: 'ambient' };
        const { engine, execute } = engineWith('pg', ambient);
        expect(await lockMetadataName(engine, REF)).toBe(true);
        expect(execute).toHaveBeenCalledWith(METADATA_NAME_LOCK_SQL, [metadataNameLockKey(REF)], { transaction: ambient });
    });

    it('outside any transaction runs nothing: a transaction lock would cover nothing', async () => {
        const { engine, execute } = engineWith('postgres');
        expect(await lockMetadataName(engine, REF)).toBe(false);
        expect(execute).not.toHaveBeenCalled();
    });

    it('on SQLite and MySQL runs nothing', async () => {
        for (const dialect of ['sqlite', 'mysql']) {
            const { engine, execute } = engineWith(dialect, { trx: 'ambient' });
            expect(await lockMetadataName(engine, REF)).toBe(false);
            expect(execute).not.toHaveBeenCalled();
        }
    });

    it('a failing lock statement fails the write', async () => {
        const { engine, execute } = engineWith('postgres', { trx: 'ambient' });
        execute.mockRejectedValueOnce(new Error('canceling statement due to lock timeout'));
        await expect(lockMetadataName(engine, REF)).rejects.toThrow('lock timeout');
    });
});

describe('metadataNameLockKey', () => {
    it('is one signed 64-bit key per (type, name), the package not part of it', () => {
        const key = metadataNameLockKey(REF);
        expect(key).toMatch(/^-?\d+$/);
        const n = BigInt(key);
        expect(n >= -(2n ** 63n) && n < 2n ** 63n).toBe(true);
        expect(metadataNameLockKey({ ...REF })).toBe(key);
        expect(metadataNameLockKey({ type: 'view', name: 'account_list2' })).not.toBe(key);
        expect(metadataNameLockKey({ type: 'form', name: 'account_list' })).not.toBe(key);
        // An unambiguous spelling: the boundary between type and name cannot move.
        expect(metadataNameLockKey({ type: 'a', name: 'b:c' })).not.toBe(metadataNameLockKey({ type: 'a:b', name: 'c' }));
    });
});
