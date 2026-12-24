// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The record ids a resumed SCREEN submits, read in the caller's own scope
 * before the run continues: the one check both resume doors ask (REST
 * `POST /automation/:name/runs/:runId/resume`, and `resume_run` at its MCP
 * tool and its host door).
 *
 * A resumed run continues under the identity stored on the run, and a flow
 * declared `runAs: 'system'` reads and writes past the person who answers the
 * screen. The doors that START an action already refuse a record id its caller
 * cannot read; an id that arrived in a screen's answer reached the flow
 * unread. It is refused here with the same reader and the same answer,
 * `404 RECORD_NOT_FOUND`: a hidden row and an id naming nothing are one
 * refusal. Asked before the engine is, so a refused resume consumes nothing
 * and the run stays paused on its screen.
 *
 * What is read, off the screen the run is paused on:
 *
 *  - a flat screen: the value under every `type: 'lookup'` field, from the
 *    field's `reference` object (the one screen field type whose value names a
 *    record of a declared object);
 *  - an object form: the saved record's id, under the screen's `idVariable`,
 *    from the form's own object.
 *
 * No key exempts a field, and the flow's `runAs` is not asked: a run as the
 * user can hand the id to a system sub-flow, and a refusal here keeps the run
 * where a later one ends it. Only the system principal, which reads every row
 * anyway, is not read. A pause that shows no screen submits no screen's answer
 * and is not judged here.
 *
 * A param-less flow action asks the same of a screen field its caller fills
 * ahead of the pause: `refuseUnreadableFlowStartRecords`'s `screenAnswers`
 * (`action-execution.ts`).
 */

import type { AutomationResult, ScreenSpec } from '@objectstack/spec/contracts';

import {
    actionParamCallerReads,
    loadActionParamCallerReads,
    refuseUndeliveredActionParams,
} from './action-execution.js';

/** One submitted name that carries a record id, as the start doors' reader takes a param. */
interface ScreenRecordInput {
    name: string;
    type: 'lookup';
    reference?: string;
}

/** The names under which `screen` takes the id of a record of a declared object. */
function screenRecordInputs(screen: ScreenSpec): ScreenRecordInput[] {
    if (screen.kind === 'object-form') {
        return typeof screen.idVariable === 'string' && screen.idVariable !== ''
            ? [{ name: screen.idVariable, type: 'lookup', reference: screen.objectName }]
            : [];
    }
    return (Array.isArray(screen.fields) ? screen.fields : [])
        .filter((field) => field?.type === 'lookup')
        .map((field) => ({ name: field.name, type: 'lookup' as const, reference: field.reference }));
}

/**
 * Refuse a screen's answer that names a record `executionContext` cannot read.
 * `values` is the submission as the resume signal carries it; `readRecord` is
 * the door's own caller-scope `get`.
 *
 * Throws the start doors' refusals: `404 RECORD_NOT_FOUND` for an id the
 * caller's scope does not deliver, `400 VALIDATION_FAILED` naming the field for
 * a value that is no id, and `503` for a lookup that names no object (a run
 * suspended before the platform required one), whose id cannot be checked.
 */
export async function refuseUnreadableScreenInput(
    screen: ScreenSpec | null | undefined,
    values: Record<string, unknown> | undefined,
    executionContext: { isSystem?: boolean } | null | undefined,
    readRecord: (objectName: string, recordId: string) => Promise<unknown>,
): Promise<void> {
    if (!screen || !values || executionContext?.isSystem === true) return;
    const inputs = screenRecordInputs(screen);
    if (inputs.length === 0) return;
    // Every input declares its own type and object, so no field is resolved.
    const reads = await actionParamCallerReads({ params: inputs }, undefined, '', values, async () => undefined);
    refuseUndeliveredActionParams(await loadActionParamCallerReads(reads, readRecord), executionContext);
}

/**
 * The screen `runId` is paused on, for a resume door that reads the answer
 * against it: `null` when the pause shows none.
 *
 * Asked with the engine's `strict`, so a suspended-run store that cannot be
 * read is a refusal and never "no screen", which would hand the answer's ids on
 * unread. The refusal is the engine's own `STORE_UNAVAILABLE` result, for the
 * door to answer through `classifyResumeResult` (`503`, the run left as it is)
 * as it answers the same outage found by the resume itself.
 */
export async function readPausedScreen(
    automation: {
        getSuspendedScreen?(runId: string, options?: { strict?: boolean }): Promise<ScreenSpec | null>;
    },
    runId: string,
    logger: { error(message: string, error?: Error, meta?: Record<string, unknown>): void } | undefined,
): Promise<{ screen: ScreenSpec | null } | { refusal: AutomationResult }> {
    try {
        return { screen: (await automation.getSuspendedScreen?.(runId, { strict: true })) ?? null };
    } catch (err) {
        (logger ?? console).error(
            `[automation] the screen run '${runId}' is paused on could not be read, so its answer was refused; the run `
                + 'is left as it is and the resume can be retried once the store is available',
            err instanceof Error ? err : new Error(String(err)),
        );
        return {
            refusal: {
                success: false,
                code: 'STORE_UNAVAILABLE',
                error: `The screen run '${runId}' is paused on could not be read. Retry once the store is available.`,
            },
        };
    }
}
