// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A permission set that marks an app `default_on` in `tabPermissions` declares
// it its holders' first-landing app (the maintainer's ruling on #39408 item 2,
// option D). `/auth/me/permissions` serves the caller's MERGED tab map, which the
// console's landing resolvers read; the merge used to rank `visible` above
// `default_on`, so a baseline set that merely showed the app erased a position
// set's declaration before it reached the wire.
//
// `/me/apps` merges with the same table. Its only reader of the merged value is
// the `hidden` drop, which the reorder does not move; the second block pins
// that the drop and the keep are unchanged.

import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { registerCurrentUserEndpoints } from './current-user-endpoints';
import { bindCatalogFromTables } from './__tests__/security-catalog.testkit';

const USER = 'usr_new_hire';
const ORG = 'org_acme';

type Sets = Array<{ name: string; tabPermissions: Record<string, string> }>;

/** The caller's resolved sets, in the order the security service returns them. */
function mount(sets: Sets, apps: Array<{ name: string }>) {
    const tables: Record<string, any[]> = {
        sys_user: [{ id: USER, email: 'new.hire@example.com' }],
        sys_member: [{ user_id: USER, organization_id: ORG, role: 'member' }],
        sys_user_position: [],
        sys_user_permission_set: [],
        sys_position: [],
        sys_position_permission_set: [],
        sys_permission_set: [],
    };
    const services: Record<string, unknown> = {
        auth: {
            api: {
                getSession: async () => ({
                    user: { id: USER, email: 'new.hire@example.com' },
                    session: { activeOrganizationId: ORG },
                }),
            },
        },
        objectql: bindCatalogFromTables({
            find: async (object: string) => tables[object] ?? [],
            registry: { getAllApps: () => apps, getAllObjects: () => [] },
            getSchema: () => undefined,
        }, tables),
        metadata: { list: async () => [] as unknown[] },
        security: {
            resolvePermissionSetsForContext: async () =>
                sets.map((s) => ({ name: s.name, objects: {}, fields: {}, systemPermissions: [], tabPermissions: s.tabPermissions })),
        },
    };
    const app = new Hono();
    registerCurrentUserEndpoints({
        rawApp: app,
        ctx: {
            logger: { debug() {}, warn() {} },
            getService: <T,>(name: string): T => {
                if (!(name in services)) throw new Error(`[Kernel] Service '${name}' not found`);
                return services[name] as T;
            },
        },
    });
    return app;
}

const tabsOf = async (app: Hono) =>
    ((await (await app.request('http://localhost/api/v1/auth/me/permissions')).json()) as any).tabPermissions;

const appNamesOf = async (app: Hono) =>
    (((await (await app.request('http://localhost/api/v1/me/apps')).json()) as any).apps as any[]).map((a) => a.name);

const APPS = [{ name: 'showcase' }, { name: 'repairs' }];

describe('/auth/me/permissions — a held default_on reaches the merged tab map', () => {
    it('a baseline set that shows the app does not erase a position set\'s default_on', async () => {
        const baselineFirst = mount([
            { name: 'member_default', tabPermissions: { repairs: 'visible', showcase: 'visible' } },
            { name: 'repairs_staff', tabPermissions: { repairs: 'default_on' } },
        ], APPS);
        expect(await tabsOf(baselineFirst)).toEqual({ repairs: 'default_on', showcase: 'visible' });

        const positionFirst = mount([
            { name: 'repairs_staff', tabPermissions: { repairs: 'default_on' } },
            { name: 'member_default', tabPermissions: { repairs: 'visible', showcase: 'visible' } },
        ], APPS);
        expect(await tabsOf(positionFirst)).toEqual({ repairs: 'default_on', showcase: 'visible' });
    });

    it('default_off stays below visible, and hidden below both', async () => {
        const app = mount([
            { name: 'a', tabPermissions: { repairs: 'default_off', showcase: 'hidden' } },
            { name: 'b', tabPermissions: { repairs: 'visible', showcase: 'default_off' } },
        ], APPS);
        expect(await tabsOf(app)).toEqual({ repairs: 'visible', showcase: 'default_off' });
    });
});

describe('/me/apps — the same table; only `hidden` drops an app', () => {
    it('keeps a default_on app and drops one every held set hides', async () => {
        const app = mount([
            { name: 'member_default', tabPermissions: { showcase: 'hidden', repairs: 'visible' } },
            { name: 'repairs_staff', tabPermissions: { repairs: 'default_on' } },
        ], APPS);
        expect(await appNamesOf(app)).toEqual(['repairs']);
    });
});
