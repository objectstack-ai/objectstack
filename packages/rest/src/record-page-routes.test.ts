// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#27627] `POST /data/:object/:id/page` — the record page payload.
 *
 * What the route owes, each pinned below:
 *
 * - every part is the call the read it replaces makes, asked as the same
 *   caller: the record is `getData` as `GET /data/:object/:id` asks it, a
 *   related list is `findData` on the child with the parent condition AND the
 *   list's declared filter, its declared order and `count`, the projection is
 *   `getRecordFieldAccess`, a verdict is `explain` with the record id, the
 *   approval part is `listRequests` + `getRecordLock`;
 * - the answer parses against `RecordPageResponseSchema` (the route ledger's
 *   `responseSchema` names it);
 * - a record refusal is the whole request's answer, and no part is asked;
 * - a part whose read refuses carries the refusal and the others answer; a
 *   related list the caller may not read carries neither a count nor rows;
 * - an entry that is not a relationship of the child pointing at this object
 *   is a located 400 before anything is read;
 * - the body is strict, and the query-parameter set is closed and empty;
 * - [#28470] a related list's `expand` is its read's own `$expand`, and each
 *   stream part — the discussion (the thread, then its reactions), the
 *   activity and the attachments — is the `findData` the console's own read of
 *   it makes, behind that object's exposure gate, refused on its own;
 * - [#28737] the timeline part is a count of each source the body names, by
 *   that source's own read as the caller, summed as the spec's timeline table
 *   spells it.
 * - [#30343] one action written to both the activity and the ledger is one
 *   entry of that count: every update steps aside, and a create (a delete) as
 *   often as both sources hold one.
 *
 * The end-to-end half, under row-level and field-level security as a member who
 * is not an admin, is `record-page.dogfood.test.ts`.
 */

import { afterEach, describe, it, expect, vi } from 'vitest';
import { RECORD_TIMELINE_FOLDED_ACTIVITY_TYPES, RECORD_TIMELINE_UNDRAWN_ACTIVITY_TYPES, RecordPageResponseSchema } from '@objectstack/spec/api';
import {
    DATA_DEFAULT_PAGE_SIZE_ENV,
    DATA_QUERY_ROW_BUDGET_ENV,
    assertQueryReadRows,
    planQueryReadWindow,
    resolveQueryReadLimits,
} from '@objectstack/types';
import { RestServer } from './rest-server.js';
// The server reaches `@objectstack/objectql` only through a dynamic import inside a
// handler; paid here at module scope so the first load lands during collection,
// not inside a clocked window (`pnpm check:test-source-alias`).
import '@objectstack/objectql';
import { PerfTiming, runWithPerfTiming } from '@objectstack/observability';
import { REACTION_READ_CHUNK_SIZE, RECORD_PAGE_PARAMS, RECORD_PAGE_TIMING, setReactionReadChunkSizeForTests } from './record-page-routes.js';
import { unknownQueryParamMessage } from './query-allowlist.js';

const ACCOUNT = {
    name: 'account',
    label: 'Account',
    fields: { id: { name: 'id', type: 'text' }, name: { name: 'name', type: 'text' } },
};
const NOTE = {
    name: 'note',
    label: 'Note',
    fields: {
        id: { name: 'id', type: 'text' },
        title: { name: 'title', type: 'text' },
        account: { name: 'account', type: 'lookup', reference: 'account' },
        watchers: { name: 'watchers', type: 'lookup', reference: 'account', multiple: true },
        owner: { name: 'owner', type: 'lookup', reference: 'user' },
    },
};
const HIDDEN = {
    name: 'hidden',
    label: 'Hidden',
    enable: { apiEnabled: false },
    fields: { account: { name: 'account', type: 'lookup', reference: 'account' } },
};
const systemObject = (name: string) => ({ name, label: name, fields: { id: { name: 'id', type: 'text' } } });
const ITEMS: Record<string, any> = {
    account: ACCOUNT,
    note: NOTE,
    hidden: HIDDEN,
    sys_comment: systemObject('sys_comment'),
    sys_comment_reaction: systemObject('sys_comment_reaction'),
    sys_activity: systemObject('sys_activity'),
    sys_attachment: systemObject('sys_attachment'),
};

const CTX = { userId: 'u1', permissions: ['member_default'] };
const RECORD = { id: 'a1', name: 'Acme' };
const ACCESS = { object: 'account', recordId: 'a1', readable: ['id', 'name'], editable: ['name'], writable: true };
const DECISION = (operation: string) => ({
    allowed: true,
    object: 'account',
    operation,
    principal: { userId: 'u1', positions: [], permissionSets: ['member_default'] },
    layers: [],
    record: { recordId: 'a1', visible: true, decidedBy: 'rls' },
});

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
        header: vi.fn(function (this: any) { return this; }),
        setHeader: vi.fn(function (this: any) { return this; }),
        json: vi.fn(function (this: any, body: any) { this._body = body; return this; }),
        status: vi.fn(function (this: any, code: number) { this.statusCode = code; return this; }),
    };
    return res;
}

interface BootOpts {
    items?: Record<string, any>;
    getData?: (req: any) => Promise<unknown>;
    findData?: (req: any) => Promise<unknown>;
    security?: unknown;
    approvals?: unknown;
    context?: unknown;
}

function boot(opts: BootOpts = {}) {
    const getData = vi.fn(opts.getData ?? (async () => ({ object: 'account', id: 'a1', record: RECORD })));
    const findData = vi.fn(opts.findData ?? (async (req: any) => ({
        object: req.object,
        records: [{ id: `${req.object}-1` }],
        total: 7,
    })));
    const protocol: any = {
        getDiscovery: vi.fn().mockResolvedValue({
            version: 'v0', routes: { data: '', metadata: '', ui: '', auth: '/auth' },
        }),
        getMetaTypes: vi.fn().mockResolvedValue([]),
        getMetaItems: vi.fn().mockResolvedValue({ items: Object.values(opts.items ?? ITEMS) }),
        getMetaItem: vi.fn(async ({ name }: any) => {
            const items = opts.items ?? ITEMS;
            return items[name] ? { type: 'object', name, item: items[name] } : null;
        }),
        getData,
        findData,
    };
    const rest = new RestServer(mockServer() as any, protocol as any, { api: { requireAuth: false } } as any);
    (rest as any).resolveExecCtx = async () => ('context' in opts ? opts.context : CTX);
    (rest as any).resolveSecurityService = async () => opts.security;
    (rest as any).approvalsServiceProvider = opts.approvals === undefined ? undefined : async () => opts.approvals;
    const apiGate = vi.spyOn(rest as any, 'enforceApiAccess');
    rest.registerRoutes();
    const route = (rest as any).getRoutes().find(
        (r: any) => r.method === 'POST' && r.path === '/api/v1/data/:object/:id/page',
    );
    const call = async (body: unknown = {}, query: Record<string, unknown> = {}, params = { object: 'account', id: 'a1' }) => {
        if (!route) throw new Error('route not registered: POST /api/v1/data/:object/:id/page');
        const res = mockRes();
        await route.handler({ method: 'POST', params, query, headers: {}, body } as any, res);
        return { status: res.statusCode, body: res.json.mock.calls.at(-1)?.[0] };
    };
    return { getData, findData, call, apiGate, rest };
}

const recordNotFound = () => Object.assign(new Error('Record a1 not found in account'), {
    code: 'RECORD_NOT_FOUND', status: 404, object: 'account',
});
const permissionDenied = () => Object.assign(new Error('[Security] Access denied: read on note'), {
    code: 'PERMISSION_DENIED', status: 403,
});

describe('[#46763] the readBasis part: what lets the caller read the record', () => {
    it('is the security service\'s answer for the caller, asked once and only when the body asks', async () => {
        for (const basis of ['own', 'approval_step'] as const) {
            const getRecordReadBasis = vi.fn().mockResolvedValue(basis);
            const { call } = boot({ security: { getRecordReadBasis } });
            expect((await call({})).body.data).not.toHaveProperty('readBasis');
            expect((await call({ readBasis: false })).body.data).not.toHaveProperty('readBasis');
            expect(getRecordReadBasis).not.toHaveBeenCalled();
            const answer = await call({ readBasis: true });
            expect(RecordPageResponseSchema.parse(answer.body.data).readBasis).toBe(basis);
            expect(getRecordReadBasis.mock.calls).toEqual([['account', 'a1', CTX]]);
        }
    });

    it('is a refusal, never a guess, where the service has no answer or fails, and the record is still answered', async () => {
        for (const [security, code, status] of [
            [undefined, 'NOT_IMPLEMENTED', 501],
            [{}, 'NOT_IMPLEMENTED', 501],
            [{ getRecordReadBasis: vi.fn().mockRejectedValue(permissionDenied()) }, 'PERMISSION_DENIED', 403],
        ] as const) {
            const answer = await boot({ security }).call({ readBasis: true });
            expect(answer.status).toBe(200);
            const data = RecordPageResponseSchema.parse(answer.body.data);
            expect(data.record).toEqual(RECORD);
            expect(data.readBasis).toMatchObject({ error: { code, status } });
        }
    });
});

describe('[#27627] POST /data/:object/:id/page', () => {
    it('asks the object-exposure gate as GET /data/:object/:id does, with the caller\'s context (#27692)', async () => {
        const { call, apiGate } = boot();
        expect((await call({})).status).toBe(200);
        expect(apiGate).toHaveBeenCalledTimes(1);
        const [, , , environmentId, operation, context] = apiGate.mock.calls[0];
        expect([environmentId, operation, context]).toEqual([undefined, 'get', CTX]);
    });

    it("answers every part with the call the read it replaces makes, as the caller, in the schema's shape", async () => {
        const getRecordFieldAccess = vi.fn().mockResolvedValue(ACCESS);
        const explain = vi.fn(async (req: any) => DECISION(req.operation));
        const pending = { id: 'ar1', status: 'pending', object: 'account', record_id: 'a1' };
        const approvals = {
            listRequests: vi.fn().mockResolvedValue([pending, { id: 'ar0', status: 'approved' }]),
            getRequest: vi.fn().mockResolvedValue({ id: 'ar1', approvers: ['u2'] }),
            getRecordLock: vi.fn().mockResolvedValue({ locked: true }),
        };
        const { call, getData, findData } = boot({ security: { getRecordFieldAccess, explain }, approvals });
        const answer = await call({
            expand: ['owner'],
            related: [
                { object: 'note', field: 'account', top: 3 },
                { object: 'note', field: 'account', filter: { title: 'x' }, top: 0 },
                { object: 'note', field: 'watchers', top: 1, sort: [{ field: 'title', order: 'desc' }] },
            ],
            fieldAccess: true,
            explain: ['update', 'delete'],
            approvals: true,
        });
        expect(answer.status).toBe(200);
        expect(answer.body.success).toBe(true);
        const data = RecordPageResponseSchema.parse(answer.body.data);

        // The record, as `GET /data/:object/:id?expand=` reads it.
        expect(getData).toHaveBeenCalledWith({ object: 'account', id: 'a1', expand: ['owner'], context: CTX });
        expect(data.record).toEqual(RECORD);

        // Each related list: the parent condition (to the field's arity), AND
        // the declared scope, with `count` — as `GET /data/note` reads it.
        expect(findData.mock.calls.map(([req]) => req)).toEqual([
            { object: 'note', query: { object: 'note', where: { account: 'a1' }, limit: 3, count: true }, context: CTX },
            { object: 'note', query: { object: 'note', where: { $and: [{ account: 'a1' }, { title: 'x' }] }, limit: 0, count: true }, context: CTX },
            { object: 'note', query: { object: 'note', where: { watchers: { $contains: 'a1' } }, limit: 1, count: true, orderBy: [{ field: 'title', order: 'desc' }] }, context: CTX },
        ]);
        expect(data.related.map((r) => ('total' in r ? [r.field, r.total, r.records] : [r.field, r.error]))).toEqual([
            ['account', 7, [{ id: 'note-1' }]],
            ['account', 7, [{ id: 'note-1' }]],
            ['watchers', 7, [{ id: 'note-1' }]],
        ]);

        expect(getRecordFieldAccess).toHaveBeenCalledWith('account', 'a1', CTX);
        expect(data.fieldAccess).toEqual(ACCESS);
        expect(explain.mock.calls).toEqual([
            [{ object: 'account', operation: 'update', recordId: 'a1' }, CTX],
            [{ object: 'account', operation: 'delete', recordId: 'a1' }, CTX],
        ]);
        expect(data.explain).toEqual({ update: DECISION('update'), delete: DECISION('delete') });

        expect(approvals.listRequests).toHaveBeenCalledWith({ object: 'account', recordId: 'a1' }, CTX);
        expect(approvals.getRequest).toHaveBeenCalledWith('ar1', CTX);
        expect(approvals.getRecordLock).toHaveBeenCalledWith('account', 'a1', CTX);
        expect(data.approvals).toEqual({
            requests: [{ ...pending, id: 'ar1', approvers: ['u2'] }, { id: 'ar0', status: 'approved' }],
            lock: { locked: true },
        });
    });

    it('asks only for the parts the body names', async () => {
        const security = { getRecordFieldAccess: vi.fn(), explain: vi.fn() };
        const approvals = { listRequests: vi.fn(), getRecordLock: vi.fn() };
        const { call, findData } = boot({ security, approvals });
        const answer = await call({});
        expect(answer.status).toBe(200);
        expect(answer.body.data).toEqual({ object: 'account', id: 'a1', record: RECORD, related: [] });
        expect(findData).not.toHaveBeenCalled();
        expect(security.getRecordFieldAccess).not.toHaveBeenCalled();
        expect(security.explain).not.toHaveBeenCalled();
        expect(approvals.listRequests).not.toHaveBeenCalled();
    });

    it('a record the read path refuses answers that refusal whole, and no part is asked', async () => {
        const security = { getRecordFieldAccess: vi.fn(), explain: vi.fn() };
        const { call, findData } = boot({ getData: async () => { throw recordNotFound(); }, security });
        const answer = await call({ related: [{ object: 'note', field: 'account', top: 3 }], fieldAccess: true, explain: ['update'] });
        expect(answer.status).toBe(404);
        expect(answer.body?.error?.code ?? answer.body?.code).toBe('RECORD_NOT_FOUND');
        expect(findData).not.toHaveBeenCalled();
        expect(security.getRecordFieldAccess).not.toHaveBeenCalled();
        expect(security.explain).not.toHaveBeenCalled();
    });

    it('a related list whose read refuses carries the refusal and neither a count nor rows; the other parts answer', async () => {
        const { call } = boot({
            findData: async () => { throw permissionDenied(); },
            security: { getRecordFieldAccess: vi.fn().mockResolvedValue(ACCESS) },
        });
        const answer = await call({ related: [{ object: 'note', field: 'account', top: 3 }], fieldAccess: true });
        expect(answer.status).toBe(200);
        const data = RecordPageResponseSchema.parse(answer.body.data);
        expect(data.related[0]).toEqual({
            object: 'note', field: 'account',
            error: { code: 'PERMISSION_DENIED', status: 403, message: expect.any(String) },
        });
        expect(data.fieldAccess).toEqual(ACCESS);
    });

    it('a related list on an object the API does not expose is refused as its list read is, and never read', async () => {
        const { call, findData } = boot();
        const answer = await call({ related: [{ object: 'hidden', field: 'account', top: 3 }] });
        expect(answer.status).toBe(200);
        const [list] = RecordPageResponseSchema.parse(answer.body.data).related;
        expect(list).not.toHaveProperty('total');
        expect(list).not.toHaveProperty('records');
        expect('error' in list ? list.error : undefined).toMatchObject({ code: 'OBJECT_API_DISABLED', status: 404 });
        expect(findData).not.toHaveBeenCalled();
    });

    it('a field projection, verdict or approval read that refuses carries its refusal in its part', async () => {
        const { call } = boot({
            security: {
                getRecordFieldAccess: vi.fn().mockResolvedValue(null),
                explain: vi.fn(async () => { throw permissionDenied(); }),
            },
            approvals: { listRequests: vi.fn(async () => { throw permissionDenied(); }) },
        });
        const answer = await call({ fieldAccess: true, explain: ['transfer'], approvals: true });
        expect(answer.status).toBe(200);
        const data = RecordPageResponseSchema.parse(answer.body.data);
        expect(data.fieldAccess).toMatchObject({ error: { code: 'RECORD_NOT_FOUND', status: 404 } });
        expect(data.explain?.transfer).toMatchObject({ error: { code: 'PERMISSION_DENIED', status: 403 } });
        expect(data.approvals).toMatchObject({ error: { code: 'PERMISSION_DENIED', status: 403 } });
    });

    it('no service answers a loud 501 part for the projection and the verdicts, and no approvals as an empty part', async () => {
        const answer = await boot({ security: {} }).call({ fieldAccess: true, explain: ['update'], approvals: true });
        expect(answer.status).toBe(200);
        const data = RecordPageResponseSchema.parse(answer.body.data);
        expect(data.fieldAccess).toMatchObject({ error: { code: 'NOT_IMPLEMENTED', status: 501 } });
        expect(data.explain?.update).toMatchObject({ error: { code: 'NOT_IMPLEMENTED', status: 501 } });
        expect(data.approvals).toEqual({ requests: [], lock: null });
    });

    it('a caller without a user id (a system context) gets no verdict, as the explain route refuses them', async () => {
        const explain = vi.fn();
        const answer = await boot({ security: { explain }, context: { isSystem: true, permissions: [] } }).call({ explain: ['update'] });
        expect(answer.status).toBe(200);
        expect(answer.body.data.explain.update).toMatchObject({ error: { code: 'UNAUTHORIZED', status: 401 } });
        expect(explain).not.toHaveBeenCalled();
    });

    describe('[#41787] the explain part asks its operations together, and answers verdicts when asked to', () => {
        const FULL = (operation: string, rules: unknown[] = []) => ({
            ...DECISION(operation),
            layers: [
                { layer: 'object_crud', verdict: 'allow', detail: 'granted by member_default' },
                { layer: 'sharing', verdict: 'allow', detail: 'shared', record: { outcome: 'admitted', rules } },
            ],
            readFilter: { owner: 'u1' },
        });

        it('every operation is on the wire before any answers: the part takes the slowest, not the sum', async () => {
            const asked: string[] = [];
            const release: Array<() => void> = [];
            const explain = vi.fn((req: any) => {
                asked.push(req.operation);
                return new Promise((resolve) => { release.push(() => resolve(DECISION(req.operation))); });
            });
            const pending = boot({ security: { explain } }).call({ explain: ['update', 'delete', 'transfer'] });
            // Resolve nothing until all three are asked: a serial loop would
            // stop at the first and never ask the others.
            await vi.waitFor(() => expect(asked).toEqual(['update', 'delete', 'transfer']));
            release.reverse().forEach((go) => go());
            const answer = await pending;
            expect(answer.status).toBe(200);
            const data = RecordPageResponseSchema.parse(answer.body.data);
            expect(data.explain).toEqual({ update: DECISION('update'), delete: DECISION('delete'), transfer: DECISION('transfer') });
        });

        it('one operation\'s refusal is its own key; the others answer', async () => {
            const explain = vi.fn(async (req: any) => {
                if (req.operation === 'delete') throw permissionDenied();
                return DECISION(req.operation);
            });
            const answer = await boot({ security: { explain } }).call({ explain: ['update', 'delete'] });
            const data = RecordPageResponseSchema.parse(answer.body.data);
            expect(data.explain?.update).toEqual(DECISION('update'));
            expect(data.explain?.delete).toMatchObject({ error: { code: 'PERMISSION_DENIED', status: 403 } });
        });

        it('explainForm verdict answers the bottom line and the record verdict alone, in the schema\'s shape', async () => {
            const explain = vi.fn(async (req: any) => FULL(req.operation));
            const answer = await boot({ security: { explain } }).call({ explain: ['update', 'delete'], explainForm: 'verdict' });
            expect(answer.status).toBe(200);
            const data = RecordPageResponseSchema.parse(answer.body.data);
            expect(explain.mock.calls.map(([req]) => req)).toEqual([
                { object: 'account', operation: 'update', recordId: 'a1' },
                { object: 'account', operation: 'delete', recordId: 'a1' },
            ]);
            const verdict = (operation: string) => ({
                allowed: true,
                object: 'account',
                operation,
                record: { recordId: 'a1', visible: true, decidedBy: 'rls' },
            });
            expect(answer.body.data.explain).toEqual({ update: verdict('update'), delete: verdict('delete') });
            expect(data.explain).toEqual({ update: verdict('update'), delete: verdict('delete') });
        });

        it('a transfer verdict carries whether the trace reports a queue claim, and only an admitting one', async () => {
            const claim = (effect: string) => [{ kind: 'queue_claim', name: 'support', effect }];
            for (const [rules, queueClaim] of [
                [claim('admits'), true],
                [claim('neutral'), false],
                [[{ kind: 'queue_membership', name: 'support', effect: 'admits' }], false],
                [[], false],
            ] as const) {
                const explain = vi.fn(async (req: any) => FULL(req.operation, [...rules]));
                const answer = await boot({ security: { explain } }).call({ explain: ['transfer', 'update'], explainForm: 'verdict' });
                const data = RecordPageResponseSchema.parse(answer.body.data);
                expect(data.explain?.transfer, JSON.stringify(rules)).toMatchObject({ operation: 'transfer', queueClaim });
                expect(data.explain?.update).not.toHaveProperty('queueClaim');
            }
        });

        it('a refusal under the verdict form is the same refusal, and the whole form is the default', async () => {
            const explain = vi.fn(async (req: any) => {
                if (req.operation === 'delete') throw permissionDenied();
                return FULL(req.operation);
            });
            const { call } = boot({ security: { explain } });
            const verdicts = await call({ explain: ['delete'], explainForm: 'verdict' });
            expect(verdicts.body.data.explain.delete).toMatchObject({ error: { code: 'PERMISSION_DENIED', status: 403 } });
            for (const body of [{ explain: ['update'] }, { explain: ['update'], explainForm: 'decision' }]) {
                const answer = await call(body);
                expect(answer.body.data.explain.update, JSON.stringify(body)).toEqual(FULL('update'));
            }
        });
    });

    describe('[#42434] a service that explains several operations in one call is asked once for them', () => {
        const fulfilled = (value: unknown) => ({ status: 'fulfilled' as const, value });

        it('one explainOperations call answers every operation, each under its own key, and explain is not asked', async () => {
            const explain = vi.fn();
            const explainOperations = vi.fn(async (req: any) => req.operations.map((op: string) => fulfilled(DECISION(op))));
            const answer = await boot({ security: { explain, explainOperations } }).call({ explain: ['update', 'delete', 'update', 'transfer'] });
            expect(answer.status).toBe(200);
            expect(explainOperations.mock.calls.map(([req]) => req)).toEqual([
                { object: 'account', operations: ['update', 'delete', 'transfer'], recordId: 'a1' },
            ]);
            expect(explain).not.toHaveBeenCalled();
            const data = RecordPageResponseSchema.parse(answer.body.data);
            expect(data.explain).toEqual({ update: DECISION('update'), delete: DECISION('delete'), transfer: DECISION('transfer') });
        });

        it('an operation refused inside the call is its own refusal; a refusal of the call is every operation\'s', async () => {
            const oneRefused = vi.fn(async (req: any) => req.operations.map((op: string) =>
                op === 'delete' ? { status: 'rejected', reason: permissionDenied() } : fulfilled(DECISION(op))));
            let data = RecordPageResponseSchema.parse(
                (await boot({ security: { explain: vi.fn(), explainOperations: oneRefused } }).call({ explain: ['update', 'delete'] })).body.data);
            expect(data.explain?.update).toEqual(DECISION('update'));
            expect(data.explain?.delete).toMatchObject({ error: { code: 'PERMISSION_DENIED', status: 403 } });

            const allRefused = vi.fn(async () => { throw permissionDenied(); });
            const answer = await boot({ security: { explain: vi.fn(), explainOperations: allRefused } }).call({ explain: ['update', 'delete'], approvals: true });
            expect(answer.status).toBe(200);
            data = RecordPageResponseSchema.parse(answer.body.data);
            expect(data.explain?.update).toMatchObject({ error: { code: 'PERMISSION_DENIED', status: 403 } });
            expect(data.explain?.delete).toMatchObject({ error: { code: 'PERMISSION_DENIED', status: 403 } });
        });

        it('the verdict form reads each settled decision as the singular answer\'s verdict', async () => {
            const FULL = (operation: string) => ({
                ...DECISION(operation),
                layers: [{ layer: 'sharing', verdict: 'allow', detail: 'shared', record: { outcome: 'admitted', rules: [{ kind: 'queue_claim', name: 'support', effect: 'admits' }] } }],
            });
            const together = await boot({
                security: { explainOperations: vi.fn(async (req: any) => req.operations.map((op: string) => fulfilled(FULL(op)))) },
            }).call({ explain: ['transfer', 'update'], explainForm: 'verdict' });
            const oneByOne = await boot({
                security: { explain: vi.fn(async (req: any) => FULL(req.operation)) },
            }).call({ explain: ['transfer', 'update'], explainForm: 'verdict' });
            expect(together.body.data.explain).toEqual(oneByOne.body.data.explain);
            expect(together.body.data.explain.transfer).toMatchObject({ queueClaim: true });
        });

        it('one operation, a service without the member, or a caller with no user id keeps the per-operation path', async () => {
            const explainOperations = vi.fn();
            const explain = vi.fn(async (req: any) => DECISION(req.operation));
            const single = await boot({ security: { explain, explainOperations } }).call({ explain: ['update'] });
            expect(single.body.data.explain).toEqual({ update: DECISION('update') });
            const system = await boot({ security: { explain, explainOperations }, context: { isSystem: true, permissions: [] } }).call({ explain: ['update', 'delete'] });
            expect(system.body.data.explain.update).toMatchObject({ error: { code: 'UNAUTHORIZED', status: 401 } });
            expect(explainOperations).not.toHaveBeenCalled();
            explain.mockClear();
            const without = await boot({ security: { explain } }).call({ explain: ['update', 'delete'] });
            expect(without.body.data.explain).toEqual({ update: DECISION('update'), delete: DECISION('delete') });
            expect(explain).toHaveBeenCalledTimes(2);
        });

        it('a service that leaves an operation unanswered is asked that one on its own', async () => {
            const explainOperations = vi.fn(async () => [fulfilled(DECISION('update'))]);
            const explain = vi.fn(async (req: any) => DECISION(req.operation));
            const answer = await boot({ security: { explain, explainOperations } }).call({ explain: ['update', 'delete'] });
            expect(answer.body.data.explain).toEqual({ update: DECISION('update'), delete: DECISION('delete') });
            expect(explain.mock.calls.map(([req]: any) => req.operation)).toEqual(['delete']);
        });
    });

    it('an entry that is not a relationship of the child to this object is a located 400 before anything is read', async () => {
        const { call, getData, findData } = boot();
        for (const field of ['title', 'owner', 'nope']) {
            const answer = await call({ related: [{ object: 'note', field: 'account', top: 1 }, { object: 'note', field, top: 1 }] });
            expect(answer.status, field).toBe(400);
            expect(answer.body.error.code).toBe('VALIDATION_FAILED');
            expect(answer.body.error.details.fields).toEqual([expect.objectContaining({ field: 'related.1.field', code: 'invalid_relationship' })]);
        }
        expect(getData).not.toHaveBeenCalled();
        expect(findData).not.toHaveBeenCalled();
    });

    describe('[#29946] a user field relates its child to sys_user, as the row query follows it', () => {
        const SYS_USER = { name: 'sys_user', label: 'User', fields: { id: { name: 'id', type: 'text' } } };
        const TASK = {
            name: 'task',
            label: 'Task',
            fields: {
                id: { name: 'id', type: 'text' },
                // A bare `Field.user` as a raw registration spells it: no carrier.
                owner: { name: 'owner', type: 'user' },
                // ...and as the spec's parse materializes it.
                assignee: { name: 'assignee', type: 'user', reference: 'sys_user' },
                reviewers: { name: 'reviewers', type: 'user', multiple: true },
                parent: { name: 'parent', type: 'tree', reference: 'task' },
                account: { name: 'account', type: 'lookup', reference: 'account' },
            },
        };
        const items = { ...ITEMS, sys_user: SYS_USER, task: TASK };

        it('a related list on sys_user keyed by a user field answers 200 with its rows (duly#185)', async () => {
            const { call, findData } = boot({ items });
            const answer = await call(
                { related: [{ object: 'task', field: 'owner', top: 5 }, { object: 'task', field: 'assignee', top: 5 }, { object: 'task', field: 'reviewers', top: 5 }] },
                {},
                { object: 'sys_user', id: 'u9' },
            );
            expect(answer.status).toBe(200);
            const data = RecordPageResponseSchema.parse(answer.body.data);
            expect(data.related).toEqual([
                expect.objectContaining({ object: 'task', field: 'owner', total: 7, records: [{ id: 'task-1' }] }),
                expect.objectContaining({ object: 'task', field: 'assignee', total: 7 }),
                expect.objectContaining({ object: 'task', field: 'reviewers', total: 7 }),
            ]);
            expect(findData.mock.calls.map(([req]: any) => req.query.where)).toEqual([
                { owner: 'u9' },
                { assignee: 'u9' },
                { reviewers: { $contains: 'u9' } },
            ]);
        });

        it('a user field on a page that is not sys_user is still a located 400, naming the kinds it accepts', async () => {
            const { call, getData, findData } = boot({ items });
            const answer = await call({ related: [{ object: 'task', field: 'owner', top: 1 }] });
            expect(answer.status).toBe(400);
            expect(answer.body.error.details.fields).toEqual([{
                field: 'related.0.field',
                code: 'invalid_relationship',
                message: "'owner' on 'task' is not a lookup, master-detail, user or tree field that references 'account'.",
            }]);
            expect(getData).not.toHaveBeenCalled();
            expect(findData).not.toHaveBeenCalled();
        });

        it('a lookup keeps relating only to its own reference, and a tree to its own object', async () => {
            const { call } = boot({ items });
            expect((await call({ related: [{ object: 'task', field: 'account', top: 1 }] })).status).toBe(200);
            expect((await call({ related: [{ object: 'task', field: 'account', top: 1 }] }, {}, { object: 'sys_user', id: 'u9' })).status).toBe(400);
            expect((await call({ related: [{ object: 'task', field: 'parent', top: 1 }] }, {}, { object: 'task', id: 't1' })).status).toBe(200);
            expect((await call({ related: [{ object: 'task', field: 'parent', top: 1 }] })).status).toBe(400);
        });

        it('an unreadable reference carrier is not a relationship: the located 400, not a thrown 500', async () => {
            const odd = { ...TASK, fields: { ...TASK.fields, bad: { name: 'bad', type: 'lookup', reference: { object: 'account' } } } };
            const answer = await boot({ items: { ...items, task: odd } }).call({ related: [{ object: 'task', field: 'bad', top: 1 }] });
            expect(answer.status).toBe(400);
            expect(answer.body.error.details.fields).toEqual([expect.objectContaining({ code: 'invalid_relationship' })]);
        });
    });

    it('a declared filter the list read refuses is a located 400 before anything is read', async () => {
        const { call, getData, findData } = boot();
        const answer = await call({ related: [{ object: 'note', field: 'account', top: 1, filter: { title: { $in: 'x' } } }] });
        expect(answer.status).toBe(400);
        expect(answer.body.error.code).toBe('VALIDATION_FAILED');
        expect(answer.body.error.details.fields).toEqual([expect.objectContaining({ field: 'related.0.filter', code: 'invalid_filter' })]);
        expect(getData).not.toHaveBeenCalled();
        expect(findData).not.toHaveBeenCalled();
    });

    it('the body is strict: an unknown key or an out-of-range top is a 400 and nothing is read', async () => {
        const { call, getData } = boot();
        for (const body of [
            { relatedLists: [] },
            { related: [{ object: 'note', field: 'account', top: 3, extra: 1 }] },
            { related: [{ object: 'note', field: 'account', top: 51 }] },
            { related: [{ object: 'note', field: 'account', top: 3, sort: [{ field: 'title', order: 'up' }] }] },
            { explain: ['read'] },
            { explain: ['update'], explainForm: 'summary' },
        ]) {
            const answer = await call(body);
            expect(answer.status, JSON.stringify(body)).toBe(400);
            expect(answer.body.error.code).toBe('VALIDATION_FAILED');
        }
        expect(getData).not.toHaveBeenCalled();
    });

    it('takes no query parameter: a name is a located 400 and nothing is read', async () => {
        expect(RECORD_PAGE_PARAMS).toEqual([]);
        const { call, getData } = boot();
        const answer = await call({}, { top: '3' });
        expect(answer.status).toBe(400);
        expect(answer.body?.error?.code).toBe('VALIDATION_ERROR');
        expect(answer.body?.error?.message).toBe(unknownQueryParamMessage(['top'], []));
        expect(getData).not.toHaveBeenCalled();
    });
});

const objectNotFound = (name: string) => Object.assign(new Error(`Object '${name}' not found`), {
    code: 'OBJECT_NOT_FOUND', status: 404,
});

describe('[#28470] the record\'s streams and the related rows\' names ride in the payload', () => {
    // Answers each stream read with rows of its own object, so a part that
    // carried another read's rows would show.
    const rowsOf = (req: any) => {
        if (req.object === 'sys_comment') return { records: [{ id: 'c1' }, { id: 'c2', parent_id: 'c1' }], total: 2 };
        if (req.object === 'sys_comment_reaction') return { records: [{ id: 'x1', comment_id: 'c1', emoji: '👍', user_id: 'u1' }], total: 1 };
        if (req.object === 'sys_activity') return { records: [{ id: 'act1', type: 'updated' }], total: 9 };
        if (req.object === 'sys_attachment') return { records: [{ id: 'f1', name: 'a.pdf' }], total: 4 };
        return { records: [{ id: `${req.object}-1`, owner: { id: 'user-1', name: 'Una' } }], total: 7 };
    };

    it('answers each stream with the read the console makes for it, as the caller, in the schema\'s shape', async () => {
        const { call, findData } = boot({ findData: async (req) => rowsOf(req) });
        const answer = await call({
            related: [{ object: 'note', field: 'account', top: 3, expand: ['owner'] }],
            discussion: true,
            activity: { top: 200 },
            attachments: { top: 100 },
        });
        expect(answer.status).toBe(200);
        const data = RecordPageResponseSchema.parse(answer.body.data);
        const reads = findData.mock.calls.map(([req]) => req);

        // The related list's read carries its own `$expand` (as the relation
        // map the list read's normalizer lowers `$expand=owner` to), and its
        // rows the resolved references.
        expect(reads).toContainEqual({
            object: 'note',
            query: { object: 'note', where: { account: 'a1' }, limit: 3, count: true, expand: { owner: { object: 'owner' } } },
            context: CTX,
        });
        expect(data.related[0]).toEqual({ object: 'note', field: 'account', total: 7, records: [{ id: 'note-1', owner: { id: 'user-1', name: 'Una' } }] });

        // The discussion: the whole thread (no page size), oldest first (ties
        // by id); then the reactions of exactly those comments, oldest first.
        expect(reads).toContainEqual({
            object: 'sys_comment',
            query: {
                object: 'sys_comment',
                where: { thread_id: 'account:a1' },
                orderBy: [{ field: 'created_at', order: 'asc' }, { field: 'id', order: 'asc' }],
            },
            context: CTX,
        });
        expect(reads).toContainEqual({
            object: 'sys_comment_reaction',
            query: {
                object: 'sys_comment_reaction',
                where: { comment_id: { $in: ['c1', 'c2'] } },
                orderBy: [{ field: 'created_at', order: 'asc' }, { field: 'id', order: 'asc' }],
            },
            context: CTX,
        });
        expect(data.discussion).toEqual({
            comments: [{ id: 'c1' }, { id: 'c2', parent_id: 'c1' }],
            reactions: { records: [{ id: 'x1', comment_id: 'c1', emoji: '👍', user_id: 'u1' }] },
        });

        // The activity: the newest `top` rows with their count, the actor expanded.
        expect(reads).toContainEqual({
            object: 'sys_activity',
            query: {
                object: 'sys_activity',
                where: { object_name: 'account', record_id: 'a1' },
                orderBy: [{ field: 'timestamp', order: 'desc' }],
                limit: 200,
                count: true,
                expand: { actor_id: { object: 'actor_id' } },
            },
            context: CTX,
        });
        expect(data.activity).toEqual({ total: 9, records: [{ id: 'act1', type: 'updated' }] });

        // The attachments: the newest `top` rows with their count, the uploader expanded.
        expect(reads).toContainEqual({
            object: 'sys_attachment',
            query: {
                object: 'sys_attachment',
                where: { parent_object: 'account', parent_id: 'a1' },
                orderBy: [{ field: 'created_at', order: 'desc' }],
                limit: 100,
                count: true,
                expand: { uploaded_by: { object: 'uploaded_by' } },
            },
            context: CTX,
        });
        expect(data.attachments).toEqual({ total: 4, records: [{ id: 'f1', name: 'a.pdf' }] });
        expect(reads).toHaveLength(5);
    });

    it('a thread with no comment asks no reaction read, and answers no reactions', async () => {
        const { call, findData } = boot({ findData: async (req) => (req.object === 'sys_comment' ? { records: [], total: 0 } : rowsOf(req)) });
        const answer = await call({ discussion: true });
        const data = RecordPageResponseSchema.parse(answer.body.data);
        expect(data.discussion).toEqual({ comments: [], reactions: { records: [] } });
        expect(findData.mock.calls.map(([req]) => req.object)).toEqual(['sys_comment']);
    });

    it('a stream whose read refuses carries the refusal alone; the record and the other parts answer', async () => {
        const { call } = boot({
            findData: async (req) => {
                if (req.object === 'sys_activity') throw permissionDenied();
                return rowsOf(req);
            },
        });
        const answer = await call({ related: [{ object: 'note', field: 'account', top: 1 }], discussion: true, activity: { top: 5 }, attachments: { top: 5 } });
        expect(answer.status).toBe(200);
        const data = RecordPageResponseSchema.parse(answer.body.data);
        expect(data.record).toEqual(RECORD);
        expect(data.activity).toEqual({ error: { code: 'PERMISSION_DENIED', status: 403, message: expect.any(String) } });
        expect(data.discussion).toMatchObject({ comments: [{ id: 'c1' }, { id: 'c2', parent_id: 'c1' }] });
        expect(data.attachments).toEqual({ total: 4, records: [{ id: 'f1', name: 'a.pdf' }] });
        expect(data.related[0]).toMatchObject({ total: 7 });
    });

    it('a refused comment read refuses the discussion and asks no reaction read', async () => {
        const { call, findData } = boot({ findData: async () => { throw permissionDenied(); } });
        const data = RecordPageResponseSchema.parse((await call({ discussion: true })).body.data);
        expect(data.discussion).toEqual({ error: { code: 'PERMISSION_DENIED', status: 403, message: expect.any(String) } });
        expect(findData.mock.calls.map(([req]) => req.object)).toEqual(['sys_comment']);
    });

    it('a refused reaction read leaves the comments answered (a deployment without sys_comment_reaction)', async () => {
        const items = { ...ITEMS };
        delete items.sys_comment_reaction;
        const { call } = boot({
            items,
            findData: async (req) => {
                if (req.object === 'sys_comment_reaction') throw objectNotFound('sys_comment_reaction');
                return rowsOf(req);
            },
        });
        const data = RecordPageResponseSchema.parse((await call({ discussion: true })).body.data);
        expect(data.discussion).toEqual({
            comments: [{ id: 'c1' }, { id: 'c2', parent_id: 'c1' }],
            reactions: { error: { code: expect.any(String), status: 404, message: expect.any(String) } },
        });
    });

    it('a stream on an object the API does not expose is refused as its list read is, and never read', async () => {
        const items = {
            ...ITEMS,
            sys_activity: { ...ITEMS.sys_activity, enable: { apiEnabled: false } },
            sys_attachment: { ...ITEMS.sys_attachment, enable: { apiEnabled: false } },
            sys_comment: { ...ITEMS.sys_comment, enable: { apiEnabled: false } },
        };
        const { call, findData } = boot({ items, findData: async (req) => rowsOf(req) });
        const data = RecordPageResponseSchema.parse((await call({ discussion: true, activity: { top: 5 }, attachments: { top: 5 } })).body.data);
        for (const part of [data.discussion, data.activity, data.attachments]) {
            expect(part).toEqual({ error: expect.objectContaining({ code: 'OBJECT_API_DISABLED', status: 404 }) });
        }
        expect(findData).not.toHaveBeenCalled();
    });

    it('the widened body stays strict: a window past its cap, an undeclared key or a non-boolean flag is a 400 and nothing is read', async () => {
        const { call, getData, findData } = boot();
        for (const body of [
            { activity: { top: 201 } },
            { activity: { top: 0 } },
            { activity: { top: 5, sort: 'asc' } },
            { attachments: { top: 101 } },
            { attachments: { top: 5, filter: {} } },
            { discussion: 'yes' },
            { related: [{ object: 'note', field: 'account', top: 3, expand: 'owner' }] },
            { mentions: { top: 50 } },
        ]) {
            const answer = await call(body);
            expect(answer.status, JSON.stringify(body)).toBe(400);
            expect(answer.body.error.code).toBe('VALIDATION_FAILED');
        }
        expect(getData).not.toHaveBeenCalled();
        expect(findData).not.toHaveBeenCalled();
    });
});

describe('[#39271] the discussion is the whole thread on a deployment with a data page size', () => {
    afterEach(() => { vi.unstubAllEnvs(); });

    /**
     * The data door's list read over `tables`, windowed as `findData` windows
     * it: the deployment's limits (`planQueryReadWindow`, from the env), a
     * read with no `limit` given the default page, `hasMore` and `total` from
     * the count, and a read past the row budget refused with the door's own
     * error. Rows are filtered by the two predicates the discussion reads use,
     * and ordered by the read's `orderBy`.
     */
    const pagingDoor = (tables: Record<string, Array<Record<string, any>>>) => async (req: any) => {
        const query = req.query ?? {};
        const read = {
            surface: 'list' as const,
            object: req.object,
            limit: typeof query.limit === 'number' ? query.limit : undefined,
            offset: typeof query.offset === 'number' ? query.offset : undefined,
        };
        const plan = planQueryReadWindow(read, resolveQueryReadLimits());
        const where = query.where ?? {};
        // Field equality and `$in` only: the discussion reads use no other,
        // and a combinator or operator this double does not implement is
        // refused, never answered as a field.
        const matches = (row: Record<string, any>) => Object.entries(where).every(([key, cond]: [string, any]) => {
            if (key.startsWith('$')) throw new Error(`pagingDoor: the combinator '${key}' is not implemented`);
            if (cond && typeof cond === 'object') {
                if (!Array.isArray(cond.$in) || Object.keys(cond).length !== 1) {
                    throw new Error(`pagingDoor: the operator of '${key}' is not implemented`);
                }
                return cond.$in.includes(row[key]);
            }
            return row[key] === cond;
        });
        const all = (tables[req.object] ?? [])
            .filter(matches)
            .sort((a, b) => {
                for (const { field, order } of query.orderBy ?? []) {
                    const diff = String(a[field]).localeCompare(String(b[field]));
                    if (diff !== 0) return order === 'desc' ? -diff : diff;
                }
                return 0;
            });
        const offset = read.offset ?? 0;
        const rows = plan.limit === undefined ? all.slice(offset) : all.slice(offset, offset + plan.limit);
        assertQueryReadRows(read, plan, rows.length);
        return { object: req.object, records: rows, total: all.length, hasMore: offset + rows.length < all.length };
    };

    // Seven comments, two sharing a timestamp (their order is their id), and
    // eight reactions: past the page of 3 on both reads.
    const COMMENTS = [
        { id: 'c1', thread_id: 'account:a1', created_at: '2026-01-01T00:00:01Z' },
        { id: 'c3', thread_id: 'account:a1', created_at: '2026-01-01T00:00:02Z' },
        { id: 'c2', thread_id: 'account:a1', created_at: '2026-01-01T00:00:02Z' },
        { id: 'c4', thread_id: 'account:a1', created_at: '2026-01-01T00:00:03Z' },
        { id: 'c5', thread_id: 'account:a1', created_at: '2026-01-01T00:00:04Z', parent_id: 'c1' },
        { id: 'c6', thread_id: 'account:a1', created_at: '2026-01-01T00:00:05Z' },
        { id: 'c7', thread_id: 'account:a1', created_at: '2026-01-01T00:00:06Z' },
        { id: 'other', thread_id: 'account:a2', created_at: '2026-01-01T00:00:00Z' },
    ];
    const REACTIONS = Array.from({ length: 8 }, (_, i) => ({
        id: `x${i + 1}`,
        comment_id: `c${(i % 7) + 1}`,
        emoji: '👍',
        user_id: 'u1',
        created_at: `2026-01-01T00:01:0${i}Z`,
    }));
    const tables = { sys_comment: COMMENTS, sys_comment_reaction: REACTIONS };
    const threadIds = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7'];

    it('with a page smaller than the thread, the payload carries every comment and every reaction, in order', async () => {
        vi.stubEnv(DATA_DEFAULT_PAGE_SIZE_ENV, '3');
        const { call, findData } = boot({ findData: pagingDoor(tables) });
        const answer = await call({ discussion: true });
        expect(answer.status).toBe(200);
        const data = RecordPageResponseSchema.parse(answer.body.data);
        expect(data.discussion).toEqual({
            comments: COMMENTS.filter((row) => row.thread_id === 'account:a1')
                .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)),
            reactions: { records: REACTIONS },
        });
        expect((data.discussion as any).comments.map((row: any) => row.id)).toEqual(threadIds);
        // The first read names no page (the deployment's default answers it);
        // each later one is the next page of that size where the rows end.
        const windows = findData.mock.calls.map(([req]) => [req.object, req.query.limit, req.query.offset]);
        expect(windows).toEqual([
            ['sys_comment', undefined, undefined],
            ['sys_comment', 3, 3],
            ['sys_comment', 3, 6],
            ['sys_comment_reaction', undefined, undefined],
            ['sys_comment_reaction', 3, 3],
            ['sys_comment_reaction', 3, 6],
        ]);
        expect(findData.mock.calls.at(-1)?.[0].query.where).toEqual({ comment_id: { $in: threadIds } });
    });

    it('a thread that fits the row budget is read whole, its last page cut to end at the budget', async () => {
        vi.stubEnv(DATA_DEFAULT_PAGE_SIZE_ENV, '3');
        vi.stubEnv(DATA_QUERY_ROW_BUDGET_ENV, '8');
        const { call, findData } = boot({ findData: pagingDoor(tables) });
        const data = RecordPageResponseSchema.parse((await call({ discussion: true })).body.data);
        expect((data.discussion as any).comments.map((row: any) => row.id)).toEqual(threadIds);
        expect((data.discussion as any).reactions).toEqual({ records: REACTIONS });
        const reactionWindows = findData.mock.calls
            .filter(([req]) => req.object === 'sys_comment_reaction')
            .map(([req]) => [req.query.limit, req.query.offset]);
        expect(reactionWindows).toEqual([[undefined, undefined], [3, 3], [2, 6]]);
    });

    it('a thread past the row budget is the door\'s refusal, never the rows read so far', async () => {
        vi.stubEnv(DATA_DEFAULT_PAGE_SIZE_ENV, '3');
        vi.stubEnv(DATA_QUERY_ROW_BUDGET_ENV, '6');
        const { call } = boot({ findData: pagingDoor(tables) });
        const answer = await call({ discussion: true });
        expect(answer.status).toBe(200);
        const data = RecordPageResponseSchema.parse(answer.body.data);
        expect(data.discussion).toEqual({
            error: { code: 'QUERY_ROW_BUDGET_EXCEEDED', status: 400, message: expect.any(String) },
        });
    });

    it('reactions past the row budget refuse the reactions alone; the whole thread is answered', async () => {
        vi.stubEnv(DATA_DEFAULT_PAGE_SIZE_ENV, '3');
        vi.stubEnv(DATA_QUERY_ROW_BUDGET_ENV, '7');
        const { call } = boot({ findData: pagingDoor(tables) });
        const data = RecordPageResponseSchema.parse((await call({ discussion: true })).body.data);
        expect((data.discussion as any).comments.map((row: any) => row.id)).toEqual(threadIds);
        expect((data.discussion as any).reactions).toEqual({
            error: { code: 'QUERY_ROW_BUDGET_EXCEEDED', status: 400, message: expect.any(String) },
        });
    });

    describe('[#39297] the reactions are read in id chunks, merged into the one oldest-first order', () => {
        let restoreChunk: (() => void) | undefined;
        afterEach(() => { restoreChunk?.(); restoreChunk = undefined; });

        // Eight reactions on the thread plus one on another thread's comment.
        // With chunks of 3 ids ([c1 c2 c3], [c4 c5 c6], [c7]) x8 rides in the
        // first chunk but sorts after x4 of the second: the same instant, and
        // `x4` before `x8` by id. Chunk by chunk the rows would read x1 x2 x3
        // x8 x4 x5 x6 x7.
        const CHUNKED_REACTIONS = [
            ...Array.from({ length: 7 }, (_, i) => ({
                id: `x${i + 1}`,
                comment_id: `c${i + 1}`,
                emoji: '👍',
                user_id: 'u1',
                created_at: `2026-01-01T00:01:0${i}Z`,
            })),
            { id: 'x8', comment_id: 'c1', emoji: '🎉', user_id: 'u2', created_at: '2026-01-01T00:01:03Z' },
            { id: 'x9', comment_id: 'other', emoji: '👍', user_id: 'u1', created_at: '2026-01-01T00:00:00Z' },
        ];
        const ORDERED = ['x1', 'x2', 'x3', 'x4', 'x8', 'x5', 'x6', 'x7'];
        const chunkedTables = { sys_comment: COMMENTS, sys_comment_reaction: CHUNKED_REACTIONS };
        const reactionReads = (findData: any) => findData.mock.calls
            .filter(([req]: any) => req.object === 'sys_comment_reaction')
            .map(([req]: any) => req.query);

        it.each([
            ['no page size', undefined],
            ['a page of 2, smaller than a chunk\'s rows', '2'],
        ])('with %s, every reaction is answered once, in order, across chunk boundaries', async (_label, page) => {
            restoreChunk = setReactionReadChunkSizeForTests(3);
            if (page) vi.stubEnv(DATA_DEFAULT_PAGE_SIZE_ENV, page);
            const { call, findData } = boot({ findData: pagingDoor(chunkedTables) });
            const data = RecordPageResponseSchema.parse((await call({ discussion: true })).body.data);
            expect((data.discussion as any).comments.map((row: any) => row.id)).toEqual(threadIds);
            expect((data.discussion as any).reactions.records.map((row: any) => row.id)).toEqual(ORDERED);
            // No read binds more ids than a chunk, and the chunks are the
            // thread's ids, each in exactly one chunk.
            const lists = reactionReads(findData).map((query: any) => query.where.comment_id.$in);
            for (const list of lists) expect(list.length).toBeLessThanOrEqual(3);
            expect([...new Set(lists.map((list: string[]) => list.join(',')))]).toEqual(['c1,c2,c3', 'c4,c5,c6', 'c7']);
        });

        it.each([
            // chunk, page size: the budget of 7 (the thread's own length) is
            // past no single chunk's rows, only past all eight together.
            [3, undefined],
            [3, '2'],
            // the second chunk's paging reaches the budget with rows left.
            [4, '2'],
        ])('chunks of %s ids (page %s): reactions past the row budget across chunks are the door\'s refusal', async (chunk, page) => {
            restoreChunk = setReactionReadChunkSizeForTests(chunk);
            if (page) vi.stubEnv(DATA_DEFAULT_PAGE_SIZE_ENV, page);
            vi.stubEnv(DATA_QUERY_ROW_BUDGET_ENV, '7');
            const { call } = boot({ findData: pagingDoor(chunkedTables) });
            const data = RecordPageResponseSchema.parse((await call({ discussion: true })).body.data);
            expect((data.discussion as any).comments.map((row: any) => row.id)).toEqual(threadIds);
            expect((data.discussion as any).reactions).toEqual({
                error: { code: 'QUERY_ROW_BUDGET_EXCEEDED', status: 400, message: expect.any(String) },
            });
        });

        it('reactions that fit the row budget exactly across chunks are answered whole', async () => {
            restoreChunk = setReactionReadChunkSizeForTests(3);
            vi.stubEnv(DATA_DEFAULT_PAGE_SIZE_ENV, '2');
            vi.stubEnv(DATA_QUERY_ROW_BUDGET_ENV, '8');
            const { call } = boot({ findData: pagingDoor(chunkedTables) });
            const data = RecordPageResponseSchema.parse((await call({ discussion: true })).body.data);
            expect((data.discussion as any).reactions.records.map((row: any) => row.id)).toEqual(ORDERED);
        });

        it('the chunk bound is below Oracle\'s 1,000-item IN list and SQL Server\'s 2,100 parameters', () => {
            expect(REACTION_READ_CHUNK_SIZE).toBeGreaterThan(0);
            expect(REACTION_READ_CHUNK_SIZE).toBeLessThan(1000);
        });
    });

    // [#39313] The client's direct read (`readCommentReactionRows` in
    // `@object-ui/app-shell`) reads a thread's reactions in batches of 100
    // comment ids; its twin of this table is the `#39313` describe in
    // `useRecordDiscussion.test.tsx`. Both doors count the budget over the
    // thread's reaction rows together: rows together past it refuse the
    // reactions even when no 100-comment batch is past it alone.
    describe('[#39313] a thread past the client\'s 100-comment reaction batch: the budget bounds its reaction rows together', () => {
        const pad = (n: number) => String(n).padStart(3, '0');
        const THREAD = Array.from({ length: 150 }, (_, i) => ({
            id: `c-${pad(i + 1)}`,
            thread_id: 'account:a1',
            created_at: `2026-01-01T00:${pad(Math.floor((i + 1) / 60)).slice(1)}:${String((i + 1) % 60).padStart(2, '0')}Z`,
        }));
        const reactionsOn = (n: number, count: number) => Array.from({ length: count }, (_, i) => ({
            id: `r-${pad(n)}-${i}`,
            comment_id: `c-${pad(n)}`,
            emoji: '👍',
            user_id: `u-${i}`,
            created_at: `2026-01-02T00:${pad(n).slice(1)}:${String(i).padStart(2, '0')}Z`,
        }));

        // [label, page size, budget, reactions on comment 1 (the client's first batch), on comment 101 (its second), answered]
        it.each([
            ['rows together past the budget, no batch past it', undefined, '10', 6, 6, false],
            ['rows together past the budget, no batch past it, paged', '4', '10', 6, 6, false],
            ['rows that fit the budget exactly across batches', undefined, '10', 5, 5, true],
            ['rows that fit the budget exactly across batches, paged', '4', '10', 6, 4, true],
            ['one batch past the budget', undefined, '10', 11, 0, false],
            ['one batch past the budget, paged', '4', '10', 0, 11, false],
        ] as const)('%s (page %s, budget %s, %s + %s rows): answered %s', async (_label, page, budget, first, second, answered) => {
            if (page) vi.stubEnv(DATA_DEFAULT_PAGE_SIZE_ENV, page);
            vi.stubEnv(DATA_QUERY_ROW_BUDGET_ENV, budget);
            // The comments are not under test: a page of 150 reads the thread in one answer.
            const reactions = [...reactionsOn(1, first), ...reactionsOn(101, second)];
            const door = pagingDoor({ sys_comment: THREAD, sys_comment_reaction: reactions });
            const { call } = boot({
                findData: async (req: any) => (req.object === 'sys_comment'
                    ? { object: req.object, records: THREAD, total: THREAD.length, hasMore: false }
                    : door(req)),
            });
            const data = RecordPageResponseSchema.parse((await call({ discussion: true })).body.data);
            expect((data.discussion as any).comments).toHaveLength(150);
            expect((data.discussion as any).reactions).toEqual(answered
                ? { records: expect.arrayContaining(reactions.map((row) => expect.objectContaining({ id: row.id }))) }
                : { error: { code: 'QUERY_ROW_BUDGET_EXCEEDED', status: 400, message: expect.any(String) } });
            if (answered) expect((data.discussion as any).reactions.records).toHaveLength(reactions.length);
        });
    });
});

describe('[#28737] the timeline part is the 动态 stream\'s size, counted by the caller\'s own reads', () => {
    const items: Record<string, any> = { ...ITEMS, sys_audit_log: systemObject('sys_audit_log') };
    // Each count read answers its own total, so a sum that took one source's
    // count for another's would show.
    const countOf = (req: any) => {
        const where = req.query?.where ?? {};
        if (req.object === 'sys_comment') return { records: [], total: 3 };
        if (req.object === 'sys_audit_log') return { records: [], total: where.action === 'create' ? 1 : where.action === 'delete' ? 0 : 40 };
        if (req.object === 'sys_activity') {
            return { records: [], total: where.type === 'updated' ? 30 : where.type === 'created' ? 1 : where.type === 'deleted' ? 2 : 250 };
        }
        return { records: [], total: 0 };
    };
    const ofRecord = { object_name: 'account', record_id: 'a1' };

    it('counts each named source as the caller, and the updates step aside once a field change is counted', async () => {
        const { call, findData } = boot({ items, findData: async (req) => countOf(req) });
        const answer = await call({ timeline: { discussion: true, activity: true, fieldChanges: true } });
        expect(answer.status).toBe(200);
        const data = RecordPageResponseSchema.parse(answer.body.data);
        // 3 comments + 40 field changes + 250 drawn activity rows − their 30
        // updates − min(1 created, 1 create) − min(2 deleted, 0 delete) [#30343].
        expect(data.timeline).toEqual({ total: 262 });
        const reads = findData.mock.calls.map(([req]) => req);
        expect(reads).toEqual(expect.arrayContaining([
            { object: 'sys_comment', query: { object: 'sys_comment', where: { thread_id: 'account:a1' }, limit: 0, count: true }, context: CTX },
            {
                object: 'sys_audit_log',
                query: { object: 'sys_audit_log', where: { ...ofRecord, action: { $in: ['create', 'update', 'delete'] } }, limit: 0, count: true },
                context: CTX,
            },
            {
                object: 'sys_activity',
                query: {
                    object: 'sys_activity',
                    where: { ...ofRecord, type: { $nin: [...RECORD_TIMELINE_UNDRAWN_ACTIVITY_TYPES] } },
                    limit: 0,
                    count: true,
                },
                context: CTX,
            },
            {
                object: 'sys_activity',
                query: { object: 'sys_activity', where: { ...ofRecord, type: 'updated' }, limit: 0, count: true },
                context: CTX,
            },
            ...(['create', 'delete'] as const).flatMap((action) => [
                {
                    object: 'sys_activity',
                    query: { object: 'sys_activity', where: { ...ofRecord, type: RECORD_TIMELINE_FOLDED_ACTIVITY_TYPES[action] }, limit: 0, count: true },
                    context: CTX,
                },
                {
                    object: 'sys_audit_log',
                    query: { object: 'sys_audit_log', where: { ...ofRecord, action }, limit: 0, count: true },
                    context: CTX,
                },
            ]),
        ]));
        expect(reads).toHaveLength(8);
    });

    it('counts only the sources named, and no update steps aside without a field change', async () => {
        const { call, findData } = boot({ items, findData: async (req) => countOf(req) });
        const activityOnly = RecordPageResponseSchema.parse((await call({ timeline: { discussion: false, activity: true, fieldChanges: false } })).body.data);
        expect(activityOnly.timeline).toEqual({ total: 250 });
        expect(findData.mock.calls.map(([req]) => req.object)).toEqual(['sys_activity']);

        const noChanges = boot({
            items,
            findData: async (req) => (req.object === 'sys_audit_log' ? { records: [], total: 0 } : countOf(req)),
        });
        const data = RecordPageResponseSchema.parse((await noChanges.call({ timeline: { discussion: true, activity: true, fieldChanges: true } })).body.data);
        expect(data.timeline).toEqual({ total: 253 });
    });

    it('a record with no entry counts 0', async () => {
        const { call } = boot({ items, findData: async () => ({ records: [], total: 0 }) });
        const data = RecordPageResponseSchema.parse((await call({ timeline: { discussion: true, activity: true, fieldChanges: true } })).body.data);
        expect(data.timeline).toEqual({ total: 0 });
    });

    it('a refused comment or activity count refuses the part; the record and the other parts answer', async () => {
        for (const refused of ['sys_comment', 'sys_activity']) {
            const { call } = boot({
                items,
                findData: async (req) => {
                    if (req.object === refused) throw permissionDenied();
                    return countOf(req);
                },
            });
            const answer = await call({ attachments: { top: 5 }, timeline: { discussion: true, activity: true, fieldChanges: true } });
            expect(answer.status, refused).toBe(200);
            const data = RecordPageResponseSchema.parse(answer.body.data);
            expect(data.timeline, refused).toEqual({ error: { code: 'PERMISSION_DENIED', status: 403, message: expect.any(String) } });
            expect(data.record).toEqual(RECORD);
            expect(data.attachments).toEqual({ total: 0, records: [] });
        }
    });

    it('a refused ledger count is no field change, so the updates stay in the count', async () => {
        const { call } = boot({
            items,
            findData: async (req) => {
                if (req.object === 'sys_audit_log') throw permissionDenied();
                return countOf(req);
            },
        });
        const data = RecordPageResponseSchema.parse((await call({ timeline: { discussion: true, activity: true, fieldChanges: true } })).body.data);
        expect(data.timeline).toEqual({ total: 253 });
    });

    it('a source this deployment does not serve holds no entry', async () => {
        const withoutLedger = { ...items };
        delete (withoutLedger as Record<string, unknown>).sys_audit_log;
        delete (withoutLedger as Record<string, unknown>).sys_comment;
        const { call } = boot({
            items: withoutLedger,
            findData: async (req) => {
                if (req.object === 'sys_audit_log' || req.object === 'sys_comment') throw objectNotFound(req.object);
                return countOf(req);
            },
        });
        const data = RecordPageResponseSchema.parse((await call({ timeline: { discussion: true, activity: true, fieldChanges: true } })).body.data);
        expect(data.timeline).toEqual({ total: 250 });
    });

    it('a source on an object the API does not expose is refused as its list read is, and never read', async () => {
        const hidden = { ...items, sys_activity: { ...items.sys_activity, enable: { apiEnabled: false } } };
        const { call, findData } = boot({ items: hidden, findData: async (req) => countOf(req) });
        const data = RecordPageResponseSchema.parse((await call({ timeline: { discussion: false, activity: true, fieldChanges: false } })).body.data);
        expect(data.timeline).toEqual({ error: expect.objectContaining({ code: 'OBJECT_API_DISABLED', status: 404 }) });
        expect(findData).not.toHaveBeenCalled();
    });

    it('the timeline body is strict: a missing or non-boolean source, or an undeclared key, is a 400 and nothing is read', async () => {
        const { call, getData, findData } = boot({ items });
        for (const body of [
            { timeline: true },
            { timeline: {} },
            { timeline: { discussion: true, activity: true } },
            { timeline: { discussion: 'yes', activity: true, fieldChanges: true } },
            { timeline: { discussion: true, activity: true, fieldChanges: true, top: 5 } },
        ]) {
            const answer = await call(body);
            expect(answer.status, JSON.stringify(body)).toBe(400);
            expect(answer.body.error.code).toBe('VALIDATION_FAILED');
        }
        expect(getData).not.toHaveBeenCalled();
        expect(findData).not.toHaveBeenCalled();
    });
});

describe('[#30343] one action is one entry in the timeline count, as the 动态 stream draws it', () => {
    const items: Record<string, any> = { ...ITEMS, sys_audit_log: systemObject('sys_audit_log') };
    const ofRecord = { object_name: 'account', record_id: 'a1' };
    // Rows, not canned totals: each count read is answered by filtering these
    // with its own `where`, so the sum is the one the rows give.
    // It implements the field equality, `$in` and `$nin` the route sends, and
    // refuses anything else (a combinator, another operator) rather than
    // misreading it.
    const matches = (row: Record<string, unknown>, where: Record<string, any>) =>
        Object.entries(where).every(([key, want]) => {
            if (key.startsWith('$')) throw new Error(`the timeline double does not implement the combinator ${key}`);
            if (want && typeof want === 'object') {
                const ops = Object.keys(want);
                if (ops.length !== 1 || (ops[0] !== '$in' && ops[0] !== '$nin')) {
                    throw new Error(`the timeline double does not implement ${ops.join(', ')}`);
                }
                return ops[0] === '$in' ? want.$in.includes(row[key]) : !want.$nin.includes(row[key]);
            }
            return row[key] === want;
        });
    const rowsBoot = (rows: Record<string, Array<Record<string, unknown>>>, refuse: string[] = []) =>
        boot({
            items,
            findData: async (req) => {
                if (refuse.includes(req.object)) throw permissionDenied();
                const where = req.query?.where ?? {};
                return { records: [], total: (rows[req.object] ?? []).filter((row) => matches(row, where)).length };
            },
        });
    // One create and one edit, each written to both the activity and the ledger.
    const createThenEdit = {
        sys_activity: [
            { ...ofRecord, type: 'created' },
            { ...ofRecord, type: 'updated' },
        ],
        sys_audit_log: [
            { ...ofRecord, action: 'create' },
            { ...ofRecord, action: 'update' },
        ],
    };
    const BOTH = { timeline: { discussion: true, activity: true, fieldChanges: true } };

    it('an audit reader counts one create and one edit as 2, the rows the stream draws', async () => {
        const { call } = rowsBoot(createThenEdit);
        const data = RecordPageResponseSchema.parse((await call(BOTH)).body.data);
        expect(data.timeline).toEqual({ total: 2 });
    });

    it('a member without audit read counts the same 2 activity rows, unchanged', async () => {
        const { call } = rowsBoot(createThenEdit, ['sys_audit_log']);
        const data = RecordPageResponseSchema.parse((await call(BOTH)).body.data);
        expect(data.timeline).toEqual({ total: 2 });
    });

    it('a record created before its history was kept counts its create row: one create and one edit are still 2', async () => {
        const { call } = rowsBoot({ ...createThenEdit, sys_audit_log: [{ ...ofRecord, action: 'update' }] });
        const data = RecordPageResponseSchema.parse((await call(BOTH)).body.data);
        expect(data.timeline).toEqual({ total: 2 });
    });

    it('a delete written to both sources is one entry too: create, edit and delete count 3', async () => {
        const { call } = rowsBoot({
            sys_activity: [...createThenEdit.sys_activity, { ...ofRecord, type: 'deleted' }],
            sys_audit_log: [...createThenEdit.sys_audit_log, { ...ofRecord, action: 'delete' }],
        });
        const data = RecordPageResponseSchema.parse((await call(BOTH)).body.data);
        expect(data.timeline).toEqual({ total: 3 });
    });

    it('a comment still adds one', async () => {
        const { call } = rowsBoot({ ...createThenEdit, sys_comment: [{ thread_id: 'account:a1' }] });
        const data = RecordPageResponseSchema.parse((await call(BOTH)).body.data);
        expect(data.timeline).toEqual({ total: 3 });
    });
});

describe('the approval part\'s lock answers `lockSource` exactly as the single lock door does', () => {
    // What `IApprovalService.getRecordLock` answers in each case the contract
    // names; the extra `requestId` is a field neither door may serve.
    const CASES: Array<[string, unknown]> = [
        ['a record held by its own approval', { locked: true, lockSource: 'record', requestId: 'ar1' }],
        ['a line of a held master', { locked: true, lockSource: 'master', requestId: 'ar9' }],
        ['a self-held line under a held master (the master wins)', { locked: true, lockSource: 'master', requestId: 'ar9' }],
        ['an unheld record', { locked: false }],
        ['a locked answer that names no kind', { locked: true }],
    ];

    for (const [name, served] of CASES) {
        it(name, async () => {
            const approvals = {
                listRequests: vi.fn().mockResolvedValue([]),
                getRecordLock: vi.fn().mockResolvedValue(served),
            };
            const { call, rest } = boot({ approvals });
            const page = await call({ approvals: true });
            expect(page.status).toBe(200);
            const composite = RecordPageResponseSchema.parse(page.body.data).approvals;

            const door = (rest as any).getRoutes().find(
                (r: any) => r.method === 'GET' && r.path === '/api/v1/approvals/records/:object/:recordId/lock',
            );
            const res = mockRes();
            await door.handler({ method: 'GET', params: { object: 'account', recordId: 'a1' }, query: {}, headers: {}, body: {} } as any, res);
            expect(res.statusCode).toBe(200);
            const single = res.json.mock.calls.at(-1)?.[0]?.data;

            expect(composite).toEqual({ requests: [], lock: single });
            expect(single).not.toHaveProperty('requestId');
            // [#38841] The same on the RAW composite body: the parse above strips
            // unknown keys, so a field the composite served and the door did not
            // would pass there unseen.
            expect(page.body.data.approvals).toEqual({ requests: [], lock: single });
            if (page.body.data.approvals.lock) expect(page.body.data.approvals.lock).not.toHaveProperty('requestId');
            expect(approvals.getRecordLock.mock.calls).toEqual([['account', 'a1', CTX], ['account', 'a1', CTX]]);
        });
    }

    it('an unreadable or missing record is still a null lock, where the door answers 404', async () => {
        const approvals = { listRequests: vi.fn().mockResolvedValue([]), getRecordLock: vi.fn().mockResolvedValue(null) };
        const { call } = boot({ approvals });
        const page = await call({ approvals: true });
        expect(RecordPageResponseSchema.parse(page.body.data).approvals).toEqual({ requests: [], lock: null });
    });
});

// ── [#42434] Each part is timed as its own Server-Timing member ──────────────

describe('[#42434] each part asked is timed as its own `Server-Timing` member', () => {
    const security = {
        getRecordFieldAccess: async () => ACCESS,
        explain: async (req: any) => DECISION(req.operation),
    };
    const approvals = { listRequests: async () => [], getRecordLock: async () => null };

    it('records the record read and one member per part the body names, with its description', async () => {
        const { call } = boot({ security, approvals });
        const timing = new PerfTiming();
        const answer = await runWithPerfTiming(timing, () => call({
            related: [{ object: 'note', field: 'account', top: 3 }],
            fieldAccess: true,
            explain: ['update', 'delete'],
            approvals: true,
            activity: { top: 5 },
        }));
        expect(answer.status).toBe(200);
        const marks = timing.marks();
        const named = (part: keyof typeof RECORD_PAGE_TIMING) => marks.filter((m) => m.name === RECORD_PAGE_TIMING[part].name);
        for (const part of ['record', 'related', 'fieldAccess', 'explain', 'approvals', 'activity'] as const) {
            expect(named(part), part).toHaveLength(1);
            expect(named(part)[0].desc).toBe(RECORD_PAGE_TIMING[part].desc);
        }
        // A part the body does not name records nothing: no member reads as a zero-cost part.
        for (const part of ['dataLock', 'readBasis', 'discussion', 'attachments', 'timeline'] as const) {
            expect(named(part), part).toHaveLength(0);
        }
    });

    it('a body that names no part records the record read alone, and no related member for an empty list', async () => {
        const { call } = boot({ security, approvals });
        const timing = new PerfTiming();
        expect((await runWithPerfTiming(timing, () => call({}))).status).toBe(200);
        expect(timing.marks().filter((m) => m.name.startsWith('page-')).map((m) => m.name)).toEqual([RECORD_PAGE_TIMING.record.name]);
    });

    it('every member name is a distinct Server-Timing token', () => {
        const names = Object.values(RECORD_PAGE_TIMING).map((t) => t.name);
        expect(new Set(names).size).toBe(names.length);
        for (const name of names) expect(name).toMatch(/^[a-z][a-z-]*$/);
    });
});
