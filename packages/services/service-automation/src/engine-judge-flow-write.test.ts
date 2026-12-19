// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41942, ruling 7853930438] `AutomationEngine.judgeFlowWrite` — the verdict
 * `registerFlow` would give a write door's body, with NOTHING registered.
 *
 * The `/automation` update and clone doors ask it before the metadata store's
 * save and hand the body to `registerFlow` only after that save succeeded
 * (`registerAndSaveFlow` in `packages/runtime/src/domains/automation.ts`), so
 * a body the store's publish gate refuses never reaches the engine. What makes
 * that true is pinned here, on the real engine:
 *
 *  - judging leaves no WARN (the unknown-node-type one included), no version
 *    history row, no held body, and no trigger started or stopped — where
 *    `registerFlow` of the same body, the control, does all of them;
 *  - judging refuses exactly what `registerFlow` refuses, with the same error,
 *    for the definition's own refusals and for the two the slot placement
 *    raises (`flowSlotPlacementRefusal` mirrors `placeFlowSlot`'s refusal
 *    half; this suite is the parity pin its docblock names).
 */

import { describe, it, expect } from 'vitest';
import { PackageScopedNameRefusedError } from '@objectstack/core';
import { AutomationEngine } from './engine.js';
import type { FlowTrigger, FlowTriggerBinding } from './engine.js';

function capturingLogger(lines: string[]) {
    const l: any = {
        info: () => {},
        debug: () => {},
        error: (m: string) => lines.push(`error ${m}`),
        warn: (m: string) => lines.push(`warn ${m}`),
        child: () => l,
    };
    return l;
}

/** A node type the rig registers an executor for. */
const KNOWN_TYPE = 'qa_known';

/** A record-change flow whose middle node has type `middleType`. */
function flowOf(name: string, middleType = KNOWN_TYPE, label = name) {
    return {
        name,
        label,
        type: 'autolaunched' as const,
        nodes: [
            { id: 'start', type: 'start' as const, label: 'Start', config: { objectName: 'task', triggerType: 'record-after-update' } },
            { id: 'weird', type: middleType, label: 'Middle' },
            { id: 'end', type: 'end' as const, label: 'End' },
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'weird' },
            { id: 'e2', source: 'weird', target: 'end' },
        ],
    };
}

function rig() {
    const lines: string[] = [];
    const engine = new AutomationEngine(capturingLogger(lines));
    const started: FlowTriggerBinding[] = [];
    const stopped: string[] = [];
    const trigger: FlowTrigger = {
        type: 'record_change',
        start: (binding) => { started.push(binding); },
        stop: (flowName) => { stopped.push(flowName); },
    };
    engine.registerTrigger(trigger);
    engine.registerNodeExecutor({ type: KNOWN_TYPE, async execute() { return { success: true }; } } as never);
    // Post-boot: the vocabulary is closed, so `registerFlow` warns on an unknown node type at once.
    engine.sealNodeTypeVocabulary();
    lines.length = 0;
    return { engine, lines, started, stopped };
}

/** What `fn` throws, or `undefined`. */
function thrown(fn: () => unknown): any {
    try {
        fn();
    } catch (e) {
        return e;
    }
    return undefined;
}

describe('[#41942] judgeFlowWrite registers nothing', () => {
    it('a new name with an unknown node type: parsed, and no WARN, no history row, no held flow, no trigger armed', () => {
        const { engine, lines, started, stopped } = rig();
        const parsed = engine.judgeFlowWrite('probe', flowOf('probe', 'bogus_node'));

        expect(parsed.name).toBe('probe');
        expect(lines).toEqual([]);
        expect(engine.getFlowVersionHistory('probe')).toEqual([]);
        expect(engine.getFlowSlots('probe')).toEqual([]);
        expect(started).toEqual([]);
        expect(stopped).toEqual([]);
    });

    it('control: registerFlow of the same body warns, writes a history row and arms the trigger', () => {
        const { engine, lines, started } = rig();
        engine.registerFlow('probe', flowOf('probe', 'bogus_node'));

        expect(lines.filter((l) => l.startsWith('warn ') && l.includes('no registered executor'))).toHaveLength(1);
        expect(engine.getFlowVersionHistory('probe')).toHaveLength(1);
        expect(started.map((b) => b.flowName)).toEqual(['probe']);
    });

    it('a name the engine holds: the held flow, its history and its trigger stay exactly as they were', async () => {
        const { engine, lines, started, stopped } = rig();
        engine.registerFlow('held', flowOf('held'));
        const heldBefore = await engine.getFlow('held');
        const historyBefore = engine.getFlowVersionHistory('held').length;
        started.length = 0;
        stopped.length = 0;

        engine.judgeFlowWrite('held', flowOf('held', 'bogus_node', 'Changed'));

        expect(await engine.getFlow('held')).toBe(heldBefore);
        expect(engine.getFlowVersionHistory('held')).toHaveLength(historyBefore);
        expect(started).toEqual([]);
        expect(stopped).toEqual([]);
        expect(lines).toEqual([]);
    });
});

describe('[#41942] judgeFlowWrite refuses what registerFlow refuses, with the same error', () => {
    it("the definition's own refusal (a parse failure): same message, and nothing registered", () => {
        const { engine } = rig();
        const body = { ...flowOf('bad'), label: undefined };
        const judged = thrown(() => engine.judgeFlowWrite('bad', body));
        expect(judged).toBeDefined();
        expect(engine.getFlowSlots('bad')).toEqual([]);

        const registered = thrown(() => engine.registerFlow('bad', body));
        expect(registered).toBeDefined();
        expect(judged.message).toBe(registered.message);
    });

    it('a body no package holds over a name two packages hold: PackageScopedNameRefusedError (409) from both', () => {
        const { engine } = rig();
        engine.registerFlow('shared', flowOf('shared'), { source: 'package', packageId: 'pkg_a', holder: 'pkg_a' });
        engine.registerFlow('shared', flowOf('shared'), { source: 'package', packageId: 'pkg_b', holder: 'pkg_b' });
        const slotsBefore = engine.getFlowSlots('shared');

        const judged = thrown(() => engine.judgeFlowWrite('shared', flowOf('shared')));
        const registered = thrown(() => engine.registerFlow('shared', flowOf('shared')));

        expect(judged).toBeInstanceOf(PackageScopedNameRefusedError);
        expect(registered).toBeInstanceOf(PackageScopedNameRefusedError);
        expect({ code: judged.code, status: judged.status }).toEqual({ code: 'RESOURCE_CONFLICT', status: 409 });
        expect(judged.message).toBe(registered.message);
        expect(engine.getFlowSlots('shared')).toEqual(slotsBefore);
    });

    it('a name the resolver refuses for a caller with no package (E1): the same refusal from both', () => {
        const { engine } = rig();
        const refusal = {
            status: 'refused' as const,
            reason: 'ambiguous-in-environment' as const,
            type: 'flow' as const,
            name: 'contested',
            callerPackageId: null,
            candidates: [],
            message: "Flow 'contested' is held by more than one package.",
        };
        engine.setFlowNameResolver((name) => (name === 'contested' ? refusal : undefined) as never);

        const judged = thrown(() => engine.judgeFlowWrite('contested', flowOf('contested')));
        const registered = thrown(() => engine.registerFlow('contested', flowOf('contested')));

        expect(judged?.message).toBe(refusal.message);
        expect(registered?.message).toBe(refusal.message);
        expect(engine.getFlowSlots('contested')).toEqual([]);
    });
});
