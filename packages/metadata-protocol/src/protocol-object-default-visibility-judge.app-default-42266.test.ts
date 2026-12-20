// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42266] The default-visibility refusal names the app's declared default,
 * read the way the Setup door reads `appDefault`, never "no value".
 */

import { describe, expect, it } from 'vitest';
import {
    objectDefaultVisibilityAppDefault,
    objectDefaultVisibilityChangeRefusal,
    objectDefaultVisibilityDoorRefusal,
} from './protocol-object-default-visibility-judge.js';

const PAIR = 'com.acme.crm.custom';

describe('[#42266] the sentence names the app\'s default as the Setup door reads it', () => {
    const registryOf = (definition: Record<string, unknown> | undefined, packageId: string | undefined = 'com.acme.crm') => ({
        getObject: () => definition,
        getObjectOwner: () => ({ packageId, definition }),
    });

    it('the app\'s value: as declared, an unset one private, a platform object\'s unset one public_read_write, no owner none', () => {
        expect(objectDefaultVisibilityAppDefault(registryOf({ name: 'crm_account', sharingModel: 'public_read_write' }), 'crm_account')).toBe('public_read_write');
        expect(objectDefaultVisibilityAppDefault(registryOf({ name: 'crm_task', sharingModel: 'controlled_by_parent' }), 'crm_task')).toBe('controlled_by_parent');
        expect(objectDefaultVisibilityAppDefault(registryOf({ name: 'crm_lead' }), 'crm_lead')).toBe('private');
        expect(objectDefaultVisibilityAppDefault(registryOf({ name: 'crm_lead', sharingModel: 'read' }), 'crm_lead')).toBe('private');
        expect(objectDefaultVisibilityAppDefault(registryOf({ name: 'sys_thing', isSystem: true }), 'sys_thing')).toBe('public_read_write');
        expect(objectDefaultVisibilityAppDefault(registryOf({ name: 'crm_lead' }, ''), 'crm_lead')).toBeUndefined();
        expect(objectDefaultVisibilityAppDefault(undefined, 'crm_lead')).toBeUndefined();
    });

    it('a save that sets a value over no published value names the app\'s declared default, never "no value"', async () => {
        const host = {
            readItemActiveRows: async () => [],
            engine: { registry: registryOf({ name: 'crm_account', sharingModel: 'public_read_write' }) },
        } as any;
        const refused = await objectDefaultVisibilityDoorRefusal(host, {
            type: 'object_extension', name: 'crm_account', binding: PAIR, next: { extend: 'crm_account', sharingModel: 'public_read' }, door: 'save', pass: false,
        }) as any;
        expect({ code: refused?.code, status: refused?.status }).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
        expect(refused.message).toContain("from the app's default ('public_read_write') to 'public_read'");
        expect(refused.message).not.toContain('no value');
    });

    it('a removal names the app\'s default it returns to; with no registry the default is named without a value', () => {
        const removal = objectDefaultVisibilityChangeRefusal('delete', 'crm_lead', PAIR, { from: 'public_read', to: undefined }, 'private');
        expect(removal.message).toContain("from 'public_read' to the app's default ('private')");
        const unknown = objectDefaultVisibilityChangeRefusal('save', 'crm_lead', PAIR, { from: undefined, to: 'public_read' });
        expect(unknown.message).toContain("from the app's default to 'public_read'");
        expect(unknown.message).not.toContain('no value');
    });
});
