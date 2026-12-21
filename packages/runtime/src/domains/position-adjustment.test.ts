// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.2] The position adjustment door,
 * `PUT /security/positions/:name/adjustment`, leaves one history row per
 * change, with the caller and the note.
 *
 * The business case: the CRM's sales rep position grants the sales set; the
 * customer's administrator adds the CRM member set to it, then takes the
 * sales set off, then restores the position as the app ships it. An auditor
 * reading the history sees three rows, each saying who and why, and the
 * restore's deletion is one of them. The rig is
 * `__fixtures__/permission-set-adjustment-rig.ts`.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import '@objectstack/metadata';
import {
    bootAdjustmentRig, useRigHome, dropRigHome, destroyRigs, ADMIN, CRM, CRM_PAIR, SALES_USER,
} from './__fixtures__/permission-set-adjustment-rig.js';
import type { HttpProtocolContext } from '../http-dispatcher.js';

beforeAll(useRigHome);
afterAll(dropRigHome);
afterEach(destroyRigs);

const POSITION = 'crm_sales_rep';
const TYPE = 'position_extension';
const MEMBER_SET = { name: 'crm_member', package: CRM };

/** The rig, with the position door and the position rows and history beside it. */
async function boot() {
    const rig = await bootAdjustmentRig();
    const sys = { isSystem: true };
    const put = (body: unknown, ctx: HttpProtocolContext = ADMIN()) =>
        rig.dispatcher.handleSecurity(`/positions/${POSITION}/adjustment`, 'PUT', body, {}, ctx);
    const rows = async () => ((await rig.engine.find('sys_metadata', { where: { type: TYPE }, context: sys })) ?? [])
        .map((r: any) => ({ state: r.state, package_id: r.package_id ?? null }));
    const history = async () => ((await rig.engine.find('sys_metadata_history', { where: { type: TYPE }, context: sys })) ?? [])
        .map((r: any) => ({
            version: r.version, operation_type: r.operation_type,
            recorded_by: r.recorded_by ?? null, change_note: r.change_note ?? null, package_id: r.package_id ?? null,
        }))
        .sort((a: any, b: any) => a.version - b.version);
    return { ...rig, put, rows, history };
}

describe('[ADR-0168 D3.2] each position adjustment leaves one history row with its actor and note', () => {
    it('save → save again → restore as the app ships it (row deleted): three rows, each with actor and note', async () => {
        const rig = await boot();

        const one = await rig.put({ addSets: [MEMBER_SET], note: 'reps read cases' }, ADMIN('usr_li'));
        expect(one.response?.status, JSON.stringify(one.response?.body)).toBe(200);
        expect(one.response?.body?.data?.outcome).toBe('saved');
        // One save, one row: active in one write, no draft beside it.
        expect(await rig.history()).toEqual([
            expect.objectContaining({ change_note: 'reps read cases', recorded_by: 'usr_li', package_id: CRM_PAIR }),
        ]);
        expect(await rig.rows()).toEqual([{ state: 'active', package_id: CRM_PAIR }]);

        const two = await rig.put({ addSets: [MEMBER_SET], removeSets: [SALES_USER], note: 'reps no longer sell' }, ADMIN('usr_wang'));
        expect(two.response?.status, JSON.stringify(two.response?.body)).toBe(200);
        const afterTwo = await rig.history();
        expect(afterTwo).toHaveLength(2);
        expect(afterTwo[1]).toMatchObject({ change_note: 'reps no longer sell', recorded_by: 'usr_wang' });

        // Restoring the app's position deletes the row; the deletion is a row of its actor and its note.
        const restored = await rig.put({ note: 'as the app ships it' }, ADMIN('usr_li'));
        expect(restored.response?.status, JSON.stringify(restored.response?.body)).toBe(200);
        expect(restored.response?.body?.data?.outcome).toBe('deleted');
        expect(await rig.rows()).toEqual([]);
        const afterRestore = await rig.history();
        expect(afterRestore).toHaveLength(3);
        expect(afterRestore[2]).toMatchObject({ operation_type: 'delete', change_note: 'as the app ships it', recorded_by: 'usr_li' });

        // Saved again and restored with no note: each row says what happened in a sentence.
        expect((await rig.put({ addSets: [MEMBER_SET] }, ADMIN('usr_li'))).response?.status).toBe(200);
        expect((await rig.history()).at(-1)).toMatchObject({ change_note: expect.stringContaining(`Position '${POSITION}' adjusted`), recorded_by: 'usr_li' });
        expect((await rig.put({}, ADMIN('usr_wang'))).response?.body?.data?.outcome).toBe('deleted');
        expect((await rig.history()).at(-1)).toMatchObject({
            operation_type: 'delete', change_note: `Position '${POSITION}' restored to the app's own.`, recorded_by: 'usr_wang',
        });
        expect(await rig.history()).toHaveLength(5);
    }, 120_000);

    it('a stale pin is refused 409 and writes no history row', async () => {
        const rig = await boot();
        const first = await rig.put({ addSets: [MEMBER_SET], note: 'reps read cases' });
        expect(first.response?.status, JSON.stringify(first.response?.body)).toBe(200);
        const stale = await rig.put({ addSets: [MEMBER_SET], removeSets: [SALES_USER], parentVersion: 'not-the-current-version', note: 'stale' });
        expect(stale.response?.status).toBe(409);
        expect(await rig.history()).toHaveLength(1);
    }, 60_000);
});

describe('[#41804] the clearing request removes the row of a position the app no longer ships', () => {
    it('an orphan row is deleted with its note and actor; with no row the 404 stands', async () => {
        const rig = await boot();
        const saved = await rig.put({ addSets: [MEMBER_SET], note: 'reps read cases' });
        expect(saved.response?.status, JSON.stringify(saved.response?.body)).toBe(200);
        // The app's next version no longer ships the position.
        const registry: any = rig.engine.registry;
        const upgraded = { ...registry.getPackage(CRM).manifest, version: '4.1.0', positions: [] };
        rig.engine.registerApp(upgraded);

        // Anything but the clearing request still finds no position.
        expect((await rig.put({ addSets: [MEMBER_SET] })).response?.status).toBe(404);
        expect(await rig.rows()).toEqual([{ state: 'active', package_id: CRM_PAIR }]);

        const cleared = await rig.put({ note: 'the app dropped the position' }, ADMIN('usr_li'));
        expect(cleared.response?.status, JSON.stringify(cleared.response?.body)).toBe(200);
        expect(cleared.response?.body?.data).toMatchObject({ outcome: 'deleted', customizationPackage: CRM_PAIR, extension: null });
        expect(await rig.rows()).toEqual([]);
        expect((await rig.history()).at(-1)).toMatchObject({
            operation_type: 'delete', change_note: 'the app dropped the position', recorded_by: 'usr_li',
        });

        // Nothing stored under the name any more: the 404 stands.
        expect((await rig.put({})).response?.status).toBe(404);
    }, 120_000);
});
