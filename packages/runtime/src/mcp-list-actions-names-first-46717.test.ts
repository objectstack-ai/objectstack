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

/** What a harness holds besides the caller's permissions: `OBJECTS` alone when nothing is given. */
interface World {
    objects?: any[];
    /** Actions held outside an object, as a package or the environment holds them. */
    standalone?: any[];
    /** The namespace each installed package declares, by package id. */
    packages?: Record<string, string | undefined>;
    /** The fields the caller may read, on every object. Left out: all of them. */
    readable?: string[];
}

function harness(systemPermissions: string[] = [], { objects = OBJECTS, standalone = [], packages = {}, readable }: World = {}) {
    const byName = (name: string) => objects.find((o) => o.name === name);
    const executeAction = vi.fn(async () => ({ ran: true }));
    const ql: any = {
        executeAction,
        listRegisteredActions: () => [
            ...objects.flatMap((o) => o.actions.filter((a: any) => a.name !== 'unwired').map((a: any) => ({ objectName: o.name, actionName: a.name, package: a._packageId }))),
            ...standalone.map((a) => ({ objectName: a.objectName ?? 'global', actionName: a.name, package: a._packageId })),
        ],
        isActionEnabled: (name: string) => name !== 'switched_off',
        describeDisabledAction: (name: string) => `Action '${name}' is switched off for this installation.`,
        getSchema: byName,
        registry: {
            getObject: byName, getItem: () => undefined,
            getNamespaceOwners: (ns: string) => Object.keys(packages).filter((id) => packages[id] === ns),
            getPackage: (id: string) => (id in packages ? { manifest: { id, namespace: packages[id] } } : undefined),
        },
        find: vi.fn(async () => [{ id: 'rec_1' }]),
        insert: vi.fn(), update: vi.fn(), delete: vi.fn(),
    };
    const metadata: any = {
        load: async () => null, loadMany: async (type: string) => (type === 'action' ? standalone : []),
        listObjects: async () => objects, getObject: async (n: string) => byName(n),
    };
    const security = readable && { getReadableFields: async () => readable, getMetadataReadableFields: async () => readable, canReadObject: async () => true };
    const services: Record<string, unknown> = { objectql: ql, data: ql, metadata, ...(security ? { security } : {}) };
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

describe('[#46717] one address, one answer: an object inside a namespace', () => {
    const CRM = 'com.crm.pkg';
    const held = (name: string, over: Record<string, unknown> = {}) => action(name, { _packageId: CRM, ...over });
    const object = (name: string, actions: any[]) => ({ name, label: name, fields: {}, actions, _packageId: CRM });
    const world: World = {
        objects: [object(APP, [held('ping', { ai: undefined })]), object('crm_lead', [])],
        standalone: [held('ping'), held('hush', { ai: undefined })],
        packages: { [CRM]: 'crm' },
    };

    it.each([
        ['the object has an action of that name its author did not expose', { actionName: 'ping', namespace: 'crm', objectName: APP }, 403],
        ['a package\'s action on no object, not exposed', { actionName: 'hush', namespace: 'crm' }, 403],
        ['the same by name alone', { actionName: 'hush' }, 403],
        ['the same through an object that has none of that name', { actionName: 'hush', namespace: 'crm', objectName: 'crm_lead' }, 403],
        ['a system object', { actionName: 'ping', namespace: 'crm', objectName: SYS }, 403],
        ['an empty namespace, which no package has', { actionName: 'ping', namespace: '' }, 404],
    ] as Array<[string, Record<string, unknown>, number]>)('refused alike: %s', async (_what, ask, status) => {
        const { tool, executeAction } = harness([], world);
        const listed = await tool('list_actions', ask);
        expect(listed.isError, listed.text).toBe(true);
        expect(JSON.parse(listed.text).error.status).toBe(status);
        expect(listed).toEqual(await tool('run_action', ask));
        expect(executeAction).not.toHaveBeenCalled();
    });

    it('an object with no action of that name: both take the namespace\'s action on no object', async () => {
        const { tool, list, executeAction } = harness([], world);
        const ask = { actionName: 'ping', namespace: 'crm', objectName: 'crm_lead' };
        expect(names(await list(ask))).toEqual(['global.ping']);
        expect(executeAction).not.toHaveBeenCalled();
        const ran = await tool('run_action', ask);
        expect(ran.isError, ran.text).toBe(false);
    });
});

describe('[#46717] an action hidden by a field the caller may not read, asked by name', () => {
    const orders = {
        name: APP, label: 'Order',
        fields: { id: { type: 'text' }, title: { type: 'text', label: 'Title' }, margin: { type: 'currency', label: 'Margin' } },
        actions: [action('set_margin', { params: [{ field: 'margin' }] }), action('rename', { params: [{ field: 'title' }] })],
    };

    it('is answered as a name nothing declares, and as run_action answers it', async () => {
        const { tool, list, executeAction } = harness([], { objects: [orders], readable: ['id', 'title'] });
        expect(names(await list())).toEqual([`${APP}.rename`]);
        for (const at of [{}, { objectName: APP }]) {
            const listed = await tool('list_actions', { actionName: 'set_margin', ...at });
            expect(listed.isError, listed.text).toBe(true);
            expect(listed).toEqual(await tool('run_action', { actionName: 'set_margin', ...at }));
            const unknown = await tool('list_actions', { actionName: 'no_such_one', ...at });
            expect(listed.text).toBe(unknown.text.replaceAll('no_such_one', 'set_margin'));
        }
        expect(executeAction).not.toHaveBeenCalled();
    });

    it('CONTROL — a caller who may read the field is listed it', async () => {
        const { list } = harness([], { objects: [orders], readable: ['id', 'title', 'margin'] });
        expect(names(await list({ actionName: 'set_margin' }))).toEqual([`${APP}.set_margin`]);
    });
});

describe('[#46717] whose an action is, is the package that declares it, never the object it is on', () => {
    const LONG = `${'It moves the person to another team. '.repeat(9)}It cannot be undone. Ask HR first.`;
    const held = (name: string, packageId: string | undefined, over: Record<string, unknown> = {}) =>
        action(name, { ...(packageId ? { _packageId: packageId } : {}), ai: { exposed: true, description: LONG }, ...over });
    const world: World = {
        objects: [
            { name: SYS, label: 'Account', fields: {}, _packageId: 'com.objectstack.plugin-probe', actions: [held('suspend', 'com.objectstack.plugin-probe')] },
            // A platform service that declares no namespace, and an app's object.
            { name: 'sys_probe_note', label: 'Note', fields: {}, _packageId: 'com.objectstack.service.probe', actions: [held('send_note', undefined)] },
            { name: APP, label: 'Order', fields: {}, _packageId: 'app.crm', actions: [held('close_order', 'app.crm')] },
        ],
        standalone: [held('hire', 'app.crm', { objectName: SYS }), held('own_step', undefined, { objectName: SYS })],
        packages: { 'com.objectstack.plugin-probe': 'sys', 'com.objectstack.service.probe': undefined, 'app.crm': 'crm' },
    };

    it('an app\'s action on a system object is whole and among the first; the platform\'s are cut and last, with a namespace or without', async () => {
        const rows = await harness([], world).list();
        expect(rows.map((r) => [r.name, r.description === LONG])).toEqual([
            ['close_order', true], ['hire', true], ['own_step', true], ['suspend', false], ['send_note', false],
        ]);
    });

    it('the full rows are whole, and none carries the mark the sorting reads', async () => {
        const { list, tool } = harness([], world);
        for (const objectName of [SYS, 'sys_probe_note']) {
            for (const row of await list({ objectName })) expect(row.description).toBe(LONG);
        }
        for (const args of [{}, { objectName: SYS }]) expect((await tool('list_actions', args)).text).not.toContain('platformOwned');
    });
});
