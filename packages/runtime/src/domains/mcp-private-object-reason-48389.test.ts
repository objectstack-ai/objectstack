// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the HTTP MCP bridge says of an object its caller is not served.
 *
 * `null` ("not found") and no dataset statement, for everybody, with one
 * exception: the data door refuses the assistant's own read of the object and
 * marks the refusal `agent_private_object`. The security plugin marks it only
 * where the person the assistant acts for could read the object
 * (`agent-private-object.test.ts` there). This file holds that the bridge reads
 * the MARK, never the code or the sentence, asks nothing for a caller that acts
 * for nobody, and keeps the answer of a made-up name for every other outcome.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpDispatcher } from '../http-dispatcher.js';
// Paid at collection, not inside a case's clock: the dispatcher's reach loads it lazily.
import '@objectstack/metadata';

const LEAVE = { name: 'leave', label: 'Leave', access: { default: 'private' }, fields: { title: { type: 'text' } } };
const ROOM = { name: 'room', label: 'Room', fields: { title: { type: 'text' } } };
const PAY = { name: 'pay', label: 'Pay', fields: { title: { type: 'text' } } };
const WHY = 'The app marks these records as private.';
const PERSON = { userId: 'usr_ada', systemPermissions: [] };
const ASSISTANT = { userId: 'agent_x', principalKind: 'agent', permissions: ['mcp_agent_data_read'], systemPermissions: [], onBehalfOf: { userId: 'usr_ada' } };
const DEPTH = { narrowed: true, statement: 'Some rows may be left out.' };

const denied = (details: Record<string, unknown>, message = WHY) =>
    Object.assign(new Error(message), { code: 'PERMISSION_DENIED', status: 403, details });

const prevMcp = process.env.OS_MCP_SERVER_ENABLED;
beforeEach(() => { process.env.OS_MCP_SERVER_ENABLED = 'true'; });
afterEach(() => {
    if (prevMcp === undefined) delete process.env.OS_MCP_SERVER_ENABLED;
    else process.env.OS_MCP_SERVER_ENABLED = prevMcp;
});

/** The bridge `handleMcp` builds for `executionContext`, where a read of `leave` ends as `read` does. */
async function bridgeFor(executionContext: Record<string, unknown>, read: () => Promise<unknown>) {
    const findData = vi.fn(async (_request: { object: string; context?: unknown }) => read());
    let diagnose: ((object: string) => Promise<unknown>) | undefined;
    const services: Record<string, any> = {
        protocol: { getMetaItems: async (req: any) => ({ type: req.type, items: req.type === 'object' ? [LEAVE, ROOM, PAY] : [] }), findData },
        metadata: { listObjects: async () => [LEAVE, ROOM, PAY], getObject: async (name: string) => [LEAVE, ROOM, PAY].find((o) => o.name === name), list: async () => [] },
        security: {
            canReadObject: async (object: string) => object === ROOM.name,
            getReadableFields: async () => ['title'],
            getSchemaReadableFields: async () => ['title'],
            describeDelegationNarrowing: async () => DEPTH,
        },
        analytics: {
            datasetTools: (deps: any) => { diagnose = deps.diagnoseDelegation; return { definitions: [], listDatasets: async () => ({}), queryDataset: async () => ({}) }; },
        },
    };
    let bridge: any;
    services.mcp = {
        handleHttpRequest: async (_req: Request, o: any) => { bridge = o.bridge; return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }); },
    };
    const get = (name: string) => services[name] ?? null;
    const kernel: any = { getService: get, getServiceAsync: async (name: string) => get(name), context: { getService: get } };
    const res = await new HttpDispatcher(kernel, undefined, { enforceProjectMembership: false }).handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, {
        request: new Request('http://localhost/api/v1/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: '{}' }),
        response: {}, environmentId: undefined, executionContext: { ...executionContext },
    } as any);
    expect(res.response?.status, 'precondition: the MCP route must have been served').toBe(200);
    bridge.datasetToolDefinitions();
    return { bridge, findData, diagnose: diagnose! };
}

const settled = async (run: Promise<unknown>) => run.then((value) => ({ value }), (error: any) => ({ message: error.message, code: error.code, status: error.status }));
const marked = async () => { throw denied({ object: LEAVE.name, reason: 'agent_private_object' }); };

describe('an object the assistant is not served', () => {
    it('its refused read is marked: describe_object and a dataset on it get the refusal\'s own sentence', async () => {
        const { bridge, findData, diagnose } = await bridgeFor(ASSISTANT, marked);
        // No code, so the tool renders the bare sentence, as it renders "not found".
        expect(await settled(bridge.describeObject(LEAVE.name))).toEqual({ message: WHY, code: undefined, status: 404 });
        expect(await diagnose(LEAVE.name)).toEqual({ narrowed: true, statement: WHY });
        // The read was the assistant's own, and of the object asked about.
        expect(findData.mock.calls.map(([request]) => [request.object, (request.context as any)?.onBehalfOf?.userId])).toEqual([['leave', 'usr_ada'], ['leave', 'usr_ada']]);
    });

    it.each<[string, () => Promise<unknown>]>([
        ['refused with no mark, in the very same words', async () => { throw denied({ object: LEAVE.name }); }],
        ['refused for another reason', async () => { throw denied({ reason: 'another' }); }],
        ['a fault', async () => { throw new Error('store down'); }],
        ['admitted', async () => ({ records: [] })],
    ])('%s: the answer of a made-up name', async (_title, read) => {
        const { bridge, diagnose } = await bridgeFor(ASSISTANT, read);
        expect(await settled(bridge.describeObject(LEAVE.name))).toEqual({ value: null });
        expect(await settled(bridge.describeObject('nowhere'))).toEqual({ value: null });
        expect(await diagnose(LEAVE.name)).toBeUndefined();
    });

    it('a caller that acts for nobody is asked no second read', async () => {
        const { bridge, findData, diagnose } = await bridgeFor(PERSON, marked);
        expect(await settled(bridge.describeObject(LEAVE.name))).toEqual({ value: null });
        expect(await diagnose(LEAVE.name)).toBeUndefined();
        expect(findData).not.toHaveBeenCalled();
    });

    it('an object that is closed and not private is asked no second read', async () => {
        const { bridge, findData } = await bridgeFor(ASSISTANT, marked);
        expect(await settled(bridge.describeObject(PAY.name))).toEqual({ value: null });
        expect(findData).not.toHaveBeenCalled();
    });

    it('CONTROL: an object it is served is described, and its narrowing is the depth statement as before', async () => {
        const { bridge, findData, diagnose } = await bridgeFor(ASSISTANT, marked);
        expect(await settled(bridge.describeObject(ROOM.name))).toMatchObject({ value: { name: 'room' } });
        expect(await diagnose(ROOM.name)).toEqual(DEPTH);
        expect(findData).not.toHaveBeenCalled();
    });
});
