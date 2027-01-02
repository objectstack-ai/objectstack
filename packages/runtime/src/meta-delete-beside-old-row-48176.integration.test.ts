// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#48176, ADR-0131 D6, ADR-0146 D3] Two enabled packages ship a page, a dataset,
// a book and an app of one name. An old row of no package is stored for each, and the
// first package's item is customized in its `.custom` package.
//
//  - The start-up line `metadata_sealed_overlay_unserved` names the old row. It
//    told the administrator to delete "the stored row"; it now says the row
//    needs no delete, and names the package whose row is to be left alone.
//  - The delete naming no package removes the old row. FROM (`main` 5e32d64d,
//    this rig): it removed the row of the `.custom` package, the customization
//    in use, and left the old one.
//  - Sent once more, it is refused naming both packages.
//
// On a host-config kernel and on an environment kernel, over a file-backed
// SQLite, so that the second boot reads what the first stored.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel } from '@objectstack/core';
import { MetadataPlugin } from '@objectstack/metadata';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import { AppPlugin } from './app-plugin.js';
import { loadArtifactBundle } from './load-artifact-bundle.js';

const A = 'com.qa.alpha';
const B = 'com.qa.beta';
const PAIR = `${A}.custom`;
const NAMES = { page: 'shared_page', dataset: 'shared_set', book: 'shared_book', app: 'shared_app' } as const;
type Type = keyof typeof NAMES;
const TYPES = Object.keys(NAMES) as Type[];

const bodyOf = (type: Type, label: string): Record<string, unknown> => ({
    page: { name: NAMES.page, label, type: 'app', regions: [] },
    dataset: {
        name: NAMES.dataset, label, object: 'sys_user',
        dimensions: [{ name: 'email', field: 'email', type: 'string' }],
        measures: [{ name: 'people', aggregate: 'count' }],
    },
    book: { name: NAMES.book, label, groups: [] },
    app: { name: NAMES.app, label, navigation: [{ id: 'nav_page', type: 'page', label: 'Page', pageName: NAMES.page }] },
})[type];

interface Booted { kernel: ObjectKernel; engine: ObjectQL; protocol: any }

/** Boots over `root`'s database; `shippers` are the packages, by short name, that ship the four items. */
async function boot(root: string, environmentId: string | undefined, shippers: readonly string[]): Promise<Booted> {
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    const engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(root, 'db.sqlite') }, useNullAsDefault: true }) as any, true);
    const artifact = join(root, 'objectstack.json');
    writeFileSync(artifact, JSON.stringify({
        manifest: { id: 'com.qa.host', name: 'host', version: '0.0.1', type: 'app' },
        objects: [], views: [], apps: [], flows: [], requires: [],
        packages: ['alpha', 'beta'].map((name) => ({
            manifest: {
                id: `com.qa.${name}`, name, namespace: name, version: '1.0.0', type: 'app',
                ...(shippers.includes(name) ? {
                    pages: [bodyOf('page', `${name} item`)],
                    datasets: [bodyOf('dataset', `${name} item`)],
                    books: [bodyOf('book', `${name} item`)],
                    apps: [bodyOf('app', `${name} item`)],
                } : {}),
            },
        })),
    }));
    await kernel.use(new MetadataPlugin({
        watch: false, artifactWatch: false, artifactSource: { mode: 'local-file', path: artifact }, rootDir: root,
        ...(environmentId ? { environmentId } : {}),
    } as any));
    await kernel.use(new ObjectQLPlugin({ ql: engine, ...(environmentId ? { environmentId, hydrateMetadataFromDb: true, bridgeLateManifests: true } : {}) } as any));
    const bundle = await loadArtifactBundle(artifact, { tag: '[#48176 rig]', unwrapEnvelope: true });
    await kernel.use(new AppPlugin(bundle, undefined, { skipSeedData: true, securityMetadataRegistrar: 'artifact-door' }));
    await kernel.bootstrap();
    await engine.syncSchemas();
    return { kernel, engine, protocol: kernel.getService('protocol') };
}

const rowsOf = async (b: Booted, type: Type) => ((await b.engine.find('sys_metadata', {
    where: { type, name: NAMES[type] }, context: { isSystem: true },
} satisfies EngineQueryOptions)) as any[]).map((row) => `${row.package_id ?? null}:${JSON.parse(String(row.metadata)).label}`).sort();

const settle = (call: Promise<any>) => call.then(
    (answer) => ({ ok: true as const, message: String(answer?.message ?? '') }),
    (error: any) => ({ ok: false as const, code: error?.code, status: error?.status, message: String(error?.message ?? '') }),
);

async function prepared(environmentId: string | undefined, shippers: readonly string[]) {
    const root = mkdtempSync(join(tmpdir(), 'os-delete-beside-old-row-'));
    const first = await boot(root, environmentId, []);
    for (const type of TYPES) {
        await first.engine.insert('sys_metadata', {
            type, name: NAMES[type], namespace: 'default', package_id: null, scope: 'platform', strategy: 'merge', state: 'active', version: 1,
            metadata: JSON.stringify(bodyOf(type, 'old row')),
        }, { context: { isSystem: true } } as any);
    }
    await first.kernel.shutdown();
    const second = await boot(root, environmentId, shippers);
    await second.protocol.ensureCustomizationPackage({ basePackageId: A });
    for (const type of TYPES) {
        await second.protocol.saveMetaItem({
            type, name: NAMES[type], packageId: PAIR,
            item: { ...bodyOf(type, 'in use'), overrides: { package: A, basedOn: '1.0.0' } },
        });
    }
    await second.kernel.shutdown();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
        const booted = await boot(root, environmentId, shippers);
        const census = warn.mock.calls.map((call) => String(call[0])).filter((line) => line.includes('[metadata_sealed_overlay_unserved]'));
        return { root, booted, census };
    } finally {
        warn.mockRestore();
    }
}

describe.each([
    ['a host-config kernel', undefined],
    ['an environment kernel', 'env_48176'],
])('[#48176] the delete naming no package beside an old row, on %s', (_kernel, environmentId) => {
    let rig: Awaited<ReturnType<typeof prepared>>;
    beforeAll(async () => { rig = await prepared(environmentId, ['alpha', 'beta']); }, 120_000);
    afterAll(async () => {
        await rig.booted.kernel.shutdown();
        rmSync(rig.root, { recursive: true, force: true });
    });

    it('the start-up line prescribes no delete and names the row to leave alone', () => {
        expect(rig.census).toHaveLength(1);
        for (const type of TYPES) expect(rig.census[0]).toContain(`${type} ${NAMES[type]} beside the row of ${PAIR}`);
        expect(rig.census[0]).toContain('needs no delete');
        expect(rig.census[0]).not.toContain('delete the stored row');
    });

    it.each(TYPES)('%s: removes the old row, keeps the customization, and is refused when sent again', async (type) => {
        const { booted } = rig;
        const served = async () => (await booted.protocol.getMetaItem({ type, name: NAMES[type], packageId: A }))?.item?.label;
        expect(await rowsOf(booted, type)).toEqual([`${PAIR}:in use`, 'null:old row']);
        expect(await served()).toBe('in use');

        const removed = await settle(booted.protocol.deleteMetaItem({ type, name: NAMES[type] }));
        expect(removed.ok, removed.message).toBe(true);
        expect(removed.message).toContain(`its row bound to package '${PAIR}' remains`);
        expect(await rowsOf(booted, type)).toEqual([`${PAIR}:in use`]);
        expect(await served()).toBe('in use');

        const again = await settle(booted.protocol.deleteMetaItem({ type, name: NAMES[type] }));
        expect(again).toMatchObject({ ok: false, code: 'RESOURCE_CONFLICT', status: 409 });
        for (const id of [A, B]) expect(again.message).toContain(id);
        expect(await rowsOf(booted, type)).toEqual([`${PAIR}:in use`]);
    });
});

describe('[#48176] CONTROL: one package ships the name', () => {
    let rig: Awaited<ReturnType<typeof prepared>>;
    beforeAll(async () => { rig = await prepared(undefined, ['alpha']); }, 120_000);
    afterAll(async () => {
        await rig.booted.kernel.shutdown();
        rmSync(rig.root, { recursive: true, force: true });
    });

    it('the delete naming no package still resets the customization the read naming none shows', async () => {
        const { booted } = rig;
        expect((await booted.protocol.getMetaItem({ type: 'page', name: NAMES.page }))?.item?.label).toBe('in use');
        const removed = await settle(booted.protocol.deleteMetaItem({ type: 'page', name: NAMES.page }));
        expect(removed.ok, removed.message).toBe(true);
        expect(await rowsOf(booted, 'page')).toEqual(['null:old row']);
    });
});
