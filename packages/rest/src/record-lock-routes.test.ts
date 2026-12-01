// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D9, #37770] The data family's two lock doors —
 * `GET /data/:object/:id/lock` and `POST /data/:object/locks`.
 *
 * What the doors owe, each pinned below:
 *
 * - the answer is the data protocol's `getRecordLock` / `getRecordLocks`,
 *   asked with the caller's object, ids and context, relayed in the shared
 *   envelope and parsed against the ledgered response schema;
 * - only `locked`, `lockSource` and `lockReason` are served, whatever else the
 *   producer hands back;
 * - one record the caller cannot read, or that does not exist, answers the
 *   by-id read's own localized `404 RECORD_NOT_FOUND` (and says it varies by
 *   language); in a page that entry answers `locked: null`;
 * - a page over 200 ids, an empty one, a malformed body or an unknown body key
 *   is refused whole with a 400, and the protocol is never asked;
 * - no protocol method, or an engine without the read → a loud 501, never
 *   "unlocked";
 * - a CLOSED, empty query-parameter set on both doors.
 *
 * The engine half (every combination, the readability anchors, the approvals
 * producer) is `@objectstack/plugin-approvals`
 * `record-lock-one-read-37770.integration.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
import { RecordLockSchema, GetRecordLocksResponseSchema } from '@objectstack/spec/api';
import { RestServer } from './rest-server.js';
import { RECORD_LOCK_PARAMS, RECORD_LOCKS_PARAMS, readDataRecordLocksBody } from './record-lock-routes.js';
import { unknownQueryParamMessage } from './query-allowlist.js';
import { objectNotFoundError } from '@objectstack/core';
// Paid at collection, not inside a case's clock (check:test-source-alias):
// the source under test loads it dynamically.
import '@objectstack/objectql';

const TASK = {
    name: 'task',
    label: 'Task',
    fields: { id: { name: 'id', type: 'text', label: 'ID' }, title: { name: 'title', type: 'text', label: 'Title' } },
};
const CTX = { userId: 'u1', permissions: ['member_default'] };
const CLOSED = { locked: true, lockSource: 'master', lockReason: 'closed_state' } as const;
const HELD = { locked: true, lockSource: 'record', lockReason: 'approval' } as const;

function mockServer() {
    const noop = () => { /* routes are driven directly, never through the adapter */ };
    return {
        get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop,
        listen: async () => { /* never started */ },
        close: async () => { /* never started */ },
    };
}

function mockRes() {
    const res: any = {
        statusCode: 200,
        headers: {} as Record<string, unknown>,
        header: vi.fn(function (this: any, name: string, value: unknown) { this.headers[name] = value; return this; }),
        setHeader: vi.fn(function (this: any) { return this; }),
        json: vi.fn(function (this: any, body: any) { this._body = body; return this; }),
        status: vi.fn(function (this: any, code: number) { this.statusCode = code; return this; }),
    };
    return res;
}

function boot(methods: { getRecordLock?: (...a: any[]) => any; getRecordLocks?: (...a: any[]) => any } = {}) {
    const protocol: any = {
        getDiscovery: vi.fn().mockResolvedValue({
            version: 'v0', routes: { data: '', metadata: '', ui: '', auth: '/auth' },
        }),
        getMetaTypes: vi.fn().mockResolvedValue([]),
        getMetaItems: vi.fn().mockResolvedValue({ items: [TASK] }),
        getMetaItem: vi.fn().mockResolvedValue({ type: 'object', name: 'task', item: TASK }),
        ...(methods.getRecordLock ? { getRecordLock: vi.fn(methods.getRecordLock) } : {}),
        ...(methods.getRecordLocks ? { getRecordLocks: vi.fn(methods.getRecordLocks) } : {}),
    };
    const rest = new RestServer(mockServer() as any, protocol as any, { api: { requireAuth: false } } as any);
    (rest as any).resolveExecCtx = async () => CTX;
    rest.registerRoutes();
    const routes = (rest as any).getRoutes();
    const one = routes.find((r: any) => r.method === 'GET' && r.path === '/api/v1/data/:object/:id/lock');
    const page = routes.find((r: any) => r.method === 'POST' && r.path === '/api/v1/data/:object/locks');
    const run = async (route: any, req: Record<string, unknown>) => {
        if (!route) throw new Error('route not registered');
        const res = mockRes();
        await route.handler({ headers: {}, query: {}, body: {}, ...req } as any, res);
        return { status: res.statusCode, body: res.json.mock.calls.at(-1)?.[0], headers: res.headers };
    };
    return {
        protocol,
        getOne: (query: Record<string, unknown> = {}, params = { object: 'task', id: 'r1' }) =>
            run(one, { method: 'GET', params, query }),
        postPage: (body: unknown, query: Record<string, unknown> = {}) =>
            run(page, { method: 'POST', params: { object: 'task' }, query, body }),
    };
}

describe('[ADR-0162 D9] GET /data/:object/:id/lock', () => {
    it("relays the protocol's answer for the caller, parsed against RecordLockSchema", async () => {
        for (const lock of [CLOSED, HELD, { locked: false }]) {
            const { getOne, protocol } = boot({ getRecordLock: async () => lock });
            const answer = await getOne();
            expect(answer).toEqual({ status: 200, body: { success: true, data: lock }, headers: {} });
            expect(RecordLockSchema.parse(answer.body.data)).toEqual(lock);
            expect(protocol.getRecordLock).toHaveBeenCalledWith({ object: 'task', id: 'r1', context: CTX });
        }
    });

    it('serves the three members alone, whatever else the producer hands back', async () => {
        const { getOne } = boot({
            getRecordLock: async () => ({ ...HELD, requestId: 'req_1', field: 'stage', value: 'done' }),
        });
        expect((await getOne()).body.data).toEqual(HELD);
    });

    it("answers an unreadable or missing record with the by-id read's localized 404", async () => {
        const answer = await boot({ getRecordLock: async () => null }).getOne();
        expect(answer.status).toBe(404);
        expect(answer.body?.error?.code ?? answer.body?.code).toBe('RECORD_NOT_FOUND');
        expect(answer.headers.Vary).toBeDefined();
    });

    it('relays the protocol\'s refusals: an unknown object, a caller with no read', async () => {
        const unknown = await boot({ getRecordLock: async () => { throw objectNotFoundError('nope'); } }).getOne();
        expect(unknown.status).toBe(404);
        const denied = await boot({
            getRecordLock: async () => { throw Object.assign(new Error('[Security] Access denied'), { code: 'PERMISSION_DENIED', status: 403 }); },
        }).getOne();
        expect(denied.status).toBe(403);
    });

    it('answers a loud 501 when the protocol or its engine has no read, never "unlocked"', async () => {
        for (const methods of [{}, { getRecordLock: async () => undefined }]) {
            const answer = await boot(methods).getOne();
            expect(answer.status).toBe(501);
            expect(answer.body?.error?.code).toBe('NOT_IMPLEMENTED');
        }
    });

    it('takes no query parameter: a name is a located 400 and the protocol is never asked', async () => {
        expect(RECORD_LOCK_PARAMS).toEqual([]);
        const { getOne, protocol } = boot({ getRecordLock: async () => HELD });
        const answer = await getOne({ fields: 'stage' });
        expect(answer.status).toBe(400);
        expect(answer.body?.error?.message).toBe(unknownQueryParamMessage(['fields'], []));
        expect(protocol.getRecordLock).not.toHaveBeenCalled();
    });
});

describe('[ADR-0162 D9] POST /data/:object/locks', () => {
    it('answers entry by entry in order, null for an unreadable or missing record, parsed against the schema', async () => {
        const { postPage, protocol } = boot({ getRecordLocks: async () => [CLOSED, null, { locked: false }, HELD] });
        const answer = await postPage({ recordIds: ['a', 'hidden', 'b', 'c'] });
        const data = {
            records: [
                { recordId: 'a', ...CLOSED },
                { recordId: 'hidden', locked: null },
                { recordId: 'b', locked: false },
                { recordId: 'c', ...HELD },
            ],
        };
        expect(answer).toEqual({ status: 200, body: { success: true, data }, headers: {} });
        expect(GetRecordLocksResponseSchema.parse(answer.body.data)).toEqual(data);
        expect(protocol.getRecordLocks).toHaveBeenCalledWith({ object: 'task', recordIds: ['a', 'hidden', 'b', 'c'], context: CTX });
    });

    it('refuses a page over 200 ids, an empty one, a malformed body or an unknown key whole, before the protocol', async () => {
        const { postPage, protocol } = boot({ getRecordLocks: async () => [] });
        const ids = (n: number) => Array.from({ length: n }, (_, i) => `id_${i}`);
        for (const body of [{ recordIds: ids(201) }, { recordIds: [] }, { recordIds: ['a', ''] }, { recordIds: 'a' }, [], null, { recordIds: ['a'], limit: 5 }]) {
            const answer = await postPage(body);
            expect(answer.status, JSON.stringify(body)?.slice(0, 40)).toBe(400);
            expect(answer.body?.error?.code).toBe('VALIDATION_ERROR');
        }
        expect(protocol.getRecordLocks).not.toHaveBeenCalled();
        expect('recordIds' in readDataRecordLocksBody({ recordIds: ids(200) })).toBe(true);
    });

    it('answers a loud 501 when the protocol or its engine has no read', async () => {
        for (const methods of [{}, { getRecordLocks: async () => undefined }]) {
            const answer = await boot(methods).postPage({ recordIds: ['a'] });
            expect(answer.status).toBe(501);
            expect(answer.body?.error?.code).toBe('NOT_IMPLEMENTED');
        }
    });

    it('takes no query parameter', async () => {
        expect(RECORD_LOCKS_PARAMS).toEqual([]);
        const { postPage, protocol } = boot({ getRecordLocks: async () => [HELD] });
        const answer = await postPage({ recordIds: ['a'] }, { expand: 'x' });
        expect(answer.status).toBe(400);
        expect(protocol.getRecordLocks).not.toHaveBeenCalled();
    });
});
