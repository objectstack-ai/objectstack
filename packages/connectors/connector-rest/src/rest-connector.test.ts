// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect, vi } from 'vitest';
import type { ConnectorRequestSigner, RetryConfig } from '@objectstack/spec/integration';
import { createRestConnector, type RestAuth } from './rest-connector.js';

// ─── Helpers ─────────────────────────────────────────────────────────

interface CapturedCall {
    url: string;
    init: RequestInit;
}

/** A fetch stub that records calls and returns a fixed JSON response. */
function stubFetch(responseBody: unknown = { ok: true }, status = 200) {
    const calls: CapturedCall[] = [];
    const impl = (async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return {
            status,
            ok: status >= 200 && status < 300,
            headers: { get: (h: string) => (h.toLowerCase() === 'content-type' ? 'application/json' : null) },
            json: async () => responseBody,
            text: async () => JSON.stringify(responseBody),
        };
    }) as unknown as typeof fetch;
    return { impl, calls };
}

function headersOf(call: CapturedCall): Record<string, string> {
    return (call.init.headers ?? {}) as Record<string, string>;
}

// ─── request action ──────────────────────────────────────────────────

describe('createRestConnector — request action', () => {
    it('builds the URL from base + path + query and returns the parsed body', async () => {
        const { impl, calls } = stubFetch({ id: 1, name: 'Ada' });
        const { def, handlers } = createRestConnector({ baseUrl: 'https://api.example.com/', fetchImpl: impl });

        expect(def.name).toBe('rest');
        expect(def.actions?.[0].key).toBe('request');

        const out = await handlers.request({ path: '/users', query: { page: 2, active: true } }, {});

        expect(calls).toHaveLength(1);
        expect(calls[0].url).toBe('https://api.example.com/users?page=2&active=true');
        expect(calls[0].init.method).toBe('GET');
        expect(out).toEqual({ status: 200, ok: true, body: { id: 1, name: 'Ada' } });
    });

    it('retries a transient 503 then returns the success (P1-1)', async () => {
        let n = 0;
        const calls: number[] = [];
        const impl = (async () => {
            calls.push(1);
            const status = n++ === 0 ? 503 : 200;
            return {
                status,
                ok: status >= 200 && status < 300,
                headers: { get: (h: string) => (h.toLowerCase() === 'content-type' ? 'application/json' : null) },
                json: async () => ({ ok: status === 200 }),
                text: async () => '',
            };
        }) as unknown as typeof fetch;
        const { handlers } = createRestConnector({ baseUrl: 'https://api.example.com', fetchImpl: impl });

        const out = await handlers.request({ path: '/x' }, {});
        expect(calls.length).toBe(2); // retried the 503 once
        expect(out.status).toBe(200);
    });

    it('JSON-encodes the body and sets Content-Type for non-GET', async () => {
        const { impl, calls } = stubFetch();
        const { handlers } = createRestConnector({ baseUrl: 'https://api.example.com', fetchImpl: impl });

        await handlers.request({ method: 'post', path: 'items', body: { name: 'x' } }, {});

        expect(calls[0].init.method).toBe('POST');
        expect(calls[0].init.body).toBe('{"name":"x"}');
        expect(headersOf(calls[0])['Content-Type']).toBe('application/json');
    });

    it('does not send a body on GET', async () => {
        const { impl, calls } = stubFetch();
        const { handlers } = createRestConnector({ baseUrl: 'https://api.example.com', fetchImpl: impl });

        await handlers.request({ method: 'GET', path: '/ping', body: { ignored: true } }, {});
        expect(calls[0].init.body).toBeUndefined();
    });
});

// ─── request URL: a base URL that carries its own query ──────────────

describe('createRestConnector — base URL with a query string', () => {
    /** The URL one `request` dispatch sent, for a base URL and an action input. */
    async function sentUrl(baseUrl: string, input: Record<string, unknown>, auth?: Parameters<typeof createRestConnector>[0]['auth']) {
        const { impl, calls } = stubFetch();
        const { handlers } = createRestConnector({ baseUrl, auth, fetchImpl: impl });
        await handlers.request(input, {});
        expect(calls).toHaveLength(1);
        return calls[0].url;
    }

    it.each([
        ['a path', 'https://api.example.com/v1?region=eu', '/items', 'https://api.example.com/v1/items?region=eu'],
        ['a path without its leading slash', 'https://api.example.com/v1?region=eu', 'items', 'https://api.example.com/v1/items?region=eu'],
        ['a base with a trailing slash', 'https://api.example.com/v1/?region=eu', '/items', 'https://api.example.com/v1/items?region=eu'],
        ['a base with no path', 'https://api.example.com?api-version=2024-01', '/items', 'https://api.example.com/items?api-version=2024-01'],
        ['several base parameters', 'https://api.example.com/v1?region=eu&api-version=2024-01', '/items/7', 'https://api.example.com/v1/items/7?region=eu&api-version=2024-01'],
        ['an empty path', 'https://api.example.com/v1?region=eu', '', 'https://api.example.com/v1?region=eu'],
    ])('%s: the path joins the base path and the base query stays the query', async (_label, baseUrl, path, expected) => {
        expect(await sentUrl(baseUrl, { path })).toBe(expected);
    });

    it('merges the action query after the base query', async () => {
        expect(await sentUrl('https://api.example.com/v1?region=eu', { path: '/items', query: { page: 2 } }))
            .toBe('https://api.example.com/v1/items?region=eu&page=2');
    });

    it('a clash with the base parameter: the action query wins', async () => {
        // `query` replaces the value where the parameter already stands.
        expect(await sentUrl('https://api.example.com/v1?region=eu&api-version=1', { path: '/items', query: { region: 'us' } }))
            .toBe('https://api.example.com/v1/items?region=us&api-version=1');
    });

    it('a clash with the base parameter: a query written inline in the path wins too', async () => {
        expect(await sentUrl('https://api.example.com/v1?region=eu&api-version=1', { path: '/items?region=us&page=2' }))
            .toBe('https://api.example.com/v1/items?api-version=1&region=us&page=2');
    });

    it('an api-key query parameter rides beside the base query', async () => {
        expect(await sentUrl('https://api.example.com/v1?region=eu', { path: '/me' }, { type: 'api-key', key: 'k-1', paramName: 'api_key' }))
            .toBe('https://api.example.com/v1/me?region=eu&api_key=k-1');
    });

    it('a base fragment keeps the place the text join gave it', async () => {
        expect(await sentUrl('https://api.example.com/v1?region=eu#frag', { path: '/items' }))
            .toBe('https://api.example.com/v1?region=eu#frag/items');
        expect(await sentUrl('https://api.example.com/v1#frag', { path: '/items' }))
            .toBe('https://api.example.com/v1#frag/items');
    });

    it.each([
        ['no query', 'https://api.example.com/v1'],
        ['a query', 'https://api.example.com/v1?region=eu'],
    ])('a path never leaves the base origin (base with %s)', async (_label, baseUrl) => {
        for (const path of ['//evil.example/x', 'https://evil.example/x', '\\\\evil.example/x', '/@evil.example/x', '/../../x']) {
            const sent = new URL(await sentUrl(baseUrl, { path }));
            expect(sent.origin, path).toBe('https://api.example.com');
            expect(sent.username, path).toBe('');
            expect(sent.search, path).toBe(new URL(baseUrl).search);
        }
    });

    it('a base without a query sends the URL the text join sent', async () => {
        const cases: Array<[string, string, string]> = [
            ['https://api.example.com/v1', '/items?page=2', 'https://api.example.com/v1/items?page=2'],
            ['https://api.example.com/v1/', 'items', 'https://api.example.com/v1/items'],
            ['https://api.example.com/v1', '//evil.example/x', 'https://api.example.com/v1//evil.example/x'],
            ['https://api.example.com/v1', 'https://evil.example/x', 'https://api.example.com/v1/https://evil.example/x'],
            ['https://api.example.com', '', 'https://api.example.com/'],
        ];
        for (const [baseUrl, path, expected] of cases) expect(await sentUrl(baseUrl, { path }), `${baseUrl} + ${path}`).toBe(expected);
    });
});

// ─── auth injection ──────────────────────────────────────────────────

describe('createRestConnector — static auth', () => {
    it('injects a bearer token', async () => {
        const { impl, calls } = stubFetch();
        const { handlers } = createRestConnector({
            baseUrl: 'https://api.example.com',
            auth: { type: 'bearer', token: 'tok-123' },
            fetchImpl: impl,
        });
        await handlers.request({ path: '/me' }, {});
        expect(headersOf(calls[0])['Authorization']).toBe('Bearer tok-123');
    });

    it('injects a basic auth header', async () => {
        const { impl, calls } = stubFetch();
        const { handlers } = createRestConnector({
            baseUrl: 'https://api.example.com',
            auth: { type: 'basic', username: 'user', password: 'pass' },
            fetchImpl: impl,
        });
        await handlers.request({ path: '/me' }, {});
        const expected = `Basic ${Buffer.from('user:pass').toString('base64')}`;
        expect(headersOf(calls[0])['Authorization']).toBe(expected);
    });

    it('injects an api-key header by default', async () => {
        const { impl, calls } = stubFetch();
        const { handlers } = createRestConnector({
            baseUrl: 'https://api.example.com',
            auth: { type: 'api-key', key: 'k-1', headerName: 'X-Api-Key' },
            fetchImpl: impl,
        });
        await handlers.request({ path: '/me' }, {});
        expect(headersOf(calls[0])['X-Api-Key']).toBe('k-1');
    });

    it('injects an api-key as a query param when paramName is set', async () => {
        const { impl, calls } = stubFetch();
        const { handlers } = createRestConnector({
            baseUrl: 'https://api.example.com',
            auth: { type: 'api-key', key: 'k-1', headerName: 'X-API-Key', paramName: 'api_key' },
            fetchImpl: impl,
        });
        await handlers.request({ path: '/me' }, {});
        expect(calls[0].url).toBe('https://api.example.com/me?api_key=k-1');
        expect(headersOf(calls[0])['X-API-Key']).toBeUndefined();
    });

    it('adds no auth for type none', async () => {
        const { impl, calls } = stubFetch();
        const { handlers } = createRestConnector({ baseUrl: 'https://api.example.com', fetchImpl: impl });
        await handlers.request({ path: '/public' }, {});
        expect(headersOf(calls[0])['Authorization']).toBeUndefined();
    });

    it('merges defaultHeaders, with per-request headers winning', async () => {
        const { impl, calls } = stubFetch();
        const { handlers } = createRestConnector({
            baseUrl: 'https://api.example.com',
            defaultHeaders: { 'X-Trace': 'on', 'X-Env': 'prod' },
            fetchImpl: impl,
        });
        await handlers.request({ path: '/x', headers: { 'X-Env': 'dev' } }, {});
        const h = headersOf(calls[0]);
        expect(h['X-Trace']).toBe('on');
        expect(h['X-Env']).toBe('dev');
    });
});

// ─── where a configured credential goes ──────────────────────────────

/** Two real origins: `home` redirects `/moved` to `away` and `/within` to itself; both record what they received. */
async function twoOrigins() {
    const received: Array<{ at: 'home' | 'away'; url: string; headers: IncomingHttpHeaders }> = [];
    let awayUrl = '';
    const listen = async (at: 'home' | 'away') => {
        const server = createServer((req, res) => {
            received.push({ at, url: req.url ?? '', headers: req.headers });
            const url = new URL(req.url ?? '/', 'http://unused');
            if (at === 'home' && url.pathname === '/moved') res.writeHead(302, { location: `${awayUrl}/file${url.search}` }).end();
            else if (at === 'home' && url.pathname === '/within') res.writeHead(302, { location: `/file${url.search}` }).end();
            else res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ at }));
        });
        await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
        return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
    };
    const away = await listen('away');
    awayUrl = away.url;
    const home = await listen('home');
    return {
        baseUrl: home.url,
        received,
        close: () => Promise.all([home, away].map(({ server }) => new Promise((done) => { server.closeAllConnections(); server.close(done); }))),
    };
}

describe('createRestConnector — a configured credential stays with the configured origin', () => {
    it.each([
        ['an api-key header', { type: 'api-key', key: 'k-secret-1', headerName: 'X-Vendor-Key' } as RestAuth, 'x-vendor-key'],
        ['a bearer token', { type: 'bearer', token: 'k-secret-1' } as RestAuth, 'authorization'],
        ['a basic credential', { type: 'basic', username: 'svc', password: 'k-secret-1' } as RestAuth, 'authorization'],
    ])('%s follows a redirect within the origin and not past it', async (_what, auth, header) => {
        const origins = await twoOrigins();
        try {
            const { handlers } = createRestConnector({ baseUrl: origins.baseUrl, auth, defaultHeaders: { 'X-Second-Secret': 's-2' } });
            expect(await handlers.request({ path: '/within' }, {})).toMatchObject({ status: 200, body: { at: 'home' } });
            expect(await handlers.request({ path: '/moved' }, {})).toMatchObject({ status: 200, body: { at: 'away' } });
            const [, within, , moved] = origins.received;
            expect(within.headers[header]).toBeDefined();
            expect(within.headers['x-second-secret']).toBe('s-2');
            expect(moved.at).toBe('away');
            expect(moved.headers[header]).toBeUndefined();
            expect(moved.headers['x-second-secret']).toBeUndefined();
        } finally {
            await origins.close();
        }
    });

    it('an api-key in the query is not sent past the origin either', async () => {
        const origins = await twoOrigins();
        try {
            const { handlers } = createRestConnector({ baseUrl: origins.baseUrl, auth: { type: 'api-key', key: 'k-secret-1', paramName: 'key' } });
            await handlers.request({ path: '/moved', query: { page: 2 } }, {});
            expect(origins.received.map((r) => r.url)).toEqual(['/moved?page=2&key=k-secret-1', '/file?page=2']);
        } finally {
            await origins.close();
        }
    });

    it('a signed request carries its signature only to the configured origin', async () => {
        const origins = await twoOrigins();
        try {
            const requestSigner = {
                connector: 'vendor', scheme: 'alipay-v3',
                sign: async () => ({ headers: { 'X-Signature': 'sig-1' } }),
            } as unknown as ConnectorRequestSigner;
            const { handlers } = createRestConnector({ baseUrl: origins.baseUrl, requestSigner });
            await handlers.request({ path: '/moved' }, {});
            expect(origins.received.map((r) => r.headers['x-signature'])).toEqual(['sig-1', undefined]);
        } finally {
            await origins.close();
        }
    });
});

describe('createRestConnector — no error of a call carries the credential', () => {
    const failure = async (options: Omit<Parameters<typeof createRestConnector>[0], 'baseUrl'> & { baseUrl?: string }) => {
        const { handlers } = createRestConnector({
            name: 'vendor', baseUrl: 'https://api.example.com', retryConfig: { strategy: 'no_retry' } as RetryConfig, ...options,
        });
        const err = await handlers.request({ path: '/a' }, {}).then(() => undefined, (e: unknown) => e);
        expect(err).toBeInstanceOf(Error);
        const { message, stack, cause } = err as Error;
        return { err: err as Error, text: `${message} ${stack ?? ''} ${String((cause as Error | undefined)?.message ?? '')}` };
    };

    it.each([
        ['bearer', { type: 'bearer', token: 'part-one\npart-two\n' } as RestAuth],
        ['api-key', { type: 'api-key', key: 'part-one\npart-two\n' } as RestAuth],
    ])('a %s credential no header can carry is refused before anything is sent, naming the connector only', async (_kind, auth) => {
        const { impl, calls } = stubFetch();
        const { err, text } = await failure({ auth, fetchImpl: impl });
        expect(err).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
        expect(err.message).toContain("connector 'vendor'");
        expect(text).not.toMatch(/part-one|part-two/);
        expect(calls).toHaveLength(0);
    });

    it('a credential the runtime trims is sent as before', async () => {
        const { impl, calls } = stubFetch();
        const { handlers } = createRestConnector({ baseUrl: 'https://api.example.com', auth: { type: 'bearer', token: 'tok-1\n' }, fetchImpl: impl });
        await handlers.request({ path: '/a' }, {});
        expect(new Headers(calls[0].init.headers).get('authorization')).toBe('Bearer tok-1');
    });

    it('an api-key in the query is withheld from an error that names the request URL', async () => {
        // The runtime's own fetch, which names the whole URL when it refuses one with a userinfo.
        const { text } = await failure({
            baseUrl: 'https://svc:pw@api.example.com',
            auth: { type: 'api-key', key: 'k/secret 1', paramName: 'key' },
        });
        expect(text).toContain('api.example.com/a?key=[credential withheld]');
        expect(text).not.toMatch(/secret/);
    });

    it('a body that is not JSON fails the call without any of the body, static or borrowed', async () => {
        const echoing = (async (_url: string, init: RequestInit) => new Response(
            String(new Headers(init.headers).get('authorization')).slice('Bearer '.length),
            { status: 200, headers: { 'content-type': 'application/json' } },
        )) as unknown as typeof fetch;
        const answer = async () => ({ auth: { type: 'bearer', token: 'tok-secret-1' } as const });
        for (const options of [
            { auth: { type: 'bearer', token: 'tok-secret-1' } as RestAuth },
            { credentialHandle: { connector: 'vendor', get: answer, refresh: answer } },
        ]) {
            const { err, text } = await failure({ ...options, fetchImpl: echoing });
            expect(err.message).toBe("connector 'vendor': the upstream answered HTTP 200 with a body that is not valid JSON");
            expect(text).not.toMatch(/tok-|secret/);
        }
    });

    it('every static kind is withheld from a transport error that echoes it, trimmed or not', async () => {
        for (const auth of [
            { type: 'bearer', token: 'tok-secret-1 ' },
            { type: 'api-key', key: 'tok-secret-1 ' },
            { type: 'basic', username: 'svc', password: 'tok-secret-1' },
        ] as RestAuth[]) {
            const echoing = (async (_url: string, init: RequestInit) => {
                const sent = [...new Headers(init.headers).values()].join(' ');
                throw new TypeError('fetch failed', { cause: new Error(`refused ${sent}`) });
            }) as unknown as typeof fetch;
            const { text } = await failure({ auth, fetchImpl: echoing });
            expect(text).toContain('fetch failed');
            expect(text).not.toContain('tok-secret-1');
            expect(text).not.toContain(Buffer.from('svc:tok-secret-1').toString('base64'));
        }
    });
});
