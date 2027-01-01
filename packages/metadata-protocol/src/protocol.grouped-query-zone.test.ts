// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45463] A grouped `findData` names its caller's reference zone to the engine,
 * so its date groups are cut on the days its own filter reads. Measured before,
 * in Asia/Shanghai: a query for December counted a record of 1 December 06:00
 * in November, a month its filter leaves out. The answer over a real database is
 * pinned in dogfood's `analytics-timezone.dogfood.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
// The protocol reaches a dynamic `import('@objectstack/lint')` (metadata diagnostics): pay its load at collection.
import '@objectstack/lint';
import { ObjectStackProtocolImplementation } from './protocol.js';

const DEAL = { name: 'deal', fields: { closed_at: { name: 'closed_at', type: 'datetime' } } };

describe('[#45463] findData: the zone of a grouped query', () => {
    it.each([['Asia/Shanghai'], [undefined]])('is the caller\'s own: %s', async (timezone) => {
        const aggregate = vi.fn(async (_object: string, _query: Record<string, unknown>) => [] as unknown[]);
        const p = new ObjectStackProtocolImplementation({
            registry: { getObject: (n: string) => (n === 'deal' ? DEAL : undefined) },
            aggregate,
        } as any);
        await p.findData({
            object: 'deal',
            query: { groupBy: [{ field: 'closed_at', dateGranularity: 'month' }], aggregations: [{ function: 'count', alias: 'n' }] },
            context: { userId: 'u1', timezone },
        } as never);
        expect(aggregate).toHaveBeenCalledTimes(1);
        expect(aggregate.mock.calls[0][1].timezone).toBe(timezone);
    });
});

describe('[#47142] findData: a grouped query with orderBy', () => {
    const door = (aggregate: (object: string, query: any, options?: any) => Promise<unknown[]>) => new ObjectStackProtocolImplementation({
        registry: { getObject: (n: string) => (n === 'deal' ? DEAL : undefined) },
        aggregate,
    } as any);
    const query = { groupBy: ['closed_at'], aggregations: [{ function: 'count', alias: 'n' }], orderBy: [{ field: 'n', order: 'desc' }], limit: 1 };
    const ORDER_CUT = Symbol.for('objectstack.objectql.aggregateOrderCut');

    it('hands the engine the order and the limit, and answers its count of every group', async () => {
        const aggregate = vi.fn(async (_object: string, _query: any, options?: any) => {
            options[ORDER_CUT].outcome = { kind: 'served', totalGroups: 3 };
            return [{ closed_at: null, n: 2 }];
        });
        expect(await door(aggregate).findData({ object: 'deal', query } as never))
            .toEqual({ object: 'deal', records: [{ closed_at: null, n: 2 }], total: 3, hasMore: true });
        const [, handed, options] = aggregate.mock.calls[0]!;
        expect(options[ORDER_CUT]).toMatchObject({ orderBy: [{ field: 'n', order: 'desc' }], limit: 1, declaredOptionOrder: true });
        expect(handed).not.toHaveProperty('orderBy');
    });

    it('rows the engine did not order are a fault, never an answer', async () => {
        const err: any = await door(async () => [{ closed_at: null, n: 2 }]).findData({ object: 'deal', query } as never).then(() => null, (e) => e);
        expect({ code: err?.code, status: err?.status }).toEqual({ code: 'INTERNAL_ERROR', status: 500 });
    });

    const { orderBy: _orderBy, limit: _limit, ...whole } = query;

    it('[#47173] a limit and no orderBy asks for the group keys\' order and may be declined; then the groups are read unordered', async () => {
        const aggregate = vi.fn(async (_object: string, _query: any, options?: any) => {
            if (!options) return [{ closed_at: null, n: 2 }, { closed_at: 'x', n: 1 }];
            options[ORDER_CUT].declined = { reason: 'no statement orders them' };
            return [];
        });
        expect(await door(aggregate).findData({ object: 'deal', query: { ...whole, limit: 1 } } as never))
            .toEqual({ object: 'deal', records: [{ closed_at: null, n: 2 }], total: 2, hasMore: true });
        expect(aggregate).toHaveBeenCalledTimes(2);
        expect(aggregate.mock.calls[0]![2][ORDER_CUT]).toMatchObject({ orderBy: [], limit: 1, declinable: true });
        expect(aggregate.mock.calls[1]).toHaveLength(2);
    });

    it('[#47173] an offset and no orderBy asks for the same order, and may not be declined', async () => {
        const aggregate = vi.fn(async (_object: string, _query: any, options?: any) => {
            options[ORDER_CUT].outcome = { kind: 'served', totalGroups: 3 };
            return [{ closed_at: 'x', n: 1 }];
        });
        expect(await door(aggregate).findData({ object: 'deal', query: { ...whole, limit: 1, offset: 1 } } as never))
            .toEqual({ object: 'deal', records: [{ closed_at: 'x', n: 1 }], total: 3, hasMore: true });
        expect(aggregate.mock.calls[0]![2][ORDER_CUT]).toMatchObject({ orderBy: [], limit: 1, offset: 1 });
        expect(aggregate.mock.calls[0]![2][ORDER_CUT]).not.toHaveProperty('declinable');
    });

    it('[#47409] `limit: 0` is a limit: no group, and the count of every group — ordered or not', async () => {
        const served = vi.fn(async (_object: string, _query: any, options?: any) => {
            options[ORDER_CUT].outcome = { kind: 'served', totalGroups: 3 };
            return [{ closed_at: null, n: 2 }];
        });
        for (const asked of [{ ...query, limit: 0 }, { ...whole, limit: 0 }]) {
            expect(await door(served).findData({ object: 'deal', query: asked } as never))
                .toEqual({ object: 'deal', records: [], total: 3, hasMore: true });
        }
        // The count rides on a row of the cut, so one is read for it, never the whole set.
        expect(served.mock.calls.map((c) => c[2][ORDER_CUT].limit)).toEqual([1, 1]);

        // An engine that declines the order reads every group; none is served here either.
        const declined = async (_object: string, _query: any, options?: any) => {
            if (!options) return [{ closed_at: null, n: 2 }, { closed_at: 'x', n: 1 }];
            options[ORDER_CUT].declined = { reason: 'no statement orders them' };
            return [];
        };
        expect(await door(declined).findData({ object: 'deal', query: { ...whole, limit: 0 } } as never))
            .toEqual({ object: 'deal', records: [], total: 2, hasMore: true });
    });

    // With a `limit` this control moved: the first page now takes the group keys' order, above.
    it('CONTROL — no orderBy, limit or offset: the engine is handed no read option', async () => {
        const aggregate = vi.fn(async () => [{ closed_at: null, n: 2 }, { closed_at: 'x', n: 1 }]);
        expect(await door(aggregate).findData({ object: 'deal', query: whole } as never))
            .toEqual({ object: 'deal', records: [{ closed_at: null, n: 2 }, { closed_at: 'x', n: 1 }], total: 2, hasMore: false });
        expect(aggregate.mock.calls[0]).toHaveLength(2);
    });
});
