// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46064] The install door refuses a menu entry the save door refuses:
 * `422 INVALID_METADATA`, the app and the entry named, nothing registered or
 * written, in both install modes and in the dry run. A package that is
 * installed already still loads at the next start, and the log reports it
 * (ruling 8279155733). Over a real engine on an in-memory SQLite database.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { envelopeViolations } from '@objectstack/spec/api';
// The plugin reaches `@objectstack/runtime` through a lazy `import()`; its first
// load is paid here, at module top, never inside a clocked `it`.
import '@objectstack/runtime';
import { ObjectKernel } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { navigationInstallRefusals } from './marketplace-install-navigation-refusal.js';
import { installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';

type Bag = Record<string, any>;
type Handler = (c: any) => Promise<any>;

const ROUTE = '/api/v1/marketplace/install-local';
const ID = 'com.example.helpdesk';

const GOOD = { id: 'nav_tickets', type: 'object', label: 'Tickets', objectName: 'helpdesk_ticket' };
/** No navigation entry has this `type`. */
const UNKNOWN_TYPE = { id: 'nav_bad', type: 'hologram', label: 'Bad' };
/** The #43544 shape: `{data}` with no `dataSource` to select it. */
const DATA_RECORD = { ...GOOD, id: 'nav_data', recordId: '{data}' };

const group = (...children: Bag[]): Bag => ({ id: 'grp_main', type: 'group', label: 'Main', children });
const app = (extra: Bag): Bag => ({ name: 'helpdesk_app', label: 'Helpdesk', ...extra });

/** A package body; `extra` overrides its one good app. */
const body = (extra: Bag = {}): Bag => ({
    id: ID, namespace: 'helpdesk', version: '1.0.0', type: 'app', name: 'Helpdesk',
    engines: { protocol: '^19.1.0' }, installModes: ['managed', 'unmanaged'],
    objects: [{ name: 'helpdesk_ticket', label: 'Ticket', sharingModel: 'private', fields: { title: { type: 'text', label: 'Title' } } }],
    apps: [app({ navigation: [GOOD] })],
    ...extra,
});

/** What the judge names, per refusal. */
const judged = (artifact: Bag, contributions = true) =>
    navigationInstallRefusals(artifact, { contributions }).map(({ app: name, entry, path, packageId }) => [name, entry, path, packageId]);

describe('[#46064] which menus the install judges', () => {
    const CASES: Array<[string, Bag, unknown[]]> = [
        ['an unknown `type`', body({ apps: [app({ navigation: [GOOD, UNKNOWN_TYPE] })] }),
            ['helpdesk_app', 'nav_bad', 'apps[0].navigation.1.type', undefined]],
        ['`{data}` without a `dataSource` (#43544)', body({ apps: [app({ navigation: [DATA_RECORD] })] }),
            ['helpdesk_app', 'nav_data', 'apps[0].navigation.0.recordId', undefined]],
        ['an entry in an area', body({ apps: [app({ areas: [{ id: 'area_a', label: 'A', navigation: [UNKNOWN_TYPE] }] })] }),
            ['helpdesk_app', 'nav_bad', 'apps[0].areas.0.navigation.0.type', undefined]],
        ['a child two groups down', body({ apps: [app({ navigation: [group(GOOD, { ...group(UNKNOWN_TYPE), id: 'grp_sub' })] })] }),
            ['helpdesk_app', 'nav_bad', 'apps[0].navigation.0.children.1.children.0.type', undefined]],
        ['a contribution to another app\'s menu', body({ navigationContributions: [{ app: 'setup', items: [UNKNOWN_TYPE] }] }),
            ['setup', 'nav_bad', 'navigationContributions[0].items.0.type', undefined]],
        ['a body that is itself the app', { ...body({ name: 'helpdesk_app', navigation: [UNKNOWN_TYPE] }), apps: undefined },
            ['helpdesk_app', 'nav_bad', 'navigation.0.type', undefined]],
        ['a nested plugin that is an app', body({ plugins: [{ name: 'extras', label: 'Extras', navigation: [UNKNOWN_TYPE] }] }),
            ['extras', 'nav_bad', 'plugins[0].navigation.0.type', undefined]],
        ['an app under a wrapped `manifest`', { manifest: body({ apps: [app({ navigation: [UNKNOWN_TYPE] })] }) },
            ['helpdesk_app', 'nav_bad', 'manifest.apps[0].navigation.0.type', undefined]],
        ['a package of a bundle', { id: 'com.example.suite', version: '1.0.0', packages: [{ manifest: body({ apps: [app({ navigation: [UNKNOWN_TYPE] })] }) }] },
            ['helpdesk_app', 'nav_bad', 'packages[0].manifest.apps[0].navigation.0.type', ID]],
        ['a bundle\'s own top-level app', { ...body({ id: 'com.example.suite', apps: [app({ name: 'suite_app', navigation: [UNKNOWN_TYPE] })] }), packages: [{ manifest: body() }] },
            ['suite_app', 'nav_bad', 'apps[0].navigation.0.type', 'com.example.suite']],
    ];
    for (const [what, artifact, expected] of CASES) {
        it(`refuses ${what}, naming the app, the entry and its place`, () => {
            expect(judged(artifact)).toEqual([expected]);
        });
    }

    it('a rule over the whole menu is judged although another key of the app is at fault', () => {
        const groups = [{ ...group(GOOD), renamedFrom: ['grp_main'] }]; // a group cannot list its own id
        const [alone] = judged(body({ apps: [app({ navigation: groups })] }));
        expect(alone?.[2]).toBe('apps[0].navigation.0.renamedFrom.0');
        expect(judged(body({ apps: [app({ navigation: groups, branding: { nope: 1 }, nope: 1, label: 5 })] }))).toEqual([alone]);
    });

    it('two broken apps are two refusals, and a package with none has none', () => {
        const bad = { navigation: [UNKNOWN_TYPE] };
        expect(judged(body({ apps: [app(bad), app({ name: 'second_app', ...bad })] })).map(([name]) => name)).toEqual(['helpdesk_app', 'second_app']);
        expect(judged(body())).toEqual([]);
        expect(judged(body({ apps: undefined }))).toEqual([]);
    });

    // Other faults of an app stay the registration's to report.
    for (const [what, extra] of [
        ['an unknown key', { nope: 1 }], ['a bad `branding`', { branding: { nope: 1 } }], ['no `label`', { label: undefined }],
        ['a `landing` naming no entry', { landing: [{ item: 'nav_gone' }] }], ['a misspelled menu key', { menu: [UNKNOWN_TYPE] }],
    ] as const) {
        it(`an app with ${what} and a good menu is not refused`, () => {
            expect(judged(body({ apps: [app({ navigation: [GOOD], ...extra })] }))).toEqual([]);
        });
    }
});

let dir: string;
let savedPosture: string | undefined;
let errorLines: string[];
const kernels: ObjectKernel[] = [];
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mil-navigation-'));
    savedPosture = process.env.OS_TENANCY_POSTURE;
    delete process.env.OS_TENANCY_POSTURE;
    errorLines = [];
    vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { errorLines.push(a.map(String).join(' ')); });
});
afterEach(async () => {
    for (const k of kernels.splice(0)) if (k.getState() === 'running') await k.shutdown();
    rmSync(dir, { recursive: true, force: true });
    if (savedPosture === undefined) delete process.env.OS_TENANCY_POSTURE;
    else process.env.OS_TENANCY_POSTURE = savedPosture;
    vi.restoreAllMocks();
});

/** One start of the door over a new engine and database; the install ledger in `dir` outlives it. */
async function start(options: { convert?: (b: Bag) => Bag } = {}) {
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as never);
    kernels.push(kernel);
    const engine = new ObjectQL();
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.connect();
    engine.registerDriver(driver, true);
    await kernel.use(new ObjectQLPlugin({ ql: engine }));
    await kernel.bootstrap();
    engine.registry.logLevel = 'silent';
    const realManifest = kernel.getService<{ register(m: unknown, options?: unknown): unknown }>('manifest');
    const register = vi.fn(async (b: Bag, o?: unknown) => realManifest.register(b, o));
    const routes = new Map<string, Handler>();
    const on = (verb: string) => (path: string, h: Handler) => routes.set(`${verb} ${path}`, h);
    const rawApp = { get: on('GET'), post: on('POST'), delete: on('DELETE') };
    const hooks = new Map<string, any>();
    const services: Record<string, unknown> = {
        manifest: { register },
        auth: installerAuthService(),
        objectql: withInstallerGrants({
            convertPackageBodyForward: (b: Bag) => options.convert?.(b) ?? engine.convertPackageBodyForward(b),
            registry: engine.registry,
            syncSchemas: async () => undefined,
        }),
        protocol: kernel.getService('protocol'),
        'http-server': { getRawApp: () => rawApp },
    };
    const ctx = {
        hook: (e: string, h: any) => hooks.set(e, h),
        getService: (name: string) => {
            if (!(name in services)) throw new Error(`no ${name}`);
            return services[name];
        },
        registerService: (name: string, svc: unknown) => { services[name] = svc; },
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    };
    const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir });
    const p = plugin as unknown as Record<string, unknown>;
    p.bindArtifactHandlers = async () => undefined;
    p.applySideEffects = async () => ({ seeded: { mode: 'none' } });
    await plugin.init(ctx as never);
    await plugin.start(ctx as never);
    await hooks.get('kernel:ready')?.();
    const registeredAtStart = register.mock.calls.map(([b]) => b.id);
    register.mockClear();
    return {
        registeredAtStart,
        registerCalls: () => register.mock.calls.length,
        registeredApp: (name: string) => engine.registry.getItem<Bag>('app', name),
        contributionsTo: (name: string) => engine.registry.getAppNavContributions(name),
        storedRows: async () => (await driver.find('sys_metadata', {} as never)).length,
        install: (manifest: Bag, extra: Bag = {}): Promise<{ status: number; payload: any }> => routes.get(`POST ${ROUTE}`)!({
            req: {
                url: `http://localhost:3000${ROUTE}`, raw: new Request(`http://localhost:3000${ROUTE}`),
                json: async () => ({ manifest, ...extra }), param: () => undefined,
            },
            json: (payload: any, status?: number) => ({ payload, status: status ?? 200 }),
        }),
    };
}

describe('[#46064] install-local refuses a menu the save door refuses', () => {
    const BROKEN = body({ apps: [app({ navigation: [GOOD, UNKNOWN_TYPE] })] });

    for (const [how, extra] of [['managed', {}], ['a dry run', { dryRun: true }], ['unmanaged', { installMode: 'unmanaged' }]] as const) {
        it(`${how}: 422 INVALID_METADATA with the save door's finding, nothing registered or written`, async () => {
            const h = await start();
            const res = await h.install(BROKEN, extra);
            expect(res.status, JSON.stringify(res.payload)).toBe(422);
            expect(envelopeViolations(res.payload)).toEqual([]);
            expect(res.payload.error.code).toBe('INVALID_METADATA');
            expect(res.payload.error.message).toContain('app/helpdesk_app failed spec validation: navigation.1.type:');
            expect(res.payload.error.message).toContain('Nothing was installed or written.');
            expect(res.payload.error.details).toMatchObject({
                failedItem: { type: 'app', name: 'helpdesk_app' }, path: 'apps[0].navigation.1.type',
                refusals: [{ app: 'helpdesk_app', entry: 'nav_bad', issues: [{ path: 'navigation.1.type' }] }],
            });
            expect(h.registerCalls()).toBe(0);
            expect(h.registeredApp('helpdesk_app')).toBeUndefined();
            expect(await h.storedRows()).toBe(0);
            expect(readdirSync(dir)).toEqual([]);
        });
    }

    it('an upgrade to a version with a broken menu is refused, and the installed version stays', async () => {
        const h = await start();
        expect((await h.install(body())).status).toBe(200);
        const res = await h.install({ ...BROKEN, version: '1.1.0' });
        expect([res.status, res.payload.error?.code]).toEqual([422, 'INVALID_METADATA']);
        expect(h.registerCalls()).toBe(1);
        expect(JSON.parse(readFileSync(join(dir, readdirSync(dir)[0]!), 'utf8')).version).toBe('1.0.0');
    });

    it('two broken apps: the first is named, the other counted', async () => {
        const bad = { navigation: [UNKNOWN_TYPE] };
        const res = await (await start()).install(body({ apps: [app(bad), app({ name: 'second_app', ...bad })] }));
        expect(res.status).toBe(422);
        expect(res.payload.error.message).toContain('(1 more in `details.refusals`.)');
        expect(res.payload.error.details.refusals).toHaveLength(2);
    });

    it('an unmanaged copy of a package with a contribution keeps its own refusal', async () => {
        const res = await (await start()).install(
            body({ navigationContributions: [{ app: 'setup', items: [UNKNOWN_TYPE] }] }), { installMode: 'unmanaged' },
        );
        expect([res.status, res.payload.error.code]).toEqual([422, 'UNMANAGED_INSTALL_UNCOPYABLE']);
    });

    // No conversion of the chain rewrites an app's menu today, so the engine's converter is replaced here.
    it('the CONVERTED body is judged: an old spelling the forward conversion repairs installs', async () => {
        const convert = (b: Bag): Bag => JSON.parse(JSON.stringify(b).replaceAll('"hologram"', '"separator"').replaceAll(',"label":"Bad"', ''));
        const h = await start({ convert });
        const res = await h.install(body({ apps: [app({ navigation: [GOOD, UNKNOWN_TYPE] })] }));
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
    });

    it('control: a good menu installs, and so does an app with another fault', async () => {
        const h = await start();
        expect((await h.install(body())).status).toBe(200);
        expect((await h.install(body({ id: 'com.example.other', namespace: 'other', objects: [], apps: [app({ name: 'other_app', navigation: [], branding: { nope: 1 } })] }))).status).toBe(200);
        expect(h.registeredApp('other_app')).toBeDefined();
    });
});

describe('[#46064] a package that is installed already', () => {
    it('with a broken menu still loads at the next start, and the log reports the app and the contribution', async () => {
        // Installed before the door refused it: the ledger entry a good install writes, its menus then broken.
        expect((await (await start()).install(body())).status).toBe(200);
        const file = join(dir, readdirSync(dir)[0]!);
        const entry = JSON.parse(readFileSync(file, 'utf8'));
        entry.manifest.apps[0].navigation.push(UNKNOWN_TYPE);
        entry.manifest.navigationContributions = [{ app: 'setup', items: [UNKNOWN_TYPE] }];
        writeFileSync(file, JSON.stringify(entry));
        errorLines = [];

        const h = await start();
        expect(h.registeredAtStart).toContain(ID);
        expect(h.registeredApp('helpdesk_app')?.navigation).toHaveLength(2);
        expect(h.contributionsTo('setup')).toHaveLength(1);
        const reported = errorLines.filter((l) => l.includes('[metadata_spec_invalid]'));
        expect(reported).toHaveLength(2);
        expect(reported.some((l) => l.includes('app/helpdesk_app'))).toBe(true);
        expect(reported.some((l) => l.includes(`navigationContributions[0] of package '${ID}' to app/setup`))).toBe(true);
    });
});
