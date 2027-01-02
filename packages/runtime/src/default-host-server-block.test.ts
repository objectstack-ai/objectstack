// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// The artifact-only boot (`os start --artifact` / `os serve` with no
// `objectstack.config.ts`) reads its whole config off the compiled artifact.
// Its `server` block was left behind: `serve` handed `undefined` to the auth
// plugin and to the dispatcher, so an app that names its reverse proxy was
// judged by the proxy's address, and its inbound budget was never armed.
//
// The block belongs to that boot ONLY. A config boot spreads
// `createStandaloneStack`'s result over its authored config, and the artifact
// beside it can be older than the config, so the stack must not carry it.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDefaultHostConfig } from './default-host.js';
import { createStandaloneStack } from './standalone-stack.js';

// First transform paid at module load, never inside a clocked case.
import '@objectstack/service-datasource';
import '@objectstack/objectql';
import '@objectstack/metadata';
import './default-datasource-plugin.js';
import './app-plugin.js';

const SERVER = {
    trustProxy: { networks: ['127.0.0.1', '::1'], header: 'x-forwarded-for' as const },
    security: { rateLimit: { enabled: true, windowMs: 60_000, maxRequests: 300 } },
};

const BODY = {
    manifest: { id: 'com.example.proxied', name: 'proxied', version: '1.0.0', type: 'app', namespace: 'proxied' },
    objects: [{ name: 'proxied_note', label: 'Note', fields: { title: { type: 'text', label: 'Title' } } }],
};

let dir = '';
const boot = { databaseUrl: ':memory:' };

function artifact(name: string, value: unknown): string {
    const path = join(dir, `${name}.json`);
    writeFileSync(path, JSON.stringify(value), 'utf8');
    return path;
}

beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'os-artifact-server-'));
});

afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
});

describe('the artifact-only host config carries the artifact\'s `server` block', () => {
    it('hands over `trustProxy` and `security.rateLimit` as compiled', async () => {
        const config = await createDefaultHostConfig({ ...boot, artifactPath: artifact('plain', { ...BODY, server: SERVER }) });
        expect(config.server).toEqual(SERVER);
    });

    it('reads it inside the published `{ schemaVersion, metadata }` envelope too', async () => {
        const path = artifact('envelope', { schemaVersion: '0.1', metadata: { ...BODY, server: SERVER } });
        const config = await createDefaultHostConfig({ ...boot, artifactPath: path });
        expect(config.server).toEqual(SERVER);
    });

    it('adds no key when the artifact declares none', async () => {
        const config = await createDefaultHostConfig({ ...boot, artifactPath: artifact('none', BODY) });
        expect(config).not.toHaveProperty('server');
        // The rest of the surfaced shape is untouched.
        expect(config.manifest?.id).toBe(BODY.manifest.id);
    });
});

describe('the standalone stack a config boot spreads over its own config', () => {
    it('does not carry the block, so an older artifact cannot replace what the config states', async () => {
        const stack = await createStandaloneStack({ ...boot, artifactPath: artifact('stale', { ...BODY, server: SERVER }) });
        expect(stack.manifest?.id).toBe(BODY.manifest.id);
        expect(stack).not.toHaveProperty('server');
    });
});
