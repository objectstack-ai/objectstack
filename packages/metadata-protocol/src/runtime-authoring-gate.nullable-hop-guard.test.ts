// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41833] The publish doors refuse a validation rule that reads THROUGH a
 * nullable reference with no guard the engine honours. ObjectQL resolves the
 * hop before it evaluates the predicate, so on a write where the reference is
 * empty the write is refused ("no single related record") whichever operator
 * reads it; `os build` refuses the rule (`validate-expressions.rule-one-hop.test.ts`
 * in `@objectstack/lint`), and the `object` and `object_extension` doors give
 * the same verdict over the served objects, an injected reference included.
 * The guard the engine honours is an enclosing `conditional` whose `when` is
 * `record.<reference> != null`; that rule publishes.
 */

import { describe, expect, it } from 'vitest';
import { applyInjectedSystemColumns } from '@objectstack/metadata-core';
import { evaluateRuntimeAuthoringGate } from './runtime-authoring-gate.js';

// `name` required: an operator on a nullable related field is a verdict of its own (#43493).
const line = { name: 'qa_line', label: 'Line', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name', required: true } } };
const order = {
    name: 'qa_order',
    label: 'Order',
    sharingModel: 'private',
    fields: {
        name: { type: 'text', label: 'Name' },
        parent: { type: 'lookup', label: 'Parent', reference: 'qa_line' },
    },
};
const served = [applyInjectedSystemColumns(line), applyInjectedSystemColumns(order)];

const script = (condition: string) => ({ name: 'probe_rule', type: 'script', condition, message: 'Probe', severity: 'error' });
const guarded = (condition: string, field: string) => ({
    name: 'probe_guard', type: 'conditional', when: `record.${field} != null`, message: 'Probe', severity: 'error',
    then: script(condition),
});

type GateError = Error & { code?: string; status?: number; issues?: Array<{ message: string }> };
const publishObject = (validations: unknown[]) => evaluateRuntimeAuthoringGate({
    type: 'object', name: 'qa_order', state: 'active', body: { ...order, validations }, objects: served,
}).error as GateError | null;
const publishExtension = (validations: unknown[]) => evaluateRuntimeAuthoringGate({
    type: 'object_extension', name: 'qa_order', state: 'active', body: { extend: 'qa_order', validations }, objects: served,
}).error as GateError | null;
const hopIssues = (err: GateError | null, field: string) =>
    (err?.issues ?? []).filter((i) => i.message.includes(`through \`record.${field}\``) && i.message.includes('no related record to read'));

describe('[#41833] the object and object_extension doors refuse an unguarded hop through a nullable reference', () => {
    for (const [door, publish] of [['object', publishObject], ['object_extension', publishExtension]] as const) {
        for (const [field, condition] of [
            ['parent', "record.parent.name > 'a'"],
            ['parent', "record.parent.name == 'x'"],
            ['owner_id', "record.owner_id.name > 'a'"],
        ] as const) {
            it(`${door}: \`${condition}\` is refused with INVALID_METADATA / 422 naming \`record.${field}\``, () => {
                const err = publish([script(condition)]);
                expect(err?.code).toBe('INVALID_METADATA');
                expect(err?.status).toBe(422);
                const hops = hopIssues(err, field);
                expect(hops).toHaveLength(1);
                expect(hops[0]!.message).toContain(`whose \`when\` is \`record.${field} != null\``);
            });

            it(`CONTROL: ${door}: the same read under a \`conditional\` whose \`when\` is \`record.${field} != null\` publishes`, () => {
                expect(publish([guarded(condition, field)])).toBeNull();
            });
        }
    }
});
