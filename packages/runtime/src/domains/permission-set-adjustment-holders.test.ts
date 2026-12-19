// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.3] The permission-set adjustment door: who may call it, who
 * holds the set it widens, and the platform-object rule.
 *
 * - S37: a delegated administrator hands sets out; changing what a set grants
 *   is metadata management, so the delegate is refused before anything is read.
 * - S39: a set external members hold is widened like any other (decision 4:
 *   no stricter rule) — confirmed, saved, and the answer names the
 *   external-member position so the editor can say so prominently.
 * - Rule 3: a `sys_` object row may not be ADDED to an app's set; one the app
 *   set already ships may be adjusted.
 *
 * The rig is `__fixtures__/permission-set-adjustment-rig.ts`.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import '@objectstack/metadata';
import { PermissionSetAdjustmentAnswerSchema } from '@objectstack/spec/security';
import {
    bootAdjustmentRig, useRigHome, dropRigHome, destroyRigs, salesUserAsShipped,
    SALES_USER, SHOWCASE, SHOWCASE_PAIR, ADMIN, DELEGATE, ORG,
} from './__fixtures__/permission-set-adjustment-rig.js';

beforeAll(useRigHome);
afterAll(dropRigHome);
afterEach(destroyRigs);

const PORTAL = 'showcase_guest_portal';
const portalAsShipped = () => ({
    objects: {
        showcase_announcement: { allowRead: true },
        showcase_inquiry: { allowCreate: true },
    } as Record<string, Record<string, unknown>>,
});

describe('[ADR-0168 D3.3] the adjustment door: callers, holders and platform objects', () => {
    it('acceptance 6 (S37): a delegated administrator is refused 403 and nothing is written; a metadata manager is not', async () => {
        const rig = await bootAdjustmentRig();
        const edited = salesUserAsShipped();
        edited.objects.crm_account.allowExport = false;
        const res = await rig.put(SALES_USER, { permissionSet: edited }, DELEGATE());
        expect(res.response?.status).toBe(403);
        expect(res.response?.body?.success).toBe(false);
        expect(await rig.rows()).toEqual([]);

        const control = await rig.put(SALES_USER, { permissionSet: edited }, ADMIN());
        expect(control.response?.status, JSON.stringify(control.response?.body)).toBe(200);
    }, 60_000);

    it('acceptance 4 (S39): widening a set external members hold saves with confirmation, is not refused, and names the holder', async () => {
        const rig = await bootAdjustmentRig();
        await rig.insert('sys_member', { user_id: 'usr_client', organization_id: ORG, role: 'external' });
        await rig.insert('sys_member', { user_id: 'usr_staff', organization_id: ORG, role: 'member' });
        await rig.insert('sys_user_position', { user_id: 'usr_client', organization_id: ORG, position: 'showcase_client_portal_user' });
        await rig.insert('sys_user_position', { user_id: 'usr_staff', organization_id: ORG, position: 'showcase_client_portal_user' });

        const edited = portalAsShipped();
        edited.objects.showcase_project = { allowRead: true };
        const ask = await rig.put(PORTAL, { permissionSet: edited });
        expect(ask.response?.status).toBe(400);
        expect(ask.response?.body?.error?.code).toBe('VALIDATION_FAILED');
        expect(ask.response?.body?.error?.details?.holders?.externalMembers).toEqual({
            held: true, positions: [{ position: 'showcase_client_portal_user', people: 1 }],
        });
        expect(await rig.rows()).toEqual([]);

        const saved = await rig.put(PORTAL, { permissionSet: edited, confirmWidening: true, note: 'clients see projects' });
        expect(saved.response?.status, JSON.stringify(saved.response?.body)).toBe(200);
        expect(saved.response?.body?.data).toMatchObject({
            package: SHOWCASE, customizationPackage: SHOWCASE_PAIR, outcome: 'saved',
            holders: { externalMembers: { held: true, positions: [{ position: 'showcase_client_portal_user', people: 1 }] } },
        });
        const parsed = PermissionSetAdjustmentAnswerSchema.safeParse(saved.response?.body?.data);
        expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
        expect((await rig.rows())[0]!.body.objects).toEqual({ showcase_project: { allowRead: true } });
        expect((await rig.served(PORTAL))?.objects.showcase_project).toMatchObject({ allowRead: true });
    }, 60_000);

    it('S39 control: with no external member holding it, the same set answers externalMembers.held false', async () => {
        const rig = await bootAdjustmentRig();
        const res = await rig.put(PORTAL, { permissionSet: portalAsShipped() }, ADMIN(), { dryRun: 'true' });
        expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(200);
        expect(res.response?.body?.data?.holders?.externalMembers).toEqual({ held: false, positions: [] });
    }, 60_000);

    it('S37 sentence: a set in a delegated administrator\'s assignable list says so in the answer', async () => {
        const rig = await bootAdjustmentRig();
        const res = await rig.put('showcase_manager', {
            permissionSet: { objects: { showcase_project: { allowRead: true, allowEdit: true } } },
        }, ADMIN(), { dryRun: 'true' });
        expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(200);
        expect(res.response?.body?.data?.holders?.delegatedAdmins).toEqual({
            assignable: true, scopes: [{ permissionSet: 'showcase_field_ops_delegate', package: SHOWCASE }],
        });
    }, 60_000);

    it('acceptance 7: adding a sys_ object row to an app set is refused; adjusting one the app set ships is accepted', async () => {
        const rig = await bootAdjustmentRig();
        const added = salesUserAsShipped() as { objects: Record<string, Record<string, unknown>> };
        added.objects.sys_user_position = { allowRead: true };
        const refused = await rig.put(SALES_USER, { permissionSet: added, confirmWidening: true });
        expect(refused.response?.status).toBe(400);
        expect(refused.response?.body?.error?.code).toBe('VALIDATION_ERROR');
        expect(refused.response?.body?.error?.details).toMatchObject({ reason: 'platform_object', path: 'objects.sys_user_position' });
        expect(await rig.rows()).toEqual([]);

        const adjusted = await rig.put('showcase_field_ops_delegate', {
            permissionSet: { objects: { sys_user_position: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false } } },
        });
        expect(adjusted.response?.status, JSON.stringify(adjusted.response?.body)).toBe(200);
        expect((await rig.rows())[0]!.body.objects).toEqual({ sys_user_position: { allowDelete: false } });
    }, 60_000);

    it('acceptance 7 for \'*\': adding a \'*\' entry to an app set is refused; adjusting the \'*\' an app set ships is accepted', async () => {
        const rig = await bootAdjustmentRig();
        const added = salesUserAsShipped() as { objects: Record<string, Record<string, unknown>> };
        added.objects['*'] = { allowRead: true };
        const refused = await rig.put(SALES_USER, { permissionSet: added, confirmWidening: true });
        expect(refused.response?.status).toBe(400);
        expect(refused.response?.body?.error?.code).toBe('VALIDATION_ERROR');
        expect(refused.response?.body?.error?.details).toMatchObject({ reason: 'platform_object', path: 'objects.*' });
        expect(await rig.rows()).toEqual([]);

        const adjusted = await rig.put('crm_reader', { permissionSet: { objects: { '*': { allowRead: true } } } });
        expect(adjusted.response?.status, JSON.stringify(adjusted.response?.body)).toBe(200);
        expect((await rig.rows())[0]!.body.objects).toEqual({ '*': { allowExport: false } });
        expect((await rig.served('crm_reader'))?.objects['*']).toMatchObject({ allowRead: true, allowExport: false });
    }, 60_000);
});
