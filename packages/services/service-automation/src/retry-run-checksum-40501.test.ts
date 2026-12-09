// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #40501 — a run that ends on a RETRY attempt records the checksum of the flow
 * body it ran, as a one-leg run does.
 *
 * Under `errorHandling.strategy: 'retry'` every attempt after the first runs
 * through `executeWithoutRetry` (`./dag-traversal.ts`). It stamps the run's
 * body checksum (`$flowChecksum`, `./run-flow-checksum.ts`) on the attempt's
 * own run context, but its terminal exits wrote the run log with the caller's
 * context, which carries no stamp. So an attempt that completed, failed or was
 * refused answered `getRunFlowChecksum` with `undefined` and its terminal row
 * had no `flowChecksum`.
 *
 * Pinned on each terminal exit of a retry attempt — completed, failed,
 * refused — through both reads (the in-memory entry and the durable row, read
 * again by a second engine over the same store). Each attempt's run id is read
 * from the context the engine hands the node (`flowRunId`), so the assertion
 * names the retry attempt's own run, never attempt 1's.
 */

import { describe, it, expect } from 'vitest';

import { AutomationEngine } from './engine.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';

function quietLogger(): never {
    const logger: Record<string, unknown> = { info() {}, warn() {}, error() {}, debug() {} };
    logger.child = () => logger;
    return logger as never;
}

/**
 * An engine whose `flaky` node throws on its first `failures` calls and
 * succeeds after, recording the run id of every attempt that reached it.
 */
function engineOver(store: InMemorySuspendedRunStore, failures = 0) {
    const engine = new AutomationEngine(quietLogger(), store);
    const attemptRunIds: string[] = [];
    engine.registerNodeExecutor({
        type: 'flaky',
        async execute(_node: unknown, _variables: unknown, context: { flowRunId?: string } | undefined) {
            attemptRunIds.push(context?.flowRunId as string);
            if (attemptRunIds.length <= failures) throw new Error('connector 503');
            return { success: true, output: { ok: true } };
        },
    } as never);
    engine.sealNodeTypeVocabulary();
    return { engine, attemptRunIds };
}

/** start → `flaky` → end, retried once; `endConfig` makes the end refuse. */
function retriedFlow(name: string, endConfig?: Record<string, unknown>) {
    return {
        name, label: name, type: 'autolaunched',
        errorHandling: { strategy: 'retry', maxRetries: 1, backoffMs: 0 },
        nodes: [
            { id: 'start', type: 'start', label: 'Start' },
            { id: 'flaky', type: 'flaky', label: 'Flaky call' },
            { id: 'end', type: 'end', label: 'End', ...(endConfig ? { config: endConfig } : {}) },
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'flaky' },
            { id: 'e2', source: 'flaky', target: 'end' },
        ],
    };
}

/** `recordTerminal` is fire-and-forget; let it settle before reading the row. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * The run's identity through both reads: the engine that ran it (its
 * in-memory entry) and a fresh engine over the same store (the terminal row).
 */
async function recordedChecksums(store: InMemorySuspendedRunStore, engine: AutomationEngine, runId: string) {
    await settle();
    return {
        entry: await engine.getRunFlowChecksum(runId),
        row: (await store.loadTerminal(runId))?.flowChecksum,
        afterRestart: await engineOver(store).engine.getRunFlowChecksum(runId),
    };
}

/** The retry attempt's own run id: the second one that reached the node, distinct from attempt 1's. */
function retryAttemptRunId(attemptRunIds: string[]): string {
    expect(attemptRunIds.length).toBe(2);
    expect(attemptRunIds[1]).toBeTruthy();
    expect(attemptRunIds[1]).not.toBe(attemptRunIds[0]);
    return attemptRunIds[1]!;
}

describe('#40501 — a run that ends on a retry attempt records the body it ran', () => {
    it('completed on attempt 2: getRunFlowChecksum and the terminal row carry the body checksum', async () => {
        const store = new InMemorySuspendedRunStore();
        const { engine, attemptRunIds } = engineOver(store, 1);
        engine.registerFlow('retried', retriedFlow('retried') as never);
        const armed = engine.getFlowBodyChecksum(await engine.getFlow('retried'));
        expect(armed).toMatch(/^sha256:/);

        const result = await engine.execute('retried', {} as never);
        expect(result.success, JSON.stringify(result)).toBe(true);
        const runId = retryAttemptRunId(attemptRunIds);
        expect((await engine.getRun(runId))?.status).toBe('completed');

        expect(await recordedChecksums(store, engine, runId)).toEqual({ entry: armed, row: armed, afterRestart: armed });
    });

    it('failed on attempt 2: the retry attempt\'s failed row records the body it ran', async () => {
        const store = new InMemorySuspendedRunStore();
        const { engine, attemptRunIds } = engineOver(store, 2);
        engine.registerFlow('retried', retriedFlow('retried') as never);
        const armed = engine.getFlowBodyChecksum(await engine.getFlow('retried'));

        const result = await engine.execute('retried', {} as never);
        expect(result.success, JSON.stringify(result)).toBe(false);
        const runId = retryAttemptRunId(attemptRunIds);
        expect((await engine.getRun(runId))?.status).toBe('failed');

        expect(await recordedChecksums(store, engine, runId)).toEqual({ entry: armed, row: armed, afterRestart: armed });
    });

    it('refused on attempt 2: the retry attempt\'s refused row records the body it ran', async () => {
        const store = new InMemorySuspendedRunStore();
        const { engine, attemptRunIds } = engineOver(store, 1);
        engine.registerFlow('retried', retriedFlow('retried', { outcome: 'refused', message: 'no' }) as never);
        const armed = engine.getFlowBodyChecksum(await engine.getFlow('retried'));

        const result = await engine.execute('retried', {} as never);
        expect(result.status, JSON.stringify(result)).toBe('refused');
        const runId = retryAttemptRunId(attemptRunIds);

        expect(await recordedChecksums(store, engine, runId)).toEqual({ entry: armed, row: armed, afterRestart: armed });
    });

    it('the caller\'s context is left without the retry attempt\'s stamp', async () => {
        const store = new InMemorySuspendedRunStore();
        const { engine, attemptRunIds } = engineOver(store, 1);
        engine.registerFlow('retried', retriedFlow('retried') as never);
        const callerContext: Record<string, unknown> = {};

        const result = await engine.execute('retried', callerContext as never);
        expect(result.success, JSON.stringify(result)).toBe(true);
        expect(attemptRunIds.length).toBe(2);

        expect(callerContext).toEqual({});
    });
});
