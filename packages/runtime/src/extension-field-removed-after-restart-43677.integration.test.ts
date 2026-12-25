// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43677] A field removed from an object extension after a restart is no
 * longer served.
 *
 * An administrator adds two fields to an installed app's object, the server
 * restarts, and the administrator removes one. The boot had copied the MERGED
 * object into the metadata service, and nothing refreshed that copy when the
 * extension changed, so the by-name read, `/layers` and `/published` kept the
 * field until the next restart while the list and the data door had dropped it.
 *
 * Every case goes through the restart: without one the service holds no merged
 * copy, and the fault does not appear.
 *
 * The composition: a real `ObjectKernel` booted twice over one SQLite file,
 * with the real `MetadataPlugin` (a compiled artifact), `ObjectQLPlugin`,
 * `PackageServicePlugin`, `AppPlugin` and `HttpDispatcher`. The installed app
 * registers through the `manifest` service on `kernel:ready`, as the
 * marketplace rehydrate does (that plugin lives in
 * `@objectstack/cloud-connection`, which depends on this package).
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { MetadataPlugin } from '@objectstack/metadata';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import type { IMetadataService } from '@objectstack/spec/contracts';
import { SqlDriver } from '@objectstack/driver-sql';
import { PackageServicePlugin } from '@objectstack/service-package';
import { AppPlugin } from './app-plugin.js';
import { HttpDispatcher } from './http-dispatcher.js';
import { loadArtifactBundle } from './load-artifact-bundle.js';

const ADMIN = { userId: 'u_admin', tenantId: 'org_qa', isSystem: true, positions: [], permissions: [], systemPermissions: ['manage_metadata', 'studio.access', 'setup.access'] };
const HOST = { id: 'com.qa.host', name: 'host', namespace: 'host', version: '1.0.0', type: 'app' };
const CRM = 'com.qa.crm';
const PAIR = 'com.qa.crm.custom';
const ACCOUNT = 'crm_account';
const TYPE = 'object_extension';
const crm = () => ({
    id: CRM, name: 'crm', namespace: 'crm', version: '1.0.0', type: 'app',
    objects: [{ name: ACCOUNT, label: 'Account', fields: { name: { name: 'name', type: 'text', label: 'Name' } } }],
});

/** How the extended app reaches the kernel. */
type Arrival = 'artifact' | 'plugin' | 'installed';
interface ManifestDoor { register(manifest: unknown, options?: { source?: 'code' | 'marketplace' }): Promise<void> | void }

let home: string | undefined;
let dirs: string[] = [];
let kernels: ObjectKernel[] = [];
const tempDir = (tag: string) => {
    const dir = mkdtempSync(join(tmpdir(), `os-43677-${tag}-`));
    dirs.push(dir);
    return dir;
};
beforeEach(() => {
    home = process.env.OS_HOME;
    process.env.OS_HOME = tempDir('home');
});
afterEach(async () => {
    for (const kernel of kernels) if (kernel.getState() === 'running') await kernel.shutdown();
    kernels = [];
    if (home === undefined) delete process.env.OS_HOME;
    else process.env.OS_HOME = home;
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
    dirs = [];
});

/** One process over the database in `root`. */
async function boot(root: string, environmentId: string | undefined, arrival: Arrival) {
    const engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(root, 'data.sqlite') }, useNullAsDefault: true }) as any, true);
    const artifact = join(root, 'objectstack.json');
    writeFileSync(artifact, JSON.stringify({
        manifest: HOST, objects: [], views: [], apps: [], flows: [], requires: [],
        packages: [{ manifest: HOST }, ...(arrival === 'artifact' ? [{ manifest: crm() }] : [])],
    }));
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    kernels.push(kernel);
    await kernel.use(new MetadataPlugin({ watch: false, artifactWatch: false, artifactSource: { mode: 'local-file', path: artifact }, rootDir: root, ...(environmentId ? { environmentId } : {}) } as any));
    await kernel.use(new ObjectQLPlugin({ ql: engine, ...(environmentId ? { environmentId, hydrateMetadataFromDb: true } : {}) } as any));
    await kernel.use(new PackageServicePlugin() as any);
    await kernel.use({
        name: 'qa.installed-app',
        dependencies: ['com.objectstack.engine.objectql'],
        init: async (ctx: PluginContext) => {
            const manifests = ctx.getService<ManifestDoor>('manifest');
            if (arrival === 'plugin') await manifests.register(crm());
            if (arrival === 'installed') ctx.hook('kernel:ready', async () => { await manifests.register(crm(), { source: 'marketplace' }); });
        },
    } as Plugin);
    await kernel.use(new AppPlugin(await loadArtifactBundle(artifact, { tag: '[#43677 rig]', unwrapEnvelope: true }), undefined, { skipSeedData: true, securityMetadataRegistrar: 'artifact-door' }));
    await kernel.bootstrap();
    await engine.syncSchemas();

    const dispatcher = new HttpDispatcher(kernel as any, undefined, { enforceProjectMembership: false });
    (dispatcher as any).timedResolveExecutionContext = async () => ({ ...ADMIN });
    const http = async (method: string, path: string, body?: unknown, query: Record<string, string> = {}) => {
        const request = new Request(`http://localhost/api/v1${path}`, { method });
        const out: any = await dispatcher.dispatch(method, path, body, query, { request } as any, '/api/v1');
        expect([200, 201], `${method} ${path}: ${JSON.stringify(out.response?.body)}`).toContain(out.response?.status);
        return out.response.body?.data ?? out.response.body;
    };
    const protocol = kernel.getService<any>('protocol');
    const metadata = kernel.getService<IMetadataService>('metadata');
    /** The fields and rules the customer added (`__c`), as one string. */
    const added = (object: any) => [
        ...Object.keys(object?.fields ?? {}), ...((object?.validations ?? []) as any[]).map((rule) => String(rule.name)),
    ].filter((name) => name.endsWith('__c')).sort().join(' ');
    return {
        kernel,
        engine,
        protocol,
        customize: () => http('POST', `/packages/${CRM}/ensure-customization`, {}),
        save: (...fields: string[]) => http('PUT', `/meta/${TYPE}/${ACCOUNT}`, extension(...fields), { package: PAIR }),
        /** A save that takes a live field out, past the question it asks first: this door reads no `force`, the REST one does. */
        saveForced: (...fields: string[]) => protocol.saveMetaItem({
            type: TYPE, name: ACCOUNT, packageId: PAIR, mode: 'publish', item: extension(...fields), force: true,
        }),
        uninstallPair: () => http('DELETE', `/packages/${PAIR}`),
        /** What each door answers for the object. */
        served: async () => {
            const layers = await http('GET', `/meta/object/${ACCOUNT}/layers`);
            const list = await http('GET', '/meta/object');
            return {
                byName: added((await http('GET', `/meta/object/${ACCOUNT}`)).item),
                atPackage: added((await http('GET', `/meta/object/${ACCOUNT}`, undefined, { package: CRM })).item),
                layers: added(layers.effective),
                list: added(((list.items ?? list) as any[]).find((item) => item.name === ACCOUNT)),
            };
        },
        published: async () => {
            const body = await http('GET', `/meta/object/${ACCOUNT}/published`);
            return added(body.item ?? body);
        },
        /** The metadata service's own copy, which MCP reads. */
        copy: async () => added(await metadata.getObject(ACCOUNT)),
    };
}

/** An extension adding `fields`; a name starting `rule_` is a validation rule. */
const extension = (...names: string[]) => ({
    extend: ACCOUNT,
    fields: Object.fromEntries(names.filter((n) => !n.startsWith('rule_')).map((n) => [n, { type: 'text', label: n }])),
    validations: names.filter((n) => n.startsWith('rule_')).map((name) => ({ name, type: 'script', condition: 'record.name == "x"', message: 'No.' })),
});
const everyDoor = (names: string) => ({ byName: names, atPackage: names, layers: names, list: names });

/** Extended with `region__c`, `tier__c` and `rule_name__c`, then restarted. */
async function restarted(environmentId: string | undefined, arrival: Arrival) {
    const root = tempDir('app');
    const first = await boot(root, environmentId, arrival);
    await first.customize();
    await first.save('region__c', 'rule_name__c');
    await first.save('region__c', 'tier__c', 'rule_name__c');
    await first.kernel.shutdown();
    const second = await boot(root, environmentId, arrival);
    // Identity: the restart serves the extension as it was saved.
    expect(await second.served()).toEqual(everyDoor('region__c rule_name__c tier__c'));
    return second;
}

const KERNELS = [
    { title: 'a self-hosted kernel (an environmentId)', environmentId: 'env_local' },
    { title: 'a kernel with no environmentId', environmentId: undefined },
] as const;

describe.each(KERNELS)('[#43677] an extension changed after a restart, on $title', ({ environmentId }) => {
    it.each(['installed', 'plugin', 'artifact'] as const)('a removed field and rule leave every read (the app arrives: %s)', async (arrival) => {
        const server = await restarted(environmentId, arrival);

        await server.saveForced('region__c');

        expect(await server.served()).toEqual(everyDoor('region__c'));
    }, 60_000);

    it('/published and the copy MCP reads follow too, for a removed field and for an added one', async () => {
        const server = await restarted(environmentId, 'installed');
        expect([await server.published(), await server.copy()]).toEqual(Array(2).fill('region__c rule_name__c tier__c'));

        await server.save('region__c', 'tier__c');
        await server.saveForced('region__c', 'score__c');

        expect([await server.published(), await server.copy()]).toEqual(Array(2).fill('region__c score__c'));
        expect(await server.served()).toEqual(everyDoor('region__c score__c'));
    }, 60_000);

    it('a draft changes nothing until it is published', async () => {
        const server = await restarted(environmentId, 'installed');
        const address = { type: TYPE, name: ACCOUNT, packageId: PAIR };

        await server.protocol.saveMetaItem({ ...address, mode: 'draft', item: extension('region__c'), force: true });
        expect(await server.served()).toEqual(everyDoor('region__c rule_name__c tier__c'));

        await server.protocol.publishMetaItem(address);
        expect(await server.served()).toEqual(everyDoor('region__c'));
    }, 60_000);

    it('rolled back to the version before the field, the field is gone', async () => {
        const server = await restarted(environmentId, 'installed');

        await server.protocol.rollbackMetaItem({ type: TYPE, name: ACCOUNT, toVersion: 1 });

        expect(await server.served()).toEqual(everyDoor('region__c rule_name__c'));
    }, 60_000);

    it('the extension deleted, or its package uninstalled, leaves the app\'s own object', async () => {
        const deleted = await restarted(environmentId, 'installed');
        await deleted.protocol.deleteMetaItem({ type: TYPE, name: ACCOUNT, packageId: PAIR });
        expect(await deleted.served()).toEqual(everyDoor(''));
        expect(await deleted.copy()).toBe('');

        const uninstalled = await restarted(environmentId, 'installed');
        await uninstalled.uninstallPair();
        expect(await uninstalled.served()).toEqual(everyDoor(''));
        expect(await uninstalled.copy()).toBe('');
    }, 60_000);

    it('CONTROL: the copy the booted artifact declares is a code layer and takes no extension field', async () => {
        const server = await restarted(environmentId, 'artifact');
        expect(await server.copy()).toBe('');

        await server.saveForced('region__c', 'score__c');

        expect(await server.copy()).toBe('');
        expect(await server.served()).toEqual(everyDoor('region__c score__c'));
    }, 60_000);
});
