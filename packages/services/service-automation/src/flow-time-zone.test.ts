// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0053 D-D1 item 16] A run's CEL names days on the calendar of the zone
 * the engine seeds on the run: which expressions read it, when it is read, and
 * what it leaves alone. The zone itself, from a real settings row to a real
 * record filter, is pinned in `flow-organization-day.dogfood.test.ts`.
 *
 * The clock stands at 2026-10-01T17:00Z: 10-02 01:00 in Shanghai, 10-01 07:00
 * in Honolulu.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { evalFieldPredicate } from '@objectstack/formula';
import type { AutomationContext, ScreenSpec } from '@objectstack/spec/contracts';
import { AutomationEngine, type FlowTrigger } from './engine.js';
import { installBuiltinNodes } from './builtin/index.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';
import { withLoaderSetFromPull } from './loader-set.test-support.js';

const NOW = '2026-10-01T17:00:00.000Z';
const SHANGHAI = 'Asia/Shanghai';
const cel = (source: string) => ({ dialect: 'cel' as const, source });

function testLogger(warnings: unknown[][] = []) {
    const logger = { info: () => {}, warn: (...a: unknown[]) => { warnings.push(a); }, error: () => {}, debug: () => {}, child: () => logger };
    return logger as never;
}

/** start → `before` → (a screen) → `after` → end; the outputs are the days each step named. */
function dayFlow(options: { condition?: string; screen?: boolean; reasonWhen?: string; assign?: Record<string, unknown> } = {}) {
    const steps = [
        { id: 'before', type: 'assignment', label: 'Before', config: { assignments: options.assign ?? { before: cel('isoDate(today())') } } },
        ...(options.screen ? [{ id: 'ask', type: 'screen', label: 'Ask', config: { fields: [
            { name: 'note', label: 'Note', type: 'text' },
            ...(options.reasonWhen ? [{ name: 'reason', label: 'Reason', type: 'text', required: true, visibleWhen: options.reasonWhen }] : []),
        ] } }] : []),
        { id: 'after', type: 'assignment', label: 'After', config: { assignments: { after: cel('isoDate(today())') } } },
    ];
    const chain = ['start', ...steps.map((s) => s.id), 'end'];
    return {
        name: 'day_flow', label: 'Day', type: options.screen ? 'screen' : 'autolaunched',
        variables: [
            ...['before', 'after', 'soon', 'ago'].map((name) => ({ name, type: 'text', isOutput: true })),
            { name: 'timezone', type: 'text', isInput: true, isOutput: true },
        ],
        nodes: [
            { id: 'start', type: 'start', label: 'Start', ...(options.condition ? { config: { condition: options.condition } } : {}) },
            ...steps,
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: chain.slice(1).map((target, i) => ({ id: `e${i}`, source: chain[i], target })),
    } as never;
}

function engineOver(flow: unknown, store?: InMemorySuspendedRunStore, warnings?: unknown[][]) {
    const engine = withLoaderSetFromPull(new AutomationEngine(testLogger(warnings), store));
    installBuiltinNodes(engine, { logger: testLogger(), getService: () => undefined } as never);
    engine.registerFlow('day_flow', flow as never);
    return engine;
}

const outputOf = (result: { success: boolean; output?: unknown }) => {
    expect(result.success, JSON.stringify(result)).toBe(true);
    return result.output as Record<string, unknown>;
};

describe('a run\'s CEL names days in the zone the engine seeds', () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) }); });
    afterEach(() => { vi.useRealTimers(); });

    it('a value envelope: today(), daysFromNow() and daysAgo()', async () => {
        const engine = engineOver(dayFlow({
            assign: { before: cel('isoDate(today())'), soon: cel('isoDate(daysFromNow(1))'), ago: cel('isoDate(daysAgo(1))') },
        }));
        engine.setTimezoneResolver(() => SHANGHAI);
        expect(outputOf(await engine.execute('day_flow'))).toMatchObject({ before: '2026-10-02', soon: '2026-10-03', ago: '2026-10-01' });
    });

    it('the spellings that keep the UTC day, as the upgrade note gives them', async () => {
        const engine = engineOver(dayFlow({
            assign: {
                before: cel('isoDate(now())'), soon: cel('isoDate(addDays(now(), 7))'),
                ago: cel('isoDatetime(date(isoDate(now())))'),
            },
        }));
        engine.setTimezoneResolver(() => SHANGHAI);
        expect(outputOf(await engine.execute('day_flow'))).toMatchObject({
            before: '2026-10-01', soon: '2026-10-08', ago: '2026-10-01T00:00:00.000Z',
        });
    });

    it.each([
        [SHANGHAI, '2026-10-02'],
        ['Pacific/Honolulu', '2026-10-01'],
    ])('a start condition in %s holds on %s only', async (timezone, today) => {
        for (const day of ['2026-10-01', '2026-10-02']) {
            const engine = engineOver(dayFlow({ condition: `isoDate(today()) == "${day}"` }));
            engine.setTimezoneResolver(() => timezone);
            const { skipped } = outputOf(await engine.execute('day_flow'));
            expect(skipped === true, day).toBe(day !== today);
        }
    });

    it('is asked for the run\'s organization and user, and for a run that names neither', async () => {
        const engine = engineOver(dayFlow());
        const asked: unknown[] = [];
        engine.setTimezoneResolver((run) => { asked.push(run); return SHANGHAI; });
        await engine.execute('day_flow', { tenantId: 'org_1', userId: 'u1' });
        expect(outputOf(await engine.execute('day_flow'))).toMatchObject({ before: '2026-10-02' });
        expect(asked).toEqual([{ tenantId: 'org_1', userId: 'u1' }, { tenantId: undefined, userId: undefined }]);
    });

    it('a caller\'s zone is replaced, with UTC too; a flow variable named `timezone` is only a variable', async () => {
        const engine = engineOver(dayFlow());
        engine.setTimezoneResolver(() => undefined);
        const context = { timezone: SHANGHAI, params: { timezone: SHANGHAI } } as AutomationContext;
        expect(outputOf(await engine.execute('day_flow', context))).toMatchObject({ before: '2026-10-01', timezone: SHANGHAI });
        expect(context.timezone, 'the caller\'s object is never written').toBe(SHANGHAI);
    });

    it('with no resolver a run names the UTC day, or the day in the zone its caller handed', async () => {
        const engine = engineOver(dayFlow());
        expect(outputOf(await engine.execute('day_flow'))).toMatchObject({ before: '2026-10-01' });
        expect(outputOf(await engine.execute('day_flow', { timezone: SHANGHAI }))).toMatchObject({ before: '2026-10-02' });
    });

    it('a zone that cannot be read is UTC: the run goes on, and the log says so', async () => {
        const warnings: unknown[][] = [];
        const engine = engineOver(dayFlow(), undefined, warnings);
        engine.setTimezoneResolver(() => { throw new Error('settings are down'); });
        expect(outputOf(await engine.execute('day_flow'))).toMatchObject({ before: '2026-10-01' });
        expect(warnings.filter(([line]) => String(line).includes('time zone'))).toHaveLength(1);
    });

    it('a resumed segment reads the zone again, and the parked context keeps what it held', async () => {
        const store = new InMemorySuspendedRunStore();
        const engine = engineOver(dayFlow({ screen: true }), store);
        let timezone: string | undefined;
        engine.setTimezoneResolver(() => timezone);
        const paused = await engine.execute('day_flow', { userId: 'u1' });
        expect(paused.status).toBe('paused');
        const parked = (await store.load(paused.runId!))!;
        const held = parked.context;
        timezone = SHANGHAI;
        expect(outputOf(await engine.resume(paused.runId!, { variables: { note: 'x' } }))).toMatchObject({
            before: '2026-10-01', after: '2026-10-02',
        });
        expect(held.timezone).toBeUndefined();

        // And back: a zone set to UTC while the run was parked does not linger.
        const second = await engine.execute('day_flow', { userId: 'u1' });
        timezone = undefined;
        expect(outputOf(await engine.resume(second.runId!, { variables: { note: 'x' } }))).toMatchObject({
            before: '2026-10-02', after: '2026-10-01',
        });
    });

    // [#44540] The required field `reason`: what the console draws (its own
    // evaluator, over the served screen) and what the submit asks for.
    describe('a screen field\'s visibleWhen: the console and the submit read one day', () => {
        const ON_LOCAL_DAY = 'today() == date("2026-10-02")';
        const ON_UTC_DAY = 'today() == date("2026-10-01")';
        const drawn = (screen: ScreenSpec | undefined) => {
            const scope = { note: 'x', reason: null };
            const field = screen!.fields.find((f) => f.name === 'reason')!;
            return evalFieldPredicate(field.visibleWhen, scope, true, undefined, scope, undefined, screen!.timezone);
        };
        /** `true` when the submit that leaves the field out is refused for it. */
        const asked = async (engine: AutomationEngine, runId: string) => {
            const done = await engine.resume(runId, { variables: { note: 'x' } });
            if (done.success) return false;
            expect(done).toMatchObject({ code: 'INVALID_SCREEN_INPUT', fields: [{ field: 'reason', code: 'required' }] });
            // Still parked: the same run takes the answer that carries it.
            outputOf(await engine.resume(runId, { variables: { note: 'x', reason: 'y' } }));
            return true;
        };

        it.each([
            [SHANGHAI, ON_LOCAL_DAY, true],
            [SHANGHAI, ON_UTC_DAY, false],
            [SHANGHAI, 'daysFromNow(1) == date("2026-10-03") && daysAgo(1) == date("2026-10-01")', true],
            [undefined, ON_LOCAL_DAY, false],
            [undefined, ON_UTC_DAY, true],
        ])('zone %s, shown when %s: %s', async (timezone, reasonWhen, shown) => {
            const engine = engineOver(dayFlow({ screen: true, reasonWhen }));
            engine.setTimezoneResolver(() => timezone);
            const { runId, screen } = await engine.execute('day_flow', { userId: 'u1' });
            expect(screen?.timezone).toBe(timezone);
            expect({ drawn: drawn(screen), asked: await asked(engine, runId!) }).toEqual({ drawn: shown, asked: shown });
        });

        it('the submit keeps the zone the screen was served with when the setting changes under it', async () => {
            const engine = engineOver(dayFlow({ screen: true, reasonWhen: ON_LOCAL_DAY }));
            let timezone: string | undefined = SHANGHAI;
            engine.setTimezoneResolver(() => timezone);
            const { runId, screen } = await engine.execute('day_flow', { userId: 'u1' });
            timezone = undefined;
            expect({ drawn: drawn(screen), asked: await asked(engine, runId!) }).toEqual({ drawn: true, asked: true });
        });

        it('a run parked before the screen carried a zone stays on the UTC day on both sides', async () => {
            const store = new InMemorySuspendedRunStore();
            const engine = engineOver(dayFlow({ screen: true, reasonWhen: ON_LOCAL_DAY }), store);
            engine.setTimezoneResolver(() => SHANGHAI);
            const { runId } = await engine.execute('day_flow', { userId: 'u1' });
            const { screen, ...parked } = (await store.load(runId!))!;
            const { timezone: _dropped, ...before } = screen!;
            await store.save({ ...parked, screen: before });

            // Another process: it holds no copy of the pause, only the row.
            const upgraded = engineOver(dayFlow({ screen: true, reasonWhen: ON_LOCAL_DAY }), store);
            upgraded.setTimezoneResolver(() => SHANGHAI);
            const served = (await upgraded.getSuspendedScreen(runId!))!;
            expect({ drawn: drawn(served), asked: await asked(upgraded, runId!) }).toEqual({ drawn: false, asked: false });
        });
    });

    it('the record-update preview judges a start condition in the zone it is handed', () => {
        const engine = engineOver(dayFlow());
        engine.registerTrigger({ type: 'record_change', start() {}, stop() {} } as FlowTrigger);
        engine.registerFlow('due', {
            name: 'due', label: 'Due', type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start', config: { objectName: 'task', triggerType: 'record-after-update', condition: 'record.due == isoDate(today())' } },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [{ id: 'e', source: 'start', target: 'end' }],
        } as never);
        const row = { id: 't1', due: '2026-10-02' };
        const ask = (timezone?: string) => engine.listRecordUpdateStarts({ object: 'task', previous: row, record: row, timezone }).map((s) => s.name);
        expect(ask(SHANGHAI)).toEqual(['due']);
        expect(ask()).toEqual([]);
    });
});
