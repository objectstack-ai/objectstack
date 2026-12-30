// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The tool-record door (ADR-0109 amendment A10, A9 G-a to G-g): a bound
// record runs through the target's own door, and each guard refuses what it
// names. One harness: a base app (`crm`), its customization pair
// (`crm.custom`), an unrelated package (`billing`) and a platform package
// (`com.objectstack.system`, scope `system`, and its `.custom` pair), with the record, action and flow
// declarations each holds, behind a fake kernel the real dispatcher runs on.

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';
import { ObjectQL } from '@objectstack/objectql';
import { describe, expect, it, vi } from 'vitest';

import { dispatchAction } from './action-dispatch.js';
import { MEMBERSHIP_START_REFUSAL } from './flow-start-admission.js';
import { HttpDispatcher } from './http-dispatcher.js';
import { dispatchToolRecord, sameToolRecordBinding, type ToolRecordCallRequest } from './tool-record-door.js';
import { issueToolRecordOpening, toolRecordOpeningOf } from './tool-record-opening.js';
import { mapToolRecordInput, toolRecordBindingOf, type ToolRecordBinding } from './tool-record-binding.js';

const BASE = 'crm';
const PAIR = 'crm.custom';
const OTHER = 'billing';
const PLATFORM = 'com.objectstack.system';
/** A customization pair of the platform package: its record reaches only what the platform does not hold. */
const PLATFORM_PAIR = `${PLATFORM}.custom`;
/** An environment-authored package: installed through the protocol, its object and actions saved and published as stored rows. */
const NOTES = 'com.acme.notes';

const MANIFESTS: Record<string, Record<string, unknown>> = {
    [BASE]: { id: BASE, type: 'app', namespace: 'crm' },
    [PAIR]: { id: PAIR, type: 'module', namespace: 'crm_custom', dependencies: { [BASE]: '*' } },
    [OTHER]: { id: OTHER, type: 'app', namespace: 'billing', dependencies: { [BASE]: '*' } },
    [PLATFORM]: { id: PLATFORM, type: 'module', scope: 'system', namespace: 'sys' },
    [PLATFORM_PAIR]: { id: PLATFORM_PAIR, type: 'module', namespace: 'sys_custom', dependencies: { [PLATFORM]: '*' } },
    [NOTES]: { id: NOTES, type: 'app', namespace: 'mz' },
};

const handlerKey = (object: string, action: string) => `${object}__${action}`;
const scriptAction = (object: string, name: string, extra: Record<string, unknown> = {}) => ({
    name, label: name, objectName: object, type: 'script', target: handlerKey(object, name), ...extra,
});

/** The base app's case object: one unexposed action, one exposed, one confirmation-gated, one flow starter. */
const CASE = {
    name: 'crm_case', label: 'Case', fields: {}, _packageId: BASE,
    actions: [
        scriptAction('crm_case', 'close_case', { params: [{ name: 'reason', type: 'text' }, { name: 'origin', type: 'text' }, { name: 'closed_by', type: 'text' }] }),
        scriptAction('crm_case', 'reopen_case', { ai: { exposed: true, description: 'Reopen a case.' } }),
        scriptAction('crm_case', 'escalate_case', { ai: { requiresConfirmation: true } }),
        { name: 'start_followup', label: 'Follow up', objectName: 'crm_case', type: 'flow', target: 'crm_followup', ai: { requiresConfirmation: true } },
    ],
};
const INVOICE = { name: 'bill_invoice', label: 'Invoice', fields: {}, _packageId: OTHER, actions: [scriptAction('bill_invoice', 'void_invoice')] };
const SYS_USER = { name: 'sys_user', label: 'User', fields: {}, _packageId: PLATFORM, actions: [scriptAction('sys_user', 'deactivate')] };
const OBJECTS = [CASE, INVOICE, SYS_USER];
/** Standalone actions: the pair's own on the base object, and the base app's on a system object. */
const STANDALONE = [
    { ...scriptAction('crm_case', 'tag_case'), _packageId: PAIR },
    { ...scriptAction('sys_user', 'nudge_user'), _packageId: BASE },
    // [n4] The pair's own `type: 'flow'` action that starts the base app's flow.
    { name: 'pair_followup', label: 'Pair follow up', objectName: 'crm_case', type: 'flow', target: 'crm_followup', _packageId: PAIR },
];
const FLOWS = [
    { name: 'crm_followup', type: 'api', _packageId: BASE },
    { name: 'pair_flow', type: 'api', _packageId: PAIR },
    { name: 'locked_flow', type: 'api', requiredPermissions: ['crm_admin'], _packageId: PAIR },
    { name: 'sys_flow', type: 'api', _packageId: PLATFORM },
];

type ToolRow = { pkg: string; record: Record<string, unknown> };
const tool = (name: string, binding?: unknown, extra: Record<string, unknown> = {}) => ({
    name, label: name, description: `${name} tool`,
    parameters: { type: 'object', properties: { reason: { type: 'string' }, note: { type: 'string' } } },
    binding, ...extra,
});

const TOOLS: ToolRow[] = [
    { pkg: BASE, record: tool('close_it', { type: 'action', objectName: 'crm_case', name: 'close_case', input: { origin: 'ai', closed_by: { context: 'current_user' } } }) },
    { pkg: BASE, record: tool('escalate_it', { type: 'action', objectName: 'crm_case', name: 'escalate_case' }) },
    { pkg: BASE, record: tool('nudge_it', { type: 'action', objectName: 'sys_user', name: 'nudge_user' }) },
    { pkg: BASE, record: tool('deactivate_it', { type: 'action', objectName: 'sys_user', name: 'deactivate' }) },
    { pkg: BASE, record: tool('base_tool', { type: 'action', objectName: 'crm_case', name: 'reopen_case' }) },
    { pkg: PAIR, record: tool('close_it_c', { type: 'action', objectName: 'crm_case', name: 'close_case', input: { reason: { param: 'note' } } }) },
    { pkg: PAIR, record: tool('reopen_it_c', { type: 'action', objectName: 'crm_case', name: 'reopen_case' }) },
    { pkg: PAIR, record: tool('tag_it_c', { type: 'action', objectName: 'crm_case', name: 'tag_case' }) },
    { pkg: PAIR, record: tool('void_it_c', { type: 'action', objectName: 'bill_invoice', name: 'void_invoice' }) },
    { pkg: PAIR, record: tool('base_tool', { type: 'action', objectName: 'crm_case', name: 'reopen_case' }) },
    { pkg: PAIR, record: tool('followup_c', { type: 'flow', name: 'crm_followup', input: { note: { param: 'note' } } }) },
    { pkg: PAIR, record: tool('pair_flow_c', { type: 'flow', name: 'pair_flow' }) },
    { pkg: PAIR, record: tool('locked_flow_c', { type: 'flow', name: 'locked_flow' }) },
    { pkg: PAIR, record: tool('sys_flow_c', { type: 'flow', name: 'sys_flow' }) },
    // ["Policy fields"] `effect` and the record's own `requiresConfirmation`.
    { pkg: PAIR, record: tool('pair_flow_read_c', { type: 'flow', name: 'pair_flow' }, { effect: 'read' }) },
    { pkg: PAIR, record: tool('pair_flow_write_c', { type: 'flow', name: 'pair_flow' }, { effect: 'write' }) },
    { pkg: PAIR, record: tool('pair_flow_read_confirmed_c', { type: 'flow', name: 'pair_flow' }, { effect: 'read', requiresConfirmation: true }) },
    { pkg: PAIR, record: tool('pair_flow_unreadable_effect_c', { type: 'flow', name: 'pair_flow' }, { effect: 'readonly' }) },
    { pkg: PAIR, record: tool('followup_read_c', { type: 'flow', name: 'crm_followup' }, { effect: 'read' }) },
    { pkg: PAIR, record: tool('tag_confirmed_c', { type: 'action', objectName: 'crm_case', name: 'tag_case' }, { requiresConfirmation: true }) },
    { pkg: PAIR, record: tool('reopen_confirmed_c', { type: 'action', objectName: 'crm_case', name: 'reopen_case' }, { requiresConfirmation: true }) },
    { pkg: PAIR, record: tool('pair_followup_c', { type: 'action', objectName: 'crm_case', name: 'pair_followup' }) },
    { pkg: BASE, record: tool('close_confirmed', { type: 'action', objectName: 'crm_case', name: 'close_case' }, { requiresConfirmation: true }) },
    { pkg: OTHER, record: tool('close_from_billing', { type: 'action', objectName: 'crm_case', name: 'close_case' }) },
    { pkg: PLATFORM, record: tool('platform_tool', { type: 'action', objectName: 'sys_user', name: 'deactivate' }) },
    { pkg: PLATFORM_PAIR, record: tool('sys_flow_pc', { type: 'flow', name: 'sys_flow' }) },
    { pkg: '', record: tool('env_only', { type: 'action', objectName: 'crm_case', name: 'close_case' }) },
    { pkg: BASE, record: tool('list_objects', { type: 'action', objectName: 'crm_case', name: 'close_case' }) },
    { pkg: BASE, record: tool('unbound') },
    { pkg: BASE, record: tool('shared_name', { type: 'action', objectName: 'crm_case', name: 'reopen_case' }) },
    { pkg: OTHER, record: tool('shared_name', { type: 'action', objectName: 'bill_invoice', name: 'void_invoice' }) },
];

const PERSON = { userId: 'u_person', systemPermissions: [] as string[] };
const ACCOUNT = { userId: 'u_agent', principalKind: 'agent', systemPermissions: [] as string[] };

function harness(opts: {
    tools?: ToolRow[];
    registryHolders?: boolean;
    /** More object and standalone action declarations, as the merged listings serve them. */
    objects?: any[];
    standalone?: any[];
    /** What a package ships under a declared customization, by action name. */
    shipped?: Record<string, any[]>;
    /** Changes an object's served actions, as a declared customization does. */
    serve?: (action: any) => any;
    /** A real engine whose handler registry answers `executeAction` (package-keyed, ADR-0150 D4). */
    engine?: ObjectQL;
} = {}) {
    const tools = opts.tools ?? TOOLS;
    const allObjects: any[] = [...OBJECTS, ...(opts.objects ?? [])].map((o: any) => (opts.serve ? { ...o, actions: (o.actions ?? []).map(opts.serve) } : o));
    const allStandalone: any[] = [...STANDALONE, ...(opts.standalone ?? [])];
    const objects = new Map(allObjects.map((o) => [o.name, o]));
    const holdersOf = (name: string) => tools.filter((t) => t.record.name === name && t.pkg !== '').map((t) => t.pkg);
    const registry: any = {
        getObject: (n: string) => objects.get(n),
        getItem: () => undefined,
        listItems: (type: string) => (type === 'action' ? Object.values(opts.shipped ?? {}).flat() : type === 'object' ? allObjects : []),
        getPackageOwnActions: (name: string) => opts.shipped?.[name] ?? [],
        getPackage: (id: string) => (MANIFESTS[id] ? { manifest: MANIFESTS[id] } : undefined),
        ...(opts.registryHolders === false ? {} : { packageScopedHoldersOf: (_type: string, name: string) => holdersOf(name) }),
        getNamespaceOwners: (ns: string) => Object.values(MANIFESTS).filter((m) => m.namespace === ns).map((m) => m.id),
        getNamespaceAddressOwners: (ns: string) => Object.values(MANIFESTS).filter((m) => m.namespace === ns).map((m) => m.id),
    };
    const engine = opts.engine;
    const executeAction = vi.fn(async (object: string, action: string, ctx: any, options?: { packageId?: string }) =>
        engine ? engine.executeAction(object, action, ctx, options) : ({ ran: true, params: ctx?.params }));
    const ql: any = {
        registry,
        getSchema: (n: string) => objects.get(n),
        find: vi.fn(async (_o: string, q: any) => (q?.where?.id === undefined || q.where.id === 'rec_1' ? [{ id: 'rec_1', name: 'Row' }] : [])),
        insert: vi.fn(), update: vi.fn(), delete: vi.fn(),
        executeAction,
        listRegisteredActions: (options?: { packageId?: string }) => engine ? engine.listRegisteredActions(options) : [
            ...OBJECTS.flatMap((o) => o.actions.map((a) => ({ objectName: o.name, actionName: handlerKey(o.name, a.name) }))),
            ...STANDALONE.map((a) => ({ objectName: a.objectName, actionName: handlerKey(a.objectName, a.name) }))],
    };
    const protocol: any = {
        resolveCallerPackageAddress: vi.fn(({ name, callerPackageId }: { name: string; callerPackageId: string }) => {
            const holders = holdersOf(name);
            if (holders.includes(callerPackageId)) return { kind: 'package', packageId: callerPackageId };
            if (holders.length > 1) {
                throw Object.assign(new Error(`The tool "${name}" is held by more than one package.`), {
                    code: 'RESOURCE_CONFLICT', status: 409,
                    refusal: { status: 'refused', candidates: holders.map((packageId) => ({ kind: 'package', packageId })) },
                });
            }
            if (holders.length === 1) return { kind: 'package', packageId: holders[0] };
            return tools.some((t) => t.record.name === name && t.pkg === '') ? { kind: 'environment' } : { kind: 'package', packageId: callerPackageId };
        }),
        getMetaItemForExecution: vi.fn(async ({ type, name, packageId }: { type?: string; name: string; packageId?: string }) => {
            if (type === 'action') {
                const action = allStandalone.find((a) => a.name === name && (packageId === undefined || a._packageId === packageId));
                return action ? { item: action } : {};
            }
            const row = tools.find((t) => t.record.name === name && t.pkg === packageId);
            return row ? { item: { _packageId: row.pkg, ...row.record } } : {};
        }),
        getMetaItems: vi.fn(async ({ type }: { type: string }) => ({
            items: type === 'object' ? allObjects : type === 'action' ? allStandalone : type === 'flow' ? FLOWS : [],
        })),
    };
    const flows = new Map(FLOWS.map((f) => [f.name, f]));
    const execute = vi.fn(async (_name: string, _ctx: any) => ({ success: true, output: { done: true } }));
    const automation = { execute, getFlow: vi.fn(async (n: string) => flows.get(n) ?? null) };
    const metadata: any = {
        load: vi.fn(async () => null),
        loadDiagnosed: vi.fn(async () => ({ data: null, degraded: false, errors: [] })),
        loadMany: vi.fn(async (type: string) => (type === 'action' ? allStandalone : [])),
        listObjects: vi.fn(async () => allObjects),
        getObject: vi.fn(async (n: string) => objects.get(n)),
    };
    const services: Record<string, unknown> = { objectql: ql, data: ql, metadata, protocol, automation };
    const resolve = (n: string) => services[n] ?? null;
    const kernel: any = { getService: resolve, getServiceAsync: async (n: string) => resolve(n), context: { getService: resolve } };
    const call = (toolName: string, callerPackageId: string, extra: Partial<ToolRecordCallRequest> = {}): Promise<any> =>
        dispatchToolRecord(kernel, { executionContext: PERSON as any, environmentId: 'platform', toolName, callerPackageId, ...extra } as ToolRecordCallRequest);
    const ctx: any = { request: { headers: {} }, environmentId: 'platform', executionContext: PERSON };
    const bridge = () => (new HttpDispatcher(kernel) as any).buildMcpBridge(ctx);
    return { kernel, call, executeAction, execute, protocol, bridge };
}

const ran = (h: ReturnType<typeof harness>) => h.executeAction.mock.calls.length;

describe('the tool-record door forwards a bound record to its target\'s own door (A10, A1)', () => {
    it('a record-only action runs through its record, and the action door alone refuses it', async () => {
        const h = harness();
        const viaRecord = await h.call('close_it', BASE, { arguments: { reason: 'duplicate' } });
        expect(viaRecord.status).toBe(200);
        expect(ran(h)).toBe(1);
        // The same action, asked of the action door under `ai`: not exposed, so refused.
        const direct: any = await dispatchAction(h.kernel, {
            executionContext: PERSON as any, environmentId: 'platform', objectName: 'crm_case', actionName: 'close_case', posture: 'ai',
        });
        expect({ status: direct.status, code: direct.body.error.code }).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
        expect(direct.body.error.message).toContain('is not exposed to AI');
        expect(ran(h)).toBe(1);
    });

    it('maps `input`: a constant, the current user, and a declared parameter passed through by name', async () => {
        const h = harness();
        await h.call('close_it', BASE, { arguments: { reason: 'duplicate' } });
        expect(h.executeAction.mock.calls[0][2].params).toMatchObject({ reason: 'duplicate', origin: 'ai', closed_by: 'u_person' });
    });

    it('refuses an argument the record does not declare, and runs nothing', async () => {
        const h = harness();
        const res = await h.call('close_it', BASE, { arguments: { reason: 'x', origin: 'forged' } });
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_FAILED');
        expect(ran(h)).toBe(0);
    });

    it('needs the referring package: a call that names none is refused before anything resolves', async () => {
        const h = harness();
        const res = await h.call('close_it', '');
        expect(res.status).toBe(400);
        expect(h.protocol.resolveCallerPackageAddress).not.toHaveBeenCalled();
    });

    it('a name two packages hold is refused 409 naming every candidate (ADR-0150, point 18)', async () => {
        const h = harness();
        const res = await h.call('shared_name', PLATFORM);
        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe('RESOURCE_CONFLICT');
        expect(res.body.error.details.candidates).toEqual([{ kind: 'package', packageId: BASE }, { kind: 'package', packageId: OTHER }]);
        expect(ran(h)).toBe(0);
    });

    it('the action\'s own `ai.requiresConfirmation` is inherited: refused without a confirmation, run with one', async () => {
        const h = harness();
        const refused = await h.call('escalate_it', BASE);
        expect(refused.status).toBe(428);
        expect(refused.body.error.code).toBe('ACTION_CONFIRMATION_REQUIRED');
        expect(ran(h)).toBe(0);
        expect((await h.call('escalate_it', BASE, { confirm: true })).status).toBe(200);
        expect(ran(h)).toBe(1);
    });

    it('an action on a `sys_*` object still needs its own `ai.exposed`, whoever\'s record binds it', async () => {
        const h = harness();
        const res = await h.call('nudge_it', BASE);
        expect({ status: res.status, code: res.body.error.code }).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
        expect(res.body.error.message).toContain('system object');
        expect(ran(h)).toBe(0);
    });
});

describe('G-b: a customer-opened tool waits for the asking person; an AI service account cannot use it', () => {
    it('a pair record on a base action the base app did not expose is refused without a person\'s confirmation', async () => {
        const h = harness();
        const res = await h.call('close_it_c', PAIR, { arguments: { note: 'n' } });
        expect(res.status).toBe(428);
        expect(res.body.error.code).toBe('ACTION_CONFIRMATION_REQUIRED');
        expect(res.body.error.details).toMatchObject({ actionName: 'close_case', objectName: 'crm_case', confirmationMember: 'confirm' });
        expect(res.body.error.details.reason).toBeUndefined();
        expect(ran(h)).toBe(0);
    });

    it('…and runs once the person confirmed, with `{ param }` mapped and the mapped parameter not passed twice', async () => {
        const h = harness();
        const res = await h.call('close_it_c', PAIR, { arguments: { note: 'from the person' }, confirm: true });
        expect(res.status).toBe(200);
        const params = h.executeAction.mock.calls[0][2].params;
        expect(params).toMatchObject({ reason: 'from the person' });
        expect(params).not.toHaveProperty('note');
    });

    it('an AI service account is refused whatever it sends, `reason: service_account`', async () => {
        const h = harness();
        const res = await h.call('close_it_c', PAIR, { executionContext: ACCOUNT as any, confirm: true });
        expect(res.status).toBe(428);
        expect(res.body.error.details.reason).toBe('service_account');
        expect(ran(h)).toBe(0);
    });

    it('on a target the base app exposed, the confirmation is the inherited one: none asked here', async () => {
        const h = harness();
        expect((await h.call('reopen_it_c', PAIR)).status).toBe(200);
    });

    it('a pair record on the pair\'s own action is not customer-opened', async () => {
        const h = harness();
        expect((await h.call('tag_it_c', PAIR)).status).toBe(200);
    });
});

describe('G-c: the derivation is the door\'s own, never a value a caller sets', () => {
    it('an opening of the same shape that the door did not issue opens nothing', () => {
        const shaped = { toolName: 'close_it', recordPackageId: BASE, throughPair: false, requiresConfirmation: false };
        expect(toolRecordOpeningOf(shaped)).toBeUndefined();
        expect(toolRecordOpeningOf(issueToolRecordOpening(shaped))).toEqual(shaped);
    });

    it('a record bound to no package opens nothing', async () => {
        const h = harness();
        const res = await h.call('env_only', BASE);
        expect(res.status).toBe(403);
        expect(res.body.error.message).toContain('bound to no package');
        expect(ran(h)).toBe(0);
    });

    it('a record without a binding opens nothing', async () => {
        const h = harness();
        const res = await h.call('unbound', BASE);
        expect(res.status).toBe(403);
        expect(res.body.error.message).toContain('has no `binding`');
    });

    it('a record under a reserved name opens nothing', async () => {
        const h = harness();
        const res = await h.call('list_objects', BASE);
        expect(res.status).toBe(403);
        expect(res.body.error.message).toContain('the name of a tool the platform registers');
        expect(ran(h)).toBe(0);
    });
});

describe('A9 reach: own package, and for a pair record its base app — nothing else', () => {
    it('a vendor target outside reach is refused: a pair record on another app\'s action', async () => {
        const h = harness();
        const res = await h.call('void_it_c', PAIR);
        expect(res.status).toBe(403);
        expect(res.body.error.message).toContain('names no action');
        expect(ran(h)).toBe(0);
    });

    it('a package that depends on the app binds nothing of it: only the pair widens', async () => {
        const h = harness();
        const res = await h.call('close_from_billing', OTHER);
        expect(res.status).toBe(403);
        expect(ran(h)).toBe(0);
    });
});

describe('A8 top-level-only targets, G-c foreign record stamp, confirmation member must be literal `true`', () => {
    it('A8: a binding without `objectName` names a top-level action only, never an object\'s action of the same name', async () => {
        const h = harness({ tools: [{ pkg: BASE, record: tool('close_top', { type: 'action', name: 'close_case' }) }] });
        const res = await h.call('close_top', BASE);
        expect(res.status).toBe(403);
        expect(res.body.error.message).toContain("top-level 'close_case'");
        expect(ran(h)).toBe(0);
    });

    it('G-c: a record read at one package but stamped with another opens nothing', async () => {
        const reopen = { type: 'action', objectName: 'crm_case', name: 'reopen_case' };
        const h = harness({ tools: [{ pkg: BASE, record: tool('foreign_stamp', reopen, { _packageId: OTHER }) }] });
        const res = await h.call('foreign_stamp', BASE);
        expect(res.status).toBe(403);
        expect(res.body.error.message).toContain('stamped with another package');
        expect(ran(h)).toBe(0);
    });

    it('a `confirm` that is not the boolean `true` confirms nothing, on the action path and the flow path', async () => {
        const h = harness();
        const onAction = await h.call('close_it_c', PAIR, { arguments: { note: 'n' }, confirm: 'true' as any });
        expect(onAction.status).toBe(428);
        expect(onAction.body.error.code).toBe('ACTION_CONFIRMATION_REQUIRED');
        const onFlow = await h.call('followup_c', PAIR, { arguments: { note: 'n' }, confirm: 1 as any });
        expect(onFlow.status).toBe(428);
        expect(onFlow.body.error.code).toBe('ACTION_CONFIRMATION_REQUIRED');
        expect(ran(h)).toBe(0);
        expect(h.execute).not.toHaveBeenCalled();
    });
});

describe('G-e: a pair record never takes a base tool\'s name', () => {
    it('refused under a base tool\'s name', async () => {
        const h = harness();
        const res = await h.call('base_tool', PAIR);
        expect(res.status).toBe(403);
        expect(res.body.error.message).toContain('never replaces a base tool');
        expect(ran(h)).toBe(0);
    });

    it('fails closed where the registry cannot say who holds the name', async () => {
        const h = harness({ registryHolders: false });
        const res = await h.call('reopen_it_c', PAIR);
        expect(res.status).toBe(403);
        expect(ran(h)).toBe(0);
    });
});

describe('G-g: the platform opens nothing through a record', () => {
    it('a record bound to a platform action is refused', async () => {
        const h = harness();
        const res = await h.call('deactivate_it', BASE);
        expect(res.status).toBe(403);
        expect(res.body.error.message).toContain('is the platform\'s');
        expect(ran(h)).toBe(0);
    });

    it('a platform package\'s own record is refused', async () => {
        const h = harness();
        const res = await h.call('platform_tool', PLATFORM);
        expect(res.status).toBe(403);
        expect(res.body.error.message).toContain(`its package '${PLATFORM}' is the platform's`);
        expect(ran(h)).toBe(0);
    });

    it('a pair of the platform package does not reach the platform: its record on a platform flow is refused', async () => {
        const h = harness();
        const res = await h.call('sys_flow_pc', PLATFORM_PAIR, { confirm: true });
        expect(res.status).toBe(403);
        expect(res.body.error.message).toContain('is the platform\'s');
        expect(h.execute).not.toHaveBeenCalled();
    });

    it('a record bound to a platform flow is refused', async () => {
        const h = harness();
        const res = await h.call('sys_flow_c', PAIR, { confirm: true });
        expect(res.status).toBe(403);
        expect(h.execute).not.toHaveBeenCalled();
    });

    it('a record stamped as one of the platform\'s own tools is refused, whichever package holds it', async () => {
        const reopen = { type: 'action', objectName: 'crm_case', name: 'reopen_case' };
        const h = harness({ tools: [{ pkg: BASE, record: tool('stamped_tool', reopen, { _provenance: 'platform' }) }] });
        const res = await h.call('stamped_tool', BASE);
        expect(res.status).toBe(403);
        expect(res.body.error.message).toContain('a record of the platform\'s own tools');
        expect(ran(h)).toBe(0);
    });

    it('fails closed on a package whose manifest this deployment cannot read (point 11 gives no test)', async () => {
        const reopen = { type: 'action', objectName: 'crm_case', name: 'reopen_case' };
        const h = harness({ tools: [{ pkg: 'unlisted_pkg', record: tool('unlisted_tool', reopen) }] });
        const res = await h.call('unlisted_tool', 'unlisted_pkg');
        expect(res.status).toBe(403);
        expect(res.body.error.message).toContain('not one this deployment can read');
        expect(ran(h)).toBe(0);
    });
});

describe('a flow-bound record: a write until `effect` says otherwise, started through the flow-start check (G-d)', () => {
    it('refused without a person\'s confirmation, naming the tool', async () => {
        const h = harness();
        const res = await h.call('pair_flow_c', PAIR);
        expect(res.status).toBe(428);
        expect(res.body.error.details).toMatchObject({ actionName: 'pair_flow_c', confirmationMember: 'confirm' });
        expect(h.execute).not.toHaveBeenCalled();
    });

    it('started through the flow trigger with the mapped input once the person confirmed', async () => {
        const h = harness();
        const res = await h.call('followup_c', PAIR, { arguments: { note: 'call back' }, confirm: true });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(h.execute).toHaveBeenCalledTimes(1);
        expect(h.execute.mock.calls[0][0]).toBe('crm_followup');
        expect(h.execute.mock.calls[0][1].params).toMatchObject({ note: 'call back' });
    });

    it('G-d: the base app\'s confirmation-gated action that starts the flow travels to it for an AI service account', async () => {
        const h = harness();
        const res = await h.call('followup_c', PAIR, { executionContext: ACCOUNT as any, confirm: true });
        expect(res.status).toBe(428);
        expect(res.body.error.details).toMatchObject({ actionName: 'start_followup', objectName: 'crm_case', reason: 'service_account' });
        expect(h.execute).not.toHaveBeenCalled();
    });

    it('G-d, G-a: …and stays with that flow under a customization of the action that starts another', async () => {
        const shipped = OBJECTS.flatMap((o) => o.actions as any[]).find((a) => a.name === 'start_followup');
        const h = harness({
            shipped: { start_followup: [{ ...shipped, objectName: 'crm_case', _packageId: BASE }] },
            serve: (a) => (a.name === 'start_followup' ? { ...a, target: 'pair_flow', overrides: { package: BASE } } : a),
        });
        const res = await h.call('followup_c', PAIR, { executionContext: ACCOUNT as any, confirm: true });
        expect(res.status).toBe(428);
        expect(res.body.error.details).toMatchObject({ actionName: 'start_followup', objectName: 'crm_case', reason: 'service_account' });
        expect(h.execute).not.toHaveBeenCalled();
    });

    it('an AI service account cannot use a flow-bound tool at all', async () => {
        const h = harness();
        const res = await h.call('pair_flow_c', PAIR, { executionContext: ACCOUNT as any, confirm: true });
        expect(res.status).toBe(428);
        expect(res.body.error.details).toMatchObject({ actionName: 'pair_flow_c', reason: 'service_account' });
        expect(h.execute).not.toHaveBeenCalled();
    });

    it('the flow\'s own `requiredPermissions` answer first: nobody confirms a start the server refuses', async () => {
        const h = harness();
        const res = await h.call('locked_flow_c', PAIR);
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('PERMISSION_DENIED');
        expect(h.execute).not.toHaveBeenCalled();
    });

    it.each(['pair_flow_c', 'pair_flow_read_c', 'pair_followup_c'])('who starts it is a member of an organization: \'%s\' refuses anyone else before it asks to confirm', async (name) => {
        const h = harness();
        const res = await h.call(name, PAIR, { executionContext: { ...PERSON, accessible_org_ids: [] } as any });
        expect(res.status).toBe(403);
        expect(res.body.error).toMatchObject({ code: 'PERMISSION_DENIED', message: MEMBERSHIP_START_REFUSAL.message });
        expect(h.execute).not.toHaveBeenCalled();
        // A member of any organization goes on to what the record asks.
        const member = await h.call(name, PAIR, { executionContext: { ...PERSON, accessible_org_ids: ['org_b'] } as any });
        expect(member.status).not.toBe(403);
    });

    it('…and a record on a flow nobody holds gives them that answer too: it is asked before the flow is looked up', async () => {
        const h = harness({ tools: [...TOOLS, { pkg: PAIR, record: tool('gone_flow_c', { type: 'flow', name: 'gone_flow' }) }] });
        const res = await h.call('gone_flow_c', PAIR, { executionContext: { ...PERSON, accessible_org_ids: [] } as any });
        expect([res.status, res.body.error.message]).toEqual([403, MEMBERSHIP_START_REFUSAL.message]);
        const member = await h.call('gone_flow_c', PAIR, { executionContext: { ...PERSON, accessible_org_ids: ['org_b'] } as any });
        // The door's own answer about the binding, which a person it never serves is not told.
        expect(member.body.error.message).not.toBe(MEMBERSHIP_START_REFUSAL.message);
        expect(h.execute).not.toHaveBeenCalled();
    });
});

describe('"Policy fields": a flow-bound `effect: \'read\'` skips the effect confirmation only on a flow of the record\'s own package', () => {
    it('a record on its own package\'s flow declared `read` runs without a confirmation', async () => {
        const h = harness();
        const res = await h.call('pair_flow_read_c', PAIR);
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(h.execute).toHaveBeenCalledTimes(1);
        expect(h.execute.mock.calls[0][0]).toBe('pair_flow');
    });

    it('…and an AI service account may use it: no confirmation is asked, so none is confirmed for itself', async () => {
        const h = harness();
        const res = await h.call('pair_flow_read_c', PAIR, { executionContext: ACCOUNT as any });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(h.execute).toHaveBeenCalledTimes(1);
    });

    it('`effect: \'write\'`, and a stored `effect` that is neither value, read as `write`: refused without a confirmation', async () => {
        for (const name of ['pair_flow_write_c', 'pair_flow_unreadable_effect_c']) {
            const h = harness();
            const res = await h.call(name, PAIR);
            expect(res.status, name).toBe(428);
            expect(res.body.error.code).toBe('ACTION_CONFIRMATION_REQUIRED');
            expect(res.body.error.details).toMatchObject({ actionName: name, confirmationMember: 'confirm' });
            expect(h.execute).not.toHaveBeenCalled();
        }
    });

    it('the record\'s own `requiresConfirmation: true` confirms a `read` flow call; an account cannot use it', async () => {
        const h = harness();
        const refused = await h.call('pair_flow_read_confirmed_c', PAIR);
        expect(refused.status).toBe(428);
        expect(refused.body.error.code).toBe('ACTION_CONFIRMATION_REQUIRED');
        expect(refused.body.error.message).toContain('requiresConfirmation');
        const account = await h.call('pair_flow_read_confirmed_c', PAIR, { executionContext: ACCOUNT as any, confirm: true });
        expect(account.status).toBe(428);
        expect(account.body.error.details.reason).toBe('service_account');
        expect(h.execute).not.toHaveBeenCalled();
        expect((await h.call('pair_flow_read_confirmed_c', PAIR, { confirm: true })).status).toBe(200);
        expect(h.execute).toHaveBeenCalledTimes(1);
    });

    it('G-b: a pair record on the base app\'s flow is customer-opened, so `read` skips nothing', async () => {
        const h = harness();
        const res = await h.call('followup_read_c', PAIR);
        expect(res.status).toBe(428);
        expect(res.body.error.message).toContain('base app');
        const account = await h.call('followup_read_c', PAIR, { executionContext: ACCOUNT as any, confirm: true });
        expect(account.status).toBe(428);
        expect(h.execute).not.toHaveBeenCalled();
    });
});

describe('"Policy fields": the record\'s own `requiresConfirmation: true` always confirms an action-bound call', () => {
    it('on an action that declares no confirmation, in the record\'s own package: refused, then run once confirmed', async () => {
        const h = harness();
        const refused = await h.call('close_confirmed', BASE, { arguments: { reason: 'x' } });
        expect(refused.status).toBe(428);
        expect(refused.body.error.code).toBe('ACTION_CONFIRMATION_REQUIRED');
        expect(refused.body.error.details).toMatchObject({ actionName: 'close_case', objectName: 'crm_case', confirmationMember: 'confirm' });
        expect(ran(h)).toBe(0);
        expect((await h.call('close_confirmed', BASE, { arguments: { reason: 'x' }, confirm: true })).status).toBe(200);
        expect(ran(h)).toBe(1);
    });

    it('a pair record on the pair\'s own action: tightened the same way; an AI service account cannot use it', async () => {
        const h = harness();
        expect((await h.call('tag_confirmed_c', PAIR)).status).toBe(428);
        const account = await h.call('tag_confirmed_c', PAIR, { executionContext: ACCOUNT as any, confirm: true });
        expect(account.status).toBe(428);
        expect(account.body.error.details.reason).toBe('service_account');
        expect(ran(h)).toBe(0);
        expect((await h.call('tag_confirmed_c', PAIR, { confirm: true })).status).toBe(200);
    });

    it('G-b: on a target the base app exposed, the inherited confirmation is only tightened by the record', async () => {
        const h = harness();
        // Without the key the same target asks nothing (the G-b case above); with it, every call is confirmed.
        expect((await h.call('reopen_confirmed_c', PAIR)).status).toBe(428);
        expect(ran(h)).toBe(0);
        expect((await h.call('reopen_confirmed_c', PAIR, { confirm: true })).status).toBe(200);
    });
});

describe('design note n4: the door judges the binding\'s own target, and does not follow a flow action to the flow it starts', () => {
    it('a pair record on the pair\'s own `type: \'flow\'` action that starts a base flow is confirmed by that action\'s rules only', async () => {
        const h = harness();
        // The action declares no `ai.requiresConfirmation` and is the pair's own, so it is
        // not customer-opened (G-b judges the binding's target) and nothing is asked here,
        // while a record bound to the same base flow directly is always confirmed.
        const res = await h.call('pair_followup_c', PAIR);
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(h.execute.mock.calls.map((c) => c[0])).toEqual(['crm_followup']);
        expect((await h.call('followup_read_c', PAIR)).status).toBe(428);
    });
});

describe('A12: MCP `list_actions` / `run_action` answer from `ai.exposed` alone, records or not', () => {
    it('a record-only action is neither listed nor run over MCP, while its record runs it', async () => {
        const h = harness();
        const listed = ((await h.bridge().listActions()) as any[]).map((a) => `${a.objectName}.${a.name}`);
        expect(listed).toContain('crm_case.reopen_case');
        expect(listed).not.toContain('crm_case.close_case');
        await expect(h.bridge().runAction('close_case', { objectName: 'crm_case' })).rejects.toThrow(/not exposed to AI/);
        expect(ran(h)).toBe(0);
        expect((await h.call('close_it', BASE)).status).toBe(200);
    });
});

describe('the binding and the input mapping, read as stored', () => {
    it('a binding the door cannot read whole opens nothing', () => {
        expect(toolRecordBindingOf({ binding: { type: 'connector', connector: 'x', action: 'y' } })).toHaveProperty('reason');
        expect(toolRecordBindingOf({ binding: { type: 'action', name: 'a', input: { k: { nested: 1 } } } })).toHaveProperty('reason');
        expect(toolRecordBindingOf({ binding: { type: 'action', name: 'a', input: { k: [1] } } })).toHaveProperty('reason');
        expect(toolRecordBindingOf({ binding: { type: 'flow', name: 'f', input: { k: 'v' } } })).toEqual({ type: 'flow', name: 'f', input: { k: 'v' } });
    });

    it('a constant fixed in `input` is never taken from the model; the current user needs a user', () => {
        const binding = { type: 'action' as const, name: 'a', input: { origin: 'ai', who: { context: 'current_user' as const } } };
        expect(mapToolRecordInput({ binding, declared: ['origin'], supplied: { origin: 'model' }, currentUserId: 'u1' }))
            .toEqual({ ok: true, values: { origin: 'ai', who: 'u1' } });
        expect(mapToolRecordInput({ binding, declared: [], supplied: {}, currentUserId: undefined })).toMatchObject({ ok: false, field: 'who' });
    });

    it('a parameter a `{ param }` entry consumes is passed only under that entry\'s key, never under its own name', () => {
        // The shape the lint rule `ai-tool-binding-input-unsourced` reads the same way: the consumed
        // parameter sources no target input of its own name, so an action requiring `note` gets no value.
        const binding = { type: 'action' as const, name: 'a', input: { reason: { param: 'note' } } };
        const mapped = mapToolRecordInput({ binding, declared: ['note'], supplied: { note: 'from the model' }, currentUserId: undefined });
        expect(mapped).toEqual({ ok: true, values: { reason: 'from the model' } });
        // Sourcing the same-named input takes its own entry.
        const both = { ...binding, input: { reason: { param: 'note' }, note: { param: 'note' } } };
        expect(mapToolRecordInput({ binding: both, declared: ['note'], supplied: { note: 'from the model' }, currentUserId: undefined }))
            .toEqual({ ok: true, values: { reason: 'from the model', note: 'from the model' } });
    });
});

describe('a record bound to a script action of an environment-authored package runs as the action door runs it', () => {
    // The stored rows of a package installed through the protocol and authored
    // through the draft door: the object and its body actions carry the
    // package's stamp, and the engine plugin's authored-action resync binds
    // each body under `metadata-service` at the package's coordinate (its
    // fifth argument, the row's `_packageId`), as `resyncAuthoredActionsNow`
    // does; `plugin-authored-actions.test.ts` pins that call.
    const NOTE = { name: 'mz_note', label: 'Note', fields: {}, _packageId: NOTES };
    const body = { language: 'js', source: 'return { pong: true };' };
    const PING = { name: 'ping_note', label: 'Ping', objectName: 'mz_note', type: 'script', body, ai: { exposed: true }, _packageId: NOTES };
    const GATE = { name: 'gate_note', label: 'Gate', objectName: 'mz_note', type: 'script', body, ai: { exposed: true, requiresConfirmation: true }, _packageId: NOTES };
    const NOTE_TOOLS: ToolRow[] = [
        { pkg: NOTES, record: tool('ping_it', { type: 'action', objectName: 'mz_note', name: 'ping_note' }) },
        { pkg: NOTES, record: tool('gate_it', { type: 'action', objectName: 'mz_note', name: 'gate_note' }) },
    ];
    const authored = () => {
        const engine = new ObjectQL();
        const bodies: string[] = [];
        for (const action of [PING, GATE]) {
            engine.registerAction('mz_note', action.name, async () => { bodies.push(action.name); return { pong: true }; }, 'metadata-service', action._packageId);
        }
        const h = harness({ tools: NOTE_TOOLS, objects: [NOTE], standalone: [PING, GATE], engine });
        return { h, bodies };
    };

    it('the action door runs the stored script action (the control)', async () => {
        const { h, bodies } = authored();
        const direct: any = await dispatchAction(h.kernel, {
            executionContext: PERSON as any, environmentId: 'platform', objectName: 'mz_note', actionName: 'ping_note', posture: 'ai',
        });
        expect(direct.status, JSON.stringify(direct.body)).toBe(200);
        expect(bodies).toEqual(['ping_note']);
    });

    it('the tool-record door runs it too: 200, its body ran once', async () => {
        const { h, bodies } = authored();
        const res = await h.call('ping_it', NOTES);
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(bodies).toEqual(['ping_note']);
    });

    it('a gated stored script action: refused 428 without the person, run once confirmed', async () => {
        const { h, bodies } = authored();
        const refused = await h.call('gate_it', NOTES);
        expect({ status: refused.status, code: refused.body.error.code }).toEqual({ status: 428, code: 'ACTION_CONFIRMATION_REQUIRED' });
        expect(bodies).toEqual([]);
        const confirmed = await h.call('gate_it', NOTES, { confirm: true });
        expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
        expect(bodies).toEqual(['gate_note']);
    });

    // [ADR-0150 D5] The addressed doors name the package, so the dispatch is
    // package-qualified: each reaches the stored body exactly as the bare
    // dispatch does.
    it('`dispatchAction` with the package\'s namespace runs the stored body: 200, once', async () => {
        const { h, bodies } = authored();
        const res: any = await dispatchAction(h.kernel, {
            executionContext: PERSON as any, environmentId: 'platform', namespace: 'mz', objectName: 'mz_note', actionName: 'ping_note',
        });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(bodies).toEqual(['ping_note']);
    });

    it('the REST addressed route `/actions/mz/mz_note/ping_note` runs the stored body: 200, once', async () => {
        const { h, bodies } = authored();
        const dispatcher = new HttpDispatcher(h.kernel);
        (dispatcher as any).timedResolveExecutionContext = async () => ({ ...PERSON });
        const path = '/actions/mz/mz_note/ping_note';
        const request = new Request(`http://localhost/api/v1${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
        const res: any = (await dispatcher.dispatch('POST', path, {}, {}, { request } as any, '/api/v1')).response;
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(bodies).toEqual(['ping_note']);
    });

    it('MCP `run_action` with the package\'s namespace runs the stored body, once', async () => {
        const { h, bodies } = authored();
        await h.bridge().runAction('ping_note', { namespace: 'mz', objectName: 'mz_note' });
        expect(bodies).toEqual(['ping_note']);
    });

    it('another package declaring the same name on the same key: the record runs its own package\'s stored body, never the other holder\'s', async () => {
        const engine = new ObjectQL();
        const bodies: string[] = [];
        engine.registerAction('mz_note', 'ping_note', async () => { bodies.push('billing'); return { billing: true }; }, `app:${OTHER}`);
        engine.registerAction('mz_note', 'ping_note', async () => { bodies.push('notes'); return { pong: true }; }, 'metadata-service', NOTES);
        const BILLING_PING = { ...scriptAction('mz_note', 'ping_note'), ai: { exposed: true }, _packageId: OTHER };
        const h = harness({ tools: NOTE_TOOLS, objects: [NOTE], standalone: [PING, BILLING_PING], engine });
        const res = await h.call('ping_it', NOTES);
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(bodies).toEqual(['notes']);
    });
});

describe('`expectedBinding`: the door runs only the binding the caller expects', () => {
    const CLOSE_IT = { type: 'action', objectName: 'crm_case', name: 'close_case', input: { origin: 'ai', closed_by: { context: 'current_user' } } } as const;

    it('the binding the caller read runs as before, compared structurally (key order is not a difference)', async () => {
        const h = harness();
        const expectedBinding = { type: 'action', name: 'close_case', input: { closed_by: { context: 'current_user' }, origin: 'ai' }, objectName: 'crm_case' } as const;
        const res = await h.call('close_it', BASE, { arguments: { reason: 'duplicate' }, expectedBinding });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(ran(h)).toBe(1);
    });

    it('a record rebound between the caller\'s read and the call is refused 409 `binding_changed`, and nothing runs', async () => {
        // The caller read `close_it` bound to `close_case`; before its call, the record was rebound to `reopen_case`.
        const tools: ToolRow[] = [{ pkg: BASE, record: tool('close_it', { type: 'action', objectName: 'crm_case', name: 'reopen_case' }) }];
        const h = harness({ tools });
        const res = await h.call('close_it', BASE, { arguments: { reason: 'duplicate' }, expectedBinding: CLOSE_IT });
        expect({ status: res.status, code: res.body.error.code, reason: res.body.error.details.reason })
            .toEqual({ status: 409, code: 'RESOURCE_CONFLICT', reason: 'binding_changed' });
        expect(ran(h)).toBe(0);
        expect(h.execute).not.toHaveBeenCalled();
    });

    it('a rebound flow record is refused the same way, before its confirmation is asked', async () => {
        const h = harness();
        const res = await h.call('followup_c', PAIR, { arguments: { note: 'n' }, expectedBinding: { type: 'flow', name: 'crm_followup', input: { note: { param: 'reason' } } } });
        expect({ status: res.status, reason: res.body.error.details.reason }).toEqual({ status: 409, reason: 'binding_changed' });
        expect(h.execute).not.toHaveBeenCalled();
    });

    it('absent, the door runs the binding it reads: the rebound record runs', async () => {
        const tools: ToolRow[] = [{ pkg: BASE, record: tool('close_it', { type: 'action', objectName: 'crm_case', name: 'reopen_case' }) }];
        const h = harness({ tools });
        expect((await h.call('close_it', BASE)).status).toBe(200);
        expect(h.executeAction.mock.calls.map((c) => c[1])).toEqual([handlerKey('crm_case', 'reopen_case')]);
    });

    it('an `expectedBinding` the record reader cannot read is the caller\'s 400, and nothing is resolved', async () => {
        const h = harness();
        const res = await h.call('close_it', BASE, { expectedBinding: { type: 'action', name: '' } as any });
        expect({ status: res.status, code: res.body.error.code }).toEqual({ status: 400, code: 'VALIDATION_FAILED' });
        expect(res.body.error.details.fields[0].field).toBe('expectedBinding');
        expect(h.protocol.resolveCallerPackageAddress).not.toHaveBeenCalled();
    });

    it('what "the same binding" means: target, object and every input value, structurally', () => {
        const base: ToolRecordBinding = { type: 'action', objectName: 'o', name: 'a', input: { k: 'v', n: 1, p: { param: 'x' }, u: { context: 'current_user' }, z: null } };
        const same = (b: unknown) => sameToolRecordBinding(base, toolRecordBindingOf({ binding: b }) as ToolRecordBinding);
        expect(same({ name: 'a', objectName: 'o', type: 'action', input: { z: null, u: { context: 'current_user' }, p: { param: 'x' }, n: 1, k: 'v' } })).toBe(true);
        expect(same({ ...base, type: 'flow', objectName: undefined })).toBe(false);
        expect(same({ ...base, name: 'b' })).toBe(false);
        expect(same({ ...base, objectName: 'other' })).toBe(false);
        expect(same({ type: 'action', name: 'a', input: base.input })).toBe(false); // objectName dropped: a top-level target
        expect(same({ ...base, input: { ...base.input, k: 'w' } })).toBe(false);
        expect(same({ ...base, input: { ...base.input, n: '1' } })).toBe(false); // `===`: 1 is not '1'
        expect(same({ ...base, input: { ...base.input, p: { param: 'y' } } })).toBe(false);
        expect(same({ ...base, input: { ...base.input, p: 'x' } })).toBe(false); // a constant is not a `{ param }` source
        expect(same({ ...base, input: { ...base.input, extra: 1 } })).toBe(false);
        const { z: _z, ...fewer } = base.input;
        expect(same({ ...base, input: fewer })).toBe(false);
        // An absent `input` and an empty one read the same.
        const bare: ToolRecordBinding = { type: 'flow', name: 'f', input: {} };
        expect(sameToolRecordBinding(bare, toolRecordBindingOf({ binding: { type: 'flow', name: 'f' } }) as ToolRecordBinding)).toBe(true);
    });
});

describe('[#46717] a tool record bound to an action: a `json` param refuses the text of a list, as MCP run_action does', () => {
    const LOAD = {
        ...scriptAction('crm_case', 'load_case'), _packageId: PAIR,
        params: [{ name: 'payload', type: 'json' }],
    };
    const LOAD_TOOL: ToolRow = {
        pkg: PAIR,
        record: {
            ...tool('load_it_c', { type: 'action', objectName: 'crm_case', name: 'load_case' }),
            parameters: { type: 'object', properties: { payload: {} } },
        },
    };
    const load = async (payload: unknown) => {
        const h = harness({ tools: [LOAD_TOOL], standalone: [LOAD] });
        return { h, res: await h.call('load_it_c', PAIR, { arguments: { payload } }) };
    };

    it('refuses the text and runs nothing; the list itself, and any other text, run', async () => {
        const refused = await load('[{"a":1}]');
        expect(refused.res.status).toBe(400);
        expect(refused.res.body.error).toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringContaining('Send the list itself') });
        expect(ran(refused.h)).toBe(0);
        for (const payload of [[{ a: 1 }], 'a note']) {
            const { h, res } = await load(payload);
            expect(res.status, JSON.stringify(res.body)).toBe(200);
            expect(h.executeAction.mock.calls[0][2].params).toMatchObject({ payload });
        }
    });
});
