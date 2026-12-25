// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The `artifact-reload` service: a caller that wrote the artifact itself
 * reloads it and knows, when the call answers, that the server serves it.
 * The file watcher sees the same write a moment later and must not reload it
 * a second time, nor go blind to the write after it.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// The plugin's own dynamic import, paid at module load (`scripts/check-test-source-alias.mjs`).
import '@objectstack/metadata-fs';
import { ARTIFACT_RELOAD_SERVICE, MetadataPlugin, type ArtifactReloadService } from './plugin.js';

const dirs: string[] = [];
const stops: Array<() => Promise<unknown>> = [];
afterEach(async () => {
    for (const stop of stops.splice(0)) await stop();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const artifact = (label: string) => JSON.stringify({
    manifest: { id: 'com.example.test', name: 'test', version: '0.0.0', type: 'app', namespace: 'test', defaultDatasource: 'memory' },
    apps: [{ name: 'test_app', label }],
});

async function serve(options: { artifactWatch: boolean }) {
    const dir = mkdtempSync(join(tmpdir(), 'os-artifact-reload-'));
    dirs.push(dir);
    const file = join(dir, 'objectstack.json');
    writeFileSync(file, artifact('first'));
    const plugin = new MetadataPlugin({
        watch: false, config: { bootstrap: 'eager' }, environmentId: 'proj_test',
        artifactSource: { mode: 'local-file', path: file }, artifactWatch: options.artifactWatch,
    });
    const services = new Map<string, unknown>();
    const reloads: string[][] = [];
    const routes: Array<[string, unknown]> = [];
    const app = { get: (path: string, handler: unknown) => routes.push([path, handler]), post: (path: string, handler: unknown) => routes.push([path, handler]) };
    services.set('http-server', { getRawApp: () => app });
    const hooks = new Map<string, Array<() => Promise<void>>>();
    const ctx: any = {
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        registerService: (name: string, service: unknown) => services.set(name, service),
        getService: (name: string) => {
            if (!services.has(name)) throw new Error(`no service ${name}`);
            return services.get(name);
        },
        hook: (name: string, handler: () => Promise<void>) => hooks.set(name, [...(hooks.get(name) ?? []), handler]),
        trigger: vi.fn(async (name: string, payload: { changed: string[] }) => { if (name === 'metadata:reloaded') reloads.push(payload.changed); }),
    };
    await plugin.init(ctx);
    await plugin.start(ctx);
    for (const handler of hooks.get('kernel:ready') ?? []) await handler();
    stops.push(async () => (plugin as any).stop?.(ctx) ?? (plugin as any).destroy?.(ctx));
    return { file, services, reloads, label: async () => ((await (plugin as any).manager.get('app', 'test_app')) as any)?.label };
}

describe('the artifact-reload service', () => {
    it('answers once the artifact as it is on disk is served, and announces what the caller says changed', async () => {
        const server = await serve({ artifactWatch: false });
        const service = server.services.get(ARTIFACT_RELOAD_SERVICE) as ArtifactReloadService;
        expect(service.path).toBe(server.file);
        writeFileSync(server.file, artifact('second'));
        expect(await server.label()).toBe('first');
        await service.reload({ changed: ['packages/com.test/index.ts'], refreshBrowsers: false });
        expect(await server.label()).toBe('second');
        expect(server.reloads).toEqual([['packages/com.test/index.ts']]);
    });

    it('is not reloaded again by the file watcher, which still takes the next write', async () => {
        const server = await serve({ artifactWatch: true });
        const service = server.services.get(ARTIFACT_RELOAD_SERVICE) as ArtifactReloadService;
        // The watcher polls: give it its first look at the file.
        await new Promise((resolve) => setTimeout(resolve, 700));
        writeFileSync(server.file, artifact('second'));
        await service.reload({ changed: ['ours'], refreshBrowsers: false });
        await new Promise((resolve) => setTimeout(resolve, 1500));
        expect(server.reloads).toEqual([['ours']]);
        writeFileSync(server.file, artifact('third one'));
        await vi.waitFor(async () => expect(await server.label()).toBe('third one'), { timeout: 5000, interval: 50 });
        expect(server.reloads).toEqual([['ours'], [server.file]]);
    }, 15_000);
});
