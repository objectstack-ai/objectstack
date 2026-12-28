// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `POST /keys` mints only for a principal a signed-in session admitted.
 *
 * Minting is a credential-lifecycle act. The door reads which credential
 * admitted the caller from `HttpProtocolContext.admission`, which the
 * dispatcher's identity step writes from the shared resolver, and refuses
 * every other admission with `403 PERMISSION_DENIED` before the body is read
 * and before any service is resolved.
 *
 * ## What is pinned, through `dispatch()` (the real identity step)
 *
 *  - a session-admitted caller mints: `201`, one row, pinned to that caller;
 *  - an API-key-admitted caller is refused `403 PERMISSION_DENIED` and nothing
 *    is written, in each spelling the key header accepts (`x-api-key`,
 *    `Authorization: ApiKey`, `Authorization: Bearer osk_…`);
 *  - a session cookie sent beside the key does not lift the refusal (the key
 *    is the credential that admitted the caller);
 *  - the refusal is domain-wide: every verb answers it, not the `405`;
 *  - control: an anonymous caller still answers `401 UNAUTHENTICATED`.
 *
 * ## And at the handler (`handleKeys`)
 *
 *  - an authenticated context with NO admission recorded is refused too: an
 *    admitting credential the door was never told about is not a session;
 *  - a refused caller's body is never read.
 *
 * ## And once the row is written
 *
 * The door asks the session store again after the insert, through the auth
 * service's own session read (never the request's earlier read):
 *
 *  - a session that ends while the row is being written gets `401`, no key in
 *    the answer, and the row ends revoked: the secret it was minted with does
 *    not authenticate;
 *  - a session that now resolves to another user is refused the same way;
 *  - a session read that throws is the store outage (`503`), row revoked;
 *  - a revocation that cannot be written answers `500`, still with no key;
 *  - control: a session still live gets its key, which authenticates, and the
 *    store is read once more, after the insert.
 *
 * Refusals assert the ADR-0112 envelope (`code` and `status`), never prose.
 */

import { describe, expect, it, vi } from 'vitest';

import { hashApiKey, isApiKeyLifecycleRefusalError, isAuthzStoreUnavailableError } from '@objectstack/core';

import { assertEngineUpdateDispatch } from '@objectstack/metadata-core';
// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';

import { deferRequestBody } from '../deferred-request-body.js';
import { HttpDispatcher, type HttpProtocolContext } from '../http-dispatcher.js';

/** Every raw key the door generates, so a pin can present the one it was never handed. */
const generatedKeys = vi.hoisted(() => [] as string[]);
vi.mock('../security/api-key.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../security/api-key.js')>();
    return {
        ...actual,
        generateApiKey: () => {
            const generated = actual.generateApiKey();
            generatedKeys.push(generated.raw);
            return generated;
        },
    };
});

const ORIGIN = 'http://tenant.example';
const KEY = 'osk_keys_mint_session_pin_0001';
const KEY_OWNER = 'u_key_owner';
const SESSION_USER = 'u_session_user';

function kernelWith(services: Record<string, unknown>): any {
    return {
        getState: () => 'running',
        getService: (n: string) => services[n] ?? null,
        getServiceAsync: async (n: string) => services[n] ?? null,
        context: { getService: (n: string) => services[n] ?? null },
    };
}

/** A data engine that knows one live key (owned by `KEY_OWNER`) and records every insert. */
function engine() {
    const keyHash = hashApiKey(KEY);
    const inserted: Array<{ object: string; row: Record<string, unknown> }> = [];
    const ql = {
        find: vi.fn(async (object: string, q: any) => (
            object === 'sys_api_key' && q?.where?.key === keyHash
                ? [{ id: 'key_existing', key: keyHash, user_id: KEY_OWNER, revoked: false, scopes: '[]' }]
                // The key's owner exists: an API key authenticates only as an owner who exists.
                : object === 'sys_user' && q?.where?.id === KEY_OWNER
                    ? [{ id: KEY_OWNER }]
                    : []
        )),
        insert: vi.fn(async (object: string, row: Record<string, unknown>) => {
            inserted.push({ object, row });
            return { id: `key_${inserted.length}` };
        }),
        getObjects: vi.fn().mockReturnValue({}),
        registry: {
            getObject: vi.fn().mockReturnValue(null),
            getRegisteredTypes: vi.fn().mockReturnValue([]),
        },
    };
    return { ql, inserted };
}

/** An auth service whose session read answers `SESSION_USER` whenever a cookie is sent. */
function authService() {
    const getSession = vi.fn(async ({ headers }: { headers: Headers }) => {
        if (!headers.get('cookie')) return null;
        return { user: { id: SESSION_USER }, session: { id: 'sess_1', userId: SESSION_USER } };
    });
    return { isAuthGateActive: () => false, getApi: async () => ({ getSession }) };
}

function harness() {
    const { ql, inserted } = engine();
    const dispatcher = new HttpDispatcher(
        kernelWith({ objectql: ql, auth: authService() }),
        undefined,
        { enforceProjectMembership: false },
    );
    (dispatcher as any).domainDeps.logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };
    return { dispatcher, ql, inserted };
}

const request = (method: string, headers: Record<string, string>) => new Request(`${ORIGIN}/api/v1/keys`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    ...(method === 'GET' || method === 'HEAD' ? {} : { body: JSON.stringify({ name: 'k' }) }),
});

async function mint(headers: Record<string, string>, method = 'POST') {
    const h = harness();
    const ctx: HttpProtocolContext = { request: request(method, headers) };
    const result: any = await h.dispatcher.dispatch(method, '/keys', { name: 'k' }, {}, ctx);
    return { ...h, result, ctx };
}

describe('POST /keys — minting requires an interactive session (through dispatch)', () => {
    it('a session-admitted caller mints: 201, one row pinned to the session user', async () => {
        const { result, inserted, ctx } = await mint({ cookie: 'session=live' });
        expect(ctx.admission?.credential).toBe('session');
        expect(result.response?.status).toBe(201);
        expect(typeof result.response?.body?.data?.key).toBe('string');
        expect(inserted).toHaveLength(1);
        expect(inserted[0].object).toBe('sys_api_key');
        expect(inserted[0].row.user_id).toBe(SESSION_USER);
    });

    it.each([
        ['x-api-key', { 'x-api-key': KEY }],
        ['Authorization: ApiKey', { authorization: `ApiKey ${KEY}` }],
        ['Authorization: Bearer', { authorization: `Bearer ${KEY}` }],
    ])('an API-key-admitted caller (%s) is refused 403 PERMISSION_DENIED, nothing written', async (_label, headers) => {
        const { result, inserted, ctx } = await mint(headers);
        // The principal WAS resolved, by the key: this is the authorization
        // refusal, not the anonymous floor.
        expect(ctx.executionContext?.userId).toBe(KEY_OWNER);
        expect(ctx.admission?.credential).toBe('api_key');
        expect(result.response?.status).toBe(403);
        expect(result.response?.body?.success).toBe(false);
        expect(result.response?.body?.error?.code).toBe('PERMISSION_DENIED');
        expect(result.response?.body?.error?.httpStatus).toBe(403);
        expect(inserted).toHaveLength(0);
    });

    it('a session cookie beside the key does not lift the refusal', async () => {
        const { result, inserted, ctx } = await mint({ 'x-api-key': KEY, cookie: 'session=live' });
        expect(ctx.admission?.credential).toBe('api_key');
        expect(result.response?.status).toBe(403);
        expect(result.response?.body?.error?.code).toBe('PERMISSION_DENIED');
        expect(inserted).toHaveLength(0);
    });

    it.each(['GET', 'PUT', 'PATCH', 'DELETE'])('domain-wide: an API-key-admitted %s answers the same 403, not the 405', async (method) => {
        const { result, inserted } = await mint({ 'x-api-key': KEY }, method);
        expect(result.response?.status).toBe(403);
        expect(result.response?.body?.error?.code).toBe('PERMISSION_DENIED');
        expect(inserted).toHaveLength(0);
    });

    it('control: a session-admitted wrong verb still answers 405', async () => {
        const { result } = await mint({ cookie: 'session=live' }, 'GET');
        expect(result.response?.status).toBe(405);
        expect(result.response?.body?.error?.code).toBe('METHOD_NOT_ALLOWED');
    });

    it('control: an anonymous caller still answers 401 UNAUTHENTICATED', async () => {
        const { result, inserted } = await mint({});
        expect(result.response?.status).toBe(401);
        expect(result.response?.body?.error?.code).toBe('UNAUTHENTICATED');
        expect(inserted).toHaveLength(0);
    });
});

describe('POST /keys — the handler judges the recorded admission (handleKeys)', () => {
    const signedIn = { userId: 'u1', isSystem: false, positions: [], permissions: [] };

    function direct(admission: HttpProtocolContext['admission']) {
        const { ql, inserted } = engine();
        const services: Record<string, unknown> = { objectql: ql };
        const resolved: string[] = [];
        const kernel: any = {
            getService: (n: string) => { resolved.push(n); return services[n]; },
            getServiceAsync: async (n: string) => { resolved.push(n); return services[n]; },
        };
        let bodyReads = 0;
        const body = deferRequestBody({ get body() { bodyReads += 1; return { name: 'k' }; } });
        const ctx: HttpProtocolContext = {
            request: { headers: {} },
            executionContext: signedIn as any,
            ...(admission ? { admission } : {}),
        };
        const dispatcher = new HttpDispatcher(kernel);
        return {
            // Lookups made while CONSTRUCTING the dispatcher are not the
            // handler's; only the ones `handleKeys` makes are counted.
            run: () => { resolved.length = 0; return dispatcher.handleKeys('POST', body, ctx); },
            inserted,
            resolved,
            bodyReads: () => bodyReads,
        };
    }

    it('no admission recorded: refused 403 PERMISSION_DENIED, body unread, no service resolved', async () => {
        const d = direct(undefined);
        const res: any = await d.run();
        expect(res.response?.status).toBe(403);
        expect(res.response?.body?.error?.code).toBe('PERMISSION_DENIED');
        expect(d.bodyReads()).toBe(0);
        expect(d.resolved).toEqual([]);
        expect(d.inserted).toHaveLength(0);
    });

    it('an api_key admission: refused 403 PERMISSION_DENIED, body unread, no service resolved', async () => {
        const d = direct({ credential: 'api_key', authGate: undefined });
        const res: any = await d.run();
        expect(res.response?.status).toBe(403);
        expect(res.response?.body?.error?.code).toBe('PERMISSION_DENIED');
        expect(d.bodyReads()).toBe(0);
        expect(d.resolved).toEqual([]);
        expect(d.inserted).toHaveLength(0);
    });

    it('control: a session admission mints (201)', async () => {
        const d = direct({ credential: 'session', authGate: undefined });
        const res: any = await d.run();
        expect(res.response?.status).toBe(201);
        expect(d.bodyReads()).toBe(1);
        expect(d.inserted).toHaveLength(1);
    });
});

describe('POST /keys — the admitting session is asked again once the row is written', () => {
    /** What the session store answers for the cookie this suite sends, and what the double was asked, in order. */
    interface Store { user: string | null; readThrows: boolean; updateThrows: boolean; events: string[] }

    /** A data engine that keeps the rows it is given, answers equality `where`s, and applies by-id updates. */
    function storedEngine(store: Store, duringInsert: () => void) {
        const rows: Array<Record<string, any>> = [];
        const ql = {
            find: vi.fn(async (object: string, q: any) => {
                if (object === 'sys_user') return [{ id: q?.where?.id }];
                if (object !== 'sys_api_key') return [];
                const where = q?.where ?? {};
                return rows.filter((r) => Object.entries(where).every(([k, v]) => {
                    if (k.startsWith('$')) throw new Error(`stored engine double: unsupported operator ${k}`);
                    return r[k] === v;
                })).map((r) => ({ ...r }));
            }),
            insert: vi.fn(async (object: string, row: Record<string, unknown>) => {
                store.events.push(`insert:${object}`);
                const stored = { id: `key_${rows.length + 1}`, scopes: '[]', ...row };
                rows.push(stored);
                duringInsert();
                return { id: stored.id };
            }),
            update: vi.fn(async (object: string, data: Record<string, unknown>, options?: unknown) => {
                assertEngineUpdateDispatch(data, options as never);
                store.events.push(`update:${object}`);
                if (store.updateThrows) throw new Error('write refused');
                const row = rows.find((r) => r.id === data.id);
                if (row) Object.assign(row, data);
                return row ?? null;
            }),
            getObjects: vi.fn().mockReturnValue({}),
            registry: {
                getObject: vi.fn().mockReturnValue(null),
                getRegisteredTypes: vi.fn().mockReturnValue([]),
            },
        };
        return { ql, rows };
    }

    function storedHarness(duringInsert: (store: Store) => void = () => {}) {
        const store: Store = { user: SESSION_USER, readThrows: false, updateThrows: false, events: [] };
        const { ql, rows } = storedEngine(store, () => duringInsert(store));
        const getSession = vi.fn(async ({ headers }: { headers: Headers }) => {
            store.events.push('session-read');
            if (!headers.get('cookie')) return null;
            if (store.readThrows) throw new Error('session store unreachable');
            return store.user ? { user: { id: store.user }, session: { id: 'sess_1', userId: store.user } } : null;
        });
        const dispatcher = new HttpDispatcher(
            kernelWith({ objectql: ql, auth: { isAuthGateActive: () => false, getApi: async () => ({ getSession }) } }),
            undefined,
            { enforceProjectMembership: false },
        );
        (dispatcher as any).domainDeps.logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };
        const send = async (method: string, path: string, headers: Record<string, string>) => {
            const ctx: HttpProtocolContext = { request: request(method, headers) };
            const result: any = await dispatcher.dispatch(method, path, { name: 'k' }, {}, ctx).catch((err: unknown) => ({ thrown: err }));
            return { result, ctx };
        };
        return { store, rows, getSession, send };
    }

    async function mintThenPresent(duringInsert: (store: Store) => void) {
        const h = storedHarness(duringInsert);
        generatedKeys.length = 0;
        const minted = await h.send('POST', '/keys', { cookie: 'session=live' });
        return { ...h, minted, raw: generatedKeys[0] };
    }

    it('a session that ends while the row is written: 401, no key returned, the row ends revoked and its secret does not authenticate', async () => {
        const { minted, rows, raw, send } = await mintThenPresent((store) => { store.user = null; });
        // The request's own context still names the caller: the answer is the store's.
        expect(minted.ctx.admission?.credential).toBe('session');
        expect(minted.ctx.executionContext?.userId).toBe(SESSION_USER);
        expect(minted.result.response?.status).toBe(401);
        expect(minted.result.response?.body?.error?.code).toBe('UNAUTHENTICATED');
        expect(minted.result.response?.body?.data).toBeUndefined();
        expect(JSON.stringify(minted.result.response?.body)).not.toContain(raw);
        expect(rows).toHaveLength(1);
        expect(rows[0].revoked).toBe(true);

        const presented = await send('GET', '/keys', { 'x-api-key': raw });
        expect(isApiKeyLifecycleRefusalError(presented.result.thrown)).toBe(true);
        expect(presented.ctx.executionContext?.userId).toBeUndefined();
    });

    it('a session that now resolves to another user: 401, no key returned, the row ends revoked', async () => {
        const { minted, rows, raw } = await mintThenPresent((store) => { store.user = 'u_someone_else'; });
        expect(minted.result.response?.status).toBe(401);
        expect(minted.result.response?.body?.error?.code).toBe('UNAUTHENTICATED');
        expect(JSON.stringify(minted.result.response?.body)).not.toContain(raw);
        expect(rows[0].revoked).toBe(true);
    });

    it('a session read that throws after the insert: 503 outage, no key returned, the row ends revoked', async () => {
        const { minted, rows } = await mintThenPresent((store) => { store.readThrows = true; });
        const thrown = minted.result.thrown;
        expect(isAuthzStoreUnavailableError(thrown)).toBe(true);
        expect((thrown as { status?: number }).status).toBe(503);
        expect(minted.result.response).toBeUndefined();
        expect(rows[0].revoked).toBe(true);
    });

    it('a revocation that cannot be written: 500, no key returned', async () => {
        const { minted, raw } = await mintThenPresent((store) => { store.user = null; store.updateThrows = true; });
        expect(minted.result.response?.status).toBe(500);
        expect(minted.result.response?.body?.data).toBeUndefined();
        expect(JSON.stringify(minted.result.response?.body)).not.toContain(raw);
    });

    it('control: a session still live gets its key, which authenticates; the store is read again after the insert', async () => {
        const { minted, rows, raw, store, send, getSession } = await mintThenPresent(() => {});
        expect(minted.result.response?.status).toBe(201);
        expect(minted.result.response?.body?.data?.key).toBe(raw);
        expect(rows[0].revoked).toBe(false);
        // One read at admission, one through the auth service's own read after the insert.
        expect(store.events).toEqual(['session-read', 'insert:sys_api_key', 'session-read']);
        // The second asks for the row itself, and renews no cookie session.
        expect(getSession.mock.lastCall?.[0]).toMatchObject({ query: { disableCookieCache: true } });

        const presented = await send('GET', '/keys', { 'x-api-key': raw });
        expect(presented.ctx.admission?.credential).toBe('api_key');
        expect(presented.ctx.executionContext?.userId).toBe(SESSION_USER);
    });
});
