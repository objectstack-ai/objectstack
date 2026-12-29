// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** Both time triggers put a flow's job on the clock only once the boot's seed has settled. */

import { describe, expect, it, vi } from 'vitest';
import { withScheduledWorkOn } from './deployment-switch.test-support.js';
import { ScheduleTrigger, type FlowTriggerBinding, type JobServiceSurface } from './schedule-trigger.js';
import { TimeRelativeTrigger } from './time-relative-trigger.js';

withScheduledWorkOn();

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
const EVERY_HOUR = { type: 'interval', intervalMs: 3_600_000 };
const BINDING = {
    flowName: 'digest',
    schedule: EVERY_HOUR,
    config: { schedule: EVERY_HOUR, timeRelative: { object: 'item', dateField: 'due', withinDays: 3 } },
} as unknown as FlowTriggerBinding;
const flush = () => new Promise((resolve) => setImmediate(resolve));

function setup(kind: 'schedule' | 'time-relative') {
    const scheduled: unknown[] = [];
    const jobs = {
        schedule: async (_name: string, schedule: unknown) => { scheduled.push(schedule); },
        cancel: async () => undefined,
    } as unknown as JobServiceSurface;
    let settle!: () => void;
    const seed = new Promise<void>((resolve) => { settle = resolve; });
    const options = { bootSeedSettled: () => seed };
    const trigger = kind === 'schedule'
        ? new ScheduleTrigger(() => jobs, logger, undefined, undefined, options)
        : new TimeRelativeTrigger(() => jobs, () => null, logger, undefined, undefined, options);
    return { trigger, scheduled, settle };
}

describe.each(['schedule', 'time-relative'] as const)('%s trigger, while the boot seed is loading', (kind) => {
    it('counts the flow as armed, and starts its clock once the seed has settled', async () => {
        const { trigger, scheduled, settle } = setup(kind);
        trigger.start(BINDING, async () => {});
        await flush();
        expect(trigger.isArmed('digest')).toBe(true);
        expect(scheduled).toEqual([]);
        settle();
        await flush();
        expect(scheduled).toEqual([EVERY_HOUR]);
    });

    it('a flow unbound in the meantime stays off, and one bound again is armed once, as it was bound last', async () => {
        const { trigger, scheduled, settle } = setup(kind);
        trigger.start(BINDING, async () => {});
        trigger.stop('digest');
        trigger.start({ ...BINDING, flowName: 'rebound' }, async () => {});
        trigger.start({ ...BINDING, flowName: 'rebound', schedule: { ...EVERY_HOUR, intervalMs: 60_000 } } as FlowTriggerBinding, async () => {});
        settle();
        await flush();
        expect(scheduled).toEqual([{ type: 'interval', intervalMs: 60_000 }]);
    });
});
