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
import { PermissionSetAdjustmentAnswerSchema, objectPermissionGrants, type EffectiveObjectPermission } from '@objectstack/spec/security';
import { buildEffectiveFieldPermissions } from '@objectstack/core';
import { validationFailure } from '@objectstack/types';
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
        // One save, one history row: the row active in one write, with its actor and its note.
        expect(await rig.history()).toEqual([expect.objectContaining({ change_note: 'step 1: no account export', recorded_by: 'usr_li', package_id: CRM_PAIR })]);
        expect((await rig.rows()).map((r) => r.state)).toEqual(['active']);

        // 2. save again, a different edit on the same set: lead export off too.
        const two = s15();
        two.objects.crm_lead.allowExport = false;
        const second = await rig.put(SALES_USER, { permissionSet: two, note: 'step 2: no lead export either' }, ADMIN('usr_wang'));
        expect(second.response?.status, JSON.stringify(second.response?.body)).toBe(200);
        expect(await rig.history()).toHaveLength(2);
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
        // The unconfirmed request wrote nothing; the confirmed one wrote one row.
        expect(await rig.history()).toHaveLength(3);

        // 4. restore all: the row is deleted, and the deletion is a history row of its actor.
        const before = (await rig.history()).length;
        const all = await rig.put(SALES_USER, { permissionSet: salesUserAsShipped(), confirmWidening: true, note: 'step 4: as the app ships it' }, ADMIN('usr_wang'));
        expect(all.response?.status, JSON.stringify(all.response?.body)).toBe(200);
        expect(all.response?.body?.data?.outcome).toBe('deleted');
        expect(await rig.rows()).toEqual([]);
        const after = await rig.history();
        expect(after.length).toBe(before + 1);
        expect(after[after.length - 1]).toMatchObject({ operation_type: 'delete', recorded_by: 'usr_wang', change_note: 'step 4: as the app ships it' });
        expect((await rig.served(SALES_USER))?.objects).toEqual(salesUserAsShipped().objects);
        // Every row of the lifecycle carries its actor and its note.
        expect(after.every((h) => typeof h.recorded_by === 'string' && typeof h.change_note === 'string' && h.change_note !== '')).toBe(true);

        // 5. save again after the restore, then restore all with no note: the deletion's row says so in a sentence.
        const again = await rig.put(SALES_USER, { permissionSet: s15(), note: 'step 5: no account export again' }, ADMIN('usr_li'));
        expect(again.response?.status, JSON.stringify(again.response?.body)).toBe(200);
        expect(await noted('step 5: no account export again')).toEqual([expect.objectContaining({ recorded_by: 'usr_li', operation_type: expect.not.stringMatching(/^delete$/) })]);
        const silent = await rig.put(SALES_USER, { permissionSet: salesUserAsShipped(), confirmWidening: true }, ADMIN('usr_wang'));
        expect(silent.response?.body?.data?.outcome).toBe('deleted');
        const last = (await rig.history()).at(-1);
        expect(last).toMatchObject({ operation_type: 'delete', recorded_by: 'usr_wang', change_note: `Permission set '${SALES_USER}' restored to the app's own.` });
        expect(await rig.history()).toHaveLength(before + 3);
    }, 120_000);
});

describe('[ADR-0168 D3.3] a field the app\'s set does not name follows its object', () => {
    const NOTES = 'crm_account.notes';
    /**
     * May a holder of the served set edit `crm_account.notes`? Authorization's
     * two halves: the object gate (`objectPermissionGrants`) and the field merge
     * (`buildEffectiveFieldPermissions`), where a field no entry names is absent
     * and restricts nothing.
     */
    const holderEdits = (served: Record<string, any> | undefined): boolean => {
        if (!objectPermissionGrants(served?.objects?.crm_account as EffectiveObjectPermission | undefined, 'allowEdit')) return false;
        const merged = buildEffectiveFieldPermissions([served as any]);
        return merged[NOTES] === undefined ? true : merged[NOTES]!.editable;
    };
    const readOnlyNotes = () => ({ ...salesUserAsShipped(), fields: { [NOTES]: { readable: true, editable: false } } });

    it('read-only on an editable account: a first entry, confirmed, saved and locked; again: unchanged; the cell deleted: a widening, then editable again', async () => {
        const rig = await bootAdjustmentRig();
        expect(holderEdits(await rig.served(SALES_USER))).toBe(true);

        // A first entry for an undeclared field that votes read asks to confirm.
        const first = await rig.put(SALES_USER, { permissionSet: readOnlyNotes(), note: 'notes are written by the account team' });
        expect(first.response?.status, JSON.stringify(first.response?.body)).toBe(400);
        expect(first.response?.body?.error?.code).toBe('VALIDATION_FAILED');
        expect(first.response?.body?.error?.details?.widened).toEqual([
            expect.objectContaining({ kind: 'field', target: NOTES, cell: 'readable', to: true }),
        ]);
        expect(await rig.rows()).toEqual([]);
        expect(holderEdits(await rig.served(SALES_USER))).toBe(true);

        const save = await rig.put(SALES_USER, { permissionSet: readOnlyNotes(), confirmWidening: true, note: 'notes are written by the account team' });
        expect(save.response?.status, JSON.stringify(save.response?.body)).toBe(200);
        expect(save.response?.body?.data).toMatchObject({
            outcome: 'saved', confirmationRequired: false,
            widened: [expect.objectContaining({ kind: 'field', target: NOTES, cell: 'readable', to: true })],
        });
        expect(save.response?.body?.data?.extension?.fields).toEqual({ [NOTES]: { editable: false } });
        expect((await rig.rows())[0]!.body.fields).toEqual({ [NOTES]: { editable: false } });
        expect(holderEdits(await rig.served(SALES_USER))).toBe(false);

        const again = await rig.put(SALES_USER, { permissionSet: readOnlyNotes(), note: 'saved twice' });
        expect(again.response?.status, JSON.stringify(again.response?.body)).toBe(200);
        expect(again.response?.body?.data).toMatchObject({ outcome: 'unchanged', widened: [] });
        expect(holderEdits(await rig.served(SALES_USER))).toBe(false);

        const ask = await rig.put(SALES_USER, { permissionSet: salesUserAsShipped() });
        expect(ask.response?.status).toBe(400);
        expect(ask.response?.body?.error?.code).toBe('VALIDATION_FAILED');
        expect(ask.response?.body?.error?.details?.widened).toEqual([
            expect.objectContaining({ kind: 'field', target: NOTES, cell: 'editable', from: false }),
        ]);
        expect(holderEdits(await rig.served(SALES_USER))).toBe(false);

        const restore = await rig.put(SALES_USER, { permissionSet: salesUserAsShipped(), confirmWidening: true, note: 'notes editable again' });
        expect(restore.response?.status, JSON.stringify(restore.response?.body)).toBe(200);
        expect(restore.response?.body?.data).toMatchObject({ outcome: 'deleted', extension: null });
        expect(await rig.rows()).toEqual([]);
        expect(holderEdits(await rig.served(SALES_USER))).toBe(true);
    }, 60_000);

    it('sent readable and editable on an editable account: no row, no widening (control)', async () => {
        const rig = await bootAdjustmentRig();
        const res = await rig.put(SALES_USER, { permissionSet: { ...salesUserAsShipped(), fields: { [NOTES]: { readable: true, editable: true } } } });
        expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(200);
        expect(res.response?.body?.data).toMatchObject({ outcome: 'unchanged', extension: null, widened: [], confirmationRequired: false });
        expect(await rig.rows()).toEqual([]);
    }, 60_000);
});

describe('[ADR-0168 D3.3] the one active write is judged by every gate the save asks', () => {
    /** What a write answered: its envelope, or `ok`. */
    const outcomeOf = async (write: () => Promise<unknown>) => {
        try { await write(); return { ok: true }; } catch (err: any) { return { ok: false, code: err?.code, status: err?.status }; }
    };
    const row = (extra: Record<string, unknown> = {}) => ({ extend: SALES_USER, package: CRM, basedOn: '4.0.0', objects: { crm_account: { allowExport: false } }, ...extra });

    it('the item judge: a row of another set, a row outside the pair, are refused 400 with nothing written', async () => {
        const rig = await bootAdjustmentRig();
        const write = (request: Record<string, unknown>) => outcomeOf(() => rig.protocol.writePermissionSetAdjustment({
            name: SALES_USER, packageId: CRM_PAIR, item: row(), parentVersion: null, note: 'judged', actor: 'usr_li', ...request,
        }));
        expect(await write({ item: row({ extend: 'crm_member' }) })).toEqual({ ok: false, code: 'VALIDATION_ERROR', status: 400 });
        expect(await write({ packageId: CRM })).toMatchObject({ ok: false, status: expect.any(Number) });
        expect(await rig.rows()).toEqual([]);
        expect(await rig.history()).toEqual([]);
        // CONTROL: the same write, well formed, saves one row.
        expect(await write({})).toEqual({ ok: true });
        expect(await rig.history()).toHaveLength(1);
    }, 60_000);

    it('the conflict pins: a stale version and a first-write pin over a stored row are refused 409, nothing written', async () => {
        const rig = await bootAdjustmentRig();
        const write = (parentVersion: string | null, objects: Record<string, unknown>) => outcomeOf(() => rig.protocol.writePermissionSetAdjustment({
            name: SALES_USER, packageId: CRM_PAIR, item: row({ objects }), parentVersion, note: 'pinned', actor: 'usr_li',
        }));
        expect(await write(null, { crm_account: { allowExport: false } })).toEqual({ ok: true });
        const stored = (await rig.rows())[0]!.body;
        expect(await write(null, { crm_lead: { allowExport: false } })).toMatchObject({ ok: false, status: 409 });
        expect(await write('not-the-current-version', { crm_lead: { allowExport: false } })).toMatchObject({ ok: false, status: 409 });
        expect((await rig.rows()).map((r) => r.body)).toEqual([stored]);
        expect(await rig.history()).toHaveLength(1);
    }, 60_000);

    it.each([
        ['the ADR-0010 per-item lock', 'assertLockAllowsWrite', async () => Object.assign(new Error('locked'), { code: 'ITEM_LOCKED', status: 403 }), 403],
        ['the runtime authoring gate', 'runAuthoringGate', async () => { throw Object.assign(new Error('invalid'), { code: 'INVALID_METADATA', status: 422 }); }, 422],
    ] as const)('%s is asked of the door\'s write: refused there, the door answers its status and writes nothing', async (_label, member, refuse, status) => {
        const rig = await bootAdjustmentRig();
        const asked: unknown[] = [];
        rig.protocol[member] = async (...args: unknown[]) => { asked.push(args[0]); return refuse(); };
        const res = await rig.put(SALES_USER, { permissionSet: s15(), note: 'judged' });
        expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(status);
        expect(asked.length).toBeGreaterThan(0);
        expect(await rig.rows()).toEqual([]);
        expect(await rig.history()).toEqual([]);
    }, 60_000);

    it('the caller\'s locale reaches the gate: a refusal answers its userMessage in the request\'s language', async () => {
        const rig = await bootAdjustmentRig();
        // A stand-in for plugin-security's agent-ceiling gate (pinned against the
        // real gate there): it refuses in the language the save hands it.
        const handed: unknown[] = [];
        rig.protocol.registerAuthoringGate('permission_extension', (ctx: { userTextLocales?: readonly string[] }) => {
            handed.push(ctx.userTextLocales);
            const err = validationFailure('refused', [{ field: 'objects.crm_account.allowExport', code: 'invalid_value', message: 'refused' }]) as Error & { userMessage?: string };
            err.userMessage = ctx.userTextLocales?.[0] === 'zh-CN' ? '不能保存这个调整' : 'This adjustment cannot be saved';
            throw err;
        });
        const zhAdmin = ADMIN();
        (zhAdmin.executionContext as Record<string, unknown>).locale = 'zh-CN';
        const res = await rig.put(SALES_USER, { permissionSet: s15(), note: 'judged' }, zhAdmin);
        expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(400);
        expect(JSON.stringify(res.response?.body)).toContain('VALIDATION_FAILED');
        expect(JSON.stringify(res.response?.body)).toContain('不能保存这个调整');
        expect(handed).toEqual([['zh-CN']]);
        // CONTROL: no locale stated, the same refusal speaks English.
        const en = await rig.put(SALES_USER, { permissionSet: s15(), note: 'judged' });
        expect(en.response?.status).toBe(400);
        expect(JSON.stringify(en.response?.body)).toContain('This adjustment cannot be saved');
        expect(await rig.rows()).toEqual([]);
    }, 60_000);
});

describe('[ADR-0151 D3, ADR-0168 D3.3] the type\'s authoring gate is asked before the confirmation and the pair, on a save and a dry run alike', () => {
    /**
     * A stand-in for plugin-security's agent-ceiling gate (the real gate is
     * pinned through the same protocol member in plugin-security): while
     * `aiHolds` is set it refuses a row carrying View All with the gate's
     * envelope, as the real gate refuses an AI-held set; otherwise it admits.
     */
    const ceilingStandIn = (rig: Awaited<ReturnType<typeof bootAdjustmentRig>>) => {
        const state = { aiHolds: true, asked: 0 };
        rig.protocol.registerAuthoringGate('permission_extension', (ctx: { body?: { objects?: Record<string, Record<string, unknown>> } }) => {
            state.asked += 1;
            if (state.aiHolds && ctx.body?.objects?.crm_account?.viewAllRecords === true) {
                throw validationFailure('above the agent ceiling', [
                    { field: 'objects.crm_account.viewAllRecords', code: 'invalid_value', message: 'an AI service account holds this set' },
                ]);
            }
        });
        return state;
    };
    const viewAll = () => {
        const edited = salesUserAsShipped();
        edited.objects.crm_account.viewAllRecords = true;
        return edited;
    };
    const ceilingRefusal = (res: { response?: { status?: number; body?: any } }) => {
        expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(400);
        expect(res.response?.body?.error?.code).toBe('VALIDATION_FAILED');
        expect((res.response?.body?.error?.details?.fields ?? []).map((f: { field: string }) => f.field)).toEqual(['objects.crm_account.viewAllRecords']);
    };

    it('an AI-held set: the dry run, the confirmed dry run and the unconfirmed save answer the gate\'s 400, not 200 saved or the confirmation', async () => {
        const rig = await bootAdjustmentRig();
        ceilingStandIn(rig);
        ceilingRefusal(await rig.put(SALES_USER, { permissionSet: viewAll() }, ADMIN(), { dryRun: 'true' }));
        ceilingRefusal(await rig.put(SALES_USER, { permissionSet: viewAll(), confirmWidening: true }, ADMIN(), { dryRun: 'true' }));
        ceilingRefusal(await rig.put(SALES_USER, { permissionSet: viewAll() }));
        ceilingRefusal(await rig.put(SALES_USER, { permissionSet: viewAll(), confirmWidening: true }));
        expect(await rig.rows()).toEqual([]);
        expect(await rig.history()).toEqual([]);
    }, 60_000);

    it('a refused first adjustment installs no pair; the people-only control dry-runs and saves as before, installing it', async () => {
        const rig = await bootAdjustmentRig({ pairs: false });
        const gate = ceilingStandIn(rig);
        const pairInstalled = () => rig.engine.registry.getPackage?.(CRM_PAIR) !== undefined;
        expect(pairInstalled(), 'the app starts with no pair').toBe(false);
        ceilingRefusal(await rig.put(SALES_USER, { permissionSet: viewAll(), confirmWidening: true }));
        expect(pairInstalled(), 'a refused first adjustment leaves no pair behind').toBe(false);
        expect(await rig.rows()).toEqual([]);

        // CONTROL: only people hold the set — the gate admits, so the door answers as it did.
        gate.aiHolds = false;
        const dry = await rig.put(SALES_USER, { permissionSet: viewAll() }, ADMIN(), { dryRun: 'true' });
        expect(dry.response?.status, JSON.stringify(dry.response?.body)).toBe(200);
        expect(dry.response?.body?.data).toMatchObject({ dryRun: true, outcome: 'saved', confirmationRequired: true });
        expect(pairInstalled(), 'a dry run installs nothing').toBe(false);
        const unconfirmed = await rig.put(SALES_USER, { permissionSet: viewAll() });
        expect(unconfirmed.response?.status).toBe(400);
        expect(unconfirmed.response?.body?.error?.details?.fields?.[0]?.field).toBe('confirmWidening');
        const saved = await rig.put(SALES_USER, { permissionSet: viewAll(), confirmWidening: true });
        expect(saved.response?.status, JSON.stringify(saved.response?.body)).toBe(200);
        expect(saved.response?.body?.data).toMatchObject({ dryRun: false, outcome: 'saved' });
        expect(pairInstalled()).toBe(true);
        expect((await rig.rows()).map((r) => r.body.objects)).toEqual([{ crm_account: { viewAllRecords: true } }]);
        // The gate was asked on every answer that would store a row: the refusal, the dry run, the
        // unconfirmed save, and the confirmed save twice (the door's judge, then the save's own).
        expect(gate.asked).toBe(5);
    }, 60_000);

    /** The door's asks of the protocol: which of the two members it called, in order. */
    const recordAsks = (rig: Awaited<ReturnType<typeof bootAdjustmentRig>>) => {
        const asked: string[] = [];
        for (const member of ['judgePermissionSetAdjustment', 'writePermissionSetAdjustment']) {
            const real = rig.protocol[member].bind(rig.protocol);
            rig.protocol[member] = async (request: unknown) => { asked.push(member); return real(request); };
        }
        return asked;
    };

    it('the write is asked only by a confirmed save, after the judgement; a dry run and an unconfirmed save ask the judgement alone', async () => {
        const rig = await bootAdjustmentRig();
        const asked = recordAsks(rig);
        await rig.put(SALES_USER, { permissionSet: viewAll() }, ADMIN(), { dryRun: 'true' });
        await rig.put(SALES_USER, { permissionSet: viewAll() });
        expect(asked).toEqual(['judgePermissionSetAdjustment', 'judgePermissionSetAdjustment']);
        expect(await rig.rows()).toEqual([]);
        expect(await rig.history()).toEqual([]);
        asked.length = 0;
        const saved = await rig.put(SALES_USER, { permissionSet: viewAll(), confirmWidening: true });
        expect(saved.response?.status, JSON.stringify(saved.response?.body)).toBe(200);
        expect(asked).toEqual(['judgePermissionSetAdjustment', 'writePermissionSetAdjustment']);
    }, 60_000);

    it('a protocol without the judge member: 503 on a dry run and a save, the write never asked, no pair ensured, nothing written', async () => {
        const rig = await bootAdjustmentRig({ pairs: false });
        const asked = recordAsks(rig);
        // An own `undefined` shadows the class's method: the protocol of a release without it.
        rig.protocol.judgePermissionSetAdjustment = undefined;
        const ensured: unknown[] = [];
        const ensure = rig.protocol.ensureCustomizationPackage.bind(rig.protocol);
        rig.protocol.ensureCustomizationPackage = async (request: unknown) => { ensured.push(request); return ensure(request); };
        for (const [body, query] of [
            [{ permissionSet: viewAll() }, { dryRun: 'true' }],
            [{ permissionSet: viewAll() }, {}],
            [{ permissionSet: viewAll(), confirmWidening: true }, {}],
        ] as const) {
            const res = await rig.put(SALES_USER, body, ADMIN(), query);
            expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(503);
            expect(res.response?.body?.error?.code).toBe('SERVICE_UNAVAILABLE');
        }
        expect(asked, 'the write is never asked in the judgement\'s place').toEqual([]);
        expect(ensured, 'the pair is never ensured').toEqual([]);
        expect(rig.engine.registry.getPackage?.(CRM_PAIR)).toBeUndefined();
        expect(await rig.rows()).toEqual([]);
        expect(await rig.history()).toEqual([]);
    }, 60_000);
});

describe('[ADR-0168 D2] a save keeps every stored cell the request leaves alone', () => {
    type Rig = Awaited<ReturnType<typeof bootAdjustmentRig>>;
    /** The CRM registered again as `version`, its sales set's account export at `allowExport`. */
    const ship = (rig: Rig, version: string, allowExport: boolean) => {
        const manifest = structuredClone((rig.engine.registry as any).getPackage(CRM).manifest);
        manifest.version = version;
        manifest.permissions.find((p: any) => p.name === SALES_USER).objects.crm_account.allowExport = allowExport;
        rig.engine.registerApp(manifest);
    };
    const exports = async (rig: Rig, object: string) =>
        objectPermissionGrants((await rig.served(SALES_USER, CRM))?.objects?.[object] as EffectiveObjectPermission, 'allowExport');

    it('another cell saved under a version that ships the same value: the cell stays stored, and in force under later versions', async () => {
        const rig = await bootAdjustmentRig();
        expect((await rig.put(SALES_USER, { permissionSet: s15() })).response?.status).toBe(200);
        ship(rig, '4.1.0', false);

        const edited = s15();
        edited.objects.crm_lead.allowExport = false;
        const both = { crm_account: { allowExport: false }, crm_lead: { allowExport: false } };
        const dry = await rig.put(SALES_USER, { permissionSet: edited }, ADMIN(), { dryRun: 'true' });
        expect(dry.response?.body?.data?.extension?.objects, JSON.stringify(dry.response?.body)).toEqual(both);
        const saved = await rig.put(SALES_USER, { permissionSet: edited });
        expect(saved.response?.status, JSON.stringify(saved.response?.body)).toBe(200);
        expect(() => PermissionSetAdjustmentAnswerSchema.parse(saved.response?.body?.data)).not.toThrow();
        expect(saved.response?.body?.data).toMatchObject({ outcome: 'saved', widened: [] });
        expect((await rig.rows())[0]!.body).toMatchObject({ basedOn: '4.1.0', objects: both });

        ship(rig, '4.2.0', true);
        expect(await exports(rig, 'crm_account')).toBe(false);
        expect(await exports(rig, 'crm_lead')).toBe(false);
    }, 60_000);

    it('an explicit restore still takes it out: the app\'s whole set deletes the row, and the set in force sent unchanged cleans it up', async () => {
        for (const restoreAll of [true, false]) {
            const rig = await bootAdjustmentRig();
            const two = s15();
            two.objects.crm_lead.allowExport = false;
            await rig.put(SALES_USER, { permissionSet: two });
            ship(rig, '4.1.0', false);
            const content = restoreAll ? s15() : two; // `s15()` is what 4.1.0 ships
            const res = await rig.put(SALES_USER, { permissionSet: content, confirmWidening: true });
            expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(200);
            expect((await rig.rows()).map((r) => r.body.objects)).toEqual(restoreAll ? [] : [{ crm_lead: { allowExport: false } }]);
        }
    }, 60_000);
});

describe('[#41804] the clearing request removes the row of a set the app no longer ships', () => {
    it('an orphan row is deleted with its note and actor; a dry run writes nothing; with no row the 404 stands', async () => {
        const rig = await bootAdjustmentRig();
        const saved = await rig.put(SALES_USER, { permissionSet: s15(), note: 'no exports' });
        expect(saved.response?.status, JSON.stringify(saved.response?.body)).toBe(200);
        // The app's next version no longer ships the set (deleted, or renamed: a set declares no earlier name).
        const registry: any = rig.engine.registry;
        const manifest = registry.getPackage(CRM).manifest;
        rig.engine.registerApp({ ...manifest, version: '4.1.0', permissions: manifest.permissions.filter((p: any) => p.name !== SALES_USER) });

        // Content that grants something still finds no set.
        expect((await rig.put(SALES_USER, { permissionSet: s15() })).response?.status).toBe(404);

        const dry = await rig.put(SALES_USER, { permissionSet: {} }, ADMIN(), { dryRun: 'true' });
        expect(dry.response?.status, JSON.stringify(dry.response?.body)).toBe(200);
        expect(dry.response?.body?.data).toMatchObject({ outcome: 'deleted', dryRun: true });
        expect(PermissionSetAdjustmentAnswerSchema.safeParse(dry.response?.body?.data).success).toBe(true);
        expect((await rig.rows()).filter((r) => r.state === 'active')).toHaveLength(1);

        const cleared = await rig.put(SALES_USER, { permissionSet: {}, note: 'the app dropped the set' }, ADMIN('usr_li'), { package: CRM });
        expect(cleared.response?.status, JSON.stringify(cleared.response?.body)).toBe(200);
        expect(cleared.response?.body?.data).toMatchObject({ outcome: 'deleted', customizationPackage: CRM_PAIR, extension: null, dryRun: false });
        expect(await rig.rows()).toEqual([]);
        expect((await rig.history()).at(-1)).toMatchObject({
            operation_type: 'delete', change_note: 'the app dropped the set', recorded_by: 'usr_li',
        });

        expect((await rig.put(SALES_USER, { permissionSet: {} })).response?.status).toBe(404);
    }, 120_000);
});

describe('[#42598] a permission set authored in the organization\'s own package takes no adjustment', () => {
    it('is refused 400 not_adjustable; no row is stored and no pair is installed', async () => {
        const OWN = 'com.acme.access';
        const rig = await bootAdjustmentRig();
        await rig.protocol.installPackage({ manifest: { id: OWN, name: 'acme-access', version: '1.0.0', type: 'app', namespace: 'acme' } });
        const saved = await rig.protocol.saveMetaItem({
            type: 'permission', name: 'acme_audit', packageId: OWN,
            item: { name: 'acme_audit', label: 'Audit', objects: { crm_account: { allowRead: true } } },
        });
        expect(saved).toBeTruthy();
        const refused = await rig.put('acme_audit', { permissionSet: { objects: { crm_account: { allowRead: true, allowExport: true } } } });
        expect(refused.response?.status, JSON.stringify(refused.response?.body)).toBe(400);
        expect(refused.response?.body?.error?.code).toBe('VALIDATION_ERROR');
        expect(JSON.stringify(refused.response?.body)).toContain('"reason":"not_adjustable"');
        expect(await rig.rows()).toEqual([]);
        expect(rig.engine.registry.getPackage(`${OWN}.custom`)).toBeUndefined();
    }, 60_000);
});
