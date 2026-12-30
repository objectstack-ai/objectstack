// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** What a pause keeps of a result it was handed is what the next resume of it takes. */

import { describe, expect, it } from 'vitest';
import { applyResumeSignal, engineBuilt, tellsEndOf, type SuspendedRun } from './engine-resume.js';
import { calledRunResultSignal, handedOverBy, itemResultSignal, keptResultSignal } from './handed-over-result.js';
import { handUpSuppliers, handedUpSuppliers } from './run-value-suppliers.js';

const pausedOn = (correlation: string, handedOver?: SuspendedRun['handedOver']) =>
    ({ runId: 'outer', nodeId: 'step', correlation, handedOver }) as SuspendedRun;
const output = { signed: 'yes', lines: [1, 2] };
const takes = (signal: any) => {
    const variables = new Map<string, unknown>();
    expect(applyResumeSignal(variables, signal, 'step')).toEqual([]);
    return Object.fromEntries(variables);
};

describe('a result kept with a pause', () => {
    it.each([
        ['a called run, into a named variable', 'subflow:inner', () => calledRunResultSignal(output, 'result')],
        ['a called run, into no variable', 'subflow:inner', () => calledRunResultSignal(output, undefined)],
        ['a called run with no output', 'subflow:inner', () => calledRunResultSignal(undefined, 'result')],
        ['an item of a batch', 'map:inner', () => itemResultSignal(output, 'step')],
    ])('is taken again as it was handed over: %s', (_name, correlation, build) => {
        const signal = engineBuilt(build(), 'inner');
        const handedOver = handedOverBy(pausedOn(correlation), signal);
        const again = keptResultSignal(pausedOn(correlation, JSON.parse(JSON.stringify(handedOver))), {})!;
        expect(takes(again)).toEqual(takes(signal));
        expect(tellsEndOf(again, 'inner')).toBe(true);
    });

    it.each(['subflow', 'map'])('keeps who supplied the values of the ended run: %s', (link) => {
        const suppliers = [{ kind: 'person', userId: 'a' }] as const;
        const ended = () => engineBuilt(link === 'map' ? itemResultSignal(output, 'step') : calledRunResultSignal(output, 'result'), 'inner');
        const kept = (said: boolean) => handedOverBy(pausedOn(`${link}:inner`), said ? handUpSuppliers(ended(), suppliers) : ended());
        const again = (said: boolean) => handedUpSuppliers(keptResultSignal(pausedOn(`${link}:inner`, JSON.parse(JSON.stringify(kept(said)))), {})!);
        expect(again(true)).toEqual(suppliers);
        // One kept before that was recorded does not tell.
        expect(again(false)).toEqual([{ kind: 'unknown' }]);
    });

    it('is a copy: a later step that changes the output does not change it', () => {
        const live = { signed: 'yes' };
        const kept = handedOverBy(pausedOn('subflow:inner'), calledRunResultSignal(live, 'result'));
        live.signed = 'changed';
        expect(kept).toEqual({ runId: 'inner', output: { signed: 'yes' }, outputVariable: 'result' });
    });

    it('is only what an ended run handed over, and only the pause that waits for that run takes it', () => {
        const sent = { output: { output }, variables: { result: output, 'step.$mapItemDone': true } };
        for (const correlation of ['subflow:inner', 'map:inner', 'approval:1']) expect(handedOverBy(pausedOn(correlation), sent)).toBeUndefined();
        expect(handedOverBy(pausedOn('map:another'), engineBuilt(itemResultSignal(output, 'step'), 'inner'))).toBeUndefined();
        for (const correlation of ['subflow:another', 'map:another', 'approval:1']) {
            expect(keptResultSignal(pausedOn(correlation, { runId: 'inner', output }), {})).toBeUndefined();
        }
    });
});
