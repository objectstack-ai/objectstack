// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#43362, #43337] `GET /me/apps` judges each app on its own.
//
// An app is its name AND the package that holds it (ADR-0048), so two packages
// that hold one name hold two apps. The endpoint used to fold them into one
// map keyed by name and to judge permissions on what was left: the last app
// of a name was the only one listed, and an app the caller may not open pushed
// out one they may. It also added the metadata service's apps to the
// protocol's served list, which put back the app of a disabled package.
//
// Every rule below is held on each source the endpoint can answer from:
//
//   - `served`: the protocol's list, the whole answer when there is one;
//   - `registry`: no protocol service, the engine registry's apps;
//   - `list fails`: a protocol service whose list read throws, answered from
//     the registry as well;
//   - `metadata`: no protocol service and no engine, the metadata service's.
//
// The real services and doors are driven in `packages/qa/dogfood`
// (`me-apps-follows-packages-43362.dogfood.test.ts`).

import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { registerCurrentUserEndpoints } from './current-user-endpoints';
import { bindCatalogFromTables } from './__tests__/security-catalog.testkit';

const USER = 'usr_member';
const ORG = 'org_acme';
const SHIPPED = 'com.example.showcase';
const OWN = 'com.example.qaholder';

interface App {
    name: string;
    label: string;
    _packageId?: string;
    requiredPermissions?: string[];
    overrides?: { package: string; basedOn: string };
}

const shipped = (extra: Partial<App> = {}): App => ({ name: 'showcase_app', label: 'Shipped', _packageId: SHIPPED, ...extra });
const own = (extra: Partial<App> = {}): App => ({ name: 'showcase_app', label: 'OWN APP', _packageId: OWN, ...extra });

type Source = 'served' | 'registry' | 'list fails' | 'metadata';
const SOURCES: readonly Source[] = ['served', 'registry', 'list fails', 'metadata'];
const FALLBACKS = SOURCES.filter((source) => source !== 'served');

interface World {
    source: Source;
    /** What the answering source holds. */
    apps: App[];
    /** What the metadata service holds beside it; on `metadata` it is `apps`. */
    booted?: App[];
    disabled?: Set<string>;
    /** The caller's merged tab settings and capabilities; `null` boots no security service. */
    grants?: { tabPermissions?: Record<string, string>; systemPermissions?: string[] } | null;
    anonymous?: boolean;
}

interface Answered { status: number; apps: App[]; warned: string[] }

async function meApps(world: World): Promise<Answered> {
    const { source, apps, booted = [], disabled = new Set<string>(), grants = {}, anonymous = false } = world;
    const tables: Record<string, Record<string, unknown>[]> = {
        sys_user: [{ id: USER, email: 'member@example.com' }],
        sys_member: [{ user_id: USER, organization_id: ORG, role: 'member' }],
    };
    // Listed as the engine registry lists: a disabled package's items left out.
    const enabledApps = () => apps.filter((app) => app._packageId === undefined || !disabled.has(app._packageId));
    const engine = bindCatalogFromTables({
        find: async (object: string) => tables[object] ?? [],
        registry: {
            isPackageDisabled: (id?: string) => id !== undefined && disabled.has(id),
            getAllApps: () => (source === 'metadata' ? [] : enabledApps()),
            getAllObjects: () => [],
        },
        getSchema: () => undefined,
    }, tables);
    const services: Record<string, unknown> = {
        auth: {
            api: {
                getSession: async () => (anonymous
                    ? null
                    : { user: { id: USER, email: 'member@example.com' }, session: { activeOrganizationId: ORG } }),
            },
        },
        objectql: engine,
        // The metadata service holds what the artifact shipped, a disabled package's app included.
        metadata: { list: async () => (source === 'metadata' ? apps : booted) },
    };
    if (source === 'served') services.protocol = { getMetaItems: async () => ({ type: 'app', items: enabledApps() }) };
    if (source === 'list fails') services.protocol = { getMetaItems: async () => { throw new Error('list read failed'); } };
    if (grants !== null) {
        services.security = {
            resolvePermissionSetsForContext: async () => [{ name: 'probe', objects: {}, fields: {}, systemPermissions: [], tabPermissions: {}, ...grants }],
        };
    }
    const warned: string[] = [];
    const app = new Hono();
    registerCurrentUserEndpoints({
        rawApp: app,
        ctx: {
            logger: { debug() {}, warn: (message: string) => { warned.push(message); } },
            getService: <T,>(name: string): T => {
                if (!(name in services)) throw new Error(`[Kernel] Service '${name}' not found`);
                return services[name] as T;
            },
        },
    });
    const res = await app.request('http://localhost/api/v1/me/apps');
    return { status: res.status, apps: ((await res.json()) as { apps: App[] }).apps, warned };
}

/** What the caller is offered: each app with the package it is from. */
const offered = async (world: World): Promise<string[]> => {
    const answer = await meApps(world);
    expect(answer.status).toBe(200);
    return answer.apps.map((app) => `${app.label} (${app._packageId ?? 'no package'})`).sort();
};

const BOTH = [`OWN APP (${OWN})`, `Shipped (${SHIPPED})`];

describe('[#43362] two packages hold an app of one name', () => {
    describe.each(SOURCES)('%s', (source) => {
        it.each([['the shipped app first', [shipped(), own()]], ['the own app first', [own(), shipped()]]])('neither needs a permission: both are listed, each with its package (%s)', async (_order, apps) => {
            expect(await offered({ source, apps })).toEqual(BOTH);
        });

        it.each([['last', (closed: App, open: App) => [open, closed]], ['first', (closed: App, open: App) => [closed, open]]])('one needs a permission the caller does not hold: the other is still listed, wherever the closed one stands (%s)', async (_order, arrange) => {
            const closed = { requiredPermissions: ['qa.held_by_nobody'] };
            expect(await offered({ source, apps: arrange(own(closed), shipped()) })).toEqual([`Shipped (${SHIPPED})`]);
            expect(await offered({ source, apps: arrange(shipped(closed), own()) })).toEqual([`OWN APP (${OWN})`]);
        });

        it('the caller holds the permission: both are listed', async () => {
            const apps = [shipped(), own({ requiredPermissions: ['qa.own_app'] })];
            expect(await offered({ source, apps, grants: { systemPermissions: ['qa.own_app'] } })).toEqual(BOTH);
        });

        it('a hidden tab names an app, so it hides both; another app stays', async () => {
            const other: App = { name: 'other_app', label: 'Other', _packageId: SHIPPED };
            expect(await offered({ source, apps: [shipped(), own(), other], grants: { tabPermissions: { showcase_app: 'hidden' } } }))
                .toEqual([`Other (${SHIPPED})`]);
        });

        it('one package is disabled: its app is gone and the other\'s stays; both are back on the enable', async () => {
            const disabled = new Set([SHIPPED]);
            const world: World = { source, apps: [shipped(), own()], disabled };
            expect(await offered(world)).toEqual([`OWN APP (${OWN})`]);
            disabled.clear();
            expect(await offered(world)).toEqual(BOTH);
        });

        it('no security service: every app is listed, as before', async () => {
            expect(await offered({ source, apps: [shipped(), own({ requiredPermissions: ['qa.held_by_nobody'] })], grants: null })).toEqual(BOTH);
        });

        it('an anonymous caller is answered an empty list, as before', async () => {
            expect(await offered({ source, apps: [shipped(), own()], anonymous: true })).toEqual([]);
        });
    });
});

describe('[#43337] the metadata service adds nothing to the served list', () => {
    it.each(['served', 'registry', 'list fails'] as const)('%s: a disabled booted package\'s app is not listed, and is back on the enable', async (source) => {
        const disabled = new Set([SHIPPED]);
        const world: World = { source, apps: [shipped()], booted: [shipped({ label: 'Booted copy' })], disabled };
        expect(await offered(world)).toEqual([]);
        disabled.clear();
        // Listed once: the metadata service's copy is not a second app.
        expect(await offered(world)).toEqual([`Shipped (${SHIPPED})`]);
    });

    it('served: an app only the metadata service holds is not listed', async () => {
        expect(await offered({ source: 'served', apps: [shipped()], booted: [{ name: 'only_booted', label: 'Booted', _packageId: OWN }] }))
            .toEqual([`Shipped (${SHIPPED})`]);
    });

    it.each(['registry', 'list fails'] as const)('%s: an app only the metadata service holds is listed, of its own name or of one the registry holds for another package', async (source) => {
        const booted = [{ name: 'only_booted', label: 'Booted', _packageId: OWN }, own()];
        expect(await offered({ source, apps: [shipped()], booted })).toEqual([`Booted (${OWN})`, ...BOTH]);
    });

    it.each(['registry', 'list fails'] as const)('%s: a copy that names no package is not a second app, so it opens nothing the registry\'s app closes', async (source) => {
        const apps = [shipped({ requiredPermissions: ['qa.held_by_nobody'] })];
        expect(await offered({ source, apps, booted: [shipped({ _packageId: undefined, label: 'Unstamped copy' })] })).toEqual([]);
    });
});

describe('[ADR-0146 D8 item 2] the app of a `.custom` package stands in for its base\'s app', () => {
    const PAIR = `${SHIPPED}.custom`;
    const declared = { package: SHIPPED, basedOn: '1.0.0' };
    const custom = (extra: Partial<App> = {}) => shipped({ label: 'Customized', _packageId: PAIR, overrides: declared, ...extra });

    it('served: the protocol answers the one app under the base\'s package, and it is listed as answered', async () => {
        const served = shipped({ label: 'Customized', overrides: declared });
        expect(await offered({ source: 'served', apps: [served, own()] })).toEqual([`Customized (${SHIPPED})`, `OWN APP (${OWN})`]);
    });

    describe.each(FALLBACKS)('%s', (source) => {
        it.each([['the pair last', [shipped(), custom()]], ['the pair first', [custom(), shipped()]]])('it is listed once, beside another package\'s app of the name (%s)', async (_order, apps) => {
            expect(await offered({ source, apps: [...apps, own()] })).toEqual([`Customized (${PAIR})`, `OWN APP (${OWN})`]);
        });

        it('a pair whose item declares no base still stands in for the package its id names', async () => {
            expect(await offered({ source, apps: [shipped(), custom({ overrides: undefined })] })).toEqual([`Customized (${PAIR})`]);
        });

        it('a module\'s customization, held in its App\'s pair, stands in for the module\'s app', async () => {
            const module = shipped({ label: 'Module', _packageId: 'com.example.module' });
            const inAppPair = custom({ overrides: { package: 'com.example.module', basedOn: '1.0.0' } });
            expect(await offered({ source, apps: [module, inAppPair] })).toEqual([`Customized (${PAIR})`]);
        });

        it('a caller who may not open it is not offered the base\'s app in its place', async () => {
            expect(await offered({ source, apps: [shipped(), custom({ requiredPermissions: ['qa.held_by_nobody'] })] })).toEqual([]);
        });

        it('the base is disabled: its customization goes with it; the pair\'s own app stays', async () => {
            const pairs: App = { name: 'pairs_own', label: 'New in the pair', _packageId: PAIR };
            expect(await offered({ source, apps: [shipped(), custom(), pairs], disabled: new Set([SHIPPED]) })).toEqual([`New in the pair (${PAIR})`]);
        });

        it('the pair is disabled: the base\'s app is listed', async () => {
            expect(await offered({ source, apps: [shipped(), custom()], disabled: new Set([PAIR]) })).toEqual([`Shipped (${SHIPPED})`]);
        });

        it('an app no package holds stands in for the package\'s of its name', async () => {
            expect(await offered({ source, apps: [shipped(), shipped({ _packageId: undefined, label: 'Environment\'s' })] })).toEqual(['Environment\'s (no package)']);
        });
    });
});

describe('an outage of the served list', () => {
    it('is warned once per request and answered from the registry, as before', async () => {
        const answer = await meApps({ source: 'list fails', apps: [shipped()] });
        expect(answer.status).toBe(200);
        expect(answer.apps.map((app) => app.name)).toEqual(['showcase_app']);
        expect(answer.warned.filter((message) => message.includes('/me/apps'))).toHaveLength(1);
        expect((await meApps({ source: 'served', apps: [shipped()] })).warned.filter((message) => message.includes('/me/apps'))).toEqual([]);
    });
});
