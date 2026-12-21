// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import {
    applyObjectExtensionMask,
    objectExtensionChildReads,
    relateObjectExtensionMaskPosture,
} from './object-extension-fls.js';
import type { ObjectSchemaMaskPosture } from './object-schema-fls.js';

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
