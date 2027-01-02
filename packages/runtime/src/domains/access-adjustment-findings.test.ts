// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D2, #41803 scope 8] The access adjustment findings door,
 * `GET /security/access-adjustment-findings`: the list Setup's upgrade
 * notices (#41804) read.
 *
 * The business case: the CRM's administrator adjusted the sales rep position
 * (added the member set, took the sales set off) and the sales user set
 * (no export of accounts). The door lists each adjusted cell against the CRM
 * as installed; after the CRM is upgraded, the same cells are judged against
 * the new version. The rig is `__fixtures__/permission-set-adjustment-rig.ts`: a
 * real engine, protocol and dispatcher, the rows written by the real
 * adjustment doors.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import '@objectstack/metadata';
import {
    bootAdjustmentRig, useRigHome, dropRigHome, destroyRigs, ADMIN, DELEGATE, CRM, CRM_PAIR, SALES_USER, salesUserAsShipped,
} from './__fixtures__/permission-set-adjustment-rig.js';
import { HttpDispatcher, type HttpProtocolContext } from '../http-dispatcher.js';
import {
    ACCESS_UPGRADE_RECORD_SERVICE, collectAccessAdjustmentFindings, type AccessUpgradeRecordReader,
} from './access-adjustment-findings.js';

beforeAll(useRigHome);
afterAll(dropRigHome);
afterEach(destroyRigs);

const POSITION = 'crm_sales_rep';
const MEMBER_SET = { name: 'crm_member', package: CRM };

/**
 * The rig, with the two adjustments stored through their doors. `record`: the
 * marketplace install door's record service, registered on the dispatcher's
 * kernel as the door registers it (absent: a composition without the door).
 */
async function boot(record?: unknown) {
    const rig = await bootAdjustmentRig();
    if (record !== undefined) {
        const named: Record<string, unknown> = { protocol: rig.protocol, objectql: rig.engine, [ACCESS_UPGRADE_RECORD_SERVICE]: record };
        const get = (name: string) => named[name] ?? null;
        rig.dispatcher = new HttpDispatcher({ context: { getService: get }, getService: get, getServiceAsync: async (name: string) => get(name) } as any);
    }
    const position = await rig.dispatcher.handleSecurity(
        `/positions/${POSITION}/adjustment`, 'PUT', { addSets: [MEMBER_SET], removeSets: [SALES_USER] }, {}, ADMIN(),
    );
    expect(position.response?.status, JSON.stringify(position.response?.body)).toBe(200);
    const content = salesUserAsShipped();
    content.objects.crm_account!.allowExport = false;
    const set = await rig.put(SALES_USER, { permissionSet: content }, ADMIN(), { package: CRM });
    expect(set.response?.status, JSON.stringify(set.response?.body)).toBe(200);

    const read = (ctx: HttpProtocolContext = ADMIN(), query: Record<string, unknown> = {}, method = 'GET', path = '/access-adjustment-findings') =>
        rig.dispatcher.handleSecurity(path, method, undefined, query, ctx);
    return { ...rig, read };
}

const brief = (findings: any[]) => findings.map((f) => [f.class, f.type, f.name, f.cell ?? null, f.set ?? null].join(' '));

describe('[ADR-0168 D2] the access adjustment findings door', () => {
    it('lists every adjusted cell against the app as installed, the fail-open classes first, and writes nothing', async () => {
        const rig = await boot();
        const before = await rig.rows();
        const res = await rig.read();
        expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(200);
        const data = res.response?.body?.data;
        expect(brief(data.findings)).toEqual([
            `in_force_wider_than_app position_extension ${POSITION} addSets.crm_member `,
            `in_force_narrower_than_app permission_extension ${SALES_USER} objects.crm_account.allowExport `,
            `in_force_narrower_than_app position_extension ${POSITION} removeSets.${SALES_USER} `,
        ]);
        expect(data.findings[0].requiresAcknowledgement).toBe(true);
        expect(data.findings[1].requiresAcknowledgement).toBe(false);
        expect(data.apps).toEqual([{ package: CRM, customizationPackage: CRM_PAIR, version: '4.0.0' }]);
        // No install door in this composition: the CRM is loaded from code, so S32 is its plan's alone.
        expect(data.planOnlyVendorAddedSets).toEqual([CRM]);
        expect(await rig.rows()).toEqual(before);
    }, 120_000);

    it('[#47920] a cell on an object the pair itself created is not listed; every cell on an app object is, also where the pair extends it', async () => {
        const rig = await bootAdjustmentRig();
        const VISIT = 'crm_custom_visit';
        const text = (label: string) => ({ type: 'text', label });
        await rig.protocol.saveMetaItem({
            type: 'object', name: VISIT, packageId: CRM_PAIR,
            item: { name: VISIT, label: 'Visit', sharingModel: 'private', fields: { name: text('Name'), note: text('Note') } },
        });
        await rig.protocol.saveMetaItem({
            type: 'object_extension', name: 'crm_account', packageId: CRM_PAIR,
            item: { extend: 'crm_account', fields: { region__c: text('Region') } },
        });
        const closed = { readable: false, editable: false };
        const content = salesUserAsShipped();
        content.objects.crm_account!.allowDelete = true;
        content.objects[VISIT] = { allowRead: true, allowCreate: true };
        const fields = { 'crm_account.region__c': closed, [`${VISIT}.note`]: closed };
        const set = await rig.put(SALES_USER, { permissionSet: { ...content, fields }, confirmWidening: true }, ADMIN(), { package: CRM });
        expect(set.response?.status, JSON.stringify(set.response?.body)).toBe(200);

        const data = (await rig.dispatcher.handleSecurity('/access-adjustment-findings', 'GET', undefined, {}, ADMIN())).response?.body?.data;
        expect(data.findings.map((f: any) => [f.class, f.cell])).toEqual([
            ['in_force_wider_than_app', 'objects.crm_account.allowDelete'],
            ['in_force_narrower_than_app', 'fields.crm_account.region__c.editable'],
            ['in_force_narrower_than_app', 'fields.crm_account.region__c.readable'],
        ]);
    }, 120_000);

    it('S32: replays from the install record the set the last upgrade added to the adjusted position, as information, last', async () => {
        const asked: string[] = [];
        const record: AccessUpgradeRecordReader = {
            vendorAddedSets: (packageId) => {
                asked.push(packageId);
                // The 4.1.0 upgrade added the quote set to the sales rep position, and a set to a position the customer never adjusted.
                return packageId === CRM
                    ? [{ position: POSITION, set: 'crm_quote_user' }, { position: 'crm_service_rep', set: 'crm_case_user' }]
                    : undefined;
            },
        };
        const rig = await boot(record);
        const before = await rig.rows();
        const res = await rig.read();
        expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(200);
        const data = res.response?.body?.data;
        expect(brief(data.findings)).toEqual([
            `in_force_wider_than_app position_extension ${POSITION} addSets.crm_member `,
            `in_force_narrower_than_app permission_extension ${SALES_USER} objects.crm_account.allowExport `,
            `in_force_narrower_than_app position_extension ${POSITION} removeSets.${SALES_USER} `,
            `vendor_added_set position_extension ${POSITION}  crm_quote_user`,
        ]);
        expect(data.findings[3]).toEqual({
            class: 'vendor_added_set', type: 'position_extension', name: POSITION, package: CRM, set: 'crm_quote_user',
            requiresAcknowledgement: false,
            // The position row's own (#41804): kept, the row and its S32 line leave the notices page together.
            basedOn: '4.0.0',
        });
        expect(data.planOnlyVendorAddedSets).toBeUndefined();
        expect(asked).toEqual([CRM]);
        expect(await rig.rows()).toEqual(before);
    }, 120_000);

    it('S32: an app the door installed with nothing added lists no set and is not plan-only', async () => {
        const rig = await boot({ vendorAddedSets: () => [] });
        const data = (await rig.read()).response?.body?.data;
        expect(data.findings.some((f: any) => f.class === 'vendor_added_set')).toBe(false);
        expect(data.planOnlyVendorAddedSets).toBeUndefined();
    }, 120_000);

    it('marks the cells the last upgrade left as they were, still listed; a record of an earlier `basedOn` marks nothing', async () => {
        const cell = (type: string, name: string, at: string, basedOn: string) => ({ type, name, cell: at, basedOn });
        const rig = await boot({
            vendorAddedSets: () => [],
            unchangedAdjustments: () => [
                cell('position_extension', POSITION, 'addSets.crm_member', '4.0.0'),
                // The set's row was written since: its record no longer matches.
                cell('permission_extension', SALES_USER, 'objects.crm_account.allowExport', '3.9.0'),
            ],
        });
        const data = (await rig.read()).response?.body?.data;
        expect(data.findings.map((f: any) => [f.type, f.cell, f.unchanged ?? null])).toEqual([
            ['position_extension', 'addSets.crm_member', true],
            ['permission_extension', 'objects.crm_account.allowExport', null],
            ['position_extension', `removeSets.${SALES_USER}`, null],
        ]);
    }, 120_000);

    it('S32: an install record that cannot be read refuses 503, never "the app added nothing"', async () => {
        const rig = await boot({ vendorAddedSets: () => { throw new Error('ledger unreadable'); } });
        const res = await rig.read();
        expect(res.response?.status).toBe(503);
        expect(JSON.stringify(res.response?.body)).toContain('ledger unreadable');
    }, 120_000);

    it('after an upgrade, judges the same rows against the new version: a renamed position loses its tightening, a deleted set is harmless', async () => {
        const rig = await boot();
        const rowsBefore = await rig.rows();
        // CRM 4.1.0: the sales rep position is renamed (declared), and the sales user set is deleted.
        rig.engine.registerApp({
            id: CRM, name: 'crm', version: '4.1.0', type: 'app', namespace: 'crm',
            objects: ['crm_account', 'crm_lead', 'crm_case'].map((name) => ({ name, label: name, fields: { name: { name: 'name', label: 'name', type: 'text' } } })),
            permissions: [{ name: 'crm_member', label: 'CRM Member', objects: { crm_case: { allowRead: true } } }],
            positions: [{ name: 'crm_account_rep', label: 'Account Rep', permissionSets: [], renamedFrom: [POSITION] }],
        } as any);
        const res = await rig.read();
        expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(200);
        const data = res.response?.body?.data;
        const position = data.findings.find((f: any) => f.type === 'position_extension');
        expect(position).toMatchObject({ class: 'orphan_tightening_lost', name: POSITION, renamedTo: 'crm_account_rep', requiresAcknowledgement: true });
        expect(data.findings.find((f: any) => f.type === 'permission_extension'))
            .toMatchObject({ class: 'orphan_tightening_lost', name: SALES_USER, requiresAcknowledgement: true });
        expect(data.apps).toEqual([{ package: CRM, customizationPackage: CRM_PAIR, version: '4.1.0' }]);
        // An upgrade never rewrites an adjustment.
        expect(await rig.rows()).toEqual(rowsBefore);
    }, 120_000);

    it('[#41804] each finding carries its row\'s basedOn; 「保持」 through the doors re-stamps it and changes no cell', async () => {
        const rig = await boot();
        const first = (await rig.read()).response?.body?.data;
        expect(first.findings.map((f: any) => f.basedOn)).toEqual(['4.0.0', '4.0.0', '4.0.0']);

        // CRM 4.0.1 ships the same access: the rows still say 4.0.0, so the notices page lists them as the upgrade's.
        const registry: any = rig.engine.registry;
        rig.engine.registerApp({ ...registry.getPackage(CRM).manifest, version: '4.0.1' });
        const upgraded = (await rig.read()).response?.body?.data;
        expect(upgraded.apps).toEqual([{ package: CRM, customizationPackage: CRM_PAIR, version: '4.0.1' }]);
        expect(upgraded.findings.map((f: any) => f.basedOn)).toEqual(['4.0.0', '4.0.0', '4.0.0']);

        // The set: the acknowledge form with content that is not the set in force is refused, nothing written.
        const rowsBefore = await rig.rows();
        const other = salesUserAsShipped();
        const refused = await rig.put(SALES_USER, { permissionSet: other, acknowledge: true }, ADMIN(), { package: CRM });
        expect(refused.response?.status, JSON.stringify(refused.response?.body)).toBe(400);
        expect(refused.response?.body?.error?.details?.fields?.[0]?.field).toBe('acknowledge');
        expect(await rig.rows()).toEqual(rowsBefore);
        // With the set as it is in force, the row is written again under 4.0.1, cells unchanged.
        const inForce = salesUserAsShipped();
        inForce.objects.crm_account!.allowExport = false;
        const kept = await rig.put(SALES_USER, { permissionSet: inForce, acknowledge: true }, ADMIN(), { package: CRM });
        expect(kept.response?.status, JSON.stringify(kept.response?.body)).toBe(200);
        expect(kept.response?.body?.data).toMatchObject({ outcome: 'saved', widened: [] });
        expect(kept.response?.body?.data?.extension).toMatchObject({ basedOn: '4.0.1', objects: { crm_account: { allowExport: false } } });
        // Kept twice: nothing to write.
        expect((await rig.put(SALES_USER, { permissionSet: inForce, acknowledge: true }, ADMIN(), { package: CRM })).response?.body?.data?.outcome).toBe('unchanged');

        // The position: an ordinary save of the same lists re-stamps the row; a second one changes nothing.
        const save = () => rig.dispatcher.handleSecurity(
            `/positions/${POSITION}/adjustment`, 'PUT', { addSets: [MEMBER_SET], removeSets: [SALES_USER] }, {}, ADMIN(),
        );
        const position = await save();
        expect(position.response?.status, JSON.stringify(position.response?.body)).toBe(200);
        expect(position.response?.body?.data).toMatchObject({ outcome: 'saved', extension: { basedOn: '4.0.1' } });
        expect((await save()).response?.body?.data?.outcome).toBe('unchanged');

        const after = (await rig.read()).response?.body?.data;
        expect(brief(after.findings)).toEqual(brief(first.findings));
        expect(after.findings.map((f: any) => f.basedOn)).toEqual(['4.0.1', '4.0.1', '4.0.1']);
    }, 120_000);

    it('[#41804] 「保持」 keeps a set whose stored cell now equals the app\'s, as stored; a dry run writes nothing; a set with no adjustment is refused', async () => {
        const rig = await boot();
        // CRM 4.0.1 stops exporting accounts for sales users: the customer's stored `allowExport: false` now equals the app's.
        const registry: any = rig.engine.registry;
        const manifest = JSON.parse(JSON.stringify(registry.getPackage(CRM).manifest));
        manifest.version = '4.0.1';
        manifest.permissions.find((p: any) => p.name === SALES_USER).objects.crm_account.allowExport = false;
        rig.engine.registerApp(manifest);
        const upgraded = (await rig.read()).response?.body?.data;
        expect(brief(upgraded.findings)).toContain(`equal_to_app permission_extension ${SALES_USER} objects.crm_account.allowExport `);

        const inForce = salesUserAsShipped();
        inForce.objects.crm_account!.allowExport = false;
        const rowsBefore = await rig.rows();
        // A dry run answers and writes nothing.
        const dry = await rig.put(SALES_USER, { permissionSet: inForce, acknowledge: true }, ADMIN(), { package: CRM, dryRun: 'true' });
        expect(dry.response?.status, JSON.stringify(dry.response?.body)).toBe(200);
        expect(dry.response?.body?.data).toMatchObject({ dryRun: true, outcome: 'saved' });
        expect(await rig.rows()).toEqual(rowsBefore);
        // Kept: the stored row is written again as it is, the equal cell included, under 4.0.1.
        const kept = await rig.put(SALES_USER, { permissionSet: inForce, acknowledge: true }, ADMIN(), { package: CRM });
        expect(kept.response?.status, JSON.stringify(kept.response?.body)).toBe(200);
        expect(kept.response?.body?.data).toMatchObject({ outcome: 'saved', widened: [] });
        expect(kept.response?.body?.data?.extension).toMatchObject({ basedOn: '4.0.1', objects: { crm_account: { allowExport: false } } });
        const set = (await rig.rows()).find((r: any) => r.name === SALES_USER);
        expect(set?.body).toMatchObject({ basedOn: '4.0.1', objects: { crm_account: { allowExport: false } } });
        expect((await rig.read()).response?.body?.data?.findings.find((f: any) => f.type === 'permission_extension'))
            .toMatchObject({ class: 'equal_to_app', basedOn: '4.0.1' });

        // A set the customer never adjusted has nothing to keep: refused, nothing written.
        const none = await rig.put('crm_member', { permissionSet: { objects: { crm_case: { allowRead: true } } }, acknowledge: true }, ADMIN(), { package: CRM });
        expect(none.response?.status, JSON.stringify(none.response?.body)).toBe(400);
        expect(none.response?.body?.error?.details?.fields?.[0]?.field).toBe('acknowledge');
    }, 120_000);

    it('refuses a caller without manage_metadata, a query parameter, another method and a deeper path', async () => {
        const rig = await boot();
        expect((await rig.read(DELEGATE())).response?.status).toBe(403);
        const query = await rig.read(ADMIN(), { package: CRM });
        expect(query.response?.status).toBe(400);
        expect(query.response?.body?.error?.code ?? query.response?.body?.code).toBe('VALIDATION_ERROR');
        expect((await rig.read(ADMIN(), {}, 'POST')).response?.status).toBe(400);
        expect((await rig.read(ADMIN(), {}, 'GET', '/access-adjustment-findings/crm')).response?.status).toBe(400);
    }, 120_000);
});

/**
 * A field cell is judged against the object as it is served: a field the
 * customer added to the CRM's account, and one another installed package added
 * to it, are the account's fields as the CRM's own are. The extension row and
 * the set's cells are written by the real save doors.
 */
describe('[ADR-0168 D2] a cell on a field added to an app\'s object is judged against the object as it is served', () => {
    const ADDON = 'com.example.scoring';
    const text = { type: 'text' };

    async function bootWithFields(fields: Record<string, Record<string, boolean>>) {
        const rig = await bootAdjustmentRig();
        rig.engine.registerApp({
            id: ADDON, name: 'scoring', version: '1.0.0', type: 'app', namespace: 'scoring',
            objectExtensions: [{ extend: 'crm_account', fields: { score: { ...text, label: 'Score' } } }],
        } as any);
        await rig.protocol.saveMetaItem({
            type: 'object_extension', name: 'crm_account', packageId: CRM_PAIR,
            item: { extend: 'crm_account', fields: { region__c: { ...text, label: 'Region' } } },
        });
        // An entry that names a field readable is confirmed by the administrator, as Setup asks.
        const saved = await rig.put(SALES_USER, { permissionSet: { ...salesUserAsShipped(), fields }, confirmWidening: true }, ADMIN(), { package: CRM });
        expect(saved.response?.status, JSON.stringify(saved.response?.body)).toBe(200);
        const read = async () => {
            const res = await rig.dispatcher.handleSecurity('/access-adjustment-findings', 'GET', undefined, {}, ADMIN());
            expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(200);
            return (res.response?.body?.data.findings as any[]).map((f) => [f.class, f.cell, f.value, f.appValue ?? null]);
        };
        /** The CRM installed again as `version`, its account's own fields as given. */
        const upgrade = (version: string, accountFields?: Record<string, unknown>) => {
            const manifest = JSON.parse(JSON.stringify(rig.engine.registry.getPackage(CRM)!.manifest));
            manifest.version = version;
            if (accountFields) manifest.objects.find((o: any) => o.name === 'crm_account').fields = accountFields;
            rig.engine.registerApp(manifest);
        };
        return { ...rig, read, upgrade };
    }

    it('a customer\'s field: a closed cell and a read-only one are in force and narrower than the app, before and after an upgrade that leaves the account alone', async () => {
        const rig = await bootWithFields({ 'crm_account.region__c': { readable: false, editable: false } });
        const closed = [
            ['in_force_narrower_than_app', 'fields.crm_account.region__c.editable', false, true],
            ['in_force_narrower_than_app', 'fields.crm_account.region__c.readable', false, true],
        ];
        expect(await rig.read()).toEqual(closed);
        rig.upgrade('4.1.0');
        expect(await rig.read()).toEqual(closed);

        const readOnly = await bootWithFields({ 'crm_account.region__c': { readable: true, editable: false } });
        const narrower = ['in_force_narrower_than_app', 'fields.crm_account.region__c.editable', false, true];
        expect(await readOnly.read()).toContainEqual(narrower);
        readOnly.upgrade('4.1.0');
        const after = await readOnly.read();
        expect(after).toContainEqual(narrower);
        expect(after.map(([cls]) => cls)).not.toContain('orphan_harmless');
    }, 120_000);

    it('another package\'s field and a column the platform adds: the same, also while that package is disabled', async () => {
        const rig = await bootWithFields({ 'crm_account.score': { readable: false, editable: false }, 'crm_account.created_by': { readable: false, editable: false } });
        const narrower = (field: string) => ['in_force_narrower_than_app', `fields.crm_account.${field}.readable`, false, true];
        expect(await rig.read()).toEqual(expect.arrayContaining([narrower('score'), narrower('created_by')]));
        expect(rig.engine.registry.disablePackage(ADDON)).toBeDefined();
        const disabled = await rig.read();
        expect(disabled).toEqual(expect.arrayContaining([narrower('score'), narrower('created_by')]));
        expect(disabled.map(([cls]) => cls)).not.toContain('orphan_harmless');
    }, 120_000);

    it('an app\'s nested plugin ships under the app: its position and permission set, adjusted through their doors, are judged as the app\'s own', async () => {
        const rig = await bootAdjustmentRig();
        const manifest = JSON.parse(JSON.stringify(rig.engine.registry.getPackage(CRM)!.manifest));
        rig.engine.registerApp({
            ...manifest,
            plugins: [{
                name: 'crm-territory',
                permissions: [{ name: 'crm_territory_user', label: 'Territory user', objects: { crm_account: { allowRead: true, allowEdit: true } } }],
                positions: [{ name: 'crm_territory_lead', label: 'Territory lead', permissionSets: [SALES_USER] }],
            }],
        });
        const set = await rig.put('crm_territory_user', { permissionSet: { objects: { crm_account: { allowRead: true, allowEdit: false } } } }, ADMIN(), { package: CRM });
        expect(set.response?.status, JSON.stringify(set.response?.body)).toBe(200);
        const position = await rig.dispatcher.handleSecurity('/positions/crm_territory_lead/adjustment', 'PUT', { addSets: [], removeSets: [SALES_USER] }, {}, ADMIN());
        expect(position.response?.status, JSON.stringify(position.response?.body)).toBe(200);
        const res = await rig.dispatcher.handleSecurity('/access-adjustment-findings', 'GET', undefined, {}, ADMIN());
        expect(brief(res.response?.body?.data.findings)).toEqual([
            'in_force_narrower_than_app permission_extension crm_territory_user objects.crm_account.allowEdit ',
            `in_force_narrower_than_app position_extension crm_territory_lead removeSets.${SALES_USER} `,
        ]);
    }, 120_000);

    it('CONTROL: a field neither the CRM nor anything beside it carries any more has no effect', async () => {
        const rig = await bootWithFields({ 'crm_account.name': { readable: false, editable: false } });
        expect((await rig.read()).map(([cls]) => cls)).toEqual(['in_force_narrower_than_app', 'in_force_narrower_than_app']);
        rig.upgrade('4.1.0', { title: { name: 'title', label: 'title', type: 'text' } });
        expect((await rig.read()).map(([cls, cell]) => [cls, cell])).toEqual([
            ['orphan_harmless', 'fields.crm_account.name.editable'],
            ['orphan_harmless', 'fields.crm_account.name.readable'],
        ]);
    }, 120_000);
});

describe('[ADR-0168 D2] collectAccessAdjustmentFindings', () => {
    it('a registry read that throws is thrown, never read as no adjustment', () => {
        const registry = { listItems: () => { throw new Error('store offline'); } };
        expect(() => collectAccessAdjustmentFindings(registry as any)).toThrow('store offline');
    });

    it('a recorded set for a position the customer does not adjust, or for an app without a position row, is not listed', () => {
        const permissionRow = { type: 'permission_extension', name: 'crm_sales_user', _packageId: `${CRM}.custom`, objects: {} };
        const registry = {
            listItems: (type: string) => (type === 'permission_extension' ? [permissionRow] : []),
            getPackage: () => ({ manifest: { id: CRM, version: '4.1.0' } }),
        };
        const answer = collectAccessAdjustmentFindings(registry as any, { vendorAddedSets: () => [{ position: POSITION, set: 'crm_quote_user' }] });
        expect(answer.findings.some((f) => f.class === 'vendor_added_set')).toBe(false);
        expect(answer.planOnlyVendorAddedSets).toBeUndefined();
    });

    it('no adjustment row: no finding, no app, nothing plan-only', () => {
        const registry = { listItems: () => [], getPackage: () => ({ manifest: { id: CRM, version: '4.0.0' } }) };
        expect(collectAccessAdjustmentFindings(registry as any)).toEqual({ findings: [], apps: [] });
    });
});
