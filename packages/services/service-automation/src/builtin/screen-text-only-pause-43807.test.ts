// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A field-less screen with a title or text stops by default on a run a person
 * started (#43807).
 *
 * The card's flow: a screen asks for the hours of a visit, a second screen
 * "Please confirm" shows "2 hours. Save?" with no field, then the flow saves.
 * Before, the confirm screen passed through unless the author found and
 * ticked `waitForInput`, so the record was saved without the confirmation
 * ever being shown.
 *
 * Ruled on the card (maintainer, 2026-12-23): with no field and no
 * `waitForInput`, a screen with a title or a text pauses; `waitForInput:
 * false` still skips it; screens with fields are unchanged; a run with no
 * person behind it (record change, schedule, webhook) keeps passing through;
 * the step count counts such a screen.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { AutomationEngine } from '../engine.js';
import { installBuiltinNodes } from './index.js';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import type { AutomationContext } from '@objectstack/spec/contracts';
import type { NodeExecutor } from '../engine.js';

function silentLogger() {
    return { info() {}, warn() {}, error() {}, debug() {}, child() { return silentLogger(); } } as any;
}
function ctx() {
    return { logger: silentLogger(), getService() { return undefined; } } as any;
}

const edge = (source: string, target: string) => ({ id: `${source}-${target}`, source, target, type: 'default' });

/** The card's flow; `confirm` overrides the confirm screen's config. */
function visitFlow(confirm: Record<string, unknown> = {}) {
    return {
        name: 'log_visit', label: 'Log visit', type: 'screen', status: 'active', version: 1,
        nodes: [
            { id: 'start', type: 'start', label: 'Start' },
            { id: 'hours', type: 'screen', label: 'Hours', config: { fields: [{ name: 'hours', label: 'Hours', type: 'number', required: true }] } },
            { id: 'confirm', type: 'screen', label: 'Confirm', config: { title: '确认一下', description: '用时 {{ hours }} 小时，保存吗？', ...confirm } },
            { id: 'save', type: 'save_probe', label: 'Save' },
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [edge('start', 'hours'), edge('hours', 'confirm'), edge('confirm', 'save'), edge('save', 'end')],
    };
}

/** The same confirm screen, first after `start`: a run reaches it with no input to give. */
function confirmOnlyFlow(confirm: Record<string, unknown> = {}) {
    return {
        name: 'confirm_only', label: 'Confirm only', type: 'screen', status: 'active', version: 1,
        nodes: [
            { id: 'start', type: 'start', label: 'Start' },
            { id: 'confirm', type: 'screen', label: 'Confirm', config: { title: 'Please confirm', description: 'Save?', ...confirm } },
            { id: 'save', type: 'save_probe', label: 'Save' },
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [edge('start', 'confirm'), edge('confirm', 'save'), edge('save', 'end')],
    };
}

describe('a text-only screen stops on a person\'s run (#43807)', () => {
    let engine: AutomationEngine;
    let saves: number;

    beforeEach(() => {
        engine = new AutomationEngine(silentLogger());
        installBuiltinNodes(engine, ctx());
        saves = 0;
        engine.registerNodeExecutor({
            type: 'save_probe',
            descriptor: defineActionDescriptor({ type: 'save_probe', version: '1.0.0', name: 'save_probe' }),
            async execute() { saves += 1; return { success: true }; },
        } as NodeExecutor);
    });

    // The action door (REST `/actions` and MCP `run_action`) starts a run with
    // no trigger event; the trigger door with `'manual'`.
    const actionDoor = (): AutomationContext => ({ userId: 'u1', params: {} }) as AutomationContext;
    const triggerDoor = (): AutomationContext => ({ userId: 'u1', event: 'manual', params: {} }) as AutomationContext;

    it('the card\'s flow: the confirm screen shows, counted as step 2 of 2, and saves only once answered', async () => {
        engine.registerFlow('log_visit', visitFlow() as any);
        const first = await engine.execute('log_visit', triggerDoor());
        expect(first.screen?.nodeId).toBe('hours');
        expect(first.screen?.progress).toEqual({ nextScreen: 'certain', step: 1, stepCount: 2 });

        const second = await engine.resume(first.runId!, { variables: { hours: 2 } });
        expect(second.status).toBe('paused');
        expect(second.screen?.nodeId).toBe('confirm');
        expect(second.screen?.title).toBe('确认一下');
        expect(second.screen?.description).toBe('用时 2 小时，保存吗？');
        expect(second.screen?.fields).toEqual([]);
        expect(second.screen?.progress).toEqual({ nextScreen: 'none', step: 2, stepCount: 2 });
        expect(saves, 'nothing is saved while the confirmation waits').toBe(0);

        const done = await engine.resume(second.runId!, { variables: {} });
        expect(done.success).toBe(true);
        expect(done.status).not.toBe('paused');
        expect(saves).toBe(1);
    });

    it('Cancel on the confirm screen saves nothing', async () => {
        engine.registerFlow('confirm_only', confirmOnlyFlow() as any);
        const paused = await engine.execute('confirm_only', actionDoor());
        expect(paused.status).toBe('paused');
        expect(paused.screen?.nodeId).toBe('confirm');
        expect(await engine.cancelRun(paused.runId!)).toBe(true);
        expect(saves).toBe(0);
    });

    it('the action door stops too: a headless caller gets the screen back, and an empty resume continues it', async () => {
        engine.registerFlow('confirm_only', confirmOnlyFlow() as any);
        const paused = await engine.execute('confirm_only', actionDoor());
        expect(paused.status).toBe('paused');
        expect(paused.runId).toBeTruthy();
        expect(paused.screen).toMatchObject({ nodeId: 'confirm', title: 'Please confirm', fields: [] });
        const done = await engine.resume(paused.runId!, { variables: {} });
        expect(done.success).toBe(true);
        expect(saves).toBe(1);
    });

    it('a title alone or a text alone is enough', async () => {
        engine.registerFlow('confirm_only', confirmOnlyFlow({ description: undefined }) as any);
        expect((await engine.execute('confirm_only', actionDoor())).status).toBe('paused');
        engine.registerFlow('confirm_only', confirmOnlyFlow({ title: undefined }) as any);
        expect((await engine.execute('confirm_only', actionDoor())).status).toBe('paused');
        expect(saves).toBe(0);
    });

    it('`waitForInput: false` still skips it, and `true` still stops it', async () => {
        engine.registerFlow('log_visit', visitFlow({ waitForInput: false }) as any);
        const first = await engine.execute('log_visit', triggerDoor());
        // The skipped screen is not counted: the hours screen is the only step.
        expect(first.screen?.progress).toEqual({ nextScreen: 'none', step: 1, stepCount: 1 });
        const done = await engine.resume(first.runId!, { variables: { hours: 2 } });
        expect(done.status).not.toBe('paused');
        expect(saves).toBe(1);

        engine.registerFlow('confirm_only', confirmOnlyFlow({ waitForInput: true }) as any);
        expect((await engine.execute('confirm_only', actionDoor())).status).toBe('paused');
    });

    it('a field-less screen with no title and no text still passes through', async () => {
        engine.registerFlow('confirm_only', confirmOnlyFlow({ title: '  ', description: undefined }) as any);
        const res = await engine.execute('confirm_only', actionDoor());
        expect(res.status).not.toBe('paused');
        expect(saves).toBe(1);
    });

    it.each([
        ['a record change', { userId: 'u1', event: 'record-created', record: { id: 'r1' } }],
        ['a schedule', { event: 'schedule', startedBySystem: true }],
        ['a time-relative sweep', { event: 'time_relative', startedBySystem: true, record: { id: 'r1' } }],
        ['a webhook', { event: 'api' }],
        ['the system principal at a door', { startedBySystem: true }],
    ])('a run with no person behind it (%s) passes through, so it does not wait for nobody', async (_name, context) => {
        engine.registerFlow('confirm_only', confirmOnlyFlow() as any);
        const res = await engine.execute('confirm_only', { params: {}, ...context } as AutomationContext);
        expect(res.status).not.toBe('paused');
        expect(res.success).toBe(true);
        expect(saves).toBe(1);
    });

    it('a record-change run keeps passing through after a pause: the start is read off the run, not the leg', async () => {
        engine.registerFlow('log_visit', visitFlow() as any);
        const first = await engine.execute('log_visit', { userId: 'u1', event: 'record-updated', record: { id: 'r1' }, params: {} } as AutomationContext);
        // A screen with fields is unchanged: it stops on every run.
        expect(first.screen?.nodeId).toBe('hours');
        // The confirm screen is not counted on this run, since it will not stop.
        expect(first.screen?.progress).toEqual({ nextScreen: 'none', step: 1, stepCount: 1 });
        const done = await engine.resume(first.runId!, { variables: { hours: 2 } });
        expect(done.status).not.toBe('paused');
        expect(saves).toBe(1);
    });
});
