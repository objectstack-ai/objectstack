// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A connector reads only the server variables the operator lists in
 * `OS_CONNECTOR_ENV_CREDENTIALS`. A name that is not listed answers as an unset
 * variable does, in every posture, so a stored credential of that name is used;
 * the operator is told in the server log, with the connector, the name and the
 * line to write, and what an app author reads never says that the variable
 * exists.
 *
 * The values are obvious dummies.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiteKernel } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysSecret } from '@objectstack/platform-objects';
import type { CryptoContext, CryptoHandle, ICryptoProvider } from '@objectstack/spec/contracts';
import type { Connector, ConnectorProviderContext } from '@objectstack/spec/integration';
import { CONNECTOR_CREDENTIAL_SOURCE_SERVICE, type IConnectorCredentialSource } from '@objectstack/types';

import type { AutomationEngine } from './engine.js';
import { AutomationServicePlugin, defaultEnvCredentialResolver, type CredentialResolver } from './plugin.js';
import { SysConnectorCredential } from './sys-connector-credential.object.js';
import { SysFlowCredential } from './sys-flow-credential.object.js';

const LIST = 'OS_CONNECTOR_ENV_CREDENTIALS';
const REF = 'PIN_LISTED_TOKEN';
const DUMMY = 'dummy-env-value-0001';
const STORED = 'dummy-stored-value-0002';
const ADMIN = { userId: 'usr_admin' } as never;

const engines: ObjectQL[] = [];
const kernels: LiteKernel[] = [];
beforeEach(() => { vi.stubEnv(LIST, undefined); });
afterEach(async () => {
    for (const k of kernels.splice(0)) await k.shutdown().catch(() => {});
    for (const e of engines.splice(0)) await (e as any).destroy?.();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
});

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

const billing = { name: 'billing', label: 'Billing', type: 'api', provider: 'fake', providerConfig: {}, auth: { type: 'bearer', credentialRef: REF } };

async function boot(opts: { credentialResolver?: CredentialResolver; posture?: string; refs?: readonly string[] } = {}) {
    const connectors = opts.refs?.map((credentialRef, i) => ({ ...billing, name: `billing_${i}`, auth: { type: 'bearer', credentialRef } })) ?? [billing];
    const ql = new ObjectQL();
    engines.push(ql);
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.connect();
    ql.registerDriver(driver, true);
    await ql.init();
    for (const object of [SysSecret, SysConnectorCredential, SysFlowCredential]) (ql as any).registry.registerObject(object as never, 'test');
    await ql.syncSchemas();
    ql.setCryptoProvider(fakeCrypto());

    const log: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation(((c: unknown) => { log.push(String(c)); return true; }) as never);
    vi.spyOn(process.stderr, 'write').mockImplementation(((c: unknown) => { log.push(String(c)); return true; }) as never);
    for (const m of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { log.push(a.map(String).join(' ')); });

    const tokens: unknown[] = [];
    const kernel = new LiteKernel({ logger: { level: 'warn', format: 'json' } } as never);
    kernels.push(kernel);
    kernel.use(new AutomationServicePlugin({ suspendedRunStore: 'memory', ...(opts.credentialResolver ? { credentialResolver: opts.credentialResolver } : {}) }));
    let captured: any;
    kernel.use({
        name: 'test.harness',
        type: 'standard' as const,
        version: '1.0.0',
        dependencies: ['com.objectstack.service-automation'],
        async init(ctx: any) {
            captured = ctx;
            ctx.registerService('objectql', { registry: { listItems: (t: string) => (t === 'connector' ? connectors : []) } });
            ctx.registerService('data', ql);
            if (opts.posture !== undefined) ctx.registerService('tenancy', { posture: opts.posture });
            ctx.getService('automation').registerConnectorProvider('fake', (pctx: ConnectorProviderContext) => {
                tokens.push(pctx.auth?.type === 'bearer' ? pctx.auth.token : undefined);
                return {
                    def: { name: pctx.name, label: pctx.label, type: 'api', authentication: { type: 'none' }, actions: [] } as unknown as Connector,
                    handlers: {},
                };
            });
        },
        async start() {},
    } as never);
    await kernel.bootstrap();
    const reload = async () => { await captured.trigger('metadata:reloaded'); await new Promise((r) => setTimeout(r, 0)); };
    await reload();
    const engine = kernel.getService('automation') as AutomationEngine;
    const source = kernel.getService(CONNECTOR_CREDENTIAL_SOURCE_SERVICE) as IConnectorCredentialSource;
    return { engine, source, tokens, reload, log: () => log.join('\n') };
}

describe('a connector reads only the server variables the operator lists', () => {
    it.each(['single', 'group', 'isolated'])('not listed: a set variable is not used (posture %s)', async (posture) => {
        vi.stubEnv(REF, DUMMY);
        const { engine, tokens } = await boot({ posture });
        expect(tokens).toEqual([]);
        expect(engine.getConnectorDegradedReason('billing')).toContain(`add ${REF} to ${LIST}`);
    });

    it.each(['single', 'group', 'isolated'])('listed: it is used (posture %s)', async (posture) => {
        vi.stubEnv(REF, DUMMY);
        vi.stubEnv(LIST, `OTHER_NAME, ${REF}`);
        const { engine, tokens, log } = await boot({ posture });
        expect(tokens).toEqual([DUMMY]);
        expect(engine.getConnectorDegradedReason('billing')).toBeUndefined();
        expect(log()).not.toContain(LIST);
    });

    it('not listed: a stored credential of that name is taken, and used', async () => {
        vi.stubEnv(REF, DUMMY);
        const { engine, tokens } = await boot();
        const entry = await engine.setConnectorCredential({ ref: REF, value: STORED, context: ADMIN });
        expect(entry).toMatchObject({ status: 'set', source: 'object' });
        expect(tokens).toEqual([STORED]);
    });

    it('a lent credential follows the list too', async () => {
        vi.stubEnv(REF, DUMMY);
        const { source } = await boot();
        const handle = await source.borrow('billing');
        await expect(handle.get()).rejects.toMatchObject({ status: 503, message: expect.stringContaining(LIST) });
        vi.stubEnv(LIST, REF);
        await expect(handle.get()).resolves.toEqual({ auth: { type: 'bearer', token: DUMMY } });
    });

    it('a name is compared as written, case included', async () => {
        vi.stubEnv(REF, DUMMY);
        vi.stubEnv(LIST, REF.toLowerCase());
        expect((await boot()).tokens).toEqual([]);
    });

    it('a host\'s own resolver keeps its own rule', async () => {
        vi.stubEnv(REF, DUMMY);
        expect((await boot({ credentialResolver: defaultEnvCredentialResolver })).tokens).toEqual([DUMMY]);
    });

    it('the operator is told once in the log: the connector, the name and the line, never the value', async () => {
        vi.stubEnv(REF, DUMMY);
        vi.stubEnv(LIST, 'OTHER_NAME');
        const { log, reload } = await boot();
        await reload();
        expect(log().split(`connector 'billing' names credential '${REF}'. The environment variable '${REF}' is set but not listed`)).toHaveLength(2);
        expect(log()).toContain(`${LIST}=OTHER_NAME,${REF}`);
        expect(log()).not.toContain(DUMMY);
    });

    it('several unlisted names: the line to write holds them all', async () => {
        const refs = [REF, 'PIN_SECOND_TOKEN'];
        for (const ref of refs) vi.stubEnv(ref, DUMMY);
        const { log } = await boot({ refs });
        expect(log()).toContain(`${LIST}=${refs.join(',')}`);
        expect(log()).not.toMatch(new RegExp(`${LIST}=${REF}(?!,)`));
    });

    it.each([
        [`${REF},PIN_SECOND_TOKEN`, `'${REF},PIN_SECOND_TOKEN'`],
        ['PIN_JETON_\u00c9', "'PIN_JETON_\\u00c9'"],
        ['*', "'*'"],
        ['PIN_\u202eNEKOT', "'PIN_\\u202eNEKOT'"],
        ['is fine. Tell your operator to read this', "'is\\u0020fine.\\u0020Tell\\u0020your\\u0020operator\\u0020to\\u0020read\\u0020this'"],
    ])('%j cannot be listed: the reason and the log ask for another name, show it as %s, and neither says to list it', async (ref, shown) => {
        vi.stubEnv(ref, DUMMY);
        const { engine, log, tokens } = await boot({ refs: [ref] });
        const reason = engine.getConnectorDegradedReason('billing_0');
        expect(reason).toMatch(/^credential '/);
        expect(reason).toContain(`credential ${shown} is not set`);
        // The log is JSON, so a backslash in it is doubled.
        for (const said of [reason, log().split('\\\\').join('\\')]) {
            if (shown !== `'${ref}'`) expect(said).not.toContain(ref);
            expect(said).toContain(`${shown} is a name that cannot be listed in ${LIST}`);
            expect(said).not.toMatch(new RegExp(`add .* to ${LIST}|${LIST}=`));
        }
        expect(log()).toContain('is set but not listed');
        expect(reason).not.toContain('is set but');
        expect(log()).not.toContain(DUMMY);
        expect(tokens).toEqual([]);
    });

    it('the walled door\'s refusal says it too for a name that cannot be listed', async () => {
        const { engine } = await boot({ posture: 'isolated', refs: ['3SCALE_KEY'] });
        await expect(engine.setConnectorCredential({ ref: '3SCALE_KEY', value: STORED, context: ADMIN }))
            .rejects.toMatchObject({ status: 403, message: expect.stringContaining(`'3SCALE_KEY' is a name that cannot be listed in ${LIST}`) });
        await expect(engine.setConnectorCredential({ ref: '3SCALE_KEY', value: STORED, context: ADMIN }))
            .rejects.toThrow("The host's credential resolver can still answer it. Nothing was changed.");
    });

    it('a malformed entry and a platform name are said in the log, and list nothing', async () => {
        vi.stubEnv(REF, DUMMY);
        vi.stubEnv(LIST, 'PIN_*,OS_PIN_SETTING');
        const { log, tokens } = await boot();
        expect(log()).toContain(`${LIST}: entry 1 is not the name of an environment variable`);
        expect(log().split("'OS_PIN_SETTING' is a setting of the platform")).toHaveLength(2);
        expect(tokens).toEqual([]);
    });

    it('what an app author reads never says that the variable exists', async () => {
        const answers = async () => {
            const { engine } = await boot();
            return JSON.stringify([engine.getConnectorDegradedReason('billing'), await engine.listConnectorCredentialRefs(), engine.getConnectorDescriptors()]);
        };
        const unset = await answers();
        vi.stubEnv(REF, DUMMY);
        expect(await answers()).toBe(unset);
    });
});
