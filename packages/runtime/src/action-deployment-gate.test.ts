// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The AI doors read the deployment feature gate an action already declares:
// on a cloud-managed environment the nine invitation and membership actions
// the server always refuses are listed by MCP `list_actions` and marked
// `unavailable` with the gate's sentence (list and mark, never hide); with
// the mode off, the listing answers exactly as before.

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { resetCloudManagedForTesting } from '@objectstack/core';
import { isActionAvailable } from '@objectstack/spec/kernel';

import { HttpDispatcher } from './http-dispatcher.js';
import { actionDeploymentGateRefusal, liveDeploymentFeatures } from './action-deployment-gate.js';

/** The nine AI-exposed platform actions a cloud-managed deployment always refuses. */
const NINE = [
    ['sys_user', 'invite_user'],
    ['sys_member', 'invite_user'],
    ['sys_invitation', 'invite_user'],
    ['sys_organization', 'invite_user'],
    ['sys_invitation', 'resend_invitation'],
    ['sys_invitation', 'accept_invitation'],
    ['sys_member', 'remove_member'],
    ['sys_organization', 'leave_organization'],
    ['sys_organization', 'create_organization'],
] as const;
const CONFIRMATION_GATED = new Set(['remove_member', 'leave_organization']);
/** An exposed action on the same objects that no deployment flag books. */
const CONTROL = ['sys_invitation', 'reject_invitation'] as const;

const handlerKey = (object: string, action: string) => `${object}__${action}`;

function bridge() {
    const objects = new Map<string, any>();
    for (const [object, action] of [...NINE, CONTROL]) {
        const def = objects.get(object) ?? { name: object, label: object, fields: {}, actions: [] as any[] };
        def.actions.push({
            name: action, label: action, objectName: object, type: 'script', target: handlerKey(object, action),
            ai: { exposed: true, description: `Run ${action}.`, ...(CONFIRMATION_GATED.has(action) ? { requiresConfirmation: true } : {}) },
        });
        objects.set(object, def);
    }
    const all = [...objects.values()];
    const ql: any = {
        registry: { getObject: (n: string) => objects.get(n), getItem: () => undefined },
        getSchema: (n: string) => objects.get(n),
        find: vi.fn(async () => []), insert: vi.fn(), update: vi.fn(), delete: vi.fn(),
        executeAction: vi.fn(async () => ({ ran: true })),
        listRegisteredActions: () => [...NINE, CONTROL].map(([objectName, a]) => ({ objectName, actionName: handlerKey(objectName, a) })),
    };
    const metadata: any = {
        load: vi.fn(async () => null),
        loadDiagnosed: vi.fn(async () => ({ data: null, degraded: false, errors: [] })),
        loadMany: vi.fn(async () => []),
        listObjects: vi.fn(async () => all),
        getObject: vi.fn(async (n: string) => objects.get(n)),
    };
    const resolve = (n: string) => (n === 'objectql' || n === 'data' ? ql : n === 'metadata' ? metadata : null);
    const kernel: any = { getService: resolve, getServiceAsync: async (n: string) => resolve(n), context: { getService: resolve } };
    const ctx: any = { request: { headers: {} }, environmentId: 'platform', executionContext: { userId: 'u_person', systemPermissions: [] } };
    return (new HttpDispatcher(kernel) as any).buildMcpBridge(ctx);
}

const listedByKey = async (b: any): Promise<Record<string, any>> =>
    Object.fromEntries(((await b.listActions()) as any[]).map((a) => [`${a.objectName}.${a.name}`, a]));

function setCloudManaged(on: boolean) {
    if (on) vi.stubEnv('OS_CLOUD_MANAGED', '1');
    else vi.stubEnv('OS_CLOUD_MANAGED', undefined as unknown as string);
    resetCloudManagedForTesting();
}

afterEach(() => {
    vi.unstubAllEnvs();
    resetCloudManagedForTesting();
});

describe('MCP `list_actions` marks an action the deployment feature gate withholds', () => {
    it('cloud-managed: the nine are listed and marked unavailable with the gate\'s sentence; the control stays bare', async () => {
        setCloudManaged(true);
        expect(liveDeploymentFeatures()).toEqual({ cloudManaged: true });

        const listed = await listedByKey(bridge());
        for (const [object, action] of NINE) {
            const row = listed[`${object}.${action}`];
            expect(row, `${object}.${action}`).toBeDefined();
            const verdict = isActionAvailable({ object, action }, { cloudManaged: true });
            expect(verdict.available).toBe(false);
            expect(row.unavailable, `${object}.${action}`).toEqual({
                code: 'RESOURCE_CONFLICT',
                reason: verdict.available ? undefined : verdict.reason,
            });
        }
        // The gate's mark wins over the confirmation summary: still listed, still summarised.
        expect(listed['sys_member.remove_member']).toMatchObject({ requiresConfirmation: true, unavailable: { code: 'RESOURCE_CONFLICT' } });
        expect(listed[`${CONTROL[0]}.${CONTROL[1]}`].unavailable).toBeUndefined();
    });

    it('CONTROL — not cloud-managed: nothing in the listing is marked', async () => {
        setCloudManaged(false);
        expect(liveDeploymentFeatures()).toEqual({ cloudManaged: false });

        const listed = await listedByKey(bridge());
        expect(Object.keys(listed)).toHaveLength(NINE.length + 1);
        expect(Object.values(listed).filter((a: any) => a.unavailable)).toEqual([]);
    });
});

describe('actionDeploymentGateRefusal — the one refusal the AI doors answer', () => {
    it('answers 409 RESOURCE_CONFLICT with the predicate\'s reason for a withheld action', () => {
        const refusal = actionDeploymentGateRefusal({ name: 'remove_member' }, 'sys_member', { cloudManaged: true });
        expect(refusal).toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
        expect(refusal?.message).toContain("'cloudManaged'");
    });

    it('is silent for an available action, an unread flag, or a nameless declaration', () => {
        expect(actionDeploymentGateRefusal({ name: 'remove_member' }, 'sys_member', { cloudManaged: false })).toBeUndefined();
        expect(actionDeploymentGateRefusal({ name: 'remove_member' }, 'sys_member', {})).toBeUndefined();
        expect(actionDeploymentGateRefusal({ name: 'reject_invitation' }, 'sys_invitation', { cloudManaged: true })).toBeUndefined();
        expect(actionDeploymentGateRefusal({}, 'sys_member', { cloudManaged: true })).toBeUndefined();
    });
});
