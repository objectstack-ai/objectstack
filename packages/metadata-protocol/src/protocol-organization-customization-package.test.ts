// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40333] The body of `ensureOrganizationCustomizationPackage` over a stand-in
 * registry and install primitive: what it creates, what it answers unchanged,
 * and each refusal, all before the primitive is called. The HTTP door over the
 * real protocol and registry is `packages-ensure-organization-customization.test.ts`
 * in `@objectstack/runtime`.
 */

import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from './protocol.js';
// Pays this dist-resolved dep's first load at collection, never inside a clocked case.
import '@objectstack/lint';
import { ensureOrganizationCustomizationPackage, type OrganizationCustomizationPackageHost } from './protocol-organization-customization-package.js';
import { NO_PACKAGE_SCOPED_READS } from './no-package-scoped-reads.testkit.js';
import { sortAsAsked, type EngineOrder } from './engine-order.testkit.js';

const ID = 'com.objectstack.organization-customization';
const NS = 'org_customization';

function host(rows: Record<string, { manifest: Record<string, unknown> }> = {}) {
    const calls: any[] = [];
    const registry = {
        getPackage: (id: string) => rows[id],
        getNamespaceOwners: (namespace: string) => Object.values(rows)
            .filter((row) => row.manifest.namespace === namespace).map((row) => String(row.manifest.id)),
    };
    const h: OrganizationCustomizationPackageHost = {
        engine: { registry, manifests: new Map() } as any,
        installPackage: async (request: any) => {
            calls.push(request);
            // The primitive's persist is asynchronous: yield before the row lands.
            await new Promise((resolve) => setTimeout(resolve, 5));
            rows[request.manifest.id] = { manifest: request.manifest };
            return { package: rows[request.manifest.id] } as any;
        },
    };
    return { h, calls, rows };
}

const run = (h: OrganizationCustomizationPackageHost, request: unknown = {}) =>
    ensureOrganizationCustomizationPackage.call(h, request as any);

describe('ensureOrganizationCustomizationPackage', () => {
    it('creates the package through installPackage with the fixed manifest, admitting its id', async () => {
        const { h, calls } = host();
        expect(await run(h)).toEqual({ packageId: ID, namespace: NS, created: true, writable: true });
        expect(calls).toEqual([{
            manifest: { id: ID, name: 'Organization customization', version: '0.1.0', type: 'module', scope: 'project', namespace: NS },
            admitOrganizationCustomization: true,
        }]);
    });

    it('answers an installed package unchanged: created false, nothing installed', async () => {
        const { h, calls } = host({ [ID]: { manifest: { id: ID, namespace: NS } } });
        expect(await run(h)).toEqual({ packageId: ID, namespace: NS, created: false, writable: true });
        expect(calls).toHaveLength(0);
    });

    it('concurrent calls on one registry install once', async () => {
        const { h, calls } = host();
        const answers = await Promise.all([run(h), run(h), run(h)]);
        expect(answers.map((a) => a.created)).toEqual([true, false, false]);
        expect(calls).toHaveLength(1);
    });

    it('refuses a request carrying any key: 400, nothing installed', async () => {
        const { h, calls } = host();
        await expect(run(h, { namespace: 'mine' })).rejects.toMatchObject({ statusCode: 400 });
        expect(calls).toHaveLength(0);
    });

    it('refuses with no registry: 503', async () => {
        const h: OrganizationCustomizationPackageHost = { engine: {} as any, installPackage: async () => ({}) as any };
        await expect(run(h)).rejects.toMatchObject({ statusCode: 503 });
    });

    it('never adopts a package under the id that declares another namespace: 409', async () => {
        const { h, calls } = host({ [ID]: { manifest: { id: ID, namespace: 'orgcust' } } });
        await expect(run(h)).rejects.toMatchObject({ statusCode: 409, code: 'RESOURCE_CONFLICT', message: expect.stringContaining("declares namespace 'orgcust'") });
        expect(calls).toHaveLength(0);
    });

    it('refuses the namespace owned by another package: 422 NAMESPACE_CONFLICT', async () => {
        const { h, calls } = host({ 'com.acme.org': { manifest: { id: 'com.acme.org', namespace: NS } } });
        await expect(run(h)).rejects.toMatchObject({ statusCode: 422, code: 'NAMESPACE_CONFLICT' });
        expect(calls).toHaveLength(0);
    });
});

/**
 * [#40333, L2 N5] The install primitive itself holds an admitting caller to the
 * package's manifest: the install-over and canonical-manifest refusals are
 * asked here as at the HTTP door, before the registry is reached.
 */
describe('installPackage: an admitted install of the package (N5)', () => {
    const CANONICAL = { id: ID, name: 'Organization customization', version: '0.1.0', type: 'module', scope: 'project', namespace: NS };

    function makeImpl(rows: Record<string, { manifest: Record<string, unknown> }> = {}) {
        const registryCalls: any[] = [];
        const engine = {
            registry: {
                getPackage: (id: string) => rows[id],
                installPackage: (manifest: any) => {
                    registryCalls.push(manifest);
                    rows[manifest.id] = { manifest };
                    return { manifest, status: 'installed', enabled: true };
                },
            },
            find: async () => [],
        };
        const services = new Map<string, any>([['package', { publish: vi.fn(async () => ({ success: true })) }]]);
        return { impl: new ObjectStackProtocolImplementation(engine as never, () => services), registryCalls };
    }

    const refusalOf = (run: () => Promise<unknown>) => run().then(() => 'installed', (e: unknown) => e as any);

    it('installs the ensured manifest when the package is absent', async () => {
        const { impl, registryCalls } = makeImpl();
        expect(await refusalOf(() => impl.installPackage({ manifest: CANONICAL, admitOrganizationCustomization: true } as any))).toBe('installed');
        expect(registryCalls.map((m) => m.id)).toEqual([ID]);
    });

    it('refuses an install over the installed package: 409 edit-manifest, the registry never reached', async () => {
        const { impl, registryCalls } = makeImpl({ [ID]: { manifest: { ...CANONICAL } } });
        const thrown = await refusalOf(() => impl.installPackage({ manifest: CANONICAL, admitOrganizationCustomization: true } as any));
        expect({ statusCode: thrown?.statusCode, code: thrown?.code, act: thrown?.act })
            .toEqual({ statusCode: 409, code: 'RESOURCE_CONFLICT', act: 'edit-manifest' });
        expect(registryCalls).toEqual([]);
    });

    it('refuses any manifest but the ensured one: 400 INVALID_REQUEST naming what differs', async () => {
        for (const manifest of [
            { ...CANONICAL, name: 'Mine' },
            { ...CANONICAL, version: '2.0.0' },
            { ...CANONICAL, description: 'extra' },
        ]) {
            const { impl, registryCalls } = makeImpl();
            const thrown = await refusalOf(() => impl.installPackage({ manifest, admitOrganizationCustomization: true } as any));
            expect({ statusCode: thrown?.statusCode, code: thrown?.code }, JSON.stringify(manifest))
                .toEqual({ statusCode: 400, code: 'INVALID_REQUEST' });
            expect(thrown.message).toMatch(/its manifest is fixed by the platform.*Nothing was installed\.$/);
            expect(registryCalls).toEqual([]);
        }
    });

    it('the ensure door over the real primitive still creates once, then answers unchanged', async () => {
        const { impl, registryCalls } = makeImpl();
        expect(await impl.ensureOrganizationCustomizationPackage()).toMatchObject({ packageId: ID, created: true });
        expect(await impl.ensureOrganizationCustomizationPackage()).toMatchObject({ packageId: ID, created: false });
        expect(registryCalls).toHaveLength(1);
    });
});

/**
 * [#40333, L2 N2] The commit-revert limb of the type gate (`revertCommit` in
 * `protocol-package-commits.ts`, the restore limb): an item of a type the
 * package does not take is never restored into it. It lands in `failed[]` with
 * the gate's code and sentence, nothing is written for it, and the commit's
 * other items still revert (ADR-0067 D3).
 *
 * No released door puts such an item into the package, so the state is set up
 * the way the card's review names it could arise: the commits are recorded
 * while the package under the id is an author's (another namespace, which the
 * gate does not hold), and the manifest then declares the package's own
 * namespace, the one its ensure door writes.
 */
describe('revertCommit: the type gate in the restore limb (N2)', () => {
    type Row = Record<string, any>;

    function matches(row: Row, where: Record<string, unknown> = {}): boolean {
        return Object.entries(where).every(([k, v]) => {
            if (v === undefined) return true;
            if (k === '$or') return (v as Array<Record<string, unknown>>).some((c) => matches(row, c));
            if (v !== null && typeof v === 'object' && Array.isArray((v as { $in?: unknown }).$in)) {
                return (v as { $in: unknown[] }).$in.includes(row[k] ?? null);
            }
            if (v !== null && typeof v === 'object') throw new Error(`stub engine: unsupported operator on ${k}`);
            return (row[k] ?? null) === v;
        });
    }

    function makeProtocol() {
        const manifest: Record<string, unknown> = { id: ID, name: 'Organization customization', version: '0.1.0', type: 'module', namespace: 'orgcust' };
        const tables = new Map<string, Row[]>();
        const table = (n: string) => {
            if (!tables.has(n)) tables.set(n, []);
            return tables.get(n)!;
        };
        let nextId = 0;
        const engine: any = {
            manifests: new Map(),
            async find(t: string, q?: { where?: Record<string, unknown>; orderBy?: EngineOrder; limit?: number }) {
                const rows = table(t).filter((r) => matches(r, q?.where));
                sortAsAsked(rows, q?.orderBy);
                return typeof q?.limit === 'number' ? rows.slice(0, q.limit) : rows;
            },
            async findOne(t: string, q: { where: Record<string, unknown> }) {
                assertEngineFindOnePredicate(t, q);
                return table(t).find((r) => matches(r, q.where)) ?? null;
            },
            async insert(t: string, data: Row) {
                nextId += 1;
                const row = { id: `r_${nextId}`, ...data };
                table(t).push(row);
                return { ...row };
            },
            async update(t: string, data: Row, q?: { where?: Record<string, unknown> }) {
                assertEngineUpdateDispatch(data, q);
                const hit = table(t).filter((r) => matches(r, q?.where));
                for (const r of hit) Object.assign(r, data);
                return { id: hit[0]?.id ?? null };
            },
            async delete(t: string, q?: { where?: Record<string, unknown> }) {
                assertEngineDeleteDispatch(q);
                const keep = table(t).filter((r) => !matches(r, q?.where));
                const deleted = table(t).length - keep.length;
                tables.set(t, keep);
                return { deleted };
            },
            async transaction<T>(cb: (ctx: unknown, info: { owned: boolean }) => Promise<T>): Promise<T> {
                return cb(undefined, { owned: true });
            },
            async syncObjectSchema() { return true; },
            registry: {
                ...NO_PACKAGE_SCOPED_READS,
                registerItem: () => {},
                registerObject: () => {},
                unregisterItem: () => {},
                listItems: () => [],
                getItem: () => undefined,
                getObject: () => undefined,
                getPackage: (id: string) => (id === ID ? { manifest } : undefined),
                getAllPackages: () => [{ manifest }],
                isPackageDisabled: () => false,
                getArtifactItem: () => undefined,
                applyNavContributions: (a: unknown) => a,
            },
        };
        const protocol = new ObjectStackProtocolImplementation(engine, () => new Map(), 'env_1') as any;
        const labelOf = (type: string, name: string) => table('sys_metadata')
            .filter((r) => r.type === type && r.name === name && r.state === 'active')
            .map((r) => JSON.parse(r.metadata).label);
        return { protocol, manifest, labelOf };
    }

    /** Each commit a second apart, so the commits read an order. */
    let clock = Date.parse('2026-12-20T00:00:00.000Z');
    const tick = () => { clock += 1000; vi.setSystemTime(clock); };
    beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
    afterEach(() => { vi.useRealTimers(); });

    /** One commit into the package: a position and a dashboard, both labelled `label`. */
    async function commit(protocol: any, label: string): Promise<string> {
        tick();
        for (const [type, item] of [
            ['position', { name: 'sales_rep', label }],
            ['dashboard', { name: 'left_board', label, widgets: [] }],
        ] as const) {
            expect(await protocol.saveMetaItem({ type, name: item.name, item, packageId: ID, mode: 'draft' })).toMatchObject({ success: true });
        }
        const published = await protocol.publishPackageDrafts({ packageId: ID });
        expect(published, JSON.stringify(published)).toMatchObject({ success: true });
        return published.commitId;
    }

    it('the dashboard lands in failed[] with the gate\'s code and sentence, unchanged; the position still reverts', async () => {
        const { protocol, manifest, labelOf } = makeProtocol();
        await commit(protocol, 'First');
        const edit = await commit(protocol, 'Second');
        // The package under the id is now the organization customization package.
        manifest.namespace = NS;

        tick();
        const result = await protocol.revertCommit({ commitId: edit, packageId: ID, actor: 'admin' });

        expect(result).toMatchObject({ success: false, revertedCount: 1, failedCount: 1 });
        expect(result.reverted).toEqual([expect.objectContaining({ type: 'position', name: 'sales_rep', action: 'restored' })]);
        expect(result.failed).toEqual([expect.objectContaining({ type: 'dashboard', name: 'left_board', code: 'WRITABLE_PACKAGE_REQUIRED' })]);
        expect(result.failed[0].error).toMatch(
            /^Cannot roll back dashboard 'left_board' into package 'com\.objectstack\.organization-customization'.*Nothing was restored\.$/,
        );
        expect(labelOf('position', 'sales_rep')).toEqual(['First']);
        expect(labelOf('dashboard', 'left_board')).toEqual(['Second']);
    });

    it('[ADR-0146 D3, 2026-12-29] a translation is restored by its keys: one of Users alone comes back, one naming another object does not', async () => {
        const { protocol, manifest, labelOf } = makeProtocol();
        const publish = async (label: string) => {
            tick();
            for (const [name, objects] of [
                ['users_zh_cn', { sys_user: { label } }],
                ['more_zh_cn', { sys_user: { label }, crm_lead: { label } }],
            ] as const) {
                await protocol.saveMetaItem({ type: 'translation', name, item: { name, label, locale: 'zh-CN', objects }, packageId: ID, mode: 'draft' });
            }
            return (await protocol.publishPackageDrafts({ packageId: ID })).commitId;
        };
        await publish('First');
        const edit = await publish('Second');
        manifest.namespace = NS;

        tick();
        const result = await protocol.revertCommit({ commitId: edit, packageId: ID, actor: 'admin' });
        expect(result.reverted).toEqual([expect.objectContaining({ type: 'translation', name: 'users_zh_cn', action: 'restored' })]);
        expect(result.failed).toEqual([expect.objectContaining({ type: 'translation', name: 'more_zh_cn', code: 'WRITABLE_PACKAGE_REQUIRED' })]);
        expect(result.failed[0].error).toMatch(/^Cannot roll back translation 'more_zh_cn' .*`objects\.crm_lead`.*Nothing was restored\.$/);
        expect(labelOf('translation', 'users_zh_cn')).toEqual(['First']);

        const rolled = await protocol.rollbackMetaItem({ type: 'translation', name: 'more_zh_cn', packageId: ID, toVersion: 1 })
            .then(() => 'restored', (e: unknown) => e as any);
        expect({ code: rolled?.code, status: rolled?.status }).toEqual({ code: 'WRITABLE_PACKAGE_REQUIRED', status: 422 });
        expect(labelOf('translation', 'more_zh_cn')).toEqual(['Second']);
    });

    it('CONTROL: while the package under the id is an author\'s, the same revert restores both', async () => {
        const { protocol, labelOf } = makeProtocol();
        await commit(protocol, 'First');
        const edit = await commit(protocol, 'Second');

        tick();
        const result = await protocol.revertCommit({ commitId: edit, packageId: ID, actor: 'admin' });

        expect(result).toMatchObject({ success: true, revertedCount: 2, failed: [] });
        expect(labelOf('position', 'sales_rep')).toEqual(['First']);
        expect(labelOf('dashboard', 'left_board')).toEqual(['First']);
    });
});
