// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46717] `list_actions` asked for one action answers a caller exactly what
 * `run_action` would, where that caller is not listed it.
 *
 * Both tools of `@objectstack/mcp` over the real bridge. A request for an
 * action by name is a new way to ask whether an action exists, so what it may
 * say is what running it says and nothing else: the same text, for a name
 * nobody declares, for one its author did not expose, for a system object's,
 * for one the caller lacks the permission for. None of them runs.
 */

import { describe, it, expect, vi } from 'vitest';
// Paid at collection, not inside a case's clock (check:test-source-alias): the
// dispatcher chain this file reaches loads it dynamically.
import '@objectstack/metadata';
import { MCPServerRuntime } from '@objectstack/mcp';

import { HttpDispatcher } from './http-dispatcher.js';

const APP = 'crm_order';
const SYS = 'sys_probe_account';

const action = (name: string, over: Record<string, unknown> = {}) => ({
    name, label: name, type: 'script', target: name, locations: ['record_page'],
    ai: { exposed: true, description: `Runs the ${name} step of the order it is called on.` },
    ...over,
});

const OBJECTS = [
    {
        name: APP, label: 'Order', fields: {},
        actions: [
            action('place_order', { params: [{ name: 'lines', type: 'repeater', label: 'Lines' }] }),
            action('approve_order', { requiredPermissions: ['approve_orders'] }),
            action('secret_step', { ai: undefined }),
            action('switched_off'),
            // Declared, and no handler answers to it.
            action('unwired'),
        ],
    },
    {
        name: SYS, label: 'Account', fields: {},
        actions: [
            action('suspend'),
            action('reset', { requiredPermissions: ['probe.reset'] }),
            action('lock', { ai: undefined }),
        ],
    },
];
const byName = (name: string) => OBJECTS.find((o) => o.name === name);

function harness(systemPermissions: string[] = []) {
    const executeAction = vi.fn(async () => ({ ran: true }));
    const ql: any = {
        executeAction,
        listRegisteredActions: () => OBJECTS.flatMap((o) => o.actions.filter((a) => a.name !== 'unwired').map((a) => ({ objectName: o.name, actionName: a.name }))),
        isActionEnabled: (name: string) => name !== 'switched_off',
        describeDisabledAction: (name: string) => `Action '${name}' is switched off for this installation.`,
        getSchema: byName,
        registry: { getObject: byName, getItem: () => undefined },
        find: vi.fn(async () => [{ id: 'rec_1' }]),
        insert: vi.fn(), update: vi.fn(), delete: vi.fn(),
    };
    const metadata: any = {
        load: async () => null, loadMany: async () => [], listObjects: async () => OBJECTS, getObject: async (n: string) => byName(n),
    };
    const services: Record<string, unknown> = { objectql: ql, data: ql, metadata };
    const dispatcher: any = new HttpDispatcher({ context: { getService: (n: string) => services[n] ?? null } } as any);
    const context = { request: {}, environmentId: 'platform', executionContext: { userId: 'u_1', permissions: [], systemPermissions } };

    const tool = async (name: string, args: Record<string, unknown>) => {
        const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } };
        const res = await new MCPServerRuntime({ name: 'objectstack-test', version: '0.0.0' }).handleHttpRequest(
            new Request('http://localhost/api/v1/mcp', {
                method: 'POST',
                headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
                body: JSON.stringify(body),
            }),
            { bridge: dispatcher.buildMcpBridge(context), parsedBody: body },
        );
        const { result } = await res.json() as any;
        return { isError: result.isError === true, text: String(result.content[0].text) };
    };
    const list = async (args: Record<string, unknown> = {}) => {
        const { isError, text } = await tool('list_actions', args);
        expect(isError, text).toBe(false);
        return JSON.parse(text).actions as any[];
    };
    return { executeAction, tool, list };
}

const names = (rows: any[]) => rows.map((r) => `${r.objectName}.${r.name}`);

describe('[#46717] list_actions over the real bridge: names first, the row on request', () => {
    it('the plain list and the full rows are one set of actions for one caller', async () => {
        for (const permissions of [[], ['approve_orders', 'probe.reset']]) {
            const { list } = harness(permissions);
            const short = names(await list());
            const full = [...names(await list({ objectName: APP })), ...names(await list({ objectName: SYS }))];
            expect(short).toEqual(full);
            expect(short.includes(`${APP}.approve_order`)).toBe(permissions.length > 0);
            expect(short.includes(`${SYS}.reset`)).toBe(permissions.length > 0);
            expect(short).not.toContain(`${APP}.secret_step`);
            expect(short).not.toContain(`${SYS}.lock`);
        }
    });

    it('the short row names the params and the full row types them; the call the full row describes runs', async () => {
        const { list, tool, executeAction } = harness();
        const short = (await list()).find((r) => r.name === 'place_order');
        expect(short.params).toEqual(['lines']);
        const [full] = await list({ actionName: short.name, objectName: short.objectName });
        expect(full.params).toEqual([{ name: 'lines', type: 'array', required: false, description: 'Lines — List of objects' }]);
        const ran = await tool('run_action', { actionName: short.name, objectName: short.objectName, recordId: 'rec_1', params: { lines: [{ sku: 'a' }] } });
        expect(ran.isError, ran.text).toBe(false);
        expect(executeAction).toHaveBeenCalledTimes(1);
    });

    it('a switched-off action is on both lists: its code on the short row, its reason on the full one', async () => {
        const { list } = harness();
        const short = (await list()).find((r) => r.name === 'switched_off');
        expect(short.unavailable).toEqual({ code: 'ACTION_DISABLED' });
        const [full] = await list({ actionName: 'switched_off' });
        expect(full.unavailable).toEqual({ code: 'ACTION_DISABLED', reason: expect.stringContaining('turned off') });
    });
});

describe('[#46717] asked for an action it does not list, list_actions says what run_action says', () => {
    it.each([
        ['a name nobody declares', { actionName: 'no_such_action' }, 404],
        ['the same on an object', { actionName: 'no_such_action', objectName: APP }, 404],
        ['on an object that does not exist', { actionName: 'place_order', objectName: 'crm_nothing' }, 404],
        ['in a namespace nobody owns', { actionName: 'place_order', namespace: 'nobody' }, undefined],
        ['one its author did not expose', { actionName: 'secret_step' }, 403],
        ['the same on its object', { actionName: 'secret_step', objectName: APP }, 403],
        ['one the caller lacks the permission for', { actionName: 'approve_order', objectName: APP }, 403],
        ['a system object\'s unexposed one', { actionName: 'lock', objectName: SYS }, 403],
        ['the same by name alone', { actionName: 'lock' }, 403],
        ['a system object\'s, permission missing', { actionName: 'reset', objectName: SYS }, 403],
        ['the same by name alone', { actionName: 'reset' }, 403],
        ['a face no listed row carries', { actionName: 'crm-order-no-such' }, 404],
    ] as Array<[string, Record<string, unknown>, number | undefined]>)('%s', async (_what, ask, status) => {
        const { tool, executeAction } = harness();
        const listed = await tool('list_actions', ask);
        const ran = await tool('run_action', ask);
        expect(ran.isError).toBe(true);
        expect(listed).toEqual(ran);
        const { error } = JSON.parse(listed.text);
        expect(error.code).toMatch(/^[A-Z_]+$/);
        if (status !== undefined) expect(error.status).toBe(status);
        expect(executeAction).not.toHaveBeenCalled();
    });

    it('one with no handler, which only a run finds out: a 404 of its own, and nothing is run to find out', async () => {
        const { tool, executeAction } = harness();
        const listed = await tool('list_actions', { actionName: 'unwired', objectName: APP });
        expect(listed.isError).toBe(true);
        expect(JSON.parse(listed.text).error).toMatchObject({ code: 'RESOURCE_NOT_FOUND', status: 404 });
        expect(executeAction).not.toHaveBeenCalled();
    });

    it('an object the caller is listed nothing of: the same words whether it exists or not', async () => {
        const { tool } = harness();
        const sentence = async (objectName: string) =>
            (await tool('list_actions', { objectName })).text.replaceAll(objectName, 'OBJECT');
        const existing = harness();
        // `crm_nothing` is not there; `hr_secret` is, with one action its author did not expose.
        OBJECTS.push({ name: 'hr_secret', label: 'Secret', fields: {}, actions: [action('peek', { ai: undefined })] } as any);
        try {
            const hidden = (await existing.tool('list_actions', { objectName: 'hr_secret' })).text.replaceAll('hr_secret', 'OBJECT');
            expect(hidden).toBe(await sentence('crm_nothing'));
            expect(JSON.parse(hidden).error).toMatchObject({ code: 'RESOURCE_NOT_FOUND', status: 404 });
        } finally {
            OBJECTS.pop();
        }
    });
});
