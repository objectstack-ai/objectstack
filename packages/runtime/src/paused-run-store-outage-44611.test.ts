// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44611] While the store that holds paused runs cannot be read, the doors
 * onto a paused run (REST resume, REST screen, MCP `resume_run`) answer
 * `503 STORE_UNAVAILABLE` to every caller for every id, and never a refusal:
 * told "you are not the run's starter", the person who started it chases a
 * permission problem that does not exist.
 *
 * The automation double has one `down` switch, and each read then answers what
 * the engine's does: the organization and the delegation throw, `getRun` and
 * the default screen read answer `null`, the strict one throws, and `resume`
 * refuses. `log` stands for the run log of the process that paused the run,
 * which `getRun` still answers from.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
// Loaded lazily by the source under test; paid for here, at collection.
import '@objectstack/metadata';
import { HttpDispatcher } from './http-dispatcher.js';
import { PAUSED_RUN_STORE_DOWN_MESSAGE, pausedRunMembership, pausedRunStoreIsDown } from './paused-run-organization-admission.js';

afterEach(() => { vi.restoreAllMocks(); });

const CASE = 'help_case';
const RUN = 'run_secret';
const STORE_FAILURE = 'sqlite: database is locked';
const SCREEN = { nodeId: 'ask', title: 'Confirm', fields: [{ name: 'note', label: 'Note', type: 'text' }] };
const ACTION = { name: 'ask_note', label: 'Ask', objectName: CASE, type: 'flow', target: 'ask_flow', ai: { exposed: true, description: 'Asks.' } };
const CASE_DEF = { name: CASE, fields: {}, actions: [ACTION] };
const schemaOf = (name: string) => (name === CASE ? CASE_DEF : undefined);

interface Options {
    /** The process keeps the run in its own log, so `getRun` answers in an outage. */
    log?: boolean;
    /** The automation service has no `suspendedRunOrganization`. */
    withoutOrganization?: boolean;
    /** Two packages hold the flow name, and the service files a slot per package. */
    shared?: boolean;
}

function boot(options: Options = {}) {
    const state = { down: false, status: 'paused' };
    const parked = (runId: string) => runId === RUN && state.status === 'paused';
    const outage = () => { throw new Error(STORE_FAILURE); };
    const automation: Record<string, any> = {
        handlerReady: true,
        execute: vi.fn(),
        getFlow: vi.fn(async (name: string) => (name === 'ask_flow' ? { name, label: name, type: 'screen', nodes: [], edges: [] } : null)),
        getRun: vi.fn(async (runId: string) => (runId === RUN && (!state.down || options.log)
            ? {
                id: RUN, flowName: options.shared ? 'com.a/ask_flow' : 'ask_flow', status: state.status, startedAt: '2026-12-25T00:00:00.000Z', steps: [],
                trigger: { type: 'manual', userId: 'starter', object: CASE, recordId: 'case_1' },
            }
            : null)),
        getSuspendedScreen: vi.fn(async (runId: string, read?: { strict?: boolean }) => {
            if (state.down) {
                if (read?.strict) throw Object.assign(new Error('The screen could not be read.'), { code: 'STORE_UNAVAILABLE', status: 503 });
                return null;
            }
            return parked(runId) ? SCREEN : null;
        }),
        suspendedRunDelegation: vi.fn(async (runId: string) => (state.down
            ? outage()
            : parked(runId) ? { onBehalfOf: { userId: 'starter' }, clientId: 'agent_1' } : null)),
        resume: vi.fn(async (runId: string) => {
            if (state.down) return { success: false, code: 'STORE_UNAVAILABLE', error: 'The store could not be read.' };
            if (!parked(runId)) return { success: false, code: 'RUN_NOT_FOUND', error: `No suspended run '${runId}'` };
            state.status = 'completed';
            return { success: true, status: 'completed', output: {}, durationMs: 1 };
        }),
    };
    if (!options.withoutOrganization) {
        automation.suspendedRunOrganization = vi.fn(async (runId: string) =>
            (state.down ? outage() : parked(runId) ? { organizationId: 'org_a' } : null));
    }
    const holders = options.shared ? ['com.a', 'com.b'] : [];
    if (options.shared) {
        Object.assign(automation, {
            flowSlotKey: (pkg: string | null, name: string) => (pkg && holders.includes(pkg) && name === 'ask_flow' ? `${pkg}/${name}` : undefined),
            getFlowSlot: async (pkg: string | null, name: string) => (pkg && holders.includes(pkg) ? { name } : null),
            executeSlot: vi.fn(),
            toggleFlowSlot: vi.fn(),
        });
    }
    const ql: any = {
        executeAction: vi.fn(),
        getSchema: schemaOf,
        registry: {
            getObject: schemaOf,
            getItem: () => undefined,
            ...(options.shared
                ? {
                    getNamespaceAddressOwners: () => [],
                    packageScopedHoldersOf: (type: string, name: string) => (type === 'flow' && name === 'ask_flow' ? holders : []),
                    isPackageDisabled: () => false,
                    getPackageScopedItem: (_type: string, name: string, pkg: string) => (holders.includes(pkg) ? { name, _packageId: pkg } : undefined),
                    getEnvironmentScopedItem: () => undefined,
                    getPackage: (id: string) => ({ manifest: { id, namespace: id.split('.')[1] } }),
                }
                : {}),
        },
        find: vi.fn(async (object: string) => (object === CASE ? [{ id: 'case_1' }] : [])),
        insert: vi.fn(), update: vi.fn(), delete: vi.fn(),
    };
    const metadata = {
        load: vi.fn(async () => null),
        loadDiagnosed: vi.fn(async () => ({ data: null, degraded: false, errors: [] })),
        loadMany: vi.fn(async () => []),
        listObjects: vi.fn(async () => [CASE_DEF]),
        getObject: vi.fn(async (name: string) => schemaOf(name)),
    };
    // The run-state grant is the operator's alone.
    const security = { explain: async (request: { object: string; operation: string }, context: any) => ({ ...request, allowed: context?.userId === 'operator' }) };
    const services: Record<string, unknown> = { objectql: ql, data: ql, metadata, automation, security };
    const resolve = (name: string): unknown => services[name];
    const kernel: any = { getService: resolve, getServiceAsync: async (name: string) => resolve(name), context: { getService: resolve } };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    return { dispatcher: new HttpDispatcher(kernel), automation, state, warn };
}
type Rig = ReturnType<typeof boot>;

interface Answer { status: unknown; code?: unknown; message?: string }
type Principal = Record<string, unknown>;

const contextOf = (principal: Principal): any => ({ request: {}, environmentId: 'platform', executionContext: principal });
const served = (response: any): Answer => ({ status: response?.status, code: response?.body?.error?.code, message: response?.body?.error?.message });

/** The three doors onto a paused run. */
const DOORS: Record<string, (h: Rig, principal: Principal, runId?: string) => Promise<Answer>> = {
    'REST resume': async (h, principal, runId = RUN) => served(
        (await h.dispatcher.handleAutomation(`ask_flow/runs/${runId}/resume`, 'POST', { inputs: { note: 'x' } }, contextOf(principal), undefined)).response),
    'REST screen': async (h, principal, runId = RUN) => served(
        (await h.dispatcher.handleAutomation(`ask_flow/runs/${runId}/screen`, 'GET', undefined, contextOf(principal), undefined)).response),
    'MCP resume_run': async (h, principal, runId = RUN) => {
        try {
            await (h.dispatcher as any).buildMcpBridge(contextOf(principal)).resumeRun(runId, { values: { note: 'x' } });
            return { status: 200 };
        } catch (err: any) {
            return { status: err?.status, code: err?.code, message: String(err?.message) };
        }
    },
};

const person = (userId: string, memberOf: string[], extra: Principal = {}): Principal =>
    ({ userId, tenantId: memberOf[0], positions: [], permissions: [], systemPermissions: [], accessible_org_ids: memberOf, ...extra });

/** Every answer a door gives while the store can be read, word for word: what they are on `main`. */
const REQUIREMENT = "requires being the identity that triggered the run, or read access to 'sys_automation_run'.";
const READABLE = {
    ok: { status: 200 },
    resumeDenied: { status: 403, code: 'PERMISSION_DENIED', message: `Resuming a paused run ${REQUIREMENT}` },
    screenDenied: { status: 403, code: 'PERMISSION_DENIED', message: `Reading a paused run's screen ${REQUIREMENT}` },
    noScreen: { status: 404, code: 'RESOURCE_NOT_FOUND', message: 'No pending screen for run' },
    notResumable: {
        status: 404,
        code: 'RESOURCE_NOT_FOUND',
        message: `Run '${RUN}' is not a paused run you can resume: no run has this id, the run is no longer paused, `
            + 'or it was started by a different user. Only the user whose call started a run can resume it.',
    },
    otherAgent: {
        status: 403,
        code: 'PERMISSION_DENIED',
        message: `Run '${RUN}' cannot be resumed by this agent: an agent acting for a user resumes only a run that the same `
            + 'agent started for that same user. Ask the user to continue the run themselves.',
    },
} satisfies Record<string, Answer>;
type Readable = keyof typeof READABLE;

/**
 * Each caller, and what each door answers them while the store can be read:
 * resume, screen, `resume_run` (starter-only by design).
 */
const CALLERS: Array<[string, Principal, [Readable, Readable, Readable]]> = [
    ['the starter', person('starter', ['org_a']), ['ok', 'ok', 'ok']],
    ['an operator with the run-state grant', person('operator', ['org_a']), ['ok', 'ok', 'notResumable']],
    ['a stranger in the run\'s organization', person('stranger', ['org_a']), ['resumeDenied', 'screenDenied', 'notResumable']],
    ['a stranger of another organization', person('stranger', ['org_b']), ['resumeDenied', 'noScreen', 'notResumable']],
    ['the starter, no longer a member of any organization', person('starter', []), ['resumeDenied', 'noScreen', 'notResumable']],
    ['a platform administrator', person('starter', [], { posture: 'PLATFORM_ADMIN' }), ['ok', 'ok', 'ok']],
    ['the system', { userId: 'usr_system', isSystem: true }, ['ok', 'ok', 'notResumable']],
    ['the agent that started the run for the starter',
        person('starter', ['org_a'], { principalKind: 'agent', onBehalfOf: { userId: 'starter' }, performedBy: { clientId: 'agent_1' } }), ['ok', 'ok', 'ok']],
    ['another agent of the starter',
        person('starter', ['org_a'], { principalKind: 'agent', onBehalfOf: { userId: 'starter' }, performedBy: { clientId: 'agent_2' } }), ['otherAgent', 'ok', 'otherAgent']],
    ['a context that carries no membership set', { userId: 'stranger', positions: [] }, ['resumeDenied', 'screenDenied', 'notResumable']],
];
/** The one answer of an outage: every door, every caller, every id. */
const DOWN: Answer = { status: 503, code: 'STORE_UNAVAILABLE', message: PAUSED_RUN_STORE_DOWN_MESSAGE };

describe.each(Object.entries(DOORS))('[#44611] %s while the paused-run store cannot be read', (door, ask) => {
    const nth = Object.keys(DOORS).indexOf(door);

    describe.each(CALLERS)('%s', (_who, principal, readable) => {
        it.each([['keeps no log of the run', false], ['keeps the run in its log', true]] as const)('a process that %s: the one 503, nothing is resumed, and the store back answers word for word as before', async (_log, log) => {
            const h = boot({ log });
            h.state.down = true;
            expect(await ask(h, principal)).toEqual(DOWN);
            // An id nobody holds reads the same, so the answer tells nothing of a run.
            expect(await ask(h, principal, 'run_none')).toEqual(DOWN);
            expect(h.automation.resume).not.toHaveBeenCalled();
            expect(h.state.status).toBe('paused');

            h.state.down = false;
            const answer = await ask(h, principal);
            const expected: Answer = READABLE[readable[nth]!];
            expect(expected.status === 200 ? { status: answer.status } : answer).toEqual(expected);
        });
    });

    it('the message says the store is unavailable and to try again, and the log names the cause', async () => {
        const h = boot();
        h.state.down = true;
        await ask(h, person('starter', ['org_a']));
        expect(PAUSED_RUN_STORE_DOWN_MESSAGE).toMatch(/unavailable.*[Tt]ry again/);
        expect(h.warn.mock.calls.some(([, meta]) => (meta as { error?: string } | undefined)?.error === STORE_FAILURE)).toBe(true);
    });

    it('a service that cannot say a run\'s organization is no outage: its answers do not move', async () => {
        const h = boot({ withoutOrganization: true });
        expect((await ask(h, person('starter', ['org_a']))).status).toBe(door === 'MCP resume_run' ? 404 : 403);
        expect(h.automation.resume).not.toHaveBeenCalled();
    });
});

describe('[#44611] the reads an outage answer costs', () => {
    it('an admitted caller costs one read of the run\'s organization, bound by the membership rule or not', async () => {
        for (const principal of [person('starter', ['org_a']), person('starter', [], { posture: 'PLATFORM_ADMIN' })]) {
            const h = boot();
            await DOORS['REST resume']!(h, principal);
            expect(h.automation.suspendedRunOrganization).toHaveBeenCalledTimes(1);
        }
    });

    it('a store that goes down after the membership was read refuses nobody either', async () => {
        const h = boot();
        h.automation.suspendedRunOrganization.mockImplementationOnce(async () => { h.state.down = true; return { organizationId: 'org_a' }; });
        expect(await DOORS['REST resume']!(h, person('starter', ['org_a']))).toEqual(DOWN);
    });
});

describe('[#44611] a bare flow name two packages hold', () => {
    const starter = person('starter', ['org_a']);

    it.each(['REST resume', 'REST screen'])('%s: 503 while the run that settles the package cannot be read, 409 for an id nobody holds once it can', async (door) => {
        const h = boot({ shared: true });
        h.state.down = true;
        expect(await DOORS[door]!(h, starter)).toEqual(DOWN);
        h.state.down = false;
        expect((await DOORS[door]!(h, starter, 'run_none')).status).toBe(409);
        expect((await DOORS[door]!(h, starter)).status).toBe(200);
    });

    it('the run-state read and the operator verbs keep their own answer', async () => {
        const h = boot({ shared: true });
        h.state.down = true;
        const admin = contextOf(person('operator', [], { posture: 'PLATFORM_ADMIN' }));
        for (const [method, tail] of [['GET', ''], ['POST', '/cancel'], ['POST', '/restore']] as const) {
            const { response } = await h.dispatcher.handleAutomation(`ask_flow/runs/${RUN}${tail}`, method, undefined, admin, undefined);
            expect(served(response).status).toBe(409);
        }
    });
});

describe('[#44611] the outage and the missing member are told apart', () => {
    const ec = person('starter', ['org_a']);
    const logger = { warn: vi.fn() };

    it.each([
        ['a read that throws', { suspendedRunOrganization: async (): Promise<null> => { throw new Error(STORE_FAILURE); } }, 'down', true],
        ['a service without the member', {}, 'unreadable', false],
        ['no paused run', { suspendedRunOrganization: async (): Promise<null> => null }, 'member', false],
        ['no service', undefined, 'unreadable', false],
    ] as const)('%s', async (_what, automation, membership, down) => {
        expect(await pausedRunMembership(automation, RUN, ec, logger)).toBe(membership);
        expect(await pausedRunStoreIsDown(automation, RUN, logger)).toBe(down);
    });
});
