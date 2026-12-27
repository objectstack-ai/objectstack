// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// What the callback the engine hands a trigger answers for each way a run can
// end (`FlowTriggerRunFailure`). It is answered, never thrown, for every
// trigger type alike: a trigger that ignores the answer sees what it always
// saw, a promise that resolves.

import { describe, it, expect } from 'vitest';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { AutomationEngine, type FlowTrigger } from './engine.js';

type Fire = (ctx: AutomationContext) => Promise<unknown>;

/** One flow armed on a trigger of `triggerType` that hands its callback out. */
function armed(
    triggerType: 'record_change' | 'api',
    answer: () => Record<string, unknown>,
    work: Record<string, unknown> = {},
    startConfig: Record<string, unknown> = {},
) {
    const logger: any = { info() {}, warn() {}, error() {}, debug() {}, child: () => logger };
    const engine = new AutomationEngine(logger);
    // Only a packaged flow has a switch (`toggleFlow`), so this one is packaged.
    engine.setPackagedFlowSource(() => 'crm');
    let fire: Fire | undefined;
    const trigger: FlowTrigger = { type: triggerType, start(_binding, callback) { fire = callback; }, stop() {} };
    engine.registerTrigger(trigger);
    engine.registerNodeExecutor({
        type: 'work',
        descriptor: { type: 'work', version: '1.0.0', name: 'Work', supportsPause: true, resumeAuthority: 'any' },
        async execute() { return answer(); },
    } as never);
    const start = triggerType === 'api'
        ? { triggerType: 'api', secret: 'a-secret-long-enough-for-a-hook' }
        : { objectName: 'task', triggerType: 'record-after-update' };
    engine.registerFlow('probe', {
        name: 'probe', label: 'Probe', type: triggerType === 'api' ? 'api' : 'autolaunched', runAs: 'system',
        nodes: [
            { id: 'start', type: 'start', label: 'Start', config: { ...start, ...startConfig } },
            { id: 'work', type: 'work', label: 'Work', ...work },
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'work' }, { id: 'e2', source: 'work', target: 'end' }],
    } as never);
    expect(fire, 'the flow is armed').toBeDefined();
    return { engine, fire: () => fire!({ event: 'probe', record: { id: 't1' } } as AutomationContext) };
}

describe.each(['record_change', 'api'] as const)('the callback of a %s trigger', (type) => {
    it.each<[string, () => Record<string, unknown>]>([
        ['a step answers a failure', () => ({ success: false, error: 'refused by the step' })],
        ['a step throws', () => { throw new Error('refused by the step'); }],
    ])('answers the failure when %s', async (_label, answer) => {
        const failure = await armed(type, answer).fire();
        expect(failure).toMatchObject({ outcome: 'failed', error: expect.stringContaining('refused by the step') });
    });

    it('answers nothing for a run that completed, and for one that paused', async () => {
        await expect(armed(type, () => ({ success: true })).fire()).resolves.toBeUndefined();
        await expect(armed(type, () => ({ success: true, suspend: true, correlation: 'c' })).fire()).resolves.toBeUndefined();
    });
});

describe('the callback, for a run that never started', () => {
    it('answers nothing when the start condition skipped the run', async () => {
        const r = armed('record_change', () => ({ success: false, error: 'must not run' }), {}, { condition: 'record.id == "other"' });
        await expect(r.fire()).resolves.toBeUndefined();
    });

    it('answers nothing for a flow that is switched off: the refusal is the switch working', async () => {
        const r = armed('record_change', () => ({ success: true }));
        await r.engine.toggleFlow('probe', false);
        await expect(r.fire()).resolves.toBeUndefined();
    });

    it('answers a failure for a flow its own definition refuses', async () => {
        const r = armed('record_change', () => ({ success: true }), {
            config: { count: 'not_a_number' },
            inputSchema: { count: { type: 'number', required: true } },
        });
        await expect(r.fire()).resolves.toMatchObject({ outcome: 'failed', error: expect.stringContaining("expected type 'number'") });
    });
});
