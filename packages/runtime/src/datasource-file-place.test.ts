// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An installed package's datasource names its file inside the server's data
 * directory; the project the server runs names any file of its own. Who
 * declared a datasource is what the boot and the install door know, and never
 * what the declaration says.
 *
 * Booted with the real engine, the real connection service and the real driver
 * factory, in a project directory of its own.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Plugin } from '@objectstack/core';
import type { DatasourceConnectionService } from '@objectstack/service-datasource';
import { Runtime } from './runtime.js';
import { DriverPlugin } from './driver-plugin.js';
import { AppPlugin } from './app-plugin.js';
import { connectPackageDatasources } from './declared-datasources.js';
import { LEGACY_DEFAULT_DB_FILENAMES, UNIFIED_DEFAULT_DB_FILENAME } from './resolve-project-database.js';

import '@objectstack/driver-sql';
import '@objectstack/metadata';
import '@objectstack/objectql';
import '@objectstack/service-datasource';

const BOOT_TIMEOUT = 60_000;
const DATA = join('.objectstack', 'data');
const startedIn = process.cwd();
let project: string;
let kernels: Array<{ stop?: () => Promise<void> }> = [];

beforeEach(() => {
    project = realpathSync(mkdtempSync(join(tmpdir(), 'ds-file-boot-')));
    mkdirSync(join(project, DATA), { recursive: true });
    process.chdir(project);
});
afterEach(async () => {
    for (const kernel of kernels) await kernel.stop?.();
    kernels = [];
    process.chdir(startedIn);
    rmSync(project, { recursive: true, force: true });
});

const store = (name: string, filename: string) => ({ name, label: name, driver: 'sqlite', autoConnect: true, config: { filename } });

const body = (id: string, namespace: string, datasources: unknown[]) =>
    ({ id, name: id, version: '1.0.0', type: 'app', namespace, datasources });

async function boot(bundle: Record<string, unknown>, before: Plugin[] = []) {
    const { ObjectQLPlugin } = await import('@objectstack/objectql');
    const { SqlDriver } = await import('@objectstack/driver-sql');
    const { DatasourceAdminServicePlugin, createDefaultDatasourceDriverFactory } = await import('@objectstack/service-datasource');
    const kernel = new Runtime({ cluster: false }).getKernel();
    kernels.push(kernel as never);
    await kernel.use(new DriverPlugin(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })));
    await kernel.use(new ObjectQLPlugin());
    const app = new AppPlugin(bundle);
    if (before.length === 0) await kernel.use(app);
    await kernel.use(new DatasourceAdminServicePlugin({ driverFactory: createDefaultDatasourceDriverFactory() }));
    if (before.length > 0) for (const plugin of [...before, app]) await kernel.use(plugin);
    await kernel.bootstrap();
    return { kernel, connection: kernel.getService<DatasourceConnectionService>('datasource-connection') };
}

const HOST = { id: 'com.test.host', name: 'Host', version: '1.0.0', type: 'app', namespace: 'host' };
const OUTSIDE = /by a relative path inside the server's data directory/;

describe('the file a declared datasource names, by who declares it', () => {
    it('on a boot: the project names any file, a package of its composition that is installed does not', async () => {
        const own = body('com.test.host', 'host', [store('host_files', 'own.db')]);
        const installed = body('com.test.pkg', 'pkg', [store('pkg_outside', 'pkg.db'), store('pkg_inside', join(DATA, 'pkg.db'))]);
        const { connection } = await boot({
            manifest: HOST,
            datasources: [...own.datasources, ...installed.datasources],
            packages: [{ manifest: own }, { manifest: installed, source: 'marketplace' }],
        });
        expect(connection.getConnectionState('host_files')).toMatchObject({ status: 'connected' });
        expect(connection.getConnectionState('pkg_inside')).toMatchObject({ status: 'connected' });
        expect(connection.getConnectionState('pkg_outside')).toMatchObject({ status: 'skipped-policy', reason: expect.stringMatching(OUTSIDE) });
        expect(existsSync('pkg.db')).toBe(false);
    }, BOOT_TIMEOUT);

    it('on a boot: a package whose entry states no source is the project\'s, and one name declared twice is judged by each declarer', async () => {
        const own = body('com.test.host', 'host', []);
        const composed = body('com.test.part', 'part', [store('part_files', 'part.db'), store('shared', 'shared.db')]);
        const installed = body('com.test.pkg', 'pkg', [store('shared', 'packaged.db')]);
        const { connection } = await boot({
            manifest: HOST,
            datasources: [...installed.datasources, ...composed.datasources],
            packages: [{ manifest: own }, { manifest: installed, source: 'marketplace' }, { manifest: composed }],
        });
        expect(connection.getConnectionState('part_files')).toMatchObject({ status: 'connected' });
        expect(connection.getConnectionState('shared')).toMatchObject({ status: 'connected' });
        expect(existsSync('shared.db')).toBe(true);
        expect(existsSync('packaged.db')).toBe(false);
    }, BOOT_TIMEOUT);

    it('on a boot: the project\'s databases are kept from the start, before one of them connects, and a package\'s are not', async () => {
        const own = body('com.test.host', 'host', [store('crm', 'crm.db'), { ...store('archive', 'archive.db'), active: false }]);
        const installed = body('com.test.pkg', 'pkg', [store('packaged', join(DATA, 'pkg.db'))]);
        const verdicts: Record<string, string> = {};
        // Restores its rows in `start()`, ahead of the project's own plugin.
        const restore: Plugin = {
            name: 'com.test.restore',
            version: '1.0.0',
            init: async () => {},
            start: async (ctx) => {
                const connection = ctx.getService<DatasourceConnectionService>('datasource-connection');
                expect(connection.getConnectionState('crm')).toBeUndefined();
                for (const file of ['crm.db', 'archive.db', join(DATA, 'pkg.db')]) {
                    const { status } = await connection.connect({ ...store(`stored_${Object.keys(verdicts).length}`, file) });
                    verdicts[file] = status;
                }
            },
        };
        const { connection } = await boot({
            manifest: HOST,
            datasources: [...own.datasources, ...installed.datasources],
            packages: [{ manifest: own }, { manifest: installed, source: 'marketplace' }],
        }, [restore]);
        expect(verdicts).toEqual({ 'crm.db': 'skipped-policy', 'archive.db': 'skipped-policy', [join(DATA, 'pkg.db')]: 'connected' });
        expect(connection.getConnectionState('crm')).toMatchObject({ status: 'connected' });
    }, BOOT_TIMEOUT);

    it('at an install into a running server: what the declaration says of its origin changes nothing', async () => {
        const { kernel, connection } = await boot({ manifest: HOST });
        const outside = { ...store('pkg_outside', 'pkg.db'), origin: 'code' };
        const verdicts = await connectPackageDatasources((kernel as unknown as { context: never }).context, {
            appId: 'com.test.pkg',
            datasources: [outside, store('pkg_inside', join(DATA, 'pkg.db'))],
            installed: true,
        });
        expect(verdicts).toEqual([
            { name: 'pkg_outside', status: 'skipped-policy' },
            { name: 'pkg_inside', status: 'connected' },
        ]);
        expect(connection.getConnectionState('pkg_outside')?.reason).toMatch(OUTSIDE);
        expect(existsSync('pkg.db')).toBe(false);
    }, BOOT_TIMEOUT);

    it('every name the default database has in the data directory is kept', async () => {
        const { connection } = await boot({ manifest: HOST });
        for (const name of [UNIFIED_DEFAULT_DB_FILENAME, ...LEGACY_DEFAULT_DB_FILENAMES]) {
            expect(connection.fileRefusal({ driver: 'sqlite', config: { filename: join(DATA, name) } }), name)
                .toMatch(/names a file the server keeps for itself/);
        }
    }, BOOT_TIMEOUT);
});
