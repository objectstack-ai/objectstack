// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43630, ADR-0159 ruled question 3] An unmanaged install of a package with a
 * public form, beside a form of the deployment that already holds the form's
 * address. The copy is installed: a copied form whose address is held arrives
 * without its public link and is named in the answer's `notes`; a form whose
 * address is free keeps its link. Judged before the first save, on the link
 * alone, switched on or off, for the holder and for the copy; of the
 * package's own two forms over one address the first written keeps it.
 *
 * The engine below is the stub of `package-unmanaged-install.test.ts`: it
 * keeps real rows, so the REAL save door judges every write (its own
 * `FORM_ADDRESS_TAKEN` refusal included) and the REAL rollback runs.
 * Refusals are asserted as the envelope an HTTP boundary answers with.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { ImportUnmanagedPackageResponseSchema } from '@objectstack/spec/api';
import { resolveThrownHttpError } from '@objectstack/types';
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

function makeProtocol(opts: Parameters<typeof makeEngine>[0] = {}) {
    const harness = makeEngine(opts);
    const protocol = new ObjectStackProtocolImplementation(harness.engine, () => new Map()) as any;
    return { ...harness, protocol };
}

async function refusalOf(run: () => Promise<unknown>): Promise<any> {
    try {
        await run();
    } catch (e) {
        return e;
    }
    throw new Error('expected the call to be refused, but it resolved');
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


const OPEN = { enabled: true, allowAnonymous: true };
const OFF = { enabled: false, allowAnonymous: true };

const form = (ns: string, key: string, sharing?: Record<string, unknown>) => ({
    name: `${ns}_order.${key}`,
    object: `${ns}_order`,
    type: 'simple',
    title: `Form ${key}`,
    sections: [{ name: 'main', label: 'Main', fields: [{ field: 'subject' }] }],
    ...(sharing ? { sharing } : {}),
});

/** The package to copy: an object and its forms. */
function shopBody(forms: Array<Record<string, unknown>>): Record<string, unknown> {
    return {
        id: 'com.qa.shop',
        namespace: 'shop',
        version: '1.0.0',
        type: 'app',
        name: 'Shop',
        objects: [{
            name: 'shop_order',
            label: 'Order',
            sharingModel: 'private',
            fields: { subject: { type: 'text', label: 'Subject' } },
        }],
        forms,
    };
}

/** A form of the deployment, stored by another package, that may hold an address. */
function holderRow(sharing: Record<string, unknown>) {
    const body = form('hold', 'contact', sharing);
    return {
        type: 'form', name: body.name, package_id: 'com.qa.hold', state: 'active', version: 1, metadata: JSON.stringify(body),
    };
}

/** The protocol over a stub store that holds `rows` already. */
function deployment(rows: Row[] = []) {
    const made = makeProtocol({ owners: { hold: ['com.qa.hold'] } });
    made.table('sys_metadata').push(...rows.map((row, i) => ({ id: `seed_${i}`, ...row })));
    made.packages.set('com.qa.hold', { manifest: { id: 'com.qa.hold', name: 'Hold', namespace: 'hold', version: '1.0.0', type: 'app' }, status: 'installed', enabled: true });
    return made;
}

const install = (protocol: any, forms: Array<Record<string, unknown>>) =>
    protocol.importUnmanagedPackage({ manifest: shopBody(forms), targetNamespace: 'shopone' });

const storedForm = (table: (name: string) => Row[], name: string) => {
    const row = table('sys_metadata').find((r) => r.type === 'form' && r.name === name && r.package_id === 'com.qa.shop-copy');
    return row ? JSON.parse(row.metadata) : undefined;
};

describe('[#43630] an unmanaged install beside a form that holds the address', () => {
    it('installs; the copied form has no public link, and `notes` names it', async () => {
        const { protocol, table, packages } = deployment([holderRow({ ...OPEN, publicLink: '/forms/shop-contact' })]);
        const answer = await install(protocol, [form('shop', 'contact', { ...OPEN, publicLink: '/forms/shop-contact' })]);

        expect(ImportUnmanagedPackageResponseSchema.parse(answer)).toEqual(answer);
        expect(answer.copied).toEqual([{ type: 'object', name: 'shopone_order' }, { type: 'form', name: 'shopone_order.contact' }]);
        expect(answer.notes).toEqual([{
            type: 'form', name: 'shopone_order.contact', label: 'Form contact', code: 'form_public_link_removed', publicLink: '/forms/shop-contact',
        }]);
        const copy = storedForm(table, 'shopone_order.contact');
        expect(copy.sharing).toEqual(OPEN);
        expect(packages.has('com.qa.shop-copy')).toBe(true);
    });

    it('judges a holder switched off that keeps its link as holding the address', async () => {
        const { protocol, table } = deployment([holderRow({ ...OFF, publicLink: '/forms/shop-contact' })]);
        const answer = await install(protocol, [form('shop', 'contact', { ...OPEN, publicLink: '/forms/shop-contact' })]);

        expect(answer.notes?.map((n: any) => [n.name, n.code])).toEqual([['shopone_order.contact', 'form_public_link_removed']]);
        expect(storedForm(table, 'shopone_order.contact').sharing).not.toHaveProperty('publicLink');
    });

    it('copies a switched-off form without a held link too, so the holder can be switched on again', async () => {
        const { protocol, table } = deployment([holderRow({ ...OPEN, publicLink: '/forms/shop-contact' })]);
        const answer = await install(protocol, [form('shop', 'contact', { ...OFF, publicLink: '/forms/shop-contact' })]);

        expect(answer.notes?.map((n: any) => n.name)).toEqual(['shopone_order.contact']);
        expect(storedForm(table, 'shopone_order.contact').sharing).toEqual(OFF);
        // The holder's object, which the double's registry does not list: a form on no object is refused (#47977).
        table('sys_metadata').push({
            id: 'hold_order', type: 'object', name: 'hold_order', package_id: 'com.qa.hold', organization_id: null, state: 'active', version: 1,
            metadata: JSON.stringify({ name: 'hold_order', label: 'Order', fields: { name: { type: 'text', label: 'Name' } } }), checksum: null,
        });
        const reopened = await protocol.saveMetaItem({
            type: 'form', name: 'hold_order.contact', packageId: 'com.qa.hold', mode: 'publish',
            item: form('hold', 'contact', { ...OPEN, publicLink: '/forms/shop-contact' }),
        });
        expect(reopened?.success).toBe(true);
    });

    it('keeps the link of a form whose address is free, and answers no `notes`', async () => {
        const { protocol, table } = deployment([holderRow({ ...OPEN, publicLink: '/forms/elsewhere' })]);
        const answer = await install(protocol, [form('shop', 'contact', { ...OPEN, publicLink: '/forms/shop-contact' })]);

        expect(answer).not.toHaveProperty('notes');
        expect(storedForm(table, 'shopone_order.contact').sharing).toEqual({ ...OPEN, publicLink: '/forms/shop-contact' });
    });

    it('of the package\'s own two forms over one free address, the first written keeps it, the second is named', async () => {
        const forms = [
            form('shop', 'second', { ...OFF, publicLink: '/forms/shop-contact' }),
            form('shop', 'first', { ...OPEN, publicLink: '/forms/shop-contact' }),
        ];
        for (let round = 0; round < 2; round += 1) {
            const { protocol, table } = deployment();
            const answer = await install(protocol, forms);
            const [kept, named] = answer.copied.filter((c: any) => c.type === 'form').map((c: any) => c.name);
            expect(answer.notes?.map((n: any) => n.name)).toEqual([named]);
            expect(storedForm(table, kept).sharing.publicLink).toBe('/forms/shop-contact');
            expect(storedForm(table, named).sharing).not.toHaveProperty('publicLink');
            expect([kept, named]).toEqual(['shopone_order.second', 'shopone_order.first']);
        }
    });

    it('CONTROL: a refusal of another cause still rolls the whole copy back', async () => {
        const { protocol, table, packages } = deployment([holderRow({ ...OPEN, publicLink: '/forms/shop-contact' })]);
        const broken = { ...form('shop', 'contact', { ...OPEN, publicLink: '/forms/shop-contact' }), sections: 'not a list' };
        const err = await refusalOf(() => install(protocol, [broken]));
        const envelope = resolveThrownHttpError(err);
        expect(envelope?.status).toBeGreaterThanOrEqual(400);
        expect(envelope?.code).not.toBe('FORM_ADDRESS_TAKEN');
        expect(packages.has('com.qa.shop-copy')).toBe(false);
        expect(table('sys_metadata').filter((r) => r.package_id === 'com.qa.shop-copy')).toEqual([]);
    });
});
