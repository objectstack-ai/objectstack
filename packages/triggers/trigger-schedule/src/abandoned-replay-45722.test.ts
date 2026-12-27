// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A replay that was allowed and then did not start leaves nothing armed
 * (#45722): the guard's answer carries `abandon()`, and after it the next
 * `trigger()` is an ordinary run again, for both triggers.
 */

import { describe, expect, it } from 'vitest';
import type { JobHandler } from '@objectstack/spec/contracts';
import { AutomationEngine, InMemoryFlowDispatchStore } from '@objectstack/service-automation';
import { ScheduleTrigger, type JobServiceSurface, type ReplayGuard } from './schedule-trigger.js';
import { TimeRelativeTrigger } from './time-relative-trigger.js';
import { withScheduledWorkOn } from './deployment-switch.test-support.js';

const NOW = new Date('2026-09-07T09:41:30Z');
const ORGANIZATION = 'org_2mtx1w9d0k4bqf7v';
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const quiet: any = { info() {}, warn() {}, error() {}, debug() {}, child: () => quiet };

withScheduledWorkOn('single');

function harness() {
    const engine = new AutomationEngine(quiet);
    engine.setFlowDispatchStore(new InMemoryFlowDispatchStore());
    let handler!: JobHandler;
    let guard!: ReplayGuard;
    const service: JobServiceSurface = {
        async schedule(_name, _schedule, given) { handler = given as JobHandler; },
        async cancel() {},
        setReplayGuard(_name, given) { if (given) guard = given; },
    };
    const ran: string[] = [];
    let failing = true;
    return {
        engine, service, ran,
        repair: () => { failing = false; },
        flow: async (ctx: any) => {
            ran.push(String(ctx?.record?.id ?? 'flow'));
            if (failing) throw new Error('mail server down');
        },
        trigger: () => handler({ jobId: 'j', trigger: 'manual' }),
        ask: async () => {
            const answer = await guard({ force: false });
            if (!answer.allow) throw new Error('refused');
            return answer;
        },
    };
}

/** Each with one failed run on record, so that only an armed pass runs it again. */
const failedOnce = {
    async 'a date-based flow'() {
        const h = harness();
        new TimeRelativeTrigger(
            () => h.service,
            () => ({ find: async () => [{ id: 'a' }], getObject: () => ({ name: 'contract' }) }),
            quiet, () => NOW, () => h.engine,
        ).start({
            flowName: 'renewals', organization: ORGANIZATION,
            config: { timeRelative: { object: 'contract', dateField: 'end_date', withinDays: 30 } },
        }, h.flow);
        await flush();
        await expect(h.trigger()).rejects.toThrow();
        return { ...h, once: ['a'] };
    },
    async 'a flow on a schedule'() {
        const h = harness();
        new ScheduleTrigger(() => h.service, quiet, () => h.engine as never, () => NOW).start({
            flowName: 'digest', organization: ORGANIZATION, schedule: { type: 'cron', expression: '0 1 * * *', timezone: 'UTC' },
        }, h.flow);
        await flush();
        await expect(h.trigger()).rejects.toThrow();
        return { ...h, once: ['flow'] };
    },
};

describe.each(Object.entries(failedOnce))('%s', (_label, given) => {
    it('an abandoned replay does not make the next trigger() a replay', async () => {
        const h = await given();
        h.repair();
        const answer = await h.ask();
        expect(answer.abandon).toBeTypeOf('function');
        answer.abandon!();
        await h.trigger();
        expect(h.ran).toEqual(h.once);
    });

    it('control: one that was not abandoned runs', async () => {
        const h = await given();
        h.repair();
        await h.ask();
        await h.trigger();
        expect(h.ran).toEqual([...h.once, ...h.once]);
    });

    it('abandoning an earlier replay leaves a later one armed', async () => {
        const h = await given();
        h.repair();
        const earlier = await h.ask();
        await h.ask();
        earlier.abandon!();
        await h.trigger();
        expect(h.ran).toEqual([...h.once, ...h.once]);
    });
});
