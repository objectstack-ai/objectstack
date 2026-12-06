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
import { requiredPermissionsRefusal } from '@objectstack/core';
import { AutomationEngine } from './engine.js';
import type { FlowUserGrants } from './engine-extension-contracts.js';
import { registerSubflowNode } from './builtin/subflow-node.js';
import { registerMapNode } from './builtin/map-node.js';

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

const OPEN_CHILD = { ...CHILD, name: 'srp_open_child', label: 'Ungated child', requiredPermissions: undefined };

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

/** The capabilities each user holds, as the grants resolver run setup reads them answers. */
function grantsOf(userId: string): FlowUserGrants {
    return { positions: [], permissions: [], systemPermissions: userId === HOLDER ? [CAP] : [] };
}

function engineWith(resolver: (userId: string) => FlowUserGrants | Promise<FlowUserGrants> = grantsOf) {
    const engine = new AutomationEngine(createTestLogger());
    for (const flow of [CHILD, OPEN_CHILD, SUBFLOW_PARENT, MAP_PARENT, ELEVATED_SUBFLOW_PARENT, OPEN_SUBFLOW_PARENT]) {
        engine.registerFlow(flow.name, flow);
    }
    const ctx = { logger: createTestLogger(), getService: () => undefined } as any;
    registerSubflowNode(engine, ctx);
    registerMapNode(engine, ctx);
    const grants = vi.fn(resolver);
    engine.setUserGrantsResolver(grants);
    const execute = vi.spyOn(engine, 'execute');
    const childStarts = () => execute.mock.calls.filter(([name]) => name === CHILD.name).length;
    return { engine, grants, childStarts };
}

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

        it('a start no caller made (no user, no caller grants) is the system principal and runs the child', async () => {
            const { engine, grants, childStarts } = engineWith();

            const result = await engine.execute(parent, {} as any);

            expect(result, JSON.stringify(result)).toMatchObject({ success: true });
            expect(childStarts()).toBe(starts);
            expect(grants).not.toHaveBeenCalled();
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

    it('a child that names no capability starts for any member, with no capability read for it', async () => {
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
