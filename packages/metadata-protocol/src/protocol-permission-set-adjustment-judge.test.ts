// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.3] The generic doors' judge of an app permission set's
 * adjustment (`protocol-permission-set-adjustment-judge.ts`): the question is
 * whether the row changes, the pass is held by identity, and the refusal
 * names Setup within its first 500 characters at every door. The doors
 * themselves are pinned end to end in `@objectstack/runtime`
 * (`permission-extension-generic-doors.http.pin.test.ts`, a real server).
 */

import { describe, expect, it } from 'vitest';
import {
    asPermissionSetAdjustmentWrite,
    isPermissionSetAdjustmentWrite,
    isSetupOnlyPermissionSetAdjustmentType,
    permissionSetAdjustmentChanges,
    permissionSetAdjustmentDoorRefusal,
    permissionSetAdjustmentDoorRefusalError,
    withPermissionSetAdjustmentPass,
    type PermissionSetAdjustmentDoor,
} from './protocol-permission-set-adjustment-judge.js';

const ROW = { extend: 'crm_sales_user', package: 'com.example.crm', objects: { crm_account: { allowExport: false } } };
const PAIR = 'com.example.crm.custom';

describe('[ADR-0168 D3.3] the question is whether the row changes', () => {
    it('the same row in another key order, with a read\'s envelope and the registry name stamp, changes nothing', () => {
        const asRead = {
            objects: { crm_account: { allowExport: false } }, package: 'com.example.crm', extend: 'crm_sales_user',
            name: 'crm_sales_user', _packageId: PAIR, _provenance: 'package', _lock: 'none',
        };
        expect(permissionSetAdjustmentChanges(asRead, ROW)).toBe(false);
    });

    it('a narrowing, a widening, a new row and a removal each change it', () => {
        expect(permissionSetAdjustmentChanges({ ...ROW, objects: { crm_account: { allowExport: false, allowEdit: false } } }, ROW)).toBe(true);
        expect(permissionSetAdjustmentChanges({ ...ROW, objects: { crm_account: { allowDelete: true } } }, ROW)).toBe(true);
        expect(permissionSetAdjustmentChanges(ROW, undefined)).toBe(true);
        expect(permissionSetAdjustmentChanges(undefined, ROW)).toBe(true);
        expect(permissionSetAdjustmentChanges(undefined, undefined)).toBe(false);
    });
});

describe('[ADR-0168 D3.3] the pass', () => {
    it('is held by identity: a spread or a JSON copy of a marked request is not marked', () => {
        const marked = asPermissionSetAdjustmentWrite({ type: 'permission_extension', name: 'crm_sales_user' });
        expect(isPermissionSetAdjustmentWrite(marked)).toBe(true);
        expect(isPermissionSetAdjustmentWrite({ ...marked })).toBe(false);
        expect(isPermissionSetAdjustmentWrite(JSON.parse(JSON.stringify(marked)))).toBe(false);
        expect(isPermissionSetAdjustmentWrite(null)).toBe(false);
    });

    it('a door that copies its request carries the pass onto the copy, and only from a marked request', () => {
        const marked = asPermissionSetAdjustmentWrite({ name: 'a' });
        expect(isPermissionSetAdjustmentWrite(withPermissionSetAdjustmentPass(marked, { ...marked, member: undefined }))).toBe(true);
        expect(isPermissionSetAdjustmentWrite(withPermissionSetAdjustmentPass({ name: 'a' }, { name: 'a' }))).toBe(false);
    });

    it('no request member spells it: a request claiming one is not marked', () => {
        expect(isPermissionSetAdjustmentWrite({ pass: true, setupDoor: true, adjustmentPass: true })).toBe(false);
    });
});

describe('[ADR-0168 D3.3] the refusal', () => {
    const DOORS: PermissionSetAdjustmentDoor[] = ['save', 'draft', 'promote', 'restore', 'delete', 'revert'];

    it('is VALIDATION_ERROR / 400 at every door and names Setup inside its first 500 characters', () => {
        for (const door of DOORS) {
            const err = permissionSetAdjustmentDoorRefusalError(door, 'crm_sales_user', PAIR);
            expect({ code: err.code, status: err.status }, door).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
            expect(err.message.slice(0, 500), door).toContain('Setup → Permission sets');
            expect(err.message, door).toContain('Nothing was written.');
        }
    });

    it('reads the published row of the binding, and refuses a change', async () => {
        const host = { readItemActiveRows: async () => [{ package_id: PAIR, metadata: JSON.stringify(ROW) }] as any };
        const changed = await permissionSetAdjustmentDoorRefusal(host, {
            type: 'permission_extension', name: 'crm_sales_user', binding: PAIR, next: { ...ROW, objects: {} }, door: 'save', pass: false,
        });
        expect((changed as any)?.code).toBe('VALIDATION_ERROR');
        const same = await permissionSetAdjustmentDoorRefusal(host, {
            type: 'permission_extension', name: 'crm_sales_user', binding: PAIR, next: ROW, door: 'save', pass: false,
        });
        expect(same).toBeUndefined();
    });

    it('asks no read of the pass, of another type, or of a body bound to no package', async () => {
        let reads = 0;
        const host = { readItemActiveRows: async () => { reads += 1; return []; } };
        for (const subject of [
            { type: 'permission_extension', binding: PAIR, pass: true },
            { type: 'object_extension', binding: PAIR, pass: false },
            { type: 'permission_extension', binding: null, pass: false },
            { type: 'permission_extension', binding: '', pass: false },
        ]) {
            expect(await permissionSetAdjustmentDoorRefusal(host, { ...subject, name: 'crm_sales_user', next: ROW, door: 'save' })).toBeUndefined();
        }
        expect(reads).toBe(0);
    });

    it('a failed read propagates', async () => {
        const host = { readItemActiveRows: async () => { throw Object.assign(new Error('store down'), { status: 503 }); } };
        await expect(permissionSetAdjustmentDoorRefusal(host, {
            type: 'permission_extension', name: 'crm_sales_user', binding: PAIR, next: ROW, door: 'save', pass: false,
        })).rejects.toThrow('store down');
    });

    it('the read reports the type as Setup-only, and no other', () => {
        expect(isSetupOnlyPermissionSetAdjustmentType('permission_extension')).toBe(true);
        expect(isSetupOnlyPermissionSetAdjustmentType('position_extension')).toBe(false);
        expect(isSetupOnlyPermissionSetAdjustmentType('object_extension')).toBe(false);
    });
});
