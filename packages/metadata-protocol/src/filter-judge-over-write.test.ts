// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46713] What the publish gate states to the engine's filter judge: the
 * definitions of the objects the write changes, and of no other object.
 *
 * The judge here records what it is asked. The engine's verdicts on a stated
 * definition are pinned in `packages/objectql/src/engine-judge-filter.test.ts`,
 * and the doors end to end in
 * `packages/runtime/src/row-rule-on-drafted-object.http.integration.test.ts`
 * (this package may not load the engine: the engine depends on it).
 */

import { describe, expect, it } from 'vitest';
import { evaluateRuntimeAuthoringGate, type RuntimePendingDeclarations } from './runtime-authoring-gate.js';

type Args = Parameters<typeof evaluateRuntimeAuthoringGate>[0];
type Stated = { name: string; fields: Record<string, { type: string }> };

const field = (type: string, more: Record<string, unknown> = {}) => ({ type, label: type, ...more });
const deal = (fields: Record<string, unknown>) => ({ name: 'crm_deal', label: 'Deal', sharingModel: 'private', fields });
const LIVE_DEAL = deal({ title: field('text'), stage: field('text') });
const LIVE_TASK = { name: 'crm_task', label: 'Task', sharingModel: 'private', fields: { status: field('text') } };
const setOn = (object: string, using: string) => ({
    name: 'crm_reps',
    label: 'Reps',
    objects: { [object]: { allowRead: true } },
    rowLevelSecurity: [{ name: 'only', object, operation: 'select', using }],
});

/** Every call the judge received, and the gate's verdict. */
function judge(type: string, name: string, body: unknown, more: Partial<Args> = {}) {
    const calls: Array<{ object: string; stated: Stated[] | undefined }> = [];
    const verdict = evaluateRuntimeAuthoringGate({
        type,
        name,
        body,
        state: 'active',
        objects: [LIVE_DEAL, LIVE_TASK],
        ...more,
        judgeFilter: (object, _where, options) => {
            calls.push({ object, stated: options?.objects as Stated[] | undefined });
            return { ok: true };
        },
    } as Args);
    return { calls, error: verdict.error };
}
const typesOf = (stated: Stated[] | undefined) =>
    stated?.map((o) => [o.name, Object.fromEntries(Object.entries(o.fields).map(([k, f]) => [k, f.type]))]);
const batch = (pending: RuntimePendingDeclarations): Partial<Args> => ({ pending });

describe('the definitions the gate states to the engine judge', () => {
    it('no draft beside the set: none is stated, so the live registry answers alone', () => {
        const { calls } = judge('permission', 'crm_reps', setOn('crm_deal', "record.stage == 'won'"));
        expect(calls).toEqual([{ object: 'crm_deal', stated: undefined }]);
    });

    it('an object the batch drafts, new or live, is stated as drafted', () => {
        const drafted = { name: 'crm_quote', label: 'Quote', fields: { total: field('number') } };
        const changed = deal({ title: field('text'), stage: field('formula', { expression: 'record.title' }) });
        const { calls } = judge(
            'permission', 'crm_reps', setOn('crm_quote', 'record.total > 5'), batch({ objects: [drafted, changed] }),
        );
        expect(calls.map((c) => c.object)).toEqual(['crm_quote']);
        expect(typesOf(calls[0]!.stated)).toEqual([
            ['crm_quote', { total: 'number' }],
            ['crm_deal', { title: 'text', stage: 'formula' }],
        ]);
    });

    it('an object the batch extends is stated with the extension on it, and no untouched object is', () => {
        const { calls } = judge(
            'permission', 'crm_reps', setOn('crm_deal', "record.region == 'north'"),
            batch({ objectExtensions: [{ extend: 'crm_deal', fields: { region: field('text') } }] }),
        );
        expect(typesOf(calls[0]!.stated)).toEqual([['crm_deal', { title: 'text', stage: 'text', region: 'text' }]]);
    });

    it('a batch with no object in it states none', () => {
        const { calls } = judge(
            'permission', 'crm_reps', setOn('crm_deal', "record.stage == 'won'"),
            batch({ permissions: [setOn('crm_deal', "record.stage == 'won'")] }),
        );
        expect(calls.length).toBeGreaterThan(0);
        for (const c of calls) expect(c).toEqual({ object: 'crm_deal', stated: undefined });
    });

    it('an object write states the body it judges, once, with its own package\'s extension on it', () => {
        const body = { ...deal({ stage: field('text') }), defaultRowScope: { name: 'mine', operation: 'select', using: "record.region == 'north'" } };
        const { calls, error } = judge('object', 'crm_deal', body, {
            ownObjectExtensionFields: { region: field('text', { label: 'Region' }) },
            pending: { objects: [body] },
        });
        expect(error).toBeNull();
        const own = calls.filter((c) => c.object === 'crm_deal');
        expect(own.length).toBeGreaterThan(0);
        for (const { stated } of own) expect(typesOf(stated)).toEqual([['crm_deal', { stage: 'text', region: 'text' }]]);
    });

    it('a drafted body with no readable field map is not stated', () => {
        const { calls } = judge(
            'permission', 'crm_reps', setOn('crm_task', "record.status == 'open'"),
            batch({ objects: [{ name: 'crm_quote', fields: ['total'] }, { label: 'no name' }, null] }),
        );
        expect(calls).toEqual([{ object: 'crm_task', stated: undefined }]);
    });
});
