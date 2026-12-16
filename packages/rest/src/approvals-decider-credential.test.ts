// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0165 D6] The REST approve and reject routes tell the approvals service
 * which credential admitted the decider: the context they hand `decide()`
 * carries `APPROVAL_DECIDER_CREDENTIAL` — `'session'` or `'api_key'`, from
 * the credential the shared request resolver told this server
 * (`__admittedBy`), never from the request body. A context that says neither
 * is handed on unmarked.
 */

import { describe, it, expect, vi } from 'vitest';
import { APPROVAL_DECIDER_CREDENTIAL } from '@objectstack/spec/contracts';
// `.js` on purpose — NodeNext resolution requires the extension (#7248).
import { RestServer } from './rest-server.js';
// The rest server's routes load `@objectstack/objectql` lazily, inside a
// handler; paying that load here, at collection, keeps it out of the first
// case's `testTimeout` window (check:test-source-alias).
import '@objectstack/objectql';

const REQ = '/api/v1/approvals/requests/:id';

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

/** Boot a RestServer with a real approvals service stub wired (per #7527's harness). */
function boot(approvals: Record<string, any>, context: Record<string, unknown>) {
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
    (rest as any).resolveExecCtx = async () => context;
    rest.registerRoutes();
    return rest;
}

async function drive(rest: any, method: string, path: string, body: any = {}) {
    const found = rest.getRoutes().find((r: any) => r.method === method && r.path === path);
    if (!found) throw new Error(`route not registered: ${method} ${path}`);
    const res = mockRes();
    await found.handler(
        { method, path, params: { id: 'req_1' }, query: {}, headers: {}, body } as any,
        res,
    );
    return { status: res.statusCode, body: res.json.mock.calls.at(-1)?.[0] };
}

describe('[ADR-0165 D6] the decision routes name the credential that admitted the decider', () => {
    for (const decision of ['approve', 'reject'] as const) {
        for (const admittedBy of ['session', 'api_key'] as const) {
            it(`${decision}: a caller admitted by ${admittedBy} reaches decide() marked ${admittedBy}`, async () => {
                const decide = vi.fn().mockResolvedValue({ finalized: true });
                const rest = boot({ decide }, { userId: 'u1', positions: [], permissions: [], __admittedBy: admittedBy });
                const answer = await drive(rest, 'POST', `${REQ}/${decision}`, { comment: 'ok' });
                expect(answer.status).toBe(200);
                expect(decide).toHaveBeenCalledTimes(1);
                const context = decide.mock.calls[0][2];
                expect(context[APPROVAL_DECIDER_CREDENTIAL]).toBe(admittedBy);
                expect(context.userId).toBe('u1');
            });
        }
    }

    it('a context the resolver said nothing about is handed on unmarked', async () => {
        const decide = vi.fn().mockResolvedValue({ finalized: true });
        const rest = boot({ decide }, { userId: 'u1', positions: [], permissions: [] });
        await drive(rest, 'POST', `${REQ}/approve`);
        expect(APPROVAL_DECIDER_CREDENTIAL in decide.mock.calls[0][2]).toBe(false);
    });

    it('a body cannot name a credential: the mark is the server\'s symbol key, and a string key is no mark', async () => {
        const decide = vi.fn().mockResolvedValue({ finalized: true });
        const rest = boot({ decide }, { userId: 'u1', positions: [], permissions: [], __admittedBy: 'api_key' });
        await drive(rest, 'POST', `${REQ}/approve`, { deciderCredential: 'session', [String(APPROVAL_DECIDER_CREDENTIAL)]: 'session' });
        expect(decide.mock.calls[0][2][APPROVAL_DECIDER_CREDENTIAL]).toBe('api_key');
    });
});

describe('[ADR-0165 D6] the send-back (revise) route marks its context as the decision routes do', () => {
    for (const admittedBy of ['session', 'api_key'] as const) {
        it(`a sender admitted by ${admittedBy} reaches sendBack() marked ${admittedBy}`, async () => {
            const sendBack = vi.fn().mockResolvedValue({ resumed: true });
            const rest = boot({ sendBack }, { userId: 'u1', positions: [], permissions: [], __admittedBy: admittedBy });
            const answer = await drive(rest, 'POST', `${REQ}/revise`, { comment: 'redo' });
            expect(answer.status).toBe(200);
            const context = sendBack.mock.calls[0][2];
            expect(context[APPROVAL_DECIDER_CREDENTIAL]).toBe(admittedBy);
            expect(context.userId).toBe('u1');
        });
    }

    it('unmarked when the resolver said nothing, and a body naming `chainEndedBy` or a credential changes nothing', async () => {
        const sendBack = vi.fn().mockResolvedValue({ resumed: true });
        const rest = boot({ sendBack }, { userId: 'u1', positions: [], permissions: [] });
        await drive(rest, 'POST', `${REQ}/revise`, { chainEndedBy: 'session', deciderCredential: 'session' });
        const [, input, context] = sendBack.mock.calls[0];
        expect(APPROVAL_DECIDER_CREDENTIAL in context).toBe(false);
        expect(Object.keys(input).sort()).toEqual(['actorId', 'comment']);
    });

    it('CONTROL: the resubmit route is not a decision door and stays unmarked', async () => {
        const resubmit = vi.fn().mockResolvedValue({ resumed: true });
        const rest = boot({ resubmit }, { userId: 'u1', positions: [], permissions: [], __admittedBy: 'session' });
        await drive(rest, 'POST', `${REQ}/resubmit`);
        expect(APPROVAL_DECIDER_CREDENTIAL in resubmit.mock.calls[0][2]).toBe(false);
    });
});
