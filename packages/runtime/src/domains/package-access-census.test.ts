// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 R8, S30 / S46] The package access census door,
 * `GET /security/package-access-census?package=ID`: what the Disable and
 * Delete confirmations list before a package goes.
 *
 * The business case: the CRM's administrator tightened the sales user set (no
 * export of accounts), took the sales set off the sales rep position and
 * added the member set and Showcase's manager set to it. Disabling the CRM's
 * pair returns every cell to the CRM's value: two tightenings stop applying
 * (access widens back) and two widenings are taken back. A customer position
 * also names Showcase's manager set: once Showcase is uninstalled, that and
 * the CRM pair's added set grant nothing. The rig is
 * `__fixtures__/permission-set-adjustment-rig.ts`: a real engine, protocol
 * and dispatcher, the rows written by the real adjustment doors.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import '@objectstack/metadata';
import {
    bootAdjustmentRig, useRigHome, dropRigHome, destroyRigs, ADMIN, DELEGATE, CRM, CRM_PAIR, SALES_USER, SHOWCASE, SHOWCASE_PAIR,
    salesUserAsShipped,
} from './__fixtures__/permission-set-adjustment-rig.js';
import type { HttpProtocolContext } from '../http-dispatcher.js';
import { collectPackageAccessCensus } from './package-access-census.js';

beforeAll(useRigHome);
afterAll(dropRigHome);
afterEach(destroyRigs);

const POSITION = 'crm_sales_rep';
const ORG_CUSTOMIZATION = 'com.objectstack.organization-customization';

/** The rig with the CRM pair's adjustments stored through their doors, and a customer position naming a Showcase set. */
async function boot() {
    const rig = await bootAdjustmentRig();
    const position = await rig.dispatcher.handleSecurity(
        `/positions/${POSITION}/adjustment`, 'PUT',
        { addSets: [{ name: 'crm_member', package: CRM }, { name: 'showcase_manager', package: SHOWCASE }], removeSets: [SALES_USER] },
        {}, ADMIN(),
    );
    expect(position.response?.status, JSON.stringify(position.response?.body)).toBe(200);
    const content = salesUserAsShipped();
    content.objects.crm_account!.allowExport = false;
    const set = await rig.put(SALES_USER, { permissionSet: content }, ADMIN(), { package: CRM });
    expect(set.response?.status, JSON.stringify(set.response?.body)).toBe(200);
    // A position the customer authored (S30), naming Showcase's set by its bare name.
    rig.engine.registry.registerItem(
        'position',
        { name: 'position_key_account_manager', label: '大客户经理', permissionSets: [SALES_USER, 'showcase_manager'], _packageId: ORG_CUSTOMIZATION },
        'name', ORG_CUSTOMIZATION,
    );

    const census = (pkg: unknown, ctx: HttpProtocolContext = ADMIN(), extra: Record<string, unknown> = {}, method = 'GET', path = '/package-access-census') =>
        rig.dispatcher.handleSecurity(path, method, undefined, pkg === undefined ? extra : { package: pkg, ...extra }, ctx);
    return { ...rig, census };
}

const brief = (adjustments: any[]) => adjustments.map((a) => [a.direction, a.type, a.name, a.cell].join(' '));

describe('[ADR-0168 R8] the package access census door', () => {
    it('S46: a pair lists each adjusted cell in force with its direction, tightenings first, labelled, and writes nothing', async () => {
        const rig = await boot();
        const before = await rig.rows();
        const res = await rig.census(CRM_PAIR);
        expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(200);
        const data = res.response?.body?.data;
        expect(data).toMatchObject({ package: CRM_PAIR, kind: 'pair', app: CRM, appLabel: 'crm' });
        expect(data.packageDisabled).toBeUndefined();
        expect(brief(data.adjustments)).toEqual([
            `tightening permission_extension ${SALES_USER} objects.crm_account.allowExport`,
            `tightening position_extension ${POSITION} removeSets.${SALES_USER}`,
            `widening position_extension ${POSITION} addSets.crm_member`,
            `widening position_extension ${POSITION} addSets.showcase_manager`,
        ]);
        expect(data.adjustments[0]).toEqual({
            direction: 'tightening', type: 'permission_extension', name: SALES_USER, label: 'CRM Sales User',
            cell: 'objects.crm_account.allowExport', object: 'crm_account', objectLabel: 'crm_account', value: false, appValue: true,
        });
        expect(data.adjustments[1]).toMatchObject({ label: 'Sales Rep', set: SALES_USER, setLabel: 'CRM Sales User' });
        expect(data.counts).toEqual({ tightenings: 2, widenings: 2, otherAdjustments: 0, customFields: 0 });
        expect(await rig.rows()).toEqual(before);
    }, 120_000);

    it('a cell on a field another layer carries is listed in force; one on a field the pair itself adds goes with the field and is counted beside the rest', async () => {
        const rig = await bootAdjustmentRig();
        rig.engine.registerApp({
            id: 'com.example.scoring', name: 'scoring', version: '1.0.0', type: 'app', namespace: 'scoring',
            objectExtensions: [{ extend: 'crm_account', fields: { score: { type: 'text', label: 'Score' } } }],
        } as any);
        await rig.protocol.saveMetaItem({
            type: 'object_extension', name: 'crm_account', packageId: CRM_PAIR,
            item: { extend: 'crm_account', fields: { region__c: { type: 'text', label: 'Region' } } },
        });
        const closed = { readable: false, editable: false };
        const fields = { 'crm_account.name': closed, 'crm_account.score': closed, 'crm_account.region__c': closed };
        const set = await rig.put(SALES_USER, { permissionSet: { ...salesUserAsShipped(), fields } }, ADMIN(), { package: CRM });
        expect(set.response?.status, JSON.stringify(set.response?.body)).toBe(200);

        const res = await rig.dispatcher.handleSecurity('/package-access-census', 'GET', undefined, { package: CRM_PAIR }, ADMIN());
        expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(200);
        const data = res.response?.body?.data;
        expect(brief(data.adjustments).sort()).toEqual(['name', 'score'].flatMap((field) => ['editable', 'readable']
            .map((cell) => `tightening permission_extension ${SALES_USER} fields.crm_account.${field}.${cell}`)));
        expect(data.counts).toEqual({ tightenings: 4, widenings: 0, otherAdjustments: 2, customFields: 1 });
    }, 120_000);

    it('[#44913] a cell on an object the pair itself created goes with the object and is counted; every cell on an app object is listed, also where the pair extends it', async () => {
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
        // Another package adds a field to the pair's object: the object, and the cell on that field, still go with the pair.
        rig.engine.registerApp({
            id: 'com.example.scoring', name: 'scoring', version: '1.0.0', type: 'app', namespace: 'scoring',
            objectExtensions: [{ extend: VISIT, fields: { score: text('Score') } }],
        } as any);
        const closed = { readable: false, editable: false };
        const content = salesUserAsShipped();
        content.objects.crm_account!.allowExport = false;
        content.objects.crm_account!.allowDelete = true;
        content.objects[VISIT] = { allowRead: true, allowCreate: true };
        const fields = { 'crm_account.name': closed, 'crm_account.region__c': closed, [`${VISIT}.note`]: closed, [`${VISIT}.score`]: closed };
        const set = await rig.put(SALES_USER, { permissionSet: { ...content, fields }, confirmWidening: true }, ADMIN(), { package: CRM });
        expect(set.response?.status, JSON.stringify(set.response?.body)).toBe(200);

        const res = await rig.dispatcher.handleSecurity('/package-access-census', 'GET', undefined, { package: CRM_PAIR }, ADMIN());
        const data = res.response?.body?.data;
        expect(brief(data.adjustments)).toEqual([
            `tightening permission_extension ${SALES_USER} fields.crm_account.name.editable`,
            `tightening permission_extension ${SALES_USER} fields.crm_account.name.readable`,
            `tightening permission_extension ${SALES_USER} objects.crm_account.allowExport`,
            `widening permission_extension ${SALES_USER} objects.crm_account.allowDelete`,
        ]);
        // The visit object's two cells and its two closed fields (not editable without edit on the object, so one cell each), and the two of the field the pair adds to accounts.
        expect(data.counts).toEqual({ tightenings: 3, widenings: 1, otherAdjustments: 6, customFields: 1 });
    }, 120_000);

    it('S30: Showcase and its pair list every place outside them that names a Showcase set, by position label', async () => {
        const rig = await boot();
        for (const pkg of [SHOWCASE, SHOWCASE_PAIR]) {
            const res = await rig.census(pkg);
            expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(200);
            const data = res.response?.body?.data;
            expect(data.app).toBe(SHOWCASE);
            expect(data.references).toEqual([
                { via: 'position_extension', position: POSITION, positionLabel: 'Sales Rep', package: CRM_PAIR, set: 'showcase_manager', setLabel: 'Manager' },
                { via: 'position', position: 'position_key_account_manager', positionLabel: '大客户经理', package: ORG_CUSTOMIZATION, set: 'showcase_manager', setLabel: 'Manager' },
            ]);
            // Showcase's pair holds no adjustment.
            expect(data.adjustments).toEqual([]);
        }
        // The CRM's own sets are named only from inside the CRM and its pair, and by the customer position's bare name.
        const crm = (await rig.census(CRM)).response?.body?.data;
        expect(crm.kind).toBe('package');
        expect(crm.adjustments).toEqual([]);
        expect(crm.references.map((r: any) => `${r.via} ${r.position} ${r.set}`)).toEqual([`position position_key_account_manager ${SALES_USER}`]);
    }, 120_000);

    it('a disabled pair lists nothing in force and says so, rather than "no adjustment"', async () => {
        const rig = await boot();
        // The registry switch the disable door turns (`PATCH /packages/:id/disable`).
        expect(rig.engine.registry.disablePackage(CRM_PAIR)).toBeDefined();
        const data = (await rig.census(CRM_PAIR)).response?.body?.data;
        expect(data.packageDisabled).toBe(true);
        expect(data.adjustments).toEqual([]);
        expect(data.counts.tightenings).toBe(0);
    }, 120_000);

    it('refuses a caller without manage_metadata, no package, an unknown package, another query parameter, another method and a deeper path', async () => {
        const rig = await boot();
        expect((await rig.census(CRM_PAIR, DELEGATE())).response?.status).toBe(403);
        const none = await rig.census(undefined);
        expect(none.response?.status).toBe(400);
        expect(none.response?.body?.error?.code ?? none.response?.body?.code).toBe('VALIDATION_ERROR');
        expect((await rig.census('com.example.nowhere')).response?.status).toBe(404);
        expect((await rig.census(CRM_PAIR, ADMIN(), { limit: 5 })).response?.status).toBe(400);
        expect((await rig.census(CRM_PAIR, ADMIN(), {}, 'POST')).response?.status).toBe(400);
        expect((await rig.census(CRM_PAIR, ADMIN(), {}, 'GET', '/package-access-census/x')).response?.status).toBe(400);
    }, 120_000);
});

describe('[ADR-0168 R8] collectPackageAccessCensus', () => {
    const manifest = { id: CRM, name: 'CRM', version: '4.0.0', type: 'app', namespace: 'crm' };

    it('a registry read that throws is thrown, never read as no adjustment', () => {
        const registry = { getPackage: () => ({ manifest }), listItems: () => { throw new Error('store offline'); } };
        expect(() => collectPackageAccessCensus(registry as any, CRM_PAIR)).toThrow('store offline');
    });

    it('a package not installed answers undefined', () => {
        expect(collectPackageAccessCensus({ getPackage: () => undefined, listItems: () => [] } as any, CRM_PAIR)).toBeUndefined();
    });

    it('a bare name another installed package also holds is not listed; a name bound to another package is not this app\'s', () => {
        const registry = {
            getPackage: (id: string) => (id === CRM || id === 'com.other' ? { manifest: { ...manifest, id } } : undefined),
            listItems: (type: string) => {
                if (type === 'permission') {
                    return [
                        { name: 'shared_set', _packageId: CRM }, { name: 'shared_set', _packageId: 'com.other' },
                        { name: 'only_crm', _packageId: CRM },
                    ];
                }
                if (type === 'position') {
                    return [{ name: 'p1', permissionSets: ['shared_set', 'only_crm'], _packageId: ORG_CUSTOMIZATION }];
                }
                if (type === 'position_extension') {
                    return [{ name: 'p2', addSets: [{ name: 'only_crm', package: 'com.other' }, { name: 'shared_set', package: CRM }], _packageId: 'com.other.custom' }];
                }
                return [];
            },
        };
        const answer = collectPackageAccessCensus(registry as any, CRM)!;
        expect(answer.references.map((r) => `${r.via} ${r.position} ${r.set}`)).toEqual([
            'position p1 only_crm',
            'position_extension p2 shared_set',
        ]);
    });

    it('counts the fields a pair adds through its object extensions', () => {
        const registry = {
            getPackage: () => ({ manifest }),
            listItems: () => [],
            getObjectExtensionsOf: (id: string) => (id === CRM_PAIR ? [{ extend: 'crm_account', fields: { a__c: {}, b__c: {} } }] : []),
        };
        expect(collectPackageAccessCensus(registry as any, CRM_PAIR)!.counts).toEqual({ tightenings: 0, widenings: 0, otherAdjustments: 0, customFields: 2 });
    });
});
