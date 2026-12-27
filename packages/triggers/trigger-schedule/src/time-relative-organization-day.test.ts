// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0053 D-D1 item 16] A time-relative sweep's "today" is the calendar day
 * of the zone the engine gives system work in the sweep's organization: which
 * days each query names, which zone it carries, and which day the dispatch key
 * holds. The rows a real engine answers with are pinned in
 * `time-relative-organization-day.dogfood.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import type { JobHandler } from '@objectstack/spec/contracts';
import { TimeRelativeTrigger, type FlowTriggerBinding, type TimeRelativeDataEngine } from './index.js';
import { withScheduledWorkOn } from './deployment-switch.test-support.js';

const FLOW = 'renewal_alert';
const ORG = 'org_2mtx1w9d0k4bqf7v';
const SLOT = Symbol.for('objectstack.objectql.contextTimezone');
type Find = NonNullable<Parameters<TimeRelativeDataEngine['find']>[1]>;

/** One bound sweep over an engine that answers one record to every query. */
async function bound(opts: {
    now: string;
    /** What the engine's step answers; absent, the engine has no such step. */
    zoneOf?: (context: Record<string, unknown>) => string | undefined;
    timeRelative?: Record<string, unknown>;
    organization?: string;
}) {
    const queries: Find[] = [];
    const asked: Array<Record<string, unknown>> = [];
    const claims: string[] = [];
    const launched: string[] = [];
    const clock = { now: opts.now };
    let fire: JobHandler | undefined;
    const engine: TimeRelativeDataEngine = {
        async find(_object, query) {
            queries.push(query ?? {});
            return [{ id: 'c1' }];
        },
        getObject: (name) => ({ name }),
    };
    if (opts.zoneOf) {
        const zoneOf = opts.zoneOf;
        Object.assign(engine, {
            [SLOT]: async (context: Record<string, unknown>) => {
                asked.push(context);
                const timezone = zoneOf(context);
                return timezone ? { ...context, timezone } : context;
            },
        });
    }
    const trigger = new TimeRelativeTrigger(
        () => ({ schedule: async (_name, _schedule, handler) => { fire = handler; }, cancel: async () => {} }),
        () => engine,
        { info: () => {}, warn: () => {}, debug: () => {} },
        () => new Date(clock.now),
        () => ({
            claim: async (key: string) => {
                if (claims.includes(key)) return false;
                claims.push(key);
                return true;
            },
        }),
    );
    trigger.start({
        flowName: FLOW,
        object: 'contracts',
        config: { timeRelative: { object: 'contracts', dateField: 'end_date', ...(opts.timeRelative ?? { withinDays: 0 }) } },
        ...('organization' in opts ? { organization: opts.organization } : { organization: ORG }),
    } as FlowTriggerBinding, async (ctx) => { launched.push(String((ctx.record as { id: string }).id)); });
    await new Promise((resolve) => setTimeout(resolve, 0));
    return { queries, asked, claims, launched, clock, sweep: async () => fire!({ jobId: 'tick' } as never) };
}

const daysOf = (queries: Find[]) => queries.map((q) => (q.where as { end_date: unknown }).end_date);

describe('a time-relative sweep counts from its organization\'s day', () => {
    withScheduledWorkOn('single');

    it.each([
        ['Asia/Shanghai', '2026-10-01T17:00:00.000Z', '2026-10-02'],
        ['Asia/Shanghai', '2026-10-01T15:59:59.999Z', '2026-10-01'],
        ['Pacific/Honolulu', '2026-10-01T08:00:00.000Z', '2026-09-30'],
        ['Pacific/Honolulu', '2026-10-01T10:00:00.000Z', '2026-10-01'],
    ])('%s at %s: today is %s, and the query carries the zone', async (timezone, now, today) => {
        const run = await bound({ now, zoneOf: () => timezone });
        await run.sweep();
        expect(daysOf(run.queries)).toEqual([{ $gte: today, $lte: today }]);
        expect(run.queries[0]!.context).toEqual({ isSystem: true, tenantId: ORG, timezone });
    });

    it('withinDays and offsetDays both count from that day, over a clock change too', async () => {
        // 2026-10-31T23:30-04:00 in New York; its clocks go back on 2026-11-01.
        const at = { now: '2026-11-01T03:30:00.000Z', zoneOf: () => 'America/New_York' };
        const ahead = await bound({ ...at, timeRelative: { withinDays: 2 } });
        const behind = await bound({ ...at, timeRelative: { withinDays: -1 } });
        const offsets = await bound({ ...at, timeRelative: { offsetDays: [2, 1] } });
        for (const run of [ahead, behind, offsets]) await run.sweep();
        expect(daysOf(ahead.queries)).toEqual([{ $gte: '2026-10-31', $lte: '2026-11-02' }]);
        expect(daysOf(behind.queries)).toEqual([{ $gte: '2026-10-30', $lte: '2026-10-31' }]);
        expect(daysOf(offsets.queries)).toEqual([
            { $gte: '2026-11-02', $lte: '2026-11-02' },
            { $gte: '2026-11-01', $lte: '2026-11-01' },
        ]);
    });

    it('asks once per sweep, as the system in the declared organization', async () => {
        const run = await bound({ now: '2026-10-01T17:00:00.000Z', zoneOf: () => 'Asia/Shanghai', timeRelative: { offsetDays: [30, 7] } });
        await run.sweep();
        expect(run.queries).toHaveLength(2);
        expect(run.asked).toEqual([{ isSystem: true, tenantId: ORG }]);
    });

    it('a sweep that declares no organization asks with none', async () => {
        const run = await bound({
            now: '2026-10-01T17:00:00.000Z',
            zoneOf: (context) => ('tenantId' in context ? 'Pacific/Honolulu' : 'Asia/Shanghai'),
            organization: undefined,
        });
        await run.sweep();
        expect(run.asked).toEqual([{ isSystem: true }]);
        expect(daysOf(run.queries)).toEqual([{ $gte: '2026-10-02', $lte: '2026-10-02' }]);
        expect(run.queries[0]!.context).toEqual({ isSystem: true, timezone: 'Asia/Shanghai' });
    });

    it('a record is dispatched once per local day, not once per UTC day', async () => {
        const run = await bound({ now: '2026-10-01T15:00:00.000Z', zoneOf: () => 'Asia/Shanghai', timeRelative: { withinDays: 30 } });
        await run.sweep(); // 23:00 on 10-01 in Shanghai
        run.clock.now = '2026-10-01T17:00:00.000Z';
        await run.sweep(); // 01:00 on 10-02, the same UTC day
        run.clock.now = '2026-10-02T01:00:00.000Z';
        await run.sweep(); // 09:00 on 10-02, another UTC day
        expect(run.launched).toHaveLength(2);
        expect(run.claims.map((key) => /\d{4}-\d{2}-\d{2}:within30/.exec(key)?.[0])).toEqual([
            '2026-10-01:within30', '2026-10-02:within30',
        ]);
    });

    it.each([
        ['an engine without the step', undefined],
        ['a step that names no zone, which is UTC', () => undefined],
    ])('%s: the UTC day, and no zone on the query', async (_label, zoneOf) => {
        const run = await bound({ now: '2026-10-01T17:00:00.000Z', ...(zoneOf ? { zoneOf } : {}) });
        await run.sweep();
        expect(daysOf(run.queries)).toEqual([{ $gte: '2026-10-01', $lte: '2026-10-01' }]);
        expect(run.queries[0]!.context).toEqual({ isSystem: true, tenantId: ORG });
    });
});
