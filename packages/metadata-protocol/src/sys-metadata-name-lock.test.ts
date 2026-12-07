// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39998 follow-up] `lockMetadataName` without a server: which transaction
 * and which dialect it takes the lock on, and the key. The interleaving it
 * exists for runs on a live PostgreSQL in
 * `sys-metadata-name-lock.live-postgres.test.ts`.
 */

import { describe, expect, it, vi } from 'vitest';
import { lockMetadataName, lockMetadataNames, metadataNameLockKey, METADATA_NAME_LOCK_SQL } from './sys-metadata-name-lock.js';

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

describe('[#40196] lockMetadataNames', () => {
    const REFS = [
        { type: 'view', name: 'b_list' },
        { type: 'object', name: 'account' },
        { type: 'view', name: 'a_list' },
        { type: 'object', name: 'account' },
    ];
    const keysCalled = (execute: ReturnType<typeof vi.fn>) =>
        execute.mock.calls.map((c) => (c as unknown as [string, [string]])[1][0]);

    it('takes each name once, in ascending key order, whatever order the batch lists them in', async () => {
        const { engine, execute } = engineWith('postgres', { trx: 'ambient' });
        expect(await lockMetadataNames(engine, REFS)).toBe(3);
        const expected = [...new Set(REFS.map(metadataNameLockKey))].sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1));
        expect(keysCalled(execute)).toEqual(expected);

        // The reverse listing asks for the same keys in the same order.
        const reversed = engineWith('postgres', { trx: 'ambient' });
        await lockMetadataNames(reversed.engine, [...REFS].reverse());
        expect(keysCalled(reversed.execute)).toEqual(expected);
    });

    it('orders by the signed 64-bit value, not by its decimal spelling', async () => {
        const all = Array.from({ length: 40 }, (_, i) => ({ type: 'view', name: `n_${i}` }));
        const { engine, execute } = engineWith('postgres', { trx: 'ambient' });
        await lockMetadataNames(engine, all);
        const keys = keysCalled(execute).map((k) => BigInt(k));
        expect(keys.some((k) => k < 0n) && keys.some((k) => k > 0n)).toBe(true);
        for (let i = 1; i < keys.length; i++) expect(keys[i - 1]! < keys[i]!).toBe(true);
    });

    it('where no lock is taken (no transaction, MySQL), runs nothing and answers 0', async () => {
        for (const [dialect, ambient] of [['postgres', undefined], ['mysql', { trx: 'ambient' }]] as const) {
            const { engine, execute } = engineWith(dialect, ambient);
            expect(await lockMetadataNames(engine, REFS)).toBe(0);
            expect(execute).not.toHaveBeenCalled();
        }
    });
});
