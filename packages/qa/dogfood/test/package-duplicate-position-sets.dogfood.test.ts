// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44489] A duplicated package's positions name the copy's permission sets, on
 * the real composition and through the HTTP doors: a person who holds the
 * copied position gets what the copied set grants, a change to the copy's set
 * reaches them, and a change to the original's set does not.
 *
 * Also the neighbours of that rule: a set whose name a duplicate keeps goes on
 * naming the sets it named, two names that would become one refuse that one position, what
 * names a set the duplicate could not copy is not copied either, and
 * an import under another namespace rewrites the sets of both positions.
 *
 * Each case makes its own packages, so none depends on another's.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import crmStack from '@objectstack/example-crm';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const CASE_LIMIT = 60_000;
const SYSTEM = { isSystem: true, positions: [], permissions: [] };
const READ = { allowRead: true, readScope: 'org' };

describe('duplicating a package with positions', () => {
    let stack: VerifyStack;
    let admin: string;
    let engine: any;
    let storageDir: string;

    beforeAll(async () => {
        storageDir = mkdtempSync(join(tmpdir(), 'dogfood-position-sets-'));
        stack = await bootStack(crmStack as never, {
            extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir })],
        });
        admin = await stack.signIn();
        engine = await stack.kernel.getServiceAsync('objectql');
        // Another package, whose set and object the packages below name.
        await packageWith('dps_other', { dps_other_viewer: {} }, {});
    }, 180_000);

    afterAll(async () => {
        await stack?.stop();
        if (storageDir) rmSync(storageDir, { recursive: true, force: true });
    }, 60_000);

    const send = async (token: string, method: string, path: string, body?: unknown): Promise<any> => {
        const res = await stack.apiAs(token, method, path, body as never);
        return { status: res.status, body: await res.json() };
    };
    const ok = async (method: string, path: string, body?: unknown): Promise<any> => {
        const answered = await send(admin, method, path, body);
        expect(answered.status, `${method} ${path}: ${JSON.stringify(answered.body)}`).toBeLessThan(300);
        return answered.body.data ?? answered.body;
    };
    const idOf = (ns: string) => `com.dogfood.${ns.replace(/_/g, '-')}`;
    const saveSet = (ns: string, name: string, objects: Record<string, unknown>) =>
        ok('PUT', `/meta/permission/${name}?package=${idOf(ns)}`, { name, label: name, objects });
    const setsOf = async (ns: string, position: string) =>
        (await ok('GET', `/meta/position/${position}?package=${idOf(ns)}`)).item.permissionSets;

    /** A writable package with one object, the sets and the positions named. */
    async function packageWith(ns: string, sets: Record<string, Record<string, unknown>>, positions: Record<string, string[]>): Promise<string> {
        const id = idOf(ns);
        await ok('POST', '/packages', { id, name: 'Desk', namespace: ns, version: '1.0.0', type: 'app' });
        await ok('PUT', `/meta/object/${ns}_ticket?package=${id}`, {
            name: `${ns}_ticket`, label: 'Ticket', sharingModel: 'private',
            fields: { subject: { type: 'text', label: 'Subject' } },
        });
        for (const [name, objects] of Object.entries(sets)) await saveSet(ns, name, objects);
        for (const [name, permissionSets] of Object.entries(positions)) {
            await ok('PUT', `/meta/position/${name}?package=${id}`, { name, label: name, permissionSets });
        }
        return id;
    }
    const duplicate = (source: string, ns: string) =>
        ok('POST', `/packages/${source}/duplicate`, { targetPackageId: idOf(ns), targetNamespace: ns });

    it('a copied position names the copied set, and its holder gets what that set grants', async () => {
        const source = await packageWith(
            'dps_a',
            { dps_a_set: { dps_a_ticket: READ } },
            { dps_a_lead: ['dps_a_set', 'member_default', 'dps_other_viewer'] },
        );
        const answer = await duplicate(source, 'dps_b');
        expect(answer, JSON.stringify(answer)).toMatchObject({ success: true, failedCount: 0, failed: [] });
        expect(answer.copied).toContainEqual({ type: 'position', name: 'dps_b_lead' });
        expect(await setsOf('dps_b', 'dps_b_lead')).toEqual(['dps_b_set', 'member_default', 'dps_other_viewer']);
        expect(await setsOf('dps_a', 'dps_a_lead'), 'the original is as it was').toEqual(['dps_a_set', 'member_default', 'dps_other_viewer']);

        const email = 'dps.holder@example.com';
        const holder = await stack.signUp(email);
        const reads = async (object: string) => (await send(holder, 'GET', `/data/${object}`)).status;
        expect(await reads('dps_b_ticket'), 'CONTROL: not before the position is held').toBe(403);
        const [user] = await engine.find('sys_user', { where: { email }, limit: 1, context: SYSTEM });
        await engine.insert('sys_user_position', { id: 'usp_dps_holder', user_id: user.id, position: 'dps_b_lead' }, { context: SYSTEM });
        expect(await reads('dps_b_ticket')).toBe(200);
        expect(await reads('dps_a_ticket'), 'the original set is not theirs').toBe(403);

        // The same grant, added to the original's set and then to the copy's.
        await saveSet('dps_a', 'dps_a_set', { dps_a_ticket: READ, dps_other_ticket: READ });
        expect(await reads('dps_other_ticket'), 'a change to the original\'s set').toBe(403);
        await saveSet('dps_b', 'dps_b_set', { dps_b_ticket: READ, dps_other_ticket: READ });
        expect(await reads('dps_other_ticket'), 'a change to the copy\'s set').toBe(200);
    }, CASE_LIMIT);

    it('a set whose name the duplicate keeps goes on naming the sets it named', async () => {
        const source = await packageWith('dps_c', { dps_c_set: {} }, {});
        await ok('PUT', `/meta/permission/desk_delegate_c?package=${source}`, {
            name: 'desk_delegate_c', label: 'Delegate', objects: {},
            adminScope: { businessUnit: 'emea', assignablePermissionSets: ['dps_c_set', 'member_default'] },
        });
        const answer = await duplicate(source, 'dps_d');
        expect(answer, JSON.stringify(answer)).toMatchObject({ success: true, failed: [] });
        expect(answer.copied).toEqual(expect.arrayContaining([
            { type: 'permission', name: 'dps_d_set' }, { type: 'permission', name: 'desk_delegate_c' },
        ]));
        const kept = (await ok('GET', `/meta/permission/desk_delegate_c?package=${idOf('dps_d')}`)).item;
        expect(kept.adminScope.assignablePermissionSets).toEqual(['dps_c_set', 'member_default']);
    }, CASE_LIMIT);

    it('two sets that would become one refuse that position alone', async () => {
        const source = await packageWith('dps_e', { dps_e_set: {} }, { dps_e_lead: ['dps_e_set'], dps_e_both: ['dps_e_set', 'dps_f_set'] });
        const answer = await duplicate(source, 'dps_f');
        expect(answer).toMatchObject({ success: false, failedCount: 1 });
        expect(answer.failed).toEqual([expect.objectContaining({ type: 'position', name: 'dps_e_both' })]);
        expect(await setsOf('dps_f', 'dps_f_lead')).toEqual(['dps_f_set']);
    }, CASE_LIMIT);

    it('what names a set the duplicate could not copy is taken back, and nothing else is', async () => {
        const source = await packageWith('dps_i', { dps_i_free: {} }, { dps_i_plain: ['dps_i_free', 'member_default'], dps_i_guest: ['dps_j_set'] });
        const saveDelegate = (name: string, assignablePermissionSets: string[]) => ok('PUT', `/meta/permission/${name}?package=${source}`, {
            name, label: name, objects: {}, adminScope: { businessUnit: 'emea', assignablePermissionSets },
        });
        const savePosition = (name: string, set: string) => ok('PUT', `/meta/position/${name}?package=${source}`, { name, label: name, permissionSets: [set] });
        // This set is refused: two names of its allowlist would become one.
        await saveDelegate('dps_i_set', ['dps_i_free', 'dps_j_free']);
        await savePosition('dps_i_lead', 'dps_i_set');
        // A set that lets a delegate hand that one out goes with it, and so does the position that names this set.
        await saveDelegate('dps_i_delegate', ['dps_i_set']);
        await savePosition('dps_i_chief', 'dps_i_delegate');

        const answer = await duplicate(source, 'dps_j');
        expect(answer.failed.map((f: any) => `${f.type}/${f.name}`).sort()).toEqual([
            'permission/dps_i_delegate', 'permission/dps_i_set', 'position/dps_i_chief', 'position/dps_i_lead',
        ]);
        const why = (name: string) => answer.failed.find((f: any) => f.name === name).error;
        expect(why('dps_i_lead')).toContain("names permission set 'dps_j_set' at `permissionSets[0]`");
        expect(why('dps_i_lead')).toContain('fix that permission set, then copy again');
        expect(why('dps_i_chief')).toContain("the copy of permission set 'dps_i_delegate' was withdrawn");
        for (const name of ['dps_j_lead', 'dps_j_chief']) {
            expect((await send(admin, 'GET', `/meta/position/${name}?package=${idOf('dps_j')}`)).status, name).toBe(404);
        }
        expect(await setsOf('dps_j', 'dps_j_plain')).toEqual(['dps_j_free', 'member_default']);
        expect(await setsOf('dps_j', 'dps_j_guest'), 'the source named that set itself').toEqual(['dps_j_set']);
    }, CASE_LIMIT);

    it('an import under another namespace rewrites the sets of every position', async () => {
        const id = idOf('dps_g');
        const answer = await ok('POST', '/marketplace/install-local', {
            manifest: {
                id, name: 'Desk', namespace: 'dps_g', version: '1.0.0', type: 'app', installModes: ['managed', 'unmanaged'],
                permissions: [{ name: 'dps_g_set', label: 'Set', objects: {} }],
                positions: ['dps_g_lead', 'desk_lead_g'].map((name) => ({ name, label: name, permissionSets: ['dps_g_set', 'member_default', 'dps_other_viewer'] })),
            },
            installMode: 'unmanaged', targetNamespace: 'dps_h',
        });
        for (const name of ['dps_h_lead', 'desk_lead_g']) {
            const read = await ok('GET', `/meta/position/${name}?package=${encodeURIComponent(answer.targetPackageId)}`);
            expect(read.item.permissionSets, name).toEqual(['dps_h_set', 'member_default', 'dps_other_viewer']);
        }
    }, CASE_LIMIT);
});
