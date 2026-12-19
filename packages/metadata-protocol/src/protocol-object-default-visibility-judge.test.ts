// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.1] The generic doors' judge of an object's default visibility
 * and the Setup door's pass. Each door's refusal over a real store is pinned
 * in `packages/runtime/src/domains/object-default-visibility.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import {
    asObjectDefaultVisibilityWrite,
    isObjectDefaultVisibilityWrite,
    objectDefaultVisibilityChange,
    objectDefaultVisibilityChangeRefusal,
    objectDefaultVisibilityDoorRefusal,
    type ObjectDefaultVisibilityDoor,
} from './protocol-object-default-visibility-judge.js';

const PAIR = 'com.acme.crm.custom';
const hostWith = (rows: Array<{ package_id: string | null; metadata: unknown }>) => {
    const reads: Array<[string, string]> = [];
    return {
        reads,
        host: { readItemActiveRows: async (type: string, name: string) => { reads.push([type, name]); return rows; } } as any,
    };
};

describe('[ADR-0168 D3.1] objectDefaultVisibilityChange: equality, never width', () => {
    it('the same value, or none on both sides (a null is none), is no change', () => {
        expect(objectDefaultVisibilityChange({ sharingModel: 'private' }, { sharingModel: 'private' })).toBeUndefined();
        expect(objectDefaultVisibilityChange({ extend: 'a' }, undefined)).toBeUndefined();
        expect(objectDefaultVisibilityChange({ sharingModel: null }, { extend: 'a' })).toBeUndefined();
    });

    it('a removal, a new value, a wider and a tighter value are each a change', () => {
        expect(objectDefaultVisibilityChange({ extend: 'a' }, { sharingModel: 'private' })).toEqual({ from: 'private', to: undefined });
        expect(objectDefaultVisibilityChange({ sharingModel: 'private' }, undefined)).toEqual({ from: undefined, to: 'private' });
        expect(objectDefaultVisibilityChange({ sharingModel: 'public_read' }, { sharingModel: 'private' })).toBeDefined();
        expect(objectDefaultVisibilityChange({ sharingModel: 'private' }, { sharingModel: 'public_read' })).toBeDefined();
    });
});

describe('[ADR-0168 D3.1] the refusal sentence', () => {
    const doors: ObjectDefaultVisibilityDoor[] = ['save', 'draft', 'promote', 'restore', 'delete', 'revert'];
    it('every door: VALIDATION_ERROR / 400, the key located, Setup → Access overview and the remedy inside 500 characters', () => {
        for (const door of doors) {
            const err = objectDefaultVisibilityChangeRefusal(door, 'crm_opportunity', PAIR, { from: 'private', to: undefined });
            expect({ code: err.code, status: err.status }, door).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
            expect(err.issues.map((i) => i.path), door).toEqual(['sharingModel']);
            const capped = err.message.slice(0, 500);
            expect(capped, door).toContain('Setup → Access overview');
            expect(capped, door).toContain('Nothing was written.');
            expect(err.message.length, door).toBeLessThanOrEqual(500);
        }
    });

    it('the save and draft sentences say to reload a buffer Setup has changed since', () => {
        for (const door of ['save', 'draft'] as const) {
            expect(objectDefaultVisibilityChangeRefusal(door, 'x', PAIR, { from: 'private', to: undefined }).message).toContain('reload');
        }
    });
});

describe('[ADR-0168 D3.1] objectDefaultVisibilityDoorRefusal', () => {
    const published = [
        { package_id: PAIR, metadata: JSON.stringify({ extend: 'crm_opportunity', sharingModel: 'private' }) },
        { package_id: 'com.acme.partner', metadata: { extend: 'crm_opportunity' } },
    ];
    const subject = (over: Record<string, unknown>) => ({
        type: 'object_extension', name: 'crm_opportunity', binding: PAIR, next: { extend: 'crm_opportunity' }, door: 'save' as const, pass: false, ...over,
    });

    it('compares with the published row of the binding: an omission is refused, the value unchanged passes', async () => {
        const { host } = hostWith(published);
        const refused = await objectDefaultVisibilityDoorRefusal(host, subject({}));
        expect((refused as any)?.code).toBe('VALIDATION_ERROR');
        await expect(objectDefaultVisibilityDoorRefusal(host, subject({ next: { extend: 'crm_opportunity', sharingModel: 'private' } }))).resolves.toBeUndefined();
        // Another package's row is not this binding's published row.
        await expect(objectDefaultVisibilityDoorRefusal(host, subject({ binding: 'com.acme.partner' }))).resolves.toBeUndefined();
    });

    it('is not asked of the Setup door\'s pass, of another type, or of a body bound to no package — nothing is read', async () => {
        const { host, reads } = hostWith(published);
        for (const over of [{ pass: true }, { type: 'object' }, { binding: null }, { binding: '' }]) {
            await expect(objectDefaultVisibilityDoorRefusal(host, subject(over))).resolves.toBeUndefined();
        }
        expect(reads).toEqual([]);
    });
});

describe('[ADR-0168 D3.1] the Setup door\'s pass is held by identity', () => {
    it('the marked request is recognised; a copy of it, and an object spelling the same keys, are not', () => {
        const marked = asObjectDefaultVisibilityWrite({ type: 'object_extension', name: 'x', mode: 'publish' });
        expect(isObjectDefaultVisibilityWrite(marked)).toBe(true);
        expect(isObjectDefaultVisibilityWrite({ ...marked })).toBe(false);
        expect(isObjectDefaultVisibilityWrite(JSON.parse(JSON.stringify(marked)))).toBe(false);
        expect(Object.keys(marked)).toEqual(['type', 'name', 'mode']);
        expect(isObjectDefaultVisibilityWrite(undefined)).toBe(false);
    });
});
