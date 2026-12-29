// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46713] What the publish gate states to the engine's filter judge: the
 * definitions of the objects the write changes, each with the fields the registry
 * will serve it with, and of no other object.
 *
 * The judge here records what it is asked. The engine's verdicts on a stated
 * definition are pinned in `packages/objectql/src/engine-judge-filter.test.ts`,
 * and the doors end to end in
 * `packages/runtime/src/row-rule-on-drafted-object.http.integration.test.ts`
 * (this package may not load the engine: the engine depends on it). What the
 * registry answers is pinned in `packages/objectql/src/registry-object-with-layers.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { fieldsServedAfterWrite } from './filter-judge-over-write.js';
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

describe('the fields the registry will serve', () => {
    const served = new Map([['crm_deal', { title: field('text'), region: field('text') }]]);
    const FORMULA = field('formula', { expression: 'record.title' });

    it('stand in for the drafted ones on a permission-set write, for the judge and for the names a rule reads', () => {
        const body = setOn('crm_deal', "record.region == 'north'");
        const redraft = batch({ objects: [deal({ title: field('text') })] });
        const drafted = judge('permission', 'crm_reps', body, redraft);
        expect(JSON.stringify((drafted.error as { issues?: unknown } | null)?.issues)).toContain('rls-predicate-unknown-field');
        const { calls, error } = judge('permission', 'crm_reps', body, { ...redraft, servedFields: served });
        expect(error).toBeNull();
        expect(typesOf(calls[0]!.stated)).toEqual([['crm_deal', { title: 'text', region: 'text' }]]);
    });

    it('stand in for the judge on an object write, whose own names still resolve on the body as written', () => {
        const scoped = (fields: Record<string, unknown>) =>
            ({ ...deal(fields), defaultRowScope: { name: 'mine', operation: 'select', using: "record.region == 'north'" } });
        const { calls, error } = judge('object', 'crm_deal', scoped({ title: field('text'), region: FORMULA }), { servedFields: served });
        expect(error).toBeNull();
        expect(calls.length).toBeGreaterThan(0);
        for (const { stated } of calls) expect(typesOf(stated)).toEqual([['crm_deal', { title: 'text', region: 'text' }]]);

        const absent = judge('object', 'crm_deal', scoped({ title: field('text') }), { servedFields: served });
        expect(JSON.stringify((absent.error as { issues?: unknown } | null)?.issues)).toContain('rls-predicate-unknown-field');
    });

    /** The layers a registry is asked about, by object. */
    function layersAsked(write: Partial<Parameters<typeof fieldsServedAfterWrite>[1]>, registry: Record<string, unknown> = {}) {
        const asked: Record<string, unknown> = {};
        const engine = {
            registry: {
                resolveObjectWithLayers: (name: string, layers: unknown) => {
                    asked[name] = layers;
                    return { fields: { [name]: field('text') } };
                },
                ...registry,
            },
        } as unknown as Parameters<typeof fieldsServedAfterWrite>[0];
        const answer = fieldsServedAfterWrite(engine, { type: 'permission', name: 'crm_reps', body: {}, packageId: 'com.a', ...write });
        return { asked, answer };
    }

    it('are asked for with each drafted layer in the slot it will register in', () => {
        const own = deal({ region: FORMULA });
        const pending = {
            objects: [own],
            objectExtensions: [{ extend: 'crm_deal', priority: 300, fields: { a: field('text') } }, { extend: 'crm_task', fields: { b: field('text') } }],
        };
        const { asked, answer } = layersAsked({ pending });
        expect(asked).toEqual({
            crm_deal: [
                { ownership: 'own', packageId: 'com.a', definition: own },
                { ownership: 'extend', packageId: 'com.a', definition: { fields: { a: field('text') } }, priority: 300 },
            ],
            crm_task: [{ ownership: 'extend', packageId: 'com.a', definition: { fields: { b: field('text') } } }],
        });
        expect([...answer.keys()]).toEqual(['crm_deal', 'crm_task']);
        // Over a packaged owner the row registers as its overlay; a row of no package has no extension.
        const packaged = { getPackagedObjectOwner: () => ({ packageId: 'com.a' }) };
        expect(layersAsked({ pending }, packaged).asked).toMatchObject({ crm_deal: [{ ownership: 'overlay' }, { ownership: 'extend' }] });
        expect(layersAsked({ type: 'object', name: 'crm_deal', body: own, packageId: null }).asked)
            .toEqual({ crm_deal: [{ ownership: 'own', packageId: 'sys_metadata', definition: own }] });
        expect(layersAsked({ pending, packageId: null }).asked).toEqual({ crm_deal: [{ ownership: 'own', packageId: 'sys_metadata', definition: own }] });
        // Two stated for one object are one layer.
        const two = [{ extend: 'crm_task', fields: { a: field('text'), b: field('number') } }, { extend: 'crm_task', fields: { b: field('text') } }];
        expect(layersAsked({ pending: { objectExtensions: two } }).asked)
            .toEqual({ crm_task: [{ ownership: 'extend', packageId: 'com.a', definition: { fields: { a: field('text'), b: field('text') } } }] });
    });

    it('are left out where the registry cannot answer, so the drafted fields are judged', () => {
        const pending = { objects: [deal({}), { fields: {} }, null] };
        const none = (registry: Record<string, unknown>) => [...layersAsked({ pending }, registry).answer.keys()];
        expect(none({ resolveObjectWithLayers: undefined })).toEqual([]);
        expect(none({ resolveObjectWithLayers: () => undefined })).toEqual([]);
        expect(none({ resolveObjectWithLayers: () => { throw new Error('fold'); } })).toEqual([]);
        // Another package owns the object: the draft's own publish refuses it.
        expect(none({ getPackagedObjectOwner: () => ({ packageId: 'com.other' }) })).toEqual([]);
        expect(none({})).toEqual(['crm_deal']);
    });
});
