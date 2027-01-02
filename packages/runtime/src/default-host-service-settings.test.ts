// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// The artifact-only boot (`os start --artifact`, `OS_ARTIFACT_PATH`, the
// container image) builds the platform's services from the compiled artifact.
// It used to hand on `requires`, `objects` and a few more keys, and none of
// `appName`, `email`, `sms`, `push` and `analyticsCubes`: an app that names its
// sender sent mail as `no-reply@objectstack.local`, and a cube it declares
// answered 404, with nothing in the log.
//
// The first case below holds the two lists together: the keys the providers
// are built from, RECORDED while the one shared rule reads them, and the keys
// this boot hands on. A provider that starts to read a new key turns it red.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    CAPABILITY_PROVIDERS,
    resolveCapabilityArgument,
    resolveCapabilityExtras,
    stackDeclaredCapabilities,
    stackItemCapabilities,
} from '@objectstack/core';
import { ObjectStackDefinitionSchema } from '@objectstack/spec';
import { createDefaultHostConfig } from './default-host.js';
import { createStandaloneStack } from './standalone-stack.js';

// First transform paid at module load, never inside a clocked case.
import '@objectstack/service-datasource';
import '@objectstack/objectql';
import '@objectstack/metadata';
import './default-datasource-plugin.js';
import './app-plugin.js';

const cube = (name: string) => ({
    name,
    title: name,
    sql: 'mailer_note',
    measures: { count: { label: 'Count', type: 'count', sql: '*' } },
    dimensions: {},
});

const SETTINGS = {
    appName: 'Probe App',
    email: { provider: 'log', defaultFrom: { name: 'Probe', address: 'hello@probe.example' }, retries: 7 },
    sms: { retries: 6 },
    push: { transport: 'direct', fcm: { projectId: 'example-app', credentialRef: 'FCM_SERVICE_ACCOUNT' } },
    analyticsCubes: [cube('notes')],
};

const BODY = {
    manifest: { id: 'com.example.mailer', name: 'mailer', version: '1.0.0', type: 'app', namespace: 'mailer' },
    requires: ['push'],
    objects: [{ name: 'mailer_note', label: 'Note', fields: { title: { type: 'text', label: 'Title' } } }],
};

/** An artifact value of the right kind for each key the providers read. */
const SAMPLES: Record<string, unknown> = {
    ...SETTINGS,
    requires: BODY.requires,
    knowledgeSources: [{ name: 'notes', label: 'Notes', source: { kind: 'object', object: 'mailer_note', content: ['title'] } }],
};

/** `packages` is how a collection is looked up, not a setting of its own. */
const NOT_A_SETTING = new Set(['packages']);

/** Every stack key `read` looks at, whichever token it is looking for. */
function recordKeys(read: (stack: object) => void): Set<string> {
    const keys = new Set<string>();
    read(new Proxy({}, {
        get(_target, key) {
            if (typeof key === 'string') keys.add(key);
            return undefined;
        },
    }));
    return keys;
}

/** Stands in for a provider module: whatever reader the rule asks for, it has. */
const ANY_PROVIDER_MODULE = new Proxy({}, { get: () => () => ({ options: {} }) }) as Record<string, unknown>;

/** The stack keys the shared capability rule reads, over every provider there is. */
function keysTheServicesRead(): string[] {
    const keys = recordKeys((stack) => {
        stackDeclaredCapabilities(stack);
        stackItemCapabilities(stack);
        for (const token of Object.keys(CAPABILITY_PROVIDERS)) {
            const input = { stack, packageRoot: '/app', providerModule: ANY_PROVIDER_MODULE, env: {} };
            resolveCapabilityArgument(token, input);
            resolveCapabilityExtras(token, input);
        }
    });
    // A key the stack definition does not declare (the legacy `cubes` spelling)
    // is in no artifact `os build` writes, so there is nothing to hand on.
    const declared = ObjectStackDefinitionSchema.shape as Record<string, unknown>;
    return [...keys].filter((key) => key in declared && !NOT_A_SETTING.has(key)).sort();
}

let dir = '';
const boot = { databaseUrl: ':memory:' };

function artifact(name: string, value: unknown): string {
    const path = join(dir, `${name}.json`);
    writeFileSync(path, JSON.stringify(value), 'utf8');
    return path;
}

beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'os-artifact-services-'));
});

afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
});

describe('the artifact-only host config carries what the services are built from', () => {
    it('hands on every stack key the shared capability rule reads', async () => {
        const read = keysTheServicesRead();
        // The recorder works: it sees the keys known today.
        expect(read).toEqual(expect.arrayContaining(['analyticsCubes', 'appName', 'email', 'push', 'requires', 'sms']));
        // A key with no sample is a new one: add it here, and to
        // `ArtifactHostSettings` in default-host.ts.
        expect(read.filter((key) => !(key in SAMPLES))).toEqual([]);

        const config = await createDefaultHostConfig({ ...boot, artifactPath: artifact('every-key', { ...BODY, ...SAMPLES }) });
        expect(read.filter((key) => !(key in config))).toEqual([]);
    });

    it('hands them over as compiled, inside the published `{ schemaVersion, metadata }` envelope too', async () => {
        for (const [name, value] of [
            ['plain', { ...BODY, ...SETTINGS }],
            ['envelope', { schemaVersion: '0.1', metadata: { ...BODY, ...SETTINGS } }],
        ] as const) {
            const config = await createDefaultHostConfig({ ...boot, artifactPath: artifact(name, value) });
            expect(config, name).toMatchObject(SETTINGS);
        }
    });

    it('carries the cubes of every package when they are in the package bodies alone', async () => {
        const pkg = (id: string, extra: object) => ({
            manifest: { id: `com.example.${id}`, name: id, version: '1.0.0', type: 'app', namespace: id, ...extra },
        });
        const config = await createDefaultHostConfig({
            ...boot,
            artifactPath: artifact('packages', {
                manifest: BODY.manifest,
                appName: 'Probe App',
                packages: [pkg('mailer', { analyticsCubes: [cube('notes')] }), pkg('billing', { analyticsCubes: [cube('bills')] })],
            }),
        });
        expect(config.analyticsCubes?.map((c) => c.name)).toEqual(['notes', 'bills']);
        expect(config.appName).toBe('Probe App');
    });

    it.each([
        ['email.apiKey', { email: { provider: 'resend', apiKey: 'not-for-the-log' } }],
        ['email.options.password', { email: { provider: 'smtp', options: { host: 'smtp.example', password: 'not-for-the-log' } } }],
        ['email.options.transportOptions', { email: { provider: 'smtp', options: { host: 'smtp.example', transportOptions: { x: 'not-for-the-log' } } } }],
        ['sms.provider', { sms: { provider: 'twilio' } }],
        ['sms.providerOptions', { sms: { retries: 1, providerOptions: { from: 'not-for-the-log' } } }],
    ])('refuses a block the stack schema refuses: %s', async (path, block) => {
        const refused = createDefaultHostConfig({ ...boot, artifactPath: artifact(path, { ...BODY, ...block }) });
        const message = await refused.then(() => '', (error: Error) => error.message);
        const [key, ...rest] = path.split('.');
        expect(message).toContain(`the artifact's \`${key}\` block is refused`);
        expect(message).toContain(rest[rest.length - 1]);
        expect(message).not.toContain('not-for-the-log');
    });

    it('adds no key when the artifact declares none', async () => {
        const config = await createDefaultHostConfig({ ...boot, artifactPath: artifact('none', BODY) });
        for (const key of Object.keys(SETTINGS)) expect(config).not.toHaveProperty(key);
        expect(config.manifest?.id).toBe(BODY.manifest.id);
    });
});

describe('the standalone stack a config boot spreads over its own config', () => {
    it('carries none of them, so an older artifact cannot replace what the config states', async () => {
        const stack = await createStandaloneStack({ ...boot, artifactPath: artifact('stale', { ...BODY, ...SETTINGS }) });
        expect(stack.manifest?.id).toBe(BODY.manifest.id);
        for (const key of Object.keys(SETTINGS)) expect(stack).not.toHaveProperty(key);
    });
});
