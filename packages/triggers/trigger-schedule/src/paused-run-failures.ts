// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A run that failed after a pause, named on the next job run of its flow.
 *
 * A run that fails at once fails the job run that started it. One that pauses
 * ends later, on whatever server lets it go on, and the job run that started
 * it is over by then. The automation service keeps such a failure until it is
 * asked for it, so the next job run of the flow names it, of either kind, on
 * any server and whatever its window is by then. It is named once.
 */

/** Structural mirror of the automation service's `PausedDispatchFailure`. */
export interface PausedRunFailure {
    /** The key the run was dispatched under. */
    readonly key: string;
    readonly runId: string;
}

/** The slice of the automation service this reads; a service without it names nothing. */
export interface PausedRunFailureSource {
    takePausedRunFailures?(isOwn: (key: string) => boolean): Promise<readonly PausedRunFailure[]>;
}

/** The most runs a note names. */
const NAMED = 5;

/** What follows the flow in one of its dispatch keys, scoped by its package or bare; `undefined` for a key of another flow. */
export function dispatchKeyRest(
    kind: 'schedule' | 'time-relative',
    flowName: string,
    packageId: string | null,
    key: string,
): string | undefined {
    const prefixes = [...(packageId ? [`${kind}:${packageId}:${flowName}:`] : []), `${kind}:${flowName}:`];
    for (const prefix of prefixes) {
        // A window begins with a digit or a sign; a flow name does not.
        if (key.startsWith(prefix) && /^[0-9+-]/.test(key.slice(prefix.length))) return key.slice(prefix.length);
    }
    return undefined;
}

/**
 * The note for the failures not named yet, or `undefined` when there are none.
 * `describe` says what a run was for, from the part of its key after the flow;
 * an `undefined` from it leaves the run out: the job run names it already.
 */
export async function pausedRunFailureNote(
    source: PausedRunFailureSource | null,
    restOf: (key: string) => string | undefined,
    describe: (rest: string, key: string) => string | undefined,
): Promise<string | undefined> {
    if (typeof source?.takePausedRunFailures !== 'function') return undefined;
    const taken = await source.takePausedRunFailures((key) => restOf(key) !== undefined);
    const lines = taken.flatMap(({ key, runId }) => {
        const what = describe(restOf(key) ?? key, key);
        return what === undefined ? [] : [`${what} (run '${runId}')`];
    });
    if (lines.length === 0) return undefined;
    const more = lines.length - NAMED;
    return (
        `${lines.length === 1 ? '1 run that was started earlier and had paused' : `${lines.length} runs that were started earlier and had paused`} ` +
        `failed afterwards: ${lines.slice(0, NAMED).join(', ')}${more > 0 ? ` and ${more} more` : ''}. The runs of the flow in ` +
        `Studio say why.`
    );
}
