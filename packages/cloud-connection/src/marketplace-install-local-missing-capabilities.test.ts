// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48202] An app that requires a service this server does not run is
 * installed, and the door says so: on the install, the dry run, the copy and
 * at each start, with the way to turn the service on. The plugin table is a
 * real `ObjectKernel`'s; the providers in it are stand-ins that carry the
 * registered name the shared table lists. The advice itself is followed word
 * for word on a real `os start` (the run is in the pull request).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// The plugin reaches `@objectstack/runtime` through a lazy `import()`; its first
// load is paid here, at module top, never inside a clocked `it`.
import { EMPTY_BOOT_STUB_ID } from '@objectstack/runtime';
import { CAPABILITY_PROVIDERS, CLOUD_TIER_PROVIDER_IDENTITIES, INSTALLED_APP_CAPABILITIES, ObjectKernel, resetCloudManagedForTesting } from '@objectstack/core';
import { installedAppsRequiring, MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { INSTALLED_APP_CAPABILITIES_SERVICE } from './marketplace-install-local-missing-capabilities.js';
import { LocalManifestSource } from './local-manifest-source.js';
import { installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';

type Bag = Record<string, any>;
const ROUTE = '/api/v1/marketplace/install-local';
const RULE = 'required-capability-not-running';
const APP = 'com.example.mini';

let dir: string;
let warn: ReturnType<typeof vi.fn>;

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mil-missing-capabilities-'));
    vi.stubEnv('OS_HOME', '/srv/os-home');
    vi.stubEnv('OS_TENANCY_POSTURE', undefined);
    vi.stubEnv('OS_CLOUD_MANAGED', undefined);
    vi.stubEnv('OS_CLOUD_URL', undefined);
    resetCloudManagedForTesting();
});
afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    vi.unstubAllEnvs();
    resetCloudManagedForTesting();
});

/** Start the door on a server that runs `running`, with what it installed before; `empty`: a server started with no app. */
async function start(running: string[], { empty = false, services = {} as Bag } = {}) {
    const kernel = new ObjectKernel({ gracefulShutdown: false } as any);
    const names = running.map((token) => (CAPABILITY_PROVIDERS[token]?.identities ?? CLOUD_TIER_PROVIDER_IDENTITIES[token])[0]);
    for (const name of [...names, ...(empty ? [`plugin.app.${EMPTY_BOOT_STUB_ID}`] : [])]) {
        await kernel.use({ name, version: '1.0.0', init: async () => undefined } as any);
    }
    const routes = new Map<string, (c: any) => Promise<any>>();
    const rawApp = {
        get: () => undefined,
        delete: () => undefined,
        post: (path: string, handler: (c: any) => Promise<any>) => routes.set(path, handler),
    };
    const held: Bag = {
        manifest: { register: async () => undefined, planUpgrade: async () => ({ plan: {}, environment: {} }) },
        auth: installerAuthService(),
        objectql: withInstallerGrants({
            syncSchemas: async () => undefined,
            manifests: new Map(),
            registry: { getAllPackages: () => [], getNamespaceOwners: () => [], getPackage: () => undefined },
        }),
        'http-server': { getRawApp: () => rawApp },
        ...services,
    };
    warn = vi.fn();
    let ready: (() => Promise<void>) | undefined;
    const ctx = {
        getKernel: () => kernel,
        hook: (_: string, handler: () => Promise<void>) => { ready = handler; },
        getService: (name: string) => {
            if (held[name] === undefined) throw new Error(`no ${name}`);
            return held[name];
        },
        logger: { info: () => undefined, warn, error: vi.fn() },
    };
    await new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir }).start(ctx as any);
    await ready!();
    return async (body: Bag): Promise<Bag> => {
        const res = await routes.get(ROUTE)!({
            req: { url: `http://localhost${ROUTE}`, raw: new Request(`http://localhost${ROUTE}`), json: async () => body, param: () => undefined },
            json: (payload: unknown, status = 200) => ({ payload, status }),
        });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        return res.payload.data;
    };
}

const app = (requires?: string[], extra: Bag = {}) => ({
    manifest: { id: APP, namespace: 'mini', version: '1.0.0', type: 'app', name: 'Mini', ...(requires ? { requires } : {}), ...extra },
});
const said = (data: Bag) => (data.advisories ?? []).filter((a: Bag) => a.rule === RULE);
const logged = () => warn.mock.calls.map(([line]) => String(line)).filter((line) => line.includes(' requires '));

describe('what an install answers', () => {
    it('names what is required and not running, and the file to edit on a server started with no app', async () => {
        const install = await start(['sharing'], { empty: true });
        const [only, ...more] = said(await install(app(['automation', 'triggers', 'sharing'])));
        expect(more).toEqual([]);
        expect(only).toEqual({
            rule: RULE,
            severity: 'warning',
            where: `package "${APP}"`,
            path: 'requires',
            packageId: APP,
            capabilities: [{ capability: 'automation', edition: 'open' }, { capability: 'triggers', edition: 'open' }],
            message: `"${APP}" requires "automation" and "triggers", which this server does not run: its flows do not run.`,
            hint: 'To turn this on, add "automation" and "triggers" to the `requires` list in the file '
                + `${join('/srv/os-home', 'dist', 'objectstack.json')} on the server, then restart the server.`,
        });
        expect(logged()).toEqual([`[MarketplaceInstallLocal] ${only.message} ${only.hint}`]);
    });

    it('on a server that starts from an app, points at that app', async () => {
        const [only] = said(await (await start(['automation']))(app(['automation', 'triggers', 'approvals'])));
        expect(only.message).toContain('its flows do not start by themselves and its approvals do not start');
        expect(only.hint).toContain('add "triggers" and "approvals" to the `requires` list of the app this server starts from');
    });

    it('what this edition does not have is said as that, with no advice to follow', async () => {
        const answers = said(await (await start([]))(app(['audit', 'ai', 'governance'])));
        expect(answers.map((a: Bag) => a.capabilities)).toEqual([
            [{ capability: 'audit', edition: 'open' }],
            [{ capability: 'ai', edition: 'cloud' }, { capability: 'governance', edition: 'cloud' }],
        ]);
        expect(answers[1].message).toContain('"ai" and "governance", which this edition of ObjectStack does not have');
        expect(answers[1].hint).toBe('This cannot be turned on on this server.');
    });

    it('where someone else provides the environment, nothing is said of an edition', async () => {
        vi.stubEnv('OS_CLOUD_MANAGED', '1');
        const [only, ...more] = said(await (await start([], { empty: true }))(app(['automation', 'ai', 'governance'])));
        expect(more).toEqual([]);
        expect(only).toMatchObject({
            hosted: true,
            capabilities: [
                { capability: 'automation', edition: 'open' }, { capability: 'ai', edition: 'cloud' }, { capability: 'governance', edition: 'cloud' },
            ],
            message: `"${APP}" requires "automation", "ai" and "governance", which this server does not run: its flows do not run.`,
            hint: 'Whoever provides this environment has to turn this on.',
        });
    });

    it('with no control plane, push is never among the names to add', async () => {
        const hint = async (requires: string[], empty: boolean) => said(await (await start([], { empty }))(app(requires)))[0].hint;
        expect(await hint(['push'], true)).toMatch(/^To turn this on, add "push" to /);
        vi.stubEnv('OS_CLOUD_URL', 'off');
        const never = '"push" cannot be turned on on this server as it is started: it has no control plane.';
        expect(await hint(['push'], true)).toBe(never);
        const both = await hint(['automation', 'push'], true);
        expect(both).toMatch(/^To turn this on, add "automation" to the `requires` list in the file /);
        expect(both.endsWith(`then restart the server. ${never}`)).toBe(true);
        expect(await hint(['push'], false)).toBe(
            'Add "push" to the `requires` list of the app this server starts from, and set up a push transport of its own in that app: this server has no control plane.',
        );
    });

    it('a service an item of the package needs counts as required', async () => {
        const source = { name: 'mini_docs', label: 'Docs', object: 'mini_note', contentFields: ['name'] };
        const [only] = said(await (await start([]))({ ...app(), manifest: { ...app().manifest, knowledgeSources: [source] } }));
        expect(only.capabilities).toEqual([{ capability: 'knowledge', edition: 'open' }]);
    });

    it.each([
        ['it requires nothing', undefined],
        ['all it requires runs, a cloud service its host mounts included', ['automation', 'ai-seat']],
        ['nothing here can say whether it runs', ['auth', 'ui', 'i18n', 'hierarchy-security', 'a-later-release']],
    ])('no key when %s', async (_, requires) => {
        const install = await start(['automation', 'ai-seat']);
        expect(await install(app(requires))).not.toHaveProperty('advisories');
        expect(await install({ ...app(requires), dryRun: true })).not.toHaveProperty('advisories');
        expect(logged()).toEqual([]);
    });

    it('a dry run answers the same and logs nothing; so does an upgrade', async () => {
        const install = await start([]);
        const first = said(await install({ ...app(['approvals']), dryRun: true }));
        expect(first).toHaveLength(1);
        expect(logged()).toEqual([]);
        expect(said(await install(app(['approvals'])))).toEqual(first);
        expect(said(await install(app(['approvals'], { version: '1.1.0' })))).toEqual(first);
    });

    it('an unmanaged copy answers it too', async () => {
        const importUnmanagedPackage = async () => ({
            sourcePackageId: APP, targetPackageId: `${APP}-copy`, namespace: 'mini', copiedCount: 0, copied: [], strippedLocks: [],
        });
        const install = await start([], { services: { protocol: { importUnmanagedPackage, getMetaItems: async () => ({ items: [] }) } } });
        const data = await install({ ...app(['approvals'], { installModes: ['unmanaged'] }), installMode: 'unmanaged' });
        expect(said(data)).toHaveLength(1);
    });
});

describe('what a start says', () => {
    it('one line for each installed app that lacks something, and none for the others', async () => {
        const install = await start([]);
        await install(app(['automation', 'ai']));
        await install(app(['sharing'], { id: 'com.example.plain', namespace: 'plain' }));
        await start(['sharing'], { empty: true });
        const lines = logged();
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain(`"${APP}" requires "automation"`);
        expect(lines[0]).toContain('then restart the server.');
        expect(lines[0]).toContain(`"${APP}" requires "ai"`);
        // Turned on, and the line is gone.
        await start(['sharing', 'automation'], { services: { ai: {}, 'agent-run-dispatcher': {} } });
        expect(logged().join()).not.toContain('"automation"');
    });
});

describe('on a server whose next start mounts what an installed app requires', () => {
    const byStart = (...failed: string[]) => ({
        services: { [INSTALLED_APP_CAPABILITIES_SERVICE]: { capabilities: INSTALLED_APP_CAPABILITIES, notLoaded: new Set(failed) } },
    });
    const SCHEDULED = 'The scheduled flows of apps that are installed already start then, too.';

    it('the install asks for a restart, for the three and for nothing else', async () => {
        const [only, ...more] = said(await (await start([], { empty: true, ...byStart() }))(app(['automation', 'audit', 'approvals'])));
        expect(more).toEqual([]);
        expect(only.capabilities).toEqual([
            { capability: 'automation', edition: 'open', atRestart: true },
            { capability: 'audit', edition: 'open' },
            { capability: 'approvals', edition: 'open', atRestart: true },
        ]);
        expect(only.hint).toBe(
            `After the install, restart the server: it turns on "automation" and "approvals" at its next start. ${SCHEDULED} `
            + 'To turn this on, add "audit" to the `requires` list in the file '
            + `${join('/srv/os-home', 'dist', 'objectstack.json')} on the server, then restart the server.`,
        );
    });

    it('a restart is not promised where the start cannot ask the database that holds the installs', async () => {
        const hintOn = async (driver: Bag, databaseNotAsked: boolean) => {
            const services: Bag = byStart().services;
            Object.assign(services[INSTALLED_APP_CAPABILITIES_SERVICE], { databaseNotAsked });
            services.objectql = withInstallerGrants({
                syncSchemas: async () => undefined,
                manifests: new Map(),
                registry: { getAllPackages: () => [], getNamespaceOwners: () => [], getPackage: () => undefined },
                getDefaultDriverName: () => 'sql',
                getDriverByName: () => driver,
            });
            const [only] = said(await (await start([], { services }))(app(['automation'])));
            return only;
        };
        const onServer = { dialectName: 'postgres', find: async () => [], create: async () => ({}), upsert: async () => ({}) };
        const own = await hintOn(onServer, true);
        expect(own.capabilities).toEqual([{ capability: 'automation', edition: 'open' }]);
        expect(own.hint).not.toContain('at its next start');
        expect((await hintOn(onServer, false)).capabilities[0].atRestart).toBe(true);
        // On a local file the installs are on the disk, whoever connects it.
        expect((await hintOn({ dialectName: 'sqlite' }, true)).capabilities[0].atRestart).toBe(true);
    });

    it('approvals alone start no scheduled flow', async () => {
        const [only] = said(await (await start([], byStart()))(app(['approvals'])));
        expect(only.hint).toBe('After the install, restart the server: it turns on "approvals" at its next start.');
    });

    it('says when the last start could not load it', async () => {
        const [only] = said(await (await start([], byStart('automation')))(app(['automation'])));
        expect(only.hint).toContain('The last start could not load "automation". Its log says why, and that has to be repaired first.');
    });

    it('an unmanaged copy keeps the advice to edit the list: its requires is stored nowhere', async () => {
        const importUnmanagedPackage = async () => ({
            sourcePackageId: APP, targetPackageId: `${APP}-copy`, namespace: 'mini', copiedCount: 0, copied: [], strippedLocks: [],
        });
        const { services } = byStart();
        const install = await start([], { services: { ...services, protocol: { importUnmanagedPackage, getMetaItems: async () => ({ items: [] }) } } });
        const [only] = said(await install({ ...app(['approvals'], { installModes: ['unmanaged'] }), installMode: 'unmanaged' }));
        expect(only.capabilities).toEqual([{ capability: 'approvals', edition: 'open' }]);
        expect(only.hint).toMatch(/^To turn this on, add "approvals" to /);
    });

    it('where someone else provides the environment, the answer is as before', async () => {
        vi.stubEnv('OS_CLOUD_MANAGED', '1');
        const [only] = said(await (await start([], byStart()))(app(['automation'])));
        expect(only.capabilities).toEqual([{ capability: 'automation', edition: 'open' }]);
        expect(only.hint).toBe('Whoever provides this environment has to turn this on.');
    });

    it('a start names only what it does not mount itself', async () => {
        await (await start([]))(app(['automation', 'audit']));
        await start([], byStart());
        expect(logged()).toHaveLength(1);
        expect(logged()[0]).toContain(`"${APP}" requires "audit"`);
        expect(logged()[0]).not.toContain('"automation"');
    });
});

describe('what a start reads off the ledger', () => {
    const entry = (manifestId: string, manifest: unknown) => writeFileSync(join(dir, `${manifestId}.json`), JSON.stringify({ manifestId, version: '1.0.0', manifest }));
    const read = (off: string[] = []) => Object.fromEntries(installedAppsRequiring(new LocalManifestSource(dir).listWithoutAdopting().entries, INSTALLED_APP_CAPABILITIES, new Set(off)));

    it('the three, by app, in a flat and a nested record and in the members of a bundle', () => {
        entry('a.flat', { id: 'a.flat', requires: ['automation', 'audit', 'ai'] });
        entry('b.nested', { id: 'b.nested', manifest: { id: 'b.nested', requires: ['automation', 'approvals'] } });
        const member = (id: string, requires?: string[]) => ({ manifest: { id, version: '1.0.0', type: 'module', name: id, ...(requires ? { requires } : {}) } });
        entry('c.bundle', { packages: [member('c.one', ['triggers']), member('c.two', ['approvals'])] });
        expect(read()).toEqual({ automation: ['a.flat', 'b.nested'], approvals: ['b.nested', 'c.bundle'], triggers: ['c.bundle'] });
        // What is switched off needs nothing: a module installed by itself, and of an app each of its modules.
        expect(read(['a.flat', 'b.nested'])).toEqual({ triggers: ['c.bundle'], approvals: ['c.bundle'] });
        expect(read(['a.flat', 'b.nested', 'c.two'])).toEqual({ triggers: ['c.bundle'] });
    });

    it('skips a file it cannot read, a record of another shape and an app this release does not load', () => {
        writeFileSync(join(dir, 'broken.json'), '{');
        writeFileSync(join(dir, 'null.json'), 'null');
        entry('text', 'no body');
        entry('number', { id: 'number', requires: 7 });
        entry('other.protocol', { id: 'other.protocol', requires: ['automation'], engines: { protocol: '^1' } });
        entry('good', { id: 'good', requires: ['automation'] });
        expect(read()).toEqual({ automation: ['good'] });
    });

    it('no ledger, nothing read and nothing written', () => {
        const absent = join(dir, 'absent');
        expect(installedAppsRequiring(new LocalManifestSource(absent).listWithoutAdopting().entries, INSTALLED_APP_CAPABILITIES, new Set()).size).toBe(0);
        expect(existsSync(absent)).toBe(false);
    });
});
