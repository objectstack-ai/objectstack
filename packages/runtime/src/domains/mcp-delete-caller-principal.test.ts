// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0151 D3 rule 3, as the maintainer extended it to the MCP delete tools]
 * The HTTP MCP bridge says who its request runs as, and the delete tools
 * refuse an AI service account acting for itself whatever it sends.
 *
 * Pinned here, on the runtime's real bridge ({@link buildMcpBridge}) served by
 * the real tool layer (`MCPServerRuntime.handleHttpRequest`):
 * - `callerPrincipal` projects the admitted context's `principalKind` and
 *   `onBehalfOf`, the two members `isAiServiceAccountCaller` reads for
 *   `run_action`, and answers `undefined` for no context.
 * - An AI service account's `delete_record` and `delete_records`, with
 *   `confirm: true`, are refused `428` with `reason: 'service_account'` and the
 *   protocol is never asked to read or delete.
 * - Controls: a person's and a delegated agent's confirmed delete reaches the
 *   protocol's `deleteData` as before.
 *
 * The tool layer's own pins (both transports, the fail-closed bridge) are in
 * `packages/mcp/src/mcp-delete-records.test.ts`; the live route with a real
 * account key, beside REST `DELETE`, in
 * `packages/qa/dogfood/test/mcp-delete-record-confirmation.dogfood.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';
import { MCPServerRuntime } from '@objectstack/mcp';
import { AI_ACTION_CONFIRMATION_MEMBER } from '@objectstack/spec/contracts';
import { RECYCLE_BIN_OBJECT } from '@objectstack/spec/data';
import { HttpDispatcher } from '../http-dispatcher.js';
import { isAiServiceAccountCaller } from '../action-execution.js';
import { buildMcpBridge } from './mcp.js';

const OBJECT = 'mdc_note';

const ACCOUNT = { userId: 'u_bot', tenantId: 'org_1', principalKind: 'agent', positions: [], permissions: [] };
const PERSON = { userId: 'u_ada', tenantId: 'org_1', principalKind: 'human', positions: [], permissions: [] };
const DELEGATED = {
    userId: 'u_ada',
    tenantId: 'org_1',
    principalKind: 'agent',
    onBehalfOf: { userId: 'u_ada', principalKind: 'human' },
    positions: [],
    permissions: [],
};

/** The runtime's bridge for one request admitted as `ec`, over a protocol that records every read and delete. */
function harness(ec: Record<string, unknown> | undefined) {
    const protocol = {
        findData: vi.fn(async (req: any) => ({ object: req.object, records: [{ id: 'n1' }, { id: 'n2' }] })),
        getData: vi.fn(async (req: any) => ({ object: req.object, id: req.id, record: { id: req.id } })),
        deleteData: vi.fn(async (req: any) => ({ object: req.object, id: req.id, success: true })),
    };
    // A composition with a recycle bin: one record's confirmed delete runs at once (#48181).
    const objectql = { registry: { getObject: (name: string) => (name === RECYCLE_BIN_OBJECT ? { name } : undefined) } };
    const services: Record<string, unknown> = { protocol, objectql };
    const kernel: any = { context: { getService: (n: string) => services[n] ?? null } };
    const ctx: any = {
        request: { method: 'POST', url: '/api/v1/mcp', headers: { host: 'acme.test' } },
        environmentId: 'platform',
        ...(ec ? { executionContext: ec } : {}),
    };
    const deps = (new HttpDispatcher(kernel) as any).domainDeps;
    return { bridge: buildMcpBridge(deps, ctx), protocol };
}

let nextId = 1;
async function callTool(bridge: unknown, name: string, args: Record<string, unknown>) {
    const body = { jsonrpc: '2.0', id: nextId++, method: 'tools/call', params: { name, arguments: args } };
    const runtime = new MCPServerRuntime({ name: 'pin', version: '0.0.0' });
    const res = await runtime.handleHttpRequest(
        new Request('http://localhost/api/v1/mcp', {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
            body: JSON.stringify(body),
        }),
        { bridge: bridge as any, parsedBody: body },
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { result?: any; error?: unknown };
    expect(json.error, JSON.stringify(json.error)).toBeUndefined();
    const result = json.result as { content: Array<{ text: string }>; isError?: boolean };
    return { isError: result.isError === true, body: JSON.parse(result.content[0]!.text) };
}

const DELETES: Array<[string, Record<string, unknown>]> = [
    ['delete_record', { objectName: OBJECT, recordId: 'n1', [AI_ACTION_CONFIRMATION_MEMBER]: true }],
    ['delete_records', { objectName: OBJECT, recordIds: ['n1', 'n2'], [AI_ACTION_CONFIRMATION_MEMBER]: true }],
];

describe('[ADR-0151 D3 rule 3] the HTTP MCP bridge names its caller, and the delete tools refuse an AI service account', () => {
    it('callerPrincipal projects the admitted kind and delegator, and agrees with isAiServiceAccountCaller', async () => {
        for (const [ec, expected, account] of [
            [ACCOUNT, { principalKind: 'agent' }, true],
            [PERSON, { principalKind: 'human' }, false],
            [DELEGATED, { principalKind: 'agent', onBehalfOf: { userId: 'u_ada', principalKind: 'human' } }, false],
        ] as const) {
            const fact = await harness(ec).bridge.callerPrincipal();
            expect(fact).toEqual(expected);
            expect(isAiServiceAccountCaller(fact)).toBe(account);
        }
        expect(await harness(undefined).bridge.callerPrincipal()).toBeUndefined();
    });

    it.each(DELETES)('an AI service account\'s confirmed %s is refused 428 service_account; the protocol is never asked', async (name, args) => {
        const { bridge, protocol } = harness(ACCOUNT);
        const { isError, body } = await callTool(bridge, name, args);

        expect(isError).toBe(true);
        expect(body.error.code).toBe('ACTION_CONFIRMATION_REQUIRED');
        expect(body.error.status).toBe(428);
        expect(body.error.details).toMatchObject({ actionName: name, objectName: OBJECT, reason: 'service_account' });
        expect(body.preview).toBeUndefined();
        expect(protocol.findData).not.toHaveBeenCalled();
        expect(protocol.getData).not.toHaveBeenCalled();
        expect(protocol.deleteData).not.toHaveBeenCalled();
    });

    it.each([
        ['a person', PERSON],
        ['an agent acting for a person', DELEGATED],
    ])('control, %s: a confirmed delete_record reaches deleteData as the caller', async (_label, ec) => {
        const { bridge, protocol } = harness(ec);
        const { isError, body } = await callTool(bridge, 'delete_record', DELETES[0]![1]);

        expect(isError, JSON.stringify(body)).toBe(false);
        expect(protocol.deleteData).toHaveBeenCalledTimes(1);
        expect(protocol.deleteData.mock.calls[0]![0]).toMatchObject({ object: OBJECT, id: 'n1', context: ec });
    });
});
