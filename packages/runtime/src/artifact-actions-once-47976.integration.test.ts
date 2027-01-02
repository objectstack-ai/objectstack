// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47976] A package body may carry an action bound to its own object in the
 * top-level `actions` alone. Whichever door loads it, the object lists the
 * action in the metadata service and in the engine's registry, as it does for
 * the body `defineStack()` writes, which carries it in both places.
 *
 * Two doors: the artifact file a server boots from, where the artifact door is
 * the only writer of the metadata service's objects, and the `manifest`
 * service a package installs through after the boot.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { MetadataPlugin } from '@objectstack/metadata';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { defineStack } from '@objectstack/spec';

type Action = Record<string, unknown>;
type Stack = { manifest: Record<string, unknown>; objects: Array<{ name: string; actions?: Action[] }>; actions: Action[] };
interface ManifestDoor { register(artifact: unknown): Promise<void> | void }

const act = (name: string, objectName?: string, order?: number) => ({
    name, label: name, type: 'script', locations: objectName ? ['record_page'] : [],
    ...(objectName ? { objectName } : {}), ...(order === undefined ? {} : { order }),
    body: { language: 'js', source: 'return 1;', capabilities: [] },
});
const obj = (name: string, actions?: unknown[]) => ({
    name, label: name, sharingModel: 'public_read_write', fields: { name: { type: 'text', label: 'Name' } }, ...(actions ? { actions } : {}),
});

const full = defineStack({
    manifest: { id: 'com.qa.once', name: 'once', version: '1.0.0', type: 'app', namespace: 'once' },
    objects: [obj('once_plain'), obj('once_ordered'), obj('once_mixed', [act('once_late', undefined, 5), act('once_own')]), obj('once_none')],
    actions: [
        act('once_b', 'once_plain'), act('once_a', 'once_plain'),
        act('once_third', 'once_ordered', 3), act('once_first', 'once_ordered', 1),
        act('once_bound', 'once_mixed', 2), act('once_headless'),
    ],
} as never) as unknown as Stack;
/** The body `os package install` sends: the copies gone, except from the object with an action of its own. */
const once: Stack = { ...full, objects: full.objects.map(({ actions, ...object }) => (object.name === 'once_mixed' ? { ...object, actions } : object)) };
const NAMES = { once_plain: ['once_b', 'once_a'], once_ordered: ['once_first', 'once_third'], once_mixed: ['once_own', 'once_bound', 'once_late'], once_none: [] };

const opened: Array<{ kernel: ObjectKernel; root: string }> = [];
afterEach(async () => {
    for (const { kernel, root } of opened.splice(0)) {
        if (kernel.getState() === 'running') await kernel.shutdown();
        rmSync(root, { recursive: true, force: true });
    }
});

/** A server of one environment, as `os serve` composes it. */
async function boot(body: Stack, door: 'file' | 'install') {
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    const root = mkdtempSync(join(tmpdir(), 'os-actions-once-'));
    opened.push({ kernel, root });
    const engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as any, true);
    const artifact = join(root, 'objectstack.json');
    writeFileSync(artifact, JSON.stringify(door === 'file' ? body : { manifest: { id: 'com.qa.empty', name: 'empty', version: '0.0.0', type: 'app' }, objects: [] }));
    const environmentId = 'env_local';
    await kernel.use(new MetadataPlugin({ watch: false, artifactWatch: false, environmentId, artifactSource: { mode: 'local-file', path: artifact }, rootDir: root } as any));
    await kernel.use(new ObjectQLPlugin({ ql: engine, environmentId, hydrateMetadataFromDb: true }));
    const app = { ...structuredClone(body), ...body.manifest };
    if (door === 'file') {
        const host: Plugin = {
            name: 'qa.once-host',
            dependencies: ['com.objectstack.engine.objectql'],
            init: async (ctx: PluginContext) => { await ctx.getService<ManifestDoor>('manifest').register(app); },
        };
        await kernel.use(host);
    }
    await kernel.bootstrap();
    if (door === 'install') await (await kernel.getServiceAsync<ManifestDoor>('manifest')).register(app);

    const metadata = await kernel.getServiceAsync<any>('metadata');
    /** Without the envelope: the registry lists the installed top-level action itself, which wears its package's. */
    const lists = (read: (name: string) => unknown) => Object.fromEntries(Object.keys(NAMES).map((name) => [
        name,
        ((read(name) as { actions?: Action[] } | undefined)?.actions ?? []).map(({ _packageId: _p, _packageVersion: _v, _provenance: _o, ...action }) => action),
    ]));
    const listed = new Map<string, unknown>((await metadata.list('object')).map((object: { name: string }) => [object.name, object]));
    const single = new Map<string, unknown>();
    for (const name of Object.keys(NAMES)) single.set(name, await metadata.getObject(name));
    return {
        'metadata.list': lists((name) => listed.get(name)),
        'metadata.getObject': lists((name) => single.get(name)),
        registry: lists((name) => engine.registry.getObject(name)),
    };
}

describe("[#47976] an action carried once is on its object in the metadata service and in the engine's registry", () => {
    it.each(['file', 'install'] as const)('%s: the same lists as the body that carries it twice', async (door) => {
        const expected = await boot(full, door);
        const answered = await boot(once, door);
        expect(answered).toEqual(expected);
        for (const [reader, lists] of Object.entries(answered)) {
            expect(Object.fromEntries(Object.entries(lists).map(([name, actions]) => [name, actions.map((action) => action.name)])), reader).toEqual(NAMES);
        }
    });
});
