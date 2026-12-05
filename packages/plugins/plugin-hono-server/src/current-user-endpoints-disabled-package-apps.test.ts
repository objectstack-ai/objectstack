// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A disabled package's app is not one a member can open: `GET /meta/app` stops
// serving it, `GET /meta/app/:name` answers 404, and the console launcher (the
// `/meta/app` list narrowed by the names `/me/apps` lists, `useLauncherApps`)
// drops it. `GET /me/apps` answers "which apps may this member open", so it
// must drop the app too, whatever the member's `tabPermissions` say, and list
// it again once the package is re-enabled.
//
// `/me/apps` honours this by reading the protocol's SERVED app list (the list
// `GET /meta/app` answers, ADR-0146 D8 item 2), and the engine registry's
// `getAllApps()` when that read is missing or fails; both leave a disabled
// package's items out. What breaks the agreement is the endpoint taking an
// app from any source that keeps them (a registry read with
// `includeDisabledPackages`, an additive merge over the served list). These
// cases hold the three answers equal on one deployment state, on both paths.
//
// The deployment below is the shape a booted showcase answered with, measured
// on origin/main: a package installed with one app, a member holding a set
// that marks the app `visible`, then the package disabled and re-enabled; the
// metadata service's own `list('app')` held no packaged app throughout.

import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { registerCurrentUserEndpoints } from './current-user-endpoints';
import { bindCatalogFromTables } from './__tests__/security-catalog.testkit';

const USER = 'usr_member';
const ORG = 'org_acme';
const BASE_PKG = 'com.example.showcase';
const PROBE_PKG = 'com.example.probeapps';
const PROBE_APP = 'probeapps_main';

interface Deployment {
    disabled: Set<string>;
    /** When set, the protocol's list read throws, as a failed read does. */
    protocolListFails: boolean;
}

const APPS = [
    { name: 'showcase_app', label: 'Showcase', _packageId: BASE_PKG },
    { name: PROBE_APP, label: 'Probe', _packageId: PROBE_PKG },
];

/**
 * The engine registry's app reads, as `SchemaRegistry` answers them: every
 * listing hides a disabled package's items unless the caller asks for them
 * with `includeDisabledPackages`.
 */
function registryOf(state: Deployment) {
    const isPackageDisabled = (id?: string) => !!id && state.disabled.has(id);
    const listItems = (type: string, _pkg?: string, options?: { includeDisabledPackages?: boolean }) =>
        type !== 'app'
            ? []
            : APPS.filter((a) => options?.includeDisabledPackages === true || !isPackageDisabled(a._packageId));
    return {
        isPackageDisabled,
        listItems,
        getAllApps: () => listItems('app'),
        getAllObjects: () => [],
    };
}

function mount(state: Deployment) {
    const tables: Record<string, any[]> = {
        sys_user: [{ id: USER, email: 'member@example.com' }],
        sys_member: [{ user_id: USER, organization_id: ORG, role: 'member' }],
        sys_user_position: [],
        sys_user_permission_set: [],
        sys_position: [],
        sys_position_permission_set: [],
        sys_permission_set: [],
    };
    const registry = registryOf(state);
    // The protocol's served list: the registry's enabled apps.
    const protocol = {
        getMetaItems: async ({ type }: { type: string }) => {
            if (state.protocolListFails) throw new Error('protocol list read failed');
            return { type, items: registry.listItems(type) };
        },
    };
    const services: Record<string, unknown> = {
        auth: {
            api: {
                getSession: async () => ({
                    user: { id: USER, email: 'member@example.com' },
                    session: { activeOrganizationId: ORG },
                }),
            },
        },
        objectql: bindCatalogFromTables({
            find: async (object: string) => tables[object] ?? [],
            registry,
            getSchema: () => undefined,
        }, tables),
        protocol,
        metadata: { list: async () => [] as unknown[] },
        security: {
            // The member's one set marks the probe app `visible`.
            resolvePermissionSetsForContext: async () => [{
                name: 'probe_tab_show', objects: {}, fields: {}, systemPermissions: [],
                tabPermissions: { [PROBE_APP]: 'visible' },
            }],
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
    // `GET /meta/app` and `/meta/app/:name` as the metadata routes serve them:
    // from the served list, reached here without the failure toggle.
    const served = () => registry.listItems('app');
    app.get('/api/v1/meta/app', (c) => c.json({ type: 'app', items: served() }));
    app.get('/api/v1/meta/app/:name', (c) => {
        const item = served().find((a) => a.name === c.req.param('name'));
        return item ? c.json(item) : c.json({ error: 'not found' }, 404);
    });
    return app;
}

async function answers(app: Hono) {
    const meApps = await app.request('http://localhost/api/v1/me/apps');
    expect(meApps.status).toBe(200);
    const me: string[] = (((await meApps.json()) as any).apps as any[]).map((a) => a.name);
    const metaList: string[] = (((await (await app.request('http://localhost/api/v1/meta/app')).json()) as any).items as any[])
        .map((a) => a.name);
    const metaOne = (await app.request(`http://localhost/api/v1/meta/app/${PROBE_APP}`)).status;
    // The launcher: `/meta/app`'s entries, narrowed to the names `/me/apps` lists.
    const launcher = metaList.filter((name) => me.includes(name));
    return { me: [...me].sort(), metaList: [...metaList].sort(), metaOne, launcher: [...launcher].sort() };
}

describe('/me/apps agrees with /meta/app and the launcher on a disabled package', () => {
    for (const protocolListFails of [false, true]) {
        const path = protocolListFails ? 'registry fallback (protocol list read fails)' : 'protocol served list';
        it(`${path}: the app leaves all three on disable and returns on enable`, async () => {
            const state: Deployment = { disabled: new Set(), protocolListFails };
            const app = mount(state);

            const enabled = await answers(app);
            expect(enabled).toEqual({
                me: ['probeapps_main', 'showcase_app'],
                metaList: ['probeapps_main', 'showcase_app'],
                metaOne: 200,
                launcher: ['probeapps_main', 'showcase_app'],
            });

            state.disabled.add(PROBE_PKG);
            const disabled = await answers(app);
            // The member's set still says `visible`; the disable wins.
            expect(disabled).toEqual({
                me: ['showcase_app'],
                metaList: ['showcase_app'],
                metaOne: 404,
                launcher: ['showcase_app'],
            });

            state.disabled.delete(PROBE_PKG);
            expect(await answers(app)).toEqual(enabled);
        });
    }
});
