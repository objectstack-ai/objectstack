// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38685] `duplicatePackage` takes back every copied item that names a
 * planned flow the copy did not write — not only a flow calling it through a
 * `subflow` / `map` step (#38595), but a flow action whose `target` the rename
 * pointed at the copy's flow, and every other flow reference site the rename
 * rewrites (`flowReferencesOf`, `package-namespace-rename.ts`): an
 * `action:button` page block whose `actionType` is `'flow'`, at any depth.
 *
 * Before the fix such an action stayed in `copied[]`, stored targeting a flow
 * that exists nowhere, and answered 404 "flow not found" at run time.
 *
 * The harness (`makeEngine`, `crmBody`) is copied from
 * `package-namespace-rename-flow-refs-38595.test.ts`: a stub engine that keeps
 * real rows, so the REAL save door and the REAL copy door run against it.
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

/** Every active row of one package: `type/name` → its stored body. */
const itemsOf = (table: (name: string) => Row[], packageId: string): Record<string, any> => Object.fromEntries(
    table('sys_metadata')
        .filter((r) => r.package_id === packageId && r.state === 'active')
        .map((r) => [`${r.type}/${r.name}`, typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata])
        .sort(([a], [b]) => String(a).localeCompare(String(b))),
);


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

describe('duplicatePackage withdraws a copied flow action whose target flow it did not write (#38685)', () => {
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
});
