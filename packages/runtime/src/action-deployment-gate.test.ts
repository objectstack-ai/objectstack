// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The AI doors read the deployment feature gate an action already declares:
// on a cloud-managed environment the nine invitation and membership actions
// the server always refuses are listed by MCP `list_actions` and marked
// `unavailable` with the gate's sentence (list and mark, never hide); with
// the mode off, the listing answers exactly as before. A call through the one
// admission sequence the MCP `run_action` door and the host `dispatchAction`
// door share is refused with the same sentence before any confirmation is
// asked or handed off.

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { resetCloudManagedForTesting } from '@objectstack/core';
import { ACTION_CONFIRMATION_SERVICE } from '@objectstack/spec/contracts';
import { resolveActionAvailability } from '@objectstack/spec/kernel';

import { HttpDispatcher } from './http-dispatcher.js';
import { dispatchAction } from './action-dispatch.js';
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

const PERSON = { userId: 'u_person', systemPermissions: [] as string[] };
/** An AI service account acting for itself: an agent principal with no person it acts for. */
const AI_ACCOUNT = { userId: 'u_bot', principalKind: 'agent', systemPermissions: [] as string[] };

/** The host's pending-confirmation service double: records every hand-off, runs nothing. */
function confirmationService() {
    let n = 0;
    return { submit: vi.fn(async (_handOff: unknown, _ec: unknown) => ({ pendingId: `pa_${++n}` })) };
}

function harness(opts: { service?: ReturnType<typeof confirmationService>; requiredPermissions?: string[]; caller?: Record<string, unknown> } = {}) {
    const caller = opts.caller ?? PERSON;
    const objects = new Map<string, any>();
    for (const [object, action] of [...NINE, CONTROL]) {
        const def = objects.get(object) ?? { name: object, label: object, fields: {}, actions: [] as any[] };
        def.actions.push({
            name: action, label: action, objectName: object, type: 'script', target: handlerKey(object, action),
            ai: { exposed: true, description: `Run ${action}.`, ...(CONFIRMATION_GATED.has(action) ? { requiresConfirmation: true } : {}) },
            ...(opts.requiredPermissions ? { requiredPermissions: opts.requiredPermissions } : {}),
        });
        objects.set(object, def);
    }
    const all = [...objects.values()];
    const ql: any = {
        registry: { getObject: (n: string) => objects.get(n), getItem: () => undefined },
        getSchema: (n: string) => objects.get(n),
        // One readable row per object, so a call that passes every gate reaches the hand-off.
        find: vi.fn(async (_o: string, q: any) => (q?.where?.id === undefined || q.where.id === 'rec_1' ? [{ id: 'rec_1', name: 'Row' }] : [])),
        insert: vi.fn(), update: vi.fn(), delete: vi.fn(),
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
    const services: Record<string, unknown> = {
        objectql: ql, data: ql, metadata,
        ...(opts.service ? { [ACTION_CONFIRMATION_SERVICE]: opts.service } : {}),
    };
    const resolve = (n: string) => services[n] ?? null;
    const kernel: any = { getService: resolve, getServiceAsync: async (n: string) => resolve(n), context: { getService: resolve } };
    const ctx: any = { request: { headers: {} }, environmentId: 'platform', executionContext: caller };
    const bridge = (new HttpDispatcher(kernel) as any).buildMcpBridge(ctx);
    const viaHost = (objectName: string, actionName: string, extra: Record<string, unknown> = {}): Promise<any> =>
        dispatchAction(kernel, { executionContext: caller as any, environmentId: 'platform', objectName, actionName, posture: 'ai', ...extra } as any);
    return { ql, bridge, viaHost };
}

const bridge = () => harness().bridge;

async function refusalOf(p: Promise<unknown>): Promise<{ code: unknown; status: unknown; message: string }> {
    try {
        await p;
    } catch (err: any) {
        return { code: err?.code, status: err?.status, message: String(err?.message) };
    }
    throw new Error('expected the call to be refused, and it resolved');
}

const gateReason = (object: string, action: string): string => {
    const verdict = resolveActionAvailability({ object, action }, { cloudManaged: true });
    if (verdict.available) throw new Error(`${object}.${action} is not gated`);
    return verdict.reason;
};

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
            const verdict = resolveActionAvailability({ object, action }, { cloudManaged: true });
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

describe('MCP `list_actions` mark precedence: the deployment gate before the confirmation gate', () => {
    // An AI service account is the one caller `list_actions` asks the confirmation gate for, so it is
    // the caller on which the order of the two marks is observable: a person's confirmation mark is
    // never computed. remove_member declares `ai.requiresConfirmation: true`.
    it('cloud-managed, an AI service account: remove_member is marked RESOURCE_CONFLICT with the gate\'s sentence, not ACTION_CONFIRMATION_REQUIRED', async () => {
        setCloudManaged(true);
        const listed = await listedByKey(harness({ caller: AI_ACCOUNT }).bridge);
        expect(listed['sys_member.remove_member'].unavailable).toEqual({
            code: 'RESOURCE_CONFLICT',
            reason: gateReason('sys_member', 'remove_member'),
        });
    });

    it('CONTROL — not cloud-managed, the same account: remove_member is marked ACTION_CONFIRMATION_REQUIRED (the confirmation mark is live)', async () => {
        setCloudManaged(false);
        const listed = await listedByKey(harness({ caller: AI_ACCOUNT }).bridge);
        expect(listed['sys_member.remove_member'].unavailable?.code).toBe('ACTION_CONFIRMATION_REQUIRED');
    });
});

describe('the shared admission sequence refuses an action the deployment gate withholds, before any confirmation', () => {
    it('cloud-managed, MCP run_action: remove_member (requiresConfirmation) is refused 409 with the listed sentence; nothing is handed off or run', async () => {
        setCloudManaged(true);
        const service = confirmationService();
        const h = harness({ service });

        const refused = await refusalOf(h.bridge.runAction('remove_member', { objectName: 'sys_member', recordId: 'rec_1' }));
        expect({ code: refused.code, status: refused.status }).toEqual({ code: 'RESOURCE_CONFLICT', status: 409 });
        expect(refused.message).toBe(gateReason('sys_member', 'remove_member'));
        expect(service.submit).not.toHaveBeenCalled();
        expect(h.ql.executeAction).not.toHaveBeenCalled();

        // The refusal is the listing's mark, word for word.
        const listed = await listedByKey(h.bridge);
        expect(listed['sys_member.remove_member'].unavailable).toEqual({ code: refused.code, reason: refused.message });

        // Every one of the nine is refused the same way at the call.
        for (const [object, action] of NINE) {
            const each = await refusalOf(h.bridge.runAction(action, { objectName: object, recordId: 'rec_1' }));
            expect({ code: each.code, status: each.status }, `${object}.${action}`).toEqual({ code: 'RESOURCE_CONFLICT', status: 409 });
        }
        expect(service.submit).not.toHaveBeenCalled();
        expect(h.ql.executeAction).not.toHaveBeenCalled();
    });

    it('cloud-managed, host dispatchAction (ai posture): refused 409 before the confirmation member is read; with confirm: true nothing runs', async () => {
        setCloudManaged(true);
        const service = confirmationService();
        const h = harness({ service });

        for (const extra of [{}, { confirm: true }]) {
            const answer = await h.viaHost('sys_member', 'remove_member', { recordId: 'rec_1', ...extra });
            expect({ status: answer.status, code: answer.body?.error?.code }, JSON.stringify(extra)).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
            expect(answer.body?.error?.message).toBe(gateReason('sys_member', 'remove_member'));
        }
        expect(service.submit).not.toHaveBeenCalled();
        expect(h.ql.executeAction).not.toHaveBeenCalled();
    });

    it('CONTROL — not cloud-managed: run_action hands remove_member off to the person, the host door reads the member as before', async () => {
        setCloudManaged(false);
        const service = confirmationService();
        const h = harness({ service });

        const pending = await h.bridge.runAction('remove_member', { objectName: 'sys_member', recordId: 'rec_1' });
        expect(pending).toMatchObject({ status: 'pending_confirmation', pendingId: 'pa_1', actionName: 'remove_member', objectName: 'sys_member' });
        expect(service.submit).toHaveBeenCalledTimes(1);

        const unconfirmed = await h.viaHost('sys_member', 'remove_member', { recordId: 'rec_1' });
        expect({ status: unconfirmed.status, code: unconfirmed.body?.error?.code }).toEqual({ status: 428, code: 'ACTION_CONFIRMATION_REQUIRED' });
        expect(h.ql.executeAction).not.toHaveBeenCalled();
        const ran = await h.viaHost('sys_member', 'remove_member', { recordId: 'rec_1', confirm: true });
        expect(ran.status).toBe(200);
        expect(h.ql.executeAction).toHaveBeenCalledTimes(1);
    });

    it('cloud-managed, a caller the D4 capability gate refuses hears D4 first (403), not the deployment gate', async () => {
        setCloudManaged(true);
        const service = confirmationService();
        const h = harness({ service, requiredPermissions: ['manage_members'] });

        const viaMcp = await refusalOf(h.bridge.runAction('remove_member', { objectName: 'sys_member', recordId: 'rec_1' }));
        expect(viaMcp.status).toBe(403);
        expect(viaMcp.code).toBe('PERMISSION_DENIED');
        const viaHost = await h.viaHost('sys_member', 'remove_member', { recordId: 'rec_1' });
        expect({ status: viaHost.status, code: viaHost.body?.error?.code }).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
        expect(service.submit).not.toHaveBeenCalled();
        expect(h.ql.executeAction).not.toHaveBeenCalled();
    });

    it('CONTROL — cloud-managed, host dispatchAction under the rest posture: this gate does not refuse (the REST door\'s handlers answer)', async () => {
        setCloudManaged(true);
        const h = harness({ service: confirmationService() });
        const ran = await h.viaHost('sys_member', 'remove_member', { recordId: 'rec_1', posture: 'rest' });
        expect(ran.status).toBe(200);
        expect(h.ql.executeAction).toHaveBeenCalledTimes(1);
    });

    it('CONTROL — cloud-managed: an exposed action no flag books still runs (the gate refuses only what it marks)', async () => {
        setCloudManaged(true);
        const h = harness({ service: confirmationService() });
        const ran = await h.viaHost(CONTROL[0], CONTROL[1], { recordId: 'rec_1' });
        expect(ran.status).toBe(200);
        expect(h.ql.executeAction).toHaveBeenCalledTimes(1);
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
