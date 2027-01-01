// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0143 D3–D6 — connecting an `oauth2` `authorization_code` instance, end to
 * end: the connection record on a real ObjectQL over SQLite (so the
 * `Field.secret` seam is the engine's), a real token endpoint on a local HTTP
 * server, and a provider that asks the credential handle on every request.
 *
 *  - D3: one row per organization and instance; the refresh token encrypted
 *    and masked; the access token never stored;
 *  - D4: per-dispatch refresh, once on a 401; `invalid_grant` → "reconnect
 *    required"; an unreachable token endpoint → CONNECTOR_UPSTREAM_UNAVAILABLE;
 *    never authorized → "not connected", never a failed boot; the connection
 *    selected by the run's organization;
 *  - D5: state and PKCE bound to the user and organization that began the
 *    connect, single use; the redirect URI fixed per deployment;
 *  - D6: a grant is never a sign-in account;
 *  - no token, code, verifier or client secret in a log line, a descriptor,
 *    a degraded reason, a door answer, an engine read, or `sys_metadata`.
 *
 * The values below are obvious dummies.
 */
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { LiteKernel } from '@objectstack/core';
import { ObjectQL, SchemaRegistry } from '@objectstack/objectql';
import { collectMaskedReadFields } from '@objectstack/objectql/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysSecret } from '@objectstack/platform-objects';
import { callWithBorrowedCredential } from '@objectstack/types';
import type { CryptoContext, CryptoHandle, ICryptoProvider } from '@objectstack/spec/contracts';
import type { Connector, ConnectorProviderContext, ConnectorProviderFactory } from '@objectstack/spec/integration';

import { AutomationServicePlugin } from './plugin.js';
import { AutomationEngine } from './engine.js';
import type { ConnectorConnectionDoor } from './engine.js';
import { SysConnectorCredential } from './sys-connector-credential.object.js';
import { SysConnectorConnection } from './sys-connector-connection.object.js';
import { SysFlowCredential } from './sys-flow-credential.object.js';
import { CONNECTOR_CONNECTION_OBJECT } from './connector-connections.js';

const CLIENT_SECRET = 'dummy-client-secret-26702';
const GOOD_CODE = 'dummy-code-26702';
const REDIRECT_URI = 'https://app.example.com/api/v1/automation/connectors/oauth/callback';
const SYSTEM = { isSystem: true } as const;
const ADMIN_A = { userId: 'usr_admin', tenantId: 'org_a' };
const ADMIN_B = { userId: 'usr_admin', tenantId: 'org_b' };

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

// ─── The authorization server ────────────────────────────────────────

interface TokenRequest {
    authorization?: string;
    form: Record<string, string>;
}

const idp = {
    server: undefined as Server | undefined,
    url: '',
    requests: [] as TokenRequest[],
    /** Answer to a refresh_token grant; default rotate. */
    refresh: 'rotate' as 'rotate' | 'invalid_grant' | 'down' | 'no_rotate',
    /** Whether the code exchange issues a refresh token; default yes. */
    exchangeIssuesRefreshToken: true,
    issued: 0,
};

function readBody(req: IncomingMessage): Promise<string> {
    return new Promise((resolve) => {
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', () => resolve(body));
    });
}

beforeAll(async () => {
    idp.server = createServer(async (req, res) => {
        const form = Object.fromEntries(new URLSearchParams(await readBody(req)));
        idp.requests.push({ authorization: req.headers.authorization, form });
        const answer = (status: number, body: unknown) => {
            res.writeHead(status, { 'content-type': 'application/json' });
            res.end(JSON.stringify(body));
        };
        idp.issued += 1;
        const n = idp.issued;
        if (form.grant_type === 'authorization_code') {
            if (form.code !== GOOD_CODE) return answer(400, { error: 'invalid_grant' });
            return answer(200, {
                access_token: `dummy-at-exchange-${n}`,
                token_type: 'Bearer',
                expires_in: 3600,
                ...(idp.exchangeIssuesRefreshToken ? { refresh_token: `dummy-rt-${n}` } : {}),
                scope: 'crm.read',
            });
        }
        if (form.grant_type === 'refresh_token') {
            if (idp.refresh === 'down') return answer(503, {});
            if (idp.refresh === 'invalid_grant') return answer(400, { error: 'invalid_grant', error_description: `${form.refresh_token} revoked` });
            return answer(200, {
                access_token: `dummy-at-refresh-${n}`,
                token_type: 'Bearer',
                expires_in: 3600,
                ...(idp.refresh === 'rotate' ? { refresh_token: `dummy-rt-${n}` } : {}),
            });
        }
        return answer(400, { error: 'unsupported_grant_type' });
    });
    await new Promise<void>((r) => idp.server!.listen(0, '127.0.0.1', () => r()));
    idp.url = `http://127.0.0.1:${(idp.server!.address() as AddressInfo).port}`;
});

afterAll(async () => {
    await new Promise<void>((r) => idp.server!.close(() => r()));
});

// ─── The deployment ──────────────────────────────────────────────────

function fakeCrypto(): ICryptoProvider {
    let n = 0;
    return {
        async encrypt(plain: string, _ctx: CryptoContext): Promise<CryptoHandle> {
            n += 1;
            return { id: `sec_${n}`, kmsKeyId: 'test', alg: 'test-rev', version: 1, ciphertext: [...plain].reverse().join('') };
        },
        async decrypt(handle: CryptoHandle): Promise<string> {
            return [...handle.ciphertext].reverse().join('');
        },
        async rotateKey(handle: CryptoHandle): Promise<CryptoHandle> {
            return { ...handle, version: handle.version + 1 };
        },
        digest: (plain: string) => `d:${plain.length}`,
        keyedDigest: async (plain: string) => `k:${plain.length}`,
    };
}

/** The declared `authorization_code` instance. */
function crm(over: Record<string, unknown> = {}) {
    return {
        name: 'crm',
        label: 'CRM',
        type: 'api',
        provider: 'granted',
        providerConfig: {},
        auth: {
            type: 'oauth2',
            grant: 'authorization_code',
            authorizationUrl: 'https://idp.example.com/authorize',
            tokenUrl: `${idp.url}/token`,
            clientId: 'client-26702',
            credentialRef: 'CRM_CLIENT_SECRET',
            scopes: ['crm.read'],
        },
        _packageId: 'com.example.crm',
        ...over,
    };
}

/**
 * A provider in the shape S2's will have: registered as asking the handle, and
 * every request presents what `callWithBorrowedCredential` hands it for the
 * run's organization. The upstream accepts the tokens in `accepted` (every
 * token, when it is `undefined`) and records what it was sent.
 */
function grantedProvider() {
    const state = {
        materialized: [] as ConnectorProviderContext[],
        sent: [] as string[],
        accepted: undefined as Set<string> | undefined,
    };
    const factory: ConnectorProviderFactory = (ctx) => {
        state.materialized.push(ctx);
        return {
            def: {
                name: ctx.name,
                label: ctx.label,
                type: 'api',
                authentication: { type: 'none' },
                actions: [{ key: 'request', label: 'Request' }],
            } as unknown as Connector,
            handlers: {
                request: async (_input, actionCtx) => callWithBorrowedCredential(
                    ctx.credentialHandle!,
                    async (auth) => {
                        const token = auth.type === 'bearer' ? auth.token : '';
                        state.sent.push(token);
                        return state.accepted === undefined || state.accepted.has(token)
                            ? { status: 200, ok: true }
                            : { status: 401, ok: false };
                    },
                    { organizationId: (actionCtx as { automation?: { tenantId?: string } })?.automation?.tenantId },
                ),
            },
        };
    };
    return { factory, state };
}

const engines: ObjectQL[] = [];
const kernels: LiteKernel[] = [];
afterEach(async () => {
    for (const k of kernels.splice(0)) await k.shutdown().catch(() => {});
    for (const e of engines.splice(0)) {
        try { await (e as any).destroy?.(); } catch { /* noop */ }
    }
    idp.requests.length = 0;
    idp.refresh = 'rotate';
    idp.exchangeIssuesRefreshToken = true;
    idp.issued = 0;
    vi.restoreAllMocks();
});

function captureOutput(): { text: () => string } {
    const chunks: string[] = [];
    const keep = ((c: string | Uint8Array) => { chunks.push(String(c)); return true; }) as never;
    vi.spyOn(process.stdout, 'write').mockImplementation(keep);
    vi.spyOn(process.stderr, 'write').mockImplementation(keep);
    for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) {
        vi.spyOn(console, m).mockImplementation((...args: unknown[]) => { chunks.push(args.map(String).join(' ')); });
    }
    return { text: () => chunks.join('\n') };
}

async function dataEngine(): Promise<ObjectQL> {
    const ql = new ObjectQL();
    engines.push(ql);
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.connect();
    ql.registerDriver(driver, true);
    await ql.init();
    for (const object of [SysSecret, SysConnectorCredential, SysFlowCredential, SysConnectorConnection]) {
        (ql as any).registry.registerObject(object as never, 'test');
    }
    await ql.syncSchemas();
    ql.setCryptoProvider(fakeCrypto());
    return ql;
}

/**
 * `opts.registry` (#31699): a real package-scoped registry the door's name
 * resolution asks; the declared list stays `declared` either way.
 */
async function boot(
    declared: unknown[] = [crm()],
    opts: { redirectUri?: string | null; cluster?: unknown; noData?: boolean; registry?: SchemaRegistry; credentialHandle?: boolean; authFetch?: typeof fetch } = {},
) {
    const ql = await dataEngine();
    const provider = grantedProvider();
    let captured: any;
    const kernel = new LiteKernel({ logger: { level: 'debug', format: 'json' } } as never);
    kernels.push(kernel);
    kernel.use(new AutomationServicePlugin({
        suspendedRunStore: 'memory',
        credentialResolver: (ref) => (ref === 'CRM_CLIENT_SECRET' ? CLIENT_SECRET : undefined),
        ...(opts.redirectUri === null ? {} : { connectorOAuthRedirectUri: opts.redirectUri ?? REDIRECT_URI }),
        ...(opts.authFetch === undefined ? {} : { connectorAuthFetch: opts.authFetch }),
    }));
    kernel.use({
        name: 'test.harness',
        type: 'standard' as const,
        version: '1.0.0',
        dependencies: ['com.objectstack.service-automation'],
        async init(ctx: any) {
            captured = ctx;
            const listItems = (t: string) => (t === 'connector' ? declared : []);
            const registry = opts.registry ? Object.assign(Object.create(opts.registry), { listItems }) : { listItems };
            ctx.registerService('objectql', { registry });
            if (!opts.noData) ctx.registerService('data', ql);
            if (opts.cluster) ctx.registerService('cluster', opts.cluster);
            ctx.getService('automation').registerConnectorProvider('granted', provider.factory, { credentialHandle: opts.credentialHandle ?? true });
        },
        async start() {},
    } as never);
    await kernel.bootstrap();
    await flush();
    const engine = kernel.getService('automation') as AutomationEngine;
    const call = async (organizationId?: string) => engine.resolveConnectorAction('crm', 'request')!(
        {},
        { automation: organizationId === undefined ? {} : { tenantId: organizationId } } as never,
    );
    /** Begin as `context`, and complete as `as` (default the same caller) with `query` over the state. */
    const connect = async (context = ADMIN_A, opts2: { as?: typeof ADMIN_A; code?: string; query?: Record<string, string> } = {}) => {
        const begun = await engine.beginConnectorConnection({ connector: 'crm', context: context as never });
        const state = new URL(begun.authorizationUrl).searchParams.get('state')!;
        const query = opts2.query ?? { code: opts2.code ?? GOOD_CODE, state };
        return { begun, state, done: () => engine.completeConnectorConnection({ query: { state, ...query }, context: (opts2.as ?? context) as never }) };
    };
    /** Fire the reload hook: the runtime reconcile, over `declared` as it stands now. */
    const reload = async () => { await captured.trigger('metadata:reloaded'); await flush(); };
    return { ql, engine, provider, call, connect, kernel, reload };
}

const rowsOf = async (ql: ObjectQL) => (await ql.find(CONNECTOR_CONNECTION_OBJECT, { context: SYSTEM } as never)) as any[];

// ─── The host's transport ────────────────────────────────────────────

describe('`connectorAuthFetch` — the fetch the token requests are sent with', () => {
    /** The global `fetch`, recording the grant of each request it sent. */
    function recordingFetch() {
        const sent: { url: string; grant: string | null }[] = [];
        const authFetch: typeof fetch = async (input, init) => {
            sent.push({ url: String(input), grant: new URLSearchParams(String(init?.body)).get('grant_type') });
            return fetch(input, init);
        };
        return { sent, authFetch };
    }

    it('sends the code exchange and the refresh', async () => {
        const { sent, authFetch } = recordingFetch();
        const { connect, call, provider } = await boot([crm()], { authFetch });
        await (await connect()).done();
        expect(sent).toEqual([{ url: `${idp.url}/token`, grant: 'authorization_code' }]);
        provider.state.accepted = new Set(['dummy-at-refresh-2']);
        expect(await call('org_a')).toMatchObject({ status: 200 });
        expect(sent).toEqual([
            { url: `${idp.url}/token`, grant: 'authorization_code' },
            { url: `${idp.url}/token`, grant: 'refresh_token' },
        ]);
        expect(idp.requests).toHaveLength(2);
    });

    it('sends the client_credentials token request', async () => {
        const { sent, authFetch } = recordingFetch();
        const { authorizationUrl: _url, ...auth } = crm().auth;
        const { call } = await boot([crm({ auth: { ...auth, grant: 'client_credentials' } })], { authFetch });
        // The stand-in server issues no client_credentials token: only the request matters here.
        await expect(call('org_a')).rejects.toThrow();
        expect(sent).toEqual([{ url: `${idp.url}/token`, grant: 'client_credentials' }]);
    });

    it('a rejection of it is answered as an authorization server that cannot be reached, and nothing is connected', async () => {
        const { connect, ql } = await boot([crm()], { authFetch: async () => { throw new Error('not sent'); } });
        await expect((await connect()).done()).rejects.toMatchObject({ status: 503, code: 'SERVICE_UNAVAILABLE' });
        expect(idp.requests).toHaveLength(0);
        expect(await rowsOf(ql)).toHaveLength(0);
    });
});

// ─── D4 boot, D5 flow ────────────────────────────────────────────────

describe('ADR-0143 D4/D5 — connect an instance nobody authorized yet', () => {
    it('boots degraded "not connected"; begin → callback → connected and dispatching, no restart', async () => {
        const { engine, provider, call, connect, ql } = await boot();
        // Never authorized: degraded, named, the factory never asked — and the boot did not fail.
        expect(provider.state.materialized).toHaveLength(0);
        expect(engine.getConnectorDegradedReason('crm')).toContain("connector instance 'crm' is not connected");
        expect(await engine.getConnectorConnection({ connector: 'crm', context: ADMIN_A as never }))
            .toEqual({ connector: 'crm', organizationId: 'org_a', status: 'not_connected', redirectUri: REDIRECT_URI });

        const { begun, done } = await connect();
        const url = new URL(begun.authorizationUrl);
        expect(url.origin + url.pathname).toBe('https://idp.example.com/authorize');
        expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT_URI);
        expect(url.searchParams.get('code_challenge_method')).toBe('S256');
        expect(url.searchParams.get('client_id')).toBe('client-26702');
        expect(url.searchParams.get('scope')).toBe('crm.read');
        expect(begun).toMatchObject({ connector: 'crm', organizationId: 'org_a', expiresAt: expect.any(String) });
        // Beginning writes nothing to the connection record.
        expect(await rowsOf(ql)).toHaveLength(0);

        const state = await done();
        expect(state).toMatchObject({ connector: 'crm', organizationId: 'org_a', status: 'connected', scopes: 'crm.read', connectedBy: 'usr_admin' });

        // The code exchange: the client authenticated with Basic, the verifier
        // is the one whose S256 the authorization request carried, and the
        // redirect URI is repeated (RFC 6749 §4.1.3).
        expect(idp.requests).toHaveLength(1);
        const exchange = idp.requests[0];
        expect(exchange.authorization).toBe(`Basic ${Buffer.from(`client-26702:${CLIENT_SECRET}`).toString('base64')}`);
        expect(exchange.form).toMatchObject({ grant_type: 'authorization_code', code: GOOD_CODE, redirect_uri: REDIRECT_URI });
        expect(createHash('sha256').update(exchange.form.code_verifier).digest('base64url')).toBe(url.searchParams.get('code_challenge'));

        // Materialized with the handle and no static auth; the first dispatch
        // presents the access token the exchange answered (no refresh).
        expect(engine.getConnectorDegradedReason('crm')).toBeUndefined();
        expect(provider.state.materialized).toHaveLength(1);
        expect(provider.state.materialized[0].auth).toBeUndefined();
        expect(await call('org_a')).toMatchObject({ status: 200 });
        expect(provider.state.sent).toEqual(['dummy-at-exchange-1']);
        expect(idp.requests).toHaveLength(1);

        // One row: the refresh token masked on the engine's read, revision 1.
        const rows = await rowsOf(ql);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ organization_id: 'org_a', connector_name: 'crm', status: 'connected', revision: 1 });
        expect(rows[0].refresh_token).not.toBe('dummy-rt-1');
        expect(await (ql as any).resolveSecretField(CONNECTOR_CONNECTION_OBJECT, rows[0].id, 'refresh_token')).toBe('dummy-rt-1');
    });

    it('⛔ a callback completed by another user, or in another organization, is refused before its code is used', async () => {
        const { engine, connect, ql } = await boot();
        for (const as of [{ userId: 'usr_attacker', tenantId: 'org_a' }, ADMIN_B]) {
            const { done } = await connect(ADMIN_A, { as });
            await expect(done()).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
        }
        expect(idp.requests).toHaveLength(0);
        expect(await rowsOf(ql)).toHaveLength(0);
        expect(engine.getConnectorDegradedReason('crm')).toContain('is not connected');
    });

    it('⛔ a state is used once: a replayed callback is refused, and so is a state never begun', async () => {
        const { engine, connect } = await boot();
        const { done, state } = await connect();
        await done();
        await expect(done()).rejects.toMatchObject({ status: 400, message: expect.stringContaining('already used') });
        await expect(engine.completeConnectorConnection({ query: { state: `${state}x`, code: GOOD_CODE }, context: ADMIN_A as never }))
            .rejects.toMatchObject({ status: 400 });
        await expect(engine.completeConnectorConnection({ query: { code: GOOD_CODE }, context: ADMIN_A as never }))
            .rejects.toMatchObject({ status: 400, message: expect.stringContaining('carries no state') });
        expect(idp.requests).toHaveLength(1);
    });

    it('⛔ an expired state is refused', async () => {
        const { connect } = await boot();
        const { done } = await connect();
        const later = Date.now() + 601_000;
        vi.spyOn(Date, 'now').mockReturnValue(later);
        await expect(done()).rejects.toMatchObject({ status: 400, message: expect.stringContaining('expired') });
        expect(idp.requests).toHaveLength(0);
    });

    it("an `error` answer is refused naming only a registered code — never the server's own text — and connects nothing", async () => {
        const { connect, ql } = await boot();
        const denied = await (await connect(ADMIN_A, { query: { error: 'access_denied', error_description: 'dummy-echo-text' } })).done()
            .catch((e) => e);
        expect(denied).toMatchObject({ status: 400 });
        expect(denied.message).toContain('(access_denied)');
        expect(denied.message).not.toContain('dummy-echo-text');
        const odd = await (await connect(ADMIN_A, { query: { error: 'dummy-unregistered-code' } })).done().catch((e) => e);
        expect(odd.message).not.toContain('dummy-unregistered-code');
        const bad = await (await connect(ADMIN_A, { code: 'dummy-wrong-code' })).done().catch((e) => e);
        expect(bad).toMatchObject({ status: 400, message: expect.stringContaining('refused the code (invalid_grant)') });
        expect(await rowsOf(ql)).toHaveLength(0);
    });

    it('the door refuses what has no connection to make, an unknown instance, a caller with no organization or no user', async () => {
        const clientCredentials = crm({ name: 'svc', auth: { ...crm().auth, grant: 'client_credentials', authorizationUrl: undefined } });
        const { engine } = await boot([crm(), clientCredentials]);
        await expect(engine.beginConnectorConnection({ connector: 'svc', context: ADMIN_A as never }))
            .rejects.toMatchObject({ status: 400, message: expect.stringContaining('does not use the oauth2 authorization_code grant') });
        await expect(engine.beginConnectorConnection({ connector: 'nope', context: ADMIN_A as never }))
            .rejects.toMatchObject({ status: 404 });
        await expect(engine.beginConnectorConnection({ connector: 'crm', context: { userId: 'usr_admin' } as never }))
            .rejects.toMatchObject({ status: 400, message: expect.stringContaining('needs an active organization') });
        await expect(engine.beginConnectorConnection({ connector: 'crm', context: { tenantId: 'org_a' } as never }))
            .rejects.toMatchObject({ status: 400, message: expect.stringContaining('needs a signed-in user') });
    });

    it('⛔ the door refuses an instance whose tokenUrl or authorizationUrl is not https off loopback, naming the field', async () => {
        const plain = crm({ name: 'plain', auth: { ...crm().auth, authorizationUrl: 'http://idp.example.com/authorize' } });
        const { engine } = await boot([crm(), plain]);
        for (const call of [
            () => engine.getConnectorConnection({ connector: 'plain', context: ADMIN_A as never }),
            () => engine.beginConnectorConnection({ connector: 'plain', context: ADMIN_A as never }),
        ]) {
            const err = (await call().catch((e: Error) => e)) as Error & { status?: number };
            expect(err.status).toBe(400);
            expect(err.message).toContain('`authorizationUrl` not over https');
            expect(err.message).not.toContain('idp.example.com');
        }
        // The loopback token endpoint of `crm()` itself is accepted.
        await expect(engine.getConnectorConnection({ connector: 'crm', context: ADMIN_A as never }))
            .resolves.toMatchObject({ status: 'not_connected' });
    });

    it("⛔ the door refuses an instance whose provider does not ask the credential handle, with the bring-up's reason, on read and connect", async () => {
        const { engine, ql } = await boot([crm()], { credentialHandle: false });
        const held = engine.getConnectorDegradedReason('crm');
        expect(held).toContain("provider 'granted' does not yet ask the per-dispatch credential handle");
        const request = { connector: 'crm', context: ADMIN_A as never };
        const refusal = { status: 400, code: 'VALIDATION_ERROR', message: held };
        await expect(engine.getConnectorConnection(request)).rejects.toMatchObject(refusal);
        await expect(engine.beginConnectorConnection(request)).rejects.toMatchObject(refusal);
        expect(await rowsOf(ql)).toHaveLength(0);

        // Two faults at once: the door names the one the bring-up names.
        const both = await boot([crm({ auth: { ...crm().auth, authorizationUrl: 'http://idp.example.com/authorize' } })], { credentialHandle: false });
        await expect(both.engine.getConnectorConnection(request))
            .rejects.toMatchObject({ status: 400, message: both.engine.getConnectorDegradedReason('crm') });
    });

    it('⛔ the door refuses an instance whose provider no plugin registered, naming it, on read and connect; once registered it connects', async () => {
        const { engine, provider, ql } = await boot();
        engine.unregisterConnectorProvider('granted');
        engine.registerConnectorProvider('another_provider', provider.factory);
        const request = { connector: 'crm', context: ADMIN_A as never };
        const refusal = {
            status: 400,
            code: 'VALIDATION_ERROR',
            message: expect.stringMatching(/^connector instance 'crm' declares provider 'granted', but no provider factory is registered, .*has to install the connector plugin/),
        };
        await expect(engine.getConnectorConnection(request)).rejects.toMatchObject(refusal);
        const err = await engine.beginConnectorConnection(request).catch((e) => e);
        expect(err).toMatchObject(refusal);
        // What else is installed is the operator's to read, in the server log.
        expect(err.message).not.toContain('another_provider');
        expect(await rowsOf(ql)).toHaveLength(0);
        expect(idp.requests).toHaveLength(0);

        engine.registerConnectorProvider('granted', provider.factory, { credentialHandle: true });
        await expect(engine.beginConnectorConnection(request)).resolves.toMatchObject({ authorizationUrl: expect.any(String) });
    });

    it('a provider that is no longer registered: a waiting callback is refused before its code is used; a stored connection is still read and revoked', async () => {
        const { engine, connect, ql } = await boot();
        const request = { connector: 'crm', context: ADMIN_A as never };
        await (await connect()).done();
        const waiting = await connect();
        engine.unregisterConnectorProvider('granted');
        const refusal = { status: 400, code: 'VALIDATION_ERROR', message: expect.stringContaining('no provider factory is registered') };

        await expect(waiting.done()).rejects.toMatchObject(refusal);
        expect(idp.requests).toHaveLength(1);
        await expect(engine.getConnectorConnection(request)).resolves.toMatchObject({ status: 'connected' });
        await expect(engine.revokeConnectorConnection(request)).resolves.toMatchObject({ status: 'not_connected' });
        expect(await rowsOf(ql)).toHaveLength(0);
        await expect(engine.getConnectorConnection(request)).rejects.toMatchObject(refusal);
    });

    it('a provider that stops asking the handle: a waiting callback is refused before its code is used; a stored connection is still read and revoked', async () => {
        const declared = [crm()];
        const { engine, connect, provider, ql, reload } = await boot(declared);
        const request = { connector: 'crm', context: ADMIN_A as never };
        await (await connect()).done();
        const waiting = await connect();
        engine.registerConnectorProvider('granted', provider.factory);
        // An unchanged live instance is left as it is: the edit makes the reconcile judge it again.
        declared.splice(0, 1, crm({ label: 'CRM (edited)' }));
        await reload();
        const refusal = { status: 400, code: 'VALIDATION_ERROR', message: engine.getConnectorDegradedReason('crm') };
        expect(refusal.message).toContain('does not yet ask the per-dispatch credential handle');

        await expect(waiting.done()).rejects.toMatchObject(refusal);
        expect(idp.requests).toHaveLength(1);
        await expect(engine.beginConnectorConnection(request)).rejects.toMatchObject(refusal);

        await expect(engine.getConnectorConnection(request)).resolves.toMatchObject({ status: 'connected' });
        await expect(engine.revokeConnectorConnection(request)).resolves.toMatchObject({ status: 'not_connected' });
        expect(await rowsOf(ql)).toHaveLength(0);
        await expect(engine.getConnectorConnection(request)).rejects.toMatchObject(refusal);
    });

    it('⛔ a store this deployment cannot read is a 503 at the door, never "not connected"', async () => {
        const none = await boot([crm()], { noData: true });
        await expect(none.engine.getConnectorConnection({ connector: 'crm', context: ADMIN_A as never }))
            .rejects.toMatchObject({ status: 503, code: 'SERVICE_UNAVAILABLE', message: expect.stringContaining('no data engine') });

        const { engine, ql } = await boot();
        const find = ql.find.bind(ql);
        vi.spyOn(ql, 'find').mockImplementation(async (object: string, ...rest: unknown[]) => {
            if (object === CONNECTOR_CONNECTION_OBJECT) throw new Error('dummy-store-down-26702');
            return (find as any)(object, ...rest);
        });
        const err = (await engine.getConnectorConnection({ connector: 'crm', context: ADMIN_A as never }).catch((e: Error) => e)) as Error & { status?: number };
        expect(err.status).toBe(503);
        expect(err.message).toContain("connection of connector instance 'crm' cannot be read");
        expect(err.message).not.toContain('dummy-store-down-26702');
    });

    it('the redirect URI is fixed per deployment: with none configured, begin is a 503 and is never taken from the request', async () => {
        const saved = { a: process.env.OS_AUTH_URL, b: process.env.OS_BASE_URL };
        delete process.env.OS_AUTH_URL;
        delete process.env.OS_BASE_URL;
        try {
            const { engine } = await boot([crm()], { redirectUri: null });
            await expect(engine.beginConnectorConnection({ connector: 'crm', context: ADMIN_A as never }))
                .rejects.toMatchObject({ status: 503, message: expect.stringContaining('never taken from the request') });
            process.env.OS_BASE_URL = 'https://os.example.com/';
            const begun = await engine.beginConnectorConnection({ connector: 'crm', context: ADMIN_A as never });
            expect(new URL(begun.authorizationUrl).searchParams.get('redirect_uri'))
                .toBe('https://os.example.com/api/v1/automation/connectors/oauth/callback');
        } finally {
            if (saved.a === undefined) delete process.env.OS_AUTH_URL; else process.env.OS_AUTH_URL = saved.a;
            if (saved.b === undefined) delete process.env.OS_BASE_URL; else process.env.OS_BASE_URL = saved.b;
        }
    });
    it('the read answers the redirect URI to register with the vendor: the option, else OS_AUTH_URL, else OS_BASE_URL; with no base it is absent, never a refusal', async () => {
        const CALLBACK = '/api/v1/automation/connectors/oauth/callback';
        const saved = { a: process.env.OS_AUTH_URL, b: process.env.OS_BASE_URL };
        delete process.env.OS_AUTH_URL;
        delete process.env.OS_BASE_URL;
        try {
            const { engine, connect } = await boot([crm()], { redirectUri: null });
            const read = () => engine.getConnectorConnection({ connector: 'crm', context: ADMIN_A as never });

            // No base: the status still answers, the key is absent (not a
            // guess, not a 503) — and a begin is still the 503 it was.
            const bare = await read();
            expect(bare).toEqual({ connector: 'crm', organizationId: 'org_a', status: 'not_connected' });
            expect('redirectUri' in bare).toBe(false);
            await expect(engine.beginConnectorConnection({ connector: 'crm', context: ADMIN_A as never }))
                .rejects.toMatchObject({ status: 503, code: 'SERVICE_UNAVAILABLE' });
            // A base that is no absolute http(s) URL derives nothing either.
            process.env.OS_BASE_URL = 'os.example.com';
            expect('redirectUri' in (await read())).toBe(false);

            process.env.OS_BASE_URL = 'https://base.example.com/';
            expect((await read()).redirectUri).toBe(`https://base.example.com${CALLBACK}`);
            process.env.OS_AUTH_URL = 'https://auth.example.com';
            expect((await read()).redirectUri).toBe(`https://auth.example.com${CALLBACK}`);

            // The URI the read shows is the one a connect names, and a
            // connected read still answers it.
            const { begun, done } = await connect();
            expect(new URL(begun.authorizationUrl).searchParams.get('redirect_uri')).toBe(`https://auth.example.com${CALLBACK}`);
            await done();
            expect(await read()).toMatchObject({ status: 'connected', redirectUri: `https://auth.example.com${CALLBACK}` });

            // The plugin option outranks both variables.
            const { engine: optioned } = await boot([crm()]);
            expect((await optioned.getConnectorConnection({ connector: 'crm', context: ADMIN_A as never })).redirectUri).toBe(REDIRECT_URI);
        } finally {
            if (saved.a === undefined) delete process.env.OS_AUTH_URL; else process.env.OS_AUTH_URL = saved.a;
            if (saved.b === undefined) delete process.env.OS_BASE_URL; else process.env.OS_BASE_URL = saved.b;
        }
    });

    it('⛔ a client_credentials instance has no connection, so its read is refused 400 and answers no redirect URI', async () => {
        const clientCredentials = crm({ name: 'svc', auth: { ...crm().auth, grant: 'client_credentials', authorizationUrl: undefined } });
        const { engine } = await boot([crm(), clientCredentials]);
        const err = (await engine.getConnectorConnection({ connector: 'svc', context: ADMIN_A as never }).catch((e: unknown) => e)) as Record<string, unknown>;
        expect(err).toMatchObject({ status: 400, code: 'VALIDATION_ERROR', message: expect.stringContaining('does not use the oauth2 authorization_code grant') });
        expect(String(err.message)).not.toContain('oauth/callback');
    });
});

// ─── D4 dispatch ─────────────────────────────────────────────────────

describe('ADR-0143 D4 — dispatch with the connection', () => {
    it('a 401 refreshes once and retries; a rotated refresh token is stored atomically under a new revision', async () => {
        const { call, connect, provider, ql } = await boot();
        await (await connect()).done();
        provider.state.accepted = new Set(['dummy-at-refresh-2']);
        expect(await call('org_a')).toMatchObject({ status: 200 });
        expect(provider.state.sent).toEqual(['dummy-at-exchange-1', 'dummy-at-refresh-2']);
        expect(idp.requests[1].form).toEqual({ grant_type: 'refresh_token', refresh_token: 'dummy-rt-1' });
        const [row] = await rowsOf(ql);
        expect(row.revision).toBe(2);
        expect(await (ql as any).resolveSecretField(CONNECTOR_CONNECTION_OBJECT, row.id, 'refresh_token')).toBe('dummy-rt-2');
    });

    it('a token past its expiry (less the skew margin) is refreshed before it is sent', async () => {
        const { call, connect, provider } = await boot();
        await (await connect()).done();
        const later = Date.now() + 3_600_000;
        vi.spyOn(Date, 'now').mockReturnValue(later);
        await call('org_a');
        expect(provider.state.sent).toEqual(['dummy-at-refresh-2']);
    });

    it('an unreachable token endpoint is CONNECTOR_UPSTREAM_UNAVAILABLE and the connection stays connected', async () => {
        const { call, connect, provider, engine, ql } = await boot();
        await (await connect()).done();
        provider.state.accepted = new Set();
        idp.refresh = 'down';
        await expect(call('org_a')).rejects.toMatchObject({ code: 'CONNECTOR_UPSTREAM_UNAVAILABLE' });
        expect((await rowsOf(ql))[0].status).toBe('connected');
        expect(engine.getConnectorDegradedReason('crm')).toBeUndefined();
    });

    it('a refused grant degrades the instance "reconnect required"; a reconnect brings it back', async () => {
        const { call, connect, provider, engine, ql } = await boot();
        await (await connect()).done();
        provider.state.accepted = new Set();
        idp.refresh = 'invalid_grant';
        await expect(call('org_a')).rejects.toMatchObject({ status: 503, message: expect.stringContaining('Reconnect required') });
        await vi.waitFor(() => expect(engine.getConnectorDegradedReason('crm')).toContain("needs to be reconnected for organization 'org_a'"));
        const [row] = await rowsOf(ql);
        expect(row).toMatchObject({ status: 'reconnect_required' });
        expect(await (ql as any).resolveSecretField(CONNECTOR_CONNECTION_OBJECT, row.id, 'refresh_token')).toBeNull();
        expect(await engine.getConnectorConnection({ connector: 'crm', context: ADMIN_A as never }))
            .toMatchObject({ status: 'reconnect_required', statusReason: expect.stringContaining('Reconnect required') });

        idp.refresh = 'rotate';
        provider.state.accepted = undefined;
        await (await connect()).done();
        expect(engine.getConnectorDegradedReason('crm')).toBeUndefined();
        expect(await call('org_a')).toMatchObject({ status: 200 });
        expect((await rowsOf(ql))[0]).toMatchObject({ status: 'connected', revision: 2 });
    });

    it('[#28963] a connection marked because no refresh token was issued: the log and the hold name that cause, not a refusal', async () => {
        const out = captureOutput();
        const { call, connect, provider, engine, ql } = await boot();
        idp.exchangeIssuesRefreshToken = false;
        await (await connect()).done();
        provider.state.accepted = new Set();
        const refused = await call('org_a').catch((e) => e);
        expect(refused).toMatchObject({ status: 503, message: expect.stringContaining('issued no refresh token') });
        const [row] = await rowsOf(ql);
        expect(row).toMatchObject({ status: 'reconnect_required', status_reason: refused.message });
        // The log line is the stored reason, whose cause is the one that happened.
        await vi.waitFor(() => expect(out.text()).toContain(`[Automation] ${refused.message}.`));
        expect(out.text()).not.toContain('refused the grant');
        // The instance is held with the cause the row stores.
        await vi.waitFor(() => expect(engine.getConnectorDegradedReason('crm')).toContain('issued no refresh token'));
        expect(engine.getConnectorDegradedReason('crm')).not.toContain('refused the grant');
        expect(idp.requests.filter((r) => r.form.grant_type === 'refresh_token')).toHaveLength(0);
    });

    it("the run's organization selects the connection; a run with none is refused when several exist", async () => {
        const { call, connect, provider } = await boot();
        await (await connect(ADMIN_A)).done();
        await (await connect(ADMIN_B)).done();
        await call('org_b');
        await call('org_a');
        expect(provider.state.sent).toEqual(['dummy-at-exchange-2', 'dummy-at-exchange-1']);
        await expect(call()).rejects.toMatchObject({ status: 422, message: expect.stringContaining('connected for 2 organizations') });
        await expect(call('org_c')).rejects.toMatchObject({ status: 503, message: expect.stringContaining("not connected for organization 'org_c'") });
    });

    it('revoke removes the connection and holds the instance "not connected" again; a second revoke is a 404', async () => {
        const { call, connect, engine, ql } = await boot();
        await (await connect()).done();
        expect(await engine.revokeConnectorConnection({ connector: 'crm', context: ADMIN_A as never }))
            .toEqual({ connector: 'crm', organizationId: 'org_a', status: 'not_connected' });
        expect(await rowsOf(ql)).toHaveLength(0);
        expect(engine.getConnectorDegradedReason('crm')).toContain('is not connected');
        expect(engine.resolveConnectorAction('crm', 'request')).toBeUndefined();
        await expect(engine.revokeConnectorConnection({ connector: 'crm', context: ADMIN_A as never })).rejects.toMatchObject({ status: 404 });
        void call;
    });

    it('with a cluster service: a begun connect waits in its KV (any replica completes it) and a refresh runs under its lock', async () => {
        const kvHeld = new Map<string, { value: unknown; version: number }>();
        const lockKeys: string[] = [];
        const cluster = {
            kv: {
                async set(key: string, value: unknown) { kvHeld.set(key, { value, version: kvHeld.size + 1 }); },
                async get(key: string) { return kvHeld.get(key); },
                async delete(key: string, opts?: { ifVersion?: number }) {
                    const e = kvHeld.get(key);
                    if (!e || (opts?.ifVersion !== undefined && e.version !== opts.ifVersion)) return false;
                    return kvHeld.delete(key);
                },
            },
            lock: {
                async withLock(key: string, fn: () => Promise<unknown>) { lockKeys.push(key); return fn(); },
            },
        };
        const { call, connect, provider } = await boot([crm()], { cluster });
        const { done, state } = await connect();
        expect(kvHeld.size).toBe(1);
        expect([...kvHeld.keys()][0]).not.toContain(state);
        await done();
        expect(kvHeld.size).toBe(0);
        provider.state.accepted = new Set(['dummy-at-refresh-2']);
        await call('org_a');
        expect(lockKeys).toEqual(['connector-connection:crm:org_a:refresh']);
    });
});

// ─── No leak, D6 ─────────────────────────────────────────────────────

describe('ADR-0143 D3/D6 — what a grant leaves behind', () => {
    it('⛔ no token, code, verifier or client secret in a log line, a descriptor, a reason, a door answer or an engine read', async () => {
        const out = captureOutput();
        const { engine, call, connect, provider, ql } = await boot();
        const { begun, done } = await connect();
        const answers = [JSON.stringify(begun.organizationId), JSON.stringify(await done())];
        provider.state.accepted = new Set(['dummy-at-refresh-2']);
        await call('org_a');
        idp.refresh = 'invalid_grant';
        provider.state.accepted = new Set();
        await call('org_a').catch((e) => answers.push(String(e.message)));
        await vi.waitFor(() => expect(engine.getConnectorDegradedReason('crm')).toBeDefined());
        answers.push(JSON.stringify(await engine.getConnectorConnection({ connector: 'crm', context: ADMIN_A as never })));
        const verifier = idp.requests[0].form.code_verifier;

        const surfaces = {
            logs: out.text(),
            descriptors: JSON.stringify(engine.getConnectorDescriptors()),
            reason: String(engine.getConnectorDegradedReason('crm')),
            answers: answers.join('\n'),
            'engine read': JSON.stringify(await rowsOf(ql)),
        };
        for (const [where, text] of Object.entries(surfaces)) {
            for (const secret of [CLIENT_SECRET, GOOD_CODE, verifier, 'dummy-rt-1', 'dummy-rt-2', 'dummy-at-exchange-1', 'dummy-at-refresh-2']) {
                expect(text.includes(secret), `${where} carries ${secret}`).toBe(false);
            }
        }
        // The logs did record the connect — the pin is not passing on silence.
        expect(out.text()).toContain("connector instance 'crm' of package 'com.example.crm' connected for organization 'org_a' by user 'usr_admin'");
        expect(out.text()).toContain(
            "[Automation] connector instance 'crm' needs to be reconnected for organization 'org_a': its authorization server refused the grant",
        );
    });

    it('⛔ writes only its own record — never sys_metadata, never a sign-in account (D6) — and reads no account either', async () => {
        const writes: string[] = [];
        const reads: string[] = [];
        const { connect, call, provider, ql, engine } = await boot();
        for (const method of ['insert', 'update', 'delete'] as const) {
            const real = (ql as any)[method].bind(ql);
            vi.spyOn(ql as any, method).mockImplementation((object: unknown, ...rest: unknown[]) => {
                writes.push(String(object));
                return real(object, ...rest);
            });
        }
        const realFind = (ql as any).find.bind(ql);
        vi.spyOn(ql as any, 'find').mockImplementation((object: unknown, ...rest: unknown[]) => {
            reads.push(String(object));
            return realFind(object, ...rest);
        });
        await (await connect()).done();
        provider.state.accepted = new Set(['dummy-at-refresh-2']);
        await call('org_a');
        await engine.revokeConnectorConnection({ connector: 'crm', context: ADMIN_A as never });

        expect(writes.length).toBeGreaterThan(0);
        expect(new Set(writes.filter((o) => o !== 'sys_secret'))).toEqual(new Set([CONNECTOR_CONNECTION_OBJECT]));
        for (const object of [...writes, ...reads]) {
            expect(object).not.toMatch(/metadata|account|session|user/);
        }
    });

    it('the refresh token and the registered client are the masked fields, so the audit copy masks them; the object has no data door', () => {
        expect(collectMaskedReadFields(SysConnectorConnection as never)).toEqual(['refresh_token', 'registered_client']);
        expect(SysConnectorConnection.enable).toMatchObject({ apiEnabled: false, apiMethods: [] });
        expect(Object.keys(SysConnectorConnection.fields)).not.toContain('access_token');
    });
});

// ─── ADR-0143 D2.1 (2026-11-02 amendment): the installer's client ────

/**
 * An instance declaring `clientSource: 'installer'`: the definition names no
 * client and no secret, and the administrator of each deployment enters the
 * client they registered with the vendor on the connection.
 */
function installerCrm(over: Record<string, unknown> = {}) {
    const { clientId: _id, credentialRef: _ref, ...auth } = crm().auth;
    return crm({ auth: { ...auth, clientSource: 'installer' }, ...over });
}
const INSTALLER_ID = 'installer-client-28866';
const INSTALLER_SECRET = 'dummy-installer-secret-28866';
const INSTALLER_CLIENT = { clientId: INSTALLER_ID, clientSecret: INSTALLER_SECRET };
const basicOf = (id: string, secret: string) => `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`;

describe("ADR-0143 D2.1 — an instance that takes the installer's OAuth client", () => {
    /** Begin with `client`, complete as the same caller. */
    const connectWith = async (engine: AutomationEngine, client: unknown, context = ADMIN_A) => {
        const begun = await engine.beginConnectorConnection({ connector: 'crm', context: context as never, client: client as never });
        const state = new URL(begun.authorizationUrl).searchParams.get('state')!;
        return { begun, done: () => engine.completeConnectorConnection({ query: { state, code: GOOD_CODE }, context: context as never }) };
    };

    it("connects with the administrator's client, refreshes as it, and revokes; each call carries that client", async () => {
        const { engine, provider, call, ql } = await boot([installerCrm()]);
        // Served: held "not connected", never "without `clientId`".
        expect(engine.getConnectorDegradedReason('crm')).toContain("connector instance 'crm' is not connected");
        expect(engine.getConnectorDegradedReason('crm')).not.toContain('clientId');

        const { begun, done } = await connectWith(engine, INSTALLER_CLIENT);
        expect(new URL(begun.authorizationUrl).searchParams.get('client_id')).toBe(INSTALLER_ID);
        const state = await done();
        expect(state).toMatchObject({
            connector: 'crm', organizationId: 'org_a', status: 'connected',
            client: { source: 'installer', clientId: INSTALLER_ID, hasSecret: true },
        });
        // The code exchange authenticated as the installer's client.
        expect(idp.requests).toHaveLength(1);
        expect(idp.requests[0].authorization).toBe(basicOf(INSTALLER_ID, INSTALLER_SECRET));
        expect(idp.requests[0].form).toMatchObject({ grant_type: 'authorization_code', code: GOOD_CODE, redirect_uri: REDIRECT_URI });

        // Dispatch with the exchanged token, then a 401 refreshes as the installer's client.
        expect(await call('org_a')).toMatchObject({ status: 200 });
        provider.state.accepted = new Set(['dummy-at-refresh-2']);
        expect(await call('org_a')).toMatchObject({ status: 200 });
        expect(idp.requests).toHaveLength(2);
        expect(idp.requests[1].form).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'dummy-rt-1' });
        expect(idp.requests[1].authorization).toBe(basicOf(INSTALLER_ID, INSTALLER_SECRET));

        // The row: the id in plain text, the client (with its secret) only behind the encrypted column.
        const [row] = await rowsOf(ql);
        expect(row).toMatchObject({ client_id: INSTALLER_ID });
        expect(Boolean(row.client_has_secret)).toBe(true);
        expect(JSON.stringify(row)).not.toContain(INSTALLER_SECRET);
        const kept = JSON.parse(await (ql as any).resolveSecretField(CONNECTOR_CONNECTION_OBJECT, row.id, 'registered_client'));
        expect(kept).toEqual({ source: 'installer', clientId: INSTALLER_ID, clientSecret: INSTALLER_SECRET });

        // The read leg shows that a client is set and its id, never the secret.
        const read = await engine.getConnectorConnection({ connector: 'crm', context: ADMIN_A as never });
        expect(read.client).toEqual({ source: 'installer', clientId: INSTALLER_ID, hasSecret: true });
        expect(JSON.stringify(read)).not.toContain(INSTALLER_SECRET);

        // Revoke takes the client with the row.
        expect(await engine.revokeConnectorConnection({ connector: 'crm', context: ADMIN_A as never }))
            .toEqual({ connector: 'crm', organizationId: 'org_a', status: 'not_connected' });
        expect(await rowsOf(ql)).toHaveLength(0);
        await vi.waitFor(() => expect(engine.getConnectorDegradedReason('crm')).toContain('is not connected'));
    });

    it('a public client (no secret) exchanges and refreshes with its id in the form; the read says no secret is kept', async () => {
        const { engine, provider, call } = await boot([installerCrm()]);
        const state = await (await connectWith(engine, { clientId: INSTALLER_ID })).done();
        expect(state.client).toEqual({ source: 'installer', clientId: INSTALLER_ID, hasSecret: false });
        expect(idp.requests[0].authorization).toBeUndefined();
        expect(idp.requests[0].form.client_id).toBe(INSTALLER_ID);
        provider.state.accepted = new Set(['dummy-at-refresh-2']);
        await call('org_a');
        expect(idp.requests[1].form).toMatchObject({ grant_type: 'refresh_token', client_id: INSTALLER_ID });
    });

    it('each organization connects with its own client, and a reconnect replaces it', async () => {
        const { engine, ql } = await boot([installerCrm()]);
        await (await connectWith(engine, INSTALLER_CLIENT, ADMIN_A)).done();
        await (await connectWith(engine, { clientId: 'installer-client-b', clientSecret: 'dummy-secret-b' }, ADMIN_B)).done();
        expect(idp.requests[1].authorization).toBe(basicOf('installer-client-b', 'dummy-secret-b'));
        await (await connectWith(engine, { clientId: 'installer-client-a2' }, ADMIN_A)).done();
        const byOrg = Object.fromEntries((await rowsOf(ql)).map((r) => [r.organization_id, r.client_id]));
        expect(byOrg).toEqual({ org_a: 'installer-client-a2', org_b: 'installer-client-b' });
        expect((await engine.getConnectorConnection({ connector: 'crm', context: ADMIN_A as never })).client)
            .toEqual({ source: 'installer', clientId: 'installer-client-a2', hasSecret: false });
    });

    it("a reconnect without a client reuses the one the organization's connection keeps; another organization's, or a revoked one, is never reused", async () => {
        const { engine, ql } = await boot([installerCrm()]);
        await (await connectWith(engine, INSTALLER_CLIENT)).done();

        // Reconnect naming no client: no 400 — the authorization request, the
        // code exchange and the stored row all use the kept client.
        const { begun, done } = await connectWith(engine, undefined);
        expect(new URL(begun.authorizationUrl).searchParams.get('client_id')).toBe(INSTALLER_ID);
        expect(JSON.stringify(begun)).not.toContain(INSTALLER_SECRET);
        expect(await done()).toMatchObject({ status: 'connected', client: { source: 'installer', clientId: INSTALLER_ID, hasSecret: true } });
        expect(idp.requests).toHaveLength(2);
        expect(idp.requests[1].authorization).toBe(basicOf(INSTALLER_ID, INSTALLER_SECRET));
        const [row] = await rowsOf(ql);
        expect(row).toMatchObject({ organization_id: 'org_a', client_id: INSTALLER_ID, revision: 2 });
        expect(JSON.parse(await (ql as any).resolveSecretField(CONNECTOR_CONNECTION_OBJECT, row.id, 'registered_client')))
            .toEqual({ source: 'installer', clientId: INSTALLER_ID, clientSecret: INSTALLER_SECRET });

        // The client belongs to org_a's connection: org_b, connecting first, is refused as before.
        await expect(engine.beginConnectorConnection({ connector: 'crm', context: ADMIN_B as never }))
            .rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR', message: expect.stringContaining('Register an OAuth client') });
        // Revoked, nothing is kept to reuse.
        await engine.revokeConnectorConnection({ connector: 'crm', context: ADMIN_A as never });
        await expect(engine.beginConnectorConnection({ connector: 'crm', context: ADMIN_A as never }))
            .rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR', message: expect.stringContaining('Register an OAuth client') });
        expect(idp.requests).toHaveLength(2);
    });

    it('a reconnect without a client reuses a kept public client as it is: its id in the form, no secret', async () => {
        const { engine } = await boot([installerCrm()]);
        await (await connectWith(engine, { clientId: INSTALLER_ID })).done();
        const state = await (await connectWith(engine, undefined)).done();
        expect(state.client).toEqual({ source: 'installer', clientId: INSTALLER_ID, hasSecret: false });
        expect(idp.requests[1].authorization).toBeUndefined();
        expect(idp.requests[1].form.client_id).toBe(INSTALLER_ID);
    });

    it('⛔ a connect without a client is refused 400, naming the instance and the vendor registration step; nothing is kept', async () => {
        const { engine, ql } = await boot([installerCrm()]);
        const err = (await engine.beginConnectorConnection({ connector: 'crm', context: ADMIN_A as never }).catch((e: Error) => e)) as Error & { status?: number; code?: string };
        expect(err).toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
        expect(err.message).toContain("Connector instance 'crm' takes its OAuth client from the installer");
        expect(err.message).toContain('Register an OAuth client for this deployment with the vendor');
        expect(err.message).toContain(REDIRECT_URI);
        expect(idp.requests).toHaveLength(0);
        expect(await rowsOf(ql)).toHaveLength(0);
    });

    it('⛔ a malformed client is refused 400 naming the key, never repeating a value', async () => {
        const { engine } = await boot([installerCrm()]);
        for (const [client, named] of [
            [{ clientId: '' }, '`clientId`'],
            [{ clientId: 42, clientSecret: INSTALLER_SECRET }, '`clientId`'],
            [{ clientId: 'x'.repeat(513), clientSecret: INSTALLER_SECRET }, '`clientId`'],
            [{ clientId: INSTALLER_ID, clientSecret: '' }, '`clientSecret`'],
            [{ clientId: INSTALLER_ID, clientSecret: INSTALLER_SECRET, redirect_uri: 'https://evil.example.com' }, '`redirect_uri`'],
            [INSTALLER_SECRET, 'an object naming `clientId`'],
        ] as Array<[unknown, string]>) {
            const err = (await engine.beginConnectorConnection({ connector: 'crm', context: ADMIN_A as never, client: client as never })
                .catch((e: Error) => e)) as Error & { status?: number };
            expect(err.status).toBe(400);
            expect(err.message).toContain(named);
            expect(err.message).not.toContain(INSTALLER_SECRET);
            expect(err.message).not.toContain('evil.example.com');
        }
        expect(idp.requests).toHaveLength(0);
    });

    it('⛔ CONTROL: a client offered to an instance that declares its own is refused 400, not ignored; without one it connects as before', async () => {
        const { engine } = await boot([crm()]);
        const err = (await engine.beginConnectorConnection({ connector: 'crm', context: ADMIN_A as never, client: INSTALLER_CLIENT })
            .catch((e: Error) => e)) as Error & { status?: number; code?: string };
        expect(err).toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
        expect(err.message).toContain("Connector instance 'crm' does not take its OAuth client from the installer");
        expect(err.message).not.toContain(INSTALLER_SECRET);
        const state = await (await connectWith(engine, undefined)).done();
        expect(state.client).toBeUndefined();
        expect(idp.requests[0].authorization).toBe(basicOf('client-26702', CLIENT_SECRET));
    });

    it('⛔ the read and revoke legs refuse a client: one is entered only when a connect is begun', async () => {
        const { engine } = await boot([installerCrm()]);
        for (const leg of [
            () => engine.getConnectorConnection({ connector: 'crm', context: ADMIN_A as never, client: INSTALLER_CLIENT }),
            () => engine.revokeConnectorConnection({ connector: 'crm', context: ADMIN_A as never, client: INSTALLER_CLIENT }),
        ]) {
            const err = (await leg().catch((e: Error) => e)) as Error & { status?: number };
            expect(err.status).toBe(400);
            expect(err.message).toContain('takes no OAuth client');
            expect(err.message).not.toContain(INSTALLER_SECRET);
        }
    });

    it('⛔ a declaration that changed where its client comes from while the browser was away uses no code', async () => {
        const declared: unknown[] = [installerCrm()];
        const { engine, ql } = await boot(declared);
        const { done } = await connectWith(engine, INSTALLER_CLIENT);
        declared[0] = crm();
        await expect(done()).rejects.toMatchObject({ status: 400, message: expect.stringContaining('changed where its OAuth client comes from') });
        expect(idp.requests).toHaveLength(0);
        expect(await rowsOf(ql)).toHaveLength(0);
    });

    it("⛔ the installer's secret is in no log line, descriptor, reason, door answer or engine read", async () => {
        const out = captureOutput();
        const { engine, call, provider, ql } = await boot([installerCrm()]);
        const answers: string[] = [];
        await engine.beginConnectorConnection({ connector: 'crm', context: ADMIN_A as never }).catch((e: Error) => answers.push(e.message));
        await engine.beginConnectorConnection({ connector: 'crm', context: ADMIN_A as never, client: { ...INSTALLER_CLIENT, x: 1 } as never })
            .catch((e: Error) => answers.push(e.message));
        const { begun, done } = await connectWith(engine, INSTALLER_CLIENT);
        answers.push(JSON.stringify(begun), JSON.stringify(await done()));
        provider.state.accepted = new Set(['dummy-at-refresh-2']);
        await call('org_a');
        idp.refresh = 'invalid_grant';
        provider.state.accepted = new Set();
        await call('org_a').catch((e) => answers.push(String(e.message)));
        await vi.waitFor(() => expect(engine.getConnectorDegradedReason('crm')).toBeDefined());
        answers.push(JSON.stringify(await engine.getConnectorConnection({ connector: 'crm', context: ADMIN_A as never })));
        const surfaces = {
            logs: out.text(),
            descriptors: JSON.stringify(engine.getConnectorDescriptors()),
            reason: String(engine.getConnectorDegradedReason('crm')),
            answers: answers.join('\n'),
            'engine read': JSON.stringify(await rowsOf(ql)),
        };
        for (const [where, text] of Object.entries(surfaces)) {
            expect(text.includes(INSTALLER_SECRET), `${where} carries the installer's secret`).toBe(false);
        }
        // Not passing on silence: the connect was logged and the read named the client.
        expect(out.text()).toContain("connector instance 'crm' of package 'com.example.crm' connected for organization 'org_a' by user 'usr_admin'");
        expect(surfaces.answers).toContain(INSTALLER_ID);
    });

    it('the installer client columns: the id and the secret flag are plain, the client itself stays the masked field', () => {
        expect(collectMaskedReadFields(SysConnectorConnection as never)).toEqual(['refresh_token', 'registered_client']);
        expect(SysConnectorConnection.fields.client_id.type).toBe('text');
        expect(SysConnectorConnection.fields.client_has_secret.type).toBe('boolean');
    });
});

// ─── ADR-0150 D4: one instance by package ────────────────────────────

describe('ADR-0150 D4 [#31699] — the connection door connects one instance, by package', () => {
    const OTHER = 'com.example.other';
    const rowPackages = async (ql: ObjectQL) => (await rowsOf(ql)).map((r) => r.connector_package ?? null);

    /** `registry` holds `crm` under `id` too (installed, shipped). */
    function hold(r: SchemaRegistry, id: string): SchemaRegistry {
        r.installPackage({ id, name: id, version: '1.0.0', type: 'app', namespace: id.split('.').pop() } as never, 'code');
        r.registerItem('connector', crm({ _packageId: id }) as never, 'name' as never, id);
        return r;
    }
    /** A real registry holding `crm` under package `id`. */
    const registryHolding = (id: string) => hold(new SchemaRegistry({ multiTenant: false }), id);

    it('the name resolves to one package: the connect stamps that package on the row, and the read answers it', async () => {
        const { engine, connect, ql } = await boot([crm()], { registry: registryHolding('com.example.crm') });
        await (await connect()).done();
        expect(await rowPackages(ql)).toEqual(['com.example.crm']);
        expect(await engine.getConnectorConnection({ connector: 'crm', context: ADMIN_A as never }))
            .toMatchObject({ status: 'connected' });
    });

    it('⛔ two packages hold the name: the read, the begin and the revoke are refused 409 naming both, and nothing is written', async () => {
        // A boot refuses a second holder (the one-holder backstop this card
        // narrows last), so the second package arrives after the boot.
        const declared: unknown[] = [crm()];
        const registry = registryHolding('com.example.crm');
        const { engine, ql } = await boot(declared, { registry });
        declared.push(crm({ _packageId: OTHER }));
        hold(registry, OTHER);
        for (const leg of [
            () => engine.getConnectorConnection({ connector: 'crm', context: ADMIN_A as never }),
            () => engine.beginConnectorConnection({ connector: 'crm', context: ADMIN_A as never }),
            () => engine.revokeConnectorConnection({ connector: 'crm', context: ADMIN_A as never }),
        ]) {
            const err = (await leg().catch((e: unknown) => e)) as Record<string, unknown>;
            expect(err).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
            expect(String(err.message)).toContain('com.example.crm');
            expect(String(err.message)).toContain(OTHER);
        }
        expect(idp.requests).toHaveLength(0);
        expect(await rowsOf(ql)).toHaveLength(0);
    });

    it('no registry to ask: the one declared entry is served with the package it carries; the environment’s entry stamps no package', async () => {
        const packaged = await boot([crm()]);
        await (await packaged.connect()).done();
        expect(await rowPackages(packaged.ql)).toEqual(['com.example.crm']);

        const environment = await boot([crm({ _packageId: 'sys_metadata' })]);
        await (await environment.connect()).done();
        expect(await rowPackages(environment.ql)).toEqual([null]);
    });

    it('⛔ no registry and two declared entries of the name: refused 409, never the first one picked', async () => {
        const declared: unknown[] = [crm()];
        const { engine } = await boot(declared);
        declared.push(crm({ _packageId: OTHER }));
        await expect(engine.beginConnectorConnection({ connector: 'crm', context: ADMIN_A as never }))
            .rejects.toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
    });

    it('the callback completes exactly the package the begin recorded, never the name resolved again', async () => {
        // Begun with one declared entry; a second package declares the name
        // while the browser is away. Resolved again, the name is refused (409):
        // the recorded package completes.
        const declared: unknown[] = [crm()];
        const { connect, ql } = await boot(declared);
        const { done } = await connect();
        declared.push(crm({ _packageId: OTHER }));
        await expect(done()).resolves.toMatchObject({ status: 'connected' });
        expect(await rowPackages(ql)).toEqual(['com.example.crm']);
    });

    it('the recorded package is kept when it is none: an environment instance’s callback completes with no package beside a package’s entry', async () => {
        const declared: unknown[] = [crm({ _packageId: 'sys_metadata' })];
        const { connect, ql } = await boot(declared);
        const { done } = await connect();
        declared.push(crm({ _packageId: OTHER }));
        await expect(done()).resolves.toMatchObject({ status: 'connected' });
        expect(await rowPackages(ql)).toEqual([null]);
    });

    it('⛔ the recorded package no longer declares the instance: the callback is refused before its code is used', async () => {
        const declared: unknown[] = [crm()];
        const { connect, ql } = await boot(declared);
        const { done } = await connect();
        declared.splice(0, 1, crm({ _packageId: OTHER }));
        await expect(done()).rejects.toMatchObject({ status: 404 });
        expect(idp.requests).toHaveLength(0);
        expect(await rowsOf(ql)).toHaveLength(0);
    });

    /** A row the guard admits beside a package's own: one naming no package (an upgraded database's). */
    const packagelessRow = (ql: ObjectQL, id: string, organizationId: string) => ql.insert(CONNECTOR_CONNECTION_OBJECT, {
        id, organization_id: organizationId, connector_name: 'crm', connector_package: null,
        grant: 'authorization_code', status: 'connected', revision: 1,
    } as never, { context: SYSTEM } as never);

    it('⛔ two rows answer the instance in the one organization: a dispatch with or without the organization is refused 503, never one row used', async () => {
        const { call, connect, provider, ql } = await boot([crm()], { registry: registryHolding('com.example.crm') });
        await (await connect()).done();
        await call('org_a');
        await call();
        const sent = [...provider.state.sent];
        await packagelessRow(ql, 'conn_stray', 'org_a');
        for (const organizationId of ['org_a', undefined]) {
            await expect(call(organizationId)).rejects.toMatchObject({ status: 503, message: expect.stringContaining('has 2 connections') });
        }
        expect(provider.state.sent).toEqual(sent);
    });

    it('⛔ an organization whose read is refused still counts: a dispatch with no organization is refused 422, not run with the other organization', async () => {
        const declared: unknown[] = [crm()];
        const registry = registryHolding('com.example.crm');
        const { call, connect, provider, ql } = await boot(declared, { registry });
        await (await connect(ADMIN_B)).done();
        await packagelessRow(ql, 'conn_a', 'org_a');
        declared.push(crm({ _packageId: OTHER }));
        hold(registry, OTHER);
        await expect(call()).rejects.toMatchObject({ status: 422, message: expect.stringContaining('connected for 2 organizations') });
        expect(provider.state.sent).toEqual([]);
    });

    it('⛔ a package-less row a second (disabled) holder makes no one package’s: the read and the revoke are both refused 409, and the row stays', async () => {
        const registry = registryHolding('com.example.crm');
        const { engine, ql } = await boot([crm()], { registry });
        await packagelessRow(ql, 'conn_a', 'org_a');
        hold(registry, OTHER);
        registry.disablePackage(OTHER);
        for (const leg of [
            () => engine.getConnectorConnection({ connector: 'crm', context: ADMIN_A as never }),
            () => engine.revokeConnectorConnection({ connector: 'crm', context: ADMIN_A as never }),
        ]) {
            const err = (await leg().catch((e: unknown) => e)) as Record<string, unknown>;
            expect(err).toMatchObject({ status: 409, message: expect.stringContaining('stored-references bind') });
        }
        expect(await rowsOf(ql)).toHaveLength(1);
    });

    it('[#33386] the same state read through the served holder\'s package (what the runtime door now passes for the bare name, and passed already for that holder\'s address): the same 409, and the row stays', async () => {
        const registry = registryHolding('com.example.crm');
        const { engine, ql } = await boot([crm()], { registry });
        await packagelessRow(ql, 'conn_a', 'org_a');
        hold(registry, OTHER);
        registry.disablePackage(OTHER);
        for (const leg of [
            () => engine.getConnectorConnection({ connector: 'crm', package: 'com.example.crm', context: ADMIN_A as never }),
            () => engine.revokeConnectorConnection({ connector: 'crm', package: 'com.example.crm', context: ADMIN_A as never }),
        ]) {
            const err = (await leg().catch((e: unknown) => e)) as Record<string, unknown>;
            expect(err).toMatchObject({ status: 409, message: expect.stringContaining('stored-references bind') });
        }
        expect(await rowsOf(ql)).toHaveLength(1);
    });

    it('an entry with no package stamp, or the compatibility default, is the instance of the package the name resolves to: its row stays its own once the backfill binds it', async () => {
        for (const stamp of [undefined, '__runtime__']) {
            const { connect, call, engine, ql } = await boot([crm({ _packageId: stamp })], { registry: registryHolding('com.example.crm') });
            // A connection the instance kept from before the key carried a package.
            await packagelessRow(ql, 'conn_old', 'org_a');
            const read = () => engine.getConnectorConnection({ connector: 'crm', context: ADMIN_A as never });
            await expect(read(), String(stamp)).resolves.toMatchObject({ status: 'connected' });
            // The boot backfill binds it to the name's one holder: still this instance's.
            await ql.update(CONNECTOR_CONNECTION_OBJECT, { id: 'conn_old', connector_package: 'com.example.crm' } as never, { context: SYSTEM } as never);
            await expect(read(), String(stamp)).resolves.toMatchObject({ status: 'connected' });
            // A connect writes the holder's package, and replaces the row in place.
            await (await connect()).done();
            expect(await rowPackages(ql), String(stamp)).toEqual(['com.example.crm']);
            await expect(call('org_a'), String(stamp)).resolves.toMatchObject({ status: 200 });
        }
    });

    it('[contract review F1] a declaration that moves to another package keeps its connection: read, dispatch and revoke, one row', async () => {
        const declared: unknown[] = [crm({ _packageId: 'com.example.crm' })];
        const registry = registryHolding('com.example.crm');
        const { engine, connect, call, ql } = await boot(declared, { registry });
        await (await connect()).done();
        expect(await rowPackages(ql)).toEqual(['com.example.crm']);
        // The name moves: the old package is uninstalled and another declares it. One holder throughout.
        registry.uninstallPackage('com.example.crm');
        registry.unregisterItemsByPackage('com.example.crm');
        hold(registry, OTHER);
        declared.splice(0, 1, crm({ _packageId: OTHER }));
        expect(await engine.getConnectorConnection({ connector: 'crm', context: ADMIN_A as never }))
            .toMatchObject({ status: 'connected' });
        await expect(call('org_a')).resolves.toMatchObject({ status: 200 });
        await engine.revokeConnectorConnection({ connector: 'crm', context: ADMIN_A as never });
        expect(await rowsOf(ql)).toHaveLength(0);
    });

    it('[3b; the narrowing, review nit] the materializer registers the instance by its package, and its handle reads that package\'s connection; a second holder refuses the bare name until the reconcile drops the entry', async () => {
        const registry = registryHolding('com.example.crm');
        const { connect, call, engine, reload } = await boot([crm({ _packageId: undefined })], { registry });
        await (await connect()).done();
        expect(engine.resolveConnectorInstanceFor('crm', null)).toEqual({ status: 'instance', packageId: 'com.example.crm' });
        await expect(call('org_a')).resolves.toMatchObject({ status: 200 });
        // A second durable holder: the unstamped entry is no one package's any
        // more. The bare name is refused at resolution, naming both (no flow
        // dispatches it). The registered instance is still com.example.crm's
        // until the reconcile, and its handle reads that package's row, fixed
        // (FROM: re-resolved on every read, answering no package's row).
        hold(registry, OTHER);
        expect(engine.resolveConnectorInstanceFor('crm', null).status).toBe('refused');
        await expect(engine.resolveConnectorAction('crm', 'request', 'com.example.crm')!({}, { automation: { tenantId: 'org_a' } } as never))
            .resolves.toMatchObject({ status: 200 });
        // The reconcile refuses the entry: it is materialized as neither holder's.
        await reload();
        expect(engine.resolveConnectorAction('crm', 'request', 'com.example.crm')).toBeUndefined();
        expect(engine.resolveConnectorAction('crm', 'request', OTHER)).toBeUndefined();
    });

    it('[3b; the narrowing] the holder of an unstamped entry is replaced, leaving one holder: once the reconcile re-registers it, the dispatch keeps its connection', async () => {
        const registry = registryHolding('com.example.crm');
        const { connect, call, engine, reload } = await boot([crm({ _packageId: undefined })], { registry });
        await (await connect()).done();
        registry.uninstallPackage('com.example.crm');
        registry.unregisterItemsByPackage('com.example.crm');
        hold(registry, OTHER);
        // Before the reconcile: the name resolves to OTHER, which has no
        // instance yet. FROM (3b's fallback arm) the one instance of the name,
        // registered under the uninstalled package; TO none, never another
        // package's instance.
        expect(engine.resolveConnectorInstanceFor('crm', null)).toEqual({ status: 'none' });
        await reload();
        expect(engine.resolveConnectorInstanceFor('crm', null)).toEqual({ status: 'instance', packageId: OTHER });
        await expect(call('org_a')).resolves.toMatchObject({ status: 200 });
    });

    it('[3b, review M1] the package an unstamped entry is registered under follows the name\'s holder, and a removed entry leaves no instance behind', async () => {
        // Not connected: the instance is the degraded husk.
        const registry = registryHolding('com.example.crm');
        const declared: unknown[] = [crm({ _packageId: undefined })];
        const { engine, reload } = await boot(declared, { registry });
        expect(engine.resolveConnectorInstanceFor('crm', null)).toEqual({ status: 'instance', packageId: 'com.example.crm' });
        expect(engine.getConnectorDegradedReason('crm')).toBeDefined();
        // The holder is uninstalled; the declared list is unchanged. The
        // reconcile registers the instance again, under no package.
        registry.uninstallPackage('com.example.crm');
        registry.unregisterItemsByPackage('com.example.crm');
        await reload();
        expect(engine.resolveConnectorInstanceFor('crm', null)).toEqual({ status: 'instance', packageId: null });
        expect(engine.getConnectorDescriptors().filter((d) => d.name === 'crm')).toHaveLength(1);
        // The entry is removed: no instance of the name is left, under any package.
        declared.length = 0;
        await reload();
        expect(engine.getRegisteredConnectors()).not.toContain('crm');
        expect(engine.getConnectorDegradedReason('crm')).toBeUndefined();
    });

    it('[3b, review M1] an entry removed while its package holds the name: both the degraded and the live instance are dropped', async () => {
        const declared: unknown[] = [crm({ _packageId: undefined })];
        const degraded = await boot(declared, { registry: registryHolding('com.example.crm') });
        declared.length = 0;
        await degraded.reload();
        expect(degraded.engine.getRegisteredConnectors()).not.toContain('crm');

        const declaredLive: unknown[] = [crm({ _packageId: undefined })];
        const live = await boot(declaredLive, { registry: registryHolding('com.example.crm') });
        await (await live.connect()).done();
        expect(live.engine.getConnectorDegradedReason('crm')).toBeUndefined();
        declaredLive.length = 0;
        await live.reload();
        expect(live.engine.getRegisteredConnectors()).not.toContain('crm');
    });

    it('a resolved holder no declared entry is the instance of: the one declared entry is served, with its own package', async () => {
        const { connect, ql } = await boot([crm({ _packageId: OTHER })], { registry: registryHolding('com.example.crm') });
        await expect((await connect()).done()).resolves.toMatchObject({ status: 'connected' });
        expect(await rowPackages(ql)).toEqual([OTHER]);
    });

    it('[contract review F1(b)] there, a row from before the package column (naming none) is the served instance\'s: one holder, read by its name', async () => {
        const { engine, connect, ql } = await boot([crm({ _packageId: OTHER })], { registry: registryHolding('com.example.crm') });
        await (await connect()).done();
        const [row] = await rowsOf(ql);
        await ql.update(CONNECTOR_CONNECTION_OBJECT, { id: row.id, connector_package: null } as never, { context: SYSTEM } as never);
        expect(await engine.getConnectorConnection({ connector: 'crm', context: ADMIN_A as never }))
            .toMatchObject({ status: 'connected' });
        await (await connect()).done();
        expect((await rowsOf(ql)).map((r) => [r.id, r.connector_package])).toEqual([[row.id, OTHER]]);
    });

    it('a row naming no package is adopted by the resolved package’s connect (M2): one row, stamped in place', async () => {
        const { connect, ql } = await boot([crm()], { registry: registryHolding('com.example.crm') });
        await (await connect()).done();
        // Strip the stamp: the row an environment connected before the key carried a package.
        const [row] = await rowsOf(ql);
        await ql.update(CONNECTOR_CONNECTION_OBJECT, { id: row.id, connector_package: null } as never, { context: SYSTEM } as never);
        expect(await rowPackages(ql)).toEqual([null]);
        await (await connect()).done();
        const rows = await rowsOf(ql);
        expect(rows.map((r) => [r.id, r.connector_package])).toEqual([[row.id, 'com.example.crm']]);
    });
});

// ─── ADR-0150 D9 [#31699, the narrowing] two live instances of one name ───

describe('ADR-0150 D9 [#31699] — two packages of different namespaces each hold an instance of one name', () => {
    const CRM = 'com.example.crm';
    const OTHER = 'com.example.other';
    function hold(r: SchemaRegistry, id: string): SchemaRegistry {
        r.installPackage({ id, name: id, version: '1.0.0', type: 'app', namespace: id.split('.').pop() } as never, 'code');
        r.registerItem('connector', crm({ _packageId: id }) as never, 'name' as never, id);
        return r;
    }
    const registryHoldingBoth = () => hold(hold(new SchemaRegistry({ multiTenant: false }), CRM), OTHER);
    const both = () => [crm({ _packageId: CRM }), crm({ _packageId: OTHER })];
    const connectAt = async (engine: AutomationEngine, pkg: string | undefined, context = ADMIN_A) => {
        const begun = await engine.beginConnectorConnection({ connector: 'crm', context: context as never, ...(pkg ? { package: pkg } : {}) });
        const state = new URL(begun.authorizationUrl).searchParams.get('state')!;
        return engine.completeConnectorConnection({ query: { state, code: GOOD_CODE }, context: context as never });
    };
    const dispatchAt = (engine: AutomationEngine, pkg: string, organizationId = 'org_a') =>
        engine.resolveConnectorAction('crm', 'request', pkg)!({}, { automation: { tenantId: organizationId } } as never);

    it('both instances materialize, each under its package (FROM: the boot refused the name, naming both)', async () => {
        const { engine } = await boot(both(), { registry: registryHoldingBoth() });
        expect(engine.getConnectorDescriptors().filter((d) => d.name === 'crm').map((d) => d.packageId).sort()).toEqual([CRM, OTHER]);
        expect(engine.getConnectorDegradedReason('crm', CRM)).toBeDefined();
        expect(engine.getConnectorDegradedReason('crm', OTHER)).toBeDefined();
    });

    it('the bare connection door is refused 409 naming both; the addressed door connects each package\'s instance, each with its own row and token', async () => {
        const { engine, ql, provider } = await boot(both(), { registry: registryHoldingBoth() });
        await expect(engine.beginConnectorConnection({ connector: 'crm', context: ADMIN_A as never }))
            .rejects.toMatchObject({ status: 409, message: expect.stringContaining(OTHER) });
        await expect(connectAt(engine, CRM)).resolves.toMatchObject({ status: 'connected' });
        // Connecting one leaves the other unconnected.
        expect(await engine.getConnectorConnection({ connector: 'crm', package: OTHER, context: ADMIN_A as never }))
            .toMatchObject({ status: 'not_connected' });
        await expect(connectAt(engine, OTHER)).resolves.toMatchObject({ status: 'connected' });
        const rows = await rowsOf(ql);
        expect(rows.map((r) => r.connector_package).sort()).toEqual([CRM, OTHER]);
        // Each dispatch presents its own instance's token (two live grant handles).
        await expect(dispatchAt(engine, CRM)).resolves.toMatchObject({ status: 200 });
        await expect(dispatchAt(engine, OTHER)).resolves.toMatchObject({ status: 200 });
        expect(provider.state.sent).toHaveLength(2);
        expect(new Set(provider.state.sent).size).toBe(2);
        // The bare read is ambiguous: 409, never one of them.
        await expect(engine.getConnectorConnection({ connector: 'crm', context: ADMIN_A as never }))
            .rejects.toMatchObject({ status: 409 });
    });

    it('revoking one package\'s connection leaves the other\'s connection and token serving', async () => {
        const { engine, ql, provider } = await boot(both(), { registry: registryHoldingBoth() });
        await connectAt(engine, CRM);
        await connectAt(engine, OTHER);
        await dispatchAt(engine, OTHER);
        const otherToken = provider.state.sent[provider.state.sent.length - 1];
        await engine.revokeConnectorConnection({ connector: 'crm', package: CRM, context: ADMIN_A as never });
        expect((await rowsOf(ql)).map((r) => r.connector_package)).toEqual([OTHER]);
        // CRM's instance is held degraded, with no connection to present: nothing of it dispatches.
        expect(engine.getConnectorDegradedReason('crm', CRM)).toBeDefined();
        expect(engine.resolveConnectorAction('crm', 'request', CRM)).toBeUndefined();
        expect(engine.getConnectorDegradedReason('crm', OTHER)).toBeUndefined();
        await expect(dispatchAt(engine, OTHER)).resolves.toMatchObject({ status: 200 });
        expect(provider.state.sent[provider.state.sent.length - 1]).toBe(otherToken);
    });

    // [review S5] One of the two holders disabled, in both registration
    // orders. The registry lists no item of a disabled package, so the
    // declaration the reconcile and the door read is the enabled holder's.
    for (const order of ['crm first', 'other first'] as const) {
        const oneDisabled = () => {
            const r = new SchemaRegistry({ multiTenant: false });
            for (const id of order === 'crm first' ? [CRM, OTHER] : [OTHER, CRM]) hold(r, id);
            r.disablePackage(CRM);
            return r;
        };

        it(`[${order}] CRM disabled: the bare door connects OTHER's instance, the one served holder`, async () => {
            const { engine, ql } = await boot([crm({ _packageId: OTHER })], { registry: oneDisabled() });
            await expect(connectAt(engine, undefined)).resolves.toMatchObject({ status: 'connected' });
            expect((await rowsOf(ql)).map((r) => r.connector_package)).toEqual([OTHER]);
        });

        it(`[${order}] CRM disabled: the door addressed to CRM finds no declared instance (404) and writes nothing`, async () => {
            const { engine, ql } = await boot([crm({ _packageId: OTHER })], { registry: oneDisabled() });
            await expect(engine.getConnectorConnection({ connector: 'crm', package: CRM, context: ADMIN_A as never }))
                .rejects.toMatchObject({ status: 404 });
            await expect(engine.beginConnectorConnection({ connector: 'crm', package: CRM, context: ADMIN_A as never }))
                .rejects.toMatchObject({ status: 404 });
            expect(await rowsOf(ql)).toEqual([]);
        });
    }

    it('an entry with no package of its own under the two holders is refused, naming both, and materialized as neither', async () => {
        const logged = captureOutput();
        const { engine } = await boot([...both(), crm({ _packageId: undefined, label: 'unowned' })], { registry: registryHoldingBoth() });
        expect(engine.getConnectorDescriptors().filter((d) => d.name === 'crm').map((d) => d.packageId).sort()).toEqual([CRM, OTHER]);
        expect(engine.getConnectorDescriptors().some((d) => d.label === 'unowned')).toBe(false);
        expect(logged.text()).toContain(`connector instance 'crm' is not materialized`);
    });

    it('two entries of one package with one name are a duplicate within the package: the boot fails loudly, as a duplicate name did', async () => {
        await expect(boot([...both(), crm({ _packageId: CRM, label: 'second' })], { registry: registryHoldingBoth() }))
            .rejects.toThrow(`duplicate declarative connector instance name 'crm' in package '${CRM}'`);
    });

    it('[#33218 review N6] a row a moved declaration left stamped with its old package is that package\'s again once it declares the name beside the new holder', async () => {
        // CRM connects; the declaration moves to OTHER (one holder throughout):
        // the row keeps CRM's stamp and serves OTHER's instance (#33218 F1).
        const registry = hold(new SchemaRegistry({ multiTenant: false }), CRM);
        const declared: unknown[] = [crm({ _packageId: CRM })];
        const { engine, ql, reload } = await boot(declared, { registry });
        await connectAt(engine, undefined);
        registry.uninstallPackage(CRM);
        registry.unregisterItemsByPackage(CRM);
        hold(registry, OTHER);
        declared.splice(0, 1, crm({ _packageId: OTHER }));
        await reload();
        expect(await engine.getConnectorConnection({ connector: 'crm', context: ADMIN_A as never })).toMatchObject({ status: 'connected' });
        expect((await rowsOf(ql)).map((r) => r.connector_package)).toEqual([CRM]);
        // CRM declares the name again, beside OTHER: two holders. The row
        // names a holder, so it is that holder's own; OTHER has none. The
        // stamp is judged, not rewritten: the token was got for CRM's connect.
        hold(registry, CRM);
        declared.push(crm({ _packageId: CRM }));
        await reload();
        expect(await engine.getConnectorConnection({ connector: 'crm', package: CRM, context: ADMIN_A as never }))
            .toMatchObject({ status: 'connected' });
        expect(await engine.getConnectorConnection({ connector: 'crm', package: OTHER, context: ADMIN_A as never }))
            .toMatchObject({ status: 'not_connected' });
        expect((await rowsOf(ql)).map((r) => r.connector_package)).toEqual([CRM]);
    });

    it('CONTROL: with no registry to judge by, one instance per name, as before the narrowing (red line 1): the second is a duplicate', async () => {
        await expect(boot(both())).rejects.toThrow(/duplicate declarative connector instance name 'crm' — .*serves none/);
    });
});

// [#38905 item 1] The connection door is state the engine's connector-doors
// module owns. These pin, through the engine's public members, what a bare
// engine answers, that an attached door is reached with the request as sent,
// that detaching restores the refusal, and that the door is one engine's own.
describe('[#38905 item 1] the connector connection door, attached to and detached from one engine', () => {
    const silent = { debug() {}, info() {}, warn() {}, error() {} } as any;
    const STATE = { connector: 'crm', organizationId: 'org_a', status: 'connected' } as const;
    const BEGIN = { connector: 'crm', organizationId: 'org_a', authorizationUrl: 'https://idp.invalid/authorize', expiresAt: '2026-12-07T00:00:00.000Z' };

    function stubDoor(): ConnectorConnectionDoor {
        return {
            get: vi.fn(async () => STATE),
            begin: vi.fn(async () => BEGIN),
            complete: vi.fn(async () => STATE),
            revoke: vi.fn(async () => ({ ...STATE, status: 'not_connected' as const })),
        };
    }

    const refusals = (engine: AutomationEngine) => Promise.all([
        engine.getConnectorConnection({ connector: 'crm' }).catch((e: unknown) => e),
        engine.beginConnectorConnection({ connector: 'crm' }).catch((e: unknown) => e),
        engine.completeConnectorConnection({ query: { code: 'c', state: 's' } }).catch((e: unknown) => e),
        engine.revokeConnectorConnection({ connector: 'crm' }).catch((e: unknown) => e),
    ]);

    it('a bare engine refuses every connection verb with SERVICE_UNAVAILABLE 503', async () => {
        for (const refusal of await refusals(new AutomationEngine(silent))) {
            expect(refusal).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
        }
    });

    it('an attached door receives each request as sent and its answer comes back unchanged', async () => {
        const engine = new AutomationEngine(silent);
        const door = stubDoor();
        engine.setConnectorConnectionDoor(door);

        const request = { connector: 'crm', package: 'com.acme.crm' };
        await expect(engine.getConnectorConnection(request)).resolves.toBe(STATE);
        expect(door.get).toHaveBeenCalledWith(request);
        await expect(engine.beginConnectorConnection(request)).resolves.toBe(BEGIN);
        expect(door.begin).toHaveBeenCalledWith(request);
        const callback = { query: { code: 'c', state: 's' } };
        await expect(engine.completeConnectorConnection(callback)).resolves.toBe(STATE);
        expect(door.complete).toHaveBeenCalledWith(callback);
        await expect(engine.revokeConnectorConnection(request)).resolves.toMatchObject({ status: 'not_connected' });
        expect(door.revoke).toHaveBeenCalledWith(request);
    });

    it('detaching the door restores the refusal, and a door attached to one engine is not another\'s', async () => {
        const engine = new AutomationEngine(silent);
        const other = new AutomationEngine(silent);
        engine.setConnectorConnectionDoor(stubDoor());
        for (const refusal of await refusals(other)) {
            expect(refusal).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
        }
        engine.setConnectorConnectionDoor(undefined);
        for (const refusal of await refusals(engine)) {
            expect(refusal).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
        }
    });
});
