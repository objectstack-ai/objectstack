// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41942, ruling 7853930438] The `/automation` update door (`PUT /:name`) and
 * clone door (`POST /:name/clone`) JUDGE a definition, SAVE it, and only then
 * REGISTER it with the engine.
 *
 * ## What was measured before this card
 *
 * `registerAndSaveFlow` called the engine's `registerFlow` before the metadata
 * store's `saveMetaItem`, whose publish gate refuses a flow with a node type no
 * executor runs (`422 INVALID_METADATA`, rule `flow-node-type-no-executor`). So
 * a refused body was registered first: the engine logged its "fails at
 * execution time" WARN, pushed a version history row and re-armed the trigger,
 * then the door put the held body back. The cases below go red on that tree:
 * `registerFlow` is called for a body the store refuses.
 *
 * ## The rig
 *
 * The real `HttpDispatcher`. The engine is a model with the three effects
 * `AutomationEngine.registerFlow` has and `judgeFlowWrite` has not (their own
 * parity is pinned in service-automation's `engine-judge-flow-write.test.ts`):
 * a version history row per registration, a trigger re-arm per registration,
 * and the unknown-node-type WARN for a node type outside its vocabulary. The
 * store is a protocol double whose save answers the gate's envelope. Only the
 * envelope (`code` + `status`) of a refusal is asserted, never its sentence.
 */

import { describe, it, expect, vi } from 'vitest';
// The dispatcher's reach loads this dependency in a function body; paid here,
// at collection, not inside the first case's clocked window.
import '@objectstack/metadata';

import { HttpDispatcher } from '../http-dispatcher.js';

const CTX = { request: {}, executionContext: { userId: 'u_admin', systemPermissions: ['manage_metadata'] } } as any;

const EXISTING = 'customer_flow';
const SOURCE = 'crm_escalation';
const COPY = { name: 'acme_escalation', label: 'Escalation (ACME)' };
const BASE_PACKAGE = 'crm';
const KNOWN_NODE_TYPES = new Set(['start', 'end', 'assignment']);

const flowOf = (name: string, middleType = 'assignment') => ({
    name,
    label: name,
    type: 'autolaunched',
    status: 'active',
    nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'weird', type: middleType, label: 'Middle' },
        { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
        { id: 'e1', source: 'start', target: 'weird' },
        { id: 'e2', source: 'weird', target: 'end' },
    ],
});

/** The publish gate's refusal, as `saveMetaItem` throws it: an ADR-0112 envelope. */
const gateRefusal = () => Object.assign(
    new Error('Publishing this flow is refused: node weird has a type no executor runs.'),
    { code: 'INVALID_METADATA', status: 422 },
);

/** An engine verdict, as `registerFlow` / `judgeFlowWrite` throw one. */
const ENGINE_REFUSED_LABEL = '__engine_refuses__';

function rig(options: { save?: 'ok' | 'gate-refuses'; judge?: boolean } = {}) {
    const { save = 'ok', judge = true } = options;
    const flows = new Map<string, Record<string, unknown>>([
        [EXISTING, flowOf(EXISTING)],
        [SOURCE, { ...flowOf(SOURCE), _packageId: BASE_PACKAGE }],
    ]);
    const history: Array<{ name: string; definition: unknown }> = [];
    const armed: string[] = [];
    const warn = vi.fn();
    const calls: string[] = [];

    const verdict = (definition: unknown) => {
        if ((definition as { label?: unknown }).label === ENGINE_REFUSED_LABEL) {
            throw new Error('Invalid flow definition: label is reserved');
        }
    };
    const registerFlow = vi.fn((name: string, definition: unknown) => {
        calls.push('register');
        verdict(definition);
        history.push({ name, definition });
        flows.set(name, definition as Record<string, unknown>);
        const nodes = (definition as { nodes?: Array<{ type: string }> }).nodes ?? [];
        const unknownTypes = nodes.map((n) => n.type).filter((t) => !KNOWN_NODE_TYPES.has(t));
        if (unknownTypes.length > 0) warn(`flow '${name}' references node type(s) with no registered executor`, { unknownTypes });
        armed.push(name);
        return definition;
    });
    const judgeFlowWrite = vi.fn((_name: string, definition: unknown) => {
        calls.push('judge');
        verdict(definition);
        return definition;
    });
    const automation = {
        getFlow: vi.fn(async (name: string) => flows.get(name) ?? null),
        registerFlow,
        unregisterFlow: vi.fn((name: string) => { calls.push('unregister'); flows.delete(name); }),
        ...(judge ? { judgeFlowWrite } : {}),
    };
    const saveMetaItem = vi.fn(async () => {
        calls.push('save');
        if (save === 'gate-refuses') throw gateRefusal();
        return { success: true };
    });
    const manifests: Record<string, { id: string; dependencies?: Record<string, string> }> = {
        [BASE_PACKAGE]: { id: BASE_PACKAGE },
        [`${BASE_PACKAGE}.custom`]: { id: `${BASE_PACKAGE}.custom`, dependencies: { [BASE_PACKAGE]: '^1' } },
    };
    const services: Record<string, unknown> = {
        automation,
        protocol: {
            saveMetaItem,
            tenantAuthoredWriteRefusal: vi.fn(async () => undefined),
            packagedArtifactOwner: vi.fn(({ name }: { name: string }) => (name === SOURCE ? BASE_PACKAGE : undefined)),
            ensureCustomizationPackage: vi.fn(async ({ basePackageId }: { basePackageId: string }) => ({
                basePackageId, packageId: `${basePackageId}.custom`, namespace: 'crm_custom', dependencyRange: '^1', created: false, writable: true,
            })),
        },
        objectql: { registry: { getPackage: (id: string) => (manifests[id] ? { manifest: manifests[id] } : undefined) } },
    };
    const resolve = (name: string) => services[name];
    const kernel: any = {
        getService: resolve,
        getServiceAsync: async (name: string) => resolve(name),
        context: { getService: resolve },
    };
    return { dispatcher: new HttpDispatcher(kernel), flows, history, armed, warn, calls, registerFlow, judgeFlowWrite, saveMetaItem };
}

const put = (h: ReturnType<typeof rig>, body: unknown) => h.dispatcher.handleAutomation(`/${EXISTING}`, 'PUT', body, CTX, undefined);
const clone = (h: ReturnType<typeof rig>) => h.dispatcher.handleAutomation(`/${SOURCE}/clone`, 'POST', COPY, CTX, undefined);
const envelope = (response: any) => ({ status: response?.status, code: response?.body?.error?.code });

describe('[#41942] a gate-refused update or clone leaves the engine untouched', () => {
    it('PUT /:name refused by the publish gate: the gate envelope, and no WARN, no history row, no trigger re-arm', async () => {
        const h = rig({ save: 'gate-refuses' });
        const before = h.flows.get(EXISTING);
        const { response } = await put(h, flowOf(EXISTING, 'bogus_node'));

        expect(envelope(response)).toEqual({ status: 422, code: 'INVALID_METADATA' });
        expect(h.judgeFlowWrite).toHaveBeenCalledTimes(1);
        expect(h.registerFlow).not.toHaveBeenCalled();
        expect(h.warn).not.toHaveBeenCalled();
        expect(h.history).toEqual([]);
        expect(h.armed).toEqual([]);
        // The held flow is the one it held, never withdrawn and re-registered.
        expect(h.flows.get(EXISTING)).toBe(before);
        expect(h.calls).toEqual(['judge', 'save']);
    });

    it('POST /:name/clone refused by the publish gate: the gate envelope, and the copy never reached the engine', async () => {
        const h = rig({ save: 'gate-refuses' });
        const { response } = await clone(h);

        expect(envelope(response)).toEqual({ status: 422, code: 'INVALID_METADATA' });
        expect(h.judgeFlowWrite).toHaveBeenCalledTimes(1);
        expect(h.judgeFlowWrite.mock.calls[0][0]).toBe(COPY.name);
        expect(h.registerFlow).not.toHaveBeenCalled();
        expect(h.warn).not.toHaveBeenCalled();
        expect(h.history).toEqual([]);
        expect(h.armed).toEqual([]);
        expect(h.flows.has(COPY.name)).toBe(false);
        expect(h.calls).toEqual(['judge', 'save']);
    });
});

describe('[#41942] judge → save → register on a write the store accepts', () => {
    it('PUT /:name: judged, saved, then registered once, and the answer is what the engine registered', async () => {
        const h = rig();
        const { response } = await put(h, flowOf(EXISTING));

        expect(response?.status).toBe(200);
        expect(h.calls).toEqual(['judge', 'save', 'register']);
        expect(h.history.map((row) => row.name)).toEqual([EXISTING]);
        expect(h.armed).toEqual([EXISTING]);
        expect((response?.body as any)?.data?.name).toBe(EXISTING);
    });

    it('POST /:name/clone: judged, saved into the pair, then registered once under the new name', async () => {
        const h = rig();
        const { response } = await clone(h);

        expect(response?.status).toBe(200);
        expect(h.calls).toEqual(['judge', 'save', 'register']);
        expect(h.registerFlow.mock.calls[0][0]).toBe(COPY.name);
        expect(h.flows.has(COPY.name)).toBe(true);
    });
});

describe('[#41942] the order of refusals and their codes are unchanged', () => {
    it('an engine verdict still answers 400 VALIDATION_FAILED ahead of the store, and nothing is saved or registered', async () => {
        const h = rig();
        const { response } = await put(h, { ...flowOf(EXISTING), label: ENGINE_REFUSED_LABEL });

        expect(envelope(response)).toEqual({ status: 400, code: 'VALIDATION_FAILED' });
        expect(h.saveMetaItem).not.toHaveBeenCalled();
        expect(h.registerFlow).not.toHaveBeenCalled();
        expect(h.calls).toEqual(['judge']);
    });

    it('an engine with no judge keeps its register-first path: the same gate envelope, and the held flow put back', async () => {
        const h = rig({ save: 'gate-refuses', judge: false });
        const before = h.flows.get(EXISTING);
        const { response } = await put(h, flowOf(EXISTING, 'bogus_node'));

        expect(envelope(response)).toEqual({ status: 422, code: 'INVALID_METADATA' });
        expect(h.calls).toEqual(['register', 'save', 'register']);
        expect(h.flows.get(EXISTING)).toBe(before);
    });
});
