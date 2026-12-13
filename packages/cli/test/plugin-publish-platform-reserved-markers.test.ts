// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40601] `os plugin publish` refuses an artifact whose manifest carries a
 * platform-reserved marker — namespace `base`/`system`/`sys`, `scope:
 * 'system'`, or an id under `com.objectstack.` (the uploaded id, so
 * `--manifest-id` too) — with the predicate the install doors ask: exit 1,
 * the marker named, nothing sent to the control plane.
 */

import '@objectstack/metadata-core';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTarGz, MANIFEST_FILENAME, type ArchiveFile } from '../src/utils/osplugin.js';
import PluginPublish from '../src/commands/plugin/publish.js';

const base = {
    version: '1.2.0', id: 'com.acme.demo', name: 'Demo', type: 'plugin',
    main: 'dist/index.mjs', packaging: 'bundled', runtime: 'sandbox',
    permissions: { services: ['object'] },
};

describe('[#40601] os plugin publish refuses a platform-reserved marker before any network call', () => {
    let dir: string | undefined;
    const prevEnv = { url: process.env.OS_CLOUD_URL, key: process.env.OS_CLOUD_API_KEY };
    afterEach(async () => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        process.env.OS_CLOUD_URL = prevEnv.url;
        process.env.OS_CLOUD_API_KEY = prevEnv.key;
        if (dir) await rm(dir, { recursive: true, force: true });
        dir = undefined;
    });

    async function publish(manifest: Record<string, unknown>, extraArgs: string[] = []) {
        const files: ArchiveFile[] = [
            { path: 'dist/index.mjs', data: new Uint8Array(Buffer.from('export const x=1;\n')) },
            { path: MANIFEST_FILENAME, data: new Uint8Array(Buffer.from(JSON.stringify(manifest))) },
        ];
        dir = await mkdtemp(join(tmpdir(), 'plugin-publish-reserved-'));
        const artifactPath = join(dir, 'demo-1.2.0.osplugin');
        await writeFile(artifactPath, new Uint8Array(createTarGz(files)));
        process.env.OS_CLOUD_URL = 'http://cloud.test';
        process.env.OS_CLOUD_API_KEY = 'tok_123';
        const fetchSpy = vi.fn(async (url: string) => {
            const data = url.endsWith('/versions') ? { version: '1.2.0' } : { id: 'pkg_1', created: true };
            return { ok: true, status: 200, json: async () => ({ success: true, data }), statusText: 'OK' } as any;
        });
        vi.stubGlobal('fetch', fetchSpy);
        const lines: string[] = [];
        const capture = (...a: unknown[]) => { lines.push(a.map(String).join(' ')); };
        vi.spyOn(console, 'log').mockImplementation(capture);
        vi.spyOn(console, 'error').mockImplementation(capture);
        let exitCode: number | undefined;
        try {
            await PluginPublish.run([artifactPath, ...extraArgs]);
        } catch (err: any) {
            exitCode = err?.oclif?.exit ?? 1;
        }
        return { exitCode, fetchCalls: fetchSpy.mock.calls.length, out: lines.join('\n') };
    }

    for (const ns of ['sys', 'base', 'system']) {
        it(`namespace '${ns}': exit 1, the marker named, nothing uploaded`, async () => {
            const r = await publish({ ...base, namespace: ns });
            expect(r.exitCode, r.out).toBe(1);
            expect(r.fetchCalls).toBe(0);
            expect(r.out).toContain(`namespace: '${ns}'`);
            expect(r.out).toContain('Nothing was published.');
        });
    }

    it("scope 'system': exit 1, nothing uploaded", async () => {
        const r = await publish({ ...base, scope: 'system' });
        expect(r.exitCode, r.out).toBe(1);
        expect(r.fetchCalls).toBe(0);
        expect(r.out).toContain("`scope: 'system'`");
    });

    it("an id under 'com.objectstack.', from the manifest or from --manifest-id: exit 1, nothing uploaded", async () => {
        const own = await publish({ ...base, id: 'com.objectstack.demo' });
        expect(own.exitCode, own.out).toBe(1);
        expect(own.fetchCalls).toBe(0);
        expect(own.out).toContain("the id 'com.objectstack.demo'");
        const flagged = await publish(base, ['--manifest-id', 'com.objectstack.demo']);
        expect(flagged.exitCode, flagged.out).toBe(1);
        expect(flagged.fetchCalls).toBe(0);
        expect(flagged.out).toContain("the id 'com.objectstack.demo'");
    });

    it("a platform pair-shaped id is not exempt here: this door holds no registry ('com.objectstack.workbench.custom')", async () => {
        const r = await publish({ ...base, id: 'com.objectstack.workbench.custom' });
        expect(r.exitCode, r.out).toBe(1);
        expect(r.fetchCalls).toBe(0);
    });

    it('CONTROL: the same artifact under its own id and namespace is uploaded', async () => {
        const r = await publish({ ...base, namespace: 'demo' });
        expect(r.exitCode, r.out).toBeUndefined();
        expect(r.fetchCalls).toBe(2);
    });
});
