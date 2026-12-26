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
