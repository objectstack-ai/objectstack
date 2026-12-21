// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0106 D1 · #42472] A caller who cannot read a field does not receive its
// name from an `object_extension` read, as with the object document — on the
// `/meta` item, list and layered chains every transport runs.

import { describe, expect, it } from 'vitest';
import '@objectstack/spec/ui';
import '@objectstack/spec/system';
import type { ObjectSchemaMaskPosture } from '@objectstack/metadata-core';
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
