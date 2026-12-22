// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D5] `POST /automation/:ns/:name/clone` on a flow name two packages
 * hold copies the flow of the package the address names. It answered the bare
 * name's `409` at every address, which told the caller to do what it had done.
 *
 * The rig is a real store and protocol (better-sqlite3 `:memory:`, `ObjectQL`,
 * `ObjectStackProtocolImplementation`), so the address, the package the source
 * belongs to, the target rule and the saved row are production's. The
 * automation engine is a map with the engine's slot entries: one flow per
 * holder, the bare name refused.
 */

// Pays `@objectstack/metadata`'s first load at collection, never inside a clocked case.
import '@objectstack/metadata';
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadata, SysMetadataHistoryObject, SysMetadataAuditObject } from '@objectstack/platform-objects/metadata';
import { HttpDispatcher } from '../http-dispatcher.js';
import { validationFailureDetails, VALIDATION_FAILED_STATUS } from '../validation-failure.js';

let home: string;
let priorHome: string | undefined;
beforeAll(() => {
    priorHome = process.env.OS_HOME;
    home = mkdtempSync(join(tmpdir(), 'os-flow-clone-address-'));
    process.env.OS_HOME = home;
});
afterAll(() => {
    if (priorHome === undefined) delete process.env.OS_HOME;
    else process.env.OS_HOME = priorHome;
    rmSync(home, { recursive: true, force: true });
});

/** An installed, read-only package that ships {@link SHARED}. */
const BASE = { id: 'com.acme.crm', name: 'CRM', version: '3.4.1', type: 'app', namespace: 'crm' };
/** A writable package with no relation to the base, which stores its own {@link SHARED}. */
const NOTES = { id: 'com.acme.notes', name: 'Notes', version: '1.0.0', type: 'app', namespace: 'notes' };
/** A writable package that depends on the base. */
const EXT = { id: 'com.acme.ext', name: 'Ext', version: '1.0.0', type: 'module', namespace: 'ext', dependencies: { [BASE.id]: '^3' } };
const SHARED = 'lead_followup';
/** A flow only {@link NOTES} holds: a taken name. */
const TAKEN = 'notes_digest';

const flowOf = (name: string, step: string) => ({
    name, label: `Flow ${step}`, type: 'autolaunched', status: 'active',
    nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: step, type: 'assignment', label: step, config: { assignments: { by: step } } }],
    edges: [{ id: 'e0', source: 'start', target: step }],
});
const stepsOf = (flow: any) => (flow?.nodes ?? []).map((n: any) => n.id);

const liveEngines: ObjectQL[] = [];
afterEach(async () => {
    while (liveEngines.length) {
        try { await liveEngines.pop()?.destroy(); } catch { /* noop */ }
    }
});

async function boot(options: { holdings?: (key: string) => unknown[]; disabled?: string } = {}) {
    const engine = new ObjectQL();
    liveEngines.push(engine);
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await engine.init();
    for (const object of [SysMetadata, SysMetadataHistoryObject, SysMetadataAuditObject]) engine.registry.registerObject(object as any, 'objectstack-test');
    await engine.syncSchemas();
    (engine.registry as unknown as { logLevel: string }).logLevel = 'silent';
    engine.registry.installPackage(BASE as any, 'code');
    (engine as unknown as { manifests: Map<string, unknown> }).manifests.set(BASE.id, BASE);
    engine.registry.installPackage(NOTES as any, 'code');
    engine.registry.installPackage(EXT as any, 'code');
    const shipped = { ...flowOf(SHARED, 'crm_step'), _packageId: BASE.id, _packageVersion: BASE.version, _provenance: 'package' };
    engine.registry.registerItem('flow', shipped as any, 'name' as any, BASE.id);

    const services = new Map<string, unknown>([['package', { publish: async () => ({ success: true }) }]]);
    const protocol = new ObjectStackProtocolImplementation(engine as any, () => services);
    // The writable package's own flow of the shipped name, through the save door.
    const own = flowOf(SHARED, 'notes_step');
    await protocol.saveMetaItem({ type: 'flow', name: SHARED, item: own, packageId: NOTES.id } as any);

    if (options.disabled) engine.registry.disablePackage(options.disabled);

    const slots = new Map<string, any>([[BASE.id, shipped], [NOTES.id, own]]);
    const flows = new Map<string, any>([[TAKEN, flowOf(TAKEN, 'digest')]]);
    const refuse = (name: string) => Object.assign(new Error(`Flow '${name}' is held by 2 packages`), { code: 'RESOURCE_CONFLICT', status: 409 });
    const automation: Record<string, any> = {
        handlerReady: true,
        getFlow: vi.fn(async (name: string) => { if (name === SHARED && !options.disabled) throw refuse(name); return name === SHARED ? shipped : flows.get(name) ?? null; }),
        registerFlow: vi.fn((name: string, definition: unknown) => { flows.set(name, definition); return definition; }),
        unregisterFlow: vi.fn((name: string) => { flows.delete(name); }),
        flowSlotKey: (packageId: string | null, name: string) => (name === SHARED && packageId !== null && slots.has(packageId) ? `${packageId}/${name}` : undefined),
        getFlowSlot: (packageId: string | null, name: string) => (name === SHARED && packageId !== null ? slots.get(packageId) ?? null : null),
        executeSlot: vi.fn(async () => ({ success: true })),
        toggleFlowSlot: vi.fn(async () => {}),
    };
    if (options.holdings) automation.flowCredentialHoldings = vi.fn(options.holdings);
    const named: Record<string, unknown> = { protocol, objectql: engine, automation };
    const get = (name: string) => named[name] ?? null;
    const kernel: any = { context: { getService: get }, getService: get, getServiceAsync: async (name: string) => get(name) };
    const dispatcher = new HttpDispatcher(kernel);
    (dispatcher as any).timedResolveExecutionContext = async () => ({ userId: 'u_admin', isSystem: false, systemPermissions: ['manage_metadata'] });

    const call = async (method: string, path: string, body: Record<string, unknown> = {}) => {
        try {
            const res = await dispatcher.dispatch(method, path, body, {}, { request: { headers: {} } } as any);
            const json = res.response?.body as any;
            return { status: res.response?.status, code: json?.error?.code, data: json?.data, error: json?.error, fields: undefined as any };
        } catch (e: any) {
            const fields = validationFailureDetails(e)?.fields;
            if (!fields) throw e;
            return { status: VALIDATION_FAILED_STATUS, code: e.code, data: undefined, error: undefined, fields };
        }
    };
    const clone = (source: string, body: Record<string, unknown>) => call('POST', `/automation/${source}/clone`, { label: 'Copy', ...body });
    const rows = async (name: string): Promise<Array<{ package: string | null; steps: string[] }>> =>
        [...((await engine.find('sys_metadata', { where: { type: 'flow', name }, context: { isSystem: true } })) ?? [])]
            .map((row: any) => ({ package: row.package_id ?? null, steps: stepsOf(JSON.parse(String(row.metadata))) }));
    return { call, clone, rows, automation, engine };
}

const packagesOf = (a: { error?: any }) => (a.error?.details?.candidates ?? []).map((c: any) => c.packageId).sort();

describe('[ADR-0150 D5] a flow name two packages hold: the clone copies the flow its address names', () => {
    it('precondition: both packages hold the name', async () => {
        const { engine } = await boot();
        expect([...engine.registry.packageScopedHoldersOf('flow', SHARED, null)].sort()).toEqual([BASE.id, NOTES.id].sort());
    });

    it('each namespace\'s address copies that package\'s own flow (FROM: 409 naming both at either)', async () => {
        const { clone, rows } = await boot();
        const shipped = await clone(`crm/${SHARED}`, { name: 'copy_of_crm', package: EXT.id });
        expect([shipped.status, shipped.data?.packageId, stepsOf(shipped.data?.flow)], JSON.stringify(shipped.error)).toEqual([200, EXT.id, ['start', 'crm_step']]);
        expect(await rows('copy_of_crm')).toEqual([{ package: EXT.id, steps: ['start', 'crm_step'] }]);

        const own = await clone(`notes/${SHARED}`, { name: 'copy_of_notes', package: NOTES.id });
        expect([own.status, own.data?.packageId, stepsOf(own.data?.flow)], JSON.stringify(own.error)).toEqual([200, NOTES.id, ['start', 'notes_step']]);
        expect(await rows('copy_of_notes')).toEqual([{ package: NOTES.id, steps: ['start', 'notes_step'] }]);
    });

    it('the source is the addressed package\'s: with no `package`, the shipped flow\'s copy lands in its pair and the stored flow has none', async () => {
        const { clone, rows } = await boot();
        const shipped = await clone(`crm/${SHARED}`, { name: 'copy_of_crm' });
        expect([shipped.status, shipped.data?.packageId], JSON.stringify(shipped.error)).toEqual([200, `${BASE.id}.custom`]);
        const own = await clone(`notes/${SHARED}`, { name: 'copy_of_notes' });
        expect([own.status, own.code, own.fields?.[0]?.field]).toEqual([400, 'VALIDATION_FAILED', 'package']);
        expect(await rows('copy_of_notes')).toEqual([]);
    });

    it('a target package that does not depend on the shipped source\'s package is still refused, and nothing is written', async () => {
        const { clone, rows, automation } = await boot();
        const refused = await clone(`crm/${SHARED}`, { name: 'copy_of_crm', package: NOTES.id });
        expect([refused.status, refused.code]).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(refused.error?.message).toContain('new_similar_target_outside_closure');
        expect(await rows('copy_of_crm')).toEqual([]);
        expect(automation.registerFlow).not.toHaveBeenCalled();
    });

    it('a taken name is still taken: another flow\'s, and the shared name itself', async () => {
        const { clone, automation } = await boot();
        for (const name of [TAKEN, SHARED]) {
            const refused = await clone(`notes/${SHARED}`, { name, package: NOTES.id });
            expect([name, refused.status, refused.code]).toEqual([name, 409, 'RESOURCE_CONFLICT']);
            expect(refused.error?.message).toContain('already');
        }
        expect(automation.registerFlow).not.toHaveBeenCalled();
    });

    it('the bare clone still answers 409 naming both, and so do PUT and DELETE at an address', async () => {
        const { call, clone, rows, automation } = await boot();
        const bare = await clone(SHARED, { name: 'copy_of_which', package: NOTES.id });
        expect([bare.status, bare.code, packagesOf(bare)]).toEqual([409, 'RESOURCE_CONFLICT', [BASE.id, NOTES.id].sort()]);
        for (const [method, body] of [['PUT', flowOf(SHARED, 'edited')], ['DELETE', {}]] as const) {
            const refused = await call(method, `/automation/notes/${SHARED}`, body);
            expect([method, refused.status, refused.code, packagesOf(refused)]).toEqual([method, 409, 'RESOURCE_CONFLICT', [BASE.id, NOTES.id].sort()]);
        }
        expect(await rows('copy_of_which')).toEqual([]);
        expect(await rows(SHARED)).toEqual([{ package: NOTES.id, steps: ['start', 'notes_step'] }]);
        expect(automation.registerFlow).not.toHaveBeenCalled();
        expect(automation.unregisterFlow).not.toHaveBeenCalled();
    });

    it('the source\'s credentials are asked of the addressed flow, never of the bare name', async () => {
        const { clone, rows, automation } = await boot({
            holdings: (key) => (key === `${BASE.id}/${SHARED}` ? [{ key: 'signingSecret', held: 'literal' }] : []),
        });
        const refused = await clone(`crm/${SHARED}`, { name: 'copy_of_crm', package: EXT.id });
        expect([refused.status, refused.code]).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(refused.error?.message).toContain('cannot be cloned in one step');
        expect(await rows('copy_of_crm')).toEqual([]);
        expect((await clone(`notes/${SHARED}`, { name: 'copy_of_notes', package: NOTES.id })).status).toBe(200);
        expect(automation.flowCredentialHoldings.mock.calls.map((c: any[]) => c[0])).toEqual([`${BASE.id}/${SHARED}`, `${NOTES.id}/${SHARED}`]);
    });

    it('with one of the two packages disabled, the bare name and the address are judged alike', async () => {
        const { clone, rows, automation } = await boot({
            disabled: NOTES.id,
            holdings: (key) => (key === `${BASE.id}/${SHARED}` ? [{ key: 'signingSecret', held: 'literal' }] : []),
        });
        for (const source of [SHARED, `crm/${SHARED}`]) {
            const refused = await clone(source, { name: 'copy_of_crm', package: EXT.id });
            expect([source, refused.status, refused.code]).toEqual([source, 409, 'RESOURCE_CONFLICT']);
            expect(refused.error?.message).toContain('cannot be cloned in one step');
        }
        expect(await rows('copy_of_crm')).toEqual([]);
        expect(automation.registerFlow).not.toHaveBeenCalled();
    });
});
