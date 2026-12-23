// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `callWithBorrowedCredential` — ADR-0143 D4's per-dispatch rule as a driver
 * presents a borrowed credential (ADR-0015 D7): refresh on expiry, once on a
 * `401` and retry, then a `503` naming the instance.
 *
 * The grant-bearing kinds do not exist in the authoring contract yet, so the
 * `oauth2` cases run against a source double that mints expiring tokens —
 * the shape those kinds answer through this handle when they land.
 */

import { inspect } from 'node:util';
import { describe, it, expect } from 'vitest';
import {
    assertSendableHeaders,
    borrowedCredentialForms,
    callWithBorrowedCredential,
    fetchWithinCredentialOrigin,
    readConnectorAnswer,
    rewrittenThrown,
    withoutBorrowedCredential,
    withoutBorrowedCredentialThrown,
    type BorrowedConnectorAuth,
    type BorrowedConnectorCredential,
    type ConnectorCredentialHandle,
    type ConnectorCredentialRequest,
    type PresentedConnectorAuth,
} from './connector-credential-source.js';

/** An `oauth2`-shaped handle: each refresh mints the next token, valid for `ttlMs` from `now()`. */
function mintingHandle(opts: { now: () => number; ttlMs: number }) {
    let issued = 1;
    let current: BorrowedConnectorCredential = { auth: { type: 'bearer', token: 'tok-1' }, expiresAt: opts.now() + opts.ttlMs };
    const requests: Array<{ op: 'get' | 'refresh'; request?: ConnectorCredentialRequest }> = [];
    let inflight: Promise<BorrowedConnectorCredential> | undefined;
    const handle: ConnectorCredentialHandle & { refreshes: () => number } = {
        connector: 'sap_s4',
        async get(request) {
            requests.push({ op: 'get', request });
            return current;
        },
        refresh(request) {
            requests.push({ op: 'refresh', request });
            inflight ??= (async () => {
                issued += 1;
                current = { auth: { type: 'bearer', token: `tok-${issued}` }, expiresAt: opts.now() + opts.ttlMs };
                return current;
            })().finally(() => { inflight = undefined; });
            return inflight;
        },
        refreshes: () => issued - 1,
    };
    return { handle, requests };
}

/** A static handle: `get` and `refresh` both answer `auth`, with no lifetime. */
function staticHandle(auth: BorrowedConnectorAuth) {
    let refreshes = 0;
    const handle: ConnectorCredentialHandle = {
        connector: 'crm_api',
        get: async () => ({ auth }),
        refresh: async () => { refreshes += 1; return { auth }; },
    };
    return { handle, refreshes: () => refreshes };
}

const tokenOf = (auth: BorrowedConnectorAuth): string => (auth.type === 'bearer' ? auth.token : '');

describe('callWithBorrowedCredential', () => {
    it('sends a borrowed static credential as it is, with no refresh', async () => {
        const { handle, refreshes } = staticHandle({ type: 'api-key', key: 'k-123', headerName: 'X-API-Key' });
        const sent: BorrowedConnectorAuth[] = [];
        const result = await callWithBorrowedCredential(handle, async (auth) => { sent.push(auth); return { status: 200, body: 'ok' }; });
        expect(result).toEqual({ status: 200, body: 'ok' });
        expect(sent).toEqual([{ type: 'api-key', key: 'k-123', headerName: 'X-API-Key' }]);
        expect(refreshes()).toBe(0);
    });

    it('refreshes an oauth2 credential that expired before it is sent', async () => {
        let clock = 1_000_000;
        const now = () => clock;
        const { handle } = mintingHandle({ now, ttlMs: 3_600_000 });
        clock += 3_600_000; // tok-1 is now past its expiry
        const sent: string[] = [];
        await callWithBorrowedCredential(handle, async (auth) => { sent.push(tokenOf(auth)); return { status: 200 }; }, { now });
        expect(sent).toEqual(['tok-2']);
        expect(handle.refreshes()).toBe(1);
    });

    it('refreshes inside the skew margin, not only past expiry', async () => {
        let clock = 0;
        const now = () => clock;
        const { handle } = mintingHandle({ now, ttlMs: 60_000 });
        clock = 40_000; // 20 s left, inside the 30 s default margin
        const sent: string[] = [];
        await callWithBorrowedCredential(handle, async (auth) => { sent.push(tokenOf(auth)); return { status: 200 }; }, { now });
        expect(sent).toEqual(['tok-2']);
    });

    it('sends an unexpired oauth2 credential without refreshing it', async () => {
        const now = () => 0;
        const { handle } = mintingHandle({ now, ttlMs: 3_600_000 });
        const sent: string[] = [];
        await callWithBorrowedCredential(handle, async (auth) => { sent.push(tokenOf(auth)); return { status: 200 }; }, { now });
        expect(sent).toEqual(['tok-1']);
        expect(handle.refreshes()).toBe(0);
    });

    it('refreshes once on a 401 result and retries with the new credential', async () => {
        const now = () => 0;
        const { handle } = mintingHandle({ now, ttlMs: 3_600_000 });
        const sent: string[] = [];
        const result = await callWithBorrowedCredential(
            handle,
            async (auth) => { sent.push(tokenOf(auth)); return { status: tokenOf(auth) === 'tok-1' ? 401 : 200 }; },
            { now },
        );
        expect(result).toEqual({ status: 200 });
        expect(sent).toEqual(['tok-1', 'tok-2']);
        expect(handle.refreshes()).toBe(1);
    });

    it('reads a thrown error declaring 401 as the same refusal', async () => {
        const now = () => 0;
        const { handle } = mintingHandle({ now, ttlMs: 3_600_000 });
        const sent: string[] = [];
        const result = await callWithBorrowedCredential(handle, async (auth) => {
            sent.push(tokenOf(auth));
            if (tokenOf(auth) === 'tok-1') throw Object.assign(new Error('unauthorized'), { statusCode: 401 });
            return 'rows';
        }, { now });
        expect(result).toBe('rows');
        expect(sent).toEqual(['tok-1', 'tok-2']);
    });

    it('ends on a 503 naming the instance when the refreshed credential is refused too, without the upstream text', async () => {
        const now = () => 0;
        const { handle } = mintingHandle({ now, ttlMs: 3_600_000 });
        let calls = 0;
        const run = callWithBorrowedCredential(handle, async (auth) => {
            calls += 1;
            throw Object.assign(new Error(`bad token ${tokenOf(auth)}`), { status: 401 });
        }, { now });
        await expect(run).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
        const err = await run.catch((e: Error) => e);
        expect(err.message).toContain("connector instance 'sap_s4'");
        expect(err.message).not.toContain('tok-');
        expect(calls).toBe(2);
        expect(handle.refreshes()).toBe(1);
    });

    it('passes a non-401 result and a non-401 throw through unchanged', async () => {
        const { handle, refreshes } = staticHandle({ type: 'bearer', token: 't' });
        await expect(callWithBorrowedCredential(handle, async () => ({ status: 403 }))).resolves.toEqual({ status: 403 });
        const boom = Object.assign(new Error('gateway'), { status: 502 });
        await expect(callWithBorrowedCredential(handle, async () => { throw boom; })).rejects.toBe(boom);
        expect(refreshes()).toBe(0);
    });

    it('honours a caller-supplied isUnauthorized', async () => {
        const now = () => 0;
        const { handle } = mintingHandle({ now, ttlMs: 3_600_000 });
        const sent: string[] = [];
        await callWithBorrowedCredential(
            handle,
            async (auth) => { sent.push(tokenOf(auth)); return { ok: tokenOf(auth) !== 'tok-1' }; },
            { now, isUnauthorized: (r) => !r.ok },
        );
        expect(sent).toEqual(['tok-1', 'tok-2']);
    });

    it('asks the handle in the name of the request organization', async () => {
        const now = () => 0;
        const { handle, requests } = mintingHandle({ now, ttlMs: 3_600_000 });
        await callWithBorrowedCredential(handle, async (auth) => ({ status: tokenOf(auth) === 'tok-1' ? 401 : 200 }), { now, organizationId: 'org_a' });
        expect(requests).toEqual([
            { op: 'get', request: { organizationId: 'org_a' } },
            { op: 'refresh', request: { organizationId: 'org_a' } },
        ]);
    });

    it('lets concurrent refusals share one refresh on a single-flight handle', async () => {
        const now = () => 0;
        const { handle } = mintingHandle({ now, ttlMs: 3_600_000 });
        const call = async (auth: BorrowedConnectorAuth) => ({ status: tokenOf(auth) === 'tok-1' ? 401 : 200 });
        await Promise.all([
            callWithBorrowedCredential(handle, call, { now }),
            callWithBorrowedCredential(handle, call, { now }),
        ]);
        expect(handle.refreshes()).toBe(1);
    });

    it('propagates a refusal of the handle itself', async () => {
        const refusal = Object.assign(new Error("credential 'sap_token' is not set"), { code: 'SERVICE_UNAVAILABLE', status: 503 });
        const handle: ConnectorCredentialHandle = { connector: 'sap_s4', get: async () => { throw refusal; }, refresh: async () => { throw refusal; } };
        await expect(callWithBorrowedCredential(handle, async () => 'never')).rejects.toBe(refusal);
    });
});

describe('withoutBorrowedCredential — an upstream\'s echo of the presented credential', () => {
    const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64').replace(/=+$/, '');

    it('withholds a query-parameter API key in every spelling a request URL carries it', () => {
        const auth: BorrowedConnectorAuth = { type: 'api-key', key: 'k-2/x+y==', headerName: 'X-API-Key', paramName: 'apikey' };
        const text = `raw k-2/x+y== · uri ${encodeURIComponent('k-2/x+y==')} · form ${new URLSearchParams({ a: 'k-2/x+y==' }).toString().slice(2)} · b64 ${b64('k-2/x+y==')}`;
        const out = withoutBorrowedCredential(text, auth);
        expect(out).toBe('raw [credential withheld] · uri [credential withheld] · form [credential withheld] · b64 [credential withheld]');
    });

    it('withholds a basic credential as its password and as the Authorization header spells it', () => {
        const auth: BorrowedConnectorAuth = { type: 'basic', username: 'svc', password: 'pw-secret' };
        expect(borrowedCredentialForms(auth)).toContain(b64('svc:pw-secret'));
        expect(withoutBorrowedCredential(`Basic ${b64('svc:pw-secret')} refused for pw-secret`, auth))
            .toBe('Basic [credential withheld] refused for [credential withheld]');
    });

    it('leaves text that carries no spelling alone, and never blanks a value shorter than four characters', () => {
        expect(withoutBorrowedCredential('Resource not found', { type: 'bearer', token: 'tok-1' })).toBe('Resource not found');
        expect(withoutBorrowedCredential('a bad request', { type: 'bearer', token: 'a' })).toBe('a bad request');
    });
});

describe('a credential\'s surrounding whitespace', () => {
    it('is no way around the withholding: the trimmed value is withheld too', () => {
        const auth: BorrowedConnectorAuth = { type: 'bearer', token: ' line-one\nline-two\n' };
        expect(borrowedCredentialForms(auth)).toEqual(expect.arrayContaining([' line-one\nline-two\n', 'line-one\nline-two']));
        expect(withoutBorrowedCredential('header "Bearer line-one\nline-two" refused', auth)).toBe('header "Bearer [credential withheld]" refused');
    });
});

describe('withoutBorrowedCredentialThrown — an error carries no spelling of the credential', () => {
    const auth: BorrowedConnectorAuth = { type: 'bearer', token: 'tok-secret-1' };

    it('answers the same error when nothing along its chain carries one, and for a request with no credential', () => {
        const plain = Object.assign(new Error('connect refused'), { cause: new Error('ECONNREFUSED') });
        expect(withoutBorrowedCredentialThrown(plain, auth)).toBe(plain);
        const naming = new Error('tok-secret-1');
        expect(withoutBorrowedCredentialThrown(naming, { type: 'none' })).toBe(naming);
    });

    it('rebuilds one that does, keeping the marks and dropping stack and cause', () => {
        const err = Object.assign(new TypeError('refused tok-secret-1'), { code: 'X_CODE', status: 502, statusCode: 502 });
        const out = withoutBorrowedCredentialThrown(err, auth) as Error & { code?: string; status?: number; statusCode?: number };
        expect(out.message).toBe('refused [credential withheld]');
        expect(out).toMatchObject({ name: 'TypeError', code: 'X_CODE', status: 502, statusCode: 502 });
        expect(out.stack).toBeUndefined();
    });

    it('reads the whole cause chain', () => {
        const out = withoutBorrowedCredentialThrown(Object.assign(new Error('fetch failed'), { cause: new Error('GET /?k=tok-secret-1') }), auth) as Error;
        expect(out.message).toBe('fetch failed');
        expect((out as { cause?: unknown }).cause).toBeUndefined();
    });

    it('reads the errors an AggregateError holds, and an error\'s own string properties', () => {
        const several = Object.assign(new Error('every attempt failed'), { errors: [new Error('refused'), new Error('sent tok-secret-1')] });
        const received = Object.assign(new Error('unreadable answer'), { data: 'HTTP tok-secret-1' });
        for (const err of [several, received]) {
            const out = withoutBorrowedCredentialThrown(Object.assign(new Error('fetch failed'), { cause: err }), auth) as Error;
            expect(out.message).toBe('fetch failed');
            expect(inspect(out, { depth: 20, showHidden: true })).not.toContain('tok-secret-1');
        }
    });

    it('ends on a chain that refers to itself', () => {
        const err = new Error('refused') as Error & { cause?: unknown };
        err.cause = err;
        expect(withoutBorrowedCredentialThrown(err, auth)).toBe(err);
    });

    const nested = (levels: number, leaf: unknown): unknown => (levels === 0 ? leaf : { under: nested(levels - 1, leaf) });
    it.each<[string, () => unknown]>([
        ['a plain object with a message', () => ({ message: 'refused tok-secret-1', code: 'X_CODE', status: 502 })],
        ['a plain object without one', () => ({ status: 502, body: ['tok-secret-1'] })],
        ['a nested object on an error', () => Object.assign(new Error('refused'), { data: { reply: [{ text: 'tok-secret-1' }] } })],
        ['an object key', () => Object.assign(new Error('refused'), { data: { 'tok-secret-1': 1 } })],
        ['a name', () => Object.assign(new Error('refused'), { name: 'Refused tok-secret-1' })],
        ['a code', () => Object.assign(new Error('refused'), { code: 'tok-secret-1' })],
        ['a property that is not enumerable', () => Object.defineProperty(new Error('refused'), 'input', { value: 'tok-secret-1' })],
        ['a map, a set, a URL and bytes', () => Object.assign(new Error('refused'), {
            data: new Map<string, unknown>([['a', new Set([new URL('https://api.example.com/?k=tok-secret-1')])], ['b', Buffer.from('tok-secret-1')]]),
        })],
        ['a record another record inherits from', () => Object.assign(new Error('refused'), { data: Object.create({ text: 'tok-secret-1' }) as unknown })],
        ['a cause that is an object', () => Object.assign(new Error('refused'), { cause: { message: 'tok-secret-1' } })],
        ['a value past the depth it reads', () => Object.assign(new Error('refused'), { data: nested(12, 'tok-secret-1') })],
        ['a value past the count it reads', () => Object.assign(new Error('refused'), { data: [...Array.from({ length: 2_000 }, () => 'x'), 'tok-secret-1'] })],
        ['a text past the size it reads', () => Object.assign(new Error('refused'), { data: `${'x'.repeat(200_000)}tok-secret-1` })],
        ['an instance whose state no property shows', () => Object.assign(new Error('refused'), {
            request: new Request('https://api.example.com/', { headers: { 'X-Key': 'tok-secret-1' } }),
        })],
        ['a property given to a map', () => Object.assign(new Error('refused'), { data: Object.assign(new Map(), { note: 'tok-secret-1' }) })],
        ['a property given to bytes', () => Object.assign(new Error('refused'), { data: Object.assign(Buffer.from('ab'), { note: 'tok-secret-1' }) })],
        ['a getter that throws', () => Object.defineProperty(new Error('refused'), 'data', { get() { throw new Error('tok-secret-1'); } })],
    ])('withholds it from %s', (_what, thrown) => {
        const out = withoutBorrowedCredentialThrown(thrown(), auth);
        expect(out).toBeInstanceOf(Error);
        expect(inspect(out, { depth: 20, showHidden: true })).not.toContain('tok-secret-1');
    });

    it('withholds it from a thrown string, and keeps the marks of a thrown object', () => {
        expect(withoutBorrowedCredentialThrown('refused tok-secret-1', auth)).toBe('refused [credential withheld]');
        expect(withoutBorrowedCredentialThrown({ message: 'refused tok-secret-1', code: 'X_CODE', status: 502 }, auth))
            .toMatchObject({ message: 'refused [credential withheld]', code: 'X_CODE', status: 502 });
    });

    it('answers what was thrown, whatever it is, when all of it was read and nothing carries one', () => {
        const values = [undefined, null, 7, 'refused', { status: 502, body: { a: [1, 'b'] } }, Object.assign(new Error('refused'), { data: { at: new Date(0), seen: new Map([['a', new URL('https://api.example.com/')]]), bytes: Buffer.from('ab'), under: Object.create({ a: 1 }) as unknown } })];
        for (const value of values) expect(rewrittenThrown(value, (text) => text)).toBe(value);
    });

    it('lists the spellings of a value no URL encoder takes as it is', () => {
        const forms = borrowedCredentialForms({ type: 'bearer', token: 'tok-\ud800-secret' });
        expect(forms).toEqual(expect.arrayContaining(['tok-\ud800-secret', encodeURIComponent('tok-\ufffd-secret')]));
    });
});

describe('readConnectorAnswer — reading a response carries no credential into an error', () => {
    const auth: BorrowedConnectorAuth = { type: 'bearer', token: 'tok-secret-1' };

    it('answers what was read', async () => {
        expect(await readConnectorAnswer('crm_api', { status: 200 }, auth, async () => ({ a: 1 }))).toEqual({ a: 1 });
    });

    it.each(['tok-secret-1', '{"echo": tok-secret-1, "more": "text after it to make the body long"}'])(
        'says that a body is not valid JSON, with the status and none of the body: %s', async (body) => {
            const response = new Response(body, { status: 502 });
            const err = await readConnectorAnswer('crm_api', response, auth, () => response.json()).catch((e: unknown) => e);
            expect((err as Error).message).toBe("connector 'crm_api': the upstream answered HTTP 502 with a body that is not valid JSON");
            expect(inspect(err, { depth: 20, showHidden: true })).not.toMatch(/tok-|secret/);
        });

    it('passes any other failure on without the credential', async () => {
        const read = async () => { throw new Error('verification of tok-secret-1 failed'); };
        await expect(readConnectorAnswer('crm_api', { status: 200 }, auth, read)).rejects.toThrow(/^verification of \[credential withheld\] failed$/);
    });
});

describe('assertSendableHeaders — a header that cannot be sent is refused before the request', () => {
    const refusalOf = (headers: Record<string, string>, auth: PresentedConnectorAuth) => {
        try {
            assertSendableHeaders('crm_api', headers, auth);
        } catch (err) {
            return err as Error & { code: string; status: number };
        }
        return undefined;
    };

    it.each([
        ['a line break', 'part-one\npart-two'],
        ['a carriage return', 'part-one\rpart-two'],
        ['a NUL', 'part-one\u0000part-two'],
        ['another control character', 'part-one\u0001part-two'],
        ['a character past Latin-1', 'part-one\u4e2dpart-two'],
    ])('refuses a credential holding %s with 503, naming the connector and the header, never the value', (_what, token) => {
        const refusal = refusalOf({ Authorization: `Bearer ${token}` }, { type: 'bearer', token });
        expect(refusal).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
        expect(refusal?.message).toContain("connector 'crm_api'");
        expect(refusal?.message).not.toContain('part-one');
        expect(refusal?.message).not.toContain('part-two');
    });

    it('judges the header an api-key is configured for, whatever its case', () => {
        expect(refusalOf({ 'x-vendor-key': 'a\nb' }, { type: 'api-key', key: 'a\nb', headerName: 'X-Vendor-Key' }))
            .toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    });

    it('refuses any other header with 422, without its value', () => {
        const refusal = refusalOf({ 'X-Note': 'part-one\npart-two', Authorization: 'Bearer ok' }, { type: 'bearer', token: 'ok' });
        expect(refusal).toMatchObject({ code: 'VALIDATION_ERROR', status: 422 });
        expect(refusal?.message).toContain("'X-Note'");
        expect(refusal?.message).not.toContain('part-one');
    });

    it('accepts what a runtime sends: surrounding whitespace, tabs and Latin-1', () => {
        expect(refusalOf({ Authorization: 'Bearer tok-1\r\n', 'X-Note': ' a\tb\u00e9 ' }, { type: 'bearer', token: 'tok-1\r\n' })).toBeUndefined();
    });
});

describe('fetchWithinCredentialOrigin — a credential goes only to the origin the request was made to', () => {
    const HOME = 'https://api.example.com';
    const AWAY = 'https://files.example.net';
    interface Hop { url: string; method?: string; headers: Record<string, string>; body?: unknown; redirect?: string }

    /** A fetch answering each url from `routes` (a redirect as `[status, location]`), else 200, recording every hop. */
    function routed(routes: Record<string, [number, string]>) {
        const hops: Hop[] = [];
        const base = (async (input: string, init: RequestInit) => {
            hops.push({
                url: String(input), method: init.method, headers: Object.fromEntries(new Headers(init.headers)),
                body: init.body, redirect: init.redirect,
            });
            const to = routes[String(input)];
            return to ? new Response('moved', { status: to[0], headers: { location: to[1] } }) : new Response('done', { status: 200 });
        }) as unknown as typeof fetch;
        return { hops, base };
    }
    const headers = { Authorization: 'Bearer t', 'X-API-Key': 'k-secret', 'X-Tenant': 'acme', Accept: 'application/json' };

    it('sends every header on within the origin, one call of the base fetch per hop', async () => {
        const { hops, base } = routed({ [`${HOME}/a`]: [302, '/b'], [`${HOME}/b`]: [307, `${HOME}/c`] });
        const res = await fetchWithinCredentialOrigin(base)(`${HOME}/a`, { method: 'GET', headers });
        expect(await res.text()).toBe('done');
        expect(hops.map((h) => h.url)).toEqual([`${HOME}/a`, `${HOME}/b`, `${HOME}/c`]);
        expect(hops.every((h) => h.redirect === 'manual')).toBe(true);
        for (const hop of hops) expect(hop.headers).toMatchObject({ authorization: 'Bearer t', 'x-api-key': 'k-secret', 'x-tenant': 'acme' });
    });

    it.each([
        ['another host', AWAY],
        ['another port', 'https://api.example.com:8443'],
        ['another scheme', 'http://api.example.com'],
    ])('sends no configured header to %s, and none again after it', async (_what, other) => {
        const { hops, base } = routed({ [`${HOME}/a`]: [302, `${other}/b`], [`${other}/b`]: [302, `${HOME}/c`] });
        await fetchWithinCredentialOrigin(base)(`${HOME}/a`, { headers });
        expect(hops.map((h) => h.url)).toEqual([`${HOME}/a`, `${other}/b`, `${HOME}/c`]);
        expect(hops[1].headers).toEqual({ accept: 'application/json' });
        expect(hops[2].headers).toEqual({ accept: 'application/json' });
    });

    it('removes the credential from the query of a target on another origin, and leaves the rest', async () => {
        const key = 'k/secret+1';
        const auth: PresentedConnectorAuth = { type: 'api-key', key, paramName: 'api_key' };
        const query = new URLSearchParams({ api_key: key, page: '2', back: `${HOME}/a?api_key=${encodeURIComponent(key)}` });
        const { hops, base } = routed({ [`${HOME}/a`]: [302, `${HOME}/b?${query}`], [`${HOME}/b?${query}`]: [302, `${AWAY}/c?${query}`] });
        await fetchWithinCredentialOrigin(base, auth)(`${HOME}/a`, {});
        expect(hops[1].url).toBe(`${HOME}/b?${query}`);
        expect(hops[2].url).toBe(`${AWAY}/c?page=2`);
    });

    it('keeps method and body on 307 and 308, and turns a POST into a GET without a body on 301, 302 and 303', async () => {
        for (const status of [307, 308, 301, 302, 303]) {
            const { hops, base } = routed({ [`${HOME}/a`]: [status, `${AWAY}/b`] });
            await fetchWithinCredentialOrigin(base)(`${HOME}/a`, {
                method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json', 'X-API-Key': 'k-secret' },
            });
            expect(hops[1]).toMatchObject(status >= 307
                ? { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } }
                : { method: 'GET', body: undefined, headers: {} });
            expect(hops[1].headers['x-api-key']).toBeUndefined();
        }
    });

    it('takes a URL and its init, and refuses a Request object before anything is sent', async () => {
        const { hops, base } = routed({ [`${HOME}/a`]: [307, `${HOME}/b`] });
        const within = fetchWithinCredentialOrigin(base);
        await expect(within(new Request(`${HOME}/a`, { method: 'POST', body: '{}' }))).rejects.toThrow('not as a Request object');
        expect(hops).toHaveLength(0);
        await within(new URL(`${HOME}/a`), { method: 'POST', body: '{}' });
        expect(hops[1]).toMatchObject({ url: `${HOME}/b`, method: 'POST', body: '{}' });
    });

    it('answers a redirect with no location as it is', async () => {
        const base = (async () => new Response(null, { status: 302 })) as unknown as typeof fetch;
        expect((await fetchWithinCredentialOrigin(base)(`${HOME}/a`)).status).toBe(302);
    });

    it('stops at twenty redirects, and at a target that is not http, naming no address', async () => {
        const loop = routed({ [`${HOME}/a?k=k-secret`]: [302, `${HOME}/a?k=k-secret`] });
        const endless = fetchWithinCredentialOrigin(loop.base)(`${HOME}/a?k=k-secret`);
        await expect(endless).rejects.toThrow('more than 20 times');
        expect(loop.hops).toHaveLength(21);
        const odd = routed({ [`${HOME}/a`]: [302, 'ftp://files.example.net/k-secret'] });
        const refused = await fetchWithinCredentialOrigin(odd.base)(`${HOME}/a`).catch((err: Error) => err.message);
        expect(refused).toMatch(/not http or https$/);
        expect(odd.hops).toHaveLength(1);
    });
});
