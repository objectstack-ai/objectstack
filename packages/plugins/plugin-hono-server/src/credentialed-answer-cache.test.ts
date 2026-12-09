// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An `/api/` answer to a credentialed request is private to the caller
 * (`./credentialed-answer-cache.ts`), on the real `HonoHttpServer` with its
 * not-found seam installed, through `app.fetch()`: `Cache-Control: private,
 * no-store` unless the handler set a private or `public` policy, and `Vary` on
 * the credential merged with what the answer already varied on.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { Hono } from 'hono';
import { HonoHttpServer } from './adapter';
import { installCredentialedAnswerCache, mergeVary } from './credentialed-answer-cache';

const ORIGIN = 'http://runtime.example.test';

const varyOf = (res: Response): string[] =>
    (res.headers.get('vary') ?? '').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);

describe('authenticated answers are private to the caller (HonoHttpServer)', () => {
    let server: HonoHttpServer;
    const fetchPath = (p: string, init?: RequestInit) =>
        server.getRawApp().fetch(new Request(`${ORIGIN}${p}`, init));
    const COOKIE = { cookie: 'session_token=abc' };
    const BEARER = { authorization: 'Bearer abc' };

    beforeEach(() => {
        server = new HonoHttpServer(0);
        server.installNotFoundSeam();
        // A route registered through the IHttpServer contract (the REST data route's way).
        server.get('/api/v1/data/note/:id', (_req: any, res: any) => {
            res.json({ id: 'n1', title: 'mine' });
        });
        server.get('/api/v1/localized', (_req: any, res: any) => {
            res.header('Vary', 'Accept-Language');
            res.json({ message: 'hello' });
        });
        server.get('/api/v1/meta/thing', (_req: any, res: any) => {
            res.header('Cache-Control', 'private, no-cache');
            res.header('ETag', '"v1"');
            res.json({ name: 'thing' });
        });
        server.get('/api/v1/endpoint/ttl', (_req: any, res: any) => {
            res.header('Cache-Control', 'private, max-age=60');
            res.json({ ok: true });
        });
        server.get('/api/v1/door/no-store', (_req: any, res: any) => {
            res.header('Cache-Control', 'no-store');
            res.json({ ok: true });
        });
        server.get('/api/v1/stream/no-cache', (_req: any, res: any) => {
            res.header('Cache-Control', 'no-cache');
            res.json({ ok: true });
        });
        server.get('/api/v1/hmr/events', (_req: any, res: any) => {
            res.header('Cache-Control', 'no-cache, no-transform');
            res.json({ events: 'x'.repeat(4096) });
        });
        server.get('/api/v1/large', (_req: any, res: any) => {
            res.json({ events: 'x'.repeat(4096) });
        });
        server.get('/api/v1/branding/logo', (_req: any, res: any) => {
            res.header('Cache-Control', 'public, max-age=300');
            res.json({ logo: true });
        });
        server.get('/api/v1/meta/revalidated', (_req: any, res: any) => {
            res.status(304).send();
        });
        server.get('/api/v1/boom', () => {
            throw new Error('handler exploded');
        });
        const raw = server.getRawApp();
        // A raw-app mount (plugin-auth's way).
        raw.get('/api/v1/auth/get-session', (c: any) => c.json({ user: { id: 'u1' } }));
        // Outside the API namespace: a static file.
        raw.get('/_console/assets/app.js', (c: any) => c.text('console.log(1)'));
    });

    it('a cookie-credentialed read: private, no-store and Vary on Cookie and Authorization', async () => {
        const res = await fetchPath('/api/v1/data/note/n1', { headers: COOKIE });
        expect(res.status).toBe(200);
        expect(res.headers.get('cache-control')).toBe('private, no-store');
        expect(varyOf(res)).toEqual(expect.arrayContaining(['cookie', 'authorization']));
    });

    it('an Authorization-credentialed read: the same policy', async () => {
        const res = await fetchPath('/api/v1/data/note/n1', { headers: BEARER });
        expect(res.headers.get('cache-control')).toBe('private, no-store');
        expect(varyOf(res)).toEqual(expect.arrayContaining(['cookie', 'authorization']));
    });

    it('an X-Api-Key-credentialed read: the same policy, and Vary names the key header too', async () => {
        const res = await fetchPath('/api/v1/data/note/n1', { headers: { 'x-api-key': 'osk_abc' } });
        expect(res.headers.get('cache-control')).toBe('private, no-store');
        expect(varyOf(res)).toEqual(expect.arrayContaining(['cookie', 'authorization', 'x-api-key']));
    });

    it('a raw-app mount answer gets the policy too', async () => {
        const res = await fetchPath('/api/v1/auth/get-session', { headers: COOKIE });
        expect(res.headers.get('cache-control')).toBe('private, no-store');
    });

    it('Vary is merged: the tokens the answer carried stay, each token once', async () => {
        const res = await fetchPath('/api/v1/localized', { headers: { ...COOKIE, 'accept-encoding': 'gzip' } });
        const vary = varyOf(res);
        expect(vary).toEqual(expect.arrayContaining(['accept-language', 'cookie', 'authorization', 'accept-encoding']));
        expect(new Set(vary).size).toBe(vary.length);
    });

    it('the error answers a credentialed caller gets: the unmatched 404 and a thrown 500', async () => {
        const missing = await fetchPath('/api/v1/nothing-here', { headers: COOKIE });
        expect(missing.status).toBe(404);
        expect(missing.headers.get('cache-control')).toBe('private, no-store');
        expect(varyOf(missing)).toEqual(expect.arrayContaining(['cookie', 'authorization']));

        const thrown = await fetchPath('/api/v1/boom', { headers: BEARER });
        expect(thrown.status).toBe(500);
        expect(thrown.headers.get('cache-control')).toBe('private, no-store');
    });

    it('a handler-set private policy is kept, and Vary still names the credential', async () => {
        const meta = await fetchPath('/api/v1/meta/thing', { headers: COOKIE });
        expect(meta.headers.get('cache-control')).toBe('private, no-cache');
        expect(meta.headers.get('etag')).toBe('"v1"');
        expect(varyOf(meta)).toEqual(expect.arrayContaining(['cookie', 'authorization']));

        const ttl = await fetchPath('/api/v1/endpoint/ttl', { headers: COOKIE });
        expect(ttl.headers.get('cache-control')).toBe('private, max-age=60');

        const noStore = await fetchPath('/api/v1/door/no-store', { headers: COOKIE });
        expect(noStore.headers.get('cache-control')).toBe('no-store');
    });

    it('a handler-set policy that is not private is replaced', async () => {
        const res = await fetchPath('/api/v1/stream/no-cache', { headers: COOKIE });
        expect(res.headers.get('cache-control')).toBe('private, no-store');
    });

    it('a replaced policy keeps no-transform, and the answer is sent unencoded', async () => {
        const res = await fetchPath('/api/v1/hmr/events', { headers: { ...COOKIE, 'accept-encoding': 'gzip' } });
        expect(res.status).toBe(200);
        expect(res.headers.get('cache-control')).toBe('private, no-store, no-transform');
        expect(res.headers.get('content-encoding')).toBeNull();
        expect(((await res.json()) as { events: string }).events).toHaveLength(4096);

        // Control: the same size without no-transform is encoded by the same door.
        const encoded = await fetchPath('/api/v1/large', { headers: { ...COOKIE, 'accept-encoding': 'gzip' } });
        expect(encoded.headers.get('cache-control')).toBe('private, no-store');
        expect(encoded.headers.get('content-encoding')).toBe('gzip');
    });

    it('an X-Admin-Session-Token-credentialed read: the same policy, and Vary names that header too', async () => {
        const res = await fetchPath('/api/v1/data/note/n1', { headers: { 'x-admin-session-token': 'adm_abc' } });
        expect(res.headers.get('cache-control')).toBe('private, no-store');
        expect(varyOf(res)).toEqual(expect.arrayContaining(['cookie', 'authorization', 'x-admin-session-token']));
    });

    it('an answer its handler declared public keeps its headers', async () => {
        const res = await fetchPath('/api/v1/branding/logo', { headers: COOKIE });
        expect(res.headers.get('cache-control')).toBe('public, max-age=300');
        expect(varyOf(res)).not.toContain('cookie');
    });

    it('a 304 is left as the handler sent it', async () => {
        const res = await fetchPath('/api/v1/meta/revalidated', { headers: COOKIE });
        expect(res.status).toBe(304);
        expect(res.headers.get('cache-control')).toBeNull();
    });

    it('an anonymous request keeps its headers: no Cache-Control, no credential in Vary', async () => {
        const res = await fetchPath('/api/v1/data/note/n1');
        expect(res.headers.get('cache-control')).toBeNull();
        expect(varyOf(res)).not.toContain('cookie');
        expect(varyOf(res)).not.toContain('authorization');

        // An empty credential header is no credential.
        const empty = await fetchPath('/api/v1/data/note/n1', { headers: { authorization: '  ' } });
        expect(empty.headers.get('cache-control')).toBeNull();
    });

    it('a path outside /api keeps its headers, credentialed or not', async () => {
        const res = await fetchPath('/_console/assets/app.js', { headers: COOKIE });
        expect(res.status).toBe(200);
        expect(res.headers.get('cache-control')).toBeNull();
        expect(varyOf(res)).not.toContain('cookie');
    });
});

describe('a moved API base on HonoHttpServer', () => {
    it('covers the mount points it is told about, and nothing beside them', async () => {
        const server = new HonoHttpServer(0);
        server.installNotFoundSeam();
        server.get('/v2api/v1/data/note/:id', (_req: any, res: any) => res.json({ id: 'n1' }));
        server.get('/v2apix/data', (_req: any, res: any) => res.json({ id: 'n1' }));
        server.getRawApp().get('/v2auth/get-session', (c: any) => c.json({ user: { id: 'u1' } }));
        const fetchPath = (p: string, init?: RequestInit) =>
            server.getRawApp().fetch(new Request(`${ORIGIN}${p}`, init));
        const COOKIE = { headers: { cookie: 's=1' } };

        // Before it is told: the moved base is outside the namespace.
        expect((await fetchPath('/v2api/v1/data/note/n1', COOKIE)).headers.get('cache-control')).toBeNull();

        server.addApiNamespace('/v2api/');
        server.addApiNamespace('v2auth');
        server.addApiNamespace('/');
        const data = await fetchPath('/v2api/v1/data/note/n1', COOKIE);
        expect(data.headers.get('cache-control')).toBe('private, no-store');
        expect(varyOf(data)).toEqual(expect.arrayContaining(['cookie', 'authorization']));
        expect((await fetchPath('/v2auth/get-session', COOKIE)).headers.get('cache-control')).toBe('private, no-store');
        // The unmatched answer under the moved base too.
        const missing = await fetchPath('/v2api/v1/nothing-here', COOKIE);
        expect(missing.status).toBe(404);
        expect(missing.headers.get('cache-control')).toBe('private, no-store');
        // A sibling path is not under it, and the root never becomes a namespace.
        expect((await fetchPath('/v2apix/data', COOKIE)).headers.get('cache-control')).toBeNull();
        expect((await fetchPath('/elsewhere', COOKIE)).headers.get('cache-control')).toBeNull();
    });
});

describe('installCredentialedAnswerCache on a bare app (the createHonoApp shape)', () => {
    it('covers a door prefix outside /api, and nothing beside it', async () => {
        const app = new Hono();
        installCredentialedAnswerCache(app, { prefix: '/v2/' });
        app.get('/v2/data/note/n1', (c) => c.json({ id: 'n1' }));
        app.get('/v2x/data', (c) => c.json({ id: 'n1' }));
        const under = await app.request(`${ORIGIN}/v2/data/note/n1`, { headers: { cookie: 's=1' } });
        expect(under.headers.get('cache-control')).toBe('private, no-store');
        const beside = await app.request(`${ORIGIN}/v2x/data`, { headers: { cookie: 's=1' } });
        expect(beside.headers.get('cache-control')).toBeNull();
    });
});

describe('mergeVary', () => {
    it('appends the names it lacks, case-insensitively, and leaves * alone', () => {
        expect(mergeVary(null, ['Cookie', 'Authorization'])).toBe('Cookie, Authorization');
        expect(mergeVary('Origin, cookie', ['Cookie', 'Authorization'])).toBe('Origin, cookie, Authorization');
        expect(mergeVary('*', ['Cookie'])).toBe('*');
    });
});
