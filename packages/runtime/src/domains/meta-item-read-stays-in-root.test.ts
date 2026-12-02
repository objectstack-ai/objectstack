// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A metadata item read by name stays inside the metadata root: the by-name
// door `GET /meta/:type/:name` answers the ordinary 404 for a name that would
// leave the type directory, on the runtime dispatcher (whose `:name` arrives
// percent-encoded and is decoded there) and on `RestServer`'s registered
// handler (whose `:name` arrives decoded). A readable JSON file sits beside
// the root; its marker must appear in no answer.
//
// CONTROL: a file under `ROOT/view/` is served by the same door on both
// transports, so the rig is proven to reach the filesystem read at all.
//
// Booted the way `createStandaloneStack` composes a compiled artifact, as the
// sibling `meta-bare-read-own-envelope-38659.test.ts` rig is.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
const MARKER = 'outside-metadata-root-marker';
const IN_ROOT = 'in_root_probe_view';

interface Booted { kernel: ObjectKernel; engine: ObjectQL; base: string }

async function boot(): Promise<Booted> {
    const base = mkdtempSync(join(tmpdir(), 'os-meta-item-root-'));
    const root = join(base, 'app');
    mkdirSync(join(root, 'view'), { recursive: true });
    writeFileSync(join(base, 'outside.json'), JSON.stringify({ name: 'outside', label: MARKER }));
    writeFileSync(join(root, 'root_level.json'), JSON.stringify({ name: 'root_level', label: MARKER }));
    writeFileSync(join(root, 'view', `${IN_ROOT}.json`), JSON.stringify({ name: IN_ROOT, label: 'in root' }));

    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    const engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as any, true);
    const artifact = join(base, 'objectstack.json');
    writeFileSync(artifact, JSON.stringify({
        manifest: { id: 'com.qa.host', name: 'host', version: '0.0.1', type: 'app' },
        objects: [], views: [], apps: [], flows: [], requires: [], packages: [],
    }));
    await kernel.use(new MetadataPlugin({ watch: false, artifactWatch: false, artifactSource: { mode: 'local-file', path: artifact }, rootDir: root } as any));
    await kernel.use(new ObjectQLPlugin({ ql: engine }));
    const bundle = await loadArtifactBundle(artifact, { tag: '[meta root rig]', unwrapEnvelope: true });
    await kernel.use(new AppPlugin(bundle, undefined, { skipSeedData: true, securityMetadataRegistrar: 'artifact-door' }));
    await kernel.bootstrap();
    await engine.syncSchemas();
    return { kernel, engine, base };
}

/** `GET /meta/view/<encoded>` on the runtime dispatcher. */
async function viaDispatcher(booted: Booted, encodedName: string) {
    const path = `/meta/view/${encodedName}`;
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

/** `GET /api/v1/meta/:type/:name` on `RestServer`'s registered handler, `:name` already decoded. */
async function viaRest(booted: Booted, name: string) {
    const noop = () => {};
    const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
    const rest: any = new RestServer(server as any, booted.kernel.getService('protocol') as any, { api: { requireAuth: false } } as any);
    rest.resolveExecCtx = async () => ({ ...CALLER });
    rest.objectQLProvider = async () => booted.engine;
    rest.metadataServiceProvider = async () => booted.kernel.getService('metadata');
    rest.registerRoutes();
    const handler = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === '/api/v1/meta/:type/:name')?.handler;
    expect(handler, 'precondition: RestServer registers GET /meta/:type/:name').toBeTruthy();
    const res: any = { statusCode: 200, body: undefined };
    res.status = (code: number) => { res.statusCode = code; return res; };
    res.json = (out: unknown) => { res.body = out; return res; };
    res.header = () => res; res.setHeader = noop; res.send = () => res; res.end = () => res;
    await handler({ method: 'GET', path: `/api/v1/meta/view/${encodeURIComponent(name)}`, params: { type: 'view', name }, headers: {}, query: {} }, res);
    return { status: res.statusCode as number, body: res.body };
}

const ESCAPING = ['../../outside', '../root_level'] as const;

describe('a metadata item read by name stays inside the metadata root', () => {
    let booted: Booted;

    beforeAll(async () => {
        booted = await boot();
    }, 60_000);

    afterAll(async () => {
        if (!booted) return;
        if (booted.kernel.getState() === 'running') await booted.kernel.shutdown();
        rmSync(booted.base, { recursive: true, force: true });
    });

    it('CONTROL: a file under the type directory is served on both transports', async () => {
        const viaD = await viaDispatcher(booted, IN_ROOT);
        expect(viaD.status).toBe(200);
        expect(JSON.stringify(viaD.body)).toContain('in root');

        const viaR = await viaRest(booted, IN_ROOT);
        expect(viaR.status).toBe(200);
        expect(JSON.stringify(viaR.body)).toContain('in root');
    });

    it.each(ESCAPING)('the runtime dispatcher answers 404 for %s, percent-encoded', async (name) => {
        const answer = await viaDispatcher(booted, encodeURIComponent(name));
        expect(JSON.stringify(answer.body ?? null)).not.toContain(MARKER);
        expect(answer.status).toBe(404);
    });

    it.each(ESCAPING)('RestServer answers 404 for %s', async (name) => {
        const answer = await viaRest(booted, name);
        expect(JSON.stringify(answer.body ?? null)).not.toContain(MARKER);
        expect(answer.status).toBe(404);
    });
});
