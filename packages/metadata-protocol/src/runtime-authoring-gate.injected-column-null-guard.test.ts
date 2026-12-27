// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#33435] A `publish-drafts` batch that carries a draft of a flow's or hook's
 * own object: `mergePendingDeclarations` replaces the served object with the
 * draft body, which is stored without the injected system columns, so the
 * gate judges the flow or hook over the object as authored. The lint's
 * flow/hook null guard now adds the injected columns such an object does not
 * carry, so the batch refuses the same unguarded ordering the single-item
 * publish refuses over the served object (it accepted it before).
 */

import { describe, expect, it } from 'vitest';
import { applyInjectedSystemColumns } from '@objectstack/metadata-core';
import { evaluateRuntimeAuthoringGate } from './runtime-authoring-gate.js';

const account = {
    name: 'crm_account',
    label: 'Account',
    sharingModel: 'private',
    fields: { name: { type: 'text', label: 'Name' } },
};
const served = applyInjectedSystemColumns(account);

const flowOn = (condition: string) => ({
    name: 'route_owner',
    label: 'Route owner',
    type: 'autolaunched',
    nodes: [
        { id: 'start', type: 'start', label: 'Start', config: { objectName: 'crm_account', triggerType: 'record-after-create', condition } },
        { id: 'done', type: 'end', label: 'Done' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'done' }],
});
// [#34194] Priority 5: below the audit stamp's 10, so the hook reads
// `created_at` / `updated_at` as null (the default priority reads them stamped).
const hookOn = (condition: string, priority: number | 'none' = 5) => ({
    name: 'stamp_probe', object: 'crm_account', events: ['beforeInsert'], condition,
    ...(priority === 'none' ? {} : { priority }),
    body: { language: 'js', source: 'return;' },
});

type Write = { type: 'flow' | 'hook'; body: { name: string } };
const judge = ({ type, body }: Write, pendingObjects?: unknown[]) => {
    const err = evaluateRuntimeAuthoringGate({
        type, name: body.name, state: 'active', body,
        objects: [served],
        ...(pendingObjects ? { pending: { objects: pendingObjects } } : {}),
    }).error as (Error & { issues?: Array<{ message: string }> }) | null;
    return (err?.issues ?? []).map((i) => i.message).filter((m) => m.includes('declares as nullable'));
};

describe('[#33435] a publish-drafts batch holding the object\'s own draft judges the injected columns as the single-item publish does', () => {
    const cases: Array<[string, Write, string]> = [
        ['a flow start condition over `owner_id`', { type: 'flow', body: flowOn("record.owner_id > 'a'") }, '`record.owner_id`'],
        ['a `beforeInsert` hook condition over `created_at`', { type: 'hook', body: hookOn("record.created_at > timestamp('2025-01-01T00:00:00Z')") }, '`record.created_at`'],
    ];
    for (const [title, write, column] of cases) {
        it(`${title}: refused with the object's draft in the batch, as over the served object`, () => {
            const single = judge(write);
            expect(single, 'the single-item publish refuses it over the served object').toHaveLength(1);
            expect(single[0]).toContain(column);
            expect(judge(write, [structuredClone(account)])).toEqual(single);
        });
    }

    it('CONTROL: the guarded spelling publishes with the object\'s draft in the batch', () => {
        const write: Write = { type: 'flow', body: flowOn("record.owner_id != null && record.owner_id > 'a'") };
        expect(judge(write, [structuredClone(account)])).toEqual([]);
    });
});

/**
 * [#34194] A `beforeInsert` hook is judged on `created_at` / `updated_at` by
 * its priority: hooks run in ascending priority and the audit stamp
 * (`sys_stamp_audit_insert`) sits at 10, so only a hook below 10 reads them
 * null. Reading on the engine's insert path: priority 1, 5 and 9 read both
 * null; 10, 11, 50, 100 and none read the stamped values. At 10 the tie keeps
 * registration order and the stamp is registered before any package's hooks
 * are bound, so a hook at 10 reads the stamp and publishes.
 */
describe('[#34194] the hook publish door judges a beforeInsert ordering over created_at by the hook\'s priority', () => {
    const ordering = "record.created_at > timestamp('2025-01-01T00:00:00Z')";
    const publish = (body: { name: string }, pendingObjects?: unknown[]) => evaluateRuntimeAuthoringGate({
        type: 'hook', name: body.name, state: 'active', body, objects: [served],
        ...(pendingObjects ? { pending: { objects: pendingObjects } } : {}),
    }).error as (Error & { code?: string; status?: number; issues?: Array<{ message: string }> }) | null;

    for (const priority of [5, 9]) {
        it(`priority ${priority} runs before the stamp: refused with INVALID_METADATA / 422 naming the column`, () => {
            for (const pending of [undefined, [structuredClone(account)]]) {
                const err = publish(hookOn(ordering, priority), pending);
                expect(err?.code).toBe('INVALID_METADATA');
                expect(err?.status).toBe(422);
                const nullGuard = (err?.issues ?? []).filter((i) => i.message.includes('declares as nullable'));
                expect(nullGuard).toHaveLength(1);
                expect(nullGuard[0]!.message).toContain('`record.created_at`');
            }
        });
    }

    for (const priority of ['none', 100, 10] as const) {
        it(`priority ${priority === 'none' ? 'none declared (default 100)' : priority} runs after the stamp: publishes, with or without the object's draft in the batch`, () => {
            expect(publish(hookOn(ordering, priority))).toBeNull();
            expect(publish(hookOn(ordering, priority), [structuredClone(account)])).toBeNull();
        });
    }

    it('[#41981] a subtraction from a timestamp follows the same priority: refused at 5, publishes at 10 and by default', () => {
        const span = "now() - record.created_at > duration('1h')";
        for (const pending of [undefined, [structuredClone(account)]]) {
            const early = publish(hookOn(span, 5), pending);
            expect(early?.code).toBe('INVALID_METADATA');
            expect((early?.issues ?? []).filter((i) => i.message.includes('declares as nullable'))).toHaveLength(1);
            expect(publish(hookOn(span, 10), pending)).toBeNull();
            expect(publish(hookOn(span, 'none'), pending)).toBeNull();
        }
    });

    it('CONTROL: after the stamp a `previous.` read is still refused: `previous` is null on an insert', () => {
        const err = publish(hookOn('record.updated_at > previous.updated_at', 'none'));
        expect(err?.code).toBe('INVALID_METADATA');
        expect(err?.status).toBe(422);
    });
});

/**
 * [#34196] An `object` write whose validation rule or `requiredWhen` orders an
 * injected column without a null guard: the rule runs before the driver fills
 * `organization_id` on every create, and a system write carries no `owner_id`
 * / `created_by`, so the write the rule guards would be refused at run time.
 * The publish door refuses the object instead.
 */
describe('[#34196] the object publish door refuses a validation rule or requiredWhen that orders an injected column without a guard', () => {
    const withRule = (condition: string) => ({
        ...account,
        validations: [{ name: 'probe_rule', type: 'script', condition, message: 'Probe', severity: 'error' }],
    });
    const withRequiredWhen = (condition: string) => ({
        ...account,
        fields: { ...account.fields, note: { type: 'text', label: 'Note', requiredWhen: condition } },
    });
    const publish = (body: { name: string }) => evaluateRuntimeAuthoringGate({
        type: 'object', name: body.name, state: 'active', body, objects: [served],
    }).error as (Error & { code?: string; status?: number; issues?: Array<{ message: string }> }) | null;

    for (const [site, make] of [['validation rule', withRule], ['requiredWhen', withRequiredWhen]] as const) {
        for (const column of ['organization_id', 'owner_id', 'created_by']) {
            it(`${site} over \`${column}\`: refused with INVALID_METADATA / 422 naming the column`, () => {
                const err = publish(make(`record.${column} > 'a'`));
                expect(err?.code).toBe('INVALID_METADATA');
                expect(err?.status).toBe(422);
                const nullGuard = (err?.issues ?? []).filter((i) => i.message.includes('declares as nullable'));
                expect(nullGuard).toHaveLength(1);
                expect(nullGuard[0]!.message).toContain(`\`record.${column}\``);
            });
        }

        it(`CONTROL: ${site} with the guarded spelling publishes`, () => {
            expect(publish(make("record.organization_id != null && record.organization_id > 'a'"))).toBeNull();
        });

        it(`CONTROL: ${site} over \`created_at\` publishes: the audit stamp writes it before the rules run`, () => {
            expect(publish(make("record.created_at > timestamp('2025-01-01T00:00:00Z')"))).toBeNull();
        });
    }
});

/**
 * [#34196] An `object_extension` write whose added validation rule orders an
 * injected column of its target without a guard: the expression rule runs on
 * that write type too, judging the extension's rules against the target's
 * injected columns, so the publish door refuses the extension as it refuses
 * the object.
 */
describe('[#34196] the object_extension publish door refuses an added validation rule that orders an injected column without a guard', () => {
    const extension = (condition: string) => ({
        extend: 'crm_account',
        validations: [{ name: 'ext_probe_rule', type: 'script', condition, message: 'Probe', severity: 'error' }],
    });
    const publish = (body: { extend: string }) => evaluateRuntimeAuthoringGate({
        type: 'object_extension', name: body.extend, state: 'active', body, objects: [served],
    }).error as (Error & { code?: string; status?: number; issues?: Array<{ message: string }> }) | null;

    for (const column of ['organization_id', 'owner_id']) {
        it(`a rule over \`${column}\`: refused with INVALID_METADATA / 422 naming the column`, () => {
            const err = publish(extension(`record.${column} > 'a'`));
            expect(err?.code).toBe('INVALID_METADATA');
            expect(err?.status).toBe(422);
            const nullGuard = (err?.issues ?? []).filter((i) => i.message.includes('declares as nullable'));
            expect(nullGuard).toHaveLength(1);
            expect(nullGuard[0]!.message).toContain(`\`record.${column}\``);
        });
    }

    it('CONTROL: the guarded spelling publishes', () => {
        expect(publish(extension("record.owner_id != null && record.owner_id > 'a'"))).toBeNull();
    });
});

/**
 * [#41004] An `object_extension` write that adds a field whose `requiredWhen`
 * orders a nullable field without a guard, or reads through a reference: the
 * registry folds the field into its target, so the write path evaluates the
 * predicate as a declared field's and refuses every write it faults on. The
 * extension door now runs the object walk's field-rule pass over the added
 * field, so it refuses the extension as the object door refuses the field.
 */
describe('[#41004] the object_extension publish door judges an added field\'s requiredWhen as the object door judges a declared one', () => {
    const target = { ...account, fields: { ...account.fields, amount: { type: 'number', label: 'Amount' }, parent_acct: { type: 'lookup', label: 'Parent', reference: 'crm_account' } } };
    const servedTarget = applyInjectedSystemColumns(target);
    const extension = (requiredWhen: string) => ({
        extend: 'crm_account',
        fields: { note: { type: 'text', label: 'Note', requiredWhen } },
    });
    const publish = (body: { extend: string }) => evaluateRuntimeAuthoringGate({
        type: 'object_extension', name: body.extend, state: 'active', body, objects: [servedTarget],
    }).error as (Error & { code?: string; status?: number; issues?: Array<{ message: string }> }) | null;

    for (const [title, source, phrase] of [
        ['an unguarded ordering over a nullable field', 'record.amount > 1000', 'declares as nullable'],
        ['a read through a reference', "record.parent_acct.name == 'x'", 'never reads the related record'],
    ] as const) {
        it(`${title}: refused with INVALID_METADATA / 422, located at the entry`, () => {
            const err = publish(extension(source));
            expect(err?.code).toBe('INVALID_METADATA');
            expect(err?.status).toBe(422);
            const found = (err?.issues ?? []).filter((i) => i.message.includes(phrase));
            expect(found).toHaveLength(1);
        });
    }

    it('CONTROL: the guarded spelling publishes', () => {
        expect(publish(extension('record.amount != null && record.amount > 1000'))).toBeNull();
    });
});

/**
 * [#34195] An `object` write whose validation rule reads through a reference
 * the registry injects (`owner_id`, a `lookup` to `sys_user`): the engine
 * serves the hop as through a declared lookup, so a leaf the target does not
 * declare, or the reference read both through the hop and as a plain value,
 * refuses every write. The object door now judges both, as for a declared
 * lookup, where the target is among the door's objects.
 */
describe('[#34195] the object publish door judges a validation rule\'s hop through an injected lookup as through a declared one', () => {
    const user = { name: 'sys_user', label: 'User', fields: { name: { type: 'text', label: 'Name' } } };
    const withRule = (rule: Record<string, unknown>) => ({ ...account, validations: [{ name: 'probe_rule', message: 'Probe', severity: 'error', ...rule }] });
    const publish = (body: { name: string }) => evaluateRuntimeAuthoringGate({
        type: 'object', name: body.name, state: 'active', body, objects: [served, applyInjectedSystemColumns(user)],
    }).error as (Error & { code?: string; status?: number; issues?: Array<{ message: string }> }) | null;

    for (const [title, condition, phrase] of [
        ['a leaf `sys_user` does not declare', "record.owner_id.nmae == 'x'", 'unknown field `nmae` on `sys_user`'],
        ['the reference read both through the hop and as a value', "record.owner_id != null && record.owner_id.name == 'x'", 'is read BOTH through the relationship'],
    ] as const) {
        it(`${title}: refused with INVALID_METADATA / 422`, () => {
            const err = publish(withRule({ type: 'script', condition }));
            expect(err?.code).toBe('INVALID_METADATA');
            expect(err?.status).toBe(422);
            expect((err?.issues ?? []).filter((i) => i.message.includes(phrase))).toHaveLength(1);
        });
    }

    it('CONTROL: a declared leaf read under a `conditional` rule guarded on the reference publishes', () => {
        expect(publish(withRule({
            type: 'conditional', when: 'record.owner_id != null',
            then: { name: 'probe_then', type: 'script', condition: "record.owner_id.name == 'x'", message: 'Probe', severity: 'error' },
        }))).toBeNull();
    });
});
