// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The hook publish door refuses a `condition` that reads THROUGH a reference
 * field (`record.parent.name`, `record.owner_id.name`): the condition gate
 * loads no related record, so the read faults and aborts every write that
 * sets the reference. Both doors give the verdict `os validate` gives (the
 * same `@objectstack/lint` pass), in the 422 `INVALID_METADATA` envelope: the
 * single-item publish over the served objects, and a `publish-drafts` batch
 * carrying the object's own draft, which replaces the served object with the
 * body as authored (no injected columns). A wildcard hook (`object: '*'`) is
 * judged against the injected reference columns, at both doors.
 */

import { describe, expect, it } from 'vitest';
import { applyInjectedSystemColumns } from '@objectstack/metadata-core';
import { evaluateRuntimeAuthoringGate } from './runtime-authoring-gate.js';

const account = { name: 'crm_account', label: 'Account', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } };
const deal = {
    name: 'crm_deal',
    label: 'Deal',
    sharingModel: 'private',
    fields: {
        title: { type: 'text', label: 'Title' },
        parent: { type: 'lookup', label: 'Parent', reference: 'crm_account' },
    },
};
const served = [applyInjectedSystemColumns(account), applyInjectedSystemColumns(deal)];

const hookOn = (condition: string, object: string = 'crm_deal') => ({
    name: 'deal_gate', object, events: ['beforeInsert', 'beforeUpdate'], condition,
    body: { language: 'js', source: 'return;' },
});

type GateError = Error & { code?: string; status?: number; issues?: Array<{ rule?: string; path?: string; where?: string; message: string }> };
const publish = (condition: string, batch: boolean, object?: string) => {
    const body = hookOn(condition, object);
    return evaluateRuntimeAuthoringGate({
        type: 'hook', name: body.name, state: 'active', body, objects: served,
        ...(batch ? { pending: { objects: [structuredClone(deal)] } } : {}),
    }).error as GateError | null;
};

describe('the hook publish doors refuse a condition that reads through a reference field', () => {
    const cases: Array<[string, string, string]> = [
        ['a declared lookup', "record.parent != null && record.parent.name == 'Acme'", '`record.parent`'],
        ['the injected owner_id', "record.owner_id != null && record.owner_id.name == 'Ann'", '`record.owner_id`'],
    ];
    for (const [title, condition, path] of cases) {
        for (const batch of [false, true]) {
            it(`${title}, ${batch ? 'a publish-drafts batch with the object\'s draft' : 'the single-item publish'}: 422 INVALID_METADATA naming the hop`, () => {
                const err = publish(condition, batch);
                expect(err).not.toBeNull();
                expect(err!.code).toBe('INVALID_METADATA');
                expect(err!.status).toBe(422);
                const found = (err!.issues ?? []).filter((i) => i.message.includes('a hook condition never reads the related record'));
                expect(found).toHaveLength(1);
                expect(found[0].message).toContain(`through ${path}`);
                expect(found[0]).toMatchObject({ rule: 'expression-invalid', where: "hook 'deal_gate' (crm_deal) condition" });
            });
        }
    }

    for (const batch of [false, true]) {
        it(`CONTROL (${batch ? 'batch' : 'single'}): comparing the reference itself publishes`, () => {
            expect(publish("record.parent == 'acc_1' && record.owner_id != null", batch)).toBeNull();
        });
    }
});

describe("the hook publish doors judge a wildcard hook (`object: '*'`) against the injected reference columns", () => {
    for (const batch of [false, true]) {
        const door = batch ? 'a publish-drafts batch with an object\'s draft' : 'the single-item publish';
        it(`${door}: a read through the injected owner_id is 422 INVALID_METADATA naming the hop`, () => {
            const err = publish("record.owner_id != null && record.owner_id.name == 'Ann'", batch, '*');
            expect(err).not.toBeNull();
            expect(err!.code).toBe('INVALID_METADATA');
            expect(err!.status).toBe(422);
            const found = (err!.issues ?? []).filter((i) => i.message.includes('a hook condition never reads the related record'));
            expect(found).toHaveLength(1);
            expect(found[0].message).toContain('through `record.owner_id`');
            expect(found[0]).toMatchObject({ rule: 'expression-invalid', where: "hook 'deal_gate' (*) condition" });
        });

        it(`CONTROL (${batch ? 'batch' : 'single'}): own scalar columns and the reference read as a value publish`, () => {
            expect(publish("record.status == 'open' && record.owner_id != null", batch, '*')).toBeNull();
        });
    }
});
