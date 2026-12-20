// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0057 D1, ADR-0168 R12] The permission-set adjustment door refuses a
 * hierarchy depth this runtime cannot enforce, and discovery says which
 * runtime that is.
 *
 * The business case: an administrator of the open edition adjusts the CRM's
 * sales set so its holders read their business unit's accounts (`unit`). No
 * hierarchy resolver is mounted, so that grant would be enforced owner-only —
 * the holders would see LESS than the administrator believes they were given.
 * The door refuses it with the publish gate's sentence and stores nothing,
 * on a save and a dry run alike. With a resolver mounted (the enterprise
 * capability; a stand-in here) the same request saves.
 *
 * Only the derived difference is judged: a depth the app's own set ships, and
 * the request leaves as it is, is not the request's, so it is not refused.
 *
 * `capabilities.hierarchyScopes` is asked of both discovery producers on the
 * same rig: `false` exactly where the door refuses, `true` where it saves.
 * The rig is `__fixtures__/permission-set-adjustment-rig.ts`.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import '@objectstack/metadata';
import { DiscoverySchema } from '@objectstack/spec/api';
import {
    bootAdjustmentRig, useRigHome, dropRigHome, destroyRigs, salesUserAsShipped,
    SALES_USER, TERRITORY_REP, TERRITORY_REP_OBJECTS,
} from './__fixtures__/permission-set-adjustment-rig.js';

beforeAll(useRigHome);
afterAll(dropRigHome);
afterEach(destroyRigs);

/** The sales set with account reads widened to the business unit. */
const unitReads = () => {
    const edited = salesUserAsShipped();
    (edited.objects.crm_account as Record<string, unknown>).readScope = 'unit';
    return edited;
};

/** What both discovery producers answer for the key on this rig. */
async function hierarchyScopesReadings(rig: Awaited<ReturnType<typeof bootAdjustmentRig>>) {
    const fromProtocol = await rig.protocol.getDiscovery();
    const fromDispatcher = await rig.dispatcher.getDiscoveryInfo('');
    // Both are the canonical shape, key included (the closed vocabulary).
    expect(DiscoverySchema.safeParse(fromProtocol).success).toBe(true);
    return [fromProtocol.capabilities.hierarchyScopes, fromDispatcher.capabilities.hierarchyScopes];
}

describe('[ADR-0168 R12] no hierarchy resolver mounted: the door refuses a changed hierarchy depth', () => {
    it('a save storing `unit` is refused 400 VALIDATION_ERROR with the gate\'s sentence, even confirmed; nothing stored', async () => {
        const rig = await bootAdjustmentRig();
        expect(await hierarchyScopesReadings(rig)).toEqual([{ enabled: false }, { enabled: false }]);

        const res = await rig.put(SALES_USER, { permissionSet: unitReads(), confirmWidening: true });
        expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(400);
        expect(res.response?.body?.error?.code).toBe('VALIDATION_ERROR');
        expect(res.response?.body?.error?.details).toMatchObject({
            reason: 'hierarchy_scope_unenforced',
            rule: 'hierarchy-scope-capability-required',
            path: 'objects.crm_account.readScope',
        });
        // The words are the contract here: the gate's opening sentence, then the door's remedy.
        expect(res.response?.body?.error?.message).toMatch(
            /^permission set 'crm_sales_user' grant on 'crm_account' uses readScope='unit', a HIERARCHY scope\. No hierarchy resolver is mounted on this runtime/,
        );
        expect(await rig.rows()).toEqual([]);
        expect(await rig.history()).toEqual([]);
        expect((await rig.served(SALES_USER))?.objects.crm_account.readScope).toBeUndefined();
    }, 60_000);

    it('a dry run is refused the same way, and writes nothing', async () => {
        const rig = await bootAdjustmentRig();
        const res = await rig.put(SALES_USER, { permissionSet: unitReads() }, undefined, { dryRun: 'true' });
        expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(400);
        expect(res.response?.body?.error?.details).toMatchObject({ reason: 'hierarchy_scope_unenforced' });
        expect(await rig.rows()).toEqual([]);
    }, 60_000);

    it('every depth of the three, on either scope cell, is refused; `own` and `org` still save', async () => {
        const rig = await bootAdjustmentRig();
        for (const [cell, scope] of [['writeScope', 'unit_and_below'], ['readScope', 'own_and_reports']] as const) {
            const edited = salesUserAsShipped();
            (edited.objects.crm_lead as Record<string, unknown>)[cell] = scope;
            const res = await rig.put(SALES_USER, { permissionSet: edited, confirmWidening: true });
            expect(res.response?.status, `${cell}=${scope}`).toBe(400);
            expect(res.response?.body?.error?.details).toMatchObject({ reason: 'hierarchy_scope_unenforced', path: `objects.crm_lead.${cell}` });
        }
        expect(await rig.rows()).toEqual([]);

        // Control: a depth the runtime enforces is no business of this rule.
        const org = salesUserAsShipped();
        (org.objects.crm_account as Record<string, unknown>).readScope = 'org';
        const saved = await rig.put(SALES_USER, { permissionSet: org, confirmWidening: true });
        expect(saved.response?.status, JSON.stringify(saved.response?.body)).toBe(200);
        expect((await rig.rows())[0]!.body.objects).toEqual({ crm_account: { readScope: 'org' } });
    }, 60_000);

    it('a depth the app\'s own set ships, left untouched by the request, is not refused', async () => {
        const rig = await bootAdjustmentRig({ territorySet: true });
        expect((await rig.served(TERRITORY_REP))?.objects.crm_account.readScope).toBe('unit');

        // Tick export; the shipped `readScope: 'unit'` is sent back as it is.
        const edited = { objects: { crm_account: { ...TERRITORY_REP_OBJECTS.crm_account, allowExport: true } } };
        const res = await rig.put(TERRITORY_REP, { permissionSet: edited, confirmWidening: true });
        expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(200);
        expect((await rig.rows())[0]!.body.objects).toEqual({ crm_account: { allowExport: true } });

        // Changing the shipped depth to another hierarchy depth IS the request's, and is refused.
        const deeper = { objects: { crm_account: { ...TERRITORY_REP_OBJECTS.crm_account, readScope: 'unit_and_below' } } };
        const refused = await rig.put(TERRITORY_REP, { permissionSet: deeper, confirmWidening: true });
        expect(refused.response?.status).toBe(400);
        expect(refused.response?.body?.error?.details).toMatchObject({ reason: 'hierarchy_scope_unenforced', path: 'objects.crm_account.readScope' });
        // Restoring every cell is never refused.
        const restore = await rig.put(TERRITORY_REP, { permissionSet: { objects: { crm_account: { ...TERRITORY_REP_OBJECTS.crm_account } } }, confirmWidening: true });
        expect(restore.response?.status, JSON.stringify(restore.response?.body)).toBe(200);
        expect(restore.response?.body?.data).toMatchObject({ outcome: 'deleted' });
        expect(await rig.rows()).toEqual([]);
    }, 60_000);
});

describe('[ADR-0168 R12] a hierarchy resolver mounted: the same requests save', () => {
    it('discovery reads true; save, save again, restore one cell, restore all', async () => {
        const rig = await bootAdjustmentRig({ hierarchyResolver: true });
        expect(await hierarchyScopesReadings(rig)).toEqual([{ enabled: true }, { enabled: true }]);

        const first = await rig.put(SALES_USER, { permissionSet: unitReads(), confirmWidening: true });
        expect(first.response?.status, JSON.stringify(first.response?.body)).toBe(200);
        expect((await rig.rows())[0]!.body.objects).toEqual({ crm_account: { readScope: 'unit' } });

        const twice = unitReads();
        (twice.objects.crm_lead as Record<string, unknown>).readScope = 'unit_and_below';
        const second = await rig.put(SALES_USER, { permissionSet: twice, confirmWidening: true });
        expect(second.response?.status, JSON.stringify(second.response?.body)).toBe(200);
        expect((await rig.rows())[0]!.body.objects).toEqual({ crm_account: { readScope: 'unit' }, crm_lead: { readScope: 'unit_and_below' } });

        const oneBack = salesUserAsShipped();
        (oneBack.objects.crm_lead as Record<string, unknown>).readScope = 'unit_and_below';
        const restoreOne = await rig.put(SALES_USER, { permissionSet: oneBack, confirmWidening: true });
        expect(restoreOne.response?.status, JSON.stringify(restoreOne.response?.body)).toBe(200);
        expect((await rig.rows())[0]!.body.objects).toEqual({ crm_lead: { readScope: 'unit_and_below' } });

        const all = await rig.put(SALES_USER, { permissionSet: salesUserAsShipped(), confirmWidening: true });
        expect(all.response?.status, JSON.stringify(all.response?.body)).toBe(200);
        expect(all.response?.body?.data).toMatchObject({ outcome: 'deleted' });
        expect(await rig.rows()).toEqual([]);
    }, 60_000);
});
