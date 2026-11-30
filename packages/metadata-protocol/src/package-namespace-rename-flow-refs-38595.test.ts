// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38595] A package copy under a new namespace renames its flows, and every
 * name that calls them follows: a `subflow` step's `config.flowName` and a
 * flow action's `target` name the COPY's flow, through both copy doors — the
 * unmanaged import's `targetNamespace` (ADR-0131 D6) and `duplicatePackage`
 * (ADR-0070 D4), which share the one rename engine
 * (`package-namespace-rename.ts`).
 *
 * Before the fix the copy's step kept the source's name: with no such flow it
 * failed on every run, and with the source still installed it called the
 * SOURCE's flow. The automation service here answers `listFlows` so a publish
 * gate that judges a step's called flow against the deployment has a
 * non-empty universe; the pins read the stored rows, so they hold with that
 * gate and without it.
 *
 * The harness (`makeEngine`, `crmBody`) is copied from
 * `package-unmanaged-install.test.ts`: a stub engine that keeps real rows, so
 * the REAL save door and the REAL copy doors run against it.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { resetEnvWritableMetadataTypes } from './sys-metadata-repository.js';

type Row = Record<string, any>;

/** Equality, `null` and `$in`; any other operator is refused, so a matcher that ignored one cannot prove anything. */
function matches(row: Row, where: Record<string, unknown> = {}): boolean {
    for (const [key, want] of Object.entries(where)) {
        if (want === undefined) continue;
        if (key.startsWith('$')) throw new Error(`stub engine: unsupported operator ${key}`);
        const have = row[key] ?? null;
        if (want !== null && typeof want === 'object' && !Array.isArray(want)) {
            const ops = Object.keys(want);
            if (ops.length !== 1 || ops[0] !== '$in') throw new Error(`stub engine: unsupported operator ${ops.join(',')}`);
            if (!(want as { $in: unknown[] }).$in.includes(have)) return false;
            continue;
        }
        if (have !== want) return false;
    }
    return true;
}

/** A stub engine that keeps rows, and a registry that keeps packages and namespaces. */
function makeEngine(opts: { artifacts?: Array<{ type: string; name: string; packageId: string }>; owners?: Record<string, string[]> } = {}) {
    const tables = new Map<string, Row[]>();
    const table = (name: string) => {
        if (!tables.has(name)) tables.set(name, []);
        return tables.get(name)!;
    };
    let nextId = 0;
    const writes: Array<{ op: string; table: string }> = [];
    const packages = new Map<string, any>();
    const namespaces = new Map<string, Set<string>>(
        Object.entries(opts.owners ?? {}).map(([ns, ids]) => [ns, new Set(ids)]),
    );
    const artifacts = opts.artifacts ?? [];
    // What the registry was handed — the body every read then serves.
    const registered: Array<{ type: string; item: any }> = [];
    const objects: Array<{ item: any; packageId: string }> = [];
    const ddl: string[] = [];
    const engine: any = {
        async syncObjectSchema(name: any) { ddl.push(`sync ${typeof name === 'string' ? name : name?.name}`); },
        async dropObjectSchema(name: any) { ddl.push(`drop ${typeof name === 'string' ? name : name?.name}`); },
        async find(t: string, q?: { where?: Record<string, unknown>; limit?: number }) {
            const rows = table(t).filter((r) => matches(r, q?.where));
            // The caller's bound, after the filter, by presence — as the engine applies it.
            return typeof q?.limit === 'number' ? rows.slice(0, q.limit) : rows;
        },
        async findOne(t: string, q: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(t, q);
            return table(t).find((r) => matches(r, q.where)) ?? null;
        },
        // One record, or the batch the seed loader inserts a dataset in.
        async insert(t: string, data: Row | Row[]): Promise<Row | Row[]> {
            const one = (record: Row) => {
                writes.push({ op: 'insert', table: t });
                nextId += 1;
                const row = { id: `r_${nextId}`, ...record };
                table(t).push(row);
                return { ...row };
            };
            return Array.isArray(data) ? data.map(one) : one(data);
        },
        async update(t: string, data: Row, q?: Record<string, unknown>) {
            assertEngineUpdateDispatch(data, q);
            writes.push({ op: 'update', table: t });
            const where = (q as { where?: Record<string, unknown> } | undefined)?.where;
            const hit = table(t).filter((r) => matches(r, where));
            for (const r of hit) Object.assign(r, data);
            return { id: hit[0]?.id ?? null };
        },
        async delete(t: string, q?: Record<string, unknown>) {
            assertEngineDeleteDispatch(q);
            writes.push({ op: 'delete', table: t });
            const where = (q as { where?: Record<string, unknown> } | undefined)?.where;
            const keep = table(t).filter((r) => !matches(r, where));
            const deleted = table(t).length - keep.length;
            tables.set(t, keep);
            return { deleted };
        },
        registry: {
            registerItem: (type: string, item: any) => { registered.push({ type, item }); },
            // The OBJECT schema every data and metadata read serves, and the
            // package it is registered under.
            registerObject: (item: any, packageId: string) => { objects.push({ item, packageId }); },
            unregisterItem: () => {},
            listItems: () => [],
            getItem: () => undefined,
            getObject: () => undefined,
            getArtifactItem: (type: string, name: string) => {
                const hit = artifacts.find((a) => a.type === type && a.name === name);
                return hit ? { name, _packageId: hit.packageId } : undefined;
            },
            getPackage: (id: string) => packages.get(id),
            installPackage: (manifest: any) => {
                const pkg = { manifest, status: 'installed', enabled: true };
                packages.set(manifest.id, pkg);
                if (manifest.namespace) {
                    if (!namespaces.has(manifest.namespace)) namespaces.set(manifest.namespace, new Set());
                    namespaces.get(manifest.namespace)!.add(manifest.id);
                }
                return pkg;
            },
            uninstallPackage: (id: string) => {
                const pkg = packages.get(id);
                packages.delete(id);
                if (pkg?.manifest?.namespace) namespaces.get(pkg.manifest.namespace)?.delete(id);
            },
            getNamespaceOwners: (ns: string) => [...(namespaces.get(ns) ?? [])],
        },
    };
    return { engine, table, writes, packages, registered, objects, ddl };
}

/**
 * A protocol whose automation engine holds `engineFlows`, so a gate that
 * judges a step's called flow against the deployment is not judging an empty
 * universe.
 */
function makeProtocol(engineFlows: readonly string[] = ['other_flow']) {
    const harness = makeEngine();
    const services = new Map<string, unknown>([['automation', { listFlows: async () => [...engineFlows] }]]);
    const protocol = new ObjectStackProtocolImplementation(harness.engine, () => services as Map<string, any>) as any;
    return { ...harness, protocol };
}

/** A small, schema-valid package body — an object, a view of it, and an app. */
function crmBody(extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id: 'com.example.crm',
        namespace: 'crm',
        version: '4.0.0',
        type: 'app',
        name: 'CRM',
        scope: 'cloud',
        objects: [{
            name: 'crm_lead',
            label: 'Lead',
            sharingModel: 'private',
            fields: { title: { type: 'text', label: 'Title' } },
        }],
        views: [{
            name: 'crm_lead_open',
            label: 'Open leads',
            object: 'crm_lead',
            viewKind: 'list',
            columns: [{ field: 'title', label: 'Title' }],
        }],
        // Not this verb's: seeds are data, and the door states what it did with them.
        data: [{ object: 'crm_lead', records: [{ title: 'First' }] }],
        // An empty bundle list converts into no `translation` item.
        translations: [],
        i18n: { defaultLocale: 'en' },
        ...extra,
    };
}

const ENV_KEYS = ['OS_TENANCY_POSTURE', 'OS_MULTI_ORG_ENABLED', 'OS_METADATA_WRITABLE'] as const;
const saved: Record<string, string | undefined> = {};
beforeEach(() => {
    for (const k of ENV_KEYS) saved[k] = process.env[k];
    for (const k of ENV_KEYS) delete process.env[k];
    resetEnvWritableMetadataTypes();
});
afterEach(() => {
    for (const k of ENV_KEYS) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
    }
    resetEnvWritableMetadataTypes();
});

/** A flow; with `calls`, its one step is a `subflow` calling that flow by name. */
const flow = (name: string, calls?: string) => ({
    name,
    label: name,
    type: 'autolaunched',
    status: 'active',
    nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        ...(calls !== undefined ? [{ id: 'call', type: 'subflow', label: 'Call', config: { flowName: calls } }] : []),
    ],
    edges: calls !== undefined ? [{ id: 'e1', source: 'start', target: 'call' }] : [],
});

/** The package the card names: a flow calling a sibling, a flow action naming it, and a control action. */
const callerBody = (flows = [flow('crm_parent', 'crm_child'), flow('crm_child')]) => crmBody({
    flows,
    actions: [
        { name: 'crm_run_child', label: 'Run child', objectName: 'crm_lead', type: 'flow', target: 'crm_child' },
        // CONTROL: the same string as the target of another executor names no flow.
        { name: 'crm_open_child', label: 'Open child', objectName: 'crm_lead', type: 'modal', target: 'crm_child' },
    ],
});

/** Every active row of one package: `type/name` → its stored body. */
const itemsOf = (table: (name: string) => Row[], packageId: string): Record<string, any> => Object.fromEntries(
    table('sys_metadata')
        .filter((r) => r.package_id === packageId && r.state === 'active')
        .map((r) => [`${r.type}/${r.name}`, typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata])
        .sort(([a], [b]) => String(a).localeCompare(String(b))),
);

/** The flow a stored flow's `subflow` step calls. */
const calledBy = (body: any): unknown => body?.nodes?.find((n: any) => n?.type === 'subflow')?.config?.flowName;

describe('importUnmanagedPackage with `targetNamespace` — the copy\'s callers name the copy\'s flows (#38595)', () => {
    it('installs, and the stored `crm2_parent` calls `crm2_child`', async () => {
        const { protocol, table } = makeProtocol();
        const result = await protocol.importUnmanagedPackage({ manifest: callerBody(), targetNamespace: 'crm2' });
        expect(result.copied.filter((c: { type: string }) => c.type === 'flow').map((c: { name: string }) => c.name).sort())
            .toEqual(['crm2_child', 'crm2_parent']);
        const items = itemsOf(table, 'com.example.crm-copy');
        expect(Object.keys(items).filter((k) => k.startsWith('flow/'))).toEqual(['flow/crm2_child', 'flow/crm2_parent']);
        expect(calledBy(items['flow/crm2_parent'])).toBe('crm2_child');
    });

    it('a copied flow action\'s `target` names the copy\'s flow; a non-flow action\'s equal `target` keeps it (CONTROL)', async () => {
        const { protocol, table } = makeProtocol();
        await protocol.importUnmanagedPackage({ manifest: callerBody(), targetNamespace: 'crm2' });
        const items = itemsOf(table, 'com.example.crm-copy');
        expect(items['action/crm2_run_child']).toMatchObject({ objectName: 'crm2_lead', type: 'flow', target: 'crm2_child' });
        expect(items['action/crm2_open_child']).toMatchObject({ objectName: 'crm2_lead', type: 'modal', target: 'crm_child' });
    });

    it('with the source package\'s `crm_child` still installed, the copy calls its own `crm2_child`, never the source\'s', async () => {
        const { protocol, table } = makeProtocol(['other_flow', 'crm_child']);
        // The source, installed under its own names.
        await protocol.importUnmanagedPackage({ manifest: callerBody(), targetPackageId: 'com.example.crm-base' });
        expect(calledBy(itemsOf(table, 'com.example.crm-base')['flow/crm_parent'])).toBe('crm_child');
        // The copy, beside it.
        await protocol.importUnmanagedPackage({
            manifest: callerBody(), targetPackageId: 'com.example.crm2', targetNamespace: 'crm2',
        });
        const copy = itemsOf(table, 'com.example.crm2');
        expect(calledBy(copy['flow/crm2_parent'])).toBe('crm2_child');
        expect(copy['action/crm2_run_child'].target).toBe('crm2_child');
    });

    it('CONTROL: a flow the package does not hold keeps its name', async () => {
        const { protocol, table } = makeProtocol();
        await protocol.importUnmanagedPackage({
            manifest: callerBody([flow('crm_parent', 'other_flow'), flow('crm_child')]), targetNamespace: 'crm2',
        });
        expect(calledBy(itemsOf(table, 'com.example.crm-copy')['flow/crm2_parent'])).toBe('other_flow');
    });
});

describe('duplicatePackage — the same items as the import: the copy\'s callers name the copy\'s flows (#38595)', () => {
    // The called flow is stored first, so the copy loop writes it before its caller.
    const body = () => callerBody([flow('crm_child'), flow('crm_parent', 'crm_child')]);

    it('the duplicate\'s `crm2_parent` calls `crm2_child` and its flow action names it, the source staying installed', async () => {
        const viaDuplicate = makeProtocol(['other_flow', 'crm_child', 'crm_parent']);
        await viaDuplicate.protocol.importUnmanagedPackage({ manifest: body(), targetPackageId: 'com.example.crm-base' });
        const duplicated = await viaDuplicate.protocol.duplicatePackage({
            sourcePackageId: 'com.example.crm-base', targetPackageId: 'com.example.crm2', targetNamespace: 'crm2',
        });
        expect(duplicated.failed).toEqual([]);
        const copy = itemsOf(viaDuplicate.table, 'com.example.crm2');
        expect(calledBy(copy['flow/crm2_parent'])).toBe('crm2_child');
        expect(copy['action/crm2_run_child'].target).toBe('crm2_child');
        expect(copy['action/crm2_open_child'].target).toBe('crm_child');
        // The source is untouched: it still calls its own flow.
        expect(calledBy(itemsOf(viaDuplicate.table, 'com.example.crm-base')['flow/crm_parent'])).toBe('crm_child');
    });

    it('parity: the duplicate and the import into the same namespace store identical flows and actions', async () => {
        const viaDuplicate = makeProtocol(['other_flow', 'crm_child', 'crm_parent']);
        await viaDuplicate.protocol.importUnmanagedPackage({ manifest: body(), targetPackageId: 'com.example.crm-base' });
        await viaDuplicate.protocol.duplicatePackage({
            sourcePackageId: 'com.example.crm-base', targetPackageId: 'com.example.crm2', targetNamespace: 'crm2',
        });
        const viaImport = makeProtocol();
        await viaImport.protocol.importUnmanagedPackage({ manifest: body(), targetPackageId: 'com.example.crm2', targetNamespace: 'crm2' });
        const pick = (items: Record<string, any>) => Object.fromEntries(
            Object.entries(items).filter(([k]) => k.startsWith('flow/') || k.startsWith('action/')),
        );
        const imported = pick(itemsOf(viaImport.table, 'com.example.crm2'));
        expect(Object.keys(imported)).toEqual([
            'action/crm2_open_child', 'action/crm2_run_child', 'flow/crm2_child', 'flow/crm2_parent',
        ]);
        expect(pick(itemsOf(viaDuplicate.table, 'com.example.crm2'))).toEqual(imported);
    });
});

describe('duplicatePackage of a parent-first package — the publish gate resolves a call to a flow the same copy writes later (#38595)', () => {
    // The CALLER is stored first: the copy loop writes `crm2_parent`, whose
    // step now names `crm2_child`, before `crm2_child` exists anywhere the
    // gate reads (the engine, the registry, the stored rows).
    const parentFirst = () => callerBody([flow('crm_parent', 'crm_child'), flow('crm_child')]);

    it('copies both flows, and the stored `crm2_parent` calls `crm2_child`', async () => {
        const { protocol, table } = makeProtocol(['other_flow', 'crm_child', 'crm_parent']);
        await protocol.importUnmanagedPackage({ manifest: parentFirst(), targetPackageId: 'com.example.crm-base' });
        // The stored order is the one the card measures: parent before child.
        expect(table('sys_metadata')
            .filter((r) => r.package_id === 'com.example.crm-base' && r.type === 'flow')
            .map((r) => r.name)).toEqual(['crm_parent', 'crm_child']);

        const duplicated = await protocol.duplicatePackage({
            sourcePackageId: 'com.example.crm-base', targetPackageId: 'com.example.crm2', targetNamespace: 'crm2',
        });

        expect(duplicated.failed).toEqual([]);
        const copy = itemsOf(table, 'com.example.crm2');
        expect(Object.keys(copy).filter((k) => k.startsWith('flow/'))).toEqual(['flow/crm2_child', 'flow/crm2_parent']);
        expect(calledBy(copy['flow/crm2_parent'])).toBe('crm2_child');
    });

    it('CONTROL: the gate is live here — a copied call to a flow neither the copy nor the deployment holds is refused', async () => {
        // The engine holds `crm_ghost` while the source installs, and no longer
        // when it is copied. The package holds no such flow, so the copy keeps
        // the name, and nothing the copy writes can resolve it.
        const engineFlows = ['other_flow', 'crm_ghost', 'crm_child', 'crm_parent'];
        const { protocol, table } = makeProtocol(engineFlows);
        await protocol.importUnmanagedPackage({
            manifest: callerBody([flow('crm_parent', 'crm_child'), flow('crm_child'), flow('crm_caller', 'crm_ghost')]),
            targetPackageId: 'com.example.crm-base',
        });
        engineFlows.splice(engineFlows.indexOf('crm_ghost'), 1);

        const duplicated = await protocol.duplicatePackage({
            sourcePackageId: 'com.example.crm-base', targetPackageId: 'com.example.crm2', targetNamespace: 'crm2',
        });

        expect(duplicated.failed.map((f: { type: string; name: string }) => `${f.type}/${f.name}`)).toEqual(['flow/crm_caller']);
        expect(duplicated.failed[0].error).toContain('flow-subflow-unknown');
        const copy = itemsOf(table, 'com.example.crm2');
        expect(Object.keys(copy).filter((k) => k.startsWith('flow/'))).toEqual(['flow/crm2_child', 'flow/crm2_parent']);
    });

    /** Every stored flow of the copy whose `subflow` step calls a flow the deployment does not hold. */
    const danglingCalls = (table: (name: string) => Row[], engineFlows: readonly string[]) => {
        const stored = table('sys_metadata').filter((r) => r.type === 'flow' && r.state === 'active').map((r) => r.name);
        const held = new Set([...engineFlows, ...stored]);
        return Object.entries(itemsOf(table, 'com.example.crm2'))
            .filter(([k, body]) => k.startsWith('flow/') && typeof calledBy(body) === 'string' && !held.has(calledBy(body) as string))
            .map(([k]) => k);
    };

    it('a caller whose planned callee fails is withdrawn with it: no copied flow calls a flow that exists nowhere', async () => {
        // `crm_child` calls `crm_ghost`, which the engine holds at the source
        // install and no longer at the copy, so the copy of `crm_child` fails.
        const engineFlows = ['other_flow', 'crm_ghost', 'crm_child', 'crm_parent'];
        const { protocol, table } = makeProtocol(engineFlows);
        await protocol.importUnmanagedPackage({
            manifest: callerBody([flow('crm_parent', 'crm_child'), flow('crm_child', 'crm_ghost')]),
            targetPackageId: 'com.example.crm-base',
        });
        engineFlows.splice(engineFlows.indexOf('crm_ghost'), 1);

        const duplicated = await protocol.duplicatePackage({
            sourcePackageId: 'com.example.crm-base', targetPackageId: 'com.example.crm2', targetNamespace: 'crm2',
        });

        // [#38685] The fixture's flow action `crm_run_child` targets `crm_child`, so it is a caller too and
        // goes with it; a list without it pinned the gap (the action stored running a flow that exists nowhere).
        expect(duplicated.failed.map((f: { type: string; name: string }) => `${f.type}/${f.name}`).sort())
            .toEqual(['action/crm_run_child', 'flow/crm_child', 'flow/crm_parent']);
        const parent = duplicated.failed.find((f: { name: string }) => f.name === 'crm_parent');
        expect(parent.error).toContain("'crm2_child'");
        expect(duplicated.copied.filter((c: { type: string }) => c.type === 'flow')).toEqual([]);
        expect(Object.keys(itemsOf(table, 'com.example.crm2')).filter((k) => k.startsWith('flow/'))).toEqual([]);
        expect(danglingCalls(table, engineFlows)).toEqual([]);
        // The copy's other items are still copied: the withdrawal is the callers' alone.
        expect(itemsOf(table, 'com.example.crm2')['object/crm2_lead']).toBeDefined();
    });

    it('transitive: in a chain a → b → c whose c fails, all three are withdrawn, and a flow outside the chain is copied', async () => {
        const engineFlows = ['other_flow', 'crm_ghost', 'crm_a', 'crm_b', 'crm_c', 'crm_solo'];
        const { protocol, table } = makeProtocol(engineFlows);
        await protocol.importUnmanagedPackage({
            manifest: callerBody([
                flow('crm_a', 'crm_b'), flow('crm_b', 'crm_c'), flow('crm_c', 'crm_ghost'), flow('crm_solo'),
            ]),
            targetPackageId: 'com.example.crm-base',
        });
        engineFlows.splice(engineFlows.indexOf('crm_ghost'), 1);

        const duplicated = await protocol.duplicatePackage({
            sourcePackageId: 'com.example.crm-base', targetPackageId: 'com.example.crm2', targetNamespace: 'crm2',
        });

        expect(duplicated.failed.map((f: { type: string; name: string }) => `${f.type}/${f.name}`).sort())
            .toEqual(['flow/crm_a', 'flow/crm_b', 'flow/crm_c']);
        expect(duplicated.failed.find((f: { name: string }) => f.name === 'crm_a').error).toContain("'crm2_b'");
        expect(duplicated.failed.find((f: { name: string }) => f.name === 'crm_b').error).toContain("'crm2_c'");
        expect(Object.keys(itemsOf(table, 'com.example.crm2')).filter((k) => k.startsWith('flow/'))).toEqual(['flow/crm2_solo']);
        expect(danglingCalls(table, engineFlows)).toEqual([]);
    });
});

// [#38685] A copied item that names a planned flow the duplicate did not write is withdrawn
// with it — not only a flow calling it through a subflow / map step (above), but a flow
// action's `target` and every other flow reference site the rename rewrites
// (`flowReferencesOf`, `package-namespace-rename.ts`). Before the fix such an action stayed
// in `copied[]`, stored targeting a flow that exists nowhere: 404 "flow not found" at run time.
describe('duplicatePackage withdraws a copied flow action whose target flow it did not write (#38685)', () => {
    /** A flow action on the package's object. */
    const flowAction = (name: string, target: string, type = 'flow') => ({ name, label: name, objectName: 'crm_lead', type, target });

    /** A page whose one region holds an `action:button` block running `target` through `actionType`. */
    const buttonPage = (name: string, target: string, actionType = 'flow') => ({
        name,
        label: name,
        type: 'app',
        regions: [{ name: 'main', components: [{ type: 'action:button', properties: { label: 'Run', actionType, target } }] }],
    });

    /** Every active flow row anywhere, plus the engine's flows: the universe a target can resolve in. */
    const flowExistsAnywhere = (table: (name: string) => Row[], engineFlows: readonly string[], name: unknown) =>
        typeof name === 'string'
        && (engineFlows.includes(name) || table('sys_metadata').some((r) => r.type === 'flow' && r.state === 'active' && r.name === name));

    /**
     * Install `extra` as package `crm-base` while the engine holds `crm_ghost`,
     * then drop `crm_ghost` and duplicate it into namespace `crm2`: a copied flow
     * calling `crm_ghost` fails at the publish gate.
     */
    async function duplicateWith(extra: Record<string, unknown>) {
        const flows = (extra.flows as Array<{ name: string }> | undefined) ?? [];
        const engineFlows = ['other_flow', 'crm_ghost', ...flows.map((f) => f.name)];
        const { protocol, table } = makeProtocol(engineFlows);
        const src = await protocol.importUnmanagedPackage({ manifest: crmBody(extra), targetPackageId: 'com.example.crm-base' });
        expect(src.failed ?? []).toEqual([]);
        engineFlows.splice(engineFlows.indexOf('crm_ghost'), 1);
        const duplicated = await protocol.duplicatePackage({
            sourcePackageId: 'com.example.crm-base', targetPackageId: 'com.example.crm2', targetNamespace: 'crm2',
        });
        return {
            duplicated,
            table,
            engineFlows,
            copy: itemsOf(table, 'com.example.crm2'),
            copied: duplicated.copied.map((c: { type: string; name: string }) => `${c.type}/${c.name}`).sort(),
            failedKeys: duplicated.failed.map((f: { type: string; name: string }) => `${f.type}/${f.name}`).sort(),
            errorOf: (key: string): string => duplicated.failed.find((f: { type: string; name: string }) => `${f.type}/${f.name}` === key)?.error,
        };
    }

    it('a. the action\'s target flow fails: the action is withdrawn, reported naming the flow, and nothing is stored for it', async () => {
        const out = await duplicateWith({ flows: [flow('crm_child', 'crm_ghost')], actions: [flowAction('crm_run', 'crm_child')] });

        expect(out.failedKeys).toEqual(['action/crm_run', 'flow/crm_child']);
        expect(out.copied).not.toContain('action/crm2_run');
        expect(out.errorOf('action/crm_run')).toContain("runs flow 'crm2_child' through its flow action `target`");
        expect(out.errorOf('action/crm_run')).toContain("the copy of flow 'crm_child' is in failed[]");
        // The address is put back: the copy holds no such action, and no stored action targets a flow that exists nowhere.
        expect(out.copy['action/crm2_run']).toBeUndefined();
        expect(Object.keys(out.copy).filter((k) => k.startsWith('action/') || k.startsWith('flow/'))).toEqual([]);
        // The rest of the copy is untouched.
        expect(out.copy['object/crm2_lead']).toBeDefined();
    });

    it('b. transitive: action → parent → child, child fails: the parent goes, and the action with it', async () => {
        const out = await duplicateWith({
            flows: [flow('crm_parent', 'crm_child'), flow('crm_child', 'crm_ghost')],
            actions: [flowAction('crm_run', 'crm_parent')],
        });

        expect(out.failedKeys).toEqual(['action/crm_run', 'flow/crm_child', 'flow/crm_parent']);
        expect(out.copied).not.toContain('action/crm2_run');
        expect(out.errorOf('action/crm_run')).toContain("runs flow 'crm2_parent' through its flow action `target`");
        expect(out.errorOf('action/crm_run')).toContain("the copy of flow 'crm_parent' was withdrawn");
        expect(out.copy['action/crm2_run']).toBeUndefined();
        expect(Object.keys(out.copy).filter((k) => k.startsWith('flow/'))).toEqual([]);
    });

    it('c. CONTROL: nothing fails — the action and its flow are both copied, the action targeting the copy\'s flow', async () => {
        const out = await duplicateWith({ flows: [flow('crm_child')], actions: [flowAction('crm_run', 'crm_child')] });

        expect(out.duplicated.failed).toEqual([]);
        expect(out.copied).toEqual(expect.arrayContaining(['action/crm2_run', 'flow/crm2_child']));
        expect(out.copy['action/crm2_run']).toMatchObject({ type: 'flow', target: 'crm2_child' });
        expect(out.copy['flow/crm2_child']).toBeDefined();
        expect(flowExistsAnywhere(out.table, out.engineFlows, out.copy['action/crm2_run'].target)).toBe(true);
    });

    it('CONTROL: a non-flow action whose `target` equals the failed planned flow\'s name stays copied', async () => {
        const out = await duplicateWith({
            flows: [flow('crm_child', 'crm_ghost')],
            // The source spelling and the copy's spelling of the failed flow, on an executor whose target is no flow.
            actions: [flowAction('crm_open', 'crm_child', 'modal'), flowAction('crm_open_copy', 'crm2_child', 'modal')],
        });

        expect(out.failedKeys).toEqual(['flow/crm_child']);
        expect(out.copied).toEqual(expect.arrayContaining(['action/crm2_open', 'action/crm2_open_copy']));
        expect(out.copy['action/crm2_open']).toMatchObject({ type: 'modal', target: 'crm_child' });
        expect(out.copy['action/crm2_open_copy']).toMatchObject({ type: 'modal', target: 'crm2_child' });
    });

    it('a page whose `action:button` block runs the failed flow (`actionType: \'flow\'`, at depth) is withdrawn too; a `url` button page stays', async () => {
        const out = await duplicateWith({
            flows: [flow('crm_child', 'crm_ghost')],
            pages: [buttonPage('crm_home', 'crm_child'), buttonPage('crm_links', '/crm_child', 'url')],
        });

        expect(out.failedKeys).toEqual(['flow/crm_child', 'page/crm_home']);
        expect(out.errorOf('page/crm_home'))
            .toContain("runs flow 'crm2_child' through its flow action `regions[0].components[0].properties.target`");
        expect(out.copy['page/crm2_home']).toBeUndefined();
        expect(out.copied).not.toContain('page/crm2_home');
        // CONTROL: the same string beside another executor names no flow.
        expect(out.copied).toContain('page/crm2_links');
        expect(out.copy['page/crm2_links'].regions[0].components[0].properties.target).toBe('/crm_child');
    });

    it('(i) a copied translation bundle whose `flows` key names the failed flow is withdrawn whole', async () => {
        const out = await duplicateWith({
            flows: [flow('crm_child', 'crm_ghost')],
            translations: [{ 'zh-CN': { flows: { crm_child: { label: 'Child' } }, objects: { crm_lead: { label: 'Lead' } } } }],
        });

        expect(out.failedKeys).toEqual(['flow/crm_child', 'translation/crm_zh_cn']);
        expect(out.errorOf('translation/crm_zh_cn')).toContain("names flow 'crm2_child' at its flow reference `flows.crm2_child`");
        // Whole: the bundle's other labels go with it, and nothing is stored at its address.
        expect(out.copied.filter((k: string) => k.startsWith('translation/'))).toEqual([]);
        expect(Object.keys(out.copy).filter((k) => k.startsWith('translation/'))).toEqual([]);
    });

    it('(ii) a copied object whose inline flow action runs the failed flow is withdrawn whole; (iii) a view of it stays as it is', async () => {
        const out = await duplicateWith({
            flows: [flow('crm_child', 'crm_ghost')],
            objects: [{
                name: 'crm_lead',
                label: 'Lead',
                sharingModel: 'private',
                fields: { title: { type: 'text', label: 'Title' } },
                actions: [{ name: 'run_child', label: 'Run child', type: 'flow', target: 'crm_child' }],
            }],
        });

        expect(out.failedKeys).toEqual(['flow/crm_child', 'object/crm_lead']);
        expect(out.errorOf('object/crm_lead')).toContain("runs flow 'crm2_child' through its flow action `actions[0].target`");
        expect(out.copied).not.toContain('object/crm2_lead');
        expect(out.copy['object/crm2_lead']).toBeUndefined();
        // (iii) The referrer is not cascaded, the same as when the object settle refuses an object today:
        // the copied view keeps naming the withdrawn object's copy name, and is reported copied.
        expect(out.copied).toContain('view/crm2_lead_open');
        expect(out.copy['view/crm2_lead_open']).toMatchObject({ object: 'crm2_lead' });
    });
});
