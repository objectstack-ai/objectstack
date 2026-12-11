// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#33529] The hook publish door refuses a `condition` that reads the record
 * on a read event (`beforeFind` / `afterFind`): the event carries no record,
 * so the condition gate rejects the read at run time (#4775). The door gives
 * the verdict `os validate` gives (the same `@objectstack/lint` pass), in the
 * 422 `INVALID_METADATA` envelope every gated write refuses with.
 */

import { describe, expect, it } from 'vitest';
import { applyInjectedSystemColumns } from '@objectstack/metadata-core';
import { evaluateRuntimeAuthoringGate } from './runtime-authoring-gate.js';

const served = applyInjectedSystemColumns({
    name: 'crm_task',
    label: 'Task',
    sharingModel: 'private',
    fields: { status: { type: 'text', label: 'Status' } },
});

const hookOn = (events: string[], condition: string) => ({
    name: 'read_gate', object: 'crm_task', events, condition,
    body: { language: 'js', source: 'return;' },
});

type GateError = Error & { code?: string; status?: number; issues?: Array<{ rule?: string; path?: string; where?: string; message: string }> };
const publish = (body: { name: string }) =>
    evaluateRuntimeAuthoringGate({ type: 'hook', name: body.name, state: 'active', body, objects: [served] }).error as GateError | null;

describe('[#33529] the hook publish door: a record read in a read-event condition', () => {
    for (const event of ['beforeFind', 'afterFind']) {
        it(`refuses \`record.status\` on \`${event}\` with 422 INVALID_METADATA, naming the hook, the event and the read`, () => {
            const err = publish(hookOn([event], "record.status == 'open'"));
            expect(err).not.toBeNull();
            expect(err!.code).toBe('INVALID_METADATA');
            expect(err!.status).toBe(422);
            const found = (err!.issues ?? []).filter((i) => i.message.includes('a read event'));
            expect(found).toHaveLength(1);
            expect(found[0].message).toContain('`record.status`');
            expect(found[0].message).toContain(`\`${event}\``);
            expect(found[0]).toMatchObject({ rule: 'expression-invalid', path: 'hooks[0].condition', where: "hook 'read_gate' (crm_task) condition" });
        });
    }

    it('CONTROL: the same condition on a write event publishes', () => {
        expect(publish(hookOn(['beforeUpdate'], "record.status == 'open'"))).toBeNull();
    });
});
