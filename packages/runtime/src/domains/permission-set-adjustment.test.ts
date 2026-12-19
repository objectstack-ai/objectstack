// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.3] The permission-set adjustment door,
 * `PUT /security/permission-sets/:name/adjustment`: the administrator sends
 * the set as edited, whole; the server works out the cells that differ from
 * the app's own set and stores them as the `permission_extension` row of the
 * app's paired `.custom` package.
 *
 * The business case (S15): the CRM's sales users may export accounts; the
 * customer's administrator unticks that one box. The row stores that one
 * cell, every sales user is refused account export at once, and the history
 * records who did it and why. The rig is `__fixtures__/permission-set-adjustment-rig.ts`.
 *
 * Refusals assert the envelope (`code` + `status`) and that no row was left.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import '@objectstack/metadata';
import { PermissionSetAdjustmentAnswerSchema } from '@objectstack/spec/security';
import {
    bootAdjustmentRig, useRigHome, dropRigHome, destroyRigs, salesUserAsShipped,
    SALES_USER, CRM, CRM_PAIR, ADMIN,
} from './__fixtures__/permission-set-adjustment-rig.js';

beforeAll(useRigHome);
afterAll(dropRigHome);
afterEach(destroyRigs);

const s15 = () => {
    const edited = salesUserAsShipped();
    edited.objects.crm_account.allowExport = false;
    return edited;
};

describe('[ADR-0168 D3.3] the adjustment door stores the cells that differ from the app', () => {
    it('S15: unticking one box stores that one cell, served at once, stamped with package and basedOn', async () => {
        const rig = await bootAdjustmentRig();
        expect((await rig.served(SALES_USER))?.objects.crm_account.allowExport).toBe(true);

        const res = await rig.put(SALES_USER, { permissionSet: s15(), note: 'Sales may not take the account list home' });
        expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(200);
        const data = res.response?.body?.data;
        expect(data).toMatchObject({
            permissionSet: SALES_USER, package: CRM, customizationPackage: CRM_PAIR, outcome: 'saved', dryRun: false,
            widened: [], confirmationRequired: false,
        });
        expect(data.extension).toEqual({ extend: SALES_USER, package: CRM, basedOn: '4.0.0', objects: { crm_account: { allowExport: false } } });
        expect(data.cells).toContainEqual({ kind: 'object', target: 'crm_account', cell: 'allowExport', value: false, source: 'adjusted', appValue: true });
        expect(data.cells).toContainEqual({ kind: 'object', target: 'crm_lead', cell: 'allowExport', value: true, source: 'app' });
        // Declared = returned: the answer is the spec's wire shape, nothing more.
        const parsed = PermissionSetAdjustmentAnswerSchema.safeParse(data);
        expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);

        const stored = await rig.rows();
        expect(stored).toHaveLength(1);
        expect(stored[0]).toMatchObject({ name: SALES_USER, package_id: CRM_PAIR, state: 'active' });
        expect(stored[0]!.body).toEqual(data.extension);
        const served = await rig.served(SALES_USER);
        expect(served?.objects.crm_account).toMatchObject({ allowRead: true, allowEdit: true, allowExport: false });
        expect(served?.objects.crm_lead.allowExport).toBe(true);
    }, 60_000);

    it('acceptance 1: content equal to the app\'s stores no row; sent over a stored row, it deletes the row', async () => {
        const rig = await bootAdjustmentRig();
        const same = await rig.put(SALES_USER, { permissionSet: salesUserAsShipped() });
        expect(same.response?.status).toBe(200);
        expect(same.response?.body?.data).toMatchObject({ outcome: 'unchanged', extension: null });
        expect(await rig.rows()).toEqual([]);
        expect(await rig.history()).toEqual([]);

        expect((await rig.put(SALES_USER, { permissionSet: s15() })).response?.status).toBe(200);
        expect(await rig.rows()).toHaveLength(1);
        const back = await rig.put(SALES_USER, { permissionSet: salesUserAsShipped(), confirmWidening: true });
        expect(back.response?.status, JSON.stringify(back.response?.body)).toBe(200);
        expect(back.response?.body?.data).toMatchObject({ outcome: 'deleted', extension: null });
        expect(await rig.rows()).toEqual([]);
        expect((await rig.served(SALES_USER))?.objects.crm_account.allowExport).toBe(true);
    }, 60_000);

    it('acceptance 2: unticking read while edit stays ticked is refused with "untick edit as well", nothing written', async () => {
        const rig = await bootAdjustmentRig();
        const edited = salesUserAsShipped();
        edited.objects.crm_account.allowRead = false;
        const res = await rig.put(SALES_USER, { permissionSet: edited });
        expect(res.response?.status).toBe(400);
        expect(res.response?.body?.error?.code).toBe('VALIDATION_ERROR');
        expect(res.response?.body?.error?.details?.reason).toBe('shape');
        expect(res.response?.body?.error?.message).toContain('untick edit as well');
        expect(await rig.rows()).toEqual([]);

        // Control: unticking both saves.
        edited.objects.crm_account.allowEdit = false;
        edited.objects.crm_account.allowCreate = false;
        const both = await rig.put(SALES_USER, { permissionSet: edited });
        expect(both.response?.status, JSON.stringify(both.response?.body)).toBe(200);
    }, 60_000);

    it('acceptance 3: view-all-records on an ordinary position\'s set answers "confirmation required" and writes nothing; confirmed, it saves', async () => {
        const rig = await bootAdjustmentRig();
        const edited = salesUserAsShipped() as { objects: Record<string, Record<string, unknown>> };
        edited.objects.crm_account.viewAllRecords = true;
        const ask = await rig.put(SALES_USER, { permissionSet: edited });
        expect(ask.response?.status).toBe(400);
        expect(ask.response?.body?.error?.code).toBe('VALIDATION_FAILED');
        expect(ask.response?.body?.error?.details?.fields).toContainEqual(expect.objectContaining({ field: 'confirmWidening', code: 'required' }));
        expect(ask.response?.body?.error?.details?.widened).toContainEqual(
            expect.objectContaining({ kind: 'object', target: 'crm_account', cell: 'viewAllRecords', to: true }),
        );
        expect(await rig.rows()).toEqual([]);
        expect(await rig.history()).toEqual([]);

        const confirmed = await rig.put(SALES_USER, { permissionSet: edited, confirmWidening: true, note: 'Sales ops sees every account' });
        expect(confirmed.response?.status, JSON.stringify(confirmed.response?.body)).toBe(200);
        expect((await rig.rows())[0]!.body.objects).toEqual({ crm_account: { viewAllRecords: true } });
        expect((await rig.served(SALES_USER))?.objects.crm_account.viewAllRecords).toBe(true);
    }, 60_000);

    it('acceptance 3: on a set bound to everyone, view-all-records is refused even confirmed, nothing written', async () => {
        const rig = await bootAdjustmentRig();
        const res = await rig.put('crm_member', {
            permissionSet: { objects: { crm_case: { allowRead: true, viewAllRecords: true } } }, confirmWidening: true,
        });
        expect(res.response?.status).toBe(400);
        expect(res.response?.body?.error?.code).toBe('VALIDATION_ERROR');
        expect(res.response?.body?.error?.details).toMatchObject({ reason: 'audience_floor', anchor: 'everyone' });
        expect(await rig.rows()).toEqual([]);

        // Control: a narrowing of the same set saves.
        const narrow = await rig.put('crm_member', { permissionSet: { objects: { crm_case: { allowRead: false } } } });
        expect(narrow.response?.status, JSON.stringify(narrow.response?.body)).toBe(200);
        expect(narrow.response?.body?.data?.holders?.anchors).toEqual(['everyone']);
    }, 60_000);

    it('S38: the set a guest door requests by name is held to the guest floor: edit is refused', async () => {
        const rig = await bootAdjustmentRig();
        const res = await rig.put('guest_portal', {
            permissionSet: { objects: { crm_lead: { allowRead: true, allowCreate: true, allowEdit: true } } }, confirmWidening: true,
        });
        expect(res.response?.status).toBe(400);
        expect(res.response?.body?.error?.details).toMatchObject({ reason: 'audience_floor', anchor: 'guest' });
        expect(await rig.rows()).toEqual([]);

        // Control: create stays what the app ships; a read the guest tier allows saves, confirmed.
        const read = await rig.put('guest_portal', {
            permissionSet: { objects: { crm_lead: { allowRead: true, allowCreate: true } } }, confirmWidening: true,
        });
        expect(read.response?.status, JSON.stringify(read.response?.body)).toBe(200);
        expect(read.response?.body?.data?.holders?.guestDoorRequested).toBe(true);
    }, 60_000);

    it('a dry run answers the composed set and the widened cells and writes nothing', async () => {
        const rig = await bootAdjustmentRig();
        const edited = salesUserAsShipped() as { objects: Record<string, Record<string, unknown>> };
        edited.objects.crm_lead.allowDelete = true;
        const res = await rig.put(SALES_USER, { permissionSet: edited }, ADMIN(), { dryRun: 'true' });
        expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(200);
        expect(res.response?.body?.data).toMatchObject({ dryRun: true, outcome: 'saved', confirmationRequired: true });
        expect(res.response?.body?.data?.composed?.objects?.crm_lead?.allowDelete).toBe(true);
        expect(res.response?.body?.data?.widened).toEqual([
            expect.objectContaining({ target: 'crm_lead', cell: 'allowDelete', from: false, to: true }),
        ]);
        expect(await rig.rows()).toEqual([]);
        expect(await rig.history()).toEqual([]);
    }, 60_000);

    it('a set no installed app ships takes no adjustment; an unknown set is 404', async () => {
        const rig = await bootAdjustmentRig();
        const missing = await rig.put('crm_nobody', { permissionSet: {} });
        expect(missing.response?.status).toBe(404);
        const bad = await rig.put(SALES_USER, { permissionSet: { objects: {} }, extra: true });
        expect(bad.response?.status).toBe(400);
        expect(await rig.rows()).toEqual([]);
    }, 60_000);
});

describe('[ADR-0168 D3.3] acceptance 5 and the zone rule: the row lifecycle, each step recorded with actor and note', () => {
    it('save → save again → restore one cell → restore all (row deleted)', async () => {
        const rig = await bootAdjustmentRig();
        const noted = async (note: string) => (await rig.history()).filter((h) => h.change_note === note);

        // 1. save (S15).
        const one = await rig.put(SALES_USER, { permissionSet: s15(), note: 'step 1: no account export' }, ADMIN('usr_li'));
        expect(one.response?.status, JSON.stringify(one.response?.body)).toBe(200);
        expect(await noted('step 1: no account export')).toEqual([expect.objectContaining({ recorded_by: 'usr_li', package_id: CRM_PAIR })]);

        // 2. save again, a different edit on the same set: lead export off too.
        const two = s15();
        two.objects.crm_lead.allowExport = false;
        const second = await rig.put(SALES_USER, { permissionSet: two, note: 'step 2: no lead export either' }, ADMIN('usr_wang'));
        expect(second.response?.status, JSON.stringify(second.response?.body)).toBe(200);
        expect((await rig.rows())[0]!.body.objects).toEqual({ crm_account: { allowExport: false }, crm_lead: { allowExport: false } });
        const step2 = await noted('step 2: no lead export either');
        expect(step2).toEqual([expect.objectContaining({ recorded_by: 'usr_wang' })]);
        expect(step2[0]!.metadata.objects).toEqual({ crm_account: { allowExport: false }, crm_lead: { allowExport: false } });

        // 3. restore one cell: account export back to the app's value (a widening of what is in force, so confirmed).
        const unconfirmed = await rig.put(SALES_USER, { permissionSet: { objects: { ...two.objects, crm_account: { ...two.objects.crm_account, allowExport: true } } } });
        expect(unconfirmed.response?.status).toBe(400);
        expect(unconfirmed.response?.body?.error?.code).toBe('VALIDATION_FAILED');
        const restoreOne = await rig.put(SALES_USER, {
            permissionSet: { objects: { ...two.objects, crm_account: { ...two.objects.crm_account, allowExport: true } } },
            confirmWidening: true, note: 'step 3: account export restored',
        }, ADMIN('usr_li'));
        expect(restoreOne.response?.status, JSON.stringify(restoreOne.response?.body)).toBe(200);
        expect(restoreOne.response?.body?.data?.widened).toEqual([expect.objectContaining({ target: 'crm_account', cell: 'allowExport' })]);
        expect((await rig.rows())[0]!.body.objects).toEqual({ crm_lead: { allowExport: false } });
        expect(await noted('step 3: account export restored')).toEqual([expect.objectContaining({ recorded_by: 'usr_li' })]);

        // 4. restore all: the row is deleted, and the deletion is a history row of its actor.
        const before = (await rig.history()).length;
        const all = await rig.put(SALES_USER, { permissionSet: salesUserAsShipped(), confirmWidening: true, note: 'step 4: as the app ships it' }, ADMIN('usr_wang'));
        expect(all.response?.status, JSON.stringify(all.response?.body)).toBe(200);
        expect(all.response?.body?.data?.outcome).toBe('deleted');
        expect(await rig.rows()).toEqual([]);
        const after = await rig.history();
        expect(after.length).toBe(before + 1);
        expect(after[after.length - 1]).toMatchObject({ operation_type: 'delete', recorded_by: 'usr_wang' });
        expect((await rig.served(SALES_USER))?.objects).toEqual(salesUserAsShipped().objects);
    }, 120_000);
});
