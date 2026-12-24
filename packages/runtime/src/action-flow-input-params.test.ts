// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `list_actions` publishes a FLOW action's input names (#15705).
 *
 * The MCP `list_actions` tool description promises each action's "input
 * parameters", and `summarizeActionParams` delivered them by iterating
 * `action.params` — the script-action declaration. A flow-typed action almost
 * never declares `params`: its input contract is the target flow's `isInput`
 * variables, which is what `seedDeclaredVariables` binds the caller's bag into.
 * So every flow action listed with no `params` key at all, and an agent could
 * see the action, could invoke it, and had no way to learn a single input name
 * — the reported reproduction passed `due_date` where the flow declares
 * `dueDate` because guessing was the only move available.
 *
 * Pinned here:
 *
 *  1. the inputs are published, in declaration order, with the collecting
 *     screen field's `label` / `type` / `required` / `options` folded in;
 *  2. a variable that is NOT `isInput` stays private — the listing publishes an
 *     input contract, not the flow's internals;
 *  3. an author's own `action.params` still WINS, so this can only fill a
 *     silence and no existing listing changes shape;
 *  4. every absence is inert: no flow, a flow with no variables, a non-flow
 *     action — all answer exactly as they did before.
 *
 * `required` is read off the screen field alone. A flow variable has no
 * `required` key, and inferring one from "declares no `defaultValue`" would
 * invent a contract the author never wrote — the same reason the executor's
 * satisfaction verdict one package over reads `required` from the field spec.
 */

import { describe, it, expect } from 'vitest';

import {
    summarizeAction,
    summarizeActionParams,
    summarizeFlowInputParams,
} from './action-execution.js';
import * as runtimeEntry from './index.js';
import type { FlowInputParamSummary } from './index.js';
// Paid at collection, not inside a clocked case (check:test-source-alias).
import '@objectstack/metadata';

const NO_DEPS: any = {};

/** The card's specimen: `schedule_followup`, `type: 'flow'`, no declared params. */
const FLOW_ACTION = {
    name: 'schedule_followup',
    label: 'Schedule Follow-up',
    type: 'flow',
    target: 'schedule_followup',
    ai: { exposed: true },
    locations: ['record_page'],
};

/**
 * The target flow. `internal_cursor` is deliberately not an input, and
 * `activityType` is collected on a SECOND screen — a wizard's later step is
 * still part of the input contract.
 */
const FLOW = {
    name: 'schedule_followup',
    type: 'screen',
    variables: [
        { name: 'subject', type: 'text', isInput: true },
        { name: 'dueDate', type: 'text', isInput: true },
        { name: 'activityType', type: 'text', isInput: true },
        { name: 'internal_cursor', type: 'number', isInput: false },
    ],
    nodes: [
        { id: 'start', type: 'start' },
        {
            id: 'screen_1', type: 'screen',
            config: {
                fields: [
                    { name: 'subject', label: 'Subject', type: 'text', required: true },
                    { name: 'dueDate', label: 'Due date', type: 'date', required: true },
                ],
            },
        },
        {
            id: 'screen_2', type: 'screen',
            config: {
                fields: [
                    {
                        name: 'activityType', label: 'Activity type', type: 'select',
                        options: [{ value: 'call', label: 'Call' }, { value: 'email', label: 'Email' }],
                    },
                ],
            },
        },
        { id: 'end', type: 'end' },
    ],
};

describe('summarizeFlowInputParams (#15705)', () => {
    it('publishes every isInput variable, in declaration order, enriched from its screen field', () => {
        expect(summarizeFlowInputParams(FLOW)).toEqual([
            { name: 'subject', type: 'string', required: true, description: 'Subject' },
            { name: 'dueDate', type: 'string', required: true, description: 'Due date' },
            {
                name: 'activityType', type: 'string', required: false,
                description: 'Activity type', enum: ['call', 'email'],
            },
        ]);
    });

    it('keeps a non-input variable private', () => {
        const names = summarizeFlowInputParams(FLOW).map((p) => p.name);
        expect(names).not.toContain('internal_cursor');
    });

    it('lists an input no screen collects — without the screen-only enrichments', () => {
        const flow = { ...FLOW, variables: [{ name: 'silent', type: 'number', isInput: true }] };
        expect(summarizeFlowInputParams(flow)).toEqual([
            { name: 'silent', type: 'number', required: false },
        ]);
    });

    it('lists a `list` input as an array and an `object` input as an object when no screen collects it', () => {
        const flow = {
            ...FLOW,
            variables: ['text', 'number', 'boolean', 'object', 'list'].map((type) => ({ name: `a_${type}`, type, isInput: true })),
        };
        expect(summarizeFlowInputParams(flow).map((p) => [p.name, p.type])).toEqual([
            ['a_text', 'string'],
            ['a_number', 'number'],
            ['a_boolean', 'boolean'],
            ['a_object', 'object'],
            ['a_list', 'array'],
        ]);
    });

    it('takes the collecting screen field\'s type over the variable\'s own; a field that names no type leaves the variable\'s', () => {
        const flow = {
            variables: [
                { name: 'typed', type: 'list', isInput: true },
                { name: 'untyped', type: 'list', isInput: true },
            ],
            nodes: [{
                id: 's', type: 'screen',
                config: { fields: [{ name: 'typed', type: 'text' }, { name: 'untyped', label: 'Names' }] },
            }],
        };
        expect(summarizeFlowInputParams(flow)).toEqual([
            { name: 'typed', type: 'string', required: false },
            { name: 'untyped', type: 'array', required: false, description: 'Names' },
        ]);
    });

    it('is inert on every absence', () => {
        expect(summarizeFlowInputParams(undefined)).toEqual([]);
        expect(summarizeFlowInputParams({})).toEqual([]);
        expect(summarizeFlowInputParams({ variables: [] })).toEqual([]);
        expect(summarizeFlowInputParams({ variables: [{ name: 'x', isInput: false }] })).toEqual([]);
    });
});

describe('summarizeActionParams / summarizeAction fall back to the flow (#15705)', () => {
    it('CONTROL — the reported shape: no flow resolved, no params key, exactly as before', () => {
        expect(summarizeActionParams(FLOW_ACTION, undefined)).toEqual([]);
        expect(summarizeAction(NO_DEPS, FLOW_ACTION, undefined, 'crm_lead')).not.toHaveProperty('params');
    });

    it('surfaces the flow inputs once the flow is resolved', () => {
        const summary = summarizeAction(NO_DEPS, FLOW_ACTION, undefined, 'crm_lead', FLOW);
        expect(summary.params.map((p: any) => p.name)).toEqual(['subject', 'dueDate', 'activityType']);
        // The rest of the summary is untouched by this change.
        expect(summary).toMatchObject({ name: 'schedule_followup', type: 'flow', requiresRecord: true });
    });

    it("CONTROL — an author's own declared params still win outright", () => {
        const declaring = {
            ...FLOW_ACTION,
            params: [{ name: 'only_this', type: 'text', required: true, label: 'Only this' }],
        };
        const params = summarizeActionParams(declaring, undefined, FLOW);
        expect(params.map((p: any) => p.name)).toEqual(['only_this']);
    });

    it('CONTROL — a declared param is read as a field type: `list` and `object` are flow variable words, not its own', () => {
        const declaring = { ...FLOW_ACTION, params: [{ name: 'a', type: 'list' }, { name: 'b', type: 'object' }] };
        expect(summarizeActionParams(declaring, undefined, FLOW).map((p: any) => p.type)).toEqual(['string', 'string']);
    });

    it('CONTROL — a non-flow action handed a flow is unchanged (the caller resolves none)', () => {
        const script = { name: 'close_case', type: 'script', target: 'closeCase', locations: ['record_page'] };
        expect(summarizeActionParams(script, undefined)).toEqual([]);
        expect(summarizeAction(NO_DEPS, script, undefined, 'crm_case')).not.toHaveProperty('params');
    });
});

describe('the package entry exports the flow input reader (#41704)', () => {
    it('answers a host exactly what list_actions publishes for the same flow action', () => {
        const fromEntry: FlowInputParamSummary[] = runtimeEntry.summarizeFlowInputParams(FLOW);
        expect(fromEntry.map((p) => p.name)).toEqual(['subject', 'dueDate', 'activityType']);
        expect(summarizeAction(NO_DEPS, FLOW_ACTION, undefined, 'crm_lead', FLOW).params).toEqual(fromEntry);
    });
});
