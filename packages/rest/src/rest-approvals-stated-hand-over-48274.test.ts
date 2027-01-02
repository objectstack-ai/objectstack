// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `POST /approvals/requests/:id/reassign` hands the service what the caller
 * states about the hand-over it means (`handOver`, `seenApprovers`), and
 * answers a hand-over that no longer fits the request `409 INVALID_STATE` with
 * the sentence for the person. The rule itself is the approvals plugin's.
 */

import { describe, it, expect, vi } from 'vitest';
// Loaded at module top, so no case pays the first load inside its own time limit.
import '@objectstack/objectql';
// `.js` on purpose — NodeNext resolution requires the extension (#7248).
import { RestServer } from './rest-server.js';

function mockServer() {
    return {
        get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(),
        use: vi.fn(),
        listen: vi.fn().mockResolvedValue(undefined),
        close: vi.fn().mockResolvedValue(undefined),
    };
}

function mockRes() {
    const res: any = {
        statusCode: 200,
        json: vi.fn(function (this: any, body: any) { this._body = body; return this; }),
        send: vi.fn(function (this: any) { return this; }),
        setHeader: vi.fn(function (this: any) { return this; }),
        status: vi.fn(function (this: any, code: number) { this.statusCode = code; return this; }),
    };
    return res;
}

function boot(approvals: Record<string, any>, userId: string) {
    const protocol: any = {
        getDiscovery: vi.fn().mockResolvedValue({
            version: 'v0', routes: { data: '', metadata: '', ui: '', auth: '/auth' },
        }),
        getMetaTypes: vi.fn().mockResolvedValue([]),
        getMetaItems: vi.fn().mockResolvedValue({ items: [] }),
        findData: vi.fn().mockResolvedValue({ records: [] }),
    };
    const rest = new RestServer(
        mockServer() as any,
        protocol as any,
        { api: { requireAuth: false } } as any,
        undefined, // kernelManager
        undefined, // envRegistry
        undefined, // defaultEnvironmentIdProvider
        undefined, // authServiceProvider
        undefined, // objectQLProvider
        undefined, // emailServiceProvider
        undefined, // sharingServiceProvider
        undefined, // reportsServiceProvider
        async () => approvals, // approvalsServiceProvider
    );
    (rest as any).resolveExecCtx = async () => ({ userId });
    rest.registerRoutes();
    return rest;
}

async function reassign(approvals: Record<string, any>, body: Record<string, unknown>) {
    const path = '/api/v1/approvals/requests/:id/reassign';
    const found: any = boot(approvals, 'u_admin').getRoutes().find((r: any) => r.method === 'POST' && r.path === path);
    const res = mockRes();
    await found.handler({ method: 'POST', path, params: { id: 'req_1' }, query: {}, headers: {}, body } as any, res);
    return { status: res.statusCode, body: res.json.mock.calls.at(-1)?.[0] };
}

describe('POST /approvals/requests/:id/reassign carries the stated hand-over (#48274)', () => {
    it('passes the two keys on, and a body without them states nothing', async () => {
        const svc = { reassign: vi.fn(async (..._call: any[]) => ({ request: { id: 'req_1' } })) };
        const said = { to: 'u_eve', handOver: 'whole_request', seenApprovers: ['u_ann'] };
        expect((await reassign(svc, said)).status).toBe(200);
        expect(svc.reassign.mock.calls[0]![1]).toMatchObject({ actorId: 'u_admin', ...said });
        await reassign(svc, { to: 'u_eve' });
        expect(svc.reassign.mock.calls[1]![1].handOver).toBeUndefined();
        expect(svc.reassign.mock.calls[1]![1].seenApprovers).toBeUndefined();
    });

    it('answers a stale hand-over 409 with the sentence for the person', async () => {
        const svc = {
            reassign: vi.fn(async () => {
                throw Object.assign(new Error('INVALID_STATE: the approvers changed'), { userMessage: 'Reload it.' });
            }),
        };
        const answer = await reassign(svc, { to: 'u_eve', handOver: 'own_place' });
        expect(answer.status).toBe(409);
        expect(JSON.stringify(answer.body)).toContain('INVALID_STATE');
        expect(JSON.stringify(answer.body)).toContain('Reload it.');
    });
});
