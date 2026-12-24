// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#33529] The hook publish door refuses a `condition` that reads a record
 * field on a read event (`beforeFind` / `afterFind`): the event carries no
 * row, so the condition gate rejects the read at run time (#4775). The read's
 * request, which the gate binds as `record`, stays readable. The door gives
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

const hookOn = (events: string[], condition: string, object = 'crm_task') => ({
    name: 'read_gate', object, events, condition,
    body: { language: 'js', source: 'return;' },
});

/** The guard the rule asks for: one `has(...)` for each optional step of the request. */
const GUARDED_OPTIONS_READ = 'has(record.options) && has(record.options.limit)';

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

    it("refuses `record.status` on a wildcard target (`object: '*'`) too", () => {
        const err = publish(hookOn(['beforeFind'], "record.status == 'open'", '*'));
        expect(err).toMatchObject({ code: 'INVALID_METADATA', status: 422 });
        expect((err!.issues ?? []).filter((i) => i.message.includes('a read event'))).toHaveLength(1);
    });

    it("CONTROL: a guarded read of the request the gate binds as `record` (`record.options`) publishes on a wildcard target", () => {
        expect(publish(hookOn(['beforeFind'], GUARDED_OPTIONS_READ, '*'))).toBeNull();
    });

    // [#41007] The same verdict on a named target: the `record.status` refusal above is its control.
    for (const event of ['beforeFind', 'afterFind']) {
        it(`a guarded read of the request (\`record.options\`, \`record.ast\`) publishes on \`${event}\` on a named target`, () => {
            expect(publish(hookOn([event], GUARDED_OPTIONS_READ))).toBeNull();
            expect(publish(hookOn([event], "record.ast.object == 'crm_task'"))).toBeNull();
        });
    }

    // [#43494] The guarded reads above are its control: `has(record.options.limit)`
    // tests `limit` only, and a read made with no options has no `options` to test it in.
    it('refuses `has(record.options.limit)` alone with 422 INVALID_METADATA, naming the guarded form', () => {
        const err = publish(hookOn(['beforeFind'], 'has(record.options.limit)'));
        expect(err).toMatchObject({ code: 'INVALID_METADATA', status: 422 });
        const found = (err!.issues ?? []).filter((i) => i.message.includes('a read event'));
        expect(found).toHaveLength(1);
        expect(found[0]).toMatchObject({ rule: 'expression-invalid', path: 'hooks[0].condition', where: "hook 'read_gate' (crm_task) condition" });
        expect(found[0].message).toContain('`has(record.options) && …`');
    });
});
