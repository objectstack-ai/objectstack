// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect } from 'vitest';
import type { RetryConfig } from '@objectstack/spec/integration';
import { createOpenApiConnector, type OpenApiDocument } from './openapi-connector.js';

const doc: OpenApiDocument = {
    openapi: '3.0.0',
    info: { title: 'Pet Store', description: 'A sample pet API' },
    servers: [{ url: 'https://api.pets.example.com/v1' }],
    components: {
        securitySchemes: { apiKey: { type: 'apiKey', name: 'X-API-Key', in: 'header' } },
    },
    paths: {
        '/pets/{petId}': {
            get: {
                operationId: 'getPetById',
                summary: 'Get a pet by id',
                tags: ['pets'],
                parameters: [
                    { name: 'petId', in: 'path', required: true, schema: { type: 'integer' } },
                    { name: 'detail', in: 'query', schema: { type: 'string' } },
                ],
                responses: {
                    '200': { content: { 'application/json': { schema: { type: 'object', properties: { id: { type: 'integer' } } } } } },
                },
            },
        },
        '/pets': {
            post: {
                operationId: 'createPet',
                summary: 'Create a pet',
                tags: ['pets'],
                requestBody: {
                    required: true,
                    content: { 'application/json': { schema: { type: 'object', properties: { name: { type: 'string' } } } } },
                },
                responses: { '201': { description: 'created' } },
            },
            get: {
                // no operationId — exercises the slug fallback
                summary: 'List pets',
                tags: ['admin'],
                responses: { '200': { description: 'ok' } },
            },
        },
    },
};

/** A fake fetch that records calls and returns a JSON response (mirrors connector-rest tests). */
function fakeFetch(payload: unknown) {
    const calls: Array<{ url: string; init: { method?: string; body?: unknown; headers?: Record<string, string> } }> = [];
    const fetchImpl = (async (url: string, init: { method?: string; body?: unknown; headers?: Record<string, string> }) => {
        calls.push({ url, init });
        return {
            status: 200,
            ok: true,
            headers: { get: () => 'application/json' },
            json: async () => payload,
            text: async () => JSON.stringify(payload),
        };
    }) as unknown as typeof fetch;
    return { calls, fetchImpl };
}

describe('createOpenApiConnector', () => {
    it('derives connector metadata from info + servers', () => {
        const { def } = createOpenApiConnector({ document: doc });
        expect(def.name).toBe('pet_store');
        expect(def.label).toBe('Pet Store');
        expect(def.description).toBe('A sample pet API');
        expect(def.type).toBe('api');
    });

    it('maps each operation to an action and falls back to a slug key', () => {
        const { def } = createOpenApiConnector({ document: doc });
        const keys = (def.actions ?? []).map((a) => a.key);
        expect(keys).toContain('getPetById');
        expect(keys).toContain('createPet');
        expect(keys).toContain('get_pets'); // GET /pets has no operationId
    });

    it('declares a GET operation a read, and says nothing of the others', () => {
        const { def } = createOpenApiConnector({ document: doc });
        const effects = Object.fromEntries((def.actions ?? []).map((a) => [a.key, a.effect]));
        expect(effects).toMatchObject({ getPetById: 'read', get_pets: 'read', createPet: undefined });
    });

    it('assembles input schema sections from parameters and requestBody', () => {
        const { def } = createOpenApiConnector({ document: doc });
        const get = def.actions?.find((a) => a.key === 'getPetById');
        expect(get?.inputSchema).toMatchObject({
            type: 'object',
            properties: {
                path: { type: 'object', properties: { petId: { type: 'integer' } }, required: ['petId'] },
                query: { type: 'object', properties: { detail: { type: 'string' } } },
            },
            required: ['path'],
        });

        const post = def.actions?.find((a) => a.key === 'createPet');
        expect(post?.inputSchema).toMatchObject({
            properties: { body: { type: 'object', properties: { name: { type: 'string' } } } },
            required: ['body'],
        });
    });

    it('picks the success response schema as the output schema', () => {
        const { def } = createOpenApiConnector({ document: doc });
        const get = def.actions?.find((a) => a.key === 'getPetById');
        expect(get?.outputSchema).toMatchObject({ type: 'object', properties: { id: { type: 'integer' } } });
    });

    it('defaults authentication to none and reflects supplied credentials', () => {
        expect(createOpenApiConnector({ document: doc }).def.authentication).toEqual({ type: 'none' });
        const withAuth = createOpenApiConnector({ document: doc, auth: { type: 'bearer', token: 'secret' } });
        expect(withAuth.def.authentication).toEqual({ type: 'bearer', token: 'secret' });
    });

    it('honors an include allowlist', () => {
        const { def } = createOpenApiConnector({ document: doc, include: (op) => (op.tags ?? []).includes('pets') });
        expect((def.actions ?? []).map((a) => a.key)).toEqual(['getPetById', 'createPet']);
    });

    it('handler interpolates path params and forwards query via the REST request', async () => {
        const { calls, fetchImpl } = fakeFetch({ id: 42 });
        const { handlers } = createOpenApiConnector({ document: doc, fetchImpl });
        const result = await handlers.getPetById({ path: { petId: 42 }, query: { detail: 'full' } }, {});

        expect(calls).toHaveLength(1);
        expect(calls[0].url).toBe('https://api.pets.example.com/v1/pets/42?detail=full');
        expect(calls[0].init.method).toBe('GET');
        expect(result).toEqual({ status: 200, ok: true, body: { id: 42 } });
    });

    it('handler sends a JSON body for write operations', async () => {
        const { calls, fetchImpl } = fakeFetch({});
        const { handlers } = createOpenApiConnector({ document: doc, fetchImpl });
        await handlers.createPet({ body: { name: 'Rex' } }, {});

        expect(calls[0].init.method).toBe('POST');
        expect(calls[0].init.body).toBe(JSON.stringify({ name: 'Rex' }));
    });

    it('throws when no base URL can be determined', () => {
        expect(() => createOpenApiConnector({ document: { info: { title: 'x' }, paths: {} } })).toThrow(/base URL/);
    });
});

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

describe('createOpenApiConnector — the configured credential', () => {
    const moving: OpenApiDocument = {
        openapi: '3.0.0',
        info: { title: 'Vendor' },
        paths: {
            '/moved': { get: { operationId: 'moved', responses: {} } },
            '/within': { get: { operationId: 'within', responses: {} } },
        },
    };

    it.each([
        ['header', { type: 'api-key', key: 'k-secret-1' } as const],
        ['query', { type: 'api-key', key: 'k-secret-1', paramName: 'key' } as const],
    ])('goes with a redirect within the configured origin and not past it (api-key in the %s)', async (_where, auth) => {
        const origins = await twoOrigins();
        try {
            const { handlers } = createOpenApiConnector({ document: moving, baseUrl: origins.baseUrl, auth });
            expect(await handlers.within({}, {})).toMatchObject({ status: 200, body: { at: 'home' } });
            expect(await handlers.moved({}, {})).toMatchObject({ status: 200, body: { at: 'away' } });
            const carried = origins.received.map((r) => `${r.url} ${r.headers['x-api-key'] ?? ''}`.includes('k-secret-1'));
            expect(carried).toEqual([true, true, true, false]);
        } finally {
            await origins.close();
        }
    });

    it('is refused before anything is sent when no header can carry it, naming the connector only', async () => {
        const { calls, fetchImpl } = fakeFetch({});
        for (const auth of [{ type: 'bearer', token: 'part-one\npart-two\n' }, { type: 'api-key', key: 'part-one\npart-two\n' }] as const) {
            const { handlers } = createOpenApiConnector({ name: 'pets', document: doc, auth, fetchImpl });
            const err = await handlers.getPetById({ path: { petId: 1 } }, {}).then(() => undefined, (e: unknown) => e as Error);
            expect(err).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
            expect(err?.message).toContain("connector 'pets'");
            expect(`${err?.message} ${err?.stack}`).not.toMatch(/part-one|part-two/);
        }
        expect(calls).toHaveLength(0);
    });

    it('is in no error about a body that is not JSON', async () => {
        const fetchImpl = (async (_url: string, init: RequestInit) => new Response(
            String(new Headers(init.headers).get('x-api-key')), { status: 200, headers: { 'content-type': 'application/json' } },
        )) as unknown as typeof fetch;
        const { handlers } = createOpenApiConnector({ name: 'pets', document: doc, auth: { type: 'api-key', key: 'k-secret-1' }, fetchImpl });
        const err = await handlers.getPetById({ path: { petId: 1 } }, {}).then(() => undefined, (e: unknown) => e as Error);
        expect(err?.message).toBe("connector 'pets': the upstream answered HTTP 200 with a body that is not valid JSON");
        expect(`${err?.stack} ${String(err?.cause)}`).not.toMatch(/k-secret/);
    });

    it('is withheld from an error that names the request URL', async () => {
        const { handlers } = createOpenApiConnector({
            document: moving, baseUrl: 'https://svc:pw@api.example.com',
            auth: { type: 'api-key', key: 'k/secret 1', paramName: 'key' },
            retryConfig: { strategy: 'no_retry' } as RetryConfig,
        });
        const err = await handlers.moved({}, {}).then(() => undefined, (e: unknown) => e as Error);
        expect(err?.message).toContain('/moved?key=[credential withheld]');
        expect(`${err?.message} ${err?.stack}`).not.toMatch(/secret/);
    });
});
