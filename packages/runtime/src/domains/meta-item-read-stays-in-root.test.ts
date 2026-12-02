// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A metadata item read by name answers only items under the metadata root.
// Each transport, and the protocol read in process, is asked for every
// (type, name) pair of the table below and must answer the ordinary miss; the
// CONTROLS are an item of a declared type, under its singular and its plural
// type spelling.
//
// Booted the way `createStandaloneStack` composes a compiled artifact, as the
// sibling `meta-bare-read-own-envelope-38659.test.ts` rig is.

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
    ['outside.json', JSON.stringify({ name: 'outside', label: MARKER })],
    ['app/root_level.json', JSON.stringify({ name: 'root_level', label: MARKER })],
    ['app/secrets/creds.json', JSON.stringify({ name: 'creds', label: MARKER })],
    ['app/secrets/deep/k.yaml', `name: k\nlabel: ${MARKER}\n`],
    ['app/.objectstack/x/y.json', JSON.stringify({ name: 'y', label: MARKER })],
    [`app/view/${ITEM}.json`, JSON.stringify({ name: ITEM, label: 'in root' })],
];

/** Every pair the door answers as a miss. */
const MISSES: ReadonlyArray<readonly [string, string]> = [
    ['view', '../../outside'],
    ['view', '../root_level'],
    ['secrets', 'creds'],
    ['secrets', 'deep/k'],
    ['.objectstack', 'x/y'],
];

/** Every pair the door serves. */
const SERVED: ReadonlyArray<readonly [string, string]> = [
    ['view', ITEM],
    ['views', ITEM],
];

interface Booted { kernel: ObjectKernel; engine: ObjectQL; base: string }

async function boot(): Promise<Booted> {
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
    await kernel.use(new MetadataPlugin({ watch: false, artifactWatch: false, artifactSource: { mode: 'local-file', path: artifact }, rootDir: join(base, 'app') } as any));
    await kernel.use(new ObjectQLPlugin({ ql: engine }));
    const bundle = await loadArtifactBundle(artifact, { tag: '[meta root rig]', unwrapEnvelope: true });
    await kernel.use(new AppPlugin(bundle, undefined, { skipSeedData: true, securityMetadataRegistrar: 'artifact-door' }));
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

describe('a metadata item read by name answers only items under the metadata root', () => {
    let booted: Booted;

    beforeAll(async () => {
        booted = await boot();
    }, 60_000);

    afterAll(async () => {
        if (!booted) return;
        if (booted.kernel.getState() === 'running') await booted.kernel.shutdown();
        rmSync(booted.base, { recursive: true, force: true });
    });

    describe.each(TRANSPORTS)('%s', (_label, read) => {
        it.each(SERVED)('CONTROL: %s/%s is served', async (type, name) => {
            const answer = await read(booted, type, name);
            expect(answer.status).toBe(200);
            expect(JSON.stringify(answer.body)).toContain('in root');
        });

        it.each(MISSES)('%s/%s is the ordinary miss', async (type, name) => {
            const answer = await read(booted, type, name);
            expect(JSON.stringify(answer.body ?? null)).not.toContain(MARKER);
            expect(answer.status).toBe(404);
        });
    });
});
