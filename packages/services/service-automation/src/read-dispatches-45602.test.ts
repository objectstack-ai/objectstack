// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// `AutomationEngine.readDispatches`: how a sweep learns what became of all its
// records' claims. One query for each 500 keys, whatever the ledger holds.

import { describe, it, expect, vi } from 'vitest';
import { assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { AutomationEngine } from './engine.js';
import { ObjectStoreFlowDispatchStore } from './flow-dispatch-store.js';
import type { FlowDispatchStoreEngine } from './flow-dispatch-store.js';

function testLogger() {
    const warn = vi.fn();
    const logger = { info: () => {}, warn, error: () => {}, debug: () => {}, child: () => logger } as any;
    return { logger, warn };
}

/** A ledger table that answers equality and `$in` and refuses a combinator; every query's keys are kept. */
function ledger(rows: Array<Record<string, unknown>>) {
    const reads: string[][] = [];
    const engine: FlowDispatchStoreEngine = {
        async find(_table, options) {
            const where = (options?.where ?? {}) as Record<string, unknown>;
            const wanted = (value: unknown) => (value as { $in?: unknown[] } | null)?.$in ?? [value];
            reads.push(wanted(where.id).map(String));
            const found = rows.filter((row) => Object.entries(where).every(([field, value]) => {
                if (field.startsWith('$')) throw new Error(`this ledger does not implement ${field}`);
                return wanted(value).includes(row[field]);
            }));
            return typeof options?.limit === 'number' ? found.slice(0, options.limit) : found;
        },
        async insert() { throw new Error('a read writes nothing'); },
        async update(_table, data, options) {
            assertEngineUpdateDispatch(data, options);
            throw new Error('a read writes nothing');
        },
    };
    return { engine, reads };
}

const AT = '2026-09-07T08:00:00.000Z';
const row = (id: string, outcome: string | null) => ({ id, dispatched_at: AT, outcome, settled_at: outcome ? AT : null });

describe('AutomationEngine.readDispatches', () => {
    it('answers the claims among the keys in one query and leaves out a key never claimed', async () => {
        const { engine: ql, reads } = ledger([row('a', 'succeeded'), row('b', 'failed'), row('c', null), row('other', 'failed')]);
        const engine = new AutomationEngine(testLogger().logger);
        engine.setFlowDispatchStore(new ObjectStoreFlowDispatchStore(ql));

        const claims = await engine.readDispatches(['a', 'b', 'c', 'never']);
        expect(claims?.map(({ key, outcome }) => [key, outcome])).toEqual([['a', 'succeeded'], ['b', 'failed'], ['c', null]]);
        expect(reads).toEqual([['a', 'b', 'c', 'never']]);
    });

    it('asks for at most 500 keys in one query and loses none of them', async () => {
        const keys = Array.from({ length: 1201 }, (_, i) => `k${i}`);
        const { engine: ql, reads } = ledger(keys.map((key) => row(key, 'succeeded')));
        const claims = await new ObjectStoreFlowDispatchStore(ql).readMany(keys);
        expect(claims.map((c) => c.key)).toEqual(keys);
        expect(reads.map((ids) => ids.length)).toEqual([500, 500, 201]);
        await new ObjectStoreFlowDispatchStore(ql).readMany([]);
        expect(reads).toHaveLength(3);
    });

    it('reads a ledger without `readMany` one key at a time', async () => {
        const read = vi.fn(async (key: string) => (key === 'b' ? null : { key, claimedAt: AT, outcome: 'failed' as const, settledAt: AT }));
        const engine = new AutomationEngine(testLogger().logger);
        engine.setFlowDispatchStore({ claim: async () => true, settle: async () => {}, read });
        expect((await engine.readDispatches(['a', 'b', 'c']))?.map((c) => c.key)).toEqual(['a', 'c']);
        expect(read).toHaveBeenCalledTimes(3);
    });

    it('answers from the in-process claims when no ledger is attached', async () => {
        const engine = new AutomationEngine(testLogger().logger);
        await engine.claim('a');
        await engine.settleDispatch('a', 'failed');
        await engine.claim('b');
        expect((await engine.readDispatches(['a', 'b', 'never']))?.map(({ key, outcome }) => [key, outcome])).toEqual([['a', 'failed'], ['b', null]]);
    });

    it('answers null, and warns of nothing, for a ledger that keeps no outcomes or cannot be asked about them', async () => {
        const { logger, warn } = testLogger();
        const engine = new AutomationEngine(logger);
        const claim = async () => true;
        for (const ledgerOf of [{ claim }, { claim, settle: async () => {} }, { claim, read: async () => null }]) {
            engine.setFlowDispatchStore(ledgerOf);
            expect(await engine.readDispatches(['a'])).toBeNull();
        }
        expect(warn).not.toHaveBeenCalled();
    });

    it.each(['readMany', 'read'] as const)('answers null, and warns once, when `%s` of the ledger fails', async (method) => {
        const { logger, warn } = testLogger();
        const engine = new AutomationEngine(logger);
        engine.setFlowDispatchStore({ claim: async () => true, settle: async () => {}, [method]: async () => { throw new Error('ledger offline'); } });
        expect(await engine.readDispatches(['a', 'b'])).toBeNull();
        expect(warn).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(warn.mock.calls[0])).toContain('ledger offline');
    });
});
