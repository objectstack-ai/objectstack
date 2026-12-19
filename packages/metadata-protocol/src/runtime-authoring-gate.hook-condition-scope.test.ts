// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#33529] The hook publish door refuses a `condition` that reads a name its
 * gate does not bind: a root other than `record` / `previous` (the acting
 * user under any spelling) on any event, and an unguarded `previous` read on
 * an insert event, where `previous` is null. Both fault at run time and abort
 * the write (#4775). The door gives the verdict `os validate` gives (the same
 * `@objectstack/lint` pass), in the 422 `INVALID_METADATA` envelope every
 * gated write refuses with.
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
    name: 'binding_gate', object, events, condition,
    body: { language: 'js', source: 'return;' },
});

type GateError = Error & { code?: string; status?: number; issues?: Array<{ rule?: string; path?: string; where?: string; message: string }> };
const publish = (body: { name: string }) =>
    evaluateRuntimeAuthoringGate({ type: 'hook', name: body.name, state: 'active', body, objects: [served] }).error as GateError | null;

describe('[#33529] the hook publish door: a condition reading a name its gate does not bind', () => {
    it('refuses `current_user` with 422 INVALID_METADATA, naming the hook and the root', () => {
        const err = publish(hookOn(['beforeInsert', 'beforeUpdate'], "current_user.id == 'u1'"));
        expect(err).toMatchObject({ code: 'INVALID_METADATA', status: 422 });
        const found = (err!.issues ?? []).filter((i) => i.message.includes('a hook condition binds only'));
        expect(found).toHaveLength(1);
        expect(found[0].message).toContain('`current_user`');
        expect(found[0]).toMatchObject({ rule: 'expression-invalid', path: 'hooks[0].condition', where: "hook 'binding_gate' (crm_task) condition" });
    });

    it("refuses the user root on a wildcard target (`object: '*'`) too", () => {
        const err = publish(hookOn(['afterUpdate'], "user.id == 'u1'", '*'));
        expect(err).toMatchObject({ code: 'INVALID_METADATA', status: 422 });
        expect((err!.issues ?? []).filter((i) => i.message.includes('a hook condition binds only'))).toHaveLength(1);
    });

    for (const event of ['beforeInsert', 'afterInsert']) {
        it(`refuses an unguarded \`previous.status\` on \`${event}\`, naming the event and the read`, () => {
            const err = publish(hookOn([event, 'afterUpdate'], "previous.status == 'open'"));
            expect(err).toMatchObject({ code: 'INVALID_METADATA', status: 422 });
            const found = (err!.issues ?? []).filter((i) => i.message.includes('an insert event'));
            expect(found).toHaveLength(1);
            expect(found[0].message).toContain('`previous.status`');
            expect(found[0].message).toContain(`\`${event}\``);
            expect(found[0]).toMatchObject({ rule: 'expression-invalid', path: 'hooks[0].condition' });
        });
    }

    it('CONTROL: the guarded transition test publishes on insert and update', () => {
        expect(publish(hookOn(['beforeInsert', 'beforeUpdate'], "previous == null || previous.status != 'open'"))).toBeNull();
    });

    it('CONTROL: the unguarded transition test publishes on update alone', () => {
        expect(publish(hookOn(['beforeUpdate'], "previous.status != 'open' && record.status == 'open'"))).toBeNull();
    });
});
