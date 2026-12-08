// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0126 §3 regime C, as ADR-0131 D6 amends it] The security catalog's
// activation door on a REAL booted showcase:
// `POST /api/v1/security/_activation/:type/:name`, body `{ enabled: boolean }` (`enabled` required).
//
// What only a boot can measure, and so what this file is for:
//
//   - the door is MOUNTED on the wire and reachable — the rest of `/security`
//     is the REST server's, and a dispatcher arm nothing routes to is the
//     defect class the live-mount parity gate exists for;
//   - the name is checked against the catalog the security plugin really binds
//     (a declared position, a declared permission set, a name nobody declares);
//   - the write goes through the engine, so the last-admin guard's ledger hook
//     really judges switching `admin_full_access` off: refused when no
//     administrator would be left, and refused when no PLATFORM administrator
//     would be left even with the organization owner standing (#33082);
//   - the resolver over the booted engine stops granting through a position
//     the door switched off, for a holder of that position;
//   - a position and a permission set saved through the metadata door — no
//     package ships them — switch the same way (#22621 → A): the real ledger
//     object accepts their package-less row, which the test doubles cannot
//     measure because they enforce no field contract.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { resolveUserAuthzGrants, securityCatalogReaderOf } from '@objectstack/core';
import { type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';

const LEDGER = 'sys_metadata_activation';
/** Infrastructure rows, not tenant data — the store's own posture. */
const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] };

/** A showcase position (`src/security/positions.ts`) and the set it names. */
const POSITION = 'showcase_auditor';
const POSITION_SET = 'showcase_auditor';
/** A second showcase position, held by this file's own holder for the resolver leg. */
const HELD_POSITION = 'showcase_exec';
const HELD_POSITION_SET = 'showcase_executive';
const HOLDER_EMAIL = 'exec.holder@example.com';
/**
 * A position and a permission set saved through the metadata door, so no
 * package ships either: the environment-authored items the door switches as
 * well as packaged ones (#22621 → A), held by a holder of their own.
 */
const ENV_POSITION = 'door_env_position';
const ENV_SET = 'door_env_set';
const ENV_HOLDER_EMAIL = 'env.holder@example.com';

interface Engine {
    find(object: string, options?: unknown): Promise<Array<Record<string, unknown>>>;
    insert(object: string, data: Record<string, unknown>, options?: unknown): Promise<unknown>;
    update(object: string, data: Record<string, unknown>, options?: unknown): Promise<unknown>;
}

/**
 * [C8 stage 8b] The organization a `single` session is active in: the Default
 * Organization, which an organization-less system insert of a grant or a
 * position is now stamped with (ADR-0131 D9). Resolving with no organization
 * would read the global arm only, which no fresh `single` install writes any more.
 */
const sessionOrgOf = async (s: VerifyStack): Promise<string | undefined> =>
    (await (await s.kernel.getServiceAsync<{ defaultOrgId(): Promise<string | null> }>('tenancy')).defaultOrgId()) ?? undefined;

describe('the catalog activation door, on a booted showcase', () => {
    let stack: VerifyStack;
    let token: string;
    let ql: Engine;

    const flip = (type: string, name: string, body: unknown) =>
        stack.apiAs(token, 'POST', `/security/_activation/${type}/${name}`, body);
    const rowsOf = (type: string, name: string) =>
        ql.find(LEDGER, { where: { metadata_type: type, name }, context: SYSTEM_CTX });

    beforeAll(async () => {
        stack = await bootShowcase();
        token = await stack.signIn();
        ql = (await stack.kernel.getServiceAsync('objectql')) as unknown as Engine;
    }, 120_000);

    afterAll(async () => {
        await stack?.stop();
    });

    it('a declared position switches off: 200, one deployment-level row', async () => {
        const res = await flip('position', POSITION, { enabled: false });
        const text = await res.clone().text();

        expect(res.status, `answered ${res.status}: ${text}`).toBe(200);
        expect(JSON.parse(text).data).toEqual({ type: 'position', name: POSITION, enabled: false });
        const rows = await rowsOf('position', POSITION);
        expect(rows).toHaveLength(1);
        // SQLite/libsql round-trip booleans as 0/1 — either spelling is "off".
        expect(rows[0].active === false || rows[0].active === 0).toBe(true);
    });

    it('the resolver over the booted engine stops granting through a switched-off position, and grants again once it is back on', async () => {
        // Its own holder, so the leg depends on nothing a boot seeds later: a
        // signed-up member, assigned the `showcase_exec` position by a system write, which
        // under `single` takes the Default Organization (C8 stage 8b).
        await stack.signUp(HOLDER_EMAIL);
        const [user] = await ql.find('sys_user', { where: { email: HOLDER_EMAIL }, limit: 1, context: SYSTEM_CTX });
        expect(user?.id, `no sys_user row for ${HOLDER_EMAIL}`).toBeTruthy();
        const holder = String(user.id);
        await ql.insert(
            'sys_user_position',
            { id: 'usp_catalog_activation_exec', user_id: holder, position: HELD_POSITION },
            { context: SYSTEM_CTX },
        );

        // CONTROL: before the flip the position grants its set — without it the
        // two assertions below would pass on a holder that was never granted.
        const before = await resolveUserAuthzGrants(ql as never, holder, { tenantId: await sessionOrgOf(stack) });
        expect(before.positions).toContain(HELD_POSITION);
        expect(before.permissions).toContain(HELD_POSITION_SET);

        const offRes = await flip('position', HELD_POSITION, { enabled: false });
        expect(offRes.status, await offRes.clone().text()).toBe(200);
        const off = await resolveUserAuthzGrants(ql as never, holder, { tenantId: await sessionOrgOf(stack) });
        expect(off.positions).not.toContain(HELD_POSITION);
        expect(off.permissions).not.toContain(HELD_POSITION_SET);

        const onRes = await flip('position', HELD_POSITION, { enabled: true });
        expect(onRes.status, await onRes.clone().text()).toBe(200);
        expect(await rowsOf('position', HELD_POSITION)).toHaveLength(1);
        const on = await resolveUserAuthzGrants(ql as never, holder, { tenantId: await sessionOrgOf(stack) });
        expect(on.positions).toContain(HELD_POSITION);
        expect(on.permissions).toContain(HELD_POSITION_SET);
    });

    it('a declared permission set switches off and back on', async () => {
        const off = await flip('permission', POSITION_SET, { enabled: false });
        expect(off.status, await off.clone().text()).toBe(200);
        const on = await flip('permission', POSITION_SET, { enabled: true });
        expect(on.status, await on.clone().text()).toBe(200);
        const rows = await rowsOf('permission', POSITION_SET);
        expect(rows).toHaveLength(1);
        expect(rows[0].active === true || rows[0].active === 1).toBe(true);
    });

    // [ADR-0135 D5.2, #33082] The last-administrator guard refuses a ledger
    // switch-off of `admin_full_access` when it would leave nobody who can sign
    // in as an administrator, AND when it would leave no platform administrator,
    // the only population that can switch the set back on (that needs
    // `manage_metadata`). Standing here is the seeded admin's
    // `admin_full_access` grant (the `single` posture declares no owner email)
    // plus the default organization's owner membership, which the same admin
    // holds. So the pair: with the owner membership demoted nobody is left and
    // the switch-off is refused; with it standing the owner can sign in but
    // could not switch the set back on, so the switch-off is refused too (it
    // landed before #33082, and the deployment was stuck). Every change is
    // undone in `finally`, so a failed assertion leaves the shared boot as it
    // found it.
    it('switching `admin_full_access` off with no administrator left standing is refused 403, and no row lands', async () => {
        const owners = await ql.find('sys_member', { where: { role: 'owner' }, context: SYSTEM_CTX });
        // Anti-vacuity: the boot really has an owner to demote.
        expect(owners.length, 'no owner membership on this boot').toBeGreaterThan(0);
        try {
            for (const m of owners) await ql.update('sys_member', { id: m.id, role: 'member' }, { context: SYSTEM_CTX });

            const res = await flip('permission', 'admin_full_access', { enabled: false });
            const body = await res.json() as { error?: { code?: string } };

            expect(res.status).toBe(403);
            expect(body.error?.code).toBe('PERMISSION_DENIED');
            expect(await rowsOf('permission', 'admin_full_access')).toEqual([]);
        } finally {
            for (const m of owners) await ql.update('sys_member', { id: m.id, role: 'owner' }, { context: SYSTEM_CTX });
        }
    });

    it('#33082: switching `admin_full_access` off with the organization owner still standing is refused 403 too, and no row lands', async () => {
        const owners = await ql.find('sys_member', { where: { role: 'owner' }, context: SYSTEM_CTX });
        // Anti-vacuity: the owner the old CONTROL relied on is really standing.
        expect(owners.length, 'no owner membership on this boot').toBeGreaterThan(0);
        try {
            const res = await flip('permission', 'admin_full_access', { enabled: false });
            const body = await res.json() as { error?: { code?: string; message?: string } };

            expect(res.status).toBe(403);
            expect(body.error?.code).toBe('PERMISSION_DENIED');
            expect(body.error?.message ?? '').toContain('last platform administrator');
            expect(await rowsOf('permission', 'admin_full_access')).toEqual([]);
        } finally {
            // Nothing should have landed; undo through the engine if it did, so
            // a failed assertion leaves the shared boot as it found it.
            for (const row of await rowsOf('permission', 'admin_full_access')) {
                await ql.update(LEDGER, { id: row.id, active: true }, { context: SYSTEM_CTX });
            }
        }
    });

    // [#22621 → A] An item the environment authored has no package, and the
    // ledger row the door writes for it says so: `package_id` is empty, never a
    // placeholder a reader could take for a package. The row is honoured all
    // the same, because the resolver keys it by type and name only.
    it('an environment-authored position and permission set switch off and back on, and the resolver honours both', async () => {
        // [#38174] A package-less item is a legacy loose row (no door creates
        // one, ADR-0070 D1): each is seeded directly, then saved in place
        // through the door, which stays open.
        const now = new Date().toISOString();
        for (const [type, name, body] of [
            ['permission', ENV_SET, { name: ENV_SET, label: 'Saved in the environment', objects: {} }],
            ['position', ENV_POSITION, { name: ENV_POSITION, label: 'Saved in the environment', permissionSets: [ENV_SET] }],
        ] as const) {
            await ql.insert('sys_metadata', {
                type, name, package_id: null, scope: 'platform',
                state: 'active', version: 1, checksum: null, created_at: now, updated_at: now,
                metadata: JSON.stringify(body),
            }, { context: SYSTEM_CTX });
        }
        const savedSet = await stack.apiAs(token, 'PUT', `/meta/permission/${ENV_SET}`, {
            name: ENV_SET, label: 'Saved in the environment', objects: {},
        });
        expect(savedSet.status, await savedSet.clone().text()).toBe(200);
        const savedPosition = await stack.apiAs(token, 'PUT', `/meta/position/${ENV_POSITION}`, {
            name: ENV_POSITION, label: 'Saved in the environment', permissionSets: [ENV_SET],
        });
        expect(savedPosition.status, await savedPosition.clone().text()).toBe(200);

        // Anti-vacuity: the catalog the door reads really holds both, and
        // neither names a package — the case under test, not a packaged one.
        const reader = securityCatalogReaderOf(ql);
        expect(reader, 'no security catalog bound to the booted engine').toBeTruthy();
        const position = await reader!.resolve('position', ENV_POSITION);
        const set = await reader!.resolve('permission', ENV_SET);
        expect(position?.name).toBe(ENV_POSITION);
        expect(set?.name).toBe(ENV_SET);
        expect(position?.packageId).toBeUndefined();
        expect(set?.packageId).toBeUndefined();

        await stack.signUp(ENV_HOLDER_EMAIL);
        const [user] = await ql.find('sys_user', { where: { email: ENV_HOLDER_EMAIL }, limit: 1, context: SYSTEM_CTX });
        expect(user?.id, `no sys_user row for ${ENV_HOLDER_EMAIL}`).toBeTruthy();
        const holder = String(user.id);
        await ql.insert(
            'sys_user_position',
            { id: 'usp_catalog_activation_env', user_id: holder, position: ENV_POSITION },
            { context: SYSTEM_CTX },
        );

        // CONTROL: before any flip the position grants its set.
        const before = await resolveUserAuthzGrants(ql as never, holder, { tenantId: await sessionOrgOf(stack) });
        expect(before.positions).toContain(ENV_POSITION);
        expect(before.permissions).toContain(ENV_SET);

        const positionOff = await flip('position', ENV_POSITION, { enabled: false });
        expect(positionOff.status, await positionOff.clone().text()).toBe(200);
        const positionRows = await rowsOf('position', ENV_POSITION);
        expect(positionRows).toHaveLength(1);
        expect(positionRows[0].active === false || positionRows[0].active === 0).toBe(true);
        expect(positionRows[0].package_id ?? null).toBeNull();
        const positionSwitchedOff = await resolveUserAuthzGrants(ql as never, holder, { tenantId: await sessionOrgOf(stack) });
        expect(positionSwitchedOff.positions).not.toContain(ENV_POSITION);
        expect(positionSwitchedOff.permissions).not.toContain(ENV_SET);

        const positionOn = await flip('position', ENV_POSITION, { enabled: true });
        expect(positionOn.status, await positionOn.clone().text()).toBe(200);
        expect(await rowsOf('position', ENV_POSITION)).toHaveLength(1);

        const setOff = await flip('permission', ENV_SET, { enabled: false });
        expect(setOff.status, await setOff.clone().text()).toBe(200);
        const setRows = await rowsOf('permission', ENV_SET);
        expect(setRows).toHaveLength(1);
        expect(setRows[0].package_id ?? null).toBeNull();
        const setSwitchedOff = await resolveUserAuthzGrants(ql as never, holder, { tenantId: await sessionOrgOf(stack) });
        expect(setSwitchedOff.positions).toContain(ENV_POSITION);
        expect(setSwitchedOff.permissions).not.toContain(ENV_SET);

        const setOn = await flip('permission', ENV_SET, { enabled: true });
        expect(setOn.status, await setOn.clone().text()).toBe(200);
        const after = await resolveUserAuthzGrants(ql as never, holder, { tenantId: await sessionOrgOf(stack) });
        expect(after.positions).toContain(ENV_POSITION);
        expect(after.permissions).toContain(ENV_SET);
    });

    it('a name nobody declares is 404 and writes nothing', async () => {
        const res = await flip('position', 'no_such_position', { enabled: false });

        expect(res.status).toBe(404);
        expect(await rowsOf('position', 'no_such_position')).toEqual([]);
    });

    // [#26571] access-security.security-catalog-activation-and-clone-doors
    // acceptance[2] over HTTP: the audience anchors are not switchable here.
    for (const anchor of ['everyone', 'guest']) {
        it(`the audience anchor \`${anchor}\` is refused 400 and nothing is written`, async () => {
            const res = await flip('position', anchor, { enabled: false });
            const text = await res.text();

            expect(res.status, text).toBe(400);
            expect(text).toContain(`'${anchor}' is an audience anchor`);
            expect(await rowsOf('position', anchor)).toEqual([]);
        });
    }

    it('a type with no switch is refused 400 by the door itself — the route is the door\'s, not a router miss', async () => {
        const res = await flip('capability', 'manage_metadata', { enabled: false });
        const text = await res.text();

        expect(res.status, text).toBe(400);
        expect(text).toContain('/security/_activation/:type/:name');
    });
});
