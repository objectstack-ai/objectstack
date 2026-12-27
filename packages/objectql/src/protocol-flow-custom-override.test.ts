// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#28412, ADR-0146 D9 item 1] A flow a code package X ships, overridden by X's
 * paired `<X>.custom` declaring `overrides: { package: X }`, IS the packaged
 * flow: the save door admits the declared save (N-09's write gate, opened for
 * `flow`), the per-item publish promotes it, and every read of X's flow name
 * serves it under X's provenance — the read naming no package, the read naming
 * X, the layered read (`code` = X's flow, `effective` = the override), the
 * served list and the execution view the automation engine arms from.
 *
 * Every other stored row of the name stays declined (#20946): a dependent
 * package's declaration is refused at the save door and, laid down before the
 * gate, is never served; the pair's UNDECLARED row is refused with a remedy
 * that names the declaration, not a clone. Deleting the override serves X's
 * flow again.
 *
 * The harness is `protocol-custom-override-effective-read.test.ts`'s (#28409):
 * the real protocol over the real `ObjectQL` engine and an in-memory driver,
 * every package installed through the package door. The protocol is
 * `@objectstack/metadata-protocol`'s `dist/`, so a change there is read here
 * after that package is rebuilt.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServiceObject } from '@objectstack/spec/data';
import {
    ObjectStackProtocolImplementation,
    isServedOverrideRowOf,
    resetEnvWritableMetadataTypes,
    storedRowBindingOf,
    SysMetadataRepository,
} from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject, installedManifestsOf } from '@objectstack/metadata-core';
import { ObjectQL } from './engine.js';
import { InMemoryActionActivationStore } from './action-activation.js';

/** Nothing installed: the pair lookup reads no manifest while `appOf` is the identity. */
const NOTHING_INSTALLED = installedManifestsOf(undefined);

const BASE = 'com.example.showcase';
const PAIR = 'com.example.showcase.custom';
const DEPENDENT = 'com.default.acme-custom';
const FLOW = 'showcase_task_escalate';
const DECLARATION = { package: BASE, basedOn: '1.0.0' } as const;
const MAPPING = 'showcase_import_map';
/** [#30065] The base's action: a script body behind a capability and the agent confirmation gate. */
const ACTION = 'showcase_task_close';
const ACTION_GATES = { requiredPermissions: ['close_tasks'], ai: { requiresConfirmation: true } } as const;
const VIEW = 'showcase_task.default';

const sysMetadataObject: ServiceObject = {
    name: 'sys_metadata',
    label: 'System Metadata',
    fields: {
        id: { name: 'id', label: 'ID', type: 'text' as const },
        type: { name: 'type', label: 'Type', type: 'text' as const, required: true },
        name: { name: 'name', label: 'Name', type: 'text' as const, required: true },
        organization_id: { name: 'organization_id', label: 'Org', type: 'text' as const },
        package_id: { name: 'package_id', label: 'Package', type: 'text' as const },
        bundle_member: { name: 'bundle_member', label: 'Bundle Member', type: 'text' as const, maxLength: 100 },
        metadata: { name: 'metadata', label: 'Body', type: 'textarea' as const },
        draft_changes: { name: 'draft_changes', label: 'Draft Changes', type: 'textarea' as const },
        checksum: { name: 'checksum', label: 'Checksum', type: 'text' as const, maxLength: 71 },
        state: { name: 'state', label: 'State', type: 'text' as const },
        version: { name: 'version', label: 'Version', type: 'number' as const },
        created_at: { name: 'created_at', label: 'Created', type: 'datetime' as const },
        updated_at: { name: 'updated_at', label: 'Updated', type: 'datetime' as const },
    },
};

function makeMemoryDriver() {
    const stores = new Map<string, Map<string, Record<string, unknown>>>();
    const storeFor = (obj: string) => {
        let s = stores.get(obj);
        if (!s) { s = new Map(); stores.set(obj, s); }
        return s;
    };
    let nextId = 0;
    const matchesWhere = (row: Record<string, unknown>, where: any): boolean => {
        if (!where || typeof where !== 'object') return true;
        for (const [k, v] of Object.entries(where)) {
            if (k === '$and' && Array.isArray(v)) {
                if (!v.every((w: any) => matchesWhere(row, w))) return false;
                continue;
            }
            if (k === '$or' && Array.isArray(v)) {
                if (!v.some((w: any) => matchesWhere(row, w))) return false;
                continue;
            }
            if (k.startsWith('$')) continue;
            const rowVal = row[k];
            if (v && typeof v === 'object' && Array.isArray((v as any).$in)) {
                if (!(v as any).$in.includes(rowVal === undefined ? null : rowVal)) return false;
                continue;
            }
            const expected = (v && typeof v === 'object' && '$eq' in (v as any)) ? (v as any).$eq : v;
            const a = rowVal === undefined ? null : rowVal;
            const b = expected === undefined ? null : expected;
            if (a !== b) return false;
        }
        return true;
    };
    const driver: any = {
        name: 'memory', version: '0.0.0', supports: {} as any,
        async connect() {}, async disconnect() {}, async checkHealth() { return true; },
        async execute() { return null; },
        async find(object: string, ast: any) {
            const rows = Array.from(storeFor(object).values()).filter((r) => matchesWhere(r, ast?.where));
            // [#44844] Newest first when the caller asks: the history counters read one row.
            const [by] = ast?.orderBy ?? [];
            if (by) rows.sort((a, b) => (Number(a[by.field]) - Number(b[by.field])) * (by.order === 'desc' ? -1 : 1));
            return typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
        },
        async findOne(object: string, ast: any) {
            for (const r of storeFor(object).values()) if (matchesWhere(r, ast?.where)) return r;
            return null;
        },
        async create(object: string, data: Record<string, unknown>) {
            nextId += 1;
            const id = (data.id as string) ?? `r_${nextId}`;
            const row = { ...data, id };
            storeFor(object).set(id, row);
            return row;
        },
        async update(object: string, id: string, data: Record<string, unknown>) {
            const s = storeFor(object);
            const cur = s.get(id);
            if (!cur) throw new Error(`not found: ${object}/${id}`);
            const updated = { ...cur, ...data, id };
            s.set(id, updated);
            return updated;
        },
        async upsert(object: string, data: Record<string, unknown>) {
            const id = data.id as string | undefined;
            if (id && storeFor(object).has(id)) return this.update(object, id, data);
            return this.create(object, data);
        },
        async delete(object: string, id: string) { return storeFor(object).delete(id); },
        async count(object: string, ast: any) { return (await this.find(object, ast)).length; },
        async bulkCreate(object: string, rows: Record<string, unknown>[]) {
            return Promise.all(rows.map((r) => this.create(object, r)));
        },
        async bulkUpdate() { return []; }, async bulkDelete() {},
        async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
        async commit() {}, async rollback() {},
    };
    return { driver, stores };
}

const flowBody = (label: string, extra: Record<string, unknown> = {}) => ({
    name: FLOW,
    label,
    type: 'autolaunched',
    nodes: [
        { id: 'start', type: 'start', label: 'Start', config: {} },
        { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'end' }],
    ...extra,
});

const actionBody = (label: string, extra: Record<string, unknown> = {}) => ({
    name: ACTION,
    label,
    objectName: 'showcase_task',
    type: 'script',
    body: { language: 'js', source: `return { ran: '${label}' };` },
    locations: ['record'],
    ...ACTION_GATES,
    ...extra,
});

function baseManifest(): Record<string, unknown> {
    return {
        id: BASE,
        name: 'showcase',
        version: '1.0.0',
        namespace: 'showcase',
        objects: [{
            name: 'showcase_task',
            label: 'Task',
            sharingModel: 'private',
            fields: { title: { name: 'title', label: 'title', type: 'text' } },
        }],
        flows: [flowBody('SHIPPED')],
        actions: [actionBody('SHIPPED')],
        mappings: [{ name: MAPPING, label: 'Import', sourceFormat: 'csv', targetObject: 'showcase_task', fieldMapping: [] }],
        views: [{
            object: 'showcase_task',
            list: { label: 'All Tasks', type: 'grid', data: { provider: 'object', object: 'showcase_task' }, columns: [{ field: 'title' }] },
        }],
    };
}

async function boot(environmentId?: string) {
    const engine = new ObjectQL();
    const { driver, stores } = makeMemoryDriver();
    engine.registerDriver(driver, true);
    await engine.init();
    engine.registry.registerObject(sysMetadataObject, 'test-package');
    for (const o of [SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
        engine.registry.registerObject(o as any, 'test-package');
    }
    engine.registerApp(baseManifest());
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map(), environmentId);
    const rows = () => Array.from(stores.get('sys_metadata')?.values() ?? [])
        .filter((r) => r.type === 'flow' && r.name === FLOW);
    return { engine, protocol, rows };
}

const savedWritable = process.env.OS_METADATA_WRITABLE;
beforeEach(() => {
    delete process.env.OS_METADATA_WRITABLE;
    ObjectStackProtocolImplementation.resetEnvWritableCache();
    resetEnvWritableMetadataTypes();
});
afterEach(() => {
    if (savedWritable === undefined) delete process.env.OS_METADATA_WRITABLE;
    else process.env.OS_METADATA_WRITABLE = savedWritable;
    ObjectStackProtocolImplementation.resetEnvWritableCache();
    resetEnvWritableMetadataTypes();
});

async function install(protocol: ObjectStackProtocolImplementation, id: string): Promise<void> {
    await (protocol as any).installPackage({
        manifest: {
            id, name: id.split('.').join('-'), version: '0.1.0', type: 'app',
            ...(id === PAIR
                ? { namespace: 'showcase_custom', dependencies: { [BASE]: '^1' } }
                : { dependencies: { [BASE]: '*' } }),
        },
    });
}

/** A draft save naming the package, then the per-item publish naming it. */
async function saveInto(protocol: ObjectStackProtocolImplementation, packageId: string, label: string, extra: Record<string, unknown> = {}) {
    await protocol.saveMetaItem({ type: 'flow', name: FLOW, item: flowBody(label, extra), mode: 'draft', packageId } as any);
    await protocol.publishMetaItem({ type: 'flow', name: FLOW, packageId } as any);
}

const read = async (protocol: ObjectStackProtocolImplementation, packageId?: string) =>
    ((await protocol.getMetaItem({ type: 'flow', name: FLOW, ...(packageId ? { packageId } : {}) })) as any).item;
const layered = async (protocol: ObjectStackProtocolImplementation, packageId?: string): Promise<any> =>
    (protocol as any).getMetaItemLayered({ type: 'flow', name: FLOW, ...(packageId ? { packageId } : {}) });
const listed = async (protocol: ObjectStackProtocolImplementation, face: 'served' | 'execution') => {
    const res: any = face === 'served'
        ? await protocol.getMetaItems({ type: 'flow' })
        : await (protocol as any).getMetaItemsForExecution({ type: 'flow' });
    return (res.items as any[]).filter((i) => i?.name === FLOW).map((i) => [i._packageId, i.label]);
};

describe('[#28412] a declared .custom flow override is the packaged flow, at every door', () => {
    it('the save door admits the declared save, the publish promotes it, and every read serves it under X', async () => {
        const { protocol, engine, rows } = await boot();
        await install(protocol, PAIR);
        await saveInto(protocol, PAIR, 'OVERRIDE', { overrides: { ...DECLARATION } });
        expect(rows().map((r) => [r.package_id, r.state])).toEqual([[PAIR, 'active']]);
        expect(isServedOverrideRowOf(rows()[0] as any, BASE, NOTHING_INSTALLED)).toBe(true);

        for (const scope of [undefined, BASE]) {
            const item = await read(protocol, scope);
            expect(item.label, `by-name ${scope ?? '(no package)'}`).toBe('OVERRIDE');
            expect(item._packageId).toBe(BASE);
            expect(item.overrides).toEqual(DECLARATION);
            const layers = await layered(protocol, scope);
            expect(layers.code.label, `layered ${scope ?? '(no package)'} code`).toBe('SHIPPED');
            expect(layers.effective.label, `layered ${scope ?? '(no package)'} effective`).toBe('OVERRIDE');
        }
        expect(await listed(protocol, 'served')).toEqual([[BASE, 'OVERRIDE']]);
        expect(await listed(protocol, 'execution')).toEqual([[BASE, 'OVERRIDE']]);

        // What the automation boot pull reads: the registry's hydrated copy
        // carries the row's own `package_id`, the binding precedence judges.
        const hydrated = (engine.registry.listItems('flow') as any[]).filter((i) => i?.name === FLOW);
        expect(hydrated.map((i) => storedRowBindingOf(i))).toContain(PAIR);
    });

    it('a dependent package\'s declaration is refused at the save door, and laid down before the gate is never served', async () => {
        const { protocol, engine, rows } = await boot();
        await install(protocol, DEPENDENT);
        await expect(protocol.saveMetaItem({
            type: 'flow', name: FLOW, item: flowBody('DEPENDENT', { overrides: { ...DECLARATION } }), mode: 'draft', packageId: DEPENDENT,
        } as any)).rejects.toMatchObject({ code: 'NOT_OVERRIDABLE', status: 403 });

        // Laid down as one stored before the gate, by the store's own write.
        await engine.insert('sys_metadata', {
            type: 'flow', name: FLOW, organization_id: null, package_id: DEPENDENT,
            metadata: JSON.stringify(flowBody('DEPENDENT', { overrides: { ...DECLARATION } })), state: 'active', version: 1,
        }, { context: { isSystem: true } });
        expect(rows().map((r) => r.package_id)).toEqual([DEPENDENT]);
        expect((await read(protocol)).label).toBe('SHIPPED');
        expect((await read(protocol, BASE)).label).toBe('SHIPPED');
        expect(await listed(protocol, 'execution')).toEqual([[BASE, 'SHIPPED']]);
    });

    it('the pair\'s undeclared save is refused, and the remedy names the declaration, never a clone', async () => {
        const { protocol } = await boot();
        await install(protocol, PAIR);
        const refusal = await protocol.saveMetaItem({
            type: 'flow', name: FLOW, item: flowBody('UNDECLARED'), mode: 'draft', packageId: PAIR,
        } as any).then(() => undefined, (e: Error) => e);
        expect(refusal).toMatchObject({ status: 403 });
        expect(refusal!.message).toMatch(/[Dd]eclare/);
        expect(refusal!.message).not.toMatch(/clone/i);
        expect(refusal!.message).not.toMatch(/not yet available/);
    });

    it('deleting the override serves X\'s flow again', async () => {
        const { protocol, rows } = await boot();
        await install(protocol, PAIR);
        await saveInto(protocol, PAIR, 'OVERRIDE', { overrides: { ...DECLARATION } });
        expect(await listed(protocol, 'execution')).toEqual([[BASE, 'OVERRIDE']]);
        await protocol.deleteMetaItem({ type: 'flow', name: FLOW, packageId: PAIR } as any);
        expect(rows().filter((r) => r.state === 'active')).toEqual([]);
        expect((await read(protocol)).label).toBe('SHIPPED');
        expect(await listed(protocol, 'execution')).toEqual([[BASE, 'SHIPPED']]);
    });
});

/**
 * [#28412, contract review 6559358939] The pair-row removal was admitted for
 * `flow` alone, the one type whose ADR-0146 D9 conditions that change
 * delivered. [#30062] It is admitted for every open type now: a pair's
 * `mapping` (no overlay channel, outside the #6960 carve-out) answered 403
 * and its override could not be removed, and every pair row of a declared
 * override is removed as the declared save wrote it, runtime-only (a `view`
 * was removed as an `override-artifact` delete before). The per-type removal
 * through the publish door, and a removal naming the base, are pinned in
 * `protocol-custom-override-bare-slot-envelope.test.ts`.
 */
describe('[#28412, #30062] the pair-row removal admits every open type', () => {
    const storePairRow = (engine: ObjectQL, type: string, name: string, body: Record<string, unknown>) =>
        engine.insert('sys_metadata', {
            type, name, organization_id: null, package_id: PAIR,
            metadata: JSON.stringify({ ...body, overrides: { ...DECLARATION } }), state: 'active', version: 1,
        }, { context: { isSystem: true } });
    const rowsOf = async (engine: ObjectQL, type: string, name: string) =>
        ((await engine.find('sys_metadata', { where: { type, name }, context: { isSystem: true } })) as any[]);

    for (const environmentId of [undefined, 'env_1']) {
        const kernel = environmentId ? 'environment' : 'host-config';
        it(`a mapping's pair-row delete naming the pair removes the row (${kernel} kernel)`, async () => {
            const { protocol, engine } = await boot(environmentId);
            await install(protocol, PAIR);
            await storePairRow(engine, 'mapping', MAPPING, { name: MAPPING, label: 'Ours', sourceFormat: 'csv', targetObject: 'showcase_task', fieldMapping: [] });
            const removed: any = await protocol.deleteMetaItem({ type: 'mapping', name: MAPPING, packageId: PAIR } as any);
            expect(removed?.success).toBe(true);
            expect((await rowsOf(engine, 'mapping', MAPPING)).filter((r) => r.state === 'active')).toEqual([]);
        });
    }

    it('a view\'s pair-row delete naming the pair is removed as the declared save wrote it: runtime-only', async () => {
        const { protocol, engine } = await boot();
        await install(protocol, PAIR);
        await storePairRow(engine, 'view', VIEW, {
            name: VIEW, object: 'showcase_task', viewKind: 'list', label: 'Ours',
            config: { type: 'grid', data: { provider: 'object', object: 'showcase_task' }, columns: [{ field: 'title' }] },
        });
        const removal = vi.spyOn(SysMetadataRepository.prototype, 'delete');
        try {
            await protocol.deleteMetaItem({ type: 'view', name: VIEW, packageId: PAIR } as any);
            expect(removal).toHaveBeenCalledTimes(1);
            expect(removal.mock.calls[0][1]).toMatchObject({ intent: 'runtime-only', packageId: PAIR });
        } finally {
            removal.mockRestore();
        }
        expect((await rowsOf(engine, 'view', VIEW)).filter((r) => r.state === 'active')).toEqual([]);
    });
});

/**
 * [#30065, ADR-0146 D9 `action`] An action a code package X ships, overridden
 * by X's paired `<X>.custom` declaring `overrides: { package: X }`, IS the
 * packaged action — conditions 1–3 of D9 read for an action, at the grain the
 * flow's are pinned above:
 *
 *  1. served over the code package's name: the save door admits the declared
 *     save, the publish promotes it, and every read of X's action serves it
 *     under X's envelope — the by-name and execution reads, the layered read's
 *     `effective`, both lists, the object read's `actions` (what the console
 *     draws the list toolbar, row menu and record header from) and the
 *     engine's schema, the run doors' first rung;
 *  2. rebound in one reload: deleting the override serves X's action again at
 *     every one of those reads (the handler half is pinned in
 *     `plugin-authored-actions.test.ts`);
 *  3. one ledger row for the name: the switch keyed by the base's name turns
 *     the armed override off, and the served override carries the base's
 *     envelope the activation door credits the row to.
 *
 * Every other stored row of the name stays unserved, and an override that
 * widens who may run the action is refused (ADR-0066 D4).
 */
/**
 * [#32613, ADR-0150 D4, epic #31527 red line 2] Two packages ship one name, and
 * each has its declared override in its own `.custom` pair. Naming no package,
 * the served list and the execution view (what the automation engine arms
 * from) list each package's override once, in that package's own slot,
 * whichever package registered first. Before, the pair's own slot of each
 * override was listed beside its base's: a name one package ships narrows it
 * away, a name two ship did not, and the pair's slot was enveloped by the
 * name's first shipper — alpha first, `alpha:OVR-A` twice and `alpha:OVR-B`
 * beside `beta:OVR-B`; beta first, `beta:OVR-A` beside the right two.
 */
describe('[#32613] two packages ship one name, each with its declared override: each listed once, in its own slot', () => {
    const ALPHA = 'com.probe.alpha';
    const BETA = 'com.probe.beta';
    const SHARED_ACTION = 'shared_close';
    const sharedAction = (label: string, extra: Record<string, unknown> = {}) => ({
        name: SHARED_ACTION, label, type: 'script', body: { language: 'js', source: `return { ran: '${label}' };` }, ...extra,
    });
    const app = (id: string, ns: string) => ({
        id, name: ns, version: '1.0.0', namespace: ns, type: 'app',
        objects: [{ name: `${ns}_task`, label: 'Task', sharingModel: 'private', fields: { title: { name: 'title', label: 'title', type: 'text' } } }],
        flows: [flowBody(`SHIPPED-${ns}`)],
        actions: [sharedAction(`SHIPPED-${ns}`)],
    });
    /** The shipping apps registered in `order` (`ALPHA` and `BETA`, or `ALPHA` alone), each pair installed. */
    async function bootHolders(order: readonly string[]) {
        const engine = new ObjectQL();
        const { driver } = makeMemoryDriver();
        engine.registerDriver(driver, true);
        await engine.init();
        engine.registry.registerObject(sysMetadataObject, 'test-package');
        for (const o of [SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
            engine.registry.registerObject(o as any, 'test-package');
        }
        for (const id of order) engine.registerApp(app(id, id === ALPHA ? 'alpha' : 'beta'));
        const protocol = new ObjectStackProtocolImplementation(engine, () => new Map(), undefined);
        for (const base of order) {
            const ns = base === ALPHA ? 'alpha' : 'beta';
            await (protocol as any).installPackage({
                manifest: { id: `${base}.custom`, name: `${ns}-custom`, version: '0.1.0', type: 'app', namespace: `${ns}_custom`, dependencies: { [base]: '^1' } },
            });
        }
        return protocol;
    }
    /** Each base's declared override, saved and published through the save door into its own pair. */
    async function overrideEach(protocol: ObjectStackProtocolImplementation, type: 'flow' | 'action', bases: readonly string[]) {
        for (const base of bases) {
            const label = base === ALPHA ? 'OVR-A' : 'OVR-B';
            const declared = { overrides: { package: base, basedOn: '1.0.0' } };
            const item = type === 'flow' ? flowBody(label, declared) : sharedAction(label, declared);
            const name = type === 'flow' ? FLOW : SHARED_ACTION;
            await protocol.saveMetaItem({ type, name, item, mode: 'draft', packageId: `${base}.custom` } as any);
            await protocol.publishMetaItem({ type, name, packageId: `${base}.custom` } as any);
        }
    }
    const entries = async (protocol: ObjectStackProtocolImplementation, type: 'flow' | 'action', face: 'served' | 'execution') => {
        const res: any = face === 'served'
            ? await protocol.getMetaItems({ type })
            : await (protocol as any).getMetaItemsForExecution({ type });
        const name = type === 'flow' ? FLOW : SHARED_ACTION;
        return (res.items as any[]).filter((i) => i?.name === name).map((i) => `${i._packageId}:${i.label}`).sort();
    };

    for (const order of [[ALPHA, BETA], [BETA, ALPHA]] as const) {
        const first = order[0] === ALPHA ? 'alpha' : 'beta';
        it(`flow, ${first} registered first: exactly alpha:OVR-A and beta:OVR-B, served and executed`, async () => {
            const protocol = await bootHolders(order);
            await overrideEach(protocol, 'flow', [ALPHA, BETA]);
            for (const face of ['served', 'execution'] as const) {
                expect(await entries(protocol, 'flow', face), face).toEqual([`${ALPHA}:OVR-A`, `${BETA}:OVR-B`]);
            }
            // The by-name reads naming each package agree with each slot.
            expect((await read(protocol, ALPHA)).label).toBe('OVR-A');
            expect((await read(protocol, BETA)).label).toBe('OVR-B');
        });

        it(`action, ${first} registered first: exactly alpha:OVR-A and beta:OVR-B, served, executed and at each address`, async () => {
            const protocol = await bootHolders(order);
            await overrideEach(protocol, 'action', [ALPHA, BETA]);
            for (const face of ['served', 'execution'] as const) {
                expect(await entries(protocol, 'action', face), face).toEqual([`${ALPHA}:OVR-A`, `${BETA}:OVR-B`]);
            }
            // The by-name read and the layered read naming each package serve
            // that package's own override, and each base lists its own. FROM:
            // the second package to register was judged against the first's
            // package and declined everywhere (`beta:SHIPPED-beta` beside
            // `alpha:OVR-A` with alpha first; `alpha:SHIPPED-alpha` beside
            // `beta:OVR-B` with beta first).
            const p: any = protocol;
            for (const [pkg, label] of [[ALPHA, 'OVR-A'], [BETA, 'OVR-B']] as const) {
                expect((await p.getMetaItem({ type: 'action', name: SHARED_ACTION, packageId: pkg })).item.label, pkg).toBe(label);
                const layers = await p.getMetaItemLayered({ type: 'action', name: SHARED_ACTION, packageId: pkg });
                expect(layers.effective?.label, `${pkg} layered effective`).toBe(label);
                expect((await p.listServedOverrides({ packageId: pkg })).map((e: any) => `${e.type}:${e.name}`), `${pkg} served overrides`)
                    .toEqual([`action:${SHARED_ACTION}`]);
            }
        });

        // Mixed (review n1): two holders, only one with a declared override.
        // The overridden holder's override and the other holder's shipped
        // body, each once, in its own slot, whichever holder is overridden.
        // [#33131] The action's other slot too: before, when the second
        // holder to register was the overridden one, the first holder's slot
        // listed that override as well (the hydrator registered the override
        // row under the bare name wearing the first shipper's envelope). The
        // registry face is pinned in this file's [#33131] describe.
        it(`flow and action, ${first} registered first, one holder overridden: its override in its own slot`, async () => {
            for (const [overridden, other] of [[ALPHA, BETA], [BETA, ALPHA]] as const) {
                const protocol = await bootHolders(order);
                const p: any = protocol;
                const label = overridden === ALPHA ? 'OVR-A' : 'OVR-B';
                const shipped = `SHIPPED-${other === ALPHA ? 'alpha' : 'beta'}`;
                for (const type of ['flow', 'action'] as const) {
                    await overrideEach(protocol, type, [overridden]);
                    const name = type === 'flow' ? FLOW : SHARED_ACTION;
                    for (const face of ['served', 'execution'] as const) {
                        expect(await entries(protocol, type, face), `${type} ${face}, ${overridden} overridden`).toEqual([`${overridden}:${label}`, `${other}:${shipped}`].sort());
                    }
                    expect((await p.getMetaItem({ type, name, packageId: overridden })).item.label, `${type} at ${overridden}`).toBe(label);
                    expect((await p.getMetaItem({ type, name, packageId: other })).item.label, `${type} at ${other}`).toBe(shipped);
                }
            }
        });

        // The served holder set (#32497): with one holder disabled, the
        // enabled holder's override is the one listed and served at its
        // address, whichever holder is disabled (the first to register, which
        // the by-name lookup names, included); re-enabled, each holder's own.
        it(`flow and action, ${first} registered first, one holder disabled then re-enabled: the enabled holder's own override`, async () => {
            const protocol = await bootHolders(order);
            const registry = (protocol as any).engine.registry;
            const p: any = protocol;
            for (const type of ['flow', 'action'] as const) await overrideEach(protocol, type, [ALPHA, BETA]);
            const byName = async (type: 'flow' | 'action', pkg: string) => (await p.getMetaItem({
                type, name: type === 'flow' ? FLOW : SHARED_ACTION, packageId: pkg,
            })).item.label;
            for (const [disabled, enabled, label] of [[BETA, ALPHA, 'OVR-A'], [ALPHA, BETA, 'OVR-B']] as const) {
                registry.disablePackage(disabled);
                for (const type of ['flow', 'action'] as const) {
                    for (const face of ['served', 'execution'] as const) {
                        expect(await entries(protocol, type, face), `${type} ${face}, ${disabled} disabled`).toEqual([`${enabled}:${label}`]);
                    }
                    expect(await byName(type, enabled), `${type} at ${enabled}, ${disabled} disabled`).toBe(label);
                }
                registry.enablePackage(disabled);
                for (const type of ['flow', 'action'] as const) {
                    for (const face of ['served', 'execution'] as const) {
                        expect(await entries(protocol, type, face), `${type} ${face}, re-enabled`).toEqual([`${ALPHA}:OVR-A`, `${BETA}:OVR-B`]);
                    }
                }
            }
        });
    }

    it('CONTROL: one package ships the name, with its declared override: listed once, as before', async () => {
        const protocol = await bootHolders([ALPHA]);
        await overrideEach(protocol, 'flow', [ALPHA]);
        await overrideEach(protocol, 'action', [ALPHA]);
        for (const face of ['served', 'execution'] as const) {
            expect(await entries(protocol, 'flow', face), face).toEqual([`${ALPHA}:OVR-A`]);
            expect(await entries(protocol, 'action', face), face).toEqual([`${ALPHA}:OVR-A`]);
        }
    });

    it('CONTROL: two packages ship the name and neither is overridden: each shipped body, once', async () => {
        const protocol = await bootHolders([ALPHA, BETA]);
        for (const face of ['served', 'execution'] as const) {
            expect(await entries(protocol, 'flow', face), face).toEqual([`${ALPHA}:SHIPPED-alpha`, `${BETA}:SHIPPED-beta`]);
            expect(await entries(protocol, 'action', face), face).toEqual([`${ALPHA}:SHIPPED-alpha`, `${BETA}:SHIPPED-beta`]);
        }
    });
});

describe('[#30065] a declared .custom action override is the packaged action, at every door', () => {
    const OBJ = 'showcase_task';
    async function bootWithLedger() {
        const booted = await boot();
        const store = new InMemoryActionActivationStore();
        booted.engine.setActionActivationStore(store);
        await booted.engine.hydrateActionActivations();
        // The kernel's service table, as the item read resolves the ledger
        // reader through it (`objectql`, the slot the run doors read).
        const protocol = new ObjectStackProtocolImplementation(booted.engine, () => new Map([['objectql', booted.engine]]) as any);
        return { ...booted, protocol };
    }
    const stored = async (engine: ObjectQL) => ((await engine.find('sys_metadata', {
        where: { type: 'action', name: ACTION }, context: { isSystem: true },
    })) as any[]).map((r) => [r.package_id, r.state]);
    async function saveAction(protocol: ObjectStackProtocolImplementation, packageId: string, label: string, extra: Record<string, unknown> = {}) {
        await protocol.saveMetaItem({ type: 'action', name: ACTION, item: actionBody(label, extra), mode: 'draft', packageId } as any);
        await protocol.publishMetaItem({ type: 'action', name: ACTION, packageId } as any);
    }
    const declared = { overrides: { ...DECLARATION } };
    /** Every read a drawn or run action is answered from, as `[label, _packageId]`. */
    async function everyRead(protocol: ObjectStackProtocolImplementation, engine: ObjectQL): Promise<Record<string, unknown>> {
        const p: any = protocol;
        const pick = (i: any) => [i?.label, i?._packageId];
        const ofObject = (o: any) => ((o?.actions ?? []) as any[]).filter((a) => a?.name === ACTION).map(pick);
        return {
            byName: pick((await p.getMetaItem({ type: 'action', name: ACTION })).item),
            byNameBase: pick((await p.getMetaItem({ type: 'action', name: ACTION, packageId: BASE })).item),
            execution: pick((await p.getMetaItemForExecution({ type: 'action', name: ACTION })).item),
            layeredEffective: (await p.getMetaItemLayered({ type: 'action', name: ACTION })).effective?.label,
            listServed: ((await p.getMetaItems({ type: 'action' })).items as any[]).filter((i) => i?.name === ACTION).map(pick),
            listExecution: ((await p.getMetaItemsForExecution({ type: 'action' })).items as any[]).filter((i) => i?.name === ACTION).map(pick),
            objectRead: ofObject((await p.getMetaItem({ type: 'object', name: OBJ })).item),
            objectList: ofObject(((await p.getMetaItems({ type: 'object' })).items as any[]).find((o) => o?.name === OBJ)),
            runDoorSchema: ofObject((engine as any).getSchema(OBJ)),
        };
    }
    const servedAs = (label: string) => ({
        byName: [label, BASE], byNameBase: [label, BASE], execution: [label, BASE], layeredEffective: label,
        listServed: [[label, BASE]], listExecution: [[label, BASE]],
        objectRead: [[label, BASE]], objectList: [[label, BASE]], runDoorSchema: [[label, BASE]],
    });

    it('condition 1: the declared save and publish are admitted, and every read serves the override under X', async () => {
        const { protocol, engine } = await boot();
        await install(protocol, PAIR);
        expect(await everyRead(protocol, engine)).toEqual(servedAs('SHIPPED'));
        await saveAction(protocol, PAIR, 'OVERRIDE', { ...declared, requiredPermissions: ['close_tasks', 'audit_tasks'] });
        expect(await stored(engine)).toEqual([[PAIR, 'active']]);
        expect(await everyRead(protocol, engine)).toEqual(servedAs('OVERRIDE'));
        // The run doors read the override's gates: the capability it added included.
        const run = ((engine as any).getSchema(OBJ).actions as any[]).find((a) => a?.name === ACTION);
        expect(run.requiredPermissions).toEqual(['close_tasks', 'audit_tasks']);
        expect(run.overrides).toEqual(DECLARATION);
        // The layered read keeps X's own action reachable as `code`.
        expect((await (protocol as any).getMetaItemLayered({ type: 'action', name: ACTION })).code.label).toBe('SHIPPED');
    });

    it('condition 2: deleting the override serves X\'s action again at every read', async () => {
        const { protocol, engine } = await boot();
        await install(protocol, PAIR);
        await saveAction(protocol, PAIR, 'OVERRIDE', declared);
        expect(await everyRead(protocol, engine)).toEqual(servedAs('OVERRIDE'));
        await protocol.deleteMetaItem({ type: 'action', name: ACTION, packageId: PAIR } as any);
        expect((await stored(engine)).filter(([, state]) => state === 'active')).toEqual([]);
        expect(await everyRead(protocol, engine)).toEqual(servedAs('SHIPPED'));
    });

    it('condition 3: the one ledger row for the name switches the armed override off, credited to X', async () => {
        const { protocol, engine } = await bootWithLedger();
        await install(protocol, PAIR);
        await saveAction(protocol, PAIR, 'OVERRIDE', declared);
        const served: any = ((engine as any).getSchema(OBJ).actions as any[]).find((a) => a?.name === ACTION);
        // What the activation door credits the row to (`shippingPackageOf`): a
        // code artifact of X, not a tenant-authored action.
        expect([served.label, served._packageId, served._provenance]).toEqual(['OVERRIDE', BASE, 'package']);
        expect(engine.isActionEnabled(ACTION)).toBe(true);
        await engine.setActionActive({ name: ACTION, packageId: BASE, active: false });
        expect(engine.isActionEnabled(ACTION)).toBe(false);
        const objectRead: any = await protocol.getMetaItem({ type: 'object', name: OBJ });
        expect(objectRead.disabledActions).toEqual([ACTION]);
        expect(((objectRead.item.actions ?? []) as any[]).find((a) => a?.name === ACTION)?.label).toBe('OVERRIDE');
        // Restoring X's action leaves the switch where it was: one row, one name.
        await protocol.deleteMetaItem({ type: 'action', name: ACTION, packageId: PAIR } as any);
        expect(engine.isActionEnabled(ACTION)).toBe(false);
        expect(((engine as any).getSchema(OBJ).actions as any[]).find((a) => a?.name === ACTION)?.label).toBe('SHIPPED');
    });

    it('an override that widens who may run the action is refused at the save door, and nothing is stored', async () => {
        const { protocol, engine } = await boot();
        await install(protocol, PAIR);
        for (const widening of [
            { requiredPermissions: [] },
            { ai: {} },
            { ai: { requiresConfirmation: true, exposed: true, description: 'Closes the task and notifies its assignee by email.' } },
        ]) {
            const refusal = await protocol.saveMetaItem({
                type: 'action', name: ACTION, item: actionBody('WIDER', { ...declared, ...widening }), mode: 'draft', packageId: PAIR,
            } as any).then(() => undefined, (e: any) => e);
            expect(refusal, JSON.stringify(widening)).toMatchObject({ code: 'NOT_OVERRIDABLE', status: 403 });
            expect(String(refusal.message)).toContain('widens who may run the action');
        }
        expect(await stored(engine)).toEqual([]);
        expect(await everyRead(protocol, engine)).toEqual(servedAs('SHIPPED'));
    });

    it('a dependent package\'s declaration is refused at the save door, and laid down before the gate is never served', async () => {
        const { protocol, engine } = await boot();
        await install(protocol, DEPENDENT);
        await expect(protocol.saveMetaItem({
            type: 'action', name: ACTION, item: actionBody('DEPENDENT', declared), mode: 'draft', packageId: DEPENDENT,
        } as any)).rejects.toMatchObject({ code: 'NOT_OVERRIDABLE', status: 403 });
        await engine.insert('sys_metadata', {
            type: 'action', name: ACTION, organization_id: null, package_id: DEPENDENT,
            metadata: JSON.stringify(actionBody('DEPENDENT', declared)), state: 'active', version: 1,
        }, { context: { isSystem: true } });
        const p: any = protocol;
        expect((await p.getMetaItem({ type: 'action', name: ACTION })).item.label).toBe('SHIPPED');
        expect((await p.getMetaItemLayered({ type: 'action', name: ACTION })).effective.label).toBe('SHIPPED');
    });

    it('[#30542] an override that moves the action to another object is refused at the save door, by the rule os validate and the install door give it', async () => {
        const { protocol, engine } = await boot();
        await install(protocol, PAIR);
        const moved = actionBody('MOVED', { ...declared, objectName: 'showcase_other' });
        const refusal = await protocol.saveMetaItem({
            type: 'action', name: ACTION, item: moved, mode: 'draft', packageId: PAIR,
        } as any).then(() => undefined, (e: any) => e);
        expect(refusal).toMatchObject({ code: 'NOT_OVERRIDABLE', status: 403 });
        // `os validate` and the install door key the base's action
        // `<objectName>:<name>`, so the base ships no such item there.
        expect((protocol as any).overrideWriteVerdict({ type: 'action', name: ACTION, packageId: PAIR, item: moved }))
            .toMatchObject({ verdict: 'refuse', rule: 'declared_package_ships_no_such_item' });
        expect(await stored(engine)).toEqual([]);
        expect(await everyRead(protocol, engine)).toEqual(servedAs('SHIPPED'));
        // CONTROL: on the base's own object the same declaration is admitted.
        expect((protocol as any).overrideWriteVerdict({ type: 'action', name: ACTION, packageId: PAIR, item: actionBody('OURS', declared) }))
            .toMatchObject({ verdict: 'admit' });
    });

    it('[#30623] the moved override\'s refusal names both objects and tells the author to keep the base action\'s objectName', async () => {
        const { protocol } = await boot();
        await install(protocol, PAIR);
        const moved = actionBody('MOVED', { ...declared, objectName: 'showcase_other' });
        const refusal = await protocol.saveMetaItem({
            type: 'action', name: ACTION, item: moved, mode: 'draft', packageId: PAIR,
        } as any).then(() => undefined, (e: any) => e);
        expect(refusal).toMatchObject({ code: 'NOT_OVERRIDABLE', status: 403 });
        expect(refusal.message).toBe(
            `'action/${ACTION}' declares an override of '${BASE}' on object 'showcase_other', but '${BASE}' ships its action `
            + `'${ACTION}' on object 'showcase_task'. An override replaces the base's action on that action's own object: `
            + `keep the base action's \`objectName: 'showcase_task'\` in the override, or remove \`overrides\` to keep it as `
            + `'${PAIR}''s own item (ADR-0146 D2).`);
        // CONTROL: a name the base does not ship at all keeps the name sentence.
        const unknown = { ...actionBody('NONE', declared), name: 'showcase_task_nope' };
        expect((protocol as any).overrideWriteVerdict({ type: 'action', name: 'showcase_task_nope', packageId: PAIR, item: unknown }))
            .toEqual({
                verdict: 'refuse', rule: 'declared_package_ships_no_such_item',
                message: `'action/showcase_task_nope' declares an override of '${BASE}', which ships no action named 'showcase_task_nope'. `
                    + `Remove \`overrides\` to keep it as '${PAIR}''s own item, or correct the name (ADR-0146 D2).`,
            });
    });

    it('the pair\'s undeclared save is refused, and the remedy names the declaration, never a clone', async () => {
        const { protocol } = await boot();
        await install(protocol, PAIR);
        const refusal = await protocol.saveMetaItem({
            type: 'action', name: ACTION, item: actionBody('UNDECLARED'), mode: 'draft', packageId: PAIR,
        } as any).then(() => undefined, (e: Error) => e);
        expect(refusal).toMatchObject({ code: 'NOT_OVERRIDABLE', status: 403 });
        expect(refusal!.message).toMatch(/[Dd]eclare/);
        expect(refusal!.message).not.toMatch(/clone/i);
        expect(refusal!.message).not.toMatch(/not yet available/);
    });
});

/**
 * [#32552, ADR-0150 D4, epic #31527 red line 2] Two namespaces' packages each
 * ship a flow of one name (the flow's one-holder rule is per namespace since
 * #31696), and each package's paired `.custom` declares its own override. The
 * removal `?package=<B>.custom` removes B's override and leaves A's, whichever
 * package registered first.
 *
 * The removal's pair-row verdict (`isPairRowRemoval`) read the base from the
 * bare-name artifact lookup, which answers the first package registered: the
 * second package's pair was judged against the first package, was no pair of
 * it, and its removal was refused `403 NOT_OVERRIDABLE` "sealed against
 * removal", so B's override could not be undone. It is judged against every
 * package that ships the name now, as the served read judges the row.
 *
 * The same bare-name judgement, swept on the same class: a commit revert into
 * the second holder's pair was refused `403 NOT_OVERRIDABLE` (`restoreWriteFor`,
 * which the per-item rollback shares), and the boot census named the second
 * holder's live override as an unserved row to delete. Each is judged against
 * every shipper now (`someShipperOf`).
 *
 * After the second holder's override is removed, every entry the list and the
 * execution view carry for the name is its own package's, a package-less row
 * of the name stored beside them, for a flow and for an object-less action.
 *
 * CONTROLS: removing a stored row of a package that depends on both holders
 * and is the pair of neither keeps the refusal it had, and the census still
 * names such a row, in both orders; with one holder, the removal, the revert
 * and the census answer as before.
 */
describe('[#32552] a pair\'s row of a name two namespaces hold is judged against its own base', () => {
    const ALPHA = 'com.example.alpha';
    const BETA = 'com.example.beta';
    const STRANGER = 'com.example.stranger';
    /** An object-less action of one name, which two namespaces may each ship too. */
    const SHARED = 'shared_close';
    const sharedAction = (label: string, extra: Record<string, unknown> = {}) => ({
        name: SHARED, label, type: 'script', body: { language: 'js', source: `return { ran: '${label}' };` }, ...extra,
    });
    /** An import mapping of one name, a sealed type judged against every shipper too (#33131). */
    const MAPPING = 'shared_feed';
    const sharedMapping = (ns: string, label: string, extra: Record<string, unknown> = {}) => ({
        name: MAPPING, label, sourceFormat: 'csv', targetObject: `${ns}_task`,
        fieldMapping: [{ source: 'Title', target: 'title' }], mode: 'insert', ...extra,
    });
    const holderManifest = (id: string, ns: string, opts: { mapping?: boolean } = {}) => ({
        id, name: ns, version: '1.0.0', namespace: ns, type: 'app',
        objects: [{ name: `${ns}_task`, label: 'Task', sharingModel: 'private', fields: { title: { name: 'title', label: 'title', type: 'text' } } }],
        flows: [flowBody(`SHIPPED-${ns}`)],
        actions: [sharedAction(`SHIPPED-${ns}`)],
        ...(opts.mapping ? { mappings: [sharedMapping(ns, `SHIPPED-${ns}`)] } : {}),
    });
    const nsOf = (id: string) => id.split('.').pop()!;

    /** The holders registered in `holders`' order, each with its pair and its pair's declared flow and action overrides. */
    async function bootHolders(holders: readonly string[], opts: { mapping?: boolean } = {}) {
        const engine = new ObjectQL();
        const { driver, stores } = makeMemoryDriver();
        engine.registerDriver(driver, true);
        await engine.init();
        engine.registry.registerObject(sysMetadataObject, 'test-package');
        for (const o of [SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
            engine.registry.registerObject(o as any, 'test-package');
        }
        for (const id of holders) engine.registerApp(holderManifest(id, nsOf(id), opts));
        const protocol = new ObjectStackProtocolImplementation(engine, () => new Map());
        for (const base of holders) {
            await (protocol as any).installPackage({
                manifest: {
                    id: `${base}.custom`, name: `${nsOf(base)}-custom`, version: '0.1.0', type: 'app',
                    namespace: `${nsOf(base)}_custom`, dependencies: { [base]: '^1' },
                },
            });
        }
        // A package that depends on every holder and is the pair of none.
        await (protocol as any).installPackage({
            manifest: {
                id: STRANGER, name: 'stranger', version: '0.1.0', type: 'app',
                dependencies: Object.fromEntries(holders.map((id) => [id, '*'])),
            },
        });
        // Each holder's pair declares its own overrides, through the save door.
        for (const base of holders) {
            for (const [type, name, body] of [['flow', FLOW, flowBody], ['action', SHARED, sharedAction]] as const) {
                await protocol.saveMetaItem({
                    type, name, item: body(`OVERRIDE-${nsOf(base)}`, { overrides: { package: base, basedOn: '1.0.0' } }),
                    mode: 'draft', packageId: `${base}.custom`,
                } as any);
                await protocol.publishMetaItem({ type, name, packageId: `${base}.custom` } as any);
            }
        }
        const active = () => Array.from(stores.get('sys_metadata')?.values() ?? [])
            .filter((r) => r.type === 'flow' && r.name === FLOW && r.state === 'active')
            .map((r) => r.package_id).sort();
        const labelAt = async (packageId: string) => (await read(protocol, packageId)).label;
        return { engine, protocol, active, labelAt };
    }
    const bootTwo = (first: string) => bootHolders(first === ALPHA ? [ALPHA, BETA] : [BETA, ALPHA]);

    for (const first of [ALPHA, BETA]) {
        for (const target of [ALPHA, BETA]) {
            const other = target === ALPHA ? BETA : ALPHA;
            it(`${nsOf(first)} registered first: ?package=${nsOf(target)}.custom removes ${nsOf(target)}'s override, never ${nsOf(other)}'s`, async () => {
                const { protocol, active, labelAt } = await bootTwo(first);
                expect(active()).toEqual([`${ALPHA}.custom`, `${BETA}.custom`]);
                expect(await labelAt(target)).toBe(`OVERRIDE-${nsOf(target)}`);

                const removed: any = await protocol.deleteMetaItem({ type: 'flow', name: FLOW, packageId: `${target}.custom` } as any);

                expect(removed.success).toBe(true);
                expect(active()).toEqual([`${other}.custom`]);
                expect(await labelAt(target)).toBe(`SHIPPED-${nsOf(target)}`);
                expect(await labelAt(other)).toBe(`OVERRIDE-${nsOf(other)}`);
            });
        }

        it(`CONTROL, ${nsOf(first)} registered first: removing a row of a package that is neither holder's pair keeps its refusal`, async () => {
            const { engine, protocol, active } = await bootTwo(first);
            // Laid down by the store's own write, as before the save gate.
            await engine.insert('sys_metadata', {
                type: 'flow', name: FLOW, organization_id: null, package_id: STRANGER,
                metadata: JSON.stringify(flowBody('STRANGER', { overrides: { package: ALPHA, basedOn: '1.0.0' } })), state: 'active', version: 1,
            }, { context: { isSystem: true } });
            await expect(protocol.deleteMetaItem({ type: 'flow', name: FLOW, packageId: STRANGER } as any))
                .rejects.toMatchObject({ code: 'NOT_OVERRIDABLE', status: 403 });
            expect(active()).toEqual([`${ALPHA}.custom`, `${BETA}.custom`, STRANGER]);
        });

        it(`${nsOf(first)} registered first: each holder's commit into its own pair reverts`, async () => {
            for (const target of [ALPHA, BETA]) {
                const { protocol, labelAt } = await bootTwo(first);
                await protocol.saveMetaItem({
                    type: 'flow', name: FLOW, item: flowBody('EDITED', { overrides: { package: target, basedOn: '1.0.0' } }),
                    mode: 'draft', packageId: `${target}.custom`,
                } as any);
                const commit: any = await protocol.publishPackageDrafts({ packageId: `${target}.custom` } as any);
                expect(commit.commitId, nsOf(target)).toBeDefined();
                expect(await labelAt(target)).toBe('EDITED');

                const reverted: any = await (protocol as any).revertCommit({ commitId: commit.commitId, packageId: `${target}.custom` });

                expect({ target: nsOf(target), success: reverted.success, failed: reverted.failed ?? [] })
                    .toEqual({ target: nsOf(target), success: true, failed: [] });
                expect(await labelAt(target)).toBe(`OVERRIDE-${nsOf(target)}`);
            }
        });

        it(`${nsOf(first)} registered first: the boot census names no holder's declared override as unserved, and still names a stranger's row`, async () => {
            const { engine, protocol } = await bootTwo(first);
            const census = async () => {
                const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
                try {
                    await (protocol as any).loadMetaFromDb();
                    return warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('metadata_sealed_overlay_unserved'));
                } finally {
                    warn.mockRestore();
                }
            };
            expect(await census()).toEqual([]);
            // CONTROL: a row of a package that is neither holder's pair is named.
            await engine.insert('sys_metadata', {
                type: 'flow', name: FLOW, organization_id: null, package_id: STRANGER,
                metadata: JSON.stringify(flowBody('STRANGER', { overrides: { package: ALPHA, basedOn: '1.0.0' } })), state: 'active', version: 1,
            }, { context: { isSystem: true } });
            const named = await census();
            expect(named).toHaveLength(1);
            expect(named[0]).toContain(`flow×1 (${FLOW})`);
        });

        // [#32552 review s1] The census judges a row as the reads serve it.
        // [#33131] The reads serve a second holder's declared override per
        // shipper for the six sealed types too, so the census names neither
        // holder's mapping override. FROM: the second holder's was named for
        // deletion (judged against the first-registered holder alone). The
        // stranger's row it still names is pinned in
        // `protocol-custom-override-bare-slot-envelope.test.ts`'s [#33131] describe.
        it(`${nsOf(first)} registered first: a sealed type's census names neither holder's declared override (a mapping)`, async () => {
            const { engine, protocol } = await bootHolders(first === ALPHA ? [ALPHA, BETA] : [BETA, ALPHA], { mapping: true });
            for (const base of [ALPHA, BETA]) {
                await engine.insert('sys_metadata', {
                    type: 'mapping', name: MAPPING, organization_id: null, package_id: `${base}.custom`,
                    metadata: JSON.stringify(sharedMapping(nsOf(base), `OVERRIDE-${nsOf(base)}`, { overrides: { package: base, basedOn: '1.0.0' } })),
                    state: 'active', version: 1,
                }, { context: { isSystem: true } });
            }
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
            let named: string[];
            try {
                await (protocol as any).loadMetaFromDb();
                named = warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('metadata_sealed_overlay_unserved'));
            } finally {
                warn.mockRestore();
            }
            expect(named).toEqual([]);
        });


        it(`${nsOf(first)} registered first: after the second holder's override is removed, every listed flow and action is its own package's, beside a package-less row of the name`, async () => {
            const { engine, protocol } = await bootTwo(first);
            const second = first === ALPHA ? BETA : ALPHA;
            for (const [type, name, body] of [['flow', FLOW, flowBody], ['action', SHARED, sharedAction]] as const) {
                // A package-less row of the name, laid down by the store's own write.
                await engine.insert('sys_metadata', {
                    type, name, organization_id: null, package_id: null, metadata: JSON.stringify(body('PACKAGE-LESS')), state: 'active', version: 1,
                }, { context: { isSystem: true } });
                const removed: any = await protocol.deleteMetaItem({ type, name, packageId: `${second}.custom` } as any);
                expect(removed.success, type).toBe(true);
                for (const face of ['served', 'execution'] as const) {
                    const res: any = face === 'served'
                        ? await protocol.getMetaItems({ type })
                        : await (protocol as any).getMetaItemsForExecution({ type });
                    const entries = (res.items as any[]).filter((i) => i?.name === name);
                    expect(entries.length, `${type} ${face}`).toBeGreaterThan(0);
                    for (const entry of entries) {
                        expect([`SHIPPED-${nsOf(entry._packageId)}`, `OVERRIDE-${nsOf(entry._packageId)}`], `${type} ${face}: ${entry._packageId} lists '${entry.label}'`)
                            .toContain(entry.label);
                    }
                    expect(entries.map((e) => e._packageId), `${type} ${face}`).toContain(second);
                }
            }
        });
    }

    // [ADR-0150 D3] One holder disabled after its override was declared. The
    // bare-name lookup still answers the first-registered holder, disabled or
    // not, so the second-registered holder's pair was judged against the
    // wrong base whichever of the two is disabled. Each pair is judged
    // against its own base, the disabled holder's pair included: a binding
    // never moves with a reversible disable.
    for (const first of [ALPHA, BETA]) {
        for (const disabled of [ALPHA, BETA]) {
            it(`${nsOf(first)} registered first, ${nsOf(disabled)} disabled: each holder's pair removal and commit revert are admitted, and the census names neither`, async () => {
                for (const target of [ALPHA, BETA]) {
                    const other = target === ALPHA ? BETA : ALPHA;
                    const { engine, protocol, active } = await bootTwo(first);
                    await protocol.saveMetaItem({
                        type: 'flow', name: FLOW, item: flowBody('EDITED', { overrides: { package: target, basedOn: '1.0.0' } }),
                        mode: 'draft', packageId: `${target}.custom`,
                    } as any);
                    const commit: any = await protocol.publishPackageDrafts({ packageId: `${target}.custom` } as any);
                    engine.registry.disablePackage(disabled);
                    const census = vi.spyOn(console, 'warn').mockImplementation(() => {});
                    try {
                        await (protocol as any).loadMetaFromDb();
                        expect(census.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('metadata_sealed_overlay_unserved')), nsOf(target)).toEqual([]);
                    } finally {
                        census.mockRestore();
                    }

                    const reverted: any = await (protocol as any).revertCommit({ commitId: commit.commitId, packageId: `${target}.custom` });
                    expect({ target: nsOf(target), success: reverted.success, failed: reverted.failed ?? [] })
                        .toEqual({ target: nsOf(target), success: true, failed: [] });

                    const removed: any = await protocol.deleteMetaItem({ type: 'flow', name: FLOW, packageId: `${target}.custom` } as any);
                    expect([nsOf(target), removed.success]).toEqual([nsOf(target), true]);
                    expect(active()).toEqual([`${other}.custom`]);
                }
            });
        }
    }

    // CONTROLS — one holder: each moved answer answers as it did before.
    it('CONTROL, one holder disabled: its pair\'s removal and its commit revert are admitted as before', async () => {
        const { engine, protocol, active } = await bootHolders([ALPHA]);
        await protocol.saveMetaItem({
            type: 'flow', name: FLOW, item: flowBody('EDITED', { overrides: { package: ALPHA, basedOn: '1.0.0' } }),
            mode: 'draft', packageId: `${ALPHA}.custom`,
        } as any);
        const commit: any = await protocol.publishPackageDrafts({ packageId: `${ALPHA}.custom` } as any);
        engine.registry.disablePackage(ALPHA);
        const reverted: any = await (protocol as any).revertCommit({ commitId: commit.commitId, packageId: `${ALPHA}.custom` });
        expect([reverted.success, reverted.failed ?? []]).toEqual([true, []]);
        const removed: any = await protocol.deleteMetaItem({ type: 'flow', name: FLOW, packageId: `${ALPHA}.custom` } as any);
        expect(removed.success).toBe(true);
        expect(active()).toEqual([]);
    });

    it('CONTROL, one holder: its pair\'s removal, its commit revert and the boot census answer as before', async () => {
        const { engine, protocol, active, labelAt } = await bootHolders([ALPHA]);
        const census = async () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
            try {
                await (protocol as any).loadMetaFromDb();
                return warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('metadata_sealed_overlay_unserved'));
            } finally {
                warn.mockRestore();
            }
        };
        expect(await census()).toEqual([]);

        await protocol.saveMetaItem({
            type: 'flow', name: FLOW, item: flowBody('EDITED', { overrides: { package: ALPHA, basedOn: '1.0.0' } }),
            mode: 'draft', packageId: `${ALPHA}.custom`,
        } as any);
        const commit: any = await protocol.publishPackageDrafts({ packageId: `${ALPHA}.custom` } as any);
        const reverted: any = await (protocol as any).revertCommit({ commitId: commit.commitId, packageId: `${ALPHA}.custom` });
        expect([reverted.success, reverted.failed ?? []]).toEqual([true, []]);
        expect(await labelAt(ALPHA)).toBe('OVERRIDE-alpha');

        const removed: any = await protocol.deleteMetaItem({ type: 'flow', name: FLOW, packageId: `${ALPHA}.custom` } as any);
        expect(removed.success).toBe(true);
        expect(active()).toEqual([]);
        expect(await labelAt(ALPHA)).toBe('SHIPPED-alpha');

        await engine.insert('sys_metadata', {
            type: 'flow', name: FLOW, organization_id: null, package_id: STRANGER,
            metadata: JSON.stringify(flowBody('STRANGER', { overrides: { package: ALPHA, basedOn: '1.0.0' } })), state: 'active', version: 1,
        }, { context: { isSystem: true } });
        await expect(protocol.deleteMetaItem({ type: 'flow', name: FLOW, packageId: STRANGER } as any))
            .rejects.toMatchObject({ code: 'NOT_OVERRIDABLE', status: 403 });
        expect(await census()).toHaveLength(1);
    });
});

/**
 * [#33131 item 3, ADR-0150 D4, epic #31527 red line 2] Two packages ship one
 * action name and only ONE of them declares an override in its `.custom` pair.
 * Every face answers each package's own item in its own slot, whichever package
 * registered first and whichever is overridden: the overridden holder's
 * override, and the other holder's shipped action, in the served list, the
 * execution view the automation engine arms from, at each package's address
 * (plain and layered) and in the registry's package-scoped item.
 *
 * FROM (`main`): the hydrator registered the pair's override row under the bare
 * name wearing the envelope `lookupArtifactItem` answers for the PAIR's id,
 * which ships nothing, so it fell to the name's first-registered shipper. With
 * alpha first and only beta overridden, alpha's slot served beta's override
 * (`alpha:OVR-B` beside `beta:OVR-B`, in the execution view too): the wrong
 * action body ran, chosen by registration order.
 */
describe('[#33131] two packages ship one action name, one declares an override: each slot serves its own package\'s item', () => {
    const ALPHA = 'com.probe.alpha';
    const BETA = 'com.probe.beta';
    const SHARED_ACTION = 'shared_close';
    const nsOf = (id: string) => (id === ALPHA ? 'alpha' : 'beta');
    const labelOf = (id: string) => (id === ALPHA ? 'OVR-A' : 'OVR-B');
    const sharedAction = (label: string, extra: Record<string, unknown> = {}) => ({
        name: SHARED_ACTION, label, type: 'script', body: { language: 'js', source: `return { ran: '${label}' };` }, ...extra,
    });
    const app = (id: string) => ({
        id, name: nsOf(id), version: '1.0.0', namespace: nsOf(id), type: 'app',
        objects: [{ name: `${nsOf(id)}_task`, label: 'Task', sharingModel: 'private', fields: { title: { name: 'title', label: 'title', type: 'text' } } }],
        actions: [sharedAction(`SHIPPED-${nsOf(id)}`)],
    });
    /** The shipping apps registered in `order`, each with its pair, and `overridden`'s declared override saved and published. */
    async function bootHolders(order: readonly string[], overridden: readonly string[]) {
        const engine = new ObjectQL();
        const { driver } = makeMemoryDriver();
        engine.registerDriver(driver, true);
        await engine.init();
        engine.registry.registerObject(sysMetadataObject, 'test-package');
        for (const o of [SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
            engine.registry.registerObject(o as any, 'test-package');
        }
        for (const id of order) engine.registerApp(app(id));
        const protocol = new ObjectStackProtocolImplementation(engine, () => new Map(), undefined);
        for (const base of order) {
            await (protocol as any).installPackage({
                manifest: { id: `${base}.custom`, name: `${nsOf(base)}-custom`, version: '0.1.0', type: 'app', namespace: `${nsOf(base)}_custom`, dependencies: { [base]: '^1' } },
            });
        }
        for (const base of overridden) {
            const item = sharedAction(labelOf(base), { overrides: { package: base, basedOn: '1.0.0' } });
            await protocol.saveMetaItem({ type: 'action', name: SHARED_ACTION, item, mode: 'draft', packageId: `${base}.custom` } as any);
            await protocol.publishMetaItem({ type: 'action', name: SHARED_ACTION, packageId: `${base}.custom` } as any);
        }
        return { engine, protocol };
    }
    const entries = async (protocol: ObjectStackProtocolImplementation, face: 'served' | 'execution') => {
        const res: any = face === 'served'
            ? await protocol.getMetaItems({ type: 'action' })
            : await (protocol as any).getMetaItemsForExecution({ type: 'action' });
        return (res.items as any[]).filter((i) => i?.name === SHARED_ACTION).map((i) => `${i._packageId}:${i.label}`).sort();
    };
    /** The label each face answers at `pkg`'s own address: the by-name read, the layered `effective`, the registry's package-scoped item. */
    const atAddress = async (engine: ObjectQL, protocol: ObjectStackProtocolImplementation, pkg: string) => {
        const p: any = protocol;
        return {
            byName: (await p.getMetaItem({ type: 'action', name: SHARED_ACTION, packageId: pkg })).item?.label,
            layered: (await p.getMetaItemLayered({ type: 'action', name: SHARED_ACTION, packageId: pkg })).effective?.label,
            registry: (engine.registry as any).getPackageScopedItem('action', SHARED_ACTION, pkg)?.label,
        };
    };
    const servedAt = (label: string) => ({ byName: label, layered: label, registry: label });

    for (const order of [[ALPHA, BETA], [BETA, ALPHA]] as const) {
        const first = nsOf(order[0]);
        for (const [overridden, other] of [[ALPHA, BETA], [BETA, ALPHA]] as const) {
            const shipped = `SHIPPED-${nsOf(other)}`;
            it(`${first} registered first, only ${nsOf(overridden)} overridden: ${nsOf(overridden)}:${labelOf(overridden)} and ${nsOf(other)}:${shipped}, listed, executed and at each address`, async () => {
                const { engine, protocol } = await bootHolders(order, [overridden]);
                for (const face of ['served', 'execution'] as const) {
                    expect(await entries(protocol, face), face).toEqual([`${overridden}:${labelOf(overridden)}`, `${other}:${shipped}`].sort());
                }
                expect(await atAddress(engine, protocol, overridden), nsOf(overridden)).toEqual(servedAt(labelOf(overridden)));
                expect(await atAddress(engine, protocol, other), nsOf(other)).toEqual(servedAt(shipped));
            });

            it(`${first} registered first, only ${nsOf(overridden)} overridden, each holder disabled in turn: the enabled holder's own item alone`, async () => {
                const { engine, protocol } = await bootHolders(order, [overridden]);
                const registry = engine.registry as any;
                for (const [disabled, enabled, label] of [[other, overridden, labelOf(overridden)], [overridden, other, shipped]] as const) {
                    registry.disablePackage(disabled);
                    for (const face of ['served', 'execution'] as const) {
                        expect(await entries(protocol, face), `${face}, ${nsOf(disabled)} disabled`).toEqual([`${enabled}:${label}`]);
                    }
                    expect(await atAddress(engine, protocol, enabled), `${nsOf(enabled)}, ${nsOf(disabled)} disabled`).toEqual(servedAt(label));
                    registry.enablePackage(disabled);
                }
                for (const face of ['served', 'execution'] as const) {
                    expect(await entries(protocol, face), `${face}, re-enabled`).toEqual([`${overridden}:${labelOf(overridden)}`, `${other}:${shipped}`].sort());
                }
            });
        }
    }

    // [#33131 contract review S1] Both holders overridden. Every read face serves each holder's own override,
    // in both registration orders and both save orders. [#33127] So does the registry's package-scoped item now:
    // each pair's declared override lives in its pair's own package overlay slot, bound to the holder it
    // declares. FROM (#33131's head, the carried face): the registry kept ONE bare slot per name, so the holder
    // whose override was published LAST was served there and the other holder's slot answered its own SHIPPED
    // action.
    for (const order of [[ALPHA, BETA], [BETA, ALPHA]] as const) {
        for (const saves of [[ALPHA, BETA], [BETA, ALPHA]] as const) {
            const [savedFirst, savedLast] = saves;
            it(`${nsOf(order[0])} registered first, ${nsOf(savedFirst)} saved first, both overridden: each read face and each holder's registry item serves its own override`, async () => {
                const { engine, protocol } = await bootHolders(order, saves);
                for (const face of ['served', 'execution'] as const) {
                    expect(await entries(protocol, face), face).toEqual([`${ALPHA}:OVR-A`, `${BETA}:OVR-B`]);
                }
                const p: any = protocol;
                for (const holder of [ALPHA, BETA]) {
                    expect((await p.getMetaItem({ type: 'action', name: SHARED_ACTION, packageId: holder })).item?.label, nsOf(holder)).toBe(labelOf(holder));
                    expect((await p.getMetaItemLayered({ type: 'action', name: SHARED_ACTION, packageId: holder })).effective?.label, nsOf(holder)).toBe(labelOf(holder));
                }
                const registry = engine.registry as any;
                expect(registry.getPackageScopedItem('action', SHARED_ACTION, savedLast)?.label, 'the last-saved holder').toBe(labelOf(savedLast));
                expect(registry.getPackageScopedItem('action', SHARED_ACTION, savedFirst)?.label, 'the first-saved holder: its own override, never the other one').toBe(labelOf(savedFirst));
            });
        }
    }

    it('CONTROL: one package ships the action name, with its declared override: its override, listed once and at its address', async () => {
        const { engine, protocol } = await bootHolders([ALPHA], [ALPHA]);
        for (const face of ['served', 'execution'] as const) {
            expect(await entries(protocol, face), face).toEqual([`${ALPHA}:OVR-A`]);
        }
        expect(await atAddress(engine, protocol, ALPHA)).toEqual(servedAt('OVR-A'));
    });

    it('CONTROL: one package ships the action name, not overridden: its shipped action, listed once and at its address', async () => {
        const { engine, protocol } = await bootHolders([ALPHA], []);
        for (const face of ['served', 'execution'] as const) {
            expect(await entries(protocol, face), face).toEqual([`${ALPHA}:SHIPPED-alpha`]);
        }
        expect(await atAddress(engine, protocol, ALPHA)).toEqual(servedAt('SHIPPED-alpha'));
    });
});
