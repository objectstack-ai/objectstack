// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Every request this transport serves has one id: on `req.requestId`, and on
 * the answer's header, whoever registered the route and whoever answered.
 */

import { request } from 'node:http';
import { describe, it, expect, afterEach } from 'vitest';
import { HonoHttpServer } from './adapter';

const MINTED = /^req_[0-9a-f]{32}$/;

describe('HonoHttpServer request ids', () => {
    const opened: HonoHttpServer[] = [];
    const boot = async (setup: (server: HonoHttpServer) => void) => {
        const server = new HonoHttpServer(0);
        server.installNotFoundSeam();
        setup(server);
        await server.listen(0);
        opened.push(server);
        return `http://127.0.0.1:${server.getPort()}`;
    };
    afterEach(async () => {
        while (opened.length > 0) await opened.pop()!.close();
    });

    it('gives the middleware and the route the id the answer carries: the caller\'s own, or one made once', async () => {
        const seen: unknown[] = [];
        let made = 0;
        const base = await boot((server) => {
            server.configureRequestId({ generate: () => `made-${++made}` });
            server.use(async (req, _res, next) => { seen.push(req.requestId); await next(); });
            server.get('/r', async (req, res) => { seen.push(req.requestId); res.json({}); });
        });

        const sent = await fetch(`${base}/r`, { headers: { 'X-Request-Id': 'caller-1' } });
        expect(sent.headers.get('x-request-id')).toBe('caller-1');
        expect(made).toBe(0);
        const unsent = await fetch(`${base}/r`);
        expect(unsent.headers.get('x-request-id')).toBe('made-1');
        expect(made).toBe(1);
        expect(seen).toEqual(['caller-1', 'caller-1', 'made-1', 'made-1']);
    });

    it('accepts 200 characters, and replaces a longer id whole instead of cutting it', async () => {
        const base = await boot((server) => server.get('/r', async (_req, res) => { res.json({}); }));
        const answered = async (id: string) =>
            (await fetch(`${base}/r`, { headers: { 'X-Request-Id': id } })).headers.get('x-request-id');

        for (const length of [128, 129, 200]) expect(await answered('a'.repeat(length))).toBe('a'.repeat(length));
        expect(await answered('a'.repeat(201))).toMatch(MINTED);
        expect(await answered('has space')).toMatch(MINTED);
    });

    it('covers the answers no registered handler gives: raw mounts, refusals, throws, 404 and immutable responses', async () => {
        const base = await boot((server) => {
            server.use('/refused', async (_req, res) => { res.status(429).json({}); });
            server.get('/refused', async (_req, res) => { res.json({}); });
            server.get('/throws', async () => { throw new Error('boom'); });
            server.get('/stream', async (_req, res) => { res.write!('a'); res.end!(); });
            server.getRawApp().get('/raw', (c: any) => c.json({}));
            server.getRawApp().get('/moved', () => Response.redirect('http://127.0.0.1/elsewhere', 302));
        });
        for (const [path, status] of [
            ['/refused', 429], ['/throws', 500], ['/stream', 200], ['/raw', 200], ['/moved', 302], ['/nowhere', 404],
        ] as const) {
            const res = await fetch(`${base}${path}`, { redirect: 'manual', headers: { 'X-Request-Id': 'probe' } });
            expect([path, res.status, res.headers.get('x-request-id')]).toEqual([path, status, 'probe']);
        }
    });

    it('covers the 503 that shutdown gives a request whose body never finished arriving', async () => {
        const server = new HonoHttpServer(0, undefined, 200);
        server.getRawApp().post('/upload', async (c: any) => c.text(await c.req.text()));
        server.setLogger({ debug() {}, info() {}, warn() {}, error() {}, fatal() {} } as never);
        await server.listen(0);
        const arrived = new Promise<[number | undefined, unknown]>((resolve, reject) => {
            const sent = request({
                port: server.getPort(), host: '127.0.0.1', path: '/upload', method: 'POST',
                headers: { 'content-type': 'application/json', 'content-length': 100, 'x-request-id': 'upload-1' },
            }, (res) => { res.resume(); resolve([res.statusCode, res.headers['x-request-id']]); });
            sent.on('error', reject);
            sent.write('{"a":');
        });
        await new Promise((r) => setTimeout(r, 100));
        await server.close();
        expect(await arrived).toEqual([503, 'upload-1']);
    });

    it('sends the id on the configured header, and keeps an option that is left out', async () => {
        const base = await boot((server) => {
            server.get('/r', async (_req, res) => { res.json({}); });
            server.configureRequestId({ header: 'X-Trace', generate: () => 'fixed' });
            server.configureRequestId({});
        });
        const res = await fetch(`${base}/r`);
        expect(res.headers.get('x-trace')).toBe('fixed');
        expect(res.headers.get('x-request-id')).toBeNull();
    });

    it('takes a generated id as it is, and answers without the header when no header can carry it', async () => {
        const seen: unknown[] = [];
        let next = '';
        const base = await boot((server) => {
            server.get('/r', async (req, res) => { seen.push(req.requestId); res.json({}); });
            server.configureRequestId({ generate: () => next });
        });
        for (const [id, sent] of [['two words', 'two words'], ['g'.repeat(300), 'g'.repeat(300)], ['two\nlines', null]] as const) {
            next = id;
            const res = await fetch(`${base}/r`);
            expect([res.status, res.headers.get('x-request-id'), seen.pop()]).toEqual([200, sent, id]);
        }
    });

    it.each(['', 'X Request Id'])('falls back to X-Request-Id for the header name %j, which could not be written, and says so once', async (header) => {
        const warned: string[] = [];
        const base = await boot((server) => {
            server.get('/r', async (_req, res) => { res.json({}); });
            server.setLogger({ debug() {}, info() {}, warn: (m: string) => { warned.push(m); }, error() {}, fatal() {} } as never);
            server.configureRequestId({ header, generate: () => 'fixed' });
        });
        const res = await fetch(`${base}/r`);
        expect(res.status).toBe(200);
        expect(warned.filter((m) => m.includes('request id header'))).toHaveLength(1);
        expect(res.headers.get('x-request-id')).toBe('fixed');
    });
});
