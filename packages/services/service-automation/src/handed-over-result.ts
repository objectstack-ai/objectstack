// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The result an ended run hands to the run that waits for it: a called run to
 * its `subflow` step, an item run to its `map` step. A run that failed hands
 * over its failure the same way, to a step that takes one (./child-run-failure.ts).
 *
 * The waiting run takes it once. When a step after that fails, the pause is
 * kept for a restore, and the result is kept with it
 * ({@link SuspendedRun.handedOver}): the ended run holds no copy of it. It
 * is a field of its own beside the run's variables, so no step, condition or
 * run read sees it as one of them.
 */

import { readValueSuppliers, type ValueSupplier } from '@objectstack/core';
import type { ResumeSignal } from '@objectstack/spec/contracts';
import { carriesSubflowChildOutput, engineBuilt, tellsEndOf, type SuspendedRun } from './engine-resume.js';
import { copyHeldValue } from './scope-key-segments.js';
import { handUpSuppliers, handedUpSuppliers } from './run-value-suppliers.js';
import { childRunFailedSignal, childRunFailureOf, type ChildRunFailure } from './child-run-failure.js';

/** A copy of `output`; one that holds itself cannot be stored either, and is kept as it is. */
function copied(output: unknown): unknown {
    try {
        return copyHeldValue(output);
    } catch {
        return output;
    }
}

/** A result one ended run handed over, for the pause that waited for that run. */
export interface HandedOverResult {
    /** The run that ended with it. */
    runId: string;
    output: unknown;
    /** The variable the `subflow` step puts it in, when it names one. */
    outputVariable?: string;
    /** Set when the run failed: it ended with this, and with no output. */
    failure?: ChildRunFailure;
    /** Who supplied the values of the ended run (./run-value-suppliers.ts); absent on a pause kept before that was recorded. */
    suppliers?: ValueSupplier[];
}

/** The signal that gives a `subflow` step the output of the run it called. */
export function calledRunResultSignal(output: unknown, outputVariable: unknown): ResumeSignal {
    return engineBuilt({
        output: { output: output ?? null },
        ...(typeof outputVariable === 'string' && outputVariable ? { variables: { [outputVariable]: output ?? null } } : {}),
    });
}

/** The signal that gives the `map` step `nodeId` the output of its item run. */
export function itemResultSignal(output: unknown, nodeId: string): ResumeSignal {
    return engineBuilt({ variables: { [`${nodeId}.$mapItemOutput`]: output ?? null, [`${nodeId}.$mapItemDone`]: true } });
}

/** The run `run` waits for, and how. */
function awaitedBy(run: SuspendedRun): { link: 'subflow' | 'map'; runId: string } | undefined {
    const [, link, runId] = /^(subflow|map):(.+)$/.exec(run.correlation ?? '') ?? [];
    return runId ? { link: link as 'subflow' | 'map', runId } : undefined;
}

/**
 * What `signal` hands to `run`, copied, so a later step that changes it in
 * place does not change what is kept. `undefined` for every signal that carries
 * no result of the run it waits for: a caller's, and one that tells of a
 * cancelled item.
 */
export function handedOverBy(run: SuspendedRun, signal: ResumeSignal): HandedOverResult | undefined {
    const awaited = awaitedBy(run);
    if (!awaited) return undefined;
    const { runId } = awaited;
    const handedUp = handedUpSuppliers(signal);
    const suppliers = handedUp ? { suppliers: handedUp } : {};
    const failure = tellsEndOf(signal, runId) ? childRunFailureOf(signal, run.nodeId) : undefined;
    if (failure) return { runId, output: null, failure, ...suppliers };
    if (awaited.link === 'map') {
        if (!tellsEndOf(signal, runId) || signal.variables?.[`${run.nodeId}.$mapItemDone`] !== true) return undefined;
        return { runId, output: copied(signal.variables[`${run.nodeId}.$mapItemOutput`]), ...suppliers };
    }
    if (!carriesSubflowChildOutput(signal)) return undefined;
    const [outputVariable] = Object.keys(signal.variables ?? {});
    return {
        runId,
        output: copied((signal.output as { output: unknown }).output),
        ...(outputVariable ? { outputVariable } : {}),
        ...suppliers,
    };
}

/**
 * Whether `run` holds the result of the run it waits for. Such a run is not
 * waiting for anybody: the next resume gives it that result, whatever else it
 * carries, so the screen on its row, where the call first paused, asks nothing.
 */
export function holdsKeptResult(run: SuspendedRun): boolean {
    const awaited = awaitedBy(run);
    return awaited !== undefined && run.handedOver?.runId === awaited.runId;
}

/**
 * The signal that gives `run` the result kept with its pause, or `undefined`
 * when none is kept for the run it waits for. `who` says who resumes; nothing
 * else a caller sends is taken.
 */
export function keptResultSignal(run: SuspendedRun, who: ResumeSignal): ResumeSignal | undefined {
    const kept = run.handedOver;
    const awaited = awaitedBy(run);
    if (!kept || !awaited || !holdsKeptResult(run)) return undefined;
    const suppliers = readValueSuppliers(kept.suppliers);
    if (kept.failure) return handUpSuppliers(Object.assign(childRunFailedSignal(run.nodeId, kept.failure), who), suppliers);
    const result = awaited.link === 'map' ? itemResultSignal(kept.output, run.nodeId) : calledRunResultSignal(kept.output, kept.outputVariable);
    return handUpSuppliers(engineBuilt({ ...who, ...result }, kept.runId), suppliers);
}
