// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The record ids a caller supplies when it resumes a paused run, judged in the
 * caller's own scope at the step the resume takes: the ones that answer the
 * step's screen by `refuseUnreadableScreenInput` (`screen-input-caller-reads.ts`),
 * and the ones the flow's own definition reads as a record id by the function a
 * start asks, `refuseUnreadableFlowStartRecords` (`action-execution.ts`). Both
 * answer `404 RECORD_NOT_FOUND` for a record that scope does not deliver and
 * `400 VALIDATION_FAILED` for a value that names no one record.
 *
 * Stated once for both doors that resume a run on a caller's request:
 * `POST /automation/:name/runs/:runId/resume` (`domains/automation.ts`) and the
 * MCP `resume_run` tool with its host door (`continueAdmittedRun`,
 * `domains/mcp.ts`).
 *
 * The door hands the check on the signal (`RESUME_SUPPLIED_ADMISSION`,
 * `@objectstack/spec/contracts`), and the engine asks it at the step the resume
 * takes: a resume of a run that waits on a called run is judged at the called
 * run's own step, on the definition that run follows. It is asked before the
 * pause is consumed, so a refused resume leaves the run parked.
 *
 * The doors read the screen's record ids ahead of the engine as well, so that a
 * person is not asked to confirm an answer that would be refused, and a store
 * that cannot be read is told apart from a pause with no screen. That read is of
 * the screen the run showed then; the one here is of the step the answer reaches.
 */

import {
    RESUME_SUPPLIED_ADMISSION,
    type ResumeSignal,
    type ResumeSuppliedStep,
} from '@objectstack/spec/contracts';
import { carryAdmittedSession, suppliedBy, valueSupplierOf } from '@objectstack/core';
import { refuseUnreadableFlowStartRecords } from './action-execution.js';
import { flowWalkReads, runFlowOf } from './flow-slot-view.js';
import { handedOnVariable } from './flow-start-admission.js';
import { refuseUnreadableScreenInput } from './screen-input-caller-reads.js';

/** What a resume door hands the check: the caller, and the door's own caller-scope read. */
export interface ResumeRecordDoor {
    /** The automation service the door resumes through. */
    automation: object;
    /** The registry a called flow's name is resolved over (`flowWalkReads`). */
    registry: Parameters<typeof flowWalkReads>[1];
    executionContext: { isSystem?: boolean; locale?: string } | null | undefined;
    /** The `callData('get', …)` read the door's record loads make, in the caller's scope. */
    readRecord: (objectName: string, recordId: string) => Promise<unknown>;
}

/**
 * `signal` as the caller's own request sends it: with the session that admitted
 * them, for the hooks of the resumed run's writes (`admitted-session.ts`,
 * `@objectstack/core`), and with the language they read, which the steps the
 * resume runs answer in (`ResumeSignal.locale`).
 */
export function sentByCaller(executionContext: ResumeRecordDoor['executionContext'], signal: ResumeSignal): ResumeSignal {
    const carried = carryAdmittedSession(executionContext, signal);
    const locale = executionContext?.locale;
    return typeof locale === 'string' && locale.length > 0 ? { ...carried, locale } : carried;
}

/**
 * `signal` with the record check on it, left out when it supplies no variable
 * and no output: there is then nothing to judge. Either way it is the caller's
 * own ({@link sentByCaller}), and a signal that supplies
 * values says that the caller supplied them (`value-suppliers.ts`, there too).
 */
export function withSuppliedRecordAdmission(signal: ResumeSignal, door: ResumeRecordDoor): ResumeSignal {
    const carried = sentByCaller(door.executionContext, signal);
    if ([signal.variables, signal.output].every((bag) => Object.keys(bag ?? {}).length === 0)) return carried;
    return {
        // The run keeps who sent these values, for a step that makes a record of one.
        ...suppliedBy(carried, [valueSupplierOf(door.executionContext)]),
        [RESUME_SUPPLIED_ADMISSION]: (step) => refuseUnreadableResumeRecords(step, door),
    };
}

/**
 * The places a supplied value names a record:
 *
 *  - an object-form screen's `idVariable`: a record of the form's object;
 *  - a `lookup` field: a record (or each of a list) of the object it references,
 *    on this screen, or on a later one that a value held under its name answers;
 *  - any name the flow's own definition reads as a record id
 *    (`flowDeclaredRecordReads`), read as it reads a start input: the values a
 *    resume supplies are bound from the caller the way a start's inputs are.
 *    `output` is held under the step's id, so the name of a value in it is
 *    `ask.doc` ({@link outputTheFlowNames}).
 */
async function refuseUnreadableResumeRecords(step: ResumeSuppliedStep, door: ResumeRecordDoor): Promise<void> {
    const { flow, screen, variables } = step;
    // A run of a name two packages hold carries its slot key, `PACKAGE/NAME`.
    const named = runFlowOf(step.flowName);
    const flowName = named?.name ?? step.flowName;
    const inputs = [...Object.entries(variables), ...outputTheFlowNames(step)];
    const supplied = flowTakingSuppliedNames(flow, [...new Set(inputs.map(([name]) => name))]);
    const automation = {
        getFlow: async (name: string): Promise<unknown> =>
            name === flowName ? supplied : (door.automation as { getFlow?: (name: string) => Promise<unknown> }).getFlow?.(name),
    };
    const reads = flowWalkReads(door.automation, door.registry);
    const walk = named?.packageId === undefined ? reads : { ...reads, rootPackage: async () => named.packageId! };

    await refuseUnreadableScreenInput(screen, variables, door.executionContext, door.readRecord);
    await refuseUnreadableFlowStartRecords(
        automation,
        flowName,
        { objectName: undefined, recordKeys: [], inputs, screenAnswers: Object.keys(variables) },
        door.executionContext,
        door.readRecord,
        walk,
    );
}

/**
 * The values of `output` the flow names: for each name in its definition that
 * lies under the step's id (`ask.doc`, `ask.payload.docId`), what `output`
 * holds there. The names come from the definition, so what else the caller
 * sends is not looked at.
 */
function outputTheFlowNames({ flow, nodeId, output }: ResumeSuppliedStep): Array<readonly [name: string, value: unknown]> {
    const names = new Set((flow.variables ?? []).map((variable) => variable.name));
    const collect = (slot: unknown): void => {
        const name = handedOnVariable(slot);
        if (name !== undefined) names.add(name);
        else if (slot !== null && typeof slot === 'object') Object.values(slot).forEach(collect);
    };
    collect(flow.nodes);
    const step = `${nodeId}.`;
    return [...names]
        .filter((name) => name.startsWith(step))
        .flatMap((name) => valuesAt(output, name.slice(step.length)).map((value) => [name, value] as const));
}

/**
 * Every value `held` has at a dotted `path`, whichever way its keys divide it:
 * `{ payload: { docId } }` and `{ 'payload.docId': … }` are one place to an
 * expression (the engine's `celScope`), the one written last is the one it
 * reads, and a caller may send both. So each is judged.
 */
function valuesAt(held: unknown, path: string): unknown[] {
    if (held === null || typeof held !== 'object') return [];
    const own = (key: string): unknown =>
        Object.prototype.hasOwnProperty.call(held, key) ? (held as Record<string, unknown>)[key] : undefined;
    const values = [own(path)];
    for (let dot = path.indexOf('.'); dot !== -1; dot = path.indexOf('.', dot + 1)) {
        values.push(...valuesAt(own(path.slice(0, dot)), path.slice(dot + 1)));
    }
    return values.filter((value) => value !== undefined);
}

/**
 * The running flow, read with the supplied names as its inputs, so
 * `flowDeclaredRecordReads` follows them where it follows a start's.
 */
function flowTakingSuppliedNames(flow: ResumeSuppliedStep['flow'], names: readonly string[]): ResumeSuppliedStep['flow'] {
    const declared = flow.variables ?? [];
    const undeclared = names.filter((name) => !declared.some((variable) => variable.name === name));
    return {
        ...flow,
        variables: [
            ...declared.map((variable) => ({ ...variable, isInput: names.includes(variable.name) })),
            ...undeclared.map((name) => ({ name, type: 'text' as const, isInput: true, isOutput: false })),
        ],
    };
}
