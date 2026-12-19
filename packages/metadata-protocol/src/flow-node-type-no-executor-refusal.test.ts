// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { evaluateRuntimeAuthoringGate } from './runtime-authoring-gate.js';

/**
 * The publish gate's refusal of a flow node no executor runs, as the save door
 * answers it: the 422 envelope, and a first sentence that says the publish is
 * refused (the rule is an `error`; a message saying the flow publishes would
 * contradict the answer it rides on).
 */
const flow = {
    name: 'qa_bogus_probe',
    label: 'Bogus probe',
    type: 'autolaunched',
    status: 'active',
    nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'weird', type: 'bogus_node', label: 'Weird' },
        { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
        { id: 'e1', source: 'start', target: 'weird' },
        { id: 'e2', source: 'weird', target: 'end' },
    ],
};

describe('flow-node-type-no-executor at the publish gate', () => {
    it('refuses with INVALID_METADATA 422 and a message that says the publish is refused', () => {
        const { error } = evaluateRuntimeAuthoringGate({
            type: 'flow', name: flow.name, state: 'active', body: flow,
            flowNodeTypeVocabulary: ['start', 'end', 'get_record'],
        }) as { error: any };
        expect({ code: error?.code, status: error?.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
        const issue = (error.issues as Array<{ rule: string; message: string; hint?: string }>)
            .find((i) => i.rule === 'flow-node-type-no-executor');
        expect(issue).toBeDefined();
        expect(issue!.message.split(':')[0]).toBe('Publishing this flow is refused');
        expect(issue!.message).not.toMatch(/the flow publishes/);
    });

    it('CONTROL — the same flow with a type the vocabulary runs is not refused for it', () => {
        const runnable = { ...flow, nodes: flow.nodes.map((n) => (n.id === 'weird' ? { ...n, type: 'get_record' } : n)) };
        const { error } = evaluateRuntimeAuthoringGate({
            type: 'flow', name: flow.name, state: 'active', body: runnable,
            flowNodeTypeVocabulary: ['start', 'end', 'get_record'],
        }) as { error: any };
        const rules = ((error?.issues ?? []) as Array<{ rule: string }>).map((i) => i.rule);
        expect(rules).not.toContain('flow-node-type-no-executor');
    });
});
