// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48394] `GET /data/:object/:id/history` — what the door decides. Who may
 * read which entry is the audit plugin's (`record-history.ts`), composed with
 * the real security service in `packages/qa/dogfood/test/record-history.dogfood.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
import { RECORD_HISTORY_DEFAULT_LIMIT, RECORD_HISTORY_MAX_LIMIT, RecordHistoryResponseSchema } from '@objectstack/spec/api';
import { recordNotFoundError } from '@objectstack/core';
import { RestServer } from './rest-server.js';
// Paid at collection, not inside a case's clock (check:test-source-alias):
// the source under test loads it dynamically.
import '@objectstack/objectql';

const CTX = { userId: 'u1' };
const PAGE = {
    entries: [{
        id: 'a1', at: '2026-01-01T00:00:00.000Z', action: 'update', actor: { id: 'u2', name: 'Ann' },
        changes: [{ field: 'status', from: 'open', to: 'won' }],
    }],
    nextCursor: null,
    complete: true,
};

function boot(opts: { enable?: object; answer?: unknown; audit?: unknown; context?: unknown; getData?: () => Promise<unknown>; requireAuth?: boolean } = {}) {
    const item = { name: 'task', label: 'Task', enable: opts.enable ?? { trackHistory: true }, fields: {} };
    const protocol: any = {
        getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '', ui: '', auth: '/auth' } }),
        getMetaTypes: vi.fn().mockResolvedValue([]),
        getMetaItems: vi.fn().mockResolvedValue({ items: [item] }),
        getMetaItem: vi.fn().mockResolvedValue({ type: 'object', name: 'task', item }),
        getData: vi.fn(opts.getData ?? (async () => ({ object: 'task', id: 'r1', record: { id: 'r1' } }))),
    };
    const noop = () => { /* driven directly */ };
    const http = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
    const rest = new RestServer(http as any, protocol, { api: { requireAuth: opts.requireAuth ?? false } } as any);
    const readRecordHistory = vi.fn(async () => opts.answer ?? { kind: 'history', history: PAGE });
    (rest as any).resolveExecCtx = async () => ('context' in opts ? opts.context : CTX);
    (rest as any).resolveAuditService = async () => ('audit' in opts ? opts.audit : { readRecordHistory });
    rest.registerRoutes();
    const route = (rest as any).getRoutes().find((r: any) => r.method === 'GET' && r.path === '/api/v1/data/:object/:id/history');
    const get = async (query: Record<string, unknown> = {}) => {
        const res: any = { statusCode: 200, header() { return this; }, setHeader() { return this; }, status(c: number) { this.statusCode = c; return this; }, json(b: unknown) { this.body = b; return this; } };
        await route.handler({ method: 'GET', headers: {}, body: {}, params: { object: 'task', id: 'r1' }, query }, res);
        return { status: res.statusCode as number, body: res.body, text: JSON.stringify(res.body) };
    };
    return { get, protocol, readRecordHistory };
}

describe('[#48394] GET /data/:object/:id/history', () => {
    it('reads the record as the caller, then relays the page in the envelope', async () => {
        const { get, protocol, readRecordHistory } = boot();
        const answer = await get({ limit: '20', cursor: 'abc' });
        expect(answer.status).toBe(200);
        expect(RecordHistoryResponseSchema.parse(answer.body.data)).toEqual(PAGE);
        expect(protocol.getData).toHaveBeenCalledWith({ object: 'task', id: 'r1', context: CTX });
        expect(readRecordHistory).toHaveBeenCalledWith({ object: 'task', id: 'r1', limit: 20, cursor: 'abc', context: CTX });
        await get();
        expect(readRecordHistory).toHaveBeenLastCalledWith({ object: 'task', id: 'r1', limit: RECORD_HISTORY_DEFAULT_LIMIT, context: CTX });
    });

    it("answers a record the caller cannot read with that read's own 404, and never asks for its history", async () => {
        const { get, readRecordHistory } = boot({ getData: async () => { throw recordNotFoundError('task', 'r1', CTX as any); } });
        const answer = await get();
        expect(answer.status).toBe(404);
        expect(answer.text).toContain('RECORD_NOT_FOUND');
        expect(readRecordHistory).not.toHaveBeenCalled();
        expect((await boot({ answer: { kind: 'no_record' } }).get()).status).toBe(404);
    });

    it('is the history operation: 405 without trackHistory, and for an object the read does not offer', async () => {
        for (const host of [boot({ enable: { apiMethods: ['get'], trackHistory: false } }), boot({ enable: { apiMethods: ['list'], trackHistory: true } }), boot({ answer: { kind: 'not_offered' } })]) {
            const answer = await host.get();
            expect(answer.status).toBe(405);
            expect(answer.text).toContain('OBJECT_API_METHOD_NOT_ALLOWED');
        }
    });

    it('refuses a parameter it does not read, a bad limit and a bad cursor before reading anything', async () => {
        const { get, protocol } = boot();
        for (const query of [
            { record_id: 'r2' }, { object_name: 'x' }, { filter: '{}' }, { select: 'ip_address' },
            { limit: '0' }, { limit: String(RECORD_HISTORY_MAX_LIMIT + 1) }, { limit: '1.5' }, { limit: ['1', '2'] },
            { cursor: '' }, { cursor: 'x'.repeat(600) },
        ]) expect((await get(query)).status, JSON.stringify(query)).toBe(400);
        expect(protocol.getData).not.toHaveBeenCalled();
        expect((await boot({ answer: { kind: 'invalid_cursor' } }).get({ cursor: 'abc' })).status).toBe(400);
    });

    it('refuses a caller with no activity read, an anonymous one, and a deployment with no ledger', async () => {
        expect((await boot({ answer: { kind: 'forbidden' } }).get()).status).toBe(403);
        expect((await boot({ requireAuth: true, context: undefined }).get()).status).toBe(401);
        for (const audit of [undefined, {}]) expect((await boot({ audit }).get()).status).toBe(501);
    });
});
