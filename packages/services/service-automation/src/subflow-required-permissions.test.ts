// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A flow's `requiredPermissions` says who may START it. At a door that starts
// a flow by name the check is the runtime's `flowStartRefusal` (ruling record
// 6377848497, letter A, which still stands for the entry doors; its pins: the
// runtime's `flow-start-required-permissions.test.ts`). A child flow started
// from a parent's `subflow` step, or from a `map` step for one of its items,
// admits the acting user against the child's `requiredPermissions` with the
// same rule (#33684 comment 7450613672, which supersedes 6377848497's subflow
// pass-through clause; `@objectstack/core`'s `requiredPermissionsStartRefusal`),
// on the real engine here (`child-flow-start-admission.ts`).

import { describe, it, expect, vi } from 'vitest';
import { AI_ACCOUNT_ELEVATED_START_REFUSAL, requiredPermissionsRefusal } from '@objectstack/core';
import { AutomationEngine } from './engine.js';
import type { FlowUserGrants } from './engine-extension-contracts.js';
import { registerSubflowNode } from './builtin/subflow-node.js';
import { registerMapNode } from './builtin/map-node.js';
import { registerWaitNode } from './builtin/wait-node.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';
import {
    AI_ACCOUNT_ELEVATED_CHILD_REFUSAL,
    ANONYMOUS_RUN_ELEVATED_CHILD_REFUSAL,
    UNREAD_PRINCIPAL_ELEVATED_CHILD_REFUSAL,
} from './child-flow-start-admission.js';

function createTestLogger(): any {
    const l: any = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    l.child = () => l;
    return l;
}

const CAP = 'srp_verify_bank_account';
const HOLDER = 'member_holder';
const MEMBER = 'member_1';

const CHILD = {
    name: 'srp_child',
    label: 'Gated child',
    type: 'autolaunched',
    runAs: 'system',
    requiredPermissions: [CAP],
    nodes: [
        { id: 'start', type: 'start', label: 'Start', config: {} },
        { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'end' }],
};

const OPEN_CHILD = { ...CHILD, name: 'srp_open_child', label: 'Ungated child', runAs: 'user', requiredPermissions: undefined };
/** A child that names no capability and runs as the system. */
const ELEVATED_CHILD = { ...CHILD, name: 'srp_elevated_child', label: 'Elevated child', requiredPermissions: undefined };
/** A child that names the capability and runs as the user. */
const GATED_USER_CHILD = { ...CHILD, name: 'srp_gated_user_child', label: 'Gated user child', runAs: 'user' };

function parentOf(name: string, step: Record<string, unknown>, runAs?: 'system' | 'user') {
    return {
        name,
        label: 'Parent',
        type: 'screen',
        ...(runAs ? { runAs } : {}),
        nodes: [
            { id: 'start', type: 'start', label: 'Start', config: {} },
            { id: 'call', label: 'Call', ...step },
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'call' },
            { id: 'e2', source: 'call', target: 'end' },
        ],
    };
}

const SUBFLOW_PARENT = parentOf('srp_subflow_parent', { type: 'subflow', config: { flowName: CHILD.name } });
const MAP_PARENT = parentOf('srp_map_parent', { type: 'map', config: { collection: ['a', 'b'], flowName: CHILD.name } });
const ELEVATED_SUBFLOW_PARENT = parentOf('srp_elevated_parent', { type: 'subflow', config: { flowName: CHILD.name } }, 'system');
const OPEN_SUBFLOW_PARENT = parentOf('srp_open_parent', { type: 'subflow', config: { flowName: OPEN_CHILD.name } });
const ELEVATED_CHILD_PARENT = parentOf('srp_elevated_child_parent', { type: 'subflow', config: { flowName: ELEVATED_CHILD.name } }, 'system');
const GATED_USER_CHILD_PARENT = parentOf('srp_gated_user_child_parent', { type: 'subflow', config: { flowName: GATED_USER_CHILD.name } }, 'system');
const ELEVATED_CHILD_MAP_PARENT = parentOf('srp_elevated_child_map_parent', { type: 'map', config: { collection: ['a'], flowName: ELEVATED_CHILD.name } }, 'system');

/** A parent that pauses on a signal before it starts the gated child, so the child starts in a resumed segment. */
const PAUSING_PARENT = {
    name: 'srp_pausing_parent',
    label: 'Pausing parent',
    type: 'autolaunched',
    runAs: 'system',
    nodes: [
        { id: 'start', type: 'start', label: 'Start', config: {} },
        { id: 'hold', type: 'wait', label: 'Hold', waitEventConfig: { eventType: 'signal', signalName: 'released' } },
        { id: 'call', type: 'subflow', label: 'Call', config: { flowName: CHILD.name } },
        { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
        { id: 'e1', source: 'start', target: 'hold' },
        { id: 'e2', source: 'hold', target: 'call' },
        { id: 'e3', source: 'call', target: 'end' },
    ],
};

/** An AI service account (ADR-0151 D3): the grants resolver reports its kind. */
const ACCOUNT = 'ai_account_1';

/** The capabilities each user holds, as the grants resolver run setup reads them answers. */
function grantsOf(userId: string): FlowUserGrants {
    return {
        positions: [],
        permissions: [],
        systemPermissions: userId === HOLDER ? [CAP] : [],
        ...(userId === ACCOUNT ? { principalKind: 'agent' as const } : {}),
    };
}

function engineWith(
    resolver: ((userId: string) => FlowUserGrants | undefined | Promise<FlowUserGrants | undefined>) | null = grantsOf,
    store = new InMemorySuspendedRunStore(),
) {
    const engine = new AutomationEngine(createTestLogger(), store);
    for (const flow of [
        CHILD, OPEN_CHILD, ELEVATED_CHILD, SUBFLOW_PARENT, MAP_PARENT, ELEVATED_SUBFLOW_PARENT, OPEN_SUBFLOW_PARENT,
        ELEVATED_CHILD_PARENT, ELEVATED_CHILD_MAP_PARENT, PAUSING_PARENT, GATED_USER_CHILD, GATED_USER_CHILD_PARENT,
    ]) {
        engine.registerFlow(flow.name, flow);
    }
    const ctx = { logger: createTestLogger(), getService: () => undefined } as any;
    registerSubflowNode(engine, ctx);
    registerMapNode(engine, ctx);
    registerWaitNode(engine, ctx);
    const grants = vi.fn(resolver ?? (() => undefined));
    // `null`: no grants resolver wired at all.
    if (resolver) engine.setUserGrantsResolver(grants);
    const execute = vi.spyOn(engine, 'execute');
    const startsOf = (child: string) => execute.mock.calls.filter(([name]) => name === child).length;
    const childStarts = () => startsOf(CHILD.name);
    const elevatedStarts = () => startsOf(ELEVATED_CHILD.name);
    const gatedUserChildStarts = () => startsOf(GATED_USER_CHILD.name);
    return { engine, grants, childStarts, elevatedStarts, gatedUserChildStarts, store };
}

/** A context carrying the positive system mark, as a schedule tick hands one to the engine. */
const systemStart = (context: Record<string, unknown> = {}) => ({ ...context, startedBySystem: true }) as any;
/** The context the inbound hook's queue consumer hands the engine: the body, and no mark. */
const signedHookStart = (context: Record<string, unknown> = {}) => ({ record: {}, params: {}, event: 'api', ...context }) as any;

/** The refusal a door answers a caller holding none of the child's capabilities. */
const DOOR_REFUSAL = requiredPermissionsRefusal([CAP], [CAP]);

describe("a child flow started from a subflow or map step admits the acting user against the child's requiredPermissions", () => {
    it('the engine keeps the declaration on the definition the check reads', async () => {
        const { engine } = engineWith();
        expect((await engine.getFlow(CHILD.name))?.requiredPermissions).toEqual([CAP]);
    });

    describe.each([
        { step: 'subflow', parent: SUBFLOW_PARENT.name, starts: 1 },
        { step: 'map', parent: MAP_PARENT.name, starts: 2 },
    ])('$step step', ({ parent, starts }) => {
        it('a member without the capability is refused, and the child never starts', async () => {
            const { engine, childStarts } = engineWith();

            const result = await engine.execute(parent, { userId: MEMBER } as any);

            expect(result.success, JSON.stringify(result)).toBe(false);
            expect(childStarts()).toBe(0);
            // The door's own refusal, its code and its words, carried to the run's caller.
            expect(result.innerRefusal).toEqual({ code: DOOR_REFUSAL.code, message: DOOR_REFUSAL.message });
        });

        it('a member holding the capability runs the child', async () => {
            const { engine, childStarts } = engineWith();

            const result = await engine.execute(parent, { userId: HOLDER } as any);

            expect(result, JSON.stringify(result)).toMatchObject({ success: true });
            expect(childStarts()).toBe(starts);
        });

        it('grants that cannot be read admit no capability', async () => {
            const { engine, childStarts } = engineWith(() => {
                throw new Error('grants store down');
            });

            const result = await engine.execute(parent, { userId: HOLDER } as any);

            expect(result.success).toBe(false);
            expect(childStarts()).toBe(0);
            expect(result.innerRefusal?.code).toBe('PERMISSION_DENIED');
        });

        it('a run carrying the system mark runs the child as the system principal does', async () => {
            const { engine, grants, childStarts } = engineWith();

            const result = await engine.execute(parent, systemStart());

            expect(result, JSON.stringify(result)).toMatchObject({ success: true });
            expect(childStarts()).toBe(starts);
            expect(grants).not.toHaveBeenCalled();
        });

        it('a run with no user, no caller grants and no system mark holds no capability', async () => {
            const { engine, childStarts } = engineWith();

            const result = await engine.execute(parent, {} as any);

            expect(result.success).toBe(false);
            expect(childStarts()).toBe(0);
            // The child runs as the system, so the anonymous-run rule answers first.
            expect(result.innerRefusal).toEqual({
                code: ANONYMOUS_RUN_ELEVATED_CHILD_REFUSAL.code,
                message: ANONYMOUS_RUN_ELEVATED_CHILD_REFUSAL.message,
            });
        });

        it('a run a signed inbound hook started holds no capability', async () => {
            const { engine, childStarts } = engineWith();

            const result = await engine.execute(parent, signedHookStart({ record: { id: 'r1' } }));

            expect(result.success).toBe(false);
            expect(childStarts()).toBe(0);
            expect(result.innerRefusal?.code).toBe('PERMISSION_DENIED');
        });

        it('a run that names a user is judged as that user even when it carries the system mark', async () => {
            const { engine, childStarts } = engineWith();

            const result = await engine.execute(parent, systemStart({ userId: MEMBER }));

            expect(result.success).toBe(false);
            expect(childStarts()).toBe(0);
            expect(result.innerRefusal).toEqual({ code: DOOR_REFUSAL.code, message: DOOR_REFUSAL.message });
        });

        it('a caller with no user that a door forwarded grants for (the guest) holds no capability', async () => {
            const { engine, childStarts } = engineWith();

            const result = await engine.execute(parent, { positions: ['guest'] } as any);

            expect(result.success).toBe(false);
            expect(childStarts()).toBe(0);
            expect(result.innerRefusal?.code).toBe('PERMISSION_DENIED');
        });
    });

    it('a parent that runs as the system still judges the user it runs for', async () => {
        const { engine, childStarts } = engineWith();

        const refused = await engine.execute(ELEVATED_SUBFLOW_PARENT.name, { userId: MEMBER } as any);
        expect(refused.success).toBe(false);
        expect(refused.innerRefusal?.code).toBe('PERMISSION_DENIED');
        expect(childStarts()).toBe(0);

        const admitted = await engine.execute(ELEVATED_SUBFLOW_PARENT.name, { userId: HOLDER } as any);
        expect(admitted, JSON.stringify(admitted)).toMatchObject({ success: true });
        expect(childStarts()).toBe(1);
    });

    it('a child that names no capability and runs as the user starts for any member, with no capability read for it', async () => {
        const { engine, grants } = engineWith();
        // Run setup of the parent may read the user's grants for its own
        // identity; what is pinned here is the admission's own reads, counted
        // across the admission call alone.
        const original = engine.childFlowStartRefusal.bind(engine);
        const readsDuringAdmission: number[] = [];
        const admission = vi.spyOn(engine, 'childFlowStartRefusal').mockImplementation(async (name, context) => {
            const before = grants.mock.calls.length;
            const refusal = await original(name, context);
            readsDuringAdmission.push(grants.mock.calls.length - before);
            return refusal;
        });

        const result = await engine.execute(OPEN_SUBFLOW_PARENT.name, { userId: MEMBER } as any);

        expect(result, JSON.stringify(result)).toMatchObject({ success: true });
        expect(admission).toHaveBeenCalledTimes(1);
        expect(await admission.mock.results[0]!.value).toBeNull();
        expect(readsDuringAdmission).toEqual([0]);
    });
});

describe('a guest-origin run, or a run that names no user and is not a system start, cannot start a child that runs as the system', () => {
    describe.each([
        { step: 'subflow', parent: ELEVATED_CHILD_PARENT.name },
        { step: 'map', parent: ELEVATED_CHILD_MAP_PARENT.name },
    ])('$step step', ({ parent }) => {
        it('a guest-origin run is refused an elevated child, and the child never starts', async () => {
            const { engine, elevatedStarts } = engineWith();

            const result = await engine.execute(parent, { positions: ['guest'] } as any);

            expect(result.success).toBe(false);
            expect(elevatedStarts()).toBe(0);
            expect(result.innerRefusal).toEqual({
                code: ANONYMOUS_RUN_ELEVATED_CHILD_REFUSAL.code,
                message: ANONYMOUS_RUN_ELEVATED_CHILD_REFUSAL.message,
            });
        });

        it('a run with no user and no mark (a write that named no user) is refused an elevated child', async () => {
            const { engine, elevatedStarts } = engineWith();

            const result = await engine.execute(parent, { record: { id: 'r1' }, event: 'on_create' } as any);

            expect(result.success).toBe(false);
            expect(elevatedStarts()).toBe(0);
            expect(result.innerRefusal?.code).toBe('PERMISSION_DENIED');
            expect(result.innerRefusal?.message).toBe(ANONYMOUS_RUN_ELEVATED_CHILD_REFUSAL.message);
        });

        it('a run carrying the system mark starts the elevated child', async () => {
            const { engine, elevatedStarts } = engineWith();

            const result = await engine.execute(parent, systemStart());

            expect(result, JSON.stringify(result)).toMatchObject({ success: true });
            expect(elevatedStarts()).toBe(1);
        });

        it('a run a signed inbound hook started is refused an elevated child', async () => {
            const { engine, elevatedStarts } = engineWith();

            const result = await engine.execute(parent, signedHookStart());

            expect(result.success).toBe(false);
            expect(elevatedStarts()).toBe(0);
            expect(result.innerRefusal?.message).toBe(ANONYMOUS_RUN_ELEVATED_CHILD_REFUSAL.message);
        });

        it('a run whose caller is the guest principal kind is refused an elevated child', async () => {
            const { engine, elevatedStarts } = engineWith();

            const result = await engine.execute(parent, { principalKind: 'guest' } as any);

            expect(result.success).toBe(false);
            expect(elevatedStarts()).toBe(0);
            expect(result.innerRefusal?.message).toBe(ANONYMOUS_RUN_ELEVATED_CHILD_REFUSAL.message);
        });

        it('a signed-in member starts the elevated child', async () => {
            const { engine, elevatedStarts } = engineWith();

            const result = await engine.execute(parent, { userId: MEMBER } as any);

            expect(result, JSON.stringify(result)).toMatchObject({ success: true });
            expect(elevatedStarts()).toBe(1);
        });
    });
});

describe('an AI service account faces the door rule at a step that starts a child running as the system', () => {
    it('the step refuses with the door\'s code and status and its own remedy, never the action to put in front of the flow', () => {
        expect(AI_ACCOUNT_ELEVATED_CHILD_REFUSAL).toMatchObject({
            code: AI_ACCOUNT_ELEVATED_START_REFUSAL.code,
            status: AI_ACCOUNT_ELEVATED_START_REFUSAL.status,
        });
        expect(AI_ACCOUNT_ELEVATED_CHILD_REFUSAL.message).not.toBe(AI_ACCOUNT_ELEVATED_START_REFUSAL.message);
    });

    it('an account the door forwarded as an agent is refused an elevated child, with the step refusal', async () => {
        const { engine, elevatedStarts } = engineWith();

        const result = await engine.execute(ELEVATED_CHILD_PARENT.name, { userId: ACCOUNT, principalKind: 'agent', permissions: [] } as any);

        expect(result.success).toBe(false);
        expect(elevatedStarts()).toBe(0);
        expect(result.innerRefusal).toEqual({
            code: AI_ACCOUNT_ELEVATED_CHILD_REFUSAL.code,
            message: AI_ACCOUNT_ELEVATED_CHILD_REFUSAL.message,
        });
    });

    it('an account whose kind only the grants resolver reports (a run its write started) is refused too', async () => {
        const { engine, elevatedStarts } = engineWith();

        const result = await engine.execute(ELEVATED_CHILD_PARENT.name, { userId: ACCOUNT } as any);

        expect(result.success).toBe(false);
        expect(elevatedStarts()).toBe(0);
        expect(result.innerRefusal?.message).toBe(AI_ACCOUNT_ELEVATED_CHILD_REFUSAL.message);
    });

    it('an account still starts a child that runs as the user', async () => {
        const { engine } = engineWith();

        const result = await engine.execute(OPEN_SUBFLOW_PARENT.name, { userId: ACCOUNT } as any);

        expect(result, JSON.stringify(result)).toMatchObject({ success: true });
    });

    it('a user whose kind cannot be read because the grants resolver throws is refused an elevated child', async () => {
        const { engine, elevatedStarts } = engineWith(() => {
            throw new Error('grants store down');
        });

        const result = await engine.execute(ELEVATED_CHILD_PARENT.name, { userId: MEMBER } as any);

        expect(result.success).toBe(false);
        expect(elevatedStarts()).toBe(0);
        expect(result.innerRefusal?.message).toBe(UNREAD_PRINCIPAL_ELEVATED_CHILD_REFUSAL.message);
    });

    it('a user whose kind cannot be read because no grants resolver is wired is refused an elevated child', async () => {
        const { engine, elevatedStarts } = engineWith(null);

        const result = await engine.execute(ELEVATED_CHILD_PARENT.name, { userId: MEMBER } as any);

        expect(result.success).toBe(false);
        expect(elevatedStarts()).toBe(0);
        expect(result.innerRefusal).toEqual({
            code: UNREAD_PRINCIPAL_ELEVATED_CHILD_REFUSAL.code,
            message: UNREAD_PRINCIPAL_ELEVATED_CHILD_REFUSAL.message,
        });
    });

    it('a user whose kind cannot be read because the grants resolver answers nothing is refused an elevated child', async () => {
        const { engine, grants, elevatedStarts } = engineWith(() => undefined);

        const result = await engine.execute(ELEVATED_CHILD_PARENT.name, { userId: MEMBER } as any);

        expect(grants).toHaveBeenCalled();
        expect(result.success).toBe(false);
        expect(elevatedStarts()).toBe(0);
        expect(result.innerRefusal).toEqual({
            code: UNREAD_PRINCIPAL_ELEVATED_CHILD_REFUSAL.code,
            message: UNREAD_PRINCIPAL_ELEVATED_CHILD_REFUSAL.message,
        });
    });

    it('a user whose kind is read as a person still starts the elevated child', async () => {
        const { engine, elevatedStarts } = engineWith();

        const result = await engine.execute(ELEVATED_CHILD_PARENT.name, { userId: MEMBER } as any);

        expect(result, JSON.stringify(result)).toMatchObject({ success: true });
        expect(elevatedStarts()).toBe(1);
    });
});

describe('a guest-origin run is never admitted by the system mark', () => {
    it('a guest principal kind run carrying the system mark is refused a gated child', async () => {
        const { engine, gatedUserChildStarts } = engineWith();

        const result = await engine.execute(GATED_USER_CHILD_PARENT.name, systemStart({ principalKind: 'guest' }));

        expect(result.success).toBe(false);
        expect(gatedUserChildStarts()).toBe(0);
        expect(result.innerRefusal).toEqual({ code: DOOR_REFUSAL.code, message: DOOR_REFUSAL.message });
    });

    it('a guest position run carrying the system mark is refused a gated child', async () => {
        const { engine, gatedUserChildStarts } = engineWith();

        const result = await engine.execute(GATED_USER_CHILD_PARENT.name, systemStart({ positions: ['guest'] }));

        expect(result.success).toBe(false);
        expect(gatedUserChildStarts()).toBe(0);
        expect(result.innerRefusal).toEqual({ code: DOOR_REFUSAL.code, message: DOOR_REFUSAL.message });
    });

    it("a run a guest's write began, carrying the system mark, is refused a gated child", async () => {
        const { engine, gatedUserChildStarts } = engineWith();

        const result = await engine.execute(GATED_USER_CHILD_PARENT.name, systemStart({ beganForGuest: true }));

        expect(result.success).toBe(false);
        expect(gatedUserChildStarts()).toBe(0);
        expect(result.innerRefusal).toEqual({ code: DOOR_REFUSAL.code, message: DOOR_REFUSAL.message });
    });

    it("a run a guest's write began, carrying the system mark, is refused an elevated child", async () => {
        const { engine, elevatedStarts } = engineWith();

        const result = await engine.execute(ELEVATED_CHILD_PARENT.name, systemStart({ beganForGuest: true }));

        expect(result.success).toBe(false);
        expect(elevatedStarts()).toBe(0);
        expect(result.innerRefusal).toEqual({
            code: ANONYMOUS_RUN_ELEVATED_CHILD_REFUSAL.code,
            message: ANONYMOUS_RUN_ELEVATED_CHILD_REFUSAL.message,
        });
    });

    it("control: after a human decision, a run a guest's write began is judged as the decider", async () => {
        const { engine, gatedUserChildStarts } = engineWith();

        const result = await engine.execute(
            GATED_USER_CHILD_PARENT.name,
            { beganForGuest: true, userId: HOLDER, triggerUserId: null } as any,
        );

        expect(result, JSON.stringify(result)).toMatchObject({ success: true });
        expect(gatedUserChildStarts()).toBe(1);
    });

    it("after a human decision, a run a guest's write began is still refused an elevated child", async () => {
        const { engine, elevatedStarts } = engineWith();

        const result = await engine.execute(
            ELEVATED_CHILD_PARENT.name,
            { beganForGuest: true, userId: HOLDER, triggerUserId: null } as any,
        );

        expect(result.success).toBe(false);
        expect(elevatedStarts()).toBe(0);
        expect(result.innerRefusal).toEqual({
            code: ANONYMOUS_RUN_ELEVATED_CHILD_REFUSAL.code,
            message: ANONYMOUS_RUN_ELEVATED_CHILD_REFUSAL.message,
        });
    });

    it('control: the same decider, in a run no guest began, starts the elevated child', async () => {
        const { engine, elevatedStarts } = engineWith();

        const result = await engine.execute(ELEVATED_CHILD_PARENT.name, { userId: HOLDER, triggerUserId: null } as any);

        expect(result, JSON.stringify(result)).toMatchObject({ success: true });
        expect(elevatedStarts()).toBe(1);
    });

    it('a run carrying the system mark that is not guest-origin starts the gated child', async () => {
        const { engine, gatedUserChildStarts } = engineWith();

        const result = await engine.execute(GATED_USER_CHILD_PARENT.name, systemStart());

        expect(result, JSON.stringify(result)).toMatchObject({ success: true });
        expect(gatedUserChildStarts()).toBe(1);
    });
});

describe('a paused run keeps its system mark through resume, and a run stored without it resumes with none', () => {
    it('a system-marked run that pauses starts the gated child after it resumes', async () => {
        const { engine, childStarts } = engineWith();

        const paused = await engine.execute(PAUSING_PARENT.name, systemStart());
        expect(paused, JSON.stringify(paused)).toMatchObject({ status: 'paused' });

        const resumed = await engine.resume(String(paused.runId), {} as any);

        expect(resumed, JSON.stringify(resumed)).toMatchObject({ success: true });
        expect(childStarts()).toBe(1);
    });

    it('a run stored without the mark (paused before the mark existed) is refused the gated child after it resumes', async () => {
        const store = new InMemorySuspendedRunStore();
        const { engine, childStarts } = engineWith(grantsOf, store);

        const paused = await engine.execute(PAUSING_PARENT.name, systemStart());
        const runId = String(paused.runId);
        const stored = await store.load(runId);
        expect((stored?.context as Record<string, unknown> | undefined)?.startedBySystem).toBe(true);
        delete (stored!.context as Record<string, unknown>).startedBySystem;
        await store.save(stored!);

        const resumed = await engine.resume(runId, {} as any);

        expect(resumed.success).toBe(false);
        expect(childStarts()).toBe(0);
        expect(resumed.innerRefusal?.code).toBe('PERMISSION_DENIED');
    });
});
