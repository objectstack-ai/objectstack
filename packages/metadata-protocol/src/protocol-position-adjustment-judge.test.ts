// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.2] The generic doors' judge of an app position's adjustment
 * (`protocol-position-adjustment-judge.ts`): the question is whether the row
 * changes, the pass is held by identity and is not the permission-set door's,
 * and the refusal names Setup within its first 500 characters at every door.
 * The doors themselves are pinned end to end in `@objectstack/runtime`
 * (`position-extension-generic-doors.http.pin.test.ts`, a real server).
 */

import { describe, expect, it } from 'vitest';
import {
    asPositionAdjustmentWrite,
    isPositionAdjustmentWrite,
    isSetupOnlyPositionAdjustmentType,
    positionAdjustmentChanges,
    positionAdjustmentDoorRefusal,
    positionAdjustmentDoorRefusalError,
    withPositionAdjustmentPass,
    type PositionAdjustmentDoor,
} from './protocol-position-adjustment-judge.js';
import { asPermissionSetAdjustmentWrite, isPermissionSetAdjustmentWrite } from './protocol-permission-set-adjustment-judge.js';

const ROW = { extend: 'crm_sales_rep', basedOn: '4.0.0', addSets: [{ name: 'showcase_contributor', package: 'com.example.showcase' }] };
const PAIR = 'com.example.crm.custom';

describe('[ADR-0168 D3.2] the question is whether the row changes', () => {
    it('the same row in another key order, with a read\'s envelope and the registry name stamp, changes nothing', () => {
        const asRead = {
            addSets: [{ package: 'com.example.showcase', name: 'showcase_contributor' }], basedOn: '4.0.0', extend: 'crm_sales_rep',
            name: 'crm_sales_rep', _packageId: PAIR, _provenance: 'package', _lock: 'none',
        };
        expect(positionAdjustmentChanges(asRead, ROW)).toBe(false);
    });

    it('an added set, a removed set, a dropped entry, a new row and a removal each change it', () => {
        expect(positionAdjustmentChanges({ ...ROW, addSets: [...ROW.addSets, { name: 'crm_reports' }] }, ROW)).toBe(true);
        expect(positionAdjustmentChanges({ ...ROW, removeSets: ['crm_sales_user'] }, ROW)).toBe(true);
        expect(positionAdjustmentChanges({ extend: 'crm_sales_rep', basedOn: '4.0.0' }, ROW)).toBe(true);
        expect(positionAdjustmentChanges(ROW, undefined)).toBe(true);
        expect(positionAdjustmentChanges(undefined, ROW)).toBe(true);
        expect(positionAdjustmentChanges(undefined, undefined)).toBe(false);
    });
});

describe('[ADR-0168 D3.2] the pass', () => {
    it('is held by identity: a spread or a JSON copy of a marked request is not marked', () => {
        const marked = asPositionAdjustmentWrite({ type: 'position_extension', name: 'crm_sales_rep' });
        expect(isPositionAdjustmentWrite(marked)).toBe(true);
        expect(isPositionAdjustmentWrite({ ...marked })).toBe(false);
        expect(isPositionAdjustmentWrite(JSON.parse(JSON.stringify(marked)))).toBe(false);
        expect(isPositionAdjustmentWrite(null)).toBe(false);
    });

    it('a door that copies its request carries the pass onto the copy, and only from a marked request', () => {
        const marked = asPositionAdjustmentWrite({ name: 'a' });
        expect(isPositionAdjustmentWrite(withPositionAdjustmentPass(marked, { ...marked, member: undefined }))).toBe(true);
        expect(isPositionAdjustmentWrite(withPositionAdjustmentPass({ name: 'a' }, { name: 'a' }))).toBe(false);
    });

    it('is not the permission-set door\'s pass, in either direction', () => {
        expect(isPositionAdjustmentWrite(asPermissionSetAdjustmentWrite({ name: 'a' }))).toBe(false);
        expect(isPermissionSetAdjustmentWrite(asPositionAdjustmentWrite({ name: 'b' }))).toBe(false);
    });

    it('no request member spells it: a request claiming one is not marked', () => {
        expect(isPositionAdjustmentWrite({ pass: true, setupDoor: true, adjustmentPass: true })).toBe(false);
    });
});

describe('[ADR-0168 D3.2] the refusal', () => {
    const DOORS: PositionAdjustmentDoor[] = ['save', 'draft', 'promote', 'restore', 'delete', 'revert'];

    it('is VALIDATION_ERROR / 400 at every door and names Setup inside its first 500 characters', () => {
        for (const door of DOORS) {
            const err = positionAdjustmentDoorRefusalError(door, 'crm_sales_rep', PAIR);
            expect({ code: err.code, status: err.status }, door).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
            expect(err.message.slice(0, 500), door).toContain('Setup → Positions');
            expect(err.message, door).toContain('Nothing was written.');
            expect(err.message, door).not.toContain('DELETE /api/v1/meta');
        }
    });

    it('reads the published row of the binding, and refuses a change', async () => {
        const host = { readItemActiveRows: async () => [{ package_id: PAIR, metadata: JSON.stringify(ROW) }] as any };
        const changed = await positionAdjustmentDoorRefusal(host, {
            type: 'position_extension', name: 'crm_sales_rep', binding: PAIR, next: { ...ROW, addSets: [] }, door: 'save', pass: false,
        });
        expect((changed as any)?.code).toBe('VALIDATION_ERROR');
        const same = await positionAdjustmentDoorRefusal(host, {
            type: 'position_extension', name: 'crm_sales_rep', binding: PAIR, next: ROW, door: 'save', pass: false,
        });
        expect(same).toBeUndefined();
    });

    it('a row of another package is not the published row of this one: a body there is a new row', async () => {
        const host = { readItemActiveRows: async () => [{ package_id: 'com.other.custom', metadata: JSON.stringify(ROW) }] as any };
        const refused = await positionAdjustmentDoorRefusal(host, {
            type: 'position_extension', name: 'crm_sales_rep', binding: PAIR, next: ROW, door: 'save', pass: false,
        });
        expect((refused as any)?.code).toBe('VALIDATION_ERROR');
    });

    it('asks no read of the pass, of another type, or of a body bound to no package', async () => {
        let reads = 0;
        const host = { readItemActiveRows: async () => { reads += 1; return []; } };
        for (const subject of [
            { type: 'position_extension', binding: PAIR, pass: true },
            { type: 'permission_extension', binding: PAIR, pass: false },
            { type: 'position_extension', binding: null, pass: false },
            { type: 'position_extension', binding: '', pass: false },
        ]) {
            expect(await positionAdjustmentDoorRefusal(host, { ...subject, name: 'crm_sales_rep', next: ROW, door: 'save' })).toBeUndefined();
        }
        expect(reads).toBe(0);
    });

    it('a failed read propagates', async () => {
        const host = { readItemActiveRows: async () => { throw Object.assign(new Error('store down'), { status: 503 }); } };
        await expect(positionAdjustmentDoorRefusal(host, {
            type: 'position_extension', name: 'crm_sales_rep', binding: PAIR, next: ROW, door: 'save', pass: false,
        })).rejects.toThrow('store down');
    });

    it('the read reports the type as Setup-only, and no other', () => {
        expect(isSetupOnlyPositionAdjustmentType('position_extension')).toBe(true);
        expect(isSetupOnlyPositionAdjustmentType('permission_extension')).toBe(false);
        expect(isSetupOnlyPositionAdjustmentType('position')).toBe(false);
    });
});
