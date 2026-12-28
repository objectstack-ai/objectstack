// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import {
    applyObjectExtensionMask,
    objectExtensionChildReads,
    relateObjectExtensionMaskPosture,
} from './object-extension-fls.js';
import { objectSchemaFieldPosture, type ObjectSchemaFieldPosture, type ObjectSchemaMaskPosture } from './object-schema-fls.js';

/** [ADR-0106 D1 · #42472] A caller who cannot read a field does not receive its name from an extension read. */

const ACCOUNT_FIELDS = ['name', 'industry', 'secret_score'];

const extension = () => ({
    extend: 'account',
    fields: {
        tier: { type: 'text', label: 'Tier' },
        hidden_rating: { type: 'number', label: 'Rating' },
    },
    fieldPatches: {
        industry: { label: 'Sector' },
        secret_score: { label: 'Score' },
    },
    validations: [
        { name: 'tier_set', type: 'script', condition: 'tier == ""', message: 'Tier is required' },
        { name: 'score_positive', type: 'script', condition: 'secret_score < 0', message: 'Must be positive' },
    ],
    place: [
        { field: 'tier', group: 'basic', after: 'secret_score' },
        { field: 'hidden_rating', group: 'basic' },
        { list: 'invoice', after: 'contact', columns: ['number', 'margin', 'amount'] },
        { list: 'account', columns: ['name', 'secret_score'] },
    ],
    priority: 200,
});

function project(readable: string[], related: Record<string, string[] | undefined> = {}): ObjectSchemaMaskPosture {
    return {
        kind: 'project',
        readable: new Set(readable),
        relate: async (object) => {
            const set = related[object];
            return set === undefined ? undefined : new Set(set);
        },
    };
}

describe('applyObjectExtensionMask', () => {
    it('withholds the extended object\'s unreadable names in every position', async () => {
        const item = extension();
        const posture = await relateObjectExtensionMaskPosture(
            project(['name', 'industry', 'tier'], { invoice: ['number', 'amount'] }), item,
        );
        const { document, fingerprint } = applyObjectExtensionMask(item, posture, ACCOUNT_FIELDS);
        expect(Object.keys(document.fields)).toEqual(['tier']);
        expect(Object.keys(document.fieldPatches)).toEqual(['industry']);
        expect(document.validations.map((rule: any) => rule.name)).toEqual(['tier_set']);
        // A field placement of an unreadable field goes; an unreadable anchor is deleted.
        expect(document.place[0]).toEqual({ field: 'tier', group: 'basic' });
        expect(document.place.some((entry: any) => entry.field === 'hidden_rating')).toBe(false);
        expect(fingerprint).not.toBe('');
        const served = JSON.stringify(document);
        expect(served).not.toContain('secret_score');
        expect(served).not.toContain('hidden_rating');
    });

    it('judges a list placement\'s columns on the list\'s child', async () => {
        const item = extension();
        // `margin` is readable on the extended object but not on the child.
        const posture = await relateObjectExtensionMaskPosture(
            project([...ACCOUNT_FIELDS, 'tier', 'hidden_rating', 'margin'], { invoice: ['number', 'amount'] }), item,
        );
        const { document } = applyObjectExtensionMask(item, posture, ACCOUNT_FIELDS);
        expect(document.place.find((entry: any) => entry.list === 'invoice')?.columns).toEqual(['number', 'amount']);
    });

    it('a list naming the extended object itself is judged there', async () => {
        const item = extension();
        const posture = await relateObjectExtensionMaskPosture(
            project(['name', 'industry', 'tier', 'hidden_rating'], { invoice: ['number', 'margin', 'amount'] }), item,
        );
        const { document } = applyObjectExtensionMask(item, posture, ACCOUNT_FIELDS);
        expect(document.place.find((entry: any) => entry.list === 'account')?.columns).toEqual(['name']);
    });

    it('fails closed when a child was never related or is undetermined', () => {
        const item = extension();
        const posture = project([...ACCOUNT_FIELDS, 'tier', 'hidden_rating']);
        const { document } = applyObjectExtensionMask(item, posture, ACCOUNT_FIELDS);
        const invoice = document.place.find((entry: any) => entry.list === 'invoice');
        expect(invoice).toEqual({ list: 'invoice', after: 'contact' });
    });

    it('fails closed on an undetermined posture on the extended object', () => {
        const item = extension();
        const { document, fingerprint } = applyObjectExtensionMask(item, { kind: 'undetermined' }, ACCOUNT_FIELDS);
        expect(document.fields).toEqual({});
        expect(document.fieldPatches).toEqual({});
        expect(document.validations).toBeUndefined();
        expect(document.place).toEqual([{ list: 'invoice', after: 'contact' }, { list: 'account' }]);
        expect(document.extend).toBe('account');
        expect(fingerprint).not.toBe('');
    });

    it('serves a readable item unchanged, by reference, with no fingerprint', async () => {
        const item = extension();
        const posture = await relateObjectExtensionMaskPosture(
            project([...ACCOUNT_FIELDS, 'tier', 'hidden_rating'], { invoice: ['number', 'margin', 'amount'] }), item,
        );
        const result = applyObjectExtensionMask(item, posture, ACCOUNT_FIELDS);
        expect(result.document).toBe(item);
        expect(result.fingerprint).toBe('');
    });

    it('serves a passthrough caller the item as stored', () => {
        const item = extension();
        const result = applyObjectExtensionMask(item, { kind: 'passthrough', reason: 'exempt' }, ACCOUNT_FIELDS);
        expect(result.document).toBe(item);
    });

    it('judges a relatedLists entry\'s columns on its child, and a group placement\'s fields', async () => {
        const item = {
            extend: 'account',
            fields: { tier: { type: 'text' } },
            relatedLists: ['contact', { list: 'invoice.account_id', columns: ['number', 'margin'] }],
            place: [{ group: { key: 'extra', label: 'Extra', fields: ['tier', 'secret_score'] }, after: 'basic' }],
        };
        const posture = await relateObjectExtensionMaskPosture(project(['name', 'tier'], { invoice: ['number'] }), item);
        expect(objectExtensionChildReads(item)).toEqual([
            { object: 'invoice', field: 'number' }, { object: 'invoice', field: 'margin' },
        ]);
        const { document } = applyObjectExtensionMask(item, posture, ACCOUNT_FIELDS);
        expect(document.relatedLists).toEqual(['contact', { list: 'invoice.account_id', columns: ['number'] }]);
        expect(document.place[0].group.fields).toEqual(['tier']);
    });

    it('two callers denied different names hash apart', async () => {
        const item = extension();
        const a = applyObjectExtensionMask(item, await relateObjectExtensionMaskPosture(project(['name', 'tier']), item), ACCOUNT_FIELDS);
        const b = applyObjectExtensionMask(item, await relateObjectExtensionMaskPosture(project(['name', 'industry', 'tier']), item), ACCOUNT_FIELDS);
        expect(a.fingerprint).not.toBe(b.fingerprint);
    });
});

describe('[ADR-0106, ruling record 6787890900] an extension follows its extended object', () => {
    it('a hidden posture serves nothing, whatever the field half', () => {
        const fieldHalves: ObjectSchemaFieldPosture[] = [
            objectSchemaFieldPosture(project([...ACCOUNT_FIELDS, 'tier', 'hidden_rating'])),
            { kind: 'undetermined' },
            { kind: 'passthrough', reason: 'not-applicable' },
        ];
        for (const fields of fieldHalves) {
            const result = applyObjectExtensionMask(extension(), { kind: 'hidden', fields }, ACCOUNT_FIELDS);
            expect(result.hidden, fields.kind).toBe(true);
            expect(result.document, fields.kind).toEqual({});
        }
    });

    it('every other posture is not hidden', async () => {
        const item = extension();
        for (const posture of [
            await relateObjectExtensionMaskPosture(project(['name']), item),
            { kind: 'undetermined' } as const,
            { kind: 'passthrough', reason: 'exempt' } as const,
        ]) {
            expect(applyObjectExtensionMask(item, posture, ACCOUNT_FIELDS).hidden, posture.kind).toBe(false);
        }
    });
});

describe('the validator changes whenever the served body does: malformed list columns', () => {
    // Every shape below has its `columns` removed for every projected caller,
    // whatever they read; each must enter the fingerprint.
    const MALFORMED: Record<string, Record<string, unknown>> = {
        'relatedLists columns that is no list': { relatedLists: [{ list: 'invoice', columns: 'number' }] },
        'a relatedLists entry naming no child': { relatedLists: [{ columns: ['number'] }] },
        'a relatedLists entry naming an empty child': { relatedLists: [{ list: '', columns: ['number'] }] },
        'a relatedLists column that is no string': { relatedLists: [{ list: 'invoice', columns: ['number', 7] }] },
        'a list placement whose columns is no list': { place: [{ list: 'invoice', columns: { a: 1 } }] },
        'a list placement naming an empty child': { place: [{ list: '', columns: ['number'] }] },
        'a list placement column that is no string': { place: [{ list: 'invoice', columns: [null, 'number'] }] },
        'a recordLink that names no field (#46178)': { relatedLists: [{ list: 'invoice', recordLink: { recordId: 7 } }] },
        'a recordLink on an entry naming no child (#46178)': { relatedLists: [{ recordLink: { recordId: 'number' } }] },
        'a list placement whose recordLink is no object (#46178)': { place: [{ list: 'invoice', recordLink: 'number' }] },
        'an own-object list column that is no string': { place: [{ list: 'account', columns: ['name', 3] }] },
    };

    for (const [label, shape] of Object.entries(MALFORMED)) {
        it(`${label}: removed for a full reader, and fingerprinted`, async () => {
            const item = { extend: 'account', ...shape };
            const posture = await relateObjectExtensionMaskPosture(project(ACCOUNT_FIELDS, { invoice: ['number'] }), item);
            const result = applyObjectExtensionMask(item, posture, ACCOUNT_FIELDS);
            expect(result.document).not.toBe(item);
            expect(result.fingerprint).not.toBe('');
        });
    }

    it('the relate step never asks about the unattributed read', async () => {
        const asked: string[] = [];
        const posture: ObjectSchemaMaskPosture = {
            kind: 'project',
            readable: new Set(ACCOUNT_FIELDS),
            relate: async (object) => {
                asked.push(object);
                return new Set(['number']);
            },
        };
        await relateObjectExtensionMaskPosture(posture, { extend: 'account', ...MALFORMED['a relatedLists entry naming no child'] });
        await relateObjectExtensionMaskPosture(posture, { extend: 'account', ...MALFORMED['a relatedLists column that is no string'] });
        expect(asked).toEqual(['invoice']);
    });

    it('a well-formed item a full reader reads whole still keeps no fingerprint', async () => {
        const item = { extend: 'account', relatedLists: [{ list: 'invoice', columns: ['number'] }], place: [{ list: 'account', columns: ['name'] }] };
        const result = applyObjectExtensionMask(item, await relateObjectExtensionMaskPosture(project(ACCOUNT_FIELDS, { invoice: ['number'] }), item), ACCOUNT_FIELDS);
        expect(result.document).toBe(item);
        expect(result.fingerprint).toBe('');
    });
});

describe('[#46178] a list\'s recordLink is judged on the list\'s child, as its columns are', () => {
    const link = (recordId: string) => ({ recordLink: { recordId } });
    const serve = async (item: Record<string, unknown>, invoice: string[] | undefined) =>
        applyObjectExtensionMask(item, await relateObjectExtensionMaskPosture(project(ACCOUNT_FIELDS, { invoice }), item), ACCOUNT_FIELDS);

    it.each(['place', 'relatedLists'])('%s: withheld where the caller cannot read the field, fingerprinted, the entry kept', async (key) => {
        const item = { extend: 'account', [key]: [{ list: 'invoice', columns: ['number'], ...link('bill') }] };
        const { document, fingerprint } = await serve(item, ['number']);
        expect((document as any)[key]).toEqual([{ list: 'invoice', columns: ['number'] }]);
        expect(fingerprint).not.toBe('');
        // Undetermined child: fails closed.
        expect(JSON.stringify((await serve(item, undefined)).document)).not.toContain('bill');
    });

    it('served as written to a caller who reads it (control)', async () => {
        const item = { extend: 'account', relatedLists: [{ list: 'invoice', ...link('bill') }] };
        const { document, fingerprint } = await serve(item, ['bill']);
        expect(document).toBe(item);
        expect(fingerprint).toBe('');
    });

    it('a list of the extended object\'s own children is judged on its readable set', async () => {
        const item = { extend: 'account', place: [{ list: 'account', ...link('secret_score') }] };
        const posture = await relateObjectExtensionMaskPosture(project(['name']), item);
        const { document, fingerprint } = applyObjectExtensionMask(item, posture, ACCOUNT_FIELDS);
        expect(document.place).toEqual([{ list: 'account' }]);
        expect(fingerprint).not.toBe('');
    });
});
