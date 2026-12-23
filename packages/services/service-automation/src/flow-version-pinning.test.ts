// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #28405 (ADR-0146 D9 item 4) — a suspended run resumes on the flow body it
 * started on, not on the definition registered under its name now.
 *
 * An approval or screen step can wait for days. Before this card a flow
 * republished meanwhile moved the waiting run onto the new definition, or —
 * when the parked node was renamed — ended it `RUN_NOT_FOUND`. The run now
 * records the content identity of its body (`SuspendedRun.flowChecksum`) and
 * the resume looks that body up: the armed definition when it matches, else
 * the metadata history (`setFlowHistorySource`), else a body this process
 * registered.
 *
 * Pinned here, each against the engine and a JSON-cloning store:
 *  - a run parked on v1 finishes on v1 after v2 renames its node;
 *  - an edit without a `version` bump is still a different body;
 *  - new runs after v2 start on v2, while the old run finishes on v1;
 *  - a run with no recorded identity (a row written before the field) keeps
 *    the old reading: the armed definition, node checked;
 *  - a pinned body recoverable nowhere warns, naming the version it lost, and
 *    resumes on the armed definition (item 4 as decided on the card);
 *  - a history that cannot be read leaves the run parked and answers the
 *    retryable `STORE_UNAVAILABLE`, never "not stored".
 *
 * The restart on the durable store, through the real metadata history, is
 * `flow-version-pinning.integration.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import { hashSpec } from '@objectstack/metadata-core';

import { AutomationEngine } from './engine.js';
import type { FlowHistorySource, SuspendedRunStore } from './engine.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';

/** `resumeAuthority: 'any'` is required of a pausing fixture since #5561. */
const HOLD_DESCRIPTOR = defineActionDescriptor({
    type: 'hold', version: '1.0.0', name: 'Hold',
    supportsPause: true, resumeAuthority: 'any',
});

function recordingLogger() {
    const warnings: string[] = [];
    const logger: Record<string, unknown> = {
        info() {}, error() {}, debug() {},
        warn(message: string) { warnings.push(String(message)); },
        child() { return logger; },
    };
    return { logger: logger as never, warnings };
}

/**
 * start → `holdId` (pauses) → `mark` (records `tag`) → end. Which body a resume
 * ran on is read off the tag the `mark` node recorded after the pause.
 */
function taggedFlow(name: string, opts: { holdId?: string; tag: string; version?: number }) {
    const holdId = opts.holdId ?? 'approve';
    return {
        name, label: name, type: 'autolaunched', version: opts.version ?? 1,
        nodes: [
            { id: 'start', type: 'start', label: 's' },
            { id: holdId, type: 'hold', label: 'h' },
            { id: 'mark', type: 'mark', label: 'm', config: { tag: opts.tag } },
            { id: 'end', type: 'end', label: 'e' },
        ],
        edges: [
            { id: 'e1', source: 'start', target: holdId },
            { id: 'e2', source: holdId, target: 'mark' },
            { id: 'e3', source: 'mark', target: 'end' },
        ],
    };
}

function engineOver(store: SuspendedRunStore) {
    const { logger, warnings } = recordingLogger();
    const ran: string[] = [];
    const engine = new AutomationEngine(logger, store);
    engine.registerNodeExecutor({
        type: 'hold',
        descriptor: HOLD_DESCRIPTOR,
        async execute() { return { success: true, suspend: true, correlation: 'held' }; },
    } as never);
    engine.registerNodeExecutor({
        type: 'mark',
        async execute(node: { config?: { tag?: string } }) {
            ran.push(String(node.config?.tag));
            return { success: true };
        },
    } as never);
    engine.sealNodeTypeVocabulary();
    return { engine, ran, warnings };
}

async function park(engine: AutomationEngine, flowName: string): Promise<string> {
    const parked = await engine.execute(flowName, {} as never);
    expect(parked.status, JSON.stringify(parked)).toBe('paused');
    return parked.runId!;
}

describe('a suspended run resumes on the flow body it started on (#28405)', () => {
    it('parked on v1, resumed after v2 renamed its node: it finishes on v1, not RUN_NOT_FOUND', async () => {
        const store = new InMemorySuspendedRunStore();
        const { engine, ran } = engineOver(store);
        engine.registerFlow('expense', taggedFlow('expense', { tag: 'v1' }) as never);
        const runId = await park(engine, 'expense');

        engine.registerFlow('expense', taggedFlow('expense', { holdId: 'approve_v2', tag: 'v2', version: 2 }) as never);

        expect(await engine.unresumableSuspensionCause(runId), 'the pre-flight classifies through the same read').toBeUndefined();
        const resumed = await engine.resume(runId);
        expect(resumed.success, JSON.stringify(resumed)).toBe(true);
        expect(ran, 'the node after the pause ran from the v1 body').toEqual(['v1']);
    });

    it('the run records the checksum of the body it started on — hashSpec(body, "flow"), the history key — beside the display version', async () => {
        const store = new InMemorySuspendedRunStore();
        const { engine } = engineOver(store);
        const v1 = taggedFlow('expense', { tag: 'v1', version: 7 });
        engine.registerFlow('expense', v1 as never);
        const runId = await park(engine, 'expense');

        const row = await store.load(runId);
        expect(row?.flowChecksum).toBe(hashSpec(v1, 'flow'));
        expect(row?.flowVersion, 'flow_version stays the author number').toBe(7);
    });

    it('a body changed without a `version` bump is still pinned', async () => {
        const store = new InMemorySuspendedRunStore();
        const { engine, ran } = engineOver(store);
        engine.registerFlow('expense', taggedFlow('expense', { tag: 'v1' }) as never);
        const runId = await park(engine, 'expense');

        // Same `version: 1`, same node ids, different body.
        engine.registerFlow('expense', taggedFlow('expense', { tag: 'v1-edited' }) as never);

        expect((await engine.resume(runId)).success).toBe(true);
        expect(ran).toEqual(['v1']);
    });

    it('new runs after v2 start on v2 while the run parked on v1 finishes on v1', async () => {
        const store = new InMemorySuspendedRunStore();
        const { engine, ran } = engineOver(store);
        engine.registerFlow('expense', taggedFlow('expense', { tag: 'v1' }) as never);
        const oldRun = await park(engine, 'expense');

        engine.registerFlow('expense', taggedFlow('expense', { tag: 'v2', version: 2 }) as never);
        expect((await engine.resume(oldRun)).success).toBe(true);

        const newRun = await park(engine, 'expense');
        expect((await engine.resume(newRun)).success).toBe(true);
        expect(ran, 'old run on v1, then the new run on v2').toEqual(['v1', 'v2']);
        expect((await engine.getFlow('expense'))?.version, 'the armed definition is still v2').toBe(2);
    });

    it('a row with no recorded identity (written before this field) keeps today\'s reading: the armed definition, node checked', async () => {
        const store = new InMemorySuspendedRunStore();
        const { engine, ran, warnings } = engineOver(store);
        engine.registerFlow('expense', taggedFlow('expense', { tag: 'v1' }) as never);
        const legacyRun = await park(engine, 'expense');
        const editedRun = await park(engine, 'expense');
        for (const runId of [legacyRun, editedRun]) {
            const row = (await store.load(runId))!;
            delete row.flowChecksum;
            await store.save(row);
            // A fresh read reaches the store, as after a restart.
            (engine as unknown as { suspension: { parked: { suspendedRuns: Map<string, unknown> } } }).suspension.parked.suspendedRuns.delete(runId);
        }

        engine.registerFlow('expense', taggedFlow('expense', { tag: 'v2', version: 2 }) as never);
        expect((await engine.resume(legacyRun)).success).toBe(true);
        expect(ran, 'the legacy row runs the armed v2 body').toEqual(['v2']);

        engine.registerFlow('expense', taggedFlow('expense', { holdId: 'approve_v3', tag: 'v3', version: 3 }) as never);
        const cause = await engine.unresumableSuspensionCause(editedRun);
        expect(cause).toBe(`Suspended node 'approve' no longer exists in flow 'expense'`);
        const resumed = await engine.resume(editedRun);
        expect(resumed.code).toBe('RUN_NOT_FOUND');
        expect(resumed.error, 'one classification, not two').toBe(cause);
        expect(warnings.filter((w) => w.includes('can no longer be recovered')), 'no identity, nothing lost').toEqual([]);
    });

    it('an unrecoverable pinned body (a code package upgraded under the run) warns, naming the version, and resumes on the armed definition', async () => {
        const store = new InMemorySuspendedRunStore();
        const first = engineOver(store);
        const v1 = taggedFlow('expense', { tag: 'v1', version: 4 });
        first.engine.registerFlow('expense', v1 as never);
        const runId = await park(first.engine, 'expense');

        // A new lifetime loads only the upgraded code body and no history.
        const second = engineOver(store);
        second.engine.registerFlow('expense', taggedFlow('expense', { tag: 'v2', version: 5 }) as never);

        expect(await second.engine.unresumableSuspensionCause(runId)).toBeUndefined();
        const resumed = await second.engine.resume(runId);
        expect(resumed.success, JSON.stringify(resumed)).toBe(true);
        expect(second.ran).toEqual(['v2']);
        const lost = second.warnings.filter((w) => w.includes('can no longer be recovered'));
        expect(lost, 'one warn, from the resume (the pre-flight only classifies)').toHaveLength(1);
        expect(lost[0]).toContain(`flow 'expense' version 4`);
        expect(lost[0]).toContain(hashSpec(v1, 'flow'));
    });

    it('a pinned body the history holds is recovered after a restart, and a history outage leaves the run parked', async () => {
        const store = new InMemorySuspendedRunStore();
        const first = engineOver(store);
        const v1 = taggedFlow('expense', { tag: 'v1' });
        first.engine.registerFlow('expense', v1 as never);
        const runId = await park(first.engine, 'expense');

        const second = engineOver(store);
        second.engine.registerFlow('expense', taggedFlow('expense', { holdId: 'approve_v2', tag: 'v2', version: 2 }) as never);
        let outage = true;
        const history = vi.fn<FlowHistorySource>(async (name, checksum) => {
            if (outage) throw new Error('history connection reset');
            return name === 'expense' && checksum === hashSpec(v1, 'flow') ? v1 : null;
        });
        second.engine.setFlowHistorySource(history);

        await expect(second.engine.unresumableSuspensionCause(runId)).rejects.toThrow(/history connection reset/);
        const refused = await second.engine.resume(runId);
        expect(refused.code).toBe('STORE_UNAVAILABLE');
        expect((await store.load(runId))?.nodeId, 'the suspension was not consumed').toBe('approve');

        outage = false;
        const resumed = await second.engine.resume(runId);
        expect(resumed.success, JSON.stringify(resumed)).toBe(true);
        expect(second.ran).toEqual(['v1']);
        expect(history).toHaveBeenLastCalledWith('expense', hashSpec(v1, 'flow'));
    });
});

/**
 * The run's identity outlives the run: the terminal record carries the
 * checksum of the body the run ran (`run-flow-checksum.ts`), and the engine
 * answers it (`getRunFlowChecksum`) beside the checksum of a body it holds
 * (`getFlowBodyChecksum`), so a reader can ask "did this finished run run the
 * body armed now?" after a restart, on another engine, and after the same
 * content is registered again.
 */
describe('a finished run says which body it ran, by content, after a restart', () => {
    it('parked, resumed to its end: the terminal record carries the checksum of the body it ran', async () => {
        const store = new InMemorySuspendedRunStore();
        const { engine } = engineOver(store);
        const v1 = taggedFlow('expense', { tag: 'v1' });
        engine.registerFlow('expense', v1 as never);
        const runId = await park(engine, 'expense');
        expect((await engine.resume(runId)).success).toBe(true);

        expect((await store.loadTerminal(runId))?.flowChecksum).toBe(hashSpec(v1, 'flow'));
        expect(await engine.getRunFlowChecksum(runId), 'from the in-memory entry').toBe(hashSpec(v1, 'flow'));
        expect(engine.getFlowBodyChecksum(await engine.getFlow('expense'))).toBe(hashSpec(v1, 'flow'));
    });

    it('a restart, the same content registered again: the new engine reads the run\'s identity off its row, equal to the armed body\'s', async () => {
        const store = new InMemorySuspendedRunStore();
        const first = engineOver(store);
        first.engine.registerFlow('expense', taggedFlow('expense', { tag: 'v1' }) as never);
        const runId = await park(first.engine, 'expense');
        expect((await first.engine.resume(runId)).success).toBe(true);

        const second = engineOver(store);
        second.engine.registerFlow('expense', taggedFlow('expense', { tag: 'v1' }) as never);
        const armed = second.engine.getFlowBodyChecksum(await second.engine.getFlow('expense'));
        expect(armed).toMatch(/^sha256:/);
        expect(await second.engine.getRunFlowChecksum(runId)).toBe(armed);

        // An edit, under the same version number, is another body.
        second.engine.registerFlow('expense', taggedFlow('expense', { tag: 'v1-edited' }) as never);
        expect(second.engine.getFlowBodyChecksum(await second.engine.getFlow('expense'))).not.toBe(armed);
    });

    it('resumed after an edit: the record names the body the run started on and finished on, not the edit', async () => {
        const store = new InMemorySuspendedRunStore();
        const { engine, ran } = engineOver(store);
        const v1 = taggedFlow('expense', { tag: 'v1' });
        engine.registerFlow('expense', v1 as never);
        const runId = await park(engine, 'expense');
        engine.registerFlow('expense', taggedFlow('expense', { tag: 'v2', version: 2 }) as never);
        expect((await engine.resume(runId)).success).toBe(true);
        expect(ran).toEqual(['v1']);
        expect((await store.loadTerminal(runId))?.flowChecksum).toBe(hashSpec(v1, 'flow'));
    });

    it('a run whose pinned body was lost resumes on another body, and records none: it ran no single body', async () => {
        const store = new InMemorySuspendedRunStore();
        const first = engineOver(store);
        first.engine.registerFlow('expense', taggedFlow('expense', { tag: 'v1' }) as never);
        const runId = await park(first.engine, 'expense');

        const second = engineOver(store);
        second.engine.registerFlow('expense', taggedFlow('expense', { tag: 'v2', version: 2 }) as never);
        expect((await second.engine.resume(runId)).success).toBe(true);
        expect(second.ran).toEqual(['v2']);
        expect((await store.loadTerminal(runId))?.flowChecksum).toBeUndefined();
        expect(await second.engine.getRunFlowChecksum(runId)).toBeUndefined();
    });

    it('a run parked before its context carried the stamp: the record carries the identity its suspension pinned', async () => {
        const store = new InMemorySuspendedRunStore();
        const { engine } = engineOver(store);
        const v1 = taggedFlow('expense', { tag: 'v1' });
        engine.registerFlow('expense', v1 as never);
        const runId = await park(engine, 'expense');
        const row = (await store.load(runId))!;
        delete (row.context as Record<string, unknown>).$flowChecksum;
        await store.save(row);
        (engine as unknown as { suspension: { parked: { suspendedRuns: Map<string, unknown> } } }).suspension.parked.suspendedRuns.delete(runId);

        expect((await engine.resume(runId)).success).toBe(true);
        expect((await store.loadTerminal(runId))?.flowChecksum).toBe(hashSpec(v1, 'flow'));
    });

    it('a context that carries another run\'s stamp (a child\'s copy of its parent\'s) is not this run\'s identity', async () => {
        const store = new InMemorySuspendedRunStore();
        const { engine } = engineOver(store);
        const v1 = taggedFlow('expense', { tag: 'v1' });
        engine.registerFlow('expense', v1 as never);
        const parent = { $flowChecksum: { runId: 'run_parent', checksum: 'sha256:parent' } };
        const parked = await engine.execute('expense', parent as never);
        expect((await engine.resume(parked.runId!)).success).toBe(true);
        expect((await store.loadTerminal(parked.runId!))?.flowChecksum).toBe(hashSpec(v1, 'flow'));
    });
});

/**
 * `suspendedRunFlow` answers the body a waiting run resumes on, off the same
 * resolution the resume uses, so a reader can show the run its own steps.
 */
describe('a waiting run says which flow body it resumes on (suspendedRunFlow)', () => {
    it('after a republish: the body it started on, and the run stays parked and resumes on it', async () => {
        const store = new InMemorySuspendedRunStore();
        const { engine, ran } = engineOver(store);
        const v1 = taggedFlow('expense', { tag: 'v1' });
        engine.registerFlow('expense', v1 as never);
        const runId = await park(engine, 'expense');
        expect(await engine.suspendedRunFlow(runId), 'nothing republished: the armed body itself').toBe(await engine.getFlow('expense'));

        engine.registerFlow('expense', taggedFlow('expense', { holdId: 'approve_v2', tag: 'v2', version: 2 }) as never);
        const own = await engine.suspendedRunFlow(runId);
        expect(engine.getFlowBodyChecksum(own)).toBe(hashSpec(v1, 'flow'));
        expect(own?.nodes.map((n) => n.id)).toContain('approve');

        expect(await engine.hasSuspendedRun(runId), 'the read consumed nothing').toBe(true);
        expect((await engine.resume(runId)).success).toBe(true);
        expect(ran).toEqual(['v1']);
        expect(await engine.suspendedRunFlow(runId), 'the run is over').toBeUndefined();
    });

    it('after a restart: read back from the history, and a history outage throws', async () => {
        const store = new InMemorySuspendedRunStore();
        const first = engineOver(store);
        const v1 = taggedFlow('expense', { tag: 'v1' });
        first.engine.registerFlow('expense', v1 as never);
        const runId = await park(first.engine, 'expense');

        const second = engineOver(store);
        second.engine.registerFlow('expense', taggedFlow('expense', { tag: 'v2', version: 2 }) as never);
        let outage = true;
        second.engine.setFlowHistorySource(async (_name, checksum) => {
            if (outage) throw new Error('history down');
            return checksum === hashSpec(v1, 'flow') ? (v1 as never) : null;
        });
        await expect(second.engine.suspendedRunFlow(runId)).rejects.toThrow('history down');
        outage = false;
        expect(second.engine.getFlowBodyChecksum(await second.engine.suspendedRunFlow(runId))).toBe(hashSpec(v1, 'flow'));
    });

    it('a body that is lost answers the armed one, as the resume does; no run, or a run that can never resume, answers undefined', async () => {
        const store = new InMemorySuspendedRunStore();
        const first = engineOver(store);
        first.engine.registerFlow('expense', taggedFlow('expense', { tag: 'v1' }) as never);
        const runId = await park(first.engine, 'expense');

        const second = engineOver(store);
        expect(await second.engine.suspendedRunFlow(runId), 'its flow is not registered').toBeUndefined();
        expect(await second.engine.suspendedRunFlow('run_unknown')).toBeUndefined();
        second.engine.registerFlow('expense', taggedFlow('expense', { tag: 'v2', version: 2 }) as never);
        expect(await second.engine.suspendedRunFlow(runId)).toBe(await second.engine.getFlow('expense'));
        second.engine.registerFlow('expense', taggedFlow('expense', { holdId: 'renamed', tag: 'v3', version: 3 }) as never);
        expect(await second.engine.suspendedRunFlow(runId), 'its node is gone').toBeUndefined();
    });
});
