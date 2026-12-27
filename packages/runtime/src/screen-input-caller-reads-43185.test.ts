// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43185, ruling 8013996529] The record ids a screen's answer names are read
 * in the caller's own scope before the flow continues on them, at every door.
 *
 * ## The defect
 *
 * The doors that start an action read the record ids in its declared params as
 * the caller (#40212). A resumed screen carries ids too, and nothing read
 * them: a person who posts to the resume door, and draws no picker, could hand
 * a flow that runs as the system the id of a record they cannot see. A start
 * that fills the screen's fields ahead of the pause skipped the screen with
 * the same id.
 *
 * ## What is pinned
 *
 *  1. REST resume, MCP `resume_run` and its host door: a `lookup` value the
 *     caller cannot read is `404 RECORD_NOT_FOUND`, the engine is never asked,
 *     and the same run then resumes on a readable id. A hidden row and an id
 *     naming nothing are one answer.
 *  2. An object form's saved id is read from the form's own object.
 *  3. The flow's `runAs` is not asked: a run as the user is read too.
 *  4. A confirmation-gated `resume_run` is refused before anybody is asked.
 *  5. A start that answers the screen ahead of its pause is read the same and
 *     starts no run, at every door that starts a flow by name: a flow action
 *     (REST and MCP), with no params or with the id in a declared `text` one,
 *     both trigger routes, and a declared flow endpoint. A param whose author
 *     wrote `checkAsCaller: false` is not read.
 *  6. What stays: the system caller is not read; a screen, a field and a pause
 *     that name no record read nothing.
 *
 * The automation double keeps paused runs as the engine does, so "still
 * paused" is read off the run and proved by the resume that then completes it.
 * Reads are the real `callData` over rows scoped by owner.
 */

import { describe, it, expect, vi } from 'vitest';

// Paid at collection: the source under test loads it on first use (`check:test-source-alias`).
import '@objectstack/metadata';
import { ACTION_CONFIRMATION_SERVICE, type ScreenSpec } from '@objectstack/spec/contracts';
import { HttpDispatcher } from './http-dispatcher.js';
import { dispatchActionResume } from './action-dispatch.js';
import { flowDeclaredRecordReads } from './flow-start-admission.js';
import { refuseUnreadableScreenInput } from './screen-input-caller-reads.js';
import { callData } from './action-execution.js';
import { buildEndpointExecutionContext, executeEndpointTarget } from './endpoint-executor.js';
import { ApiEndpointSchema } from '@objectstack/spec/api';

const CASE = 'crm_case';
const ARTICLE = 'crm_article';
const MEMBER = 'usr_member';
const OTHER = 'usr_other';
const CASE_ID = 'case_1';
const MINE = 'article_mine';
const HIDDEN = 'article_hidden';
const GHOST = 'article_ghost';

const FLAT: ScreenSpec = {
    nodeId: 'ask',
    title: 'Resolve',
    fields: [
        { name: 'article', label: 'Article', type: 'lookup', reference: ARTICLE },
        { name: 'note', label: 'Note', type: 'text' },
    ],
};
const FORM: ScreenSpec = { nodeId: 'form', kind: 'object-form', title: 'Article', objectName: ARTICLE, idVariable: 'articleId', fields: [] };
/** A run suspended before a lookup had to name its object. */
const UNNAMED: ScreenSpec = { nodeId: 'ask', title: 'Old', fields: [{ name: 'article', label: 'Article', type: 'lookup' }] };

const screenNode = (screen: ScreenSpec) => ({
    id: screen.nodeId, type: 'screen', label: screen.title,
    config: screen.kind === 'object-form'
        ? { objectName: screen.objectName, idVariable: screen.idVariable }
        : { title: screen.title, fields: screen.fields },
});
const flowOf = (name: string, screen: ScreenSpec | null, runAs: 'system' | 'user') => ({
    name, label: name, type: 'screen', status: 'active', runAs,
    variables: ['article', 'note'].map((input) => ({ name: input, type: 'text', isInput: true })),
    nodes: [{ id: 'start', type: 'start', label: 'Start' }, ...(screen ? [screenNode(screen)] : []), { id: 'end', type: 'end', label: 'End' }],
    edges: [],
});

/** Each flow with the screen its run pauses on; `null` is a pause that shows no screen. */
const SCREENS: Record<string, ScreenSpec | null> = {
    resolve_system: FLAT, resolve_user: FLAT, resolve_gated: FLAT, resolve_form: FORM, resolve_unnamed: UNNAMED, resolve_wait: null,
};
const FLOWS: Record<string, any> = Object.fromEntries(
    Object.entries(SCREENS).map(([name, screen]) => [name, flowOf(name, screen, name === 'resolve_user' ? 'user' : 'system')]),
);

/** A flow with no screen of its own, handing its input to one that has. */
FLOWS.resolve_parent = {
    ...flowOf('resolve_parent', null, 'user'),
    nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'sub', type: 'subflow', label: 'Sub', config: { flowName: 'resolve_system', input: { article: { dialect: 'cel', source: 'article' } } } },
        { id: 'end', type: 'end', label: 'End' },
    ],
};

/**
 * A flow whose screen asks for an article under `field`, followed by `iterating`:
 * a `loop` or `map` node. The screen comes first, so a start that answers it
 * answers it with the caller's own value, whatever the node binds later.
 */
const screenThenIterating = (name: string, field: string, iterating: { type: 'loop' | 'map'; config: Record<string, unknown> }) => ({
    ...flowOf(name, null, 'system'),
    variables: [field, 'note'].map((input) => ({ name: input, type: 'text', isInput: true })),
    nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        screenNode({ ...FLAT, fields: [{ name: field, label: 'Article', type: 'lookup', reference: ARTICLE }, FLAT.fields[1]!] }),
        { id: 'each', label: 'Each', ...iterating },
        { id: 'end', type: 'end', label: 'End' },
    ],
});
/** The screen field each such flow asks for, by flow: the name a later node binds, or (the control) one it does not. */
const ITERATING_FIELDS: Record<string, string> = {
    resolve_loop_item: 'article',
    resolve_loop_index: 'article',
    resolve_map_item: 'item',
    resolve_map_index: 'article',
    resolve_loop_other: 'article',
};
FLOWS.resolve_loop_item = screenThenIterating('resolve_loop_item', 'article',
    { type: 'loop', config: { collection: [], iteratorVariable: 'article', body: { nodes: [], edges: [] } } });
FLOWS.resolve_loop_index = screenThenIterating('resolve_loop_index', 'article',
    { type: 'loop', config: { collection: [], iteratorVariable: 'entry', indexVariable: 'article', body: { nodes: [], edges: [] } } });
// A `map` that names no item variable binds `item`.
FLOWS.resolve_map_item = screenThenIterating('resolve_map_item', 'item',
    { type: 'map', config: { collection: [], flowName: 'resolve_user' } });
FLOWS.resolve_map_index = screenThenIterating('resolve_map_index', 'article',
    { type: 'map', config: { collection: [], flowName: 'resolve_user', iteratorVariable: 'entry', indexVariable: 'article' } });
FLOWS.resolve_loop_other = screenThenIterating('resolve_loop_other', 'article',
    { type: 'loop', config: { collection: [], iteratorVariable: 'entry', body: { nodes: [], edges: [] } } });

const ACTIONS: any[] = Object.keys(FLOWS).map((name) => ({
    name, label: name, objectName: CASE, type: 'flow', target: name,
    ai: { exposed: true, description: name, ...(name === 'resolve_gated' ? { requiresConfirmation: true } : {}) },
}));
/** The same flow behind an action that declares its params, one per way to type the id's param. */
const declared = (name: string, target: string, param: Record<string, unknown>, paramName = 'article') => ({
    name, label: name, objectName: CASE, type: 'flow', target,
    params: [{ name: paramName, label: 'Article', ...param }],
});
ACTIONS.push(
    declared('resolve_system_text', 'resolve_system', { type: 'text' }),
    declared('resolve_user_text', 'resolve_user', { type: 'text' }),
    declared('resolve_exempt', 'resolve_system', { type: 'lookup', reference: ARTICLE, checkAsCaller: false }),
    ...Object.entries(ITERATING_FIELDS).map(([flow, field]) => declared(`${flow}_text`, flow, { type: 'text' }, field)),
    declared('resolve_loop_item_exempt', 'resolve_loop_item', { type: 'lookup', reference: ARTICLE, checkAsCaller: false }),
);
const CASE_DEF = { name: CASE, fields: {}, actions: ACTIONS };
const schemaOf = (n: string) => (n === CASE ? CASE_DEF : n === ARTICLE ? { name: ARTICLE, fields: {} } : undefined);

const ec = (userId: string, extra: Record<string, unknown> = {}): { isSystem?: boolean; [key: string]: unknown } =>
    ({ userId, tenantId: 'org_1', positions: [], permissions: [], systemPermissions: [], ...extra });

function boot() {
    const rows: Record<string, Array<{ id: string; owner: string }>> = {
        [CASE]: [{ id: CASE_ID, owner: MEMBER }],
        [ARTICLE]: [{ id: MINE, owner: MEMBER }, { id: HIDDEN, owner: OTHER }],
    };
    const ql: any = {
        executeAction: vi.fn(),
        getSchema: schemaOf,
        registry: { getObject: schemaOf, getItem: () => undefined },
        find: vi.fn(async (object: string, options?: any) => (rows[object] ?? []).filter((r) =>
            (options?.where?.id === undefined || r.id === options.where.id)
            && (options?.context?.isSystem === true || r.owner === options?.context?.userId))),
        insert: vi.fn(), update: vi.fn(), delete: vi.fn(),
    };
    const runs = new Map<string, { flowName: string; status: string; ctx: any; answer?: unknown }>();
    const automation = {
        handlerReady: true,
        getFlow: vi.fn(async (name: string) => FLOWS[name] ?? null),
        execute: vi.fn(async (flowName: string, ctx: any) => {
            const runId = `run_${runs.size + 1}`;
            runs.set(runId, { flowName, status: 'paused', ctx });
            return { success: true, status: 'paused', runId, durationMs: 1, screen: SCREENS[flowName] ?? undefined };
        }),
        getRun: vi.fn(async (runId: string) => {
            const run = runs.get(runId);
            return run ? {
                id: runId, flowName: run.flowName, status: run.status, startedAt: '2026-12-24T00:00:00.000Z', steps: [],
                trigger: { type: 'manual', userId: run.ctx?.userId, object: run.ctx?.object, recordId: run.ctx?.record?.id },
            } : null;
        }),
        getSuspendedScreen: vi.fn(async (runId: string, _options?: { strict?: boolean }): Promise<any> => {
            const run = runs.get(runId);
            return run?.status === 'paused' ? SCREENS[run.flowName] : null;
        }),
        resume: vi.fn(async (runId: string, signal: any) => {
            const run = runs.get(runId)!;
            run.status = 'completed';
            run.answer = signal?.variables;
            return { success: true, status: 'completed', output: {}, durationMs: 1 };
        }),
    };
    const metadata = {
        load: vi.fn(async () => null),
        loadDiagnosed: vi.fn(async () => ({ data: null, degraded: false, errors: [] })),
        loadMany: vi.fn(async () => []),
        listObjects: vi.fn(async () => [CASE_DEF]),
        getObject: vi.fn(async (n: string) => schemaOf(n)),
    };
    const confirmation = { submit: vi.fn(async () => ({ pendingId: 'pa_1' })) };
    const services: Record<string, unknown> = { objectql: ql, data: ql, metadata, automation, [ACTION_CONFIRMATION_SERVICE]: confirmation };
    const resolve = (n: string): unknown => services[n];
    const kernel: any = { getService: resolve, getServiceAsync: async (n: string) => resolve(n), context: { getService: resolve } };
    const dispatcher = new HttpDispatcher(kernel);
    const context = (principal: Record<string, unknown>): any => ({ request: {}, environmentId: 'platform', executionContext: principal });
    const bridge = (principal: Record<string, unknown> = ec(MEMBER)) => (dispatcher as any).buildMcpBridge(context(principal));
    return {
        ql, automation, runs, confirmation, bridge,
        /** A run of `flowName`, started by the member on their own case and paused. */
        pause: async (flowName: string): Promise<string> => (await automation.execute(flowName, {
            userId: MEMBER, object: CASE, record: { id: CASE_ID },
        })).runId,
        restResume: async (flowName: string, runId: string, body: unknown, principal: Record<string, unknown> = ec(MEMBER)) =>
            (await dispatcher.handleAutomation(`/${flowName}/runs/${runId}/resume`, 'POST', body, context(principal))).response as any,
        hostResume: async (runId: string, extra: Record<string, unknown>) =>
            await dispatchActionResume(kernel, { executionContext: ec(MEMBER), environmentId: 'platform', runId, ...extra } as any) as any,
        restAction: async (name: string, params: Record<string, unknown>, principal: Record<string, unknown> = ec(MEMBER)) =>
            ((await (dispatcher as any).handleActions(`/${CASE}/${name}/${CASE_ID}`, 'POST', { params }, context(principal))) as any).response,
        trigger: async (path: string, body: Record<string, unknown>, principal: Record<string, unknown> = ec(MEMBER)) =>
            (await dispatcher.handleAutomation(path, 'POST', body, context(principal))).response as any,
        endpoint: async (flowName: string, body: Record<string, unknown>) => {
            const endpoint = ApiEndpointSchema.parse({ name: 'resolve', path: '/api/v1/apps/cases/resolve', method: 'POST', type: 'flow', target: flowName });
            const deps: any = { resolveService: async () => undefined, getObjectQL: async () => ql };
            return await executeEndpointTarget(
                buildEndpointExecutionContext({
                    request: { method: 'POST', path: endpoint.path, query: {}, headers: {}, body },
                    match: { endpoint, params: {} }, executionContext: ec(MEMBER) as any, environmentId: 'platform',
                }),
                {
                    automationService: automation as any,
                    callData: (action, params, dataDriver, scopeId, execCtx) => callData(deps, context(ec(MEMBER)), action, params, dataDriver, scopeId, execCtx),
                },
            );
        },
        /** The article ids read, in order. */
        articleReads: () => ql.find.mock.calls.filter((c: any[]) => c[0] === ARTICLE).map((c: any[]) => c[1]?.where?.id),
    };
}

type Rig = ReturnType<typeof boot>;

async function thrown(p: Promise<unknown>): Promise<{ status: unknown; code: unknown; message: string }> {
    try {
        await p;
    } catch (err: any) {
        return { status: err?.status, code: err?.code, message: String(err?.message) };
    }
    throw new Error('expected the call to be refused, and it resolved');
}
const served = (response: any) => ({
    status: response?.status, code: response?.body?.error?.code, message: String(response?.body?.error?.message ?? ''),
});

/** The two resume doors a person reaches, each answered in one shape. */
const DOORS: Array<[string, (h: Rig, flow: string, runId: string, values: Record<string, unknown>) => Promise<{ status: unknown; code?: unknown; message?: string }>]> = [
    ['REST resume', async (h, flow, runId, values) => served(await h.restResume(flow, runId, { inputs: values }))],
    ['MCP resume_run', async (h, _flow, runId, values) => {
        let refusal: { status: unknown; code: unknown; message: string } | undefined;
        await h.bridge().resumeRun(runId, { values }).catch((err: any) => { refusal = { status: err?.status, code: err?.code, message: String(err?.message) }; });
        return refusal ?? { status: 200 };
    }],
];

/** The member as the platform builds a person's context: with the organizations they are a member of. */
const PERSON = ec(MEMBER, { accessible_org_ids: ['org_1'] });
/** Each door as that person. */
const PERSON_DOORS: Array<[string, (h: Rig, runId: string, values: Record<string, unknown>) => Promise<{ status: unknown; code?: unknown }>]> = [
    ['REST resume', async (h, runId, values) =>
        served(await h.restResume('resolve_system', runId, { inputs: values }, PERSON))],
    ['MCP resume_run', async (h, runId, values) => {
        try {
            await h.bridge(PERSON).resumeRun(runId, { values });
            return { status: 200 };
        } catch (err: any) {
            return { status: err?.status, code: err?.code };
        }
    }],
];

describe.each(PERSON_DOORS)('[#43185] %s asks a person\'s membership of the run\'s organization before it reads the screen', (_door, resume) => {
    const outage = () => { throw Object.assign(new Error('The store could not be read.'), { code: 'STORE_UNAVAILABLE', status: 503 }); };
    const bootStored = () => {
        const h = boot();
        const organization = vi.fn(async (_runId: string): Promise<{ organizationId: string }> => ({ organizationId: 'org_1' }));
        Object.assign(h.automation, { suspendedRunOrganization: organization });
        return { ...h, organization };
    };

    it('a store that is down is 503 there: no screen and no record is read, and the run stays paused', async () => {
        const h = bootStored();
        const runId = await h.pause('resolve_system');
        const read = h.automation.getSuspendedScreen.getMockImplementation()!;
        h.organization.mockImplementation(async () => outage());
        h.automation.getSuspendedScreen.mockImplementation(async () => outage());

        const refused = await resume(h, runId, { article: HIDDEN });
        expect(refused).toMatchObject({ status: 503, code: 'STORE_UNAVAILABLE' });
        expect(h.automation.getSuspendedScreen).not.toHaveBeenCalled();
        expect(h.articleReads()).toEqual([]);
        expect(h.automation.resume).not.toHaveBeenCalled();
        expect(h.runs.get(runId)?.status).toBe('paused');

        h.organization.mockImplementation(async () => ({ organizationId: 'org_1' }));
        h.automation.getSuspendedScreen.mockImplementation(read);
        expect(await resume(h, runId, { article: MINE })).toMatchObject({ status: 200 });
    });

    it('a store that fails after that check is 503, and a hidden record is 404', async () => {
        const h = bootStored();
        const runId = await h.pause('resolve_system');
        const read = h.automation.getSuspendedScreen.getMockImplementation()!;
        h.automation.getSuspendedScreen.mockImplementation(async () => outage());
        expect(await resume(h, runId, { article: MINE })).toMatchObject({ status: 503, code: 'STORE_UNAVAILABLE' });

        h.automation.getSuspendedScreen.mockImplementation(read);
        expect(await resume(h, runId, { article: HIDDEN })).toMatchObject({ status: 404, code: 'RECORD_NOT_FOUND' });
        expect(h.organization).toHaveBeenCalledTimes(2);
        expect(h.automation.resume).not.toHaveBeenCalled();
    });
});

describe.each(DOORS)('[#43185] %s reads the records a screen\'s answer names as the caller', (_door, resume) => {
    it.each(['resolve_system', 'resolve_user'])('%s: a hidden record is 404, the run stays paused, and a readable one then completes it', async (flow) => {
        const h = boot();
        const runId = await h.pause(flow);

        const refused = await resume(h, flow, runId, { article: HIDDEN, note: 'x' });
        expect(refused).toMatchObject({ status: 404, code: 'RECORD_NOT_FOUND' });
        expect(refused.message).toContain(HIDDEN);
        expect(h.automation.resume).not.toHaveBeenCalled();
        expect(h.runs.get(runId)?.status).toBe('paused');

        expect(await resume(h, flow, runId, { article: MINE, note: 'x' })).toMatchObject({ status: 200 });
        expect(h.runs.get(runId)).toMatchObject({ status: 'completed', answer: { article: MINE, note: 'x' } });
    });

    it('a store that cannot say which screen the run is on is 503, and the answer never reaches the engine', async () => {
        const h = boot();
        const runId = await h.pause('resolve_system');
        const read = h.automation.getSuspendedScreen.getMockImplementation()!;
        // The engine's two readings of one outage: `null` by default, thrown under `strict`.
        h.automation.getSuspendedScreen.mockImplementation(async (_id: string, options?: { strict?: boolean }) => {
            if (options?.strict) throw Object.assign(new Error('The screen could not be read.'), { code: 'STORE_UNAVAILABLE', status: 503 });
            return null;
        });

        const refused = await resume(h, 'resolve_system', runId, { article: MINE });
        expect(refused).toMatchObject({ status: 503, code: 'STORE_UNAVAILABLE' });
        expect(h.automation.resume).not.toHaveBeenCalled();

        h.automation.getSuspendedScreen.mockImplementation(read);
        expect(await resume(h, 'resolve_system', runId, { article: MINE })).toMatchObject({ status: 200 });
    });

    it('a hidden record and an id naming nothing are one answer', async () => {
        const h = boot();
        const runId = await h.pause('resolve_system');
        const hidden = await resume(h, 'resolve_system', runId, { article: HIDDEN });
        const ghost = await resume(h, 'resolve_system', runId, { article: GHOST });

        expect({ ...ghost, message: ghost.message?.replace(GHOST, '<ID>') })
            .toEqual({ ...hidden, message: hidden.message?.replace(HIDDEN, '<ID>') });
    });

    it('an object form\'s saved id is read from the form\'s object', async () => {
        const h = boot();
        const runId = await h.pause('resolve_form');

        expect(await resume(h, 'resolve_form', runId, { articleId: HIDDEN })).toMatchObject({ status: 404, code: 'RECORD_NOT_FOUND' });
        expect(h.automation.resume).not.toHaveBeenCalled();
        expect(await resume(h, 'resolve_form', runId, { articleId: MINE })).toMatchObject({ status: 200 });
        expect(h.articleReads()).toEqual([HIDDEN, MINE]);
    });

    it('a value that is no id is 400, one hidden id in a list is 404, and neither reaches the engine', async () => {
        const h = boot();
        const runId = await h.pause('resolve_system');

        expect(await resume(h, 'resolve_system', runId, { article: { id: HIDDEN } })).toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
        expect(await resume(h, 'resolve_system', runId, { article: [MINE, HIDDEN] })).toMatchObject({ status: 404, code: 'RECORD_NOT_FOUND' });
        expect(h.automation.resume).not.toHaveBeenCalled();
    });

    it('a lookup that names no object declines 503 rather than hand its id on unread', async () => {
        const h = boot();
        const runId = await h.pause('resolve_unnamed');

        expect(await resume(h, 'resolve_unnamed', runId, { article: MINE })).toMatchObject({ status: 503 });
        expect(h.automation.resume).not.toHaveBeenCalled();
    });

    it.each([[{ note: 'only text' }], [{ article: '', note: 'x' }], [{ article: null }], [{}]])('CONTROL: %o names no record, reads none and resumes', async (values) => {
        const h = boot();
        const runId = await h.pause('resolve_system');

        expect(await resume(h, 'resolve_system', runId, values)).toMatchObject({ status: 200 });
        expect(h.articleReads()).toEqual([]);
    });
});

describe('[#43185] what is particular to one resume door', () => {
    it('REST: `variables`, the alias of `inputs`, is read too', async () => {
        const h = boot();
        const runId = await h.pause('resolve_system');

        expect(served(await h.restResume('resolve_system', runId, { variables: { article: HIDDEN } }))).toMatchObject({ status: 404, code: 'RECORD_NOT_FOUND' });
        expect(h.automation.resume).not.toHaveBeenCalled();
    });

    it('REST: an answer for a screen the run has left is not read against the one it shows: the engine refuses it 409', async () => {
        const h = boot();
        const runId = await h.pause('resolve_system');
        h.automation.resume.mockImplementationOnce(async () =>
            ({ success: false, code: 'RESUME_IN_PROGRESS', error: `Run '${runId}' has moved on` }) as any);

        expect(served(await h.restResume('resolve_system', runId, { inputs: { article: HIDDEN }, screenNodeId: 'earlier' })))
            .toMatchObject({ status: 409, code: 'RESUME_IN_PROGRESS' });
        expect(h.articleReads()).toEqual([]);
        expect(h.automation.resume).toHaveBeenCalledWith(runId, expect.objectContaining({ screenNodeId: 'earlier' }));

        // The screen it shows, named or not, is read as before.
        for (const named of [{ screenNodeId: FLAT.nodeId }, {}]) {
            expect(served(await h.restResume('resolve_system', runId, { inputs: { article: HIDDEN }, ...named })))
                .toMatchObject({ status: 404, code: 'RECORD_NOT_FOUND' });
        }
        expect(h.automation.resume).toHaveBeenCalledTimes(1);
    });

    it('REST: the system caller is not read', async () => {
        const h = boot();
        const runId = await h.pause('resolve_system');

        expect((await h.restResume('resolve_system', runId, { inputs: { article: HIDDEN } }, { isSystem: true })).status).toBe(200);
        expect(h.articleReads()).toEqual([]);
    });

    it('REST: a pause that shows no screen resumes as before', async () => {
        const h = boot();
        const runId = await h.pause('resolve_wait');

        expect((await h.restResume('resolve_wait', runId, { inputs: { article: HIDDEN } })).status).toBe(200);
        expect(h.articleReads()).toEqual([]);
    });

    it('REST: a run of another flow is not found as before, and nothing is read', async () => {
        const h = boot();
        const runId = await h.pause('resolve_system');

        const foreign = await h.restResume('resolve_form', runId, { inputs: { article: HIDDEN } });
        expect(foreign.status).toBe(404);
        expect(foreign.body.error.code).toBe('RUN_NOT_FOUND');
        expect(h.articleReads()).toEqual([]);
    });

    it('MCP: a gated resume naming a hidden record asks nobody; a readable one is handed off', async () => {
        const h = boot();
        const runId = await h.pause('resolve_gated');

        expect(await thrown(h.bridge().resumeRun(runId, { values: { article: HIDDEN } }))).toMatchObject({ status: 404, code: 'RECORD_NOT_FOUND' });
        expect(h.confirmation.submit).not.toHaveBeenCalled();

        expect(await h.bridge().resumeRun(runId, { values: { article: MINE } })).toMatchObject({ status: 'pending_confirmation' });
        expect(h.confirmation.submit).toHaveBeenCalledTimes(1);
        expect(h.automation.resume).not.toHaveBeenCalled();
    });

    it('host door: the approved resume reads the ids again as the approver', async () => {
        const h = boot();
        const runId = await h.pause('resolve_gated');

        const refused = await h.hostResume(runId, { confirm: true, values: { article: HIDDEN } });
        expect(served(refused)).toMatchObject({ status: 404, code: 'RECORD_NOT_FOUND' });
        expect(h.automation.resume).not.toHaveBeenCalled();

        expect((await h.hostResume(runId, { confirm: true, values: { article: MINE } })).status).toBe(200);
        expect(h.runs.get(runId)?.status).toBe('completed');
    });
});

/** Every door that starts a flow by name, each answered in one shape. */
const STARTS: Array<[string, (h: Rig, flow: string, params: Record<string, unknown>) => Promise<{ status: unknown; code?: unknown }>]> = [
    ['REST action', async (h, flow, params) => served(await h.restAction(flow, params))],
    ['MCP run_action', async (h, flow, params) => {
        let refusal: { status: unknown; code: unknown } | undefined;
        await h.bridge().runAction(flow, { recordId: CASE_ID, params }).catch((err: any) => { refusal = { status: err?.status, code: err?.code }; });
        return refusal ?? { status: 200 };
    }],
    ['REST action with a declared text param', async (h, flow, params) => served(await h.restAction(`${flow}_text`, params))],
    ['POST /automation/:name/trigger', async (h, flow, params) => served(await h.trigger(`/${flow}/trigger`, { params }))],
    ['POST /automation/trigger/:name', async (h, flow, params) => served(await h.trigger(`/trigger/${flow}`, { params }))],
    ['a trigger with a flat body', async (h, flow, params) => served(await h.trigger(`/${flow}/trigger`, params))],
    ['a declared flow endpoint', async (h, flow, params) => served(await h.endpoint(flow, params))],
];

describe('[#43185] a start that answers the screen ahead of its pause is read the same, at every door', () => {
    describe.each(STARTS)('%s', (_door, start) => {
        it.each(['resolve_system', 'resolve_user'])('%s: a hidden record is 404 and starts no run; a readable one starts it', async (flow) => {
            const h = boot();

            expect(await start(h, flow, { article: HIDDEN })).toMatchObject({ status: 404, code: 'RECORD_NOT_FOUND' });
            expect(h.automation.execute).not.toHaveBeenCalled();

            expect(await start(h, flow, { article: MINE })).toMatchObject({ status: 200 });
            expect(h.automation.execute).toHaveBeenCalledTimes(1);
            expect(h.automation.execute.mock.calls[0]![1].params).toMatchObject({ article: MINE });
        });

        it('CONTROL: a launch that answers none of the screen\'s fields reads no article and starts', async () => {
            const h = boot();

            expect(await start(h, 'resolve_system', {})).toMatchObject({ status: 200 });
            expect(h.articleReads()).toEqual([]);
        });
    });

    // A `text` param carries one string: the param contract refuses the rest upstream.
    describe.each(STARTS.filter(([door]) => !door.includes('text param')))('%s: the value\'s shape', (_door, start) => {
        it('a list is read id by id, as the resume doors read one', async () => {
            const h = boot();

            expect(await start(h, 'resolve_system', { article: [MINE, HIDDEN] })).toMatchObject({ status: 404, code: 'RECORD_NOT_FOUND' });
            expect(h.automation.execute).not.toHaveBeenCalled();
            expect(h.articleReads()).toEqual([MINE, HIDDEN]);
        });

        it('a value that is no id is VALIDATION_FAILED and starts no run', async () => {
            const h = boot();

            expect(await start(h, 'resolve_system', { article: { id: HIDDEN } })).toMatchObject({ code: 'VALIDATION_FAILED' });
            expect(h.automation.execute).not.toHaveBeenCalled();
        });
    });

    it('the system caller is not read', async () => {
        const h = boot();
        const system = ec(MEMBER, { isSystem: true });

        expect((await h.restAction('resolve_system', { article: HIDDEN }, system)).status).toBe(200);
        expect((await h.trigger('/resolve_system/trigger', { params: { article: HIDDEN } }, system)).status).toBe(200);
        expect(h.articleReads()).toEqual([]);
    });

    it('a param its author exempted with `checkAsCaller: false` keeps the exemption', async () => {
        const h = boot();

        expect((await h.restAction('resolve_exempt', { article: HIDDEN })).status).toBe(200);
        expect(h.articleReads()).toEqual([]);
        expect(h.automation.execute).toHaveBeenCalledTimes(1);
    });

    it('a screen of a sub-flow the start hands the value to is read too', async () => {
        const h = boot();

        expect(served(await h.restAction('resolve_parent', { article: HIDDEN }))).toMatchObject({ status: 404, code: 'RECORD_NOT_FOUND' });
        expect(h.automation.execute).not.toHaveBeenCalled();
        expect((await h.restAction('resolve_parent', { article: MINE })).status).toBe(200);
    });

    it('the reading: a lookup field of an input\'s own name, and nothing an object form or another field type declares', async () => {
        const readsOf = async (def: unknown) =>
            Object.fromEntries(await flowDeclaredRecordReads({ getFlow: async () => def }, 'f'));

        expect(await readsOf(FLOWS.resolve_system)).toEqual({ article: [{ object: ARTICLE, many: false, screenField: true }] });
        expect(await readsOf({ ...FLOWS.resolve_system, variables: [{ name: 'note', type: 'text', isInput: true }] })).toEqual({});
        const formWithFields = { ...FLOWS.resolve_form, nodes: [{ id: 'form', type: 'screen', config: { objectName: ARTICLE, fields: FLAT.fields } }] };
        expect(await readsOf(formWithFields)).toEqual({});
    });
});

/**
 * A screen's `lookup` field shares its name with the item or index variable of
 * a `loop` or `map` placed after it. The binding changes the variable once that
 * node runs; the screen before it is still answered by the start, with the
 * caller's own value, so that value is read as the caller like any other
 * screen answer.
 */
describe('a screen answer named like a later loop or map variable is read the same, at every door', () => {
    const SHARED = Object.keys(ITERATING_FIELDS).filter((flow) => flow !== 'resolve_loop_other');

    describe.each(STARTS)('%s', (_door, start) => {
        it.each(SHARED)('%s: a hidden record is 404 and starts no run; a readable one starts it', async (flow) => {
            const h = boot();
            const field = ITERATING_FIELDS[flow]!;

            expect(await start(h, flow, { [field]: HIDDEN })).toMatchObject({ status: 404, code: 'RECORD_NOT_FOUND' });
            expect(h.automation.execute).not.toHaveBeenCalled();
            expect(h.articleReads()).toEqual([HIDDEN]);

            expect(await start(h, flow, { [field]: MINE })).toMatchObject({ status: 200 });
            expect(h.automation.execute).toHaveBeenCalledTimes(1);
            expect(h.automation.execute.mock.calls[0]![1].params).toMatchObject({ [field]: MINE });
        });

        it('CONTROL: a flow whose loop binds another name is read as before', async () => {
            const h = boot();

            expect(await start(h, 'resolve_loop_other', { article: HIDDEN })).toMatchObject({ status: 404, code: 'RECORD_NOT_FOUND' });
            expect(await start(h, 'resolve_loop_other', { article: MINE })).toMatchObject({ status: 200 });
            expect(h.automation.execute).toHaveBeenCalledTimes(1);
        });

        it('CONTROL: a launch that answers none of the screen\'s fields reads no article and starts', async () => {
            const h = boot();

            expect(await start(h, 'resolve_loop_item', {})).toMatchObject({ status: 200 });
            expect(h.articleReads()).toEqual([]);
        });
    });

    it('a param its author exempted with `checkAsCaller: false` keeps the exemption', async () => {
        const h = boot();

        expect((await h.restAction('resolve_loop_item_exempt', { article: HIDDEN })).status).toBe(200);
        expect(h.articleReads()).toEqual([]);
        expect(h.automation.execute).toHaveBeenCalledTimes(1);
    });

    it('the reading: the screen field is declared; every other read of the rebound name stays undeclared', async () => {
        const readsOf = async (def: unknown) =>
            Object.fromEntries(await flowDeclaredRecordReads({ getFlow: async () => def }, 'f'));
        const screenField = { object: ARTICLE, many: false, screenField: true };

        for (const flow of Object.keys(ITERATING_FIELDS)) {
            expect(await readsOf(FLOWS[flow])).toEqual({ [ITERATING_FIELDS[flow]!]: [screenField] });
        }
        // The rebound name is the flow's only input.
        const onlyInput = { ...FLOWS.resolve_loop_item, variables: [{ name: 'article', type: 'text', isInput: true }] };
        expect(await readsOf(onlyInput)).toEqual({ article: [screenField] });
        // A `get_record` by the rebound name is not the caller's value once the loop has run: undeclared, as before.
        const getByRebound = {
            ...FLOWS.resolve_loop_item,
            nodes: [...FLOWS.resolve_loop_item.nodes, { id: 'get', type: 'get_record', config: { objectName: ARTICLE, filter: { id: { dialect: 'cel', source: 'article' } } } }],
        };
        expect(await readsOf(getByRebound)).toEqual({ article: [screenField] });
        expect(await readsOf({ ...getByRebound, nodes: getByRebound.nodes.filter((n: any) => n.type !== 'screen') })).toEqual({});
    });
});

describe('[#43185] refuseUnreadableScreenInput', () => {
    it('reads nothing without a screen, without values, or for the system principal', async () => {
        const read = vi.fn(async () => undefined);

        await refuseUnreadableScreenInput(null, { article: HIDDEN }, ec(MEMBER), read);
        await refuseUnreadableScreenInput(FLAT, undefined, ec(MEMBER), read);
        await refuseUnreadableScreenInput(FLAT, { article: HIDDEN }, { isSystem: true }, read);
        expect(read).not.toHaveBeenCalled();

        expect(await thrown(refuseUnreadableScreenInput(FLAT, { article: HIDDEN }, ec(MEMBER), read))).toMatchObject({ status: 404 });
        expect(read).toHaveBeenCalledWith(ARTICLE, HIDDEN);
    });
});
