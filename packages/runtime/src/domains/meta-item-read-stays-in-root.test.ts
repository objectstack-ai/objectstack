// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A metadata item read by name answers only items under the metadata root,
// and a composition reads metadata files only when it opts in. Three rigs: one
// composed the way `createStandaloneStack` composes a compiled artifact (as the
// sibling `meta-bare-read-own-envelope-38659.test.ts` rig is), one with no
// artifact source, and one with no artifact source that opts in. Every labelled
// pair of the tables below is read on each; the CONTROLS are an item of a
// declared type, under its singular and plural type spelling, on the rig that
// opts in.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ObjectKernel } from '@objectstack/core';
import { MetadataPlugin } from '@objectstack/metadata';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { RestServer } from '@objectstack/rest';
import { resolveThrownHttpError } from '@objectstack/types';
import { HttpDispatcher } from '../http-dispatcher.js';
import { AppPlugin } from '../app-plugin.js';
import { loadArtifactBundle } from '../load-artifact-bundle.js';

const CALLER = { userId: 'u_meta_root', tenantId: 'org_qa', isSystem: false, positions: [], permissions: [], systemPermissions: [] };
const MARKER = 'not-an-item-marker';
const ITEM = 'in_root_probe_view';

/** Files laid out under the test's base directory; the metadata root is `app/`. */
const FILES: ReadonlyArray<readonly [string, string]> = [
    ['beside.json', JSON.stringify({ name: 'beside', label: MARKER })],
    ['app/at_root.json', JSON.stringify({ name: 'at_root', label: MARKER })],
    ['app/other_dir/item.json', JSON.stringify({ name: 'item', label: MARKER })],
    ['app/other_dir/deep/item.yaml', `name: item\nlabel: ${MARKER}\n`],
    ['app/.dot_dir/a/b.json', JSON.stringify({ name: 'b', label: MARKER })],
    [`app/view/${ITEM}.json`, JSON.stringify({ name: ITEM, label: 'in root' })],
];

/** [label, type, name]: every pair answered as the miss, on both rigs. */
const MISSES: ReadonlyArray<readonly [string, string, string]> = [
    ['pair 1', 'view', '../../beside'],
    ['pair 2', 'view', '../at_root'],
    ['pair 3', 'other_dir', 'item'],
    ['pair 4', 'other_dir', 'deep/item'],
    ['pair 5', '.dot_dir', 'a/b'],
];

/** [label, type, name]: served by the rig that opts in, a miss on the other two. */
const IN_ROOT: ReadonlyArray<readonly [string, string, string]> = [
    ['singular', 'view', ITEM],
    ['plural', 'views', ITEM],
];

interface Booted { kernel: ObjectKernel; engine: ObjectQL; base: string }

type Rig = 'artifact' | 'no-opt-in' | 'opt-in';

async function boot(rig: Rig): Promise<Booted> {
    const withArtifactSource = rig === 'artifact';
    const base = mkdtempSync(join(tmpdir(), 'os-meta-item-root-'));
    for (const [rel, content] of FILES) {
        mkdirSync(dirname(join(base, rel)), { recursive: true });
        writeFileSync(join(base, rel), content);
    }
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    const engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as any, true);
    const artifact = join(base, 'objectstack.json');
    writeFileSync(artifact, JSON.stringify({
        manifest: { id: 'com.qa.host', name: 'host', version: '0.0.1', type: 'app' },
        objects: [], views: [], apps: [], flows: [], requires: [], packages: [],
    }));
    await kernel.use(new MetadataPlugin(withArtifactSource
        ? { watch: false, artifactWatch: false, artifactSource: { mode: 'local-file', path: artifact }, rootDir: join(base, 'app') }
        : { watch: false, config: { bootstrap: 'lazy' }, rootDir: join(base, 'app'), ...(rig === 'opt-in' ? { filesystemLoader: true } : {}) } as any));
    await kernel.use(new ObjectQLPlugin({ ql: engine }));
    const bundle = await loadArtifactBundle(artifact, { tag: '[meta root rig]', unwrapEnvelope: true });
    await kernel.use(new AppPlugin(bundle, undefined, withArtifactSource ? { skipSeedData: true, securityMetadataRegistrar: 'artifact-door' } : { skipSeedData: true }));
    await kernel.bootstrap();
    await engine.syncSchemas();
    return { kernel, engine, base };
}

async function viaDispatcher(booted: Booted, type: string, name: string) {
    const path = `/meta/${encodeURIComponent(type)}/${encodeURIComponent(name)}`;
    const dispatcher = new HttpDispatcher(booted.kernel as any, undefined, { enforceProjectMembership: false });
    (dispatcher as any).timedResolveExecutionContext = async () => ({ ...CALLER });
    try {
        const out: any = await dispatcher.dispatch('GET', path, {}, {}, { request: new Request(`http://localhost/api/v1${path}`) } as any, '/api/v1');
        return { status: out.response?.status as number | undefined, body: out.response?.body };
    } catch (e) {
        const thrown = resolveThrownHttpError(e);
        return { status: thrown.status, body: { code: thrown.code, message: String((e as Error)?.message ?? '') } };
    }
}

async function viaRest(booted: Booted, type: string, name: string) {
    const noop = () => {};
    const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
    const rest: any = new RestServer(server as any, booted.kernel.getService('protocol') as any, { api: { requireAuth: false } } as any);
    rest.resolveExecCtx = async () => ({ ...CALLER });
    rest.objectQLProvider = async () => booted.engine;
    rest.metadataServiceProvider = async () => booted.kernel.getService('metadata');
    rest.registerRoutes();
    const handler = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === '/api/v1/meta/:type/:name')?.handler;
    expect(handler, 'precondition: RestServer registers the item read').toBeTruthy();
    const res: any = { statusCode: 200, body: undefined };
    res.status = (code: number) => { res.statusCode = code; return res; };
    res.json = (out: unknown) => { res.body = out; return res; };
    res.header = () => res; res.setHeader = noop; res.send = () => res; res.end = () => res;
    await handler({ method: 'GET', path: `/api/v1/meta/${encodeURIComponent(type)}/${encodeURIComponent(name)}`, params: { type, name }, headers: {}, query: {} }, res);
    return { status: res.statusCode as number, body: res.body };
}

async function inProcess(booted: Booted, type: string, name: string) {
    const protocol = booted.kernel.getService<any>('protocol');
    try {
        const body = await protocol.getMetaItem({ type, name });
        return { status: body?.item ? 200 : 404, body };
    } catch (e) {
        const thrown = resolveThrownHttpError(e);
        return { status: thrown.status, body: { code: thrown.code } };
    }
}

const TRANSPORTS = [
    ['dispatcher', viaDispatcher],
    ['rest', viaRest],
    ['in-process', inProcess],
] as const;

const RIGS: ReadonlyArray<readonly [string, Rig]> = [
    ['rig that opts in to files', 'opt-in'],
    ['rig without an artifact', 'no-opt-in'],
    ['artifact rig', 'artifact'],
];

describe.each(RIGS)('a metadata item read by name answers only items under the metadata root — %s', (_name, rig) => {
    let booted: Booted;

    beforeAll(async () => {
        booted = await boot(rig);
    }, 60_000);

    afterAll(async () => {
        if (!booted) return;
        if (booted.kernel.getState() === 'running') await booted.kernel.shutdown();
        rmSync(booted.base, { recursive: true, force: true });
    });

    describe.each(TRANSPORTS)('%s', (_label, read) => {
        it.each(IN_ROOT)(rig === 'opt-in' ? 'CONTROL %s: an in-root file is served' : '%s: an in-root file is the miss', async (_l, type, name) => {
            const answer = await read(booted, type, name);
            if (rig === 'opt-in') {
                expect(answer.status).toBe(200);
                expect(JSON.stringify(answer.body)).toContain('in root');
            } else {
                expect(JSON.stringify(answer.body ?? null)).not.toContain('in root');
                expect(answer.status).toBe(404);
            }
        });

        it.each(MISSES)('%s is the ordinary miss', async (_l, type, name) => {
            const answer = await read(booted, type, name);
            expect(JSON.stringify(answer.body ?? null)).not.toContain(MARKER);
            expect(answer.status).toBe(404);
        });
    });
});
