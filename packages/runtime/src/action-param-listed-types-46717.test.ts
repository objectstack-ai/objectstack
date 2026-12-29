// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46717] `list_actions` types a param by the value it takes, and a list or an
 * object that arrives as JSON text is refused with what to send.
 *
 * ## The defect
 *
 * The listing knew three field types as lists and answered `string` for every
 * type it did not name, and never read `multiple`. An AI caller that followed
 * it sent the lines of an order as a JSON string: refused, or, on a `json`
 * param, handed to the body as text.
 *
 * ## What is pinned
 *
 *  1. The walk: for EVERY field type, single and `multiple`, the listed type is
 *     one `validateActionParams` accepts. A type it accepts in more than one
 *     form must be named in `OPEN`, so a type added later cannot fall to
 *     `string` in silence.
 *  2. The real `list_actions` tool of `@objectstack/mcp`, over the real bridge:
 *     a declared param, a field-bound one, an `objectOverride` one, a flow
 *     input. A name both objects have is listed as the run judges it, by the
 *     own object's field, and the verdict of both doors is read beside it.
 *  3. The refusal at both doors, MCP `run_action` and REST `/actions`, with the
 *     code and status they always had.
 */

import { describe, it, expect, vi } from 'vitest';

// Paid at collection, not inside a case's clock (check:test-source-alias): the
// dispatcher chain this file reaches loads it dynamically.
import '@objectstack/metadata';
import { MCPServerRuntime } from '@objectstack/mcp';
import { FieldType } from '@objectstack/spec/data';
import { validateActionParams } from '@objectstack/spec/ui';

import { enforceActionParams, summarizeActionParams, summarizeFlowInputParams } from './action-execution.js';
import { dispatchAction } from './action-dispatch.js';
import { HttpDispatcher } from './http-dispatcher.js';

// ── 1. The walk ──────────────────────────────────────────────────────────

type Word = 'string' | 'number' | 'boolean' | 'array' | 'object';

/** One value per shape a member of the kind can take, so a format (a day, an instant) does not read as a refusal of the kind. */
const SAMPLES: Record<Word, unknown[]> = {
    string: ['a', '2026-01-31', '2026-01-31T10:00:00Z', '10:00'],
    number: [1],
    boolean: [true],
    array: [['a'], [1], [{ a: 1 }]],
    object: [{ a: 1 }, { city: 'Lyon' }, { lat: 1, lng: 2 }],
};
const WORDS = Object.keys(SAMPLES) as Word[];

/** The types whose value contract is open, with the word each is listed under. A new one must be decided here. */
const OPEN: Record<string, Word> = { json: 'object', formula: 'string', autonumber: 'number' };

const accepts = (type: string, multiple: boolean | undefined, value: unknown) =>
    validateActionParams([{ name: 'p', type, multiple }], { p: value }).length === 0;
const acceptedKinds = (type: string, multiple?: boolean) =>
    WORDS.filter((word) => SAMPLES[word].some((value) => accepts(type, multiple, value)));
const listedRow = (type: string, multiple?: boolean) =>
    summarizeActionParams({ params: [{ name: 'p', type, ...(multiple === undefined ? {} : { multiple }) }] }, undefined)[0];

const EVERY = FieldType.options.flatMap((type) => [[type, undefined], [type, true]] as Array<[string, true | undefined]>);

describe('[#46717] the listed type is the type the value contract accepts, for every field type', () => {
    it.each(EVERY)('%s, multiple: %s', (type, multiple) => {
        const kinds = acceptedKinds(type, multiple);
        const { type: listed } = listedRow(type, multiple);
        if (kinds.length === 1) expect(listed).toBe(kinds[0]);
        else {
            expect(kinds).toEqual(WORDS);
            expect(listed).toBe(OPEN[type]);
        }
    });

    it('the walk sees every kind, and `OPEN` names no type that is closed', () => {
        expect(new Set(EVERY.map(([type, multiple]) => listedRow(type, multiple).type))).toEqual(new Set(WORDS));
        expect(FieldType.options.filter((type) => acceptedKinds(type).length > 1).sort()).toEqual(Object.keys(OPEN).sort());
    });

    it('a flow input reads the same types, off the screen field that collects it or off the variable', () => {
        for (const type of FieldType.options) {
            const input = { name: 'p', type: 'text', isInput: true };
            const screen = { id: 's', type: 'screen', config: { fields: [{ name: 'p', type }] } };
            const row = { name: 'p', required: false, ...listedRow(type) };
            expect(summarizeFlowInputParams({ variables: [input], nodes: [screen] })).toEqual([row]);
            expect(summarizeFlowInputParams({ variables: [{ ...input, type }] })).toEqual([row]);
        }
    });

    it('`ai.paramHints` is what the row says of a param: its words for the label and help, its enum for the options', () => {
        const params = [
            { name: 'level', type: 'select', label: 'Level', helpText: 'For the reader of the form', options: [{ value: 'a' }, { value: 'b' }] },
            { name: 'lines', type: 'json', label: 'Lines' },
            { name: 'note', type: 'text', label: 'Note' },
        ];
        const paramHints = { level: { description: 'How urgent it is', enum: ['a'] }, lines: { description: 'Rows of { product, quantity }' } };
        expect(summarizeActionParams({ params, ai: { exposed: true, paramHints } }, undefined)).toEqual([
            { name: 'level', type: 'string', required: false, description: 'How urgent it is', enum: ['a'] },
            { name: 'lines', type: 'object', required: false, description: 'Rows of { product, quantity } — JSON list or object: send the value itself, not its text' },
            { name: 'note', type: 'string', required: false, description: 'Note' },
        ]);
    });

    it('a hint\'s enum of numbers says nothing on the row, so the options stay; one that holds text takes their place', () => {
        const options = [{ value: 'a' }, { value: 'b' }];
        const enumUnder = (hint: unknown) => summarizeActionParams(
            { params: [{ name: 'level', type: 'select', options }], ai: { exposed: true, paramHints: { level: { enum: hint } } } }, undefined,
        )[0].enum;
        expect(enumUnder([1, 2])).toEqual(['a', 'b']);
        expect(enumUnder([])).toEqual(['a', 'b']);
        expect(enumUnder([1, 'a'])).toEqual(['a']);
    });

    it('a type that is no field type, or no type at all, stays a string', () => {
        expect(listedRow('no_such_type')).toEqual({ name: 'p', type: 'string', required: false });
        expect(summarizeActionParams({ params: [{ name: 'p' }] }, undefined)).toEqual([{ name: 'p', type: 'string', required: false }]);
    });
});

describe('[#46717] what the word leaves unsaid is said once, and the refusal says the same', () => {
    it.each([
        ['repeater', undefined, 'List of objects'],
        ['vector', undefined, 'List of numbers'],
        ['lookup', true, 'List of record ids'],
        ['user', true, 'List of record ids'],
        ['file', true, 'List of file ids'],
        ['image', true, 'List of file ids'],
        ['location', undefined, 'Object with lat and lng'],
    ] as Array<[string, true | undefined, string]>)('%s, multiple: %s → %s', (type, multiple, note) => {
        expect(listedRow(type, multiple).description).toBe(note);
        const [issue] = validateActionParams([{ name: 'p', type, multiple }], { p: 'text' });
        expect(issue.message.toLowerCase()).toContain(`send a${type === 'location' ? 'n' : ''} ${note.toLowerCase()}`);
    });

    it('`json` says it takes a list or an object as it is', () => {
        expect(listedRow('json').description).toBe('JSON list or object: send the value itself, not its text');
    });

    it('every other type gets no words', () => {
        const worded = EVERY.filter(([type, multiple]) => listedRow(type, multiple).description !== undefined);
        expect(new Set(worded.map(([type]) => type))).toEqual(new Set([
            'json', 'location', 'repeater', 'vector', 'lookup', 'user', 'file', 'image',
        ]));
    });
});

// ── 2 and 3. The doors ───────────────────────────────────────────────────

const OBJECT = 'crm_order';
const ID = 'order_1';
/** An object no row of the listing names: it is behind a reference, and this caller is never told of it. */
const HIDDEN_OBJECT = 'hr_secret_file';

const action = (name: string, over: Record<string, unknown> = {}) => ({
    name, label: name, objectName: OBJECT, type: 'script', target: name, locations: ['record_page'],
    ai: { exposed: true, description: 'Adds the lines of the customer to the order it runs on.' },
    ...over,
});

const DECLARED = action('declared', {
    params: [
        { name: 'lines', type: 'repeater', label: 'Lines', helpText: 'One row per product' },
        { name: 'payload', type: 'json', label: 'Payload' },
        { name: 'address', type: 'address', label: 'Address' },
        { name: 'place', type: 'location', label: 'Place' },
        { name: 'watchers', type: 'user', multiple: true, label: 'Watchers' },
        { name: 'dossiers', type: 'lookup', reference: HIDDEN_OBJECT, multiple: true },
        { name: 'channels', type: 'select', multiple: true, options: [{ value: 'email' }, { value: 'sms' }] },
        { name: 'attachments', type: 'file', multiple: true },
        { name: 'note', type: 'textarea', label: 'Note' },
        { name: 'due', type: 'date' },
        { name: 'owner', type: 'user', label: 'Owner' },
        { name: 'priority', type: 'select', options: [{ value: 'high' }] },
        { name: 'done', type: 'progress' },
    ],
});
const BOUND = action('bound', {
    params: [
        { field: 'reviewers' },
        { field: 'lines' },
        { name: 'one_reviewer', field: 'reviewers', multiple: false },
        { field: 'title' },
    ],
});
const OVERRIDDEN = action('overridden', { params: [{ field: 'members', objectOverride: 'crm_team' }] });
/** Fields the order and the team both have, declared differently: the run judges each by the order's. */
const SHARED = action('shared', {
    params: ['approvers', 'accounts', 'stage', 'score'].map((field) => ({ field, objectOverride: 'crm_team' })),
});
const SHARED_REQUIRED = action('shared_required', { params: [{ field: 'reason', objectOverride: 'crm_team' }] });
const FLOW_ACTION = action('start_flow', { type: 'flow', target: 'order_flow' });
const RECORD_FLOW_ACTION = action('start_record_flow', { type: 'flow', target: 'record_flow' });

const FLOW = {
    name: 'order_flow', type: 'autolaunched', nodes: [{ id: 'start', type: 'start' }],
    variables: [
        { name: 'rows', type: 'list', isInput: true },
        { name: 'payload', type: 'json', isInput: true },
        { name: 'title', type: 'text', isInput: true },
    ],
};
/** Inputs the author declares a record id (`objectName`), under every data type one is written with. */
const RECORD_INPUTS = { whole: 'record', thing: 'object', plain: 'text', linked: 'lookup', many: 'list', counted: 'number' };
const RECORD_FLOW = {
    name: 'record_flow', type: 'autolaunched', nodes: [{ id: 'start', type: 'start' }],
    variables: [
        ...Object.entries(RECORD_INPUTS).map(([name, type]) => ({ name, type, isInput: true, objectName: 'crm_team' })),
        // The control: a whole record, declared the id of none.
        { name: 'loose', type: 'record', isInput: true },
    ],
};

const OBJECTS: Record<string, any> = {
    [OBJECT]: {
        name: OBJECT, label: 'Order',
        fields: {
            title: { name: 'title', type: 'text', label: 'Title' },
            reviewers: { name: 'reviewers', type: 'user', multiple: true, label: 'Reviewers' },
            lines: { name: 'lines', type: 'repeater', label: 'Lines' },
            approvers: { name: 'approvers', type: 'user', label: 'Order approver' },
            accounts: { name: 'accounts', type: 'lookup', reference: OBJECT, multiple: true, label: 'Order accounts' },
            stage: { name: 'stage', type: 'select', options: [{ value: 'open' }, { value: 'closed' }], label: 'Order stage' },
            score: { name: 'score', type: 'number', label: 'Order score' },
            reason: { name: 'reason', type: 'text', required: true, label: 'Order reason' },
        },
        actions: [DECLARED, BOUND, OVERRIDDEN, SHARED, SHARED_REQUIRED, FLOW_ACTION, RECORD_FLOW_ACTION],
    },
    crm_team: {
        name: 'crm_team', label: 'Team',
        fields: {
            members: { name: 'members', type: 'user', multiple: true, label: 'Members', description: 'Everyone on the team' },
            approvers: { name: 'approvers', type: 'user', multiple: true, label: 'Team approvers', description: 'Who signs for the team' },
            accounts: { name: 'accounts', type: 'lookup', reference: OBJECT, label: 'Team account' },
            stage: { name: 'stage', type: 'select', options: [{ value: 'forming' }], label: 'Team stage' },
            score: { name: 'score', type: 'select', options: [{ value: 'low' }], label: 'Team score' },
            reason: { name: 'reason', type: 'text', label: 'Team reason' },
        },
    },
};

function boot() {
    const executeAction = vi.fn(async (_object: string, _action: string, _ctx: any) => ({ ok: true }));
    const schemaOf = (name: string) => OBJECTS[name];
    const ql: any = {
        executeAction,
        getSchema: schemaOf,
        // A script action is listed only when a handler is registered for it.
        listRegisteredActions: () => OBJECTS[OBJECT].actions.map((a: any) => ({ objectName: OBJECT, actionName: a.name })),
        registry: { getObject: schemaOf, getItem: () => undefined },
        find: vi.fn(async (_object: string, options?: any) => {
            const id = options?.filters?.[0]?.[2] ?? options?.where?.id;
            return [{ id: id ?? ID }];
        }),
        insert: vi.fn(), update: vi.fn(), delete: vi.fn(),
    };
    const metadata: any = {
        load: async () => null,
        loadDiagnosed: async () => ({ data: null, degraded: false, errors: [] }),
        loadMany: async () => [],
        listObjects: async () => Object.values(OBJECTS),
        getObject: async (name: string) => OBJECTS[name],
    };
    const executeFlow = vi.fn(async (_flow: string, _context: any) => ({ success: true, output: {} }));
    const automation = { execute: executeFlow, getFlow: async (name: string) => [FLOW, RECORD_FLOW].find((flow) => flow.name === name) ?? null };
    const services: Record<string, unknown> = { objectql: ql, data: ql, metadata, automation };
    const resolve = (name: string) => services[name] ?? null;
    const kernel: any = {
        getService: resolve, getServiceAsync: async (name: string) => resolve(name), context: { getService: resolve },
    };
    const dispatcher: any = new HttpDispatcher(kernel);
    /** The session of a member with no system permission. */
    const context: any = {
        request: {}, environmentId: 'platform',
        executionContext: { userId: 'usr_1', tenantId: 'org_1', positions: [], permissions: [], systemPermissions: [] },
    };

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
    const rest = async (name: string, params: Record<string, unknown>) =>
        (await dispatcher.handleActions(`/${OBJECT}/${name}/${ID}`, 'POST', { params }, context)).response;
    /** A host's own door (`dispatchAction`), under the posture of the caller it serves. */
    const host = (posture: 'rest' | 'ai', params: Record<string, unknown>, over: { confirm?: true } = {}) => dispatchAction(kernel, {
        executionContext: context.executionContext, environmentId: 'platform', objectName: OBJECT, actionName: 'declared', recordId: ID, params, posture, ...over,
    });
    return { executeAction, executeFlow, tool, rest, host };
}

describe('[#46717] the full rows of list_actions, read by a member over MCP', () => {
    const listed = async () => {
        const { isError, text } = await boot().tool('list_actions', { objectName: OBJECT });
        expect(isError).toBe(false);
        const rows = JSON.parse(text).actions as any[];
        return { text, params: (name: string) => rows.find((r) => r.name === name)?.params };
    };

    it('a declared param: lists, objects and `json` as what they take, the param\'s own words in front', async () => {
        const { params } = await listed();
        expect(params('declared')).toEqual([
            { name: 'lines', type: 'array', required: false, description: 'Lines — One row per product — List of objects' },
            { name: 'payload', type: 'object', required: false, description: 'Payload — JSON list or object: send the value itself, not its text' },
            { name: 'address', type: 'object', required: false, description: 'Address' },
            { name: 'place', type: 'object', required: false, description: 'Place — Object with lat and lng' },
            { name: 'watchers', type: 'array', required: false, description: 'Watchers — List of record ids' },
            { name: 'dossiers', type: 'array', required: false, description: 'List of record ids' },
            { name: 'channels', type: 'array', required: false, enum: ['email', 'sms'] },
            { name: 'attachments', type: 'array', required: false, description: 'List of file ids' },
            // The controls: what takes a string is listed as one, with no words added.
            { name: 'note', type: 'string', required: false, description: 'Note' },
            { name: 'due', type: 'string', required: false },
            { name: 'owner', type: 'string', required: false, description: 'Owner' },
            { name: 'priority', type: 'string', required: false, enum: ['high'] },
            { name: 'done', type: 'number', required: false },
        ]);
    });

    it('a param bound to a field takes the field\'s type and `multiple`; the param\'s own `multiple` wins', async () => {
        const { params } = await listed();
        expect(params('bound')).toEqual([
            { name: 'reviewers', type: 'array', required: false, description: 'Reviewers — List of record ids' },
            { name: 'lines', type: 'array', required: false, description: 'Lines — List of objects' },
            { name: 'one_reviewer', type: 'string', required: false, description: 'Reviewers' },
            { name: 'title', type: 'string', required: false, description: 'Title' },
        ]);
    });

    it('a param bound through `objectOverride` takes the field of the object it names', async () => {
        const { params } = await listed();
        expect(params('overridden')).toEqual([
            { name: 'members', type: 'array', required: false, description: 'Members — Everyone on the team — List of record ids' },
        ]);
    });

    it('a name both objects have: what to send is the own object\'s field, the words are the other object\'s', async () => {
        const { params } = await listed();
        expect(params('shared')).toEqual([
            { name: 'approvers', type: 'string', required: false, description: 'Team approvers — Who signs for the team' },
            { name: 'accounts', type: 'array', required: false, description: 'Team account — List of record ids' },
            { name: 'stage', type: 'string', required: false, description: 'Team stage', enum: ['open', 'closed'] },
            { name: 'score', type: 'number', required: false, description: 'Team score' },
        ]);
        expect(params('shared_required')).toEqual([{ name: 'reason', type: 'string', required: true, description: 'Team reason' }]);
    });

    it('a flow action that declares no params lists its flow\'s inputs the same way', async () => {
        const { params } = await listed();
        expect(params('start_flow')).toEqual([
            { name: 'rows', type: 'array', required: false },
            { name: 'payload', type: 'object', required: false, description: 'JSON list or object: send the value itself, not its text' },
            { name: 'title', type: 'string', required: false },
        ]);
    });

    it('a flow input that declares an `objectName` is listed as the record id it takes, whatever its type says', async () => {
        const { params, text } = await listed();
        expect(params('start_record_flow')).toEqual([
            ...['whole', 'thing', 'plain', 'linked', 'many'].map((name) => ({ name, type: 'string', required: false, description: 'Record id' })),
            { name: 'counted', type: 'number', required: false, description: 'Record id' },
            { name: 'loose', type: 'object', required: false },
        ]);
        expect(text).not.toContain('crm_team');
    });

    it.each(Object.keys(RECORD_INPUTS))('and the run takes that id, and refuses a record or a list there: %s', async (name) => {
        const run = (value: unknown) => {
            const door = boot();
            return door.tool('run_action', { actionName: 'start_record_flow', objectName: OBJECT, recordId: ID, params: { [name]: value } })
                .then((answer) => ({ ...answer, started: door.executeFlow.mock.calls.length }));
        };
        const id = await run('team_1');
        expect(id, id.text).toMatchObject({ isError: false, started: 1 });
        for (const value of [{ id: 'team_1' }, ['team_1']]) {
            const refused = await run(value);
            expect(refused).toMatchObject({ isError: true, started: 0 });
            expect(JSON.parse(refused.text).error).toMatchObject({ code: 'VALIDATION_FAILED', status: 400 });
        }
        // The control: undeclared, the same values reach the flow.
        const loose = boot();
        const answer = await loose.tool('run_action', { actionName: 'start_record_flow', objectName: OBJECT, recordId: ID, params: { loose: { id: 'team_1' } } });
        expect(answer.isError, answer.text).toBe(false);
        expect(loose.executeFlow.mock.calls[0][1].params).toMatchObject({ loose: { id: 'team_1' } });
    });

    it('a screen field that collects such an input gives its label, and the input still takes the id', () => {
        const input = { name: 'p', type: 'record', isInput: true, objectName: 'crm_team' };
        const screen = { id: 's', type: 'screen', config: { fields: [{ name: 'p', type: 'lookup', label: 'Team', reference: 'crm_team', required: true }] } };
        expect(summarizeFlowInputParams({ variables: [input], nodes: [screen] })).toEqual([
            { name: 'p', type: 'string', required: true, description: 'Team — Record id' },
        ]);
    });

    it('never names the object a reference points at', async () => {
        expect((await listed()).text).not.toContain(HIDDEN_OBJECT);
    });
});

describe('[#46717] an `objectOverride` param whose name both objects have: the run takes what is listed, and only that', () => {
    const rowOf = async (actionName: string, param: string) => {
        const { actions } = JSON.parse((await boot().tool('list_actions', { actionName })).text);
        return actions[0].params.find((p: any) => p.name === param);
    };
    /** The verdict of both doors, which must be one. */
    const runs = async (actionName: string, params: Record<string, unknown>) => {
        const viaRest = boot();
        const response = await viaRest.rest(actionName, params);
        const viaMcp = boot();
        const answer = await viaMcp.tool('run_action', { actionName, objectName: OBJECT, recordId: ID, params });
        const ran = response.status === 200;
        expect(viaRest.executeAction).toHaveBeenCalledTimes(ran ? 1 : 0);
        expect(viaMcp.executeAction).toHaveBeenCalledTimes(ran ? 1 : 0);
        expect(answer.isError).toBe(!ran);
        if (!ran) expect([response.status, response.body.error.code]).toEqual([400, 'VALIDATION_ERROR']);
        return ran;
    };

    it.each([
        // Own object's field / other object's field.
        ['one user / a list of users', 'approvers', { string: 'usr_1', array: ['usr_1'] }],
        ['a list of records / one record', 'accounts', { string: 'order_2', array: ['order_2'] }],
        ['a number / an option', 'score', { string: 'low', number: 1 }],
    ] as Array<[string, string, Partial<Record<Word, unknown>>]>)('%s', async (_what, param, values) => {
        const { type: listed } = await rowOf('shared', param);
        for (const [word, value] of Object.entries(values)) {
            expect(await runs('shared', { [param]: value }), word).toBe(word === listed);
        }
    });

    it('the listed options are the ones the run takes, and `required` is the run\'s', async () => {
        const { enum: options } = await rowOf('shared', 'stage');
        for (const stage of ['open', 'closed', 'forming']) expect(await runs('shared', { stage }), stage).toBe(options.includes(stage));
        expect((await rowOf('shared_required', 'reason')).required).toBe(true);
        expect(await runs('shared_required', {})).toBe(false);
        expect(await runs('shared_required', { reason: 'late' })).toBe(true);
    });

    it('with no own field of that name the row is the other object\'s field, and the declared contract judges no shape', () => {
        const params = [{ field: 'score', objectOverride: 'crm_team' }];
        const row = summarizeActionParams({ params }, { name: OBJECT, fields: {} }, undefined, (name) => OBJECTS[name])[0];
        expect(row).toEqual({ name: 'score', type: 'string', required: false, description: 'Team score', enum: ['low'] });
        for (const score of ['low', 'other', 1, { a: 1 }]) {
            expect(enforceActionParams({} as any, { name: 'a', params }, { name: OBJECT, fields: {} }, { score }, {})).toBeNull();
        }
    });
});

describe('[#46717] a list or an object sent as JSON text is refused with what to send', () => {
    const LINES = [{ product: 'p_1', quantity: 2 }];
    const CASES: Array<[string, Record<string, unknown>, string]> = [
        ['a repeater', { lines: JSON.stringify(LINES) },
            'Action param "lines" (repeater): Invalid input: expected array, received string. Send a list of objects: the list itself, not its JSON text'],
        ['a list of users', { watchers: '["usr_1"]' },
            'Action param "watchers" (user): Invalid input: expected array, received string. Send a list of record ids: the list itself, not its JSON text'],
        ['an address', { address: '{"city":"Lyon"}' },
            'Action param "address" (address): Invalid input: expected object, received string. Send an object: the object itself, not its JSON text'],
        ['one id where a list is taken', { watchers: 'usr_1' },
            'Action param "watchers" (user): Invalid input: expected array, received string. Send a list of record ids'],
    ];

    it.each(CASES)('%s: 400 VALIDATION_ERROR at REST, the same sentence over MCP, and no body', async (_what, params, message) => {
        const viaRest = boot();
        const response = await viaRest.rest('declared', params);
        expect(response.status).toBe(400);
        expect(response.body.error.code).toBe('VALIDATION_ERROR');
        expect(response.body.error.message).toBe(`Invalid action params: ${message}`);
        expect(viaRest.executeAction).not.toHaveBeenCalled();

        const viaMcp = boot();
        const answer = await viaMcp.tool('run_action', { actionName: 'declared', objectName: OBJECT, recordId: ID, params });
        expect(answer.isError).toBe(true);
        expect(answer.text).toContain(JSON.stringify(message).slice(1, -1));
        expect(viaMcp.executeAction).not.toHaveBeenCalled();
    });

    it('CONTROL — the same values as they are run the body, at both doors', async () => {
        const params = { lines: LINES, watchers: ['usr_1'], address: { city: 'Lyon' }, payload: LINES };
        const viaRest = boot();
        expect((await viaRest.rest('declared', params)).status).toBe(200);
        expect(viaRest.executeAction.mock.calls[0][2].params).toMatchObject(params);

        const viaMcp = boot();
        const answer = await viaMcp.tool('run_action', { actionName: 'declared', objectName: OBJECT, recordId: ID, params });
        expect(answer.isError).toBe(false);
        expect(viaMcp.executeAction.mock.calls[0][2].params).toMatchObject(params);
    });

});

describe('[#46717] a `json` param refuses the text of a list or an object from an agent, and nobody else', () => {
    const LINES = [{ product: 'p_1', quantity: 2 }];
    const run = (door: ReturnType<typeof boot>, payload: unknown) =>
        door.tool('run_action', { actionName: 'declared', objectName: OBJECT, recordId: ID, params: { payload } });

    it.each([
        ['a list', JSON.stringify(LINES), 'expected array, received string. Send the list itself, not its JSON text'],
        ['an object', '{"city":"Lyon"}', 'expected object, received string. Send the object itself, not its JSON text'],
    ])('%s as text over MCP: 400 VALIDATION_ERROR, and no body', async (_what, payload, detail) => {
        const door = boot();
        const answer = await run(door, payload);
        expect(answer.isError).toBe(true);
        expect(JSON.parse(answer.text).error).toMatchObject({
            code: 'VALIDATION_ERROR', status: 400,
            message: expect.stringContaining(`Action param "payload" (json): Invalid input: ${detail}`),
        });
        expect(door.executeAction).not.toHaveBeenCalled();
    });

    it('a host door that runs an action for an agent refuses it too, and the same door for a person does not', async () => {
        const payload = JSON.stringify(LINES);
        const agent = boot();
        const refused = await agent.host('ai', { payload });
        expect(refused.status).toBe(400);
        expect(refused.body.error).toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringContaining('Send the list itself') });
        // The call an approval runs: one that was waiting with a list as text when the rule arrived.
        expect((await agent.host('ai', { payload }, { confirm: true })).body.error).toMatchObject({ code: 'VALIDATION_ERROR' });
        expect(agent.executeAction).not.toHaveBeenCalled();

        const person = boot();
        expect((await person.host('rest', { payload })).status).toBe(200);
        expect((person.executeAction.mock.calls[0] as any[])[2].params).toMatchObject({ payload });
    });

    it('`OS_ALLOW_LAX_ACTION_PARAMS=1` turns it into a warning, as it does every other refusal of a param', async () => {
        const payload = JSON.stringify(LINES);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.stubEnv('OS_ALLOW_LAX_ACTION_PARAMS', '1');
        try {
            const door = boot();
            expect((await run(door, payload)).isError).toBe(false);
            expect(door.executeAction.mock.calls[0][2].params).toMatchObject({ payload });
            expect(warn.mock.calls.flat().join(' ')).toContain('Send the list itself');
        } finally {
            vi.unstubAllEnvs();
            warn.mockRestore();
        }
    });

    it('CONTROL — every other value reaches the body over MCP as it was sent', async () => {
        for (const payload of [LINES, { city: 'Lyon' }, 'hello', '12', 'true', '[draft] order', 12]) {
            const door = boot();
            expect((await run(door, payload)).isError, JSON.stringify(payload)).toBe(false);
            expect(door.executeAction.mock.calls[0][2].params).toMatchObject({ payload });
        }
    });

    it('CONTROL — an input of a flow whose action declares no params is no declared param: it reaches the flow as sent', async () => {
        const door = boot();
        const payload = JSON.stringify(LINES);
        const answer = await door.tool('run_action', { actionName: 'start_flow', objectName: OBJECT, recordId: ID, params: { payload } });
        expect(answer.isError, answer.text).toBe(false);
        expect(door.executeFlow.mock.calls[0][1].params).toMatchObject({ payload });
    });

    it('CONTROL — at REST the text reaches the body as text, as before', async () => {
        const { rest, executeAction } = boot();
        const payload = JSON.stringify(LINES);
        expect((await rest('declared', { payload })).status).toBe(200);
        expect(executeAction.mock.calls[0][2].params).toMatchObject({ payload });
    });
});
