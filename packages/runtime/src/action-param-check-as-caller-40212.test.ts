// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40212, ruling 7879706667] A record id in an action's own REFERENCE params
 * is read in the caller's own scope before anything runs, on every arm, by
 * default; `checkAsCaller: false` is the author's exemption.
 *
 * ## The defect
 *
 * A body runs elevated (`buildActionExecutionContext`, `isSystem: true`). The
 * door read `recordId` and `params._selectedIds` as the caller and nothing
 * else, so an id that arrived in a lookup param reached the body unjudged: a
 * REST or MCP caller, who draws no picker, could hand a script body a
 * `crm_campaign` (or a contact, or a user) they cannot read, and the body
 * acted on it as the system.
 *
 * ## What is pinned
 *
 *  1. Both surfaces (REST `/actions`, MCP `run_action`) and every arm: a script
 *     body, a flow, a declarative update and an api forward. A refused call
 *     runs nothing: no body, no run, no write, no forward.
 *  2. An unreadable row and an id naming nothing are one `404 RECORD_NOT_FOUND`.
 *  3. Each element of a `multiple` param is read; one unread id refuses.
 *  4. A field-backed param resolves its target through `objectOverride`, and a
 *     `user` param names `sys_user`.
 *  5. The exemption runs the body for a caller who cannot read the id, and an
 *     absent value reads nothing (the firing controls).
 *
 * The engine double's reads are row-scoped on `options.context.userId`, and
 * the MCP cases run the REAL `callData`, as `action-door-record-load-denied.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';

// Paid at collection: the source under test loads it on first use (`check:test-source-alias`).
import '@objectstack/metadata';
import { assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { HttpDispatcher } from './http-dispatcher.js';
import {
    actionParamCallerReads,
    callData,
    invokeBusinessAction,
    loadActionParamCallerReads,
} from './action-execution.js';

const OWNER = 'usr_owner';
const STRANGER = 'usr_stranger';
const OBJECT = 'crm_case';
const CASE_ID = 'case_1';
const CAMPAIGN = 'crm_campaign';
const CAMPAIGN_ID = 'camp_1';
const OPEN_CAMPAIGN_ID = 'camp_open';
const GHOST_ID = 'does-not-exist-0000';
const PEER = 'usr_peer';
const ALIEN = 'usr_alien';
const FLOW_NAME = 'crm_case_enroll_flow';

const campaignParam = { name: 'campaign', label: 'Campaign', type: 'lookup', reference: CAMPAIGN };
const ai = (description: string) => ({ exposed: true, description });

const ENROLL = { name: 'enroll', label: 'Enroll', objectName: OBJECT, type: 'script', target: 'enroll', params: [campaignParam], ai: ai('Enroll.') };
const ENROLL_MANY = {
    name: 'enroll_many', label: 'Enroll many', objectName: OBJECT, type: 'script', target: 'enroll_many',
    params: [{ ...campaignParam, multiple: true }], ai: ai('Enroll many.'),
};
const ENROLL_EXEMPT = {
    name: 'enroll_exempt', label: 'Enroll (exempt)', objectName: OBJECT, type: 'script', target: 'enroll_exempt',
    params: [{ ...campaignParam, checkAsCaller: false }], ai: ai('Enroll, exempt.'),
};
const ENROLL_FLOW = { name: 'enroll_flow', label: 'Enroll (flow)', objectName: OBJECT, type: 'flow', target: FLOW_NAME, params: [campaignParam], ai: ai('Enroll by flow.') };
const SET_CAMPAIGN = {
    name: 'set_campaign', label: 'Set campaign', objectName: OBJECT, operation: 'update',
    params: [{ field: 'campaign_id' }], ai: ai('Set the campaign.'),
};
const ENROLL_API = {
    name: 'enroll_api', label: 'Enroll (api)', objectName: OBJECT, type: 'api', method: 'POST',
    target: '/api/v1/enroll', params: [campaignParam], ai: ai('Enroll by api.'),
};
const ENROLL_OVERRIDE = {
    name: 'enroll_override', label: 'Enroll (member field)', objectName: OBJECT, type: 'script', target: 'enroll_override',
    params: [{ name: 'campaign', field: 'campaign_ref', objectOverride: 'crm_member' }], ai: ai('Enroll via the member field.'),
};
const ENROLL_GHOST_OBJECT = {
    name: 'enroll_ghost_object', label: 'Enroll (unresolved object)', objectName: OBJECT, type: 'script', target: 'enroll_ghost_object',
    params: [{ name: 'campaign', field: 'campaign_ref', objectOverride: 'crm_nowhere' }], ai: ai('Enroll via an unresolved object.'),
};
const ENROLL_GHOST_FIELD = {
    name: 'enroll_ghost_field', label: 'Enroll (unresolved field)', objectName: OBJECT, type: 'script', target: 'enroll_ghost_field',
    params: [{ name: 'campaign', field: 'campaign_nowhere' }], ai: ai('Enroll via an unresolved field.'),
};
const ASSIGN = {
    name: 'assign', label: 'Assign', objectName: OBJECT, type: 'script', target: 'assign',
    params: [{ name: 'assignee', label: 'Assignee', type: 'user' }], ai: ai('Assign.'),
};

const OBJECT_DEF = {
    name: OBJECT,
    fields: {
        status: { name: 'status', type: 'text' },
        campaign_id: { name: 'campaign_id', type: 'lookup', reference: CAMPAIGN },
    },
    actions: [ENROLL, ENROLL_MANY, ENROLL_EXEMPT, ENROLL_FLOW, SET_CAMPAIGN, ENROLL_API, ENROLL_OVERRIDE, ENROLL_GHOST_OBJECT, ENROLL_GHOST_FIELD, ASSIGN],
};
const MEMBER_DEF = { name: 'crm_member', fields: { campaign_ref: { name: 'campaign_ref', type: 'lookup', reference: CAMPAIGN } } };
const OBJECTS: Record<string, any> = { [OBJECT]: OBJECT_DEF, crm_member: MEMBER_DEF };

function ec(userId: string) {
    return { userId, tenantId: 'org_1', positions: [], permissions: [], systemPermissions: [] };
}

/**
 * Row-scoped reads: the case is everyone's; `camp_1` is its owner's alone,
 * `camp_open` is everyone's; `usr_peer` is readable to all, `usr_alien` to none.
 */
function rowsFor(object: string, caller: unknown): Array<Record<string, unknown>> {
    if (object === OBJECT) return [{ id: CASE_ID, status: 'open' }];
    if (object === CAMPAIGN) {
        return [{ id: OPEN_CAMPAIGN_ID }, ...(caller === OWNER ? [{ id: CAMPAIGN_ID }] : [])];
    }
    if (object === 'sys_user') return [{ id: PEER }];
    return [];
}

function makeQl() {
    const executeAction = vi.fn(async (_object: string, _action: string, _ctx: any) => ({ ok: true }));
    const schemaOf = (n: string) => OBJECTS[n];
    return {
        executeAction,
        getSchema: schemaOf,
        registry: { getObject: schemaOf, getItem: () => undefined },
        find: vi.fn(async (object: string, options?: any) => {
            const wanted = options?.filters?.[0]?.[2] ?? options?.where?.id;
            return rowsFor(object, options?.context?.userId).filter((r) => wanted === undefined || r.id === wanted);
        }),
        insert: vi.fn(),
        update: vi.fn(async (_object: string, data: any, options?: any) => {
            assertEngineUpdateDispatch(data, options);
            return { id: CASE_ID };
        }),
        delete: vi.fn(),
    } as any;
}

function makeAutomation() {
    return {
        execute: vi.fn(async () => ({ success: true, status: 'completed', runId: 'run_test', durationMs: 1 })),
        getFlow: vi.fn(async (name: string) => (name === FLOW_NAME ? { name } : null)),
    };
}

function makeMetadata() {
    return {
        load: vi.fn(async () => null),
        loadDiagnosed: vi.fn(async () => ({ data: null, degraded: false, errors: [] })),
        loadMany: vi.fn(async () => []),
        listObjects: vi.fn(async () => [OBJECT_DEF]),
        getObject: vi.fn(async (n: string) => OBJECTS[n]),
    };
}

async function rest(userId: string, action: string, params: Record<string, unknown>) {
    const ql = makeQl();
    const automation = makeAutomation();
    const metadata = makeMetadata();
    const resolve = (n: string) =>
        n === 'objectql' || n === 'data' ? ql
        : n === 'metadata' ? metadata
        : n === 'automation' ? automation
        : null;
    const kernel: any = { getService: resolve, getServiceAsync: async (n: string) => resolve(n), context: { getService: resolve } };
    const context: any = { request: {}, environmentId: 'platform', executionContext: ec(userId) };
    const res: any = await (new HttpDispatcher(kernel) as any).handleActions(`/${OBJECT}/${action}/${CASE_ID}`, 'POST', { params }, context);
    return { response: res.response, ql, automation };
}

async function mcp(userId: string, name: string, params: Record<string, unknown>) {
    const ql = makeQl();
    const automation = makeAutomation();
    const metadata = makeMetadata();
    const deps: any = {
        resolveService: async (_ctx: any, service: string) =>
            (service === 'automation' ? automation : service === 'metadata' ? metadata : undefined),
        getObjectQL: async () => ql,
    };
    const requestContext: any = { request: {}, environmentId: 'platform' };
    const run = () => invokeBusinessAction(deps, requestContext, name, { recordId: CASE_ID, params } as any, {
        driver: undefined,
        envId: 'platform',
        ec: ec(userId),
        getMeta: () => metadata,
        callData: (action, p, dataDriver, scopeId, execCtx) =>
            callData(deps, requestContext, action, p, dataDriver, scopeId, execCtx),
    });
    return { run, ql, automation };
}

function envelopeOf(response: any, id: string) {
    return {
        status: response.status,
        code: response.body?.error?.code,
        message: String(response.body?.error?.message).split(id).join('<ID>'),
    };
}

describe('[#40212] a script body is not entered for a param id the caller cannot read', () => {
    it('REST: 404 RECORD_NOT_FOUND naming the campaign, and no body', async () => {
        const { response, ql } = await rest(STRANGER, 'enroll', { campaign: CAMPAIGN_ID });

        expect(response.status).toBe(404);
        expect(response.body.error.code).toBe('RECORD_NOT_FOUND');
        expect(response.body.error.message).toContain(CAMPAIGN);
        expect(ql.executeAction).not.toHaveBeenCalled();
    });

    it('MCP: the same caller is thrown at, and no body', async () => {
        const { run, ql } = await mcp(STRANGER, ENROLL.name, { campaign: CAMPAIGN_ID });

        await expect(run()).rejects.toMatchObject({ code: 'RECORD_NOT_FOUND', status: 404 });
        expect(ql.executeAction).not.toHaveBeenCalled();
    });

    it('an unreadable row and an id naming nothing are one answer', async () => {
        const denied = await rest(STRANGER, 'enroll', { campaign: CAMPAIGN_ID });
        const ghost = await rest(OWNER, 'enroll', { campaign: GHOST_ID });

        expect(envelopeOf(ghost.response, GHOST_ID)).toEqual(envelopeOf(denied.response, CAMPAIGN_ID));
        expect(ghost.ql.executeAction).not.toHaveBeenCalled();
    });

    it('the firing control: a caller who can read the campaign reaches the body with the id', async () => {
        const { response, ql } = await rest(OWNER, 'enroll', { campaign: CAMPAIGN_ID });

        expect(response.status).toBe(200);
        expect(ql.executeAction).toHaveBeenCalledTimes(1);
        expect(ql.executeAction.mock.calls[0][2].params).toMatchObject({ campaign: CAMPAIGN_ID });
    });

    it('an absent value reads nothing and runs', async () => {
        const { response, ql } = await rest(STRANGER, 'enroll', {});

        expect(response.status).toBe(200);
        expect(ql.find.mock.calls.filter((c: any[]) => c[0] === CAMPAIGN)).toHaveLength(0);
        expect(ql.executeAction).toHaveBeenCalledTimes(1);
    });
});

describe('[#40212] each element of a multiple param is read', () => {
    it('one unread id among readable ones refuses the call, naming that id', async () => {
        const { response, ql } = await rest(STRANGER, 'enroll_many', { campaign: [OPEN_CAMPAIGN_ID, CAMPAIGN_ID] });

        expect(response.status).toBe(404);
        expect(response.body.error.message).toContain(CAMPAIGN_ID);
        expect(ql.executeAction).not.toHaveBeenCalled();
    });

    it('every id readable: the body runs', async () => {
        const { response, ql } = await rest(OWNER, 'enroll_many', { campaign: [OPEN_CAMPAIGN_ID, CAMPAIGN_ID] });

        expect(response.status).toBe(200);
        expect(ql.executeAction).toHaveBeenCalledTimes(1);
    });
});

describe('[#40212] `checkAsCaller: false` is the author\'s exemption', () => {
    it('the body runs for a caller who cannot read the id, and the campaign is not read', async () => {
        const { response, ql } = await rest(STRANGER, 'enroll_exempt', { campaign: CAMPAIGN_ID });

        expect(response.status).toBe(200);
        expect(ql.find.mock.calls.filter((c: any[]) => c[0] === CAMPAIGN)).toHaveLength(0);
        expect(ql.executeAction).toHaveBeenCalledTimes(1);
    });
});

describe('[#40212] every arm is refused before it runs', () => {
    it('flow: no run is started', async () => {
        const viaRest = await rest(STRANGER, 'enroll_flow', { campaign: CAMPAIGN_ID });
        expect(viaRest.response.status).toBe(404);
        expect(viaRest.automation.execute).not.toHaveBeenCalled();

        const viaMcp = await mcp(STRANGER, ENROLL_FLOW.name, { campaign: CAMPAIGN_ID });
        await expect(viaMcp.run()).rejects.toMatchObject({ code: 'RECORD_NOT_FOUND', status: 404 });
        expect(viaMcp.automation.execute).not.toHaveBeenCalled();
    });

    it('flow firing control: a readable campaign starts the run', async () => {
        const { response, automation } = await rest(OWNER, 'enroll_flow', { campaign: CAMPAIGN_ID });

        expect(response.status).toBe(200);
        expect(automation.execute).toHaveBeenCalledTimes(1);
    });

    it('declarative update: no write lands', async () => {
        const { response, ql } = await rest(STRANGER, 'set_campaign', { campaign_id: CAMPAIGN_ID });

        expect(response.status).toBe(404);
        expect(response.body.error.code).toBe('RECORD_NOT_FOUND');
        expect(ql.update).not.toHaveBeenCalled();
    });

    it('api forward: refused 404 before the forward is resolved', async () => {
        const { response } = await rest(STRANGER, 'enroll_api', { campaign: CAMPAIGN_ID });

        // Without the check this call reaches the forward, which this rig
        // cannot serve (503): the 404 is the param read's.
        expect(response.status).toBe(404);
        expect(response.body.error.code).toBe('RECORD_NOT_FOUND');
    });
});

describe('[#40212] the target a param names', () => {
    it('a field-backed param is read on the object its `objectOverride` field references', async () => {
        const denied = await rest(STRANGER, 'enroll_override', { campaign: CAMPAIGN_ID });
        expect(denied.response.status).toBe(404);
        expect(denied.ql.executeAction).not.toHaveBeenCalled();

        const allowed = await rest(OWNER, 'enroll_override', { campaign: CAMPAIGN_ID });
        expect(allowed.response.status).toBe(200);
        expect(allowed.ql.executeAction).toHaveBeenCalledTimes(1);
    });

    it('a `user` param is read on `sys_user`', async () => {
        const alien = await rest(OWNER, 'assign', { assignee: ALIEN });
        expect(alien.response.status).toBe(404);
        expect(alien.response.body.error.message).toContain('sys_user');
        expect(alien.ql.executeAction).not.toHaveBeenCalled();

        const peer = await rest(OWNER, 'assign', { assignee: PEER });
        expect(peer.response.status).toBe(200);
        expect(peer.ql.executeAction).toHaveBeenCalledTimes(1);
    });
});

describe('[#40212 L2 M1/S1] a reference param the door cannot read is refused, never run unread', () => {
    it('a value that is not an id (an operator object) is refused 400 on a field-backed `objectOverride` param, and no body', async () => {
        const { response, ql } = await rest(OWNER, 'enroll_override', { campaign: { $ne: null } });
        expect(response.status).toBe(400);
        expect(ql.executeAction).not.toHaveBeenCalled();
    });

    it('a non-id element beside a readable id is refused, not dropped', async () => {
        await expect(actionParamCallerReads(
            { name: 'enroll', objectName: OBJECT, params: [{ ...campaignParam, multiple: true }] }, OBJECT_DEF, OBJECT,
            { campaign: [OPEN_CAMPAIGN_ID, { $ne: null }] }, async (n) => OBJECTS[n],
        )).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    });

    it('an `objectOverride` object that does not resolve declines 503, and no body', async () => {
        const { response, ql } = await rest(OWNER, 'enroll_ghost_object', { campaign: CAMPAIGN_ID });
        expect(response.status).toBe(503);
        expect(ql.executeAction).not.toHaveBeenCalled();
    });

    it('a field the action object does not declare declines 503, and no body', async () => {
        const { response, ql } = await rest(OWNER, 'enroll_ghost_field', { campaign: CAMPAIGN_ID });
        expect(response.status).toBe(503);
        expect(ql.executeAction).not.toHaveBeenCalled();
    });

    it('an object-less declaration takes no field and no tree from the object it is routed under', async () => {
        const objectLess = { name: 'pick', params: [{ name: 'campaign', field: 'campaign_id' }] };
        await expect(actionParamCallerReads(objectLess, OBJECT_DEF, OBJECT, { campaign: CAMPAIGN_ID }, async (n) => OBJECTS[n], 'global'))
            .rejects.toMatchObject({ status: 503 });
        // [L2 S5] Routed under the very object its `objectOverride` names, an
        // object-less declaration still reads that object's own schema.
        const sameRoute = { name: 'pick', params: [{ name: 'campaign', field: 'campaign_ref', objectOverride: 'crm_member' }] };
        expect(await actionParamCallerReads(sameRoute, MEMBER_DEF, 'crm_member', { campaign: CAMPAIGN_ID }, async (n) => OBJECTS[n], 'global'))
            .toEqual([{ param: 'campaign', object: CAMPAIGN, ids: [CAMPAIGN_ID] }]);
        expect(await actionParamCallerReads(sameRoute, OBJECT_DEF, OBJECT, { campaign: CAMPAIGN_ID }, async (n) => OBJECTS[n], 'global'))
            .toEqual([{ param: 'campaign', object: CAMPAIGN, ids: [CAMPAIGN_ID] }]);
        const bareTree = { name: 'pick', params: [{ name: 'parent', type: 'tree' }] };
        await expect(actionParamCallerReads(bareTree, OBJECT_DEF, OBJECT, { parent: CASE_ID }, async (n) => OBJECTS[n], 'global'))
            .rejects.toMatchObject({ status: 503 });
    });

    it('an absent value on an unresolvable param reads nothing and declines nothing', async () => {
        const { response, ql } = await rest(OWNER, 'enroll_ghost_object', {});
        expect(response.status).toBe(200);
        expect(ql.executeAction).toHaveBeenCalledTimes(1);
    });
});

describe('[#40212] which params are read', () => {
    const objectOf = async (n: string) => OBJECTS[n];

    it('reference params only, deduplicated, exemptions and empty values left out', async () => {
        const action = {
            name: 'enroll', objectName: OBJECT,
            params: [
                { name: 'title', type: 'text' },
                { ...campaignParam, multiple: true },
                { name: 'owner', type: 'user' },
                { name: 'other', type: 'lookup', reference: CAMPAIGN, checkAsCaller: false },
                { name: 'empty', type: 'lookup', reference: CAMPAIGN },
                { name: 'parent', type: 'tree' },
            ],
        };
        const reads = await actionParamCallerReads(action, OBJECT_DEF, OBJECT, {
            title: 'x', campaign: [CAMPAIGN_ID, CAMPAIGN_ID], owner: PEER, other: CAMPAIGN_ID, empty: '', parent: CASE_ID,
        }, objectOf);

        expect(reads).toEqual([
            { param: 'campaign', object: CAMPAIGN, ids: [CAMPAIGN_ID] },
            { param: 'owner', object: 'sys_user', ids: [PEER] },
            { param: 'parent', object: OBJECT, ids: [CASE_ID] },
        ]);
    });

    it('the verdict names the first param and id not delivered', async () => {
        const load = await loadActionParamCallerReads(
            [{ param: 'campaign', object: CAMPAIGN, ids: [OPEN_CAMPAIGN_ID, CAMPAIGN_ID] }],
            async (object, id) => {
                const row = rowsFor(object, STRANGER).find((r) => r.id === id);
                return row ? { record: row } : undefined;
            },
        );

        expect(load).toEqual({ paramReadDenied: true, param: 'campaign', object: CAMPAIGN, undelivered: CAMPAIGN_ID });
    });
});
