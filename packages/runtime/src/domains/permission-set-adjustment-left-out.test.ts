// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.3] The adjustment door judges what the edit LEAVES OUT, and
 * writes only over the row it read.
 *
 * The business case (S16): the customer's administrator hid the budget
 * column of accounts from sales users; the app's set says nothing about that
 * field. Restoring the app's set (all of it, or just that column) shows the
 * budget to every sales user again, so it is a widening: unconfirmed it is
 * answered "confirmation required" naming the field, and nothing is written.
 *
 * The write half: a draft someone else left is never deleted under, a save
 * that fails leaves nothing behind, and a row another writer
 * changed after the door read it is never overwritten. The rig is
 * `__fixtures__/permission-set-adjustment-rig.ts`. Refusals assert the
 * envelope (`code` + `status`) and what is stored.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import '@objectstack/metadata';
import {
    bootAdjustmentRig, useRigHome, dropRigHome, destroyRigs, salesUserAsShipped,
    SALES_USER, CRM, CRM_PAIR, TYPE,
} from './__fixtures__/permission-set-adjustment-rig.js';

beforeAll(useRigHome);
afterAll(dropRigHome);
afterEach(destroyRigs);

const BUDGET = 'crm_account.budget';

/**
 * The app's set with the budget column hidden — the customer's S16 row. The
 * app's set does not name the field, so it follows the account, which the set
 * lets its holders edit: hidden, both of its cells differ and both are stored.
 */
const budgetHidden = () => ({ ...salesUserAsShipped(), fields: { [BUDGET]: { readable: false } } });

/** The draft row of the pair, if one is pending. */
const draftOf = async (rig: Awaited<ReturnType<typeof bootAdjustmentRig>>) =>
    (await rig.rows()).filter((r) => r.state === 'draft');

describe('[ADR-0168 D3.3] a widening by omission needs confirmation', () => {
    it('restore all over a hidden field: unconfirmed is 400 naming the field, nothing written; confirmed deletes the row', async () => {
        const rig = await bootAdjustmentRig();
        const hide = await rig.put(SALES_USER, { permissionSet: budgetHidden(), note: 'budget is finance-only' });
        expect(hide.response?.status, JSON.stringify(hide.response?.body)).toBe(200);
        expect((await rig.rows())[0]!.body.fields).toEqual({ [BUDGET]: { readable: false, editable: false } });
        const versions = (await rig.history()).length;

        const ask = await rig.put(SALES_USER, { permissionSet: salesUserAsShipped() });
        expect(ask.response?.status).toBe(400);
        expect(ask.response?.body?.error?.code).toBe('VALIDATION_FAILED');
        expect(ask.response?.body?.error?.details?.fields).toContainEqual(expect.objectContaining({ field: 'confirmWidening', code: 'required' }));
        expect(ask.response?.body?.error?.details?.widened).toContainEqual(
            expect.objectContaining({ kind: 'field', target: BUDGET, cell: 'readable', from: false }),
        );
        expect(ask.response?.body?.error?.message).toContain(`${BUDGET}.readable`);
        expect((await rig.rows())[0]!.body.fields).toEqual({ [BUDGET]: { readable: false, editable: false } });
        expect((await rig.history()).length).toBe(versions);

        const all = await rig.put(SALES_USER, { permissionSet: salesUserAsShipped(), confirmWidening: true, note: 'budget shown again' });
        expect(all.response?.status, JSON.stringify(all.response?.body)).toBe(200);
        expect(all.response?.body?.data).toMatchObject({ outcome: 'deleted', extension: null });
        expect(await rig.rows()).toEqual([]);
        expect((await rig.served(SALES_USER))?.fields?.[BUDGET]).toBeUndefined();
    }, 60_000);

    it('restore one: the hidden field left out beside a kept change is 400 unconfirmed; confirmed, only the kept change stays', async () => {
        const rig = await bootAdjustmentRig();
        const both = budgetHidden();
        both.objects.crm_account.allowExport = false;
        expect((await rig.put(SALES_USER, { permissionSet: both })).response?.status).toBe(200);

        const keep = salesUserAsShipped();
        keep.objects.crm_account.allowExport = false;
        const ask = await rig.put(SALES_USER, { permissionSet: keep });
        expect(ask.response?.status).toBe(400);
        expect(ask.response?.body?.error?.code).toBe('VALIDATION_FAILED');
        expect(ask.response?.body?.error?.details?.widened.map((c: any) => `${c.target}.${c.cell}`)).toEqual([`${BUDGET}.readable`, `${BUDGET}.editable`]);
        expect((await rig.rows())[0]!.body).toMatchObject({ objects: { crm_account: { allowExport: false } }, fields: { [BUDGET]: { readable: false } } });

        const one = await rig.put(SALES_USER, { permissionSet: keep, confirmWidening: true, note: 'budget column restored' });
        expect(one.response?.status, JSON.stringify(one.response?.body)).toBe(200);
        expect(one.response?.body?.data?.outcome).toBe('saved');
        const row = (await rig.rows()).filter((r) => r.state === 'active');
        expect(row).toHaveLength(1);
        expect(row[0]!.body).toEqual({ extend: SALES_USER, package: CRM, basedOn: '4.0.0', objects: { crm_account: { allowExport: false } } });
    }, 60_000);
});

describe('[ADR-0168 D3.3] the door writes only over the row it read', () => {
    it('a draft another writer left is not deleted under: restore all is 409 and the row stays', async () => {
        const rig = await bootAdjustmentRig();
        expect((await rig.put(SALES_USER, { permissionSet: budgetHidden() })).response?.status).toBe(200);
        // Another writer's draft: one that changes nothing, the only draft the item doors still store.
        const published = (await rig.rows()).find((r) => r.state === 'active')!.body;
        await rig.protocol.saveMetaItem({ type: TYPE, name: SALES_USER, packageId: CRM_PAIR, mode: 'draft', item: published });
        const res = await rig.put(SALES_USER, { permissionSet: salesUserAsShipped(), confirmWidening: true });
        expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(409);
        expect(res.response?.body?.error?.code).toBe('RESOURCE_CONFLICT');
        expect((await rig.rows()).filter((r) => r.state === 'active')).toHaveLength(1);
        expect(await draftOf(rig)).toHaveLength(1);
    }, 60_000);

    it('a save that fails writes nothing, no draft and no history row, so the next request saves', async () => {
        const rig = await bootAdjustmentRig();
        // The one save the protocol's write makes, failed at its body (the facade forwards to it at call time).
        const save = rig.protocol.saveMetaItemUnaudited;
        rig.protocol.saveMetaItemUnaudited = async () => { throw Object.assign(new Error('the store went away'), { status: 503, code: 'SERVICE_UNAVAILABLE' }); };
        const failed = await rig.put(SALES_USER, { permissionSet: budgetHidden() });
        expect(failed.response?.status).toBe(503);
        expect(await rig.rows()).toEqual([]);
        expect(await rig.history()).toEqual([]);

        rig.protocol.saveMetaItemUnaudited = save;
        const next = await rig.put(SALES_USER, { permissionSet: budgetHidden() });
        expect(next.response?.status, JSON.stringify(next.response?.body)).toBe(200);
        expect((await rig.rows()).map((r) => r.state)).toEqual(['active']);
    }, 60_000);

    it('a row another writer published after the door read it is not overwritten: 409, and the other row stands', async () => {
        const rig = await bootAdjustmentRig();
        expect((await rig.put(SALES_USER, { permissionSet: budgetHidden() })).response?.status).toBe(200);
        const theirs = { extend: SALES_USER, package: CRM, objects: { crm_lead: { allowExport: false } } };
        // The other writer, another request of the same door (the only writer of the row), lands
        // between the door's read of the stored row and its save.
        const save = rig.protocol.saveMetaItem.bind(rig.protocol);
        let raced = false;
        rig.protocol.saveMetaItem = async (request: any) => {
            if (!raced) {
                raced = true;
                const read = await rig.protocol.getMetaItem({ type: TYPE, name: SALES_USER, packageId: CRM_PAIR });
                await rig.protocol.writePermissionSetAdjustment({
                    name: SALES_USER, packageId: CRM_PAIR, item: theirs, parentVersion: read.version, note: 'the other writer',
                });
            }
            return save(request);
        };
        const edited = budgetHidden();
        edited.objects.crm_account.allowExport = false;
        const res = await rig.put(SALES_USER, { permissionSet: edited });
        expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(409);
        const stored = await rig.rows();
        expect(stored.map((r) => r.state)).toEqual(['active']);
        expect(stored[0]!.body).toEqual(theirs);
    }, 60_000);
});
