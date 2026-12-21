// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0106 D1 · #42472] A caller who cannot read a field does not receive its
// name from an `object_extension` read, as with the object document — on the
// `/meta` item, list and layered chains every transport runs.

import { describe, expect, it } from 'vitest';
import '@objectstack/spec/ui';
import '@objectstack/spec/system';
import { ObjectSchemaMaskEvaluationError, type ObjectSchemaMaskPosture } from '@objectstack/metadata-core';
import { createMetaItemAnswer, createMetaLayeredAnswer, createMetaListAnswer } from './meta-item-read-gate';

const ACCOUNT = { name: 'account', fields: { name: { type: 'text' }, secret_score: { type: 'number' } } };

const EXTENSION = {
    name: 'account_ext',
    extend: 'account',
    fields: { tier: { type: 'text' }, hidden_rating: { type: 'number' } },
    fieldPatches: { secret_score: { label: 'Score' } },
    validations: [{ name: 'score_positive', type: 'script', condition: 'secret_score < 0', message: 'Positive' }],
    place: [
        { field: 'hidden_rating', group: 'basic' },
        { list: 'invoice', columns: ['number', 'margin'] },
    ],
};

/** A posture on `account` for a caller reading `readable` there, and `invoice` per `invoiceReadable`. */
function posture(readable: string[] | 'undetermined', invoiceReadable?: string[]): ObjectSchemaMaskPosture {
    if (readable === 'undetermined') return { kind: 'undetermined' };
    return {
        kind: 'project',
        readable: new Set(readable),
        relate: async (object) => (object === 'invoice' && invoiceReadable ? new Set(invoiceReadable) : undefined),
    };
}

function sources(account: ObjectSchemaMaskPosture): any {
    return {
        translateList: async (_t: string, list: unknown) => list,
        translateEnvelope: async (env: any, doc: unknown) => ({ ...env, item: doc }),
        requestLocale: () => undefined,
        resolveExecCtx: async () => ({ userId: 'u1', systemPermissions: [] }),
        resolveObjectMasker: async () => async (name: string) =>
            (name === 'account' ? account : { kind: 'passthrough', reason: 'not-applicable' }),
        listMetaItems: (type: string) => Promise.resolve(type === 'object' ? [ACCOUNT] : []),
    };
}

const copy = () => JSON.parse(JSON.stringify(EXTENSION));
const NOT_APPLICABLE = { kind: 'passthrough', reason: 'not-applicable' } as ObjectSchemaMaskPosture;
const POLICY = { arms: 'all', app: 'gate' } as const;

async function readItem(account: ObjectSchemaMaskPosture) {
    const answer = await createMetaItemAnswer(sources(account), {
        metaType: 'object_extension', name: 'account_ext', policy: POLICY, maskPosture: NOT_APPLICABLE,
    })({ type: 'object_extension', name: 'account_ext', item: copy() });
    if (answer.kind !== 'serve') throw new Error(`not served: ${answer.kind}`);
    return answer as { envelope: any; etag?: string };
}

async function readList(account: ObjectSchemaMaskPosture) {
    const answer = await createMetaListAnswer(sources(account), {
        metaType: 'object_extension', query: {}, previewDrafts: false,
    })([copy()]);
    if (!answer.ok) throw new Error('list not served');
    return answer.data as any;
}

async function readLayered(account: ObjectSchemaMaskPosture) {
    const answer = await createMetaLayeredAnswer(sources(account), {
        metaType: 'object_extension', name: 'account_ext', maskPosture: NOT_APPLICABLE,
    } as any)({ code: copy(), effective: copy() });
    if (answer.kind !== 'serve') throw new Error(`not served: ${answer.kind}`);
    return answer.layered as any;
}

const listed = (data: any) => (Array.isArray(data) ? data : data.items)[0];

describe('[#42472] object_extension reads withhold the names a caller cannot read', () => {
    it('item: a denied name is gone from every position, list columns judged on the child', async () => {
        const served = (await readItem(posture(['name', 'tier'], ['number']))).envelope.item;
        expect(JSON.stringify(served)).not.toMatch(/secret_score|hidden_rating|margin/);
        expect(Object.keys(served.fields)).toEqual(['tier']);
        expect(served.place).toEqual([{ list: 'invoice', columns: ['number'] }]);
    });

    it('list: each item is projected the same way', async () => {
        const served = listed(await readList(posture(['name', 'tier'], ['number'])));
        expect(JSON.stringify(served)).not.toMatch(/secret_score|hidden_rating|margin/);
    });

    it('layered: every layer is projected', async () => {
        const layered = await readLayered(posture(['name', 'tier'], ['number']));
        for (const layer of ['code', 'effective']) {
            expect(JSON.stringify(layered[layer]), layer).not.toMatch(/secret_score|hidden_rating|margin/);
        }
    });

    it('a caller who reads every name is served the item unchanged', async () => {
        const all = posture(['name', 'secret_score', 'tier', 'hidden_rating'], ['number', 'margin']);
        expect((await readItem(all)).envelope.item).toEqual(EXTENSION);
        expect(listed(await readList(all))).toEqual(EXTENSION);
        expect((await readLayered(all)).effective).toEqual(EXTENSION);
    });

    it('fails closed on an undetermined posture on the extended object', async () => {
        const served = (await readItem(posture('undetermined'))).envelope.item;
        expect(served.fields).toEqual({});
        expect(JSON.stringify(served)).not.toMatch(/secret_score|hidden_rating|tier|margin|number/);
    });

    it('fails closed on a child whose readable set cannot be determined', async () => {
        const served = (await readItem(posture(['name', 'secret_score', 'tier', 'hidden_rating']))).envelope.item;
        expect(served.place).toContainEqual({ list: 'invoice' });
    });

    it('two callers denied different names are handed different validators', async () => {
        const a = await readItem(posture(['name', 'tier'], ['number']));
        const b = await readItem(posture(['name', 'secret_score', 'tier', 'hidden_rating'], ['number', 'margin']));
        expect(a.etag).toBeDefined();
        expect(a.etag).not.toBe(b.etag);
    });
});

describe('[ADR-0106, ruling record 6787890900] an object_extension read follows its extended object', () => {
    const SERVED = posture(['name', 'tier'], ['number']);
    const hidden = (fields: ObjectSchemaMaskPosture = SERVED): ObjectSchemaMaskPosture =>
        ({ kind: 'hidden', fields } as ObjectSchemaMaskPosture);

    const answerItem = (account: ObjectSchemaMaskPosture | (() => Promise<never>), metaType = 'object_extension') =>
        createMetaItemAnswer(
            typeof account === 'function'
                ? { ...sources(SERVED), resolveObjectMasker: async () => account }
                : sources(account),
            { metaType, name: 'account_ext', policy: POLICY, maskPosture: NOT_APPLICABLE },
        )({ type: 'object_extension', name: 'account_ext', item: copy() });

    const answerLayered = (account: ObjectSchemaMaskPosture) =>
        createMetaLayeredAnswer(sources(account), {
            metaType: 'object_extension', name: 'account_ext', maskPosture: NOT_APPLICABLE,
        } as any)({ code: copy(), effective: copy() });

    const OTHER = { name: 'contact_ext', extend: 'contact', fields: { nick: { type: 'text' } } };

    for (const metaType of ['object_extension', 'object_extensions']) {
        it(`item (${metaType}): an extension of a hidden object answers absent, as the object read does`, async () => {
            expect(await answerItem(hidden(), metaType)).toEqual({ kind: 'refuse', refusal: { reason: 'absent' } });
        });

        it(`list (${metaType}): an extension of a hidden object is left out, the others kept`, async () => {
            const answer = await createMetaListAnswer(sources(hidden()), {
                metaType, query: {}, previewDrafts: false,
            })([copy(), JSON.parse(JSON.stringify(OTHER))]);
            if (!answer.ok) throw new Error('list not served');
            const items = Array.isArray(answer.data) ? answer.data : (answer.data as any).items;
            expect(items.map((item: any) => item.name)).toEqual(['contact_ext']);
        });
    }

    it('layered: any layer extending a hidden object answers the whole read absent', async () => {
        expect(await answerLayered(hidden())).toEqual({ kind: 'refuse', refusal: { reason: 'absent' } });
    });

    it('hidden with an undetermined or passthrough field half is still absent (fail closed)', async () => {
        for (const fields of [{ kind: 'undetermined' }, NOT_APPLICABLE] as ObjectSchemaMaskPosture[]) {
            expect(await answerItem(hidden(fields)), fields.kind).toEqual({ kind: 'refuse', refusal: { reason: 'absent' } });
        }
    });

    it('a served object: the extension is shaped by the field rule, not withheld', async () => {
        const answer = await answerItem(SERVED);
        if (answer.kind !== 'serve') throw new Error(answer.kind);
        expect(Object.keys((answer as any).envelope.item.fields)).toEqual(['tier']);
    });

    it('a caller exempt from projection is served the item unchanged', async () => {
        const answer = await answerItem({ kind: 'passthrough', reason: 'exempt' });
        if (answer.kind !== 'serve') throw new Error(answer.kind);
        expect((answer as any).envelope.item).toEqual(EXTENSION);
    });

    it('an object verdict that cannot be evaluated is the field-visibility fault, never the item', async () => {
        const fault = async () => { throw new ObjectSchemaMaskEvaluationError('account', new Error('boom')); };
        expect(await answerItem(fault as any)).toEqual({ kind: 'mask-fault', object: 'account' });
    });
});
