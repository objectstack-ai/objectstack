// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A reference in metadata names a credential of the app, never a setting of the
 * platform: on every road a reference takes to a value, the environment answers
 * nothing for a name the platform owns (`isPlatformEnvName`,
 * `@objectstack/spec/shared`), whether or not it is set, and the reason says to
 * choose another name. The stored value and the host's resolver are asked as
 * for any name.
 *
 * The values are obvious dummies.
 */

import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LiteKernel } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysSecret } from '@objectstack/platform-objects';
import type { CryptoContext, CryptoHandle, ICryptoProvider } from '@objectstack/spec/contracts';
import type { Connector, ConnectorProviderContext } from '@objectstack/spec/integration';
import { PLATFORM_ENV_OLDER_NAMES, platformEnvNameReason, unreadEnvReferenceReason } from '@objectstack/spec/shared';
import { CONNECTOR_CREDENTIAL_SOURCE_SERVICE, type IConnectorCredentialSource } from '@objectstack/types';

import { AutomationEngine, type FlowTriggerBinding } from './engine.js';
import { AutomationServicePlugin, defaultEnvCredentialResolver, type CredentialResolver } from './plugin.js';
import { SysConnectorConnection } from './sys-connector-connection.object.js';
import { SysConnectorCredential } from './sys-connector-credential.object.js';
import { SysFlowCredential } from './sys-flow-credential.object.js';

/** One name of each kind the platform owns: a prefix, the older prefix, each older bare name, another case. */
const PLATFORM_NAMES = ['OS_PIN_SETTING', 'OBJECTSTACK_PIN_SETTING', ...PLATFORM_ENV_OLDER_NAMES, 'os_pin_setting'];
const PLATFORM_NAME = 'OS_PIN_SETTING';
const APP_NAME = 'PIN_APP_TOKEN';
const DUMMY = 'dummy-env-value-0001';
const DUMMY_STORED = 'dummy-stored-value-0002';
const ADMIN = { userId: 'usr_admin' } as never;
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

const engines: ObjectQL[] = [];
const kernels: LiteKernel[] = [];
afterEach(async () => {
    for (const k of kernels.splice(0)) await k.shutdown().catch(() => {});
    for (const e of engines.splice(0)) await (e as any).destroy?.();
    vi.unstubAllEnvs();
});

/** Reversible stand-in cipher: the seam is the engine's, not the cipher's. */
function fakeCrypto(): ICryptoProvider {
    let n = 0;
    const flip = (s: string) => [...s].reverse().join('');
    return {
        encrypt: async (plain: string, _ctx: CryptoContext): Promise<CryptoHandle> =>
            ({ id: `sec_${n += 1}`, kmsKeyId: 'test', alg: 'test-rev', version: 1, ciphertext: flip(plain) }),
        decrypt: async (handle: CryptoHandle) => flip(handle.ciphertext),
        rotateKey: async (handle: CryptoHandle) => ({ ...handle, version: handle.version + 1 }),
        digest: (plain: string) => `d:${plain.length}`,
        keyedDigest: async (plain: string) => `k:${plain.length}`,
    };
}

const instance = (auth: Record<string, unknown>) =>
    ({ name: 'billing', label: 'Billing', type: 'api', provider: 'fake', providerConfig: {}, auth });
const bearer = (credentialRef: string) => instance({ type: 'bearer', credentialRef });

async function boot(declared: unknown[], opts: { credentialResolver?: CredentialResolver; posture?: string } = {}) {
    const ql = new ObjectQL();
    engines.push(ql);
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.connect();
    ql.registerDriver(driver, true);
    await ql.init();
    for (const object of [SysSecret, SysConnectorCredential, SysConnectorConnection, SysFlowCredential]) {
        (ql as any).registry.registerObject(object as never, 'test');
    }
    await ql.syncSchemas();
    ql.setCryptoProvider(fakeCrypto());

    const materialized: ConnectorProviderContext[] = [];
    const kernel = new LiteKernel({ logger: { level: 'error' } } as never);
    kernels.push(kernel);
    kernel.use(new AutomationServicePlugin({
        suspendedRunStore: 'memory',
        connectorOAuthRedirectUri: 'https://app.example.com/callback',
        ...(opts.credentialResolver ? { credentialResolver: opts.credentialResolver } : {}),
    }));
    kernel.use({
        name: 'test.harness',
        type: 'standard' as const,
        version: '1.0.0',
        dependencies: ['com.objectstack.service-automation'],
        async init(ctx: any) {
            ctx.registerService('objectql', { registry: { listItems: (t: string) => (t === 'connector' ? declared : []) } });
            ctx.registerService('data', ql);
            if (opts.posture !== undefined) ctx.registerService('tenancy', { posture: opts.posture });
            ctx.getService('automation').registerConnectorProvider('fake', (pctx: ConnectorProviderContext) => {
                materialized.push(pctx);
                return {
                    def: { name: pctx.name, label: pctx.label, type: 'api', authentication: { type: 'none' }, actions: [{ key: 'request', label: 'Request' }] } as unknown as Connector,
                    handlers: { request: async () => ({ status: 200, ok: true, body: {} }) },
                    requestSignerApplied: true,
                };
            }, { credentialHandle: true });
        },
        async start() {},
    } as never);
    await kernel.bootstrap();
    await flush();
    const engine = kernel.getService('automation') as AutomationEngine;
    const source = kernel.getService(CONNECTOR_CREDENTIAL_SOURCE_SERVICE) as IConnectorCredentialSource;
    return { engine, source, materialized };
}

const vector = (file: string) => readFileSync(new URL(`../test-vectors/alipay-v3/${file}`, import.meta.url), 'ascii').trim();
const PRIVATE_KEY = vector('PLACEHOLDER-test-only-rsa2048-private-key.pkcs8.b64');
const PUBLIC_KEY = vector('PLACEHOLDER-test-only-rsa2048-public-key.spki.b64');
const signed = (credentialRef: string, vendorPublicKeyRef: string) =>
    ({ type: 'signed', scheme: 'alipay-v3', keyId: '2021000000000000', credentialRef, vendorPublicKeyRef });

/** Every kind of `auth` that names a reference, with the platform's name at `ref`. */
const AUTH_KINDS: Array<[string, (ref: string) => Record<string, unknown>, string?]> = [
    ['bearer', (ref) => ({ type: 'bearer', credentialRef: ref })],
    ['api-key', (ref) => ({ type: 'api-key', credentialRef: ref })],
    ['basic', (ref) => ({ type: 'basic', username: 'svc', credentialRef: ref })],
    ['oauth2 client credentials', (ref) => ({
        type: 'oauth2', grant: 'client_credentials', tokenUrl: 'https://idp.example.com/token', clientId: 'c1', credentialRef: ref,
    })],
    ['app-credential', (ref) => ({ type: 'app-credential', vendor: 'feishu', appId: 'cli_a1b2', credentialRef: ref })],
    ['signed, the key', (ref) => signed(ref, 'PIN_ALIPAY_PUBLIC_KEY'), PRIVATE_KEY],
    ['signed, the vendor public key', (ref) => signed('PIN_ALIPAY_PRIVATE_KEY', ref), PUBLIC_KEY],
];

describe('a reference in metadata names a credential of the app, never a setting of the platform', () => {
    it.each(PLATFORM_NAMES)('the environment answers nothing for %s', (name) => {
        vi.stubEnv(name, DUMMY);
        expect(defaultEnvCredentialResolver(name)).toBeUndefined();
    });

    it.each([...PLATFORM_ENV_OLDER_NAMES, APP_NAME].flatMap((name) => [`${name}\0`, `${name}\0_REST`, `${name}\n`, `${name}=`]))(
        'a reference that is no variable name is not read from the environment: %j', (ref) => {
            // A value that begins with `=`, so a lookup of `NAME=` would find it.
            vi.stubEnv(ref.replace(/[\0\n=].*$/s, ''), `=${DUMMY}`);
            expect(defaultEnvCredentialResolver(ref)).toBeUndefined();
        });

    it.each(['PIN-APP-TOKEN', 'pin.app.token'])('CONTROL: the environment answers for a name with a dash or a dot: %s', (name) => {
        vi.stubEnv(name, DUMMY);
        expect(defaultEnvCredentialResolver(name)).toBe(DUMMY);
    });

    it('an instance whose reference is no variable name is degraded, and never materialized', async () => {
        vi.stubEnv('PGPASSWORD', DUMMY);
        const { engine, materialized } = await boot([bearer('PGPASSWORD\0')]);
        expect(materialized).toEqual([]);
        expect(engine.getConnectorDegradedReason('billing')).toContain('names a setting of the platform');
    });

    it.each(['PIN_APP_TOKEN=', 'PIN_APP_TOKEN\ud800'])('an instance whose reference is no variable name says so, and the next one comes up: %j', async (ref) => {
        vi.stubEnv('OS_CONNECTOR_ENV_CREDENTIALS', APP_NAME);
        vi.stubEnv(APP_NAME, DUMMY);
        const { engine, materialized } = await boot([bearer(ref), { ...bearer(APP_NAME), name: 'second' }]);
        expect(engine.getConnectorDegradedReason('billing')).toContain(unreadEnvReferenceReason(ref));
        expect(engine.getConnectorDegradedReason('billing')).not.toMatch(/is not set|as the environment variable/);
        expect(materialized.map((ctx) => ctx.name)).toEqual(['second']);
    });

    it('CONTROL: the environment answers for a name of the app', () => {
        vi.stubEnv(APP_NAME, DUMMY);
        expect(defaultEnvCredentialResolver(APP_NAME)).toBe(DUMMY);
    });

    it.each(AUTH_KINDS)('%s: the instance is degraded, and never materialized', async (_kind, auth, value = DUMMY) => {
        vi.stubEnv('OS_CONNECTOR_ENV_CREDENTIALS', `PIN_ALIPAY_PRIVATE_KEY,PIN_ALIPAY_PUBLIC_KEY,${PLATFORM_NAME},${APP_NAME}`);
        vi.stubEnv('PIN_ALIPAY_PRIVATE_KEY', PRIVATE_KEY);
        vi.stubEnv('PIN_ALIPAY_PUBLIC_KEY', PUBLIC_KEY);
        vi.stubEnv(PLATFORM_NAME, value);
        const { engine, materialized } = await boot([instance(auth(PLATFORM_NAME))]);
        expect(materialized).toEqual([]);
        expect(engine.getConnectorDegradedReason('billing')).toContain(platformEnvNameReason(PLATFORM_NAME));
    });

    it.each(AUTH_KINDS)('CONTROL: %s materializes on a name of the app', async (_kind, auth, value = DUMMY) => {
        vi.stubEnv('OS_CONNECTOR_ENV_CREDENTIALS', `PIN_ALIPAY_PRIVATE_KEY,PIN_ALIPAY_PUBLIC_KEY,${PLATFORM_NAME},${APP_NAME}`);
        vi.stubEnv('PIN_ALIPAY_PRIVATE_KEY', PRIVATE_KEY);
        vi.stubEnv('PIN_ALIPAY_PUBLIC_KEY', PUBLIC_KEY);
        vi.stubEnv(APP_NAME, value);
        const { materialized } = await boot([instance(auth(APP_NAME))]);
        expect(materialized).toHaveLength(1);
    });

    it('a lent credential refuses with the same reason', async () => {
        vi.stubEnv(PLATFORM_NAME, DUMMY);
        const { source } = await boot([bearer(PLATFORM_NAME)]);
        const refused = await (await source.borrow('billing')).get().then(() => undefined, (e: Error) => e);
        expect(refused).toMatchObject({ status: 503 });
        expect(refused?.message).toContain(platformEnvNameReason(PLATFORM_NAME));
    });

    it('an api flow\'s secretRef: a post is refused with the same reason', async () => {
        vi.stubEnv('AUTH_SECRET', DUMMY);
        const started: FlowTriggerBinding[] = [];
        const engine = new AutomationEngine({ debug() {}, info() {}, warn() {}, error() {} } as never);
        engine.registerTrigger({ type: 'api', start: (b) => { started.push(b); }, stop: () => {} });
        await engine.registerFlow('hook', {
            name: 'hook', label: 'hook', type: 'api', status: 'active',
            nodes: [
                { id: 'begin', type: 'start', label: 'Start', config: { hookId: 'h1', secretRef: 'AUTH_SECRET' } },
                { id: 'finish', type: 'end', label: 'End' },
            ],
            edges: [{ id: 'e1', source: 'begin', target: 'finish' }],
        } as never);
        const refused = await started[0]!.resolveSecret!().then(() => undefined, (e: Error) => e);
        expect(refused?.message).toContain(platformEnvNameReason('AUTH_SECRET'));
        expect(refused?.message).not.toContain(DUMMY);
    });

    it('nothing it answers says whether the variable is set', async () => {
        const answers = async () => {
            const { engine, source } = await boot([bearer(PLATFORM_NAME)]);
            const lent = await (await source.borrow('billing')).get().then(() => undefined, (e: Error) => e);
            return JSON.stringify([
                engine.getConnectorDegradedReason('billing'), await engine.listConnectorCredentialRefs(),
                engine.getConnectorDescriptors(), lent?.message,
            ]);
        };
        const unset = await answers();
        vi.stubEnv(PLATFORM_NAME, DUMMY);
        expect(await answers()).toBe(unset);
        expect(unset).toContain('"status":"missing","source":null,"writable":true');
    });

    it('under a walled posture the reason names no Setup page, and neither does the refused write', async () => {
        vi.stubEnv(PLATFORM_NAME, DUMMY);
        const { engine } = await boot([bearer(PLATFORM_NAME)], { posture: 'isolated' });
        const reason = engine.getConnectorDegradedReason('billing');
        expect(reason).toContain(platformEnvNameReason(PLATFORM_NAME));
        expect(reason).not.toMatch(/Setup|credential-refs/);
        await expect(engine.setConnectorCredential({ ref: PLATFORM_NAME, value: DUMMY_STORED, context: ADMIN }))
            .rejects.toMatchObject({ status: 403, message: expect.stringContaining(platformEnvNameReason(PLATFORM_NAME)) });
    });

    it('CONTROL: a stored value under such a name is taken and used', async () => {
        vi.stubEnv(PLATFORM_NAME, DUMMY);
        const { engine, materialized } = await boot([bearer(PLATFORM_NAME)]);
        const entry = await engine.setConnectorCredential({ ref: PLATFORM_NAME, value: DUMMY_STORED, context: ADMIN });
        expect(entry).toMatchObject({ status: 'set', source: 'object' });
        expect(materialized.map((ctx) => ctx.auth)).toEqual([{ type: 'bearer', token: DUMMY_STORED }]);
        expect(engine.getConnectorDegradedReason('billing')).toBeUndefined();
    });

    it.each(['single', 'isolated'])('CONTROL: the host\'s resolver is asked for such a name (posture %s)', async (posture) => {
        vi.stubEnv(PLATFORM_NAME, DUMMY);
        const { materialized } = await boot([bearer(PLATFORM_NAME)], {
            posture, credentialResolver: (ref) => (ref === PLATFORM_NAME ? DUMMY_STORED : undefined),
        });
        expect(materialized.map((ctx) => ctx.auth)).toEqual([{ type: 'bearer', token: DUMMY_STORED }]);
    });
});
