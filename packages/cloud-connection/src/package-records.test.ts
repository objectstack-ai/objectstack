// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48201] Several servers over ONE database, each with a disk of its own: what
 * was installed, removed or switched off on one of them is what every other
 * one starts with.
 *
 * ## What is real here
 *
 * The engine (`ObjectKernel` + `ObjectQLPlugin`), the SQL driver, the
 * install-local door and its routes, the package-state store and both plugins'
 * lifecycles. A "server" is a fresh kernel, a fresh `OS_HOME` and its own
 * connection to one SQLite file; the driver answers `transportMode: 'remote'`,
 * as the libSQL driver does for a database on a server, which is what makes the
 * database a shared one. The same start over a real PostgreSQL, through
 * `os serve`, is in `packages/cli/test/installed-app-drift-report-45343`.
 *
 * ## What these cases pin
 *
 *   - which drivers open a shared database, and that a local file is not one;
 *   - an install made on one server is listed and registered on the others, and
 *     again on a server whose disk is new; an upgrade replaces an older copy;
 *   - a removed package stays removed on a server that still has its file;
 *   - the installs a server holds from before the table come in once, the
 *     table deciding when both know the package;
 *   - a later install an operator copied into a ledger is taken, and a file the
 *     table held before is not, whatever time it carries;
 *   - a file the disk refuses holds up no other package, and is named;
 *   - a change one of the two stores refuses is kept by neither;
 *   - a switch-off holds on every server, and a switch back on holds too;
 *   - a database connected after the switches were read: the file, and a warning;
 *   - an install the database refuses leaves nothing behind;
 *   - a table that cannot be read: an error, and the server's own files load;
 *   - a boot that only reads (`os migrate`) sees the table's installs and
 *     writes neither the table nor the ledger;
 *   - CONTROL: on a local database file, and with a storage directory the host
 *     named, the files are the store and the table stays empty.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// Paid at module top, never inside a clocked `it`: the plugins load it lazily.
import '@objectstack/runtime';
import { ObjectKernel } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';

import { installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';
import { LocalManifestSource } from './local-manifest-source.js';
import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { PACKAGE_RECORD_OBJECT, PackageRecords, databaseIsShared, packageRecordId } from './package-records.js';
import { SharedPackageStatePlugin } from './shared-package-state.js';

type Bag = Record<string, any>;
type Handler = (c: any) => Promise<any>;
type Store = { loadDisabledPackageIds(env?: string): Promise<string[]>; setPackageDisabled(env: string | undefined, id: string, off: boolean): Promise<void> };

const ROUTE = '/api/v1/marketplace/install-local';
const APP = 'com.acme.routing';

const app = (version: string, id = APP): Bag => {
    const namespace = id.split('.').pop()!;
    return {
        id, name: namespace, namespace, type: 'app', version,
        objects: [{ name: `${namespace}_stop`, label: 'Stop', fields: { title: { name: 'title', type: 'text', label: 'Title' } } }],
    };
};
const entry = (version: string, id = APP): Bag => ({
    packageId: id, versionId: version, manifestId: id, version, manifest: app(version, id),
    installedAt: '2026-12-01T00:00:00.000Z', installedBy: 'admin', withSampleData: false,
});

let root: string;
let database: string;
const kernels: ObjectKernel[] = [];
const drivers: SqlDriver[] = [];

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'os-48201-'));
    database = join(root, 'shared.db');
});
afterEach(async () => {
    for (const kernel of kernels.splice(0)) if (kernel.getState() === 'running') await kernel.shutdown().catch(() => {});
    for (const driver of drivers.splice(0)) await driver.disconnect().catch(() => {});
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
});

const diskOf = (server: string): string => join(root, server);
const installsOn = (server: string): string => join(diskOf(server), 'installed-packages');
/** What `server`'s own ledger directory records, as `id@version`. */
const filesOn = (server: string): string[] =>
    new LocalManifestSource(installsOn(server)).list().entries.map((e) => `${e.manifestId}@${e.version}`).sort();
const putFile = (server: string, record: Bag): void => {
    mkdirSync(installsOn(server), { recursive: true });
    writeFileSync(join(installsOn(server), `${record.manifestId}.json`), JSON.stringify(record, null, 2));
};
/** A new container: nothing of its disk is left. */
const newDisk = (server: string): void => rmSync(diskOf(server), { recursive: true, force: true });

async function open(shared = true): Promise<SqlDriver> {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: database }, useNullAsDefault: true });
    if (shared) Object.defineProperty(driver, 'transportMode', { value: 'remote' });
    await driver.connect();
    drivers.push(driver);
    return driver;
}

interface StartOptions { shared?: boolean; lateDriver?: boolean; storageDir?: string; faulty?(driver: SqlDriver): void }

/** Start `server`: its disk, its connection, and the composition `os serve` mounts for packages. */
async function start(server: string, opts: StartOptions = {}) {
    vi.stubEnv('OS_HOME', diskOf(server));
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as never);
    kernels.push(kernel);
    await kernel.use(new ObjectQLPlugin());
    await kernel.bootstrap();
    const ql = kernel.getService<ObjectQL>('objectql');
    (ql.registry as { logLevel?: string }).logLevel = 'silent';
    const driver = await open(opts.shared ?? true);
    opts.faulty?.(driver);
    if (!opts.lateDriver) ql.registerDriver(driver, true);

    const routes = new Map<string, Handler>();
    const on = (method: string) => (path: string, handler: Handler) => routes.set(`${method} ${path}`, handler);
    const hooks: Array<() => Promise<void>> = [];
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const services: Bag = {
        manifest: kernel.getService('manifest'),
        auth: installerAuthService(),
        'http-server': { getRawApp: () => ({ get: on('GET'), post: on('POST'), delete: on('DELETE') }) },
        objectql: withInstallerGrants({
            convertPackageBodyForward: (body: unknown) => ql.convertPackageBodyForward(body),
            registry: ql.registry,
            get manifests() { return (ql as unknown as Bag).manifests; },
            getDefaultDriverName: () => ql.getDefaultDriverName(),
            getDriverByName: (name: string) => ql.getDriverByName(name),
            syncSchemas: async () => undefined,
        }),
    };
    const ctx = {
        hook: (_event: string, handler: () => Promise<void>) => { hooks.push(handler); },
        getService: (name: string) => {
            if (!(name in services)) throw new Error(`no ${name}`);
            return services[name];
        },
        registerService: (name: string, service: unknown) => { services[name] = service; },
        logger,
    };

    const state = new SharedPackageStatePlugin();
    const door = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: opts.storageDir });
    (door as unknown as Bag).bindArtifactHandlers = async () => undefined;
    await state.init(ctx as never);
    await door.init(ctx as never);
    const store = services['package-state-store'] as Store | undefined;
    // `AppPlugin.init()` asks here: before the schema sync and the installs.
    const offAtBoot = store ? await store.loadDisabledPackageIds(undefined) : undefined;
    await services['marketplace-install-local'].takeSharedInstalls();
    const filesBeforeSync = filesOn(server);
    // A project's own `DriverPlugin`: `ObjectQLPlugin.start()` takes its driver.
    if (opts.lateDriver) ql.registerDriver(driver, true);
    await ql.syncSchemas();
    await state.start(ctx as never);
    await door.start(ctx as never);
    for (const hook of hooks) await hook();

    const call = (route: string, body?: Bag, params: Record<string, string> = {}) => routes.get(route)!({
        req: {
            url: `http://localhost:3000${ROUTE}`, raw: new Request(`http://localhost:3000${ROUTE}`),
            json: async () => body, param: (key: string) => params[key],
        },
        json: (payload: any, status?: number) => ({ payload, status: status ?? 200 }),
    });
    return {
        ql, ctx, door, logger, store, offAtBoot, filesBeforeSync,
        install: (body: Bag) => call(`POST ${ROUTE}`, body),
        uninstall: (manifestId: string) => call(`DELETE ${ROUTE}/:manifestId`, undefined, { manifestId }),
        listed: async (): Promise<string[]> => {
            const res = await call(`GET ${ROUTE}`);
            expect(res.status, JSON.stringify(res.payload)).toBe(200);
            return (res.payload.data.items as Bag[]).map((i) => `${i.manifestId}@${i.version}`).sort();
        },
        /** The version the engine registered, as an opened app would be served. */
        serves: (id = APP) => ql.registry.getPackage(id)?.manifest?.version,
    };
}

async function installed(server: Awaited<ReturnType<typeof start>>, manifest: Bag): Promise<void> {
    const res = await server.install({ manifest });
    expect(res.status, JSON.stringify(res.payload)).toBe(200);
}
const rows = async (): Promise<Bag[]> => (await open()).find(PACKAGE_RECORD_OBJECT, {} as never) as Promise<Bag[]>;

describe('which databases are shared', () => {
    it.each([
        ['PostgreSQL', { dialectName: 'postgres' }, true],
        ['MySQL', { dialectName: 'mysql' }, true],
        ['a remote libSQL database', { dialectName: 'sqlite', transportMode: 'remote' }, true],
        ['an embedded libSQL replica', { dialectName: 'sqlite', transportMode: 'replica' }, true],
        ['a local file', { dialectName: 'sqlite', transportMode: 'local' }, false],
        ['SQLite', { dialectName: 'sqlite' }, false],
        ['a driver that says neither', {}, false],
        ['no driver', undefined, false],
    ])('%s: %s', (_label, driver, shared) => expect(databaseIsShared(driver)).toBe(shared));

    it('the real SQL driver over a local file is not', async () => {
        expect(databaseIsShared(await open(false))).toBe(false);
    });
});

describe('servers over one database, each with its own disk (#48201)', () => {
    it('an app installed on one is listed and registered on the others, and again on a new disk', async () => {
        const first = await start('a');
        await installed(first, app('1.0.0'));
        expect(filesOn('a')).toEqual([`${APP}@1.0.0`]);

        for (const server of ['b', 'c']) {
            const other = await start(server);
            // Known before the start phase, whose drift report reads the ledger.
            expect(other.filesBeforeSync).toEqual([`${APP}@1.0.0`]);
            expect(await other.listed()).toEqual([`${APP}@1.0.0`]);
            expect(other.serves()).toBe('1.0.0');
            expect(other.logger.error).not.toHaveBeenCalled();
        }

        newDisk('a');
        const again = await start('a');
        expect(await again.listed()).toEqual([`${APP}@1.0.0`]);
        expect(again.serves()).toBe('1.0.0');
    });

    it('an upgrade made on one replaces the older copy another holds', async () => {
        await installed(await start('a'), app('1.0.0'));
        await start('b');
        await installed(await start('a'), app('2.0.0'));
        expect(filesOn('b')).toEqual([`${APP}@1.0.0`]);

        const other = await start('b');
        expect(filesOn('b')).toEqual([`${APP}@2.0.0`]);
        expect(other.serves()).toBe('2.0.0');
    });

    it('a start with nothing changed writes no file and no row', async () => {
        await installed(await start('a'), app('1.0.0'));
        await start('b');
        const before = JSON.stringify(await rows());
        const again = await start('b');
        expect(JSON.stringify(await rows())).toBe(before);
        expect(again.logger.info.mock.calls.flat().join('\n')).not.toMatch(/from the database|in the database/);
    });

    it('an app removed on one stays removed on a server that still has its file, until it is installed again', async () => {
        const first = await start('a');
        await installed(first, app('1.0.0'));
        await start('b');
        const removed = await first.uninstall(APP);
        expect(removed.status, JSON.stringify(removed.payload)).toBe(200);
        expect(filesOn('b')).toEqual([`${APP}@1.0.0`]);

        const other = await start('b');
        expect(await other.listed()).toEqual([]);
        expect(other.serves()).toBeUndefined();
        expect(filesOn('b')).toEqual([]);
        // The row stays, without the package body.
        expect(await rows()).toMatchObject([{ package_id: APP, install_state: 'removed', install_record: null }]);

        await installed(other, app('1.1.0'));
        expect((await start('a')).serves()).toBe('1.1.0');
    });

    it('the installs a server holds from before the table come in once, and the table decides after that', async () => {
        putFile('a', entry('1.0.0'));
        const first = await start('a');
        expect(first.serves()).toBe('1.0.0');
        expect(first.logger.info.mock.calls.flat().join('\n')).toContain(`stored 1 installed package(s) in the database, where every replica reads them: ${APP}`);

        // Another server with an older copy, and an app only it knows.
        putFile('b', entry('0.9.0'));
        putFile('b', entry('3.0.0', 'com.acme.depot'));
        const other = await start('b');
        expect(await other.listed()).toEqual(['com.acme.depot@3.0.0', `${APP}@1.0.0`]);
        expect((await start('c')).serves('com.acme.depot')).toBe('3.0.0');
    });

    it('a later install copied into the ledger by hand is taken, by a start and by a boot that only reads', async () => {
        await installed(await start('a'), app('1.0.0'));
        const later = { ...entry('2.0.0'), installedAt: new Date(Date.now() + 60_000).toISOString() };
        putFile('a', later);
        vi.stubEnv('OS_HOME', diskOf('a'));
        const driver = await open();
        const reading = await new PackageRecords(() => driver).readingLedger(new LocalManifestSource());
        expect(reading.listWithoutAdopting().entries.map((e) => e.version)).toEqual(['2.0.0']);

        const again = await start('a');
        expect(again.filesBeforeSync).toEqual([`${APP}@2.0.0`]);
        expect(again.serves()).toBe('2.0.0');
        expect((await start('b')).serves()).toBe('2.0.0');
    });

    it('a file the table held before is an old copy, though the server that made it has a clock far ahead', async () => {
        vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 86_400_000 });
        try { await installed(await start('a'), app('1.0.0')); } finally { vi.useRealTimers(); }
        await start('b');
        // Reinstalled, and removed and installed again: both are changes made since.
        await installed(await start('c'), app('2.0.0'));
        expect((await start('a')).serves()).toBe('2.0.0');
        const third = await start('c');
        expect((await third.uninstall(APP)).status).toBe(200);
        await installed(third, app('3.0.0'));
        vi.stubEnv('OS_HOME', diskOf('b'));
        const driver = await open();
        const reading = await new PackageRecords(() => driver).readingLedger(new LocalManifestSource());
        expect(reading.listWithoutAdopting().entries.map((e) => e.version)).toEqual(['3.0.0']);
        expect((await start('b')).serves()).toBe('3.0.0');
        expect((await start('a')).serves()).toBe('3.0.0');
    });

    it('a record of a removed app copied in by hand is deleted: the removal is taken back by an install', async () => {
        const first = await start('a');
        await installed(first, app('1.0.0'));
        await first.uninstall(APP);
        putFile('a', { ...entry('2.0.0'), installedAt: new Date(Date.now() + 60_000).toISOString() });
        expect((await start('a')).serves()).toBeUndefined();
        expect(filesOn('a')).toEqual([]);
    });

    it('a file the disk refuses holds up no other app, and the log names the app and the directory', async () => {
        const first = await start('a');
        for (const id of [APP, 'com.acme.depot', 'com.acme.yard']) await installed(first, app('1.0.0', id));
        await first.uninstall('com.acme.yard');
        putFile('b', entry('1.0.0', 'com.acme.yard'));
        const { writeText, remove } = LocalManifestSource.prototype;
        const write = vi.spyOn(LocalManifestSource.prototype, 'writeText').mockImplementation(function (this: LocalManifestSource, id, body) {
            if (id === APP) throw new Error('EROFS: read-only file system');
            writeText.call(this, id, body);
        });
        const unlink = vi.spyOn(LocalManifestSource.prototype, 'remove').mockImplementation(function (this: LocalManifestSource, id) {
            if (id === 'com.acme.yard') throw new Error('EROFS: read-only file system');
            return remove.call(this, id);
        });
        try {
            const other = await start('b');
            expect(other.serves('com.acme.depot')).toBe('1.0.0');
            const said = other.logger.error.mock.calls.flat().join('\n');
            expect(said).toContain(`'${APP}' could not be brought in step with the database: EROFS`);
            expect(said).toContain(`'com.acme.yard' could not be brought in step`);
            expect(said).toContain(`Make ${installsOn('b')} writable`);
            expect(said).not.toContain('could not be read from the database');
        } finally { write.mockRestore(); unlink.mockRestore(); }
    });

    it('two servers that bring the same app at once: one is stored, and both hold that one', async () => {
        await start('seed');
        putFile('a', entry('1.0.0'));
        putFile('b', entry('1.1.0'));
        const [a, b] = await Promise.all(['a', 'b'].map(async (server) => {
            const driver = await open();
            return new PackageRecords(() => driver).bringLedgerInStep(new LocalManifestSource(installsOn(server)));
        }));
        expect([...a!.stored, ...b!.stored]).toEqual([APP]);
        expect(filesOn('a')).toEqual(filesOn('b'));
        expect(await rows()).toHaveLength(1);
    });

    it('a file that does not parse is left and reported, and restored when the table holds that app', async () => {
        await installed(await start('a'), app('1.0.0'));
        mkdirSync(installsOn('b'), { recursive: true });
        writeFileSync(join(installsOn('b'), `${APP}.json`), '{ cut off');
        writeFileSync(join(installsOn('b'), 'com.acme.broken.json'), '{ cut off');
        const other = await start('b');
        expect(other.serves()).toBe('1.0.0');
        expect(readFileSync(join(installsOn('b'), 'com.acme.broken.json'), 'utf8')).toBe('{ cut off');
        expect(await rows()).toHaveLength(1);
    });

    it('an install the database refuses leaves no file, no row and an answer that is not a success', async () => {
        const server = await start('a', {
            faulty: (driver) => { vi.spyOn(driver, 'upsert').mockRejectedValue(new Error('connection lost')); },
        });
        const res = await server.install({ manifest: app('1.0.0') }).catch((err: unknown) => ({ status: 500, payload: String(err) }));
        expect(res.status).toBeGreaterThanOrEqual(500);
        expect(filesOn('a')).toEqual([]);
        expect(await rows()).toEqual([]);
    });

    it('a change the disk or the database refuses is kept by neither, and the next start is as before', async () => {
        const server = await start('a');
        await installed(server, app('1.0.0'));
        const refused = async (act: () => Promise<Bag>): Promise<void> => {
            const res = await act().catch((err: unknown) => ({ status: 500, payload: String(err) }));
            expect(res.status, JSON.stringify(res.payload)).toBe(500);
            expect(await rows()).toMatchObject([{ package_id: APP, install_state: 'installed' }]);
            expect(filesOn('a')).toEqual([`${APP}@1.0.0`]);
        };
        const full = () => { throw new Error('ENOSPC: no space left on device'); };
        const write = vi.spyOn(LocalManifestSource.prototype, 'write').mockImplementation(full);
        await refused(() => server.install({ manifest: app('2.0.0') }));
        write.mockRestore();
        const unlink = vi.spyOn(LocalManifestSource.prototype, 'remove').mockImplementation(full);
        await refused(() => server.uninstall(APP));
        unlink.mockRestore();
        for (const driver of drivers) vi.spyOn(driver, 'upsert').mockRejectedValue(new Error('connection lost'));
        await refused(() => server.install({ manifest: app('2.0.0') }));
        await refused(() => server.uninstall(APP));
        expect(server.serves()).toBeDefined();
        expect((await start('b')).serves()).toBe('1.0.0');
    });

    it('a table that cannot be read: an error that says so, and the server\'s own files load', async () => {
        await installed(await start('a'), app('1.0.0'));
        const again = await start('a', {
            faulty: (driver) => {
                const find = driver.find.bind(driver);
                vi.spyOn(driver, 'find').mockImplementation(async (object: string, ...rest: any[]) => {
                    if (object === PACKAGE_RECORD_OBJECT) throw new Error('permission denied');
                    return (find as any)(object, ...rest);
                });
            },
        }).catch((err: unknown) => err as Error);
        // The switches are read first, and a boot that cannot know them does not go on.
        expect(again).toBeInstanceOf(Error);

        const records = new PackageRecords(() => ({
            find: async () => { throw new Error('permission denied'); }, create: async () => ({}), upsert: async () => ({}),
        }) as never);
        await expect(records.bringLedgerInStep(new LocalManifestSource(installsOn('a')))).rejects.toThrow('permission denied');
        expect(filesOn('a')).toEqual([`${APP}@1.0.0`]);
    });
});

describe('a package switched off (#48201)', () => {
    it('is off on every server, on a new disk too, and on again once it is switched on', async () => {
        const first = await start('a');
        await first.store!.setPackageDisabled(undefined, APP, true);
        expect((await start('b')).offAtBoot).toEqual([APP]);
        newDisk('a');
        const again = await start('a');
        expect(again.offAtBoot).toEqual([APP]);

        await again.store!.setPackageDisabled(undefined, APP, false);
        expect((await start('b')).offAtBoot).toEqual([]);
    });

    it('a switch and an install share one row and leave each other alone', async () => {
        const server = await start('a');
        await installed(server, app('1.0.0'));
        await server.store!.setPackageDisabled(undefined, APP, true);
        expect(await rows()).toMatchObject([{ id: packageRecordId(APP), package_id: APP, install_state: 'installed', switched: 'off' }]);
        expect((await start('b')).serves()).toBe('1.0.0');
    });

    it('a package with only a switch takes an install this server holds as a file', async () => {
        const first = await start('a');
        await first.store!.setPackageDisabled(undefined, APP, true);
        putFile('b', entry('1.0.0'));
        await start('b');
        expect(await rows()).toMatchObject([{ install_state: 'installed', switched: 'off' }]);
    });

    it('switching on a package nobody switched off writes nothing', async () => {
        const server = await start('a');
        await server.store!.setPackageDisabled(undefined, APP, false);
        expect(await rows()).toEqual([]);
    });

    it('a database connected only at start keeps the switches in the file, and the server says so', async () => {
        const late = await start('a', { lateDriver: true });
        expect(late.store).toBeUndefined();
        expect(late.logger.warn.mock.calls.flat().join('\n')).toContain('kept in a file under OS_HOME, on this server only');
        // The installs are asked for at every use, so they are in the table all the same.
        await installed(late, app('1.0.0'));
        expect((await start('b', { lateDriver: true })).serves()).toBe('1.0.0');
        for (const usual of [await start('b'), await start('c', { shared: false })]) {
            expect(usual.logger.warn.mock.calls.flat().join('\n')).not.toContain('OS_HOME, on this server only');
        }
    });

    it('what the file of an earlier release switched off stays off, and comes in once', async () => {
        const stateDir = join(diskOf('a'), 'package-state');
        vi.stubEnv('OS_HOME', diskOf('a'));
        const { FILE_PACKAGE_STATE_STORE } = await import('@objectstack/runtime');
        await FILE_PACKAGE_STATE_STORE.setPackageDisabled(undefined, APP, true);
        expect(existsSync(stateDir) && readdirSync(stateDir).length).toBeTruthy();

        expect((await start('a')).offAtBoot).toEqual([APP]);
        const other = await start('b');
        expect(other.offAtBoot).toEqual([APP]);
        await other.store!.setPackageDisabled(undefined, APP, false);
        // The old file still lists it; the table was asked since.
        expect((await start('a')).offAtBoot).toEqual([]);
    });
});

describe('a boot that only reads the deployment (#48201)', () => {
    const readOn = async (server: string) => {
        vi.stubEnv('OS_HOME', diskOf(server));
        const driver = await open();
        const ledger = new LocalManifestSource();
        return new PackageRecords(() => driver).readingLedger(ledger).then((reading) => ({ ledger, reading }));
    };

    it('finds the installs on a disk that holds none, and writes neither the ledger nor the table', async () => {
        await installed(await start('a'), app('1.0.0'));
        const before = JSON.stringify(await rows());
        const { reading } = await readOn('job');
        expect(reading.listWithoutAdopting().entries.map((e) => `${e.manifestId}@${e.version}`)).toEqual([`${APP}@1.0.0`]);
        expect(existsSync(diskOf('job'))).toBe(false);
        expect(JSON.stringify(await rows())).toBe(before);
    });

    it('reads the server\'s own ledger when it says what the table says, and not an app removed since', async () => {
        const first = await start('a');
        await installed(first, app('1.0.0'));
        const own = await readOn('a');
        expect(own.reading).toBe(own.ledger);

        await start('b');
        await first.uninstall(APP);
        putFile('b', entry('3.0.0', 'com.acme.depot'));
        const { reading } = await readOn('b');
        expect(reading.listWithoutAdopting().entries.map((e) => e.manifestId)).toEqual(['com.acme.depot']);
        expect(filesOn('b')).toEqual(['com.acme.depot@3.0.0', `${APP}@1.0.0`]);
    });

    it('a start asks before its kernel stands: the same installs and switches, and nothing is written anywhere (#48202)', async () => {
        const ask = async (server: string, offInFile: string[] = []) => {
            vi.stubEnv('OS_HOME', diskOf(server));
            const driver = await open();
            const { entries, off } = await new PackageRecords(() => driver).readBeforeStart(new LocalManifestSource(), offInFile);
            return { installs: entries.map((e) => `${e.manifestId}@${e.version}`).sort(), off: [...off].sort() };
        };
        // No server started yet: the table is not there, and is not made.
        expect(await ask('job')).toEqual({ installs: [], off: [] });
        expect(await (await open()).execute("SELECT name FROM sqlite_master WHERE type = 'table'")).toEqual([]);
        putFile('job', entry('3.0.0', 'com.acme.depot'));
        expect(await ask('job', ['com.acme.depot'])).toEqual({ installs: ['com.acme.depot@3.0.0'], off: ['com.acme.depot'] });
        newDisk('job');

        const first = await start('a');
        await installed(first, app('1.0.0'));
        await installed(first, app('2.0.0', 'com.acme.depot'));
        await first.store!.setPackageDisabled(undefined, APP, true);
        const before = JSON.stringify(await rows());
        const temporary = readdirSync(tmpdir()).filter((name) => name.startsWith('os-installed-packages-'));
        const both = ['com.acme.depot@2.0.0', `${APP}@1.0.0`];
        expect(await ask('job')).toEqual({ installs: both, off: [APP] });
        expect(JSON.stringify(await rows())).toBe(before);
        expect(existsSync(diskOf('job'))).toBe(false);
        expect(readdirSync(tmpdir()).filter((name) => name.startsWith('os-installed-packages-'))).toEqual(temporary);

        // The table's switch decides; the file's counts where the table has none.
        await first.store!.setPackageDisabled(undefined, APP, false);
        expect(await ask('a', [APP, 'com.acme.depot'])).toEqual({ installs: both, off: ['com.acme.depot'] });
    });
});

describe('CONTROL: where the files stay the store', () => {
    it('on a local database file nothing is written to the table and no store is registered', async () => {
        const server = await start('a', { shared: false });
        expect(server.store).toBeUndefined();
        await installed(server, app('1.0.0'));
        expect(await rows()).toEqual([]);
        expect((await start('a', { shared: false })).serves()).toBe('1.0.0');
        expect(await (await start('b', { shared: false })).listed()).toEqual([]);
    });

    it('with a storage directory the host named, the installs stay there', async () => {
        const storageDir = join(root, 'host-named');
        await installed(await start('a', { storageDir }), app('1.0.0'));
        expect(await rows()).toEqual([]);
        expect(new LocalManifestSource(storageDir).list().entries).toHaveLength(1);
    });
});
