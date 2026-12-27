// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#32183, contract review M1] A name an enabled and a disabled package both
// ship: the dispatcher's bare doors (the plain read, `/layers`, `/published`)
// serve the enabled holder's stack, whichever registered first, and a stored
// row bound to the disabled holder reaches none of them. Driven on a booted
// kernel (the real protocol, metadata service, registry and `sys_metadata`
// store), through `HttpDispatcher.dispatch`.
//
// Contract review M1 (branch head 340f7cbc, measured on a booted kernel): with
// the disabled holder registered first, bare `/layers` served its code layer
// while the plain read served the enabled holder.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { MetadataPlugin } from '@objectstack/metadata';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { resolveThrownHttpError } from '@objectstack/types';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import { RestServer } from '@objectstack/rest';
import { HttpDispatcher } from '../http-dispatcher.js';

const CALLER = { userId: 'u_served_stack', tenantId: 'org_qa', isSystem: true, positions: [], permissions: [], systemPermissions: ['manage_metadata'] };
const ENABLED = 'com.qa.alpha';
const DISABLED = 'com.qa.beta';

interface ManifestDoor {
    register(artifact: unknown, options?: { source?: 'code' | 'marketplace' }): Promise<void> | void;
}

const tag = (id: string) => (id === DISABLED ? 'disabled' : 'enabled');
const packageOf = (id: string) => ({
    id, name: id.split('.').pop(), namespace: id.split('.').pop(), version: '1.0.0', type: 'app',
    objects: [],
    dashboards: ['row_one_dash', 'row_both_dash'].map((name) => ({ name, label: `${tag(id)} code`, widgets: [] })),
    agents: [{ name: 'helper', label: `${tag(id)} code`, role: 'assistant', instructions: `${tag(id)} instructions` }],
});

interface Booted { kernel: ObjectKernel; engine: ObjectQL; root: string }

async function bootKernel(order: readonly string[]): Promise<Booted> {
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    const root = mkdtempSync(join(tmpdir(), 'os-meta-served-stack-'));
    const engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as any, true);
    await kernel.use(new MetadataPlugin({ watch: false, rootDir: root }));
    await kernel.use(new ObjectQLPlugin({ ql: engine }));
    const host: Plugin = {
        name: 'qa.served-stack-host',
        dependencies: ['com.objectstack.engine.objectql'],
        init: async (ctx: PluginContext) => {
            for (const id of order) await ctx.getService<ManifestDoor>('manifest').register(packageOf(id));
        },
    };
    await kernel.use(host);
    await kernel.bootstrap();
    await engine.syncSchemas();
    // A stored row bound to the disabled holder alone, and one bound to each
    // holder: rows bound to the base itself, as an earlier release stored them
    // (this release's save door writes a shipped item into its `.custom` pair),
    // laid straight into the store.
    const layRow = (name: string, packageId: string, label: string) => engine.insert('sys_metadata', {
        type: 'dashboard', name, namespace: 'default', package_id: packageId, scope: 'platform', strategy: 'merge', state: 'active', version: 1,
        metadata: JSON.stringify({ name, label, widgets: [] }),
    }, { context: { isSystem: true } } as any);
    await layRow('row_one_dash', DISABLED, 'disabled row');
    for (const id of order) await layRow('row_both_dash', id, `${tag(id)} row`);
    return { kernel, engine, root };
}

const codeOf = (body: any): unknown => (body?.error && typeof body.error === 'object' ? body.error.code : body?.code);

async function get(kernel: ObjectKernel, path: string, query: Record<string, string> = {}) {
    const dispatcher = new HttpDispatcher(kernel as any, undefined, { enforceProjectMembership: false });
    (dispatcher as any).timedResolveExecutionContext = async () => ({ ...CALLER });
    const raw = new Request(`http://localhost/api/v1${path}`, { method: 'GET' });
    try {
        const out: any = await dispatcher.dispatch('GET', path, {}, query, { request: raw } as any, '/api/v1');
        return { status: out.response?.status as number | undefined, body: out.response?.body };
    } catch (e) {
        const thrown = resolveThrownHttpError(e);
        return { status: thrown.status, body: { error: { code: thrown.code, message: String((e as Error)?.message ?? '') } } };
    }
}

/** The dispatcher's save naming no package (`PUT /api/v1/meta/dashboard/NAME`). */
async function putBare(kernel: ObjectKernel, name: string, label: string) {
    const dispatcher = new HttpDispatcher(kernel as any, undefined, { enforceProjectMembership: false });
    (dispatcher as any).timedResolveExecutionContext = async () => ({ ...CALLER });
    const body = { name, label, widgets: [] };
    const raw = new Request(`http://localhost/api/v1/meta/dashboard/${name}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    try {
        const out: any = await dispatcher.dispatch('PUT', `/meta/dashboard/${name}`, body, {}, { request: raw } as any, '/api/v1');
        return { status: out.response?.status as number | undefined, body: out.response?.body };
    } catch (e) {
        const thrown = resolveThrownHttpError(e);
        return { status: thrown.status, body: { error: { code: thrown.code, message: String((e as Error)?.message ?? '') } } };
    }
}

/** Every active stored row of the dashboard, as `binding:label`, sorted. */
async function activeRowsOf(engine: ObjectQL, name: string): Promise<string[]> {
    const rows = (await engine.find('sys_metadata', { where: { type: 'dashboard', name, state: 'active' }, context: { isSystem: true } } satisfies EngineQueryOptions)) as any[];
    return rows.map((row) => `${row.package_id ?? null}:${JSON.parse(String(row.metadata)).label}`).sort();
}

// [type, name, plain read's label, code layer, overlay layer, /published label]
// [#43337] The metadata service holds neither package's items here (a manifest registration writes
// none to it), so `/published` serves the enabled holder's code layer, as the plain read does.
const SPECIMENS = [
    ['agent', 'helper', 'enabled code', 'enabled code', undefined, 'enabled code'],
    ['dashboard', 'row_one_dash', 'enabled code', 'enabled code', undefined, 'enabled code'],
    ['dashboard', 'row_both_dash', 'enabled row', 'enabled code', 'enabled row', 'enabled row'],
] as const;

describe.each([
    { order: 'disabled first', packages: [DISABLED, ENABLED] },
    { order: 'enabled first', packages: [ENABLED, DISABLED] },
])('[#32183 M1] the dispatcher\'s bare doors, two holders registered $order, one disabled', ({ packages }) => {
    let booted: Booted | undefined;

    beforeAll(async () => {
        booted = await bootKernel(packages);
    }, 120_000);

    afterAll(async () => {
        if (!booted) return;
        if (booted.kernel.getState() === 'running') await booted.kernel.shutdown();
        rmSync(booted.root, { recursive: true, force: true });
    });

    it('CONTROL: enabled, the disabled holder\'s own address serves its code layer and its stored row', async () => {
        const layers = await get(booted!.kernel, '/meta/dashboard/row_one_dash/layers', { package: DISABLED });
        const layered = layers.body?.data ?? layers.body;
        expect([layers.status, layered?.code?.label, layered?.effective?.label], JSON.stringify(layers.body))
            .toEqual([200, 'disabled code', 'disabled row']);
    });

    it('disabled: the plain read, /layers and /published serve the enabled holder\'s stack, never the disabled one\'s', async () => {
        booted!.engine.registry.disablePackage(DISABLED);
        try {
            for (const [type, name, plain, code, overlay, published] of SPECIMENS) {
                const read = await get(booted!.kernel, `/meta/${type}/${name}`);
                expect([read.status, (read.body?.data ?? read.body)?.item?.label, name], JSON.stringify(read.body)).toEqual([200, plain, name]);
                const layers = await get(booted!.kernel, `/meta/${type}/${name}/layers`);
                const layered = layers.body?.data ?? layers.body;
                expect([layers.status, layered?.code?.label, layered?.overlay?.label, layered?.effective?.label, name], JSON.stringify(layers.body))
                    .toEqual([200, code, overlay, overlay ?? code, name]);
                const served = await get(booted!.kernel, `/meta/${type}/${name}/published`);
                expect([served.status, (served.body?.data ?? served.body)?.label, name], JSON.stringify(served.body)).toEqual([200, published, name]);
                for (const answer of [read, layers, served]) expect(JSON.stringify(answer.body ?? null)).not.toMatch(/disabled (code|row|instructions)/);
            }
        } finally {
            booted!.engine.registry.enablePackage(DISABLED);
        }
    });

    it('[#43337] a name whose plain read serves no item is not served from its code layer either: a form filed as a view', async () => {
        const name = 'qa_thing.edit';
        booted!.engine.registry.registerItem('view', {
            name, object: 'qa_thing', viewKind: 'form', label: 'enabled code', config: { type: 'simple', sections: [{ label: 'Main', fields: ['name'] }] },
        } as any, 'name' as never, ENABLED);
        // The premise: the layered read does report the body.
        expect((await booted!.kernel.getService<any>('protocol').getMetaItemLayered({ type: 'view', name }))?.code).toMatchObject({ viewKind: 'form' });
        for (const path of [`/meta/view/${name}`, `/meta/view/${name}/published`]) {
            const answer = await get(booted!.kernel, path);
            expect([path, answer.status, codeOf(answer.body)], JSON.stringify(answer.body)).toEqual([path, 404, 'RESOURCE_NOT_FOUND']);
        }
    });
});

// ---------------------------------------------------------------------------
// [#32354, ADR-0150 D3] The row layer judges a name's holders over the served
// set too. A holder is a registry holder or a package a stored row of the name
// is bound to; when one of them is disabled, the bare doors read at the one
// served holder's address, answer the missing name when none is served, and
// refuse naming only the served holders when two or more are. An exact address
// naming a disabled package is that package's withheld item whether it holds
// the name in the registry or only as a stored row.
//
// Measured on the #32183 head (6655b742, step 0 of #32354): stored rows only,
// rows bound to an enabled and a disabled package, the answer followed save
// order (the disabled row saved first: 404 on the plain read, /layers and
// /published; the enabled row first: its row served, /layers 409 naming the
// disabled package). `?package=DISABLED` of a name an enabled package ships in
// code and the disabled one holds only as a row served the row's body under the
// enabled package's envelope.
// ---------------------------------------------------------------------------

const ROW_E = 'com.qa.row_alpha';
const ROW_F = 'com.qa.row_gamma';
const ROW_D = 'com.qa.row_beta';
const rowTag = (id: string) => (id === ROW_D ? 'disabled' : id === ROW_F ? 'third' : 'enabled');
const rowPackageOf = (id: string) => ({
    id, name: id.split('.').pop(), namespace: id.split('.').pop(), version: '1.0.0', type: 'app', objects: [],
    dashboards: [
        // Case 3: one package ships the name in code, the other holds it only as a stored row.
        ...(id === ROW_E ? [{ name: 'e_ships_dash', label: 'enabled code', widgets: [] }] : []),
        ...(id === ROW_D ? [{ name: 'd_ships_dash', label: 'disabled code', widgets: [] }] : []),
        // Case 2 CONTROL: both ship it.
        ...(id !== ROW_F ? [{ name: 'both_ship_dash', label: `${rowTag(id)} code`, widgets: [] }] : []),
    ],
});

async function bootRowKernel(order: readonly string[], file: string): Promise<Booted> {
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    const root = mkdtempSync(join(tmpdir(), 'os-meta-row-holder-'));
    const engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true }) as any, true);
    await kernel.use(new MetadataPlugin({ watch: false, rootDir: root }));
    await kernel.use(new ObjectQLPlugin({ ql: engine }));
    const host: Plugin = {
        name: 'qa.row-holder-host',
        dependencies: ['com.objectstack.engine.objectql'],
        init: async (ctx: PluginContext) => {
            for (const id of order) await ctx.getService<ManifestDoor>('manifest').register(rowPackageOf(id));
        },
    };
    await kernel.use(host);
    await kernel.bootstrap();
    await engine.syncSchemas();
    return { kernel, engine, root };
}

const layStoredRow = (engine: ObjectQL, name: string, packageId: string | null, label: string) => engine.insert('sys_metadata', {
    type: 'dashboard', name, namespace: 'default', package_id: packageId, scope: 'platform', strategy: 'merge', state: 'active', version: 1,
    metadata: JSON.stringify({ name, label, widgets: [] }),
}, { context: { isSystem: true } } as any);

const unwrap = (body: any) => body?.data ?? body;
const noDisabledTrace = (answers: ReadonlyArray<{ body: unknown }>) => {
    for (const answer of answers) {
        const text = JSON.stringify(answer.body ?? null);
        expect(text).not.toMatch(/disabled (code|row)/);
        expect(text).not.toContain(ROW_D);
    }
};

async function expectServedRow(kernel: ObjectKernel, name: string, label: string, packageId: string) {
    const read = await get(kernel, `/meta/dashboard/${name}`);
    expect([read.status, unwrap(read.body)?.item?.label, unwrap(read.body)?.packageId], JSON.stringify(read.body)).toEqual([200, label, packageId]);
    const layers = await get(kernel, `/meta/dashboard/${name}/layers`);
    expect([layers.status, unwrap(layers.body)?.overlay?.label, unwrap(layers.body)?.effective?.label], JSON.stringify(layers.body))
        .toEqual([200, label, label]);
    const published = await get(kernel, `/meta/dashboard/${name}/published`);
    expect([published.status, unwrap(published.body)?.label], JSON.stringify(published.body)).toEqual([200, label]);
    const exact = await get(kernel, `/meta/dashboard/${name}`, { package: ROW_D });
    expect([exact.status, codeOf(exact.body)], JSON.stringify(exact.body)).toEqual([404, 'RESOURCE_NOT_FOUND']);
    noDisabledTrace([read, layers, published, exact]);
}

describe.each([
    { regOrder: 'disabled first', registered: [ROW_D, ROW_E, ROW_F] },
    { regOrder: 'enabled first', registered: [ROW_E, ROW_F, ROW_D] },
])('[#32354] stored rows judged over the served set, packages registered $regOrder', ({ registered }) => {
    const roots: string[] = [];
    afterAll(() => { for (const dir of roots) rmSync(dir, { recursive: true, force: true }); });
    const freshFile = () => {
        const dir = mkdtempSync(join(tmpdir(), 'os-meta-row-holder-db-'));
        roots.push(dir);
        return join(dir, 'meta.sqlite');
    };
    const down = async (booted: Booted) => {
        if (booted.kernel.getState() === 'running') await booted.kernel.shutdown();
        roots.push(booted.root);
    };

    it.each([
        { saveOrder: 'disabled row saved first', saved: [ROW_D, ROW_E] },
        { saveOrder: 'enabled row saved first', saved: [ROW_E, ROW_D] },
    ])('case 1, $saveOrder: no package ships the name; the plain read, /layers and /published serve the enabled row, before and after a reboot', async ({ saved }) => {
        const file = freshFile();
        let booted = await bootRowKernel(registered, file);
        try {
            for (const id of saved) await layStoredRow(booted.engine, 'rows_only_dash', id, `${rowTag(id)} row`);
            // CONTROL: enabled, the disabled package's own address serves its row.
            const own = await get(booted.kernel, '/meta/dashboard/rows_only_dash', { package: ROW_D });
            expect([own.status, unwrap(own.body)?.item?.label]).toEqual([200, 'disabled row']);
            booted.engine.registry.disablePackage(ROW_D);
            await expectServedRow(booted.kernel, 'rows_only_dash', 'enabled row', ROW_E);
            // Re-enabled: the two rows are two holders again, and /layers refuses naming both.
            booted.engine.registry.enablePackage(ROW_D);
            const layers = await get(booted.kernel, '/meta/dashboard/rows_only_dash/layers');
            expect([layers.status, codeOf(layers.body)]).toEqual([409, 'RESOURCE_CONFLICT']);
            expect(JSON.stringify(layers.body)).toContain(ROW_D);
        } finally {
            await down(booted);
        }
        // After a reboot the registry holds one of the two rows (one bare slot per name).
        booted = await bootRowKernel(registered, file);
        try {
            booted.engine.registry.disablePackage(ROW_D);
            await expectServedRow(booted.kernel, 'rows_only_dash', 'enabled row', ROW_E);
        } finally {
            await down(booted);
        }
    }, 120_000);

    it('case 1, the disabled package ships the name in code and the enabled one holds it only as a stored row: the enabled row is served', async () => {
        const booted = await bootRowKernel(registered, freshFile());
        try {
            await layStoredRow(booted.engine, 'd_ships_dash', ROW_E, 'enabled row');
            booted.engine.registry.disablePackage(ROW_D);
            await expectServedRow(booted.kernel, 'd_ships_dash', 'enabled row', ROW_E);
            const exact = await get(booted.kernel, '/meta/dashboard/d_ships_dash', { package: ROW_E });
            expect([exact.status, unwrap(exact.body)?.item?.label], JSON.stringify(exact.body)).toEqual([200, 'enabled row']);
        } finally {
            await down(booted);
        }
    }, 120_000);

    it('ruling Q2: two served row holders beside a disabled one are refused naming only the served holders, the plain read with details.candidates', async () => {
        const booted = await bootRowKernel(registered, freshFile());
        try {
            for (const id of [ROW_D, ROW_E, ROW_F]) await layStoredRow(booted.engine, 'three_rows_dash', id, `${rowTag(id)} row`);
            booted.engine.registry.disablePackage(ROW_D);
            const read = await get(booted.kernel, '/meta/dashboard/three_rows_dash');
            expect([read.status, codeOf(read.body)], JSON.stringify(read.body)).toEqual([409, 'RESOURCE_CONFLICT']);
            expect([...(read.body?.error?.details?.candidates ?? [])].map((c: any) => c.packageId).sort(), JSON.stringify(read.body))
                .toEqual([ROW_E, ROW_F].sort());
            // [#32622, ADR-0150 D5] The layered door names the same served holders as `details.candidates`.
            const layers = await get(booted.kernel, '/meta/dashboard/three_rows_dash/layers');
            expect([layers.status, codeOf(layers.body)], JSON.stringify(layers.body)).toEqual([409, 'RESOURCE_CONFLICT']);
            expect([...(layers.body?.error?.details?.candidates ?? [])].map((c: any) => c.packageId).sort(), JSON.stringify(layers.body))
                .toEqual([ROW_E, ROW_F].sort());
            // [contract review S3] Bare /published asks the plain read first and answers its refusal.
            const published = await get(booted.kernel, '/meta/dashboard/three_rows_dash/published');
            expect([published.status, codeOf(published.body)], JSON.stringify(published.body)).toEqual([409, 'RESOURCE_CONFLICT']);
            for (const id of [ROW_E, ROW_F]) expect(JSON.stringify(published.body)).toContain(id);
            noDisabledTrace([read, layers, published]);
        } finally {
            await down(booted);
        }
    }, 120_000);

    it('case 3: ?package=DISABLED, where the enabled package ships the name in code and the disabled one holds it only as a stored row, is the withheld 404', async () => {
        const booted = await bootRowKernel(registered, freshFile());
        try {
            await layStoredRow(booted.engine, 'e_ships_dash', ROW_D, 'disabled row');
            // CONTROL: enabled, that address serves the row.
            const own = await get(booted.kernel, '/meta/dashboard/e_ships_dash', { package: ROW_D });
            expect([own.status, unwrap(own.body)?.item?.label]).toEqual([200, 'disabled row']);
            booted.engine.registry.disablePackage(ROW_D);
            const exact = await get(booted.kernel, '/meta/dashboard/e_ships_dash', { package: ROW_D });
            expect([exact.status, codeOf(exact.body)], JSON.stringify(exact.body)).toEqual([404, 'RESOURCE_NOT_FOUND']);
            const bare = await get(booted.kernel, '/meta/dashboard/e_ships_dash');
            expect([bare.status, unwrap(bare.body)?.item?.label]).toEqual([200, 'enabled code']);
            noDisabledTrace([exact, bare]);
        } finally {
            await down(booted);
        }
    }, 120_000);

    it('case 2 CONTROL: the environment\'s package-less row of a name an enabled and a disabled package both ship never makes /layers take the disabled holder\'s code layer', async () => {
        const booted = await bootRowKernel(registered, freshFile());
        try {
            await layStoredRow(booted.engine, 'both_ship_dash', null, 'environment row');
            booted.engine.registry.disablePackage(ROW_D);
            // overlaySlotBinding answers the environment's item only when no package ships the name.
            expect((booted.engine.registry as any).getEnvironmentScopedItem('dashboard', 'both_ship_dash')).toBeUndefined();
            const layers = await get(booted.kernel, '/meta/dashboard/both_ship_dash/layers');
            expect([layers.status, unwrap(layers.body)?.code?.label, unwrap(layers.body)?.effective?.label], JSON.stringify(layers.body))
                .toEqual([200, 'enabled code', 'environment row']);
            noDisabledTrace([layers]);
        } finally {
            await down(booted);
        }
    }, 120_000);
});

// ---------------------------------------------------------------------------
// [#32607, ADR-0150 D3] With NO package disabled, a name two enabled packages
// hold only as stored rows (no package ships it) is refused on every bare door
// naming both, by the row-aware served-holder judgment above, so the answer
// follows no save order; each exact address serves its own row, and one row
// holder is served as before.
//
// Measured on the #32183 head plus #32354's work (step 0 of #32607): the plain
// read and `/published` served one row (the plain read the row saved first,
// `/published` on this dispatcher the same package in every order), while
// `/layers` refused 409 naming both, before and after a reboot. `/layers` keeps
// that refusal, the package-less writes' own (#28337).
// ---------------------------------------------------------------------------

describe.each([
    { regOrder: 'E registered first', registered: [ROW_E, ROW_F] },
    { regOrder: 'F registered first', registered: [ROW_F, ROW_E] },
])('[#32607] two enabled row holders and no shipper, $regOrder', ({ registered }) => {
    const roots: string[] = [];
    afterAll(() => { for (const dir of roots) rmSync(dir, { recursive: true, force: true }); });
    const freshFile = () => {
        const dir = mkdtempSync(join(tmpdir(), 'os-meta-two-rows-db-'));
        roots.push(dir);
        return join(dir, 'meta.sqlite');
    };
    const down = async (booted: Booted) => {
        if (booted.kernel.getState() === 'running') await booted.kernel.shutdown();
        roots.push(booted.root);
    };
    const expectRefusedNamingBoth = async (booted: Booted, name: string) => {
        const read = await get(booted.kernel, `/meta/dashboard/${name}`);
        expect([read.status, codeOf(read.body)], JSON.stringify(read.body)).toEqual([409, 'RESOURCE_CONFLICT']);
        expect([...(read.body?.error?.details?.candidates ?? [])].map((c: any) => c.packageId).sort(), JSON.stringify(read.body))
            .toEqual([ROW_E, ROW_F].sort());
        // `/published` answers the plain read's refusal; `/layers` keeps the package-less writes' own (#28337). Both name both holders and serve no row.
        for (const door of ['layers', 'published']) {
            const answer = await get(booted.kernel, `/meta/dashboard/${name}/${door}`);
            expect([answer.status, codeOf(answer.body), door], JSON.stringify(answer.body)).toEqual([409, 'RESOURCE_CONFLICT', door]);
            for (const id of [ROW_E, ROW_F]) expect(JSON.stringify(answer.body)).toContain(id);
            expect(JSON.stringify(answer.body)).not.toMatch(/(enabled|third) row/);
            // [#32607, A1] The dispatcher's layered chain leaves the plain read's refusal to step 1c too: `/layers`
            // leads with the writes' sentence, `/published` does not.
            const message = String(answer.body?.error?.message ?? '');
            expect([door, message.startsWith('Name the package this layered read is for')], message).toEqual([door, door === 'layers']);
        }
        // The execution face takes the same refusal.
        const protocol: any = booted.kernel.getService('protocol');
        await expect(protocol.getMetaItemForExecution({ type: 'dashboard', name }))
            .rejects.toMatchObject({ code: 'RESOURCE_CONFLICT', httpStatus: 409 });
        // Each exact address serves its own row.
        for (const id of [ROW_E, ROW_F]) {
            const exact = await get(booted.kernel, `/meta/dashboard/${name}`, { package: id });
            expect([exact.status, unwrap(exact.body)?.item?.label], JSON.stringify(exact.body)).toEqual([200, `${rowTag(id)} row`]);
        }
    };

    it.each([
        { saveOrder: 'E saved first', saved: [ROW_E, ROW_F] },
        { saveOrder: 'F saved first', saved: [ROW_F, ROW_E] },
    ])('$saveOrder: the plain read, /layers, /published and the execution face refuse naming both, before and after a reboot', async ({ saved }) => {
        const file = freshFile();
        let booted = await bootRowKernel(registered, file);
        try {
            for (const id of saved) await layStoredRow(booted.engine, 'two_rows_dash', id, `${rowTag(id)} row`);
            await expectRefusedNamingBoth(booted, 'two_rows_dash');
        } finally {
            await down(booted);
        }
        booted = await bootRowKernel(registered, file);
        try {
            await expectRefusedNamingBoth(booted, 'two_rows_dash');
        } finally {
            await down(booted);
        }
    }, 120_000);

    it('CONTROL: one row holder is served on every bare door as before, before and after a reboot', async () => {
        const file = freshFile();
        let booted = await bootRowKernel(registered, file);
        const expectServed = async (b: Booted) => {
            const read = await get(b.kernel, '/meta/dashboard/one_row_dash');
            expect([read.status, unwrap(read.body)?.item?.label, unwrap(read.body)?.packageId], JSON.stringify(read.body)).toEqual([200, 'enabled row', ROW_E]);
            const layers = await get(b.kernel, '/meta/dashboard/one_row_dash/layers');
            expect([layers.status, unwrap(layers.body)?.effective?.label], JSON.stringify(layers.body)).toEqual([200, 'enabled row']);
            const published = await get(b.kernel, '/meta/dashboard/one_row_dash/published');
            expect([published.status, unwrap(published.body)?.label], JSON.stringify(published.body)).toEqual([200, 'enabled row']);
            const executed = await (b.kernel.getService('protocol') as any).getMetaItemForExecution({ type: 'dashboard', name: 'one_row_dash' });
            expect(executed?.item?.label).toBe('enabled row');
        };
        try {
            await layStoredRow(booted.engine, 'one_row_dash', ROW_E, 'enabled row');
            await expectServed(booted);
        } finally {
            await down(booted);
        }
        booted = await bootRowKernel(registered, file);
        try {
            await expectServed(booted);
        } finally {
            await down(booted);
        }
    }, 120_000);

    // [#33210, ADR-0150 D3 red line 2] A package-less row beside the two
    // packages' rows: three rows and no one holder. The bare doors refuse
    // naming both packages in every save order, before and after a reboot,
    // and never serve the package-less row in their place. FROM (`main`
    // 5a755791a9): the plain read, `/published` and the execution face served
    // a row by store order, while `/layers` refused naming both.
    it.each([
        { saveOrder: 'package-less, E, F', saved: [null, ROW_E, ROW_F] },
        { saveOrder: 'F, package-less, E', saved: [ROW_F, null, ROW_E] },
        { saveOrder: 'E, F, package-less', saved: [ROW_E, ROW_F, null] },
    ])('[#33210] saved $saveOrder: a package-less row beside them leaves every bare door refusing naming both, before and after a reboot', async ({ saved }) => {
        const file = freshFile();
        const expectRefused = async (b: Booted) => {
            await expectRefusedNamingBoth(b, 'three_rows_dash');
            for (const door of ['', '/layers', '/published']) {
                const answer = await get(b.kernel, `/meta/dashboard/three_rows_dash${door}`);
                expect(JSON.stringify(answer.body ?? null), door).not.toContain('package-less row');
            }
            // [#34348, ruling 7405866869 (flavor 2 = A)] CONTROL: the save
            // naming no package refuses here too, naming both row holders, and
            // writes nothing, so reads and writes give the same answer. The
            // shipper shape (#34348's describe below) is the one that moved.
            const before = await activeRowsOf(b.engine, 'three_rows_dash');
            const saved = await putBare(b.kernel, 'three_rows_dash', 'edited bare');
            expect([saved.status, codeOf(saved.body)], JSON.stringify(saved.body)).toEqual([409, 'RESOURCE_CONFLICT']);
            for (const id of [ROW_E, ROW_F]) expect(JSON.stringify(saved.body), id).toContain(id);
            expect(await activeRowsOf(b.engine, 'three_rows_dash')).toEqual(before);
            expect(before).toHaveLength(3);
        };
        let booted = await bootRowKernel(registered, file);
        try {
            for (const id of saved) await layStoredRow(booted.engine, 'three_rows_dash', id, id === null ? 'package-less row' : `${rowTag(id)} row`);
            await expectRefused(booted);
        } finally {
            await down(booted);
        }
        booted = await bootRowKernel(registered, file);
        try {
            await expectRefused(booted);
        } finally {
            await down(booted);
        }
    }, 240_000);

    // [#33210] CONTROL: one package's row beside a package-less row has one
    // holder, and every bare door serves that package's row in both save
    // orders, before and after a reboot, as on `main`.
    it.each([
        { saveOrder: 'package-less row first', saved: [null, ROW_E] },
        { saveOrder: 'E\'s row first', saved: [ROW_E, null] },
    ])('[#33210] CONTROL, $saveOrder: one row holder beside a package-less row is served on every bare door as before, before and after a reboot', async ({ saved }) => {
        const file = freshFile();
        const expectServed = async (b: Booted) => {
            const read = await get(b.kernel, '/meta/dashboard/one_holder_dash');
            expect([read.status, unwrap(read.body)?.item?.label, unwrap(read.body)?.packageId], JSON.stringify(read.body)).toEqual([200, 'enabled row', ROW_E]);
            const layers = await get(b.kernel, '/meta/dashboard/one_holder_dash/layers');
            expect([layers.status, unwrap(layers.body)?.effective?.label], JSON.stringify(layers.body)).toEqual([200, 'enabled row']);
            const published = await get(b.kernel, '/meta/dashboard/one_holder_dash/published');
            expect([published.status, unwrap(published.body)?.label], JSON.stringify(published.body)).toEqual([200, 'enabled row']);
            const executed = await (b.kernel.getService('protocol') as any).getMetaItemForExecution({ type: 'dashboard', name: 'one_holder_dash' });
            expect(executed?.item?.label).toBe('enabled row');
        };
        let booted = await bootRowKernel(registered, file);
        try {
            for (const id of saved) await layStoredRow(booted.engine, 'one_holder_dash', id, id === null ? 'package-less row' : 'enabled row');
            await expectServed(booted);
        } finally {
            await down(booted);
        }
        booted = await bootRowKernel(registered, file);
        try {
            await expectServed(booted);
        } finally {
            await down(booted);
        }
    }, 240_000);
});

// ---------------------------------------------------------------------------
// [#34440, ADR-0150 D3] A package-less row beside the rows of a disabled
// holder and of enabled ones: every bare door gives the answer it gives when
// the disabled holder is absent (#33210). Two enabled holders are refused
// naming exactly them, never the disabled one, and the package-less row is
// never served in their place; one enabled holder is served. Every save
// order, both registration orders, before and after a reboot.
//
// Measured on `main` 7213177e (the card's re-measure): with E, F and D rows
// and a package-less row, the plain read and the execution read followed save
// order, `/published` served the package-less row and `/layers` refused 409
// naming E, D and F; with E and D rows and a package-less row, the answer
// followed save order, and the order D, package-less, E answered 404 on every
// bare door. The CONTROL without a package-less row is the ruling-Q2 test
// above (409 naming E and F).
// ---------------------------------------------------------------------------

describe.each([
    { regOrder: 'disabled first', registered: [ROW_D, ROW_E, ROW_F] },
    { regOrder: 'enabled first', registered: [ROW_E, ROW_F, ROW_D] },
])('[#34440] a package-less row beside a disabled holder\'s row, packages registered $regOrder', ({ registered }) => {
    const roots: string[] = [];
    afterAll(() => { for (const dir of roots) rmSync(dir, { recursive: true, force: true }); });
    const freshFile = () => {
        const dir = mkdtempSync(join(tmpdir(), 'os-meta-pl-disabled-db-'));
        roots.push(dir);
        return join(dir, 'meta.sqlite');
    };
    const down = async (booted: Booted) => {
        if (booted.kernel.getState() === 'running') await booted.kernel.shutdown();
        roots.push(booted.root);
    };
    const label = (id: string | null) => (id === null ? 'package-less row' : `${rowTag(id)} row`);
    const noTrace = (answers: ReadonlyArray<{ body: unknown }>, door: string) => {
        noDisabledTrace(answers);
        for (const answer of answers) expect(JSON.stringify(answer.body ?? null), door).not.toContain('package-less row');
    };
    const expectExactAddresses = async (b: Booted, name: string, enabled: readonly string[]) => {
        for (const id of enabled) {
            const exact = await get(b.kernel, `/meta/dashboard/${name}`, { package: id });
            expect([exact.status, unwrap(exact.body)?.item?.label], JSON.stringify(exact.body)).toEqual([200, label(id)]);
        }
        const withheld = await get(b.kernel, `/meta/dashboard/${name}`, { package: ROW_D });
        expect([withheld.status, codeOf(withheld.body)], JSON.stringify(withheld.body)).toEqual([404, 'RESOURCE_NOT_FOUND']);
    };
    const candidatesOf = (body: any) => [...(body?.error?.details?.candidates ?? [])].map((c: any) => c.packageId).sort();

    const expectRefusedNamingEnabled = async (b: Booted, name: string) => {
        const read = await get(b.kernel, `/meta/dashboard/${name}`);
        expect([read.status, codeOf(read.body)], JSON.stringify(read.body)).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(candidatesOf(read.body), JSON.stringify(read.body)).toEqual([ROW_E, ROW_F].sort());
        const layers = await get(b.kernel, `/meta/dashboard/${name}/layers`);
        expect([layers.status, codeOf(layers.body)], JSON.stringify(layers.body)).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(candidatesOf(layers.body), JSON.stringify(layers.body)).toEqual([ROW_E, ROW_F].sort());
        const published = await get(b.kernel, `/meta/dashboard/${name}/published`);
        expect([published.status, codeOf(published.body)], JSON.stringify(published.body)).toEqual([409, 'RESOURCE_CONFLICT']);
        for (const id of [ROW_E, ROW_F]) expect(JSON.stringify(published.body)).toContain(id);
        noTrace([read, layers, published], name);
        const protocol: any = b.kernel.getService('protocol');
        const executed = await protocol.getMetaItemForExecution({ type: 'dashboard', name }).then(
            (answer: unknown) => ({ answer }),
            (error: any) => ({ error: { code: error?.code, httpStatus: error?.httpStatus, candidates: [...(error?.refusal?.candidates ?? [])].map((c: any) => c.packageId).sort() } }),
        );
        expect(executed).toEqual({ error: { code: 'RESOURCE_CONFLICT', httpStatus: 409, candidates: [ROW_E, ROW_F].sort() } });
        await expectExactAddresses(b, name, [ROW_E, ROW_F]);
    };

    const expectServedEnabled = async (b: Booted, name: string) => {
        const read = await get(b.kernel, `/meta/dashboard/${name}`);
        expect([read.status, unwrap(read.body)?.item?.label, unwrap(read.body)?.packageId], JSON.stringify(read.body)).toEqual([200, 'enabled row', ROW_E]);
        const layers = await get(b.kernel, `/meta/dashboard/${name}/layers`);
        expect([layers.status, unwrap(layers.body)?.effective?.label], JSON.stringify(layers.body)).toEqual([200, 'enabled row']);
        const published = await get(b.kernel, `/meta/dashboard/${name}/published`);
        expect([published.status, unwrap(published.body)?.label], JSON.stringify(published.body)).toEqual([200, 'enabled row']);
        noDisabledTrace([read, layers, published]);
        const executed = await (b.kernel.getService('protocol') as any).getMetaItemForExecution({ type: 'dashboard', name });
        expect(executed?.item?.label).toBe('enabled row');
        await expectExactAddresses(b, name, [ROW_E]);
    };

    const run = async (name: string, saved: ReadonlyArray<string | null>, expectAnswer: (b: Booted, name: string) => Promise<void>) => {
        const file = freshFile();
        let booted = await bootRowKernel(registered, file);
        try {
            for (const id of saved) await layStoredRow(booted.engine, name, id, label(id));
            booted.engine.registry.disablePackage(ROW_D);
            await expectAnswer(booted, name);
        } finally {
            await down(booted);
        }
        booted = await bootRowKernel(registered, file);
        try {
            booted.engine.registry.disablePackage(ROW_D);
            await expectAnswer(booted, name);
        } finally {
            await down(booted);
        }
    };

    it.each([
        { saveOrder: 'E, F, D, package-less', saved: [ROW_E, ROW_F, ROW_D, null] },
        { saveOrder: 'package-less, D, F, E', saved: [null, ROW_D, ROW_F, ROW_E] },
        { saveOrder: 'D, package-less, E, F', saved: [ROW_D, null, ROW_E, ROW_F] },
    ])('two enabled holders, saved $saveOrder: every bare door refuses naming exactly E and F, before and after a reboot', async ({ saved }) => {
        await run('pl_two_dash', saved, expectRefusedNamingEnabled);
    }, 240_000);

    it.each([
        { saveOrder: 'E, D, package-less', saved: [ROW_E, ROW_D, null] },
        { saveOrder: 'package-less, E, D', saved: [null, ROW_E, ROW_D] },
        { saveOrder: 'D, package-less, E', saved: [ROW_D, null, ROW_E] },
    ])('one enabled holder, saved $saveOrder: every bare door serves E\'s row and none names D, before and after a reboot', async ({ saved }) => {
        await run('pl_one_dash', saved, expectServedEnabled);
    }, 240_000);
});

// ---------------------------------------------------------------------------
// [#32607 contract review M1, M2, n1] The no-disabled arm judges a name's
// holders at the rows' grain alone, never united with the registry's one bare
// slot. M1: a package's row and its customization pair's undeclared row are
// one holder, whichever was saved (and so hydrated) last; the pair is never
// named. M2: a dependent's added member over a base that holds the name only
// as a stored row is no second holder (#28802); the base's row of another
// member is no second holder there either, so nothing is refused. [#33210 (c)]
// The read naming no package reads the base's address there, as for a base
// that ships the name (404). Both save orders, before and after a reboot. Measured on this
// branch before the fix (1ab9370442): M1 refused 409 naming the base and its
// pair in one save order; M2 refused 409 naming the base and the dependent.
// On `main` 89d7bef033 neither refuses, and both answer as below.
// ---------------------------------------------------------------------------

// A bundled type's non-canonical member carries its `bundle_member` key column, as the save door writes it.
const layRow = (engine: ObjectQL, type: string, name: string, packageId: string, metadata: Record<string, unknown>) => engine.insert('sys_metadata', {
    type, name, namespace: 'default', package_id: packageId, scope: 'platform', strategy: 'merge', state: 'active', version: 1,
    ...(type === 'email_template' && metadata.locale !== 'en-US' ? { bundle_member: metadata.locale } : {}),
    metadata: JSON.stringify({ name, ...metadata }),
}, { context: { isSystem: true } } as any);

async function bootManifests(manifests: readonly Record<string, unknown>[], file: string): Promise<Booted> {
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    const root = mkdtempSync(join(tmpdir(), 'os-meta-row-grain-'));
    const engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true }) as any, true);
    await kernel.use(new MetadataPlugin({ watch: false, rootDir: root }));
    await kernel.use(new ObjectQLPlugin({ ql: engine }));
    const host: Plugin = {
        name: 'qa.row-grain-host',
        dependencies: ['com.objectstack.engine.objectql'],
        init: async (ctx: PluginContext) => {
            for (const manifest of manifests) await ctx.getService<ManifestDoor>('manifest').register(manifest);
        },
    };
    await kernel.use(host);
    await kernel.bootstrap();
    await engine.syncSchemas();
    return { kernel, engine, root };
}

describe('[#32607 M1, M2] the no-disabled arm judges holders at the rows\' grain', () => {
    const roots: string[] = [];
    afterAll(() => { for (const dir of roots) rmSync(dir, { recursive: true, force: true }); });
    const freshFile = () => {
        const dir = mkdtempSync(join(tmpdir(), 'os-meta-row-grain-db-'));
        roots.push(dir);
        return join(dir, 'meta.sqlite');
    };
    const down = async (booted: Booted) => {
        if (booted.kernel.getState() === 'running') await booted.kernel.shutdown();
        roots.push(booted.root);
    };
    const appManifest = (id: string, extra: Record<string, unknown> = {}) => ({
        id, name: id.split('.').pop(), namespace: id.split('.').pop()!.replace(/[^a-z]/g, ''), version: '1.0.0', type: 'app', objects: [], ...extra,
    });

    // M1: X (an id that derives a pair: no underscore) and X's pair, each storing an undeclared row; nobody ships the name.
    const X = 'com.qa.rowpairbase';
    const PAIR = `${X}.custom`;
    it('M1: a package\'s row and its pair\'s undeclared row are one holder in both save orders, before and after a reboot: no door refuses or names the pair', async () => {
        const answers: string[] = [];
        for (const saved of [[X, PAIR], [PAIR, X]]) {
            const file = freshFile();
            const manifests = [appManifest(X), appManifest(PAIR, { dependencies: { [X]: '*' } })];
            let booted = await bootManifests(manifests, file);
            const observe = async (b: Booted, leg: string) => {
                const read = await get(b.kernel, '/meta/dashboard/pair_rows_dash');
                const published = await get(b.kernel, '/meta/dashboard/pair_rows_dash/published');
                const where = `${saved.join(' then ')} saved, ${leg}`;
                expect([read.status, published.status, where], JSON.stringify([read.body, published.body])).toEqual([200, 200, where]);
                for (const answer of [read, published]) expect(JSON.stringify(answer.body ?? null)).not.toContain('RESOURCE_CONFLICT');
                const executed = await (b.kernel.getService('protocol') as any).getMetaItemForExecution({ type: 'dashboard', name: 'pair_rows_dash' });
                answers.push(JSON.stringify([unwrap(read.body)?.item?.label, unwrap(published.body)?.label, executed?.item?.label]));
            };
            try {
                for (const id of saved) await layRow(booted.engine, 'dashboard', 'pair_rows_dash', id, { label: id === X ? 'base row' : 'pair row', widgets: [] });
                await observe(booted, 'before a reboot');
            } finally {
                await down(booted);
            }
            booted = await bootManifests(manifests, file);
            try {
                await observe(booted, 'after a reboot');
            } finally {
                await down(booted);
            }
        }
        // Each save order answers the same before and after a reboot.
        // [#32662 scope note (b)] …and the same row in both save orders: the
        // base's own row, on the plain read, `/published` and the execution
        // face. FROM (`main` d4fbb4dbb6): the plain read served the row saved
        // first, so with the pair's saved first it served the pair's row.
        expect([answers[0] === answers[1], answers[2] === answers[3]], answers.join(' | ')).toEqual([true, true]);
        expect(answers, answers.join(' | ')).toEqual(Array(4).fill(JSON.stringify(['base row', 'base row', 'base row'])));
    }, 240_000);

    // M2 (n1: a bundled type at a member other than the canonical one): base A stores `en-US`, dependent D stores `fr-FR`.
    const A = 'com.qa.mailrowbase';
    const D = 'com.qa.mailrowaddon';
    const template = (locale: string, subject: string) => ({ label: subject, locale, subject, bodyHtml: `<p>${subject}</p>` });
    // [#33210 (c), #28802 R2] …and one answer, whether the base holds the
    // name as a stored row or ships it: the read naming no package at the
    // dependent's added member reads the base's address, which holds no
    // `fr-FR` (404), on the plain read, /layers and the execution face; the
    // dependent's own address serves its row. FROM (`main` 66f6638fa4): with a
    // row-held base all three served the dependent's row (the M2 answer of
    // #32607), while with a shipped base all three answered 404.
    it.each([
        { order: 'row-held base, A saved first', ships: false, saved: [A, D] },
        { order: 'row-held base, D saved first', ships: false, saved: [D, A] },
        { order: 'shipped base (CONTROL)', ships: true, saved: [D] },
    ])('M2, $order: the dependent\'s added `fr-FR` answers 404 on the plain read, /layers and the execution face naming no package, and is served at its own address, before and after a reboot', async ({ ships, saved }) => {
        const file = freshFile();
        const manifests = [
            appManifest(A, ships ? { emailTemplates: [{ name: 'rowmail', ...template('en-US', 'base en') }] } : {}),
            appManifest(D, { dependencies: { [A]: '*' } }),
        ];
        let booted = await bootManifests(manifests, file);
        const observe = async (b: Booted) => {
            const read = await get(b.kernel, '/meta/email_template/rowmail', { member: 'fr-FR' });
            expect([read.status, codeOf(read.body)], JSON.stringify(read.body)).toEqual([404, 'RESOURCE_NOT_FOUND']);
            const layers = await get(b.kernel, '/meta/email_template/rowmail/layers', { member: 'fr-FR' });
            expect([layers.status, codeOf(layers.body)], JSON.stringify(layers.body)).toEqual([404, 'RESOURCE_NOT_FOUND']);
            for (const answer of [read, layers]) expect(JSON.stringify(answer.body ?? null)).not.toContain('addon fr');
            // `/published` takes no member selector (400 VALIDATION_ERROR): it reads the canonical member only.
            const executed = await (b.kernel.getService('protocol') as any).getMetaItemForExecution({ type: 'email_template', name: 'rowmail', member: 'fr-FR' });
            expect(executed?.item ?? null, JSON.stringify(executed ?? null)).toBeNull();
            // The dependent's own address serves its row.
            const own = await get(b.kernel, '/meta/email_template/rowmail', { member: 'fr-FR', package: D });
            expect([own.status, unwrap(own.body)?.item?.subject, unwrap(own.body)?.packageId], JSON.stringify(own.body)).toEqual([200, 'addon fr', D]);
            // CONTROL: the base's own `en-US` stays the base's.
            const en = await get(b.kernel, '/meta/email_template/rowmail', { member: 'en-US' });
            expect([en.status, unwrap(en.body)?.item?.subject], JSON.stringify(en.body)).toEqual([200, 'base en']);
        };
        try {
            for (const id of saved) {
                await layRow(booted.engine, 'email_template', 'rowmail', id, id === A ? template('en-US', 'base en') : template('fr-FR', 'addon fr'));
            }
            await observe(booted);
        } finally {
            await down(booted);
        }
        booted = await bootManifests(manifests, file);
        try {
            await observe(booted);
        } finally {
            await down(booted);
        }
    }, 240_000);

    // [#33210 contract review M1] Two dependents, each adding a member of its
    // own (D1 `fr-FR`, D2 `de-DE`) over A's `en-US`: each dependent is judged
    // against its own closure, so A is the base at both members and each
    // answers 404 naming no package, as with a shipped base. FROM (head
    // b959edb979, `bases.length === 1`): the read at `fr-FR` found A and D2
    // with no row there and served D1's row (200), and likewise at `de-DE`.
    const D1 = 'com.qa.mailrowfr';
    const D2 = 'com.qa.mailrowde';
    const ADDED: Record<string, { locale: string; subject: string }> = {
        [D1]: { locale: 'fr-FR', subject: 'addon fr' },
        [D2]: { locale: 'de-DE', subject: 'addon de' },
    };
    it.each([
        { order: 'row-held base, registered and saved A, D1, D2', ships: false, registered: [A, D1, D2] },
        { order: 'row-held base, registered and saved D2, D1, A', ships: false, registered: [D2, D1, A] },
        { order: 'shipped base (CONTROL), registered A, D1, D2', ships: true, registered: [A, D1, D2] },
        { order: 'shipped base (CONTROL), registered D2, D1, A', ships: true, registered: [D2, D1, A] },
    ])('M1 two dependents, $order: each dependent\'s added member answers 404 naming no package and is served at its own address, before and after a reboot', async ({ ships, registered }) => {
        const file = freshFile();
        const manifestOf = (id: string) => (id === A
            ? appManifest(A, ships ? { emailTemplates: [{ name: 'twomail', ...template('en-US', 'base en') }] } : {})
            : appManifest(id, { dependencies: { [A]: '*' } }));
        const manifests = registered.map(manifestOf);
        let booted = await bootManifests(manifests, file);
        const observe = async (b: Booted, leg: string) => {
            for (const id of [D1, D2]) {
                const { locale, subject } = ADDED[id];
                const where = `${locale}, ${leg}`;
                const read = await get(b.kernel, '/meta/email_template/twomail', { member: locale });
                const layers = await get(b.kernel, '/meta/email_template/twomail/layers', { member: locale });
                const executed = await (b.kernel.getService('protocol') as any).getMetaItemForExecution({ type: 'email_template', name: 'twomail', member: locale });
                expect([where, read.status, codeOf(read.body), layers.status, codeOf(layers.body), executed?.item ?? null], JSON.stringify([read.body, layers.body]))
                    .toEqual([where, 404, 'RESOURCE_NOT_FOUND', 404, 'RESOURCE_NOT_FOUND', null]);
                const own = await get(b.kernel, '/meta/email_template/twomail', { member: locale, package: id });
                expect([where, own.status, unwrap(own.body)?.item?.subject, unwrap(own.body)?.packageId], JSON.stringify(own.body)).toEqual([where, 200, subject, id]);
            }
            // CONTROL: the base's own `en-US` stays the base's.
            const en = await get(b.kernel, '/meta/email_template/twomail', { member: 'en-US' });
            expect([leg, en.status, unwrap(en.body)?.item?.subject], JSON.stringify(en.body)).toEqual([leg, 200, 'base en']);
        };
        try {
            for (const id of registered) {
                if (id === A && ships) continue;
                await layRow(booted.engine, 'email_template', 'twomail', id, id === A ? template('en-US', 'base en') : template(ADDED[id].locale, ADDED[id].subject));
            }
            await observe(booted, 'before a reboot');
        } finally {
            await down(booted);
        }
        booted = await bootManifests(manifests, file);
        try {
            await observe(booted, 'after a reboot');
        } finally {
            await down(booted);
        }
    }, 240_000);

    // [#33210 contract review S2] A dependent that also stores a member the
    // base stores (D's `en-US` and `fr-FR` over A's `en-US`) is still an
    // addition: the registry counts a clash only at a member shipped in code
    // (#33127), and no package ships this name. So the read naming no package
    // at D's `fr-FR` takes A's address (404), as with a shipped base. FROM
    // (head 2b9293e63a, any shared member a clash): two bases, and the read at
    // `fr-FR` served D's row (200).
    it.each([
        { order: 'row-held base, registered and saved A, D', ships: false, registered: [A, D] },
        { order: 'row-held base, registered and saved D, A', ships: false, registered: [D, A] },
        { order: 'shipped base (CONTROL), registered A, D', ships: true, registered: [A, D] },
        { order: 'shipped base (CONTROL), registered D, A', ships: true, registered: [D, A] },
    ])('S2, $order: a dependent storing the base\'s member as well as its own is an addition, and its own member answers 404 naming no package, before and after a reboot', async ({ ships, registered }) => {
        const file = freshFile();
        const manifestOf = (id: string) => (id === A
            ? appManifest(A, ships ? { emailTemplates: [{ name: 'sharedmail', ...template('en-US', 'base en') }] } : {})
            : appManifest(D, { dependencies: { [A]: '*' } }));
        const manifests = registered.map(manifestOf);
        let booted = await bootManifests(manifests, file);
        const observe = async (b: Booted, leg: string) => {
            const read = await get(b.kernel, '/meta/email_template/sharedmail', { member: 'fr-FR' });
            const layers = await get(b.kernel, '/meta/email_template/sharedmail/layers', { member: 'fr-FR' });
            const executed = await (b.kernel.getService('protocol') as any).getMetaItemForExecution({ type: 'email_template', name: 'sharedmail', member: 'fr-FR' });
            expect([leg, read.status, codeOf(read.body), layers.status, codeOf(layers.body), executed?.item ?? null], JSON.stringify([read.body, layers.body]))
                .toEqual([leg, 404, 'RESOURCE_NOT_FOUND', 404, 'RESOURCE_NOT_FOUND', null]);
            const own = await get(b.kernel, '/meta/email_template/sharedmail', { member: 'fr-FR', package: D });
            expect([leg, own.status, unwrap(own.body)?.item?.subject, unwrap(own.body)?.packageId], JSON.stringify(own.body)).toEqual([leg, 200, 'addon fr', D]);
            // [#34441 cell 2, L1 R1] The doors naming no member address the
            // canonical member `en-US` too, so they take the same arm: the plain
            // read, `/layers`, `/published` and the execution read serve A's
            // `en-US`, as a shipped base's own member is served. FROM (`main`
            // 31096af83d, measured with the arm ablated, both orders, before and
            // after a reboot): over a row-held base each refused 409
            // RESOURCE_CONFLICT (the execution read threw
            // PackageScopedNameRefusedError). The overlay layer and `/published`
            // differ by holding, not by this change: over a row-held base A's
            // own row is the overlay; over a shipped base A holds no row and the
            // #28409 orphan arm reports D's row as the overlay its code shadows
            // (unchanged).
            const at = (r: { status?: number; body: unknown }, pick: (u: any) => unknown) => [r.status, r.status === 200 ? pick(unwrap(r.body)) : codeOf(r.body)];
            const bare = {
                read: at(await get(b.kernel, '/meta/email_template/sharedmail'), (u) => [u?.item?.subject, u?.packageId ?? null]),
                layers: at(await get(b.kernel, '/meta/email_template/sharedmail/layers'), (u) => [u?.effective?.subject, u?.overlay?.subject ?? null]),
                published: at(await get(b.kernel, '/meta/email_template/sharedmail/published'), (u) => u?.subject),
                executed: await (b.kernel.getService('protocol') as any).getMetaItemForExecution({ type: 'email_template', name: 'sharedmail' })
                    .then((r: any) => r?.item?.subject ?? null, (e: any) => ['threw', e?.name, e?.code ?? null]),
            };
            const overlay = ships ? 'addon en' : 'base en';
            expect({ leg, ...bare }).toEqual({
                leg, read: [200, ['base en', A]], layers: [200, ['base en', overlay]], published: [200, overlay], executed: 'base en',
            });
            // [#34441 cell 2] The shared member `en-US`, naming no package, is
            // the base's, however A holds the name: D's row of it is a bundle
            // addition, never a second holder, so the plain read, /layers and
            // the execution face serve A's row, as a shipped base serves its
            // own. FROM (`main` 31096af83d): over a row-held base A's and D's
            // rows of it were two holders, refused 409 naming both.
            const shared = await get(b.kernel, '/meta/email_template/sharedmail', { member: 'en-US' });
            const sharedLayers = await get(b.kernel, '/meta/email_template/sharedmail/layers', { member: 'en-US' });
            const sharedExecuted = await (b.kernel.getService('protocol') as any).getMetaItemForExecution({ type: 'email_template', name: 'sharedmail', member: 'en-US' });
            expect([leg, shared.status, unwrap(shared.body)?.item?.subject, unwrap(shared.body)?.packageId,
                sharedLayers.status, unwrap(sharedLayers.body)?.effective?.subject, sharedExecuted?.item?.subject],
            JSON.stringify([shared.body, sharedLayers.body]))
                .toEqual([leg, 200, 'base en', A, 200, 'base en', 'base en']);
            // D's own address still serves D's row of it.
            const sharedOwn = await get(b.kernel, '/meta/email_template/sharedmail', { member: 'en-US', package: D });
            expect([leg, sharedOwn.status, unwrap(sharedOwn.body)?.item?.subject], JSON.stringify(sharedOwn.body)).toEqual([leg, 200, 'addon en']);
        };
        try {
            for (const id of registered) {
                if (id === A) {
                    if (!ships) await layRow(booted.engine, 'email_template', 'sharedmail', A, template('en-US', 'base en'));
                    continue;
                }
                await layRow(booted.engine, 'email_template', 'sharedmail', D, template('en-US', 'addon en'));
                await layRow(booted.engine, 'email_template', 'sharedmail', D, template('fr-FR', 'addon fr'));
            }
            await observe(booted, 'before a reboot');
        } finally {
            await down(booted);
        }
        booted = await bootManifests(manifests, file);
        try {
            await observe(booted, 'after a reboot');
        } finally {
            await down(booted);
        }
    }, 240_000);

    // [#34441 contract review M1] A type with no members has no bundle
    // additions: the registry names every package holding the name a holder
    // (`packageScopedHoldersOf` with no discriminator), whatever their
    // dependencies. So base A and dependent D (which declares A) each storing
    // a row of a `dashboard` no package ships stay two holders, and every door
    // naming no package refuses naming both (#32607), in both registration
    // orders, before and after a reboot; each exact address serves its own
    // row. FROM (head 1aff827bd5, the cell-2 arm unguarded for such a type):
    // the plain read, `/layers`, `/published` and the execution read served A's.
    it.each([
        { order: 'registered and saved A, D', registered: [A, D] },
        { order: 'registered and saved D, A', registered: [D, A] },
    ])('M1 guard, $order: a non-bundled name a base and its dependent both store is refused naming both on every door naming no package, before and after a reboot', async ({ registered }) => {
        const file = freshFile();
        const manifests = registered.map((id) => (id === A ? appManifest(A) : appManifest(D, { dependencies: { [A]: '*' } })));
        let booted = await bootManifests(manifests, file);
        const observe = async (b: Booted, leg: string) => {
            const refusal = (r: { status?: number; body: any }) => [r.status, codeOf(r.body),
                [...(r.body?.error?.details?.candidates ?? [])].map((c: any) => c.packageId).sort()];
            const bare = {
                read: refusal(await get(b.kernel, '/meta/dashboard/basedep_dash')),
                layers: refusal(await get(b.kernel, '/meta/dashboard/basedep_dash/layers')),
                published: refusal(await get(b.kernel, '/meta/dashboard/basedep_dash/published')),
                executed: await (b.kernel.getService('protocol') as any).getMetaItemForExecution({ type: 'dashboard', name: 'basedep_dash' })
                    .then((r: any) => ['served', r?.item?.label ?? null], (e: any) => ['threw', e?.code ?? null, e?.httpStatus ?? null]),
            };
            const both = [A, D].sort();
            expect({ leg, ...bare }).toEqual({
                leg, read: [409, 'RESOURCE_CONFLICT', both], layers: [409, 'RESOURCE_CONFLICT', both],
                published: [409, 'RESOURCE_CONFLICT', both], executed: ['threw', 'RESOURCE_CONFLICT', 409],
            });
            for (const id of [A, D]) {
                const own = await get(b.kernel, '/meta/dashboard/basedep_dash', { package: id });
                expect([leg, id, own.status, unwrap(own.body)?.item?.label], JSON.stringify(own.body)).toEqual([leg, id, 200, id === A ? 'base row' : 'addon row']);
            }
        };
        try {
            for (const id of registered) await layRow(booted.engine, 'dashboard', 'basedep_dash', id, { label: id === A ? 'base row' : 'addon row', widgets: [] });
            await observe(booted, 'before a reboot');
        } finally {
            await down(booted);
        }
        booted = await bootManifests(manifests, file);
        try {
            await observe(booted, 'after a reboot');
        } finally {
            await down(booted);
        }
    }, 240_000);

    // [#33210 contract review S1] The canonical-member mirror is left as it
    // was: a dependent's row of the CANONICAL member (`en-US`) over a base that
    // holds the name only as a stored row of another member (`fr-FR`). The
    // read naming no member addresses the canonical member, and the arm moves
    // only a named non-canonical member, so every door serves the dependent's
    // row as on `main`, in both save orders, before and after a reboot. FROM
    // (head b959edb979, arm unguarded): the read naming no member, `/published`,
    // `/layers` and the execution face answered 404 before a reboot, and the
    // plain read and the execution face served A's `fr-FR` after it. The
    // shipped mirror is pinned below (cell 1).
    it.each([
        { order: 'A saved first', saved: [A, D] },
        { order: 'D saved first', saved: [D, A] },
    ])('S1, $order: a dependent\'s canonical member over a row-held base of another member is served on every door naming no package, before and after a reboot', async ({ saved }) => {
        const file = freshFile();
        const manifests = [appManifest(A), appManifest(D, { dependencies: { [A]: '*' } })];
        let booted = await bootManifests(manifests, file);
        const observe = async (b: Booted, leg: string) => {
            const read = await get(b.kernel, '/meta/email_template/canmail');
            const named = await get(b.kernel, '/meta/email_template/canmail', { member: 'en-US' });
            const layers = await get(b.kernel, '/meta/email_template/canmail/layers');
            const published = await get(b.kernel, '/meta/email_template/canmail/published');
            const executed = await (b.kernel.getService('protocol') as any).getMetaItemForExecution({ type: 'email_template', name: 'canmail' });
            expect([leg, read.status, unwrap(read.body)?.item?.subject, named.status, unwrap(named.body)?.item?.subject,
                layers.status, unwrap(layers.body)?.effective?.subject, published.status, unwrap(published.body)?.subject, executed?.item?.subject],
            JSON.stringify([read.body, named.body, layers.body, published.body]))
                .toEqual([leg, 200, 'addon en', 200, 'addon en', 200, 'addon en', 200, 'addon en', 'addon en']);
            // CONTROL: the base's own `fr-FR` stays the base's.
            const fr = await get(b.kernel, '/meta/email_template/canmail', { member: 'fr-FR' });
            expect([leg, fr.status, unwrap(fr.body)?.item?.subject], JSON.stringify(fr.body)).toEqual([leg, 200, 'base fr']);
        };
        try {
            for (const id of saved) await layRow(booted.engine, 'email_template', 'canmail', id, id === A ? template('fr-FR', 'base fr') : template('en-US', 'addon en'));
            await observe(booted, 'before a reboot');
        } finally {
            await down(booted);
        }
        booted = await bootManifests(manifests, file);
        try {
            await observe(booted, 'after a reboot');
        } finally {
            await down(booted);
        }
    }, 240_000);

    // [#34441 cell 1, #28802 R2] A dependent's canonical member over a base
    // that SHIPS only another member (A ships `fr-FR`, D stores `en-US`) moves
    // no door naming no package: each answers what it answers with no D row
    // (the CONTROL), in both registration orders, before and after a restart.
    // The dependent's row is an addition, served only at its own address.
    // FROM (`main` 31096af83d): `/published` served D's row before a restart
    // (the layered read reported it as an orphan of A's name, though A ships
    // no `en-US`), and `/layers` naming no member answered 404 after it (the
    // hydrated row took the bare slot the code layer read A's `fr-FR` from).
    it.each([
        { order: 'registered A, D', registered: [A, D] },
        { order: 'registered D, A', registered: [D, A] },
    ])('cell 1, $order: a dependent\'s canonical row over a base shipping only another member answers every door naming no package as with no such row, before and after a restart', async ({ registered }) => {
        const file = freshFile();
        const manifests = registered.map((id) => (id === A
            ? appManifest(A, { emailTemplates: [{ name: 'shipfrmail', ...template('fr-FR', 'base fr') }] })
            : appManifest(D, { dependencies: { [A]: '*' } })));
        let booted = await bootManifests(manifests, file);
        const answers = async (b: Booted) => {
            const at = (r: { status?: number; body: unknown }, pick: (u: any) => unknown) => [r.status, r.status === 200 ? pick(unwrap(r.body)) : codeOf(r.body)];
            const protocol = b.kernel.getService('protocol') as any;
            return {
                read: at(await get(b.kernel, '/meta/email_template/shipfrmail'), (u) => u?.item?.subject),
                named: at(await get(b.kernel, '/meta/email_template/shipfrmail', { member: 'en-US' }), (u) => u?.item?.subject),
                layers: at(await get(b.kernel, '/meta/email_template/shipfrmail/layers'), (u) => [u?.effective?.subject, u?.overlay?.subject ?? null]),
                layersNamed: at(await get(b.kernel, '/meta/email_template/shipfrmail/layers', { member: 'en-US' }), (u) => u?.effective?.subject),
                published: at(await get(b.kernel, '/meta/email_template/shipfrmail/published'), (u) => u?.subject),
                executed: (await protocol.getMetaItemForExecution({ type: 'email_template', name: 'shipfrmail' }))?.item?.subject ?? null,
                executedNamed: (await protocol.getMetaItemForExecution({ type: 'email_template', name: 'shipfrmail', member: 'en-US' }))?.item?.subject ?? null,
            };
        };
        // The CONTROL, read on this boot before D's row is stored. [#34682]
        // Naming no member is naming `en-US`, which A does not ship: every
        // door answers as `?member=en-US` does. FROM (`main` d947a93cf8): the
        // plain read and `/layers` served A's `fr-FR` (200) and the execution
        // read returned it.
        const control = {
            read: [404, 'RESOURCE_NOT_FOUND'], named: [404, 'RESOURCE_NOT_FOUND'], layers: [404, 'RESOURCE_NOT_FOUND'], layersNamed: [404, 'RESOURCE_NOT_FOUND'],
            published: [404, 'RESOURCE_NOT_FOUND'], executed: null, executedNamed: null,
        };
        const own = async (b: Booted, leg: string) => {
            const r = await get(b.kernel, '/meta/email_template/shipfrmail', { member: 'en-US', package: D });
            expect([leg, r.status, unwrap(r.body)?.item?.subject], JSON.stringify(r.body)).toEqual([leg, 200, 'addon en']);
        };
        try {
            expect({ leg: 'no D row', ...(await answers(booted)) }).toEqual({ leg: 'no D row', ...control });
            await layRow(booted.engine, 'email_template', 'shipfrmail', D, template('en-US', 'addon en'));
            expect({ leg: 'before a restart', ...(await answers(booted)) }).toEqual({ leg: 'before a restart', ...control });
            await own(booted, 'before a restart');
        } finally {
            await down(booted);
        }
        booted = await bootManifests(manifests, file);
        try {
            expect({ leg: 'after a restart', ...(await answers(booted)) }).toEqual({ leg: 'after a restart', ...control });
            await own(booted, 'after a restart');
        } finally {
            await down(booted);
        }
    }, 240_000);
});

// ---------------------------------------------------------------------------
// [#33127, #32662, ADR-0150 D3/D4] Each exact address serves its own stored
// row, in every save order, before and after a reboot. The registry kept ONE
// bare slot per name for a stored row bound to a package, so the row hydrated
// last took it. Measured on `main` d4fbb4dbb6 through these doors:
// - #33127, both packages ship a `tool` and each stores its own row: after a
//   reboot `?package=` answered its own row only for the holder whose row
//   hydrated last; the other answered its shipped item.
// - #32662, two packages hold a name only as stored rows: `?package=<id>.custom`
//   (each one's customization pair address) answered 404 for both before a
//   reboot; after it, 200 for the row hydrated last and 409 naming one side
//   for the other.
// - #32662 scope note (b), a package's row beside its own pair's undeclared
//   row: the plain read served the pair's row when it was saved first, while
//   `/published` served the package's own row.
// Throughout, the read naming no package of a two-holder name refuses 409
// naming both (#32607): unchanged.
// ---------------------------------------------------------------------------
describe('[#33127, #32662] each exact address serves its own stored row, before and after a reboot', () => {
    const roots: string[] = [];
    afterAll(() => { for (const dir of roots) rmSync(dir, { recursive: true, force: true }); });
    const freshFile = () => {
        const dir = mkdtempSync(join(tmpdir(), 'os-meta-own-slot-db-'));
        roots.push(dir);
        return join(dir, 'meta.sqlite');
    };
    const down = async (booted: Booted) => {
        if (booted.kernel.getState() === 'running') await booted.kernel.shutdown();
        roots.push(booted.root);
    };
    const short = (id: string) => id.split('.').pop()!;
    const P = 'com.qa.ownslotalpha';
    const Q = 'com.qa.ownslotbeta';
    const bodyOf = (type: string, label: string): Record<string, unknown> =>
        type === 'tool' ? { label, description: label, parameters: { type: 'object', properties: {} } } : { label, widgets: [] };
    const manifestOf = (id: string, ships: readonly string[] = []) => ({
        id, name: short(id), namespace: short(id), version: '1.0.0', type: 'app', objects: [],
        ...(ships.includes('tool') ? { tools: [{ name: 'shared_tool', ...bodyOf('tool', `shipped-${short(id)}`) }] } : {}),
    });
    /** `200 <label>`, or `<status> <code> [<candidates>]`. */
    async function answer(kernel: ObjectKernel, type: string, name: string, query: Record<string, string> = {}, door = '') {
        const r = await get(kernel, `/meta/${type}/${name}${door}`, query);
        const body = unwrap(r.body);
        if (r.status === 200) return `200 ${body?.item?.label ?? body?.label}`;
        const candidates = r.body?.error?.details?.candidates?.map((c: any) => short(String(c.packageId ?? c.kind)));
        return `${r.status} ${codeOf(r.body)}${candidates ? ` [${candidates.join(',')}]` : ''}`;
    }
    /** Boot `manifests` over a fresh file, lay `rows`, observe; reboot over the same file, observe again. */
    async function bothLegs(manifests: readonly Record<string, unknown>[], lay: (engine: ObjectQL) => Promise<void>, observe: (kernel: ObjectKernel) => Promise<unknown>) {
        const file = freshFile();
        let booted = await bootManifests(manifests, file);
        let before: unknown;
        try {
            await lay(booted.engine);
            before = await observe(booted.kernel);
        } finally {
            await down(booted);
        }
        booted = await bootManifests(manifests, file);
        try {
            return { before, after: await observe(booted.kernel) };
        } finally {
            await down(booted);
        }
    }

    for (const rowOrder of [[P, Q], [Q, P]] as const) {
        it(`#33127 tool, both packages ship it, ${short(rowOrder[0])}'s row stored first: after a reboot each \`?package=\` serves its own row, and the bare read refuses naming both`, async () => {
            const { after } = await bothLegs([manifestOf(P, ['tool']), manifestOf(Q, ['tool'])],
                async (engine) => { for (const id of rowOrder) await layRow(engine, 'tool', 'shared_tool', id, bodyOf('tool', `row-${short(id)}`)); },
                async (kernel) => [
                    await answer(kernel, 'tool', 'shared_tool', { package: P }),
                    await answer(kernel, 'tool', 'shared_tool', { package: Q }),
                    await answer(kernel, 'tool', 'shared_tool'),
                ]);
            // FROM (main): the holder whose row hydrated first answered `shipped-<it>`.
            expect(after).toEqual(['200 row-ownslotalpha', '200 row-ownslotbeta', `409 RESOURCE_CONFLICT [${short(P)},${short(Q)}]`]);
        }, 120_000);
    }

    it('CONTROL — #33127 tool, one package ships it and stores its row: `?package=` and the bare read serve the row after a reboot, as before', async () => {
        const { after } = await bothLegs([manifestOf(P, ['tool']), manifestOf(Q)],
            async (engine) => { await layRow(engine, 'tool', 'shared_tool', P, bodyOf('tool', 'row-ownslotalpha')); },
            async (kernel) => [await answer(kernel, 'tool', 'shared_tool', { package: P }), await answer(kernel, 'tool', 'shared_tool')]);
        expect(after).toEqual(['200 row-ownslotalpha', '200 row-ownslotalpha']);
    }, 120_000);

    for (const type of ['dashboard', 'tool']) {
        for (const saved of [[P, Q], [Q, P]] as const) {
            it(`#32662 ${type}, two packages hold the name only as stored rows, ${short(saved[0])} saved first: each pair address serves its base's row before and after a reboot; the bare read refuses naming both`, async () => {
                const legs = await bothLegs([manifestOf(P), manifestOf(Q)],
                    async (engine) => { for (const id of saved) await layRow(engine, type, 'pair_addr', id, bodyOf(type, `row-${short(id)}`)); },
                    async (kernel) => [
                        await answer(kernel, type, 'pair_addr', { package: `${P}.custom` }),
                        await answer(kernel, type, 'pair_addr', { package: `${Q}.custom` }),
                        await answer(kernel, type, 'pair_addr', { package: P }),
                        await answer(kernel, type, 'pair_addr', { package: Q }),
                        await answer(kernel, type, 'pair_addr'),
                    ]);
                // FROM (main): before a reboot both pair addresses 404; after
                // it, 200 for the row hydrated last and 409 for the other.
                const own = ['200 row-ownslotalpha', '200 row-ownslotbeta', '200 row-ownslotalpha', '200 row-ownslotbeta', `409 RESOURCE_CONFLICT [${short(P)},${short(Q)}]`];
                expect(legs).toEqual({ before: own, after: own });
            }, 120_000);
        }

        for (const saved of [[P, `${P}.custom`], [`${P}.custom`, P]] as const) {
            it(`#32662 (b) ${type}, a package's row and its pair's undeclared row, ${saved[0] === P ? 'the package' : 'the pair'} saved first: the plain read and /published serve the package's own row, before and after a reboot`, async () => {
                const legs = await bothLegs([manifestOf(P), manifestOf(Q)],
                    async (engine) => { for (const id of saved) await layRow(engine, type, 'own_pair', id, bodyOf(type, id === P ? 'row-own' : 'row-pair')); },
                    async (kernel) => [
                        await answer(kernel, type, 'own_pair'),
                        await answer(kernel, type, 'own_pair', {}, '/published'),
                        await answer(kernel, type, 'own_pair', { package: P }),
                    ]);
                // FROM (main): with the pair saved first, the plain read served `row-pair`.
                expect(legs).toEqual({ before: ['200 row-own', '200 row-own', '200 row-own'], after: ['200 row-own', '200 row-own', '200 row-own'] });
            }, 120_000);
        }
    }
});

// ---------------------------------------------------------------------------
// [#32605, epic ruling 6781691009, ADR-0150 D3/D4/D5] The bare SAVE of a name
// an enabled package E and a disabled package D both hold writes where the
// bare read serves it: E's row. It never writes a package-unbound row, never
// edits D's row (byte-unchanged), and a row of each is E's update, not a 409.
// Once D is enabled again, the bare read and the bare save both answer 409
// naming both. Both transports (the runtime dispatcher and `RestServer`), both
// registration orders; the holders ship the name in code, hold it only as
// stored rows of authored packages, or one of each.
//
// Measured on main 1e65a389 (step 0 of #32605): over no stored row the save
// wrote a package-unbound row; over D's row alone it updated D's row while the
// read kept serving E's code item; over a row of each it refused 409 naming D.
// ---------------------------------------------------------------------------

describe('[#32605] the bare save of a name an enabled and a disabled package hold writes the served holder\'s row', () => {
    const CODE_E = 'com.qa.save_alpha';
    const CODE_D = 'com.qa.save_beta';
    const AUTH_E = 'com.qa.save_authored_alpha';
    const AUTH_D = 'com.qa.save_authored_beta';
    const AUTH_F = 'com.qa.save_authored_gamma';
    const BOTH_SHIP = ['ship_none_dash', 'ship_drow_dash', 'ship_de_dash', 'ship_ed_dash'];
    const E_SHIPS = ['e_only_dash', 'e_authored_drow_dash', 'e_draft_drow_dash', 'e_stored_draft_drow_dash', 'e_unbound_drow_dash', 'e_two_authored_dash'];
    // [#33955] Names two ENABLED packages ship (neither disabled), and [#34144] names only D ships.
    const TWO_SHIP = ['two_none_dash', 'two_erow_dash', 'two_drow_dash', 'two_rows_dash', 'two_unbound_dash', 'two_draft_dash', 'two_del_dash', 'two_norow_dash',
        // [#34346] Two enabled packages ship it; stored rows bound to a disabled authored D and to E.
        'two_dis_pub_dash', 'two_dis_draft_dash', 'two_dis_del_dash', 'two_dis_named_dash'];
    const D_SHIPS = ['d_none_dash', 'd_drow_dash', 'd_unbound_dash', 'd_draft_dash', 'd_del_dash', 'd_norow_dash',
        // [ADR-0150 D3, the 2026-11-26 note] Names only D ships, each with a package-unbound row or draft stored.
        'd_unbound_hidden_draft_dash', 'd_unbound_draft_only_dash', 'd_unbound_drow_dash'];
    const MAIL = 'save_beta_welcome';
    const mailAt = (locale: string, subject: string) => ({ name: MAIL, label: 'Welcome', locale, subject, bodyHtml: `<p>${subject}</p>` });
    const savePackageOf = (id: string) => ({
        id, name: id.split('.').pop(), namespace: id.split('.').pop(), version: '1.0.0', type: 'app', objects: [],
        dashboards: [...BOTH_SHIP, ...TWO_SHIP, ...(id === CODE_E ? E_SHIPS : D_SHIPS)].map((name) => ({ name, label: `${id} code`, widgets: [] })),
        // [#34262] A bundled name D alone ships, at one member (`en-US`).
        ...(id === CODE_D ? { emailTemplates: [mailAt('en-US', 'D en')] } : {}),
    });

    interface SaveBooted extends Booted {
        put(name: string, label: string, query?: Record<string, string>): Promise<{ status: number | undefined; body: any }>;
        /**
         * The delete (`state: 'draft'`: the draft discard) naming no package. The REST door is
         * `DELETE /api/v1/meta/:type/:name`; the dispatcher mounts no `DELETE` on a metadata item
         * (it answers 405), so on that arm this is the protocol call the REST door makes.
         */
        del(name: string, state?: 'draft'): Promise<{ status: number | undefined; body: any }>;
    }

    async function bootSaveKernel(order: readonly string[], transport: 'dispatcher' | 'rest'): Promise<SaveBooted> {
        const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
        const root = mkdtempSync(join(tmpdir(), 'os-meta-bare-save-'));
        const engine = new ObjectQL();
        engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as any, true);
        await kernel.use(new MetadataPlugin({ watch: false, rootDir: root }));
        await kernel.use(new ObjectQLPlugin({ ql: engine }));
        const host: Plugin = {
            name: 'qa.bare-save-host',
            dependencies: ['com.objectstack.engine.objectql'],
            init: async (ctx: PluginContext) => {
                for (const id of order) await ctx.getService<ManifestDoor>('manifest').register(savePackageOf(id));
            },
        };
        await kernel.use(host);
        await kernel.bootstrap();
        await engine.syncSchemas();
        // Authored (writable) packages that ship nothing: holders by stored rows alone.
        for (const id of order[0] === CODE_D ? [AUTH_D, AUTH_E, AUTH_F] : [AUTH_E, AUTH_F, AUTH_D]) {
            engine.registry.installPackage({ id, name: id, version: '1.0.0', type: 'app' } as any, 'authored');
        }
        const body = (name: string, label: string) => ({ name, label, widgets: [] });
        if (transport === 'dispatcher') {
            return {
                kernel, engine, root,
                del: async (name, state) => {
                    try {
                        return { status: 200, body: await kernel.getService<any>('protocol').deleteMetaItem({ type: 'dashboard', name, ...(state ? { state } : {}) }) };
                    } catch (e) {
                        const thrown = resolveThrownHttpError(e);
                        return { status: thrown.status, body: { error: { code: thrown.code, message: String((e as Error)?.message ?? '') } } };
                    }
                },
                put: async (name, label, query = {}) => {
                    const dispatcher = new HttpDispatcher(kernel as any, undefined, { enforceProjectMembership: false });
                    (dispatcher as any).timedResolveExecutionContext = async () => ({ ...CALLER });
                    const search = new URLSearchParams(query).toString();
                    const request = new Request(`http://localhost/api/v1/meta/dashboard/${name}${search ? `?${search}` : ''}`, {
                        method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body(name, label)),
                    });
                    try {
                        const out: any = await dispatcher.dispatch('PUT', `/meta/dashboard/${name}`, body(name, label), query, { request } as any, '/api/v1');
                        return { status: out.response?.status as number | undefined, body: out.response?.body };
                    } catch (e) {
                        const thrown = resolveThrownHttpError(e);
                        return { status: thrown.status, body: { error: { code: thrown.code, message: String((e as Error)?.message ?? '') } } };
                    }
                },
            };
        }
        const noop = () => {};
        const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
        const rest: any = new RestServer(server as any, kernel.getService('protocol') as any, { api: { requireAuth: false } } as any);
        rest.registerRoutes();
        const route = rest.getRoutes().find((r: any) => r.method === 'PUT' && r.path === '/api/v1/meta/:type/:name');
        if (!route) throw new Error('PUT /api/v1/meta/:type/:name is not registered');
        const deleteRoute = rest.getRoutes().find((r: any) => r.method === 'DELETE' && r.path === '/api/v1/meta/:type/:name');
        if (!deleteRoute) throw new Error('DELETE /api/v1/meta/:type/:name is not registered');
        rest.resolveExecCtx = async () => ({ ...CALLER });
        const answerOf = async (handler: (req: any, res: any) => Promise<void>, req: Record<string, unknown>) => {
            const res: any = { statusCode: 200, body: undefined, headers: {} as Record<string, string> };
            res.status = (code: number) => { res.statusCode = code; return res; };
            res.json = (payload: any) => { res.body = payload; return res; };
            res.send = () => res;
            res.end = () => res;
            res.header = (k: string, v: string) => { res.headers[k] = v; return res; };
            res.setHeader = () => {};
            res.write = () => true;
            await handler(req, res);
            return { status: res.statusCode as number, body: res.body };
        };
        return {
            kernel, engine, root,
            put: (name, label, query = {}) => answerOf(route.handler, {
                method: 'PUT', path: `/api/v1/meta/dashboard/${name}`, params: { type: 'dashboard', name },
                headers: {}, query, body: body(name, label),
            }),
            del: (name, state) => answerOf(deleteRoute.handler, {
                method: 'DELETE', path: `/api/v1/meta/dashboard/${name}`, params: { type: 'dashboard', name },
                headers: {}, query: state ? { state } : {},
            }),
        };
    }

    /** Every stored row of the name, keyed by binding (`null`: package-unbound), with its stored bytes. */
    const storedRows = async (engine: ObjectQL, name: string): Promise<Record<string, { label: string; bytes: string }>> => {
        const rows = (await engine.find('sys_metadata', { where: { type: 'dashboard', name, state: 'active' }, context: { isSystem: true } } satisfies EngineQueryOptions)) as any[];
        return Object.fromEntries(rows.map((row) => [String(row.package_id ?? null), {
            label: JSON.parse(String(row.metadata)).label,
            bytes: JSON.stringify([row.metadata, row.version, row.checksum ?? null]),
        }]));
    };
    const layRow = (engine: ObjectQL, name: string, packageId: string | null, label: string) => engine.insert('sys_metadata', {
        type: 'dashboard', name, namespace: 'default', package_id: packageId, scope: 'platform', strategy: 'merge', state: 'active', version: 1,
        metadata: JSON.stringify({ name, label, widgets: [] }),
    }, { context: { isSystem: true } } as any);
    const bareLabel = async (booted: SaveBooted, name: string) => {
        const read = await get(booted.kernel, `/meta/dashboard/${name}`);
        return [read.status, unwrap(read.body)?.item?.label];
    };
    const expectRefusedNamingBoth = (answer: { status: number | undefined; body: any }, e: string, d: string) => {
        expect([answer.status, codeOf(answer.body)], JSON.stringify(answer.body)).toEqual([409, 'RESOURCE_CONFLICT']);
        for (const id of [e, d]) expect(JSON.stringify(answer.body)).toContain(id);
    };
    /** [#34144] Refused with the `?package=` remedy, naming none of `ids`. */
    const expectRefusedNamingNone = (answer: { status: number | undefined; body: any }, ids: readonly string[]) => {
        expect([answer.status, codeOf(answer.body)], JSON.stringify(answer.body)).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(JSON.stringify(answer.body)).toContain('?package=');
        for (const id of ids) expect(JSON.stringify(answer.body)).not.toContain(id);
    };
    /**
     * [ADR-0150 D3, the 2026-11-26 note] Refused with the ENABLE as the remedy, leading with it, never
     * the `?package=` remedy of the refusal above (its lead), and naming none of `ids`.
     */
    const expectRefusedEnableFirst = (answer: { status: number | undefined; body: any }, ids: readonly string[]) => {
        expect([answer.status, codeOf(answer.body)], JSON.stringify(answer.body)).toEqual([409, 'RESOURCE_CONFLICT']);
        // The REST door answers a thrown refusal `{ error: <message>, code }`; the dispatcher nests it.
        const message = String(typeof answer.body?.error === 'string' ? answer.body.error : answer.body?.error?.message ?? '');
        // …and the door cuts a client message at 500 characters: the remedy arrives whole.
        expect([message.startsWith('Enable the package that holds dashboard '), message.endsWith('…')], JSON.stringify(answer.body)).toEqual([true, false]);
        for (const id of ids) expect(JSON.stringify(answer.body)).not.toContain(id);
    };
    /** Every stored row of the dashboard, active and draft, with its stored bytes: what a refused write must leave as it was. */
    const everyRowBytes = async (engine: ObjectQL, name: string) => ((await engine.find('sys_metadata', { where: { type: 'dashboard', name }, context: { isSystem: true } } satisfies EngineQueryOptions)) as any[])
        .map((row) => JSON.stringify([row.state, row.package_id ?? null, row.metadata, row.version, row.checksum ?? null])).sort();
    const layDraft = (engine: ObjectQL, name: string, packageId: string | null, label: string) => engine.insert('sys_metadata', {
        type: 'dashboard', name, namespace: 'default', package_id: packageId, scope: 'platform', strategy: 'merge', state: 'draft', version: 1,
        metadata: JSON.stringify({ name, label, widgets: [] }),
    }, { context: { isSystem: true } } as any);
    /** Every stored row of the dashboard, active and draft: `state:binding:label`. */
    const everyRow = async (engine: ObjectQL, name: string) => ((await engine.find('sys_metadata', { where: { type: 'dashboard', name }, context: { isSystem: true } } satisfies EngineQueryOptions)) as any[])
        .map((row) => `${row.state}:${row.package_id ?? null}:${JSON.parse(String(row.metadata)).label}`).sort();
    /** What `call` rejects with, or `{ resolved }` when it resolves. */
    const refusalOf = (call: Promise<unknown>): Promise<any> => call.then((resolved) => ({ resolved }), (error: unknown) => error);
    /** [#34144] An in-process delete refused with the `?package=` remedy, naming none of `ids`. */
    const expectDeleteRefusedNamingNone = (refusal: any, ids: readonly string[]) => {
        expect([refusal?.code, refusal?.status], JSON.stringify(refusal?.resolved ?? String(refusal?.message))).toEqual(['RESOURCE_CONFLICT', 409]);
        expect(String(refusal?.message)).toContain('?package=');
        for (const id of ids) expect(String(refusal?.message)).not.toContain(id);
    };

    describe.each([
        { regOrder: 'disabled first', transport: 'dispatcher' as const, order: [CODE_D, CODE_E] },
        { regOrder: 'enabled first', transport: 'dispatcher' as const, order: [CODE_E, CODE_D] },
        { regOrder: 'disabled first', transport: 'rest' as const, order: [CODE_D, CODE_E] },
        { regOrder: 'enabled first', transport: 'rest' as const, order: [CODE_E, CODE_D] },
    ])('$transport, packages registered $regOrder', ({ transport, order }) => {
        let booted: SaveBooted | undefined;
        beforeAll(async () => { booted = await bootSaveKernel(order, transport); }, 120_000);
        afterAll(async () => {
            if (!booted) return;
            if (booted.kernel.getState() === 'running') await booted.kernel.shutdown();
            rmSync(booted.root, { recursive: true, force: true });
        });
        const withDisabled = async (id: string, body: () => Promise<void>) => {
            booted!.engine.registry.disablePackage(id);
            try { await body(); } finally { booted!.engine.registry.enablePackage(id); }
        };

        it('both ship it, no stored row: the save writes a row bound to E and no package-unbound row', async () => {
            await withDisabled(CODE_D, async () => {
                const saved = await booted!.put('ship_none_dash', 'edited');
                expect(saved.status, JSON.stringify(saved.body)).toBe(200);
                const rows = await storedRows(booted!.engine, 'ship_none_dash');
                expect(Object.keys(rows)).toEqual([CODE_E]);
                expect(rows[CODE_E]?.label).toBe('edited');
                expect(await bareLabel(booted!, 'ship_none_dash')).toEqual([200, 'edited']);
            });
        });

        it('both ship it, D\'s row alone: the save writes E\'s row, D\'s row is byte-unchanged, the next read shows the edit; re-enabled, read and save refuse naming both', async () => {
            await layRow(booted!.engine, 'ship_drow_dash', CODE_D, 'disabled row');
            const before = await storedRows(booted!.engine, 'ship_drow_dash');
            await withDisabled(CODE_D, async () => {
                const saved = await booted!.put('ship_drow_dash', 'edited');
                expect(saved.status, JSON.stringify(saved.body)).toBe(200);
                const rows = await storedRows(booted!.engine, 'ship_drow_dash');
                expect(Object.keys(rows).sort()).toEqual([CODE_E, CODE_D].sort());
                expect(rows[CODE_E]?.label).toBe('edited');
                expect(rows[CODE_D]?.bytes).toBe(before[CODE_D]?.bytes);
                expect(await bareLabel(booted!, 'ship_drow_dash')).toEqual([200, 'edited']);
            });
            const settled = await storedRows(booted!.engine, 'ship_drow_dash');
            expectRefusedNamingBoth(await get(booted!.kernel, '/meta/dashboard/ship_drow_dash'), CODE_E, CODE_D);
            expectRefusedNamingBoth(await booted!.put('ship_drow_dash', 'again'), CODE_E, CODE_D);
            expect(await storedRows(booted!.engine, 'ship_drow_dash')).toEqual(settled);
        });

        it.each([
            { saveOrder: 'D saved first', name: 'ship_de_dash', saved: [CODE_D, CODE_E] },
            { saveOrder: 'E saved first', name: 'ship_ed_dash', saved: [CODE_E, CODE_D] },
        ])('both ship it, a row of each ($saveOrder): the save updates E\'s row (was 409) and D\'s is byte-unchanged', async ({ name, saved }) => {
            for (const id of saved) await layRow(booted!.engine, name, id, `${id === CODE_D ? 'disabled' : 'enabled'} row`);
            const before = await storedRows(booted!.engine, name);
            await withDisabled(CODE_D, async () => {
                const answer = await booted!.put(name, 'edited');
                expect(answer.status, JSON.stringify(answer.body)).toBe(200);
                const rows = await storedRows(booted!.engine, name);
                expect(rows[CODE_E]?.label).toBe('edited');
                expect(rows[CODE_D]?.bytes).toBe(before[CODE_D]?.bytes);
                expect(Object.keys(rows).sort()).toEqual([CODE_E, CODE_D].sort());
            });
            expectRefusedNamingBoth(await booted!.put(name, 'again'), CODE_E, CODE_D);
        });

        it('E ships it and an authored D holds only a row: the save writes E\'s row and no package-unbound row, and D\'s row is byte-unchanged; re-enabled, the save refuses naming both and writes nothing', async () => {
            await layRow(booted!.engine, 'e_authored_drow_dash', AUTH_D, 'disabled row');
            const before = await storedRows(booted!.engine, 'e_authored_drow_dash');
            await withDisabled(AUTH_D, async () => {
                const saved = await booted!.put('e_authored_drow_dash', 'edited');
                expect(saved.status, JSON.stringify(saved.body)).toBe(200);
                const rows = await storedRows(booted!.engine, 'e_authored_drow_dash');
                expect(Object.keys(rows).sort()).toEqual([CODE_E, AUTH_D].sort());
                expect(rows[CODE_E]?.label).toBe('edited');
                expect(rows[AUTH_D]?.bytes).toBe(before[AUTH_D]?.bytes);
                expect(await bareLabel(booted!, 'e_authored_drow_dash')).toEqual([200, 'edited']);
            });
            // Over a package-unbound row the save would be accepted here, and would edit that row. The read
            // answers the shipper's row in this composition, as it did before D was enabled again.
            const settled = await everyRowBytes(booted!.engine, 'e_authored_drow_dash');
            expect(await bareLabel(booted!, 'e_authored_drow_dash')).toEqual([200, 'edited']);
            expectRefusedNamingBoth(await booted!.put('e_authored_drow_dash', 'again'), CODE_E, AUTH_D);
            expect(await everyRowBytes(booted!.engine, 'e_authored_drow_dash')).toEqual(settled);
        });

        // [#43184] The draft path of the same cell.
        it('E ships it and an authored D holds only a row: the draft save and its publish write E\'s draft and row, never a package-unbound one, and D\'s row is byte-unchanged; re-enabled, both saves refuse naming both and write nothing', async () => {
            const name = 'e_draft_drow_dash';
            await layRow(booted!.engine, name, AUTH_D, 'disabled row');
            const before = await storedRows(booted!.engine, name);
            const protocol = booted!.kernel.getService<any>('protocol');
            await withDisabled(AUTH_D, async () => {
                const saved = await booted!.put(name, 'drafted', { mode: 'draft' });
                expect(saved.status, JSON.stringify(saved.body)).toBe(200);
                expect(await everyRow(booted!.engine, name)).toEqual([`active:${AUTH_D}:disabled row`, `draft:${CODE_E}:drafted`]);
                const read = await get(booted!.kernel, `/meta/dashboard/${name}`, { state: 'draft' });
                expect([read.status, unwrap(read.body)?.item?.label]).toEqual([200, 'drafted']);
                await protocol.publishMetaItem({ type: 'dashboard', name });
                const rows = await storedRows(booted!.engine, name);
                expect(await everyRow(booted!.engine, name)).toEqual([`active:${CODE_E}:drafted`, `active:${AUTH_D}:disabled row`].sort());
                expect(rows[AUTH_D]?.bytes).toBe(before[AUTH_D]?.bytes);
                expect(await bareLabel(booted!, name)).toEqual([200, 'drafted']);
            });
            const settled = await everyRowBytes(booted!.engine, name);
            for (const query of [{}, { mode: 'draft' }] as Record<string, string>[]) expectRefusedNamingBoth(await booted!.put(name, 'again', query), CODE_E, AUTH_D);
            expect(await everyRowBytes(booted!.engine, name)).toEqual(settled);
        });

        it('E ships it, an authored D holds only a row, and a draft of no package is stored: the read serves it, and its publish writes E\'s row; the next one is discarded', async () => {
            const name = 'e_stored_draft_drow_dash';
            await layRow(booted!.engine, name, AUTH_D, 'disabled row');
            await layDraft(booted!.engine, name, null, 'stored draft');
            const before = await storedRows(booted!.engine, name);
            const protocol = booted!.kernel.getService<any>('protocol');
            await withDisabled(AUTH_D, async () => {
                const read = await get(booted!.kernel, `/meta/dashboard/${name}`, { state: 'draft' });
                expect([read.status, unwrap(read.body)?.item?.label]).toEqual([200, 'stored draft']);
                await protocol.publishMetaItem({ type: 'dashboard', name });
                const published = [`active:${CODE_E}:stored draft`, `active:${AUTH_D}:disabled row`].sort();
                expect(await everyRow(booted!.engine, name)).toEqual(published);
                await layDraft(booted!.engine, name, null, 'second draft');
                const discarded = await booted!.del(name, 'draft');
                expect(discarded.status, JSON.stringify(discarded.body)).toBe(200);
                expect(await everyRow(booted!.engine, name)).toEqual(published);
                expect((await storedRows(booted!.engine, name))[AUTH_D]?.bytes).toBe(before[AUTH_D]?.bytes);
            });
        });

        it.each([
            { saveOrder: 'D saved first', name: 'authored_de_dash', saved: [AUTH_D, AUTH_E] },
            { saveOrder: 'E saved first', name: 'authored_ed_dash', saved: [AUTH_E, AUTH_D] },
        ])('two authored row holders ($saveOrder), D disabled: the save updates E\'s row and D\'s is byte-unchanged; re-enabled, read and save refuse naming both', async ({ name, saved }) => {
            for (const id of saved) await layRow(booted!.engine, name, id, `${id === AUTH_D ? 'disabled' : 'enabled'} row`);
            const before = await storedRows(booted!.engine, name);
            await withDisabled(AUTH_D, async () => {
                const answer = await booted!.put(name, 'edited');
                expect(answer.status, JSON.stringify(answer.body)).toBe(200);
                const rows = await storedRows(booted!.engine, name);
                expect(Object.keys(rows).sort()).toEqual([AUTH_E, AUTH_D].sort());
                expect(rows[AUTH_E]?.label).toBe('edited');
                expect(rows[AUTH_D]?.bytes).toBe(before[AUTH_D]?.bytes);
                expect(await bareLabel(booted!, name)).toEqual([200, 'edited']);
            });
            const settled = await storedRows(booted!.engine, name);
            expectRefusedNamingBoth(await get(booted!.kernel, `/meta/dashboard/${name}`), AUTH_E, AUTH_D);
            expectRefusedNamingBoth(await booted!.put(name, 'again'), AUTH_E, AUTH_D);
            expect(await storedRows(booted!.engine, name)).toEqual(settled);
        });

        it('two authored row holders served beside a disabled one: the save refuses naming only the served two, and writes nothing', async () => {
            for (const id of [AUTH_D, AUTH_E, AUTH_F]) await layRow(booted!.engine, 'authored_three_dash', id, `${id} row`);
            const before = await storedRows(booted!.engine, 'authored_three_dash');
            await withDisabled(AUTH_D, async () => {
                const answer = await booted!.put('authored_three_dash', 'edited');
                expectRefusedNamingBoth(answer, AUTH_E, AUTH_F);
                expect(JSON.stringify(answer.body)).not.toContain(AUTH_D);
                expect(await storedRows(booted!.engine, 'authored_three_dash')).toEqual(before);
            });
        });

        it('E ships it, two authored row holders beside a disabled one: the save refuses naming only the enabled two', async () => {
            for (const id of [AUTH_D, AUTH_E, AUTH_F]) await layRow(booted!.engine, 'e_two_authored_dash', id, `${id} row`);
            const before = await storedRows(booted!.engine, 'e_two_authored_dash');
            await withDisabled(AUTH_D, async () => {
                const answer = await booted!.put('e_two_authored_dash', 'edited');
                expectRefusedNamingBoth(answer, AUTH_E, AUTH_F);
                expect(JSON.stringify(answer.body)).not.toContain(AUTH_D);
                expect(await storedRows(booted!.engine, 'e_two_authored_dash')).toEqual(before);
            });
        });

        it('E ships it, a package-unbound row and an authored D\'s row: the save edits the package-unbound row the read serves, and D\'s is byte-unchanged', async () => {
            await layRow(booted!.engine, 'e_unbound_drow_dash', null, 'environment row');
            await layRow(booted!.engine, 'e_unbound_drow_dash', AUTH_D, 'disabled row');
            const before = await storedRows(booted!.engine, 'e_unbound_drow_dash');
            await withDisabled(AUTH_D, async () => {
                expect(await bareLabel(booted!, 'e_unbound_drow_dash')).toEqual([200, 'environment row']);
                const saved = await booted!.put('e_unbound_drow_dash', 'edited');
                expect(saved.status, JSON.stringify(saved.body)).toBe(200);
                const rows = await storedRows(booted!.engine, 'e_unbound_drow_dash');
                expect(Object.keys(rows).sort()).toEqual([AUTH_D, 'null'].sort());
                expect(rows.null?.label).toBe('edited');
                expect(rows[AUTH_D]?.bytes).toBe(before[AUTH_D]?.bytes);
                expect(await bareLabel(booted!, 'e_unbound_drow_dash')).toEqual([200, 'edited']);
            });
        });

        it('CONTROL: a name one enabled package ships, beside a disabled package that does not hold it, saves as before (the package-unbound overlay)', async () => {
            await withDisabled(CODE_D, async () => {
                const saved = await booted!.put('e_only_dash', 'edited');
                expect(saved.status, JSON.stringify(saved.body)).toBe(200);
                const rows = await storedRows(booted!.engine, 'e_only_dash');
                expect([Object.keys(rows), rows.null?.label]).toEqual([['null'], 'edited']);
            });
        });

        // [#34144, ruling A, ADR-0150 D3] A name only disabled packages hold:
        // the bare read answers the missing name, so the bare save is refused
        // with the `?package=` remedy and names no package. It edited D's row
        // (200), or stored a package-unbound row every read then withholds.
        it('ruling A: a name only the disabled D holds (its row alone): the bare save is refused naming no package and D\'s row is byte-unchanged; ?package=D saves as before, and re-enabled the bare save is D\'s again (CONTROL)', async () => {
            await layRow(booted!.engine, 'authored_donly_dash', AUTH_D, 'disabled row');
            const before = await storedRows(booted!.engine, 'authored_donly_dash');
            await withDisabled(AUTH_D, async () => {
                expect((await get(booted!.kernel, '/meta/dashboard/authored_donly_dash')).status).toBe(404);
                expectRefusedNamingNone(await booted!.put('authored_donly_dash', 'edited'), [AUTH_D, CODE_D, CODE_E]);
                expect(await storedRows(booted!.engine, 'authored_donly_dash')).toEqual(before);
                // CONTROL: the address naming D, unchanged.
                const named = await booted!.put('authored_donly_dash', 'named', { package: AUTH_D });
                expect(named.status, JSON.stringify(named.body)).toBe(200);
                expect((await storedRows(booted!.engine, 'authored_donly_dash'))[AUTH_D]?.label).toBe('named');
            });
            // CONTROL: re-enabled, the bare save writes D's row, as before.
            const saved = await booted!.put('authored_donly_dash', 'edited');
            expect(saved.status, JSON.stringify(saved.body)).toBe(200);
            const rows = await storedRows(booted!.engine, 'authored_donly_dash');
            expect([Object.keys(rows), rows[AUTH_D]?.label]).toEqual([[AUTH_D], 'edited']);
        });

        it.each([
            { rows: 'no stored row', name: 'd_none_dash', laid: false },
            { rows: 'D\'s row', name: 'd_drow_dash', laid: true },
        ])('ruling A: only the disabled D ships it ($rows): the bare save is refused naming no package and nothing is written; re-enabled, it saves as before (CONTROL)', async ({ name, laid }) => {
            if (laid) await layRow(booted!.engine, name, CODE_D, 'disabled row');
            const before = await everyRow(booted!.engine, name);
            await withDisabled(CODE_D, async () => {
                expect((await get(booted!.kernel, `/meta/dashboard/${name}`)).status).toBe(404);
                expectRefusedNamingNone(await booted!.put(name, 'edited'), [CODE_D, CODE_E]);
                expect(await everyRow(booted!.engine, name)).toEqual(before);
            });
            const saved = await booted!.put(name, 'edited');
            expect(saved.status, JSON.stringify(saved.body)).toBe(200);
            expect(Object.values(await storedRows(booted!.engine, name)).map((row) => row.label)).toEqual(['edited']);
        });

        it('ruling A, aligned: the bare draft save and the bare delete of a name only the disabled D holds are refused naming no package, and nothing moves; the delete naming D removes D\'s row as before (CONTROL)', async () => {
            await layRow(booted!.engine, 'd_del_dash', CODE_D, 'disabled row');
            const before = { draft: await everyRow(booted!.engine, 'd_draft_dash'), del: await everyRow(booted!.engine, 'd_del_dash') };
            const protocol = booted!.kernel.getService<any>('protocol');
            await withDisabled(CODE_D, async () => {
                expectRefusedNamingNone(await booted!.put('d_draft_dash', 'drafted', { mode: 'draft' }), [CODE_D, CODE_E]);
                expectDeleteRefusedNamingNone(await refusalOf(protocol.deleteMetaItem({ type: 'dashboard', name: 'd_del_dash' })), [CODE_D, CODE_E]);
                expect({ draft: await everyRow(booted!.engine, 'd_draft_dash'), del: await everyRow(booted!.engine, 'd_del_dash') }).toEqual(before);
                expect(await protocol.deleteMetaItem({ type: 'dashboard', name: 'd_del_dash', packageId: CODE_D })).toMatchObject({ success: true });
                expect(await everyRow(booted!.engine, 'd_del_dash')).toEqual([]);
            });
        });

        // [#34144 review#1 S2, ruling A] Over NO stored row the bare delete and
        // the bare draft discard answered the no-op receipt (`success: true,
        // reset: false`). They are refused as the bare save is.
        it('ruling A, no stored row: the bare delete and the bare draft discard of a name only the disabled D holds are refused naming no package, not answered the no-op receipt; naming D, the receipt as before (CONTROL)', async () => {
            const protocol = booted!.kernel.getService<any>('protocol');
            await withDisabled(CODE_D, async () => {
                expectDeleteRefusedNamingNone(await refusalOf(protocol.deleteMetaItem({ type: 'dashboard', name: 'd_norow_dash' })), [CODE_D, CODE_E]);
                expectDeleteRefusedNamingNone(await refusalOf(protocol.deleteMetaItem({ type: 'dashboard', name: 'd_norow_dash', state: 'draft' })), [CODE_D, CODE_E]);
                expect(await everyRow(booted!.engine, 'd_norow_dash')).toEqual([]);
                expect(await protocol.deleteMetaItem({ type: 'dashboard', name: 'd_norow_dash', packageId: CODE_D })).toMatchObject({ success: true, reset: false });
            });
        });

        it('CONTROL: the environment\'s own item, of a name no package holds, saves, drafts, discards and deletes as before beside a disabled D', async () => {
            await layRow(booted!.engine, 'env_only_dash', null, 'environment row');
            await withDisabled(CODE_D, async () => {
                const saved = await booted!.put('env_only_dash', 'edited');
                expect(saved.status, JSON.stringify(saved.body)).toBe(200);
                const rows = await storedRows(booted!.engine, 'env_only_dash');
                expect([Object.keys(rows), rows.null?.label]).toEqual([['null'], 'edited']);
                const drafted = await booted!.put('env_only_dash', 'drafted', { mode: 'draft' });
                expect(drafted.status, JSON.stringify(drafted.body)).toBe(200);
                expect(await everyRow(booted!.engine, 'env_only_dash')).toEqual(['active:null:edited', 'draft:null:drafted']);
                const discarded = await booted!.del('env_only_dash', 'draft');
                expect(discarded.status, JSON.stringify(discarded.body)).toBe(200);
                expect(await everyRow(booted!.engine, 'env_only_dash')).toEqual(['active:null:edited']);
                const deleted = await booted!.del('env_only_dash');
                expect(deleted.status, JSON.stringify(deleted.body)).toBe(200);
                expect(await everyRow(booted!.engine, 'env_only_dash')).toEqual([]);
            });
        });

        // [ADR-0150 D3, the 2026-11-26 note] A package-unbound row of a name
        // only D ships is D's customization. With D disabled every read
        // withholds it, and so does every write naming no package: each was
        // answered 200 (`main` 5dbcc02b: the save edited the hidden row, the
        // draft save stored a draft no read reaches, the draft discard
        // removed it, and the delete removed the row, so the next enable
        // served D's item without its customization). Each is refused with
        // the enable as its remedy, and the row comes back as it was.
        it('the package-unbound row of a name only the disabled D ships is hidden with it: the bare save, draft save, delete and draft discard are refused with the enable as the remedy, and re-enabled the row is served byte-identical (CONTROL: it then saves as before)', async () => {
            await layRow(booted!.engine, 'd_unbound_dash', null, 'customization row');
            const before = await everyRowBytes(booted!.engine, 'd_unbound_dash');
            // CONTROL: enabled, the row is served.
            expect(await bareLabel(booted!, 'd_unbound_dash')).toEqual([200, 'customization row']);
            await withDisabled(CODE_D, async () => {
                expect((await get(booted!.kernel, '/meta/dashboard/d_unbound_dash')).status).toBe(404);
                expectRefusedEnableFirst(await booted!.put('d_unbound_dash', 'edited'), [CODE_D, CODE_E]);
                expectRefusedEnableFirst(await booted!.put('d_unbound_dash', 'drafted', { mode: 'draft' }), [CODE_D, CODE_E]);
                expectRefusedEnableFirst(await booted!.del('d_unbound_dash'), [CODE_D, CODE_E]);
                // No draft is stored: the discard still answers the enable, never `?package=`.
                expectRefusedEnableFirst(await booted!.del('d_unbound_dash', 'draft'), [CODE_D, CODE_E]);
                expect((await get(booted!.kernel, '/meta/dashboard/d_unbound_dash')).status).toBe(404);
                expect(await everyRowBytes(booted!.engine, 'd_unbound_dash')).toEqual(before);
            });
            expect(await bareLabel(booted!, 'd_unbound_dash')).toEqual([200, 'customization row']);
            expect(await everyRowBytes(booted!.engine, 'd_unbound_dash')).toEqual(before);
            // CONTROL: re-enabled, the bare save edits the row and the bare delete removes it, as before.
            const saved = await booted!.put('d_unbound_dash', 'edited');
            expect(saved.status, JSON.stringify(saved.body)).toBe(200);
            expect(await everyRow(booted!.engine, 'd_unbound_dash')).toEqual(['active:null:edited']);
            expect((await booted!.del('d_unbound_dash')).status).toBe(200);
            expect(await everyRow(booted!.engine, 'd_unbound_dash')).toEqual([]);
        });

        it.each([
            { stored: 'beside the package-unbound row', name: 'd_unbound_hidden_draft_dash', active: true },
            { stored: 'alone', name: 'd_unbound_draft_only_dash', active: false },
        ])('a package-unbound draft of a name only the disabled D ships, stored $stored, is hidden with it: the bare draft discard and draft save are refused with the enable as the remedy; re-enabled, the discard removes it as before (CONTROL)', async ({ name, active }) => {
            if (active) await layRow(booted!.engine, name, null, 'customization row');
            await layDraft(booted!.engine, name, null, 'customization draft');
            const before = await everyRowBytes(booted!.engine, name);
            await withDisabled(CODE_D, async () => {
                expectRefusedEnableFirst(await booted!.del(name, 'draft'), [CODE_D, CODE_E]);
                expectRefusedEnableFirst(await booted!.put(name, 'redrafted', { mode: 'draft' }), [CODE_D, CODE_E]);
                expect(await everyRowBytes(booted!.engine, name)).toEqual(before);
            });
            const discarded = await booted!.del(name, 'draft');
            expect(discarded.status, JSON.stringify(discarded.body)).toBe(200);
            expect(await everyRow(booted!.engine, name)).toEqual(active ? ['active:null:customization row'] : []);
        });

        it.each([
            { holder: 'D ships it and holds a row', name: 'd_unbound_drow_dash', id: CODE_D },
            { holder: 'an authored D holds only a row', name: 'authored_d_unbound_dash', id: AUTH_D },
        ])('a package-unbound row beside the disabled holder\'s own row ($holder) is hidden with it: every bare write is refused with the enable as the remedy and both rows are byte-unchanged', async ({ name, id }) => {
            await layRow(booted!.engine, name, id, 'disabled row');
            await layRow(booted!.engine, name, null, 'customization row');
            const before = await everyRowBytes(booted!.engine, name);
            await withDisabled(id, async () => {
                expect((await get(booted!.kernel, `/meta/dashboard/${name}`)).status).toBe(404);
                expectRefusedEnableFirst(await booted!.put(name, 'edited'), [id, CODE_E]);
                expectRefusedEnableFirst(await booted!.put(name, 'drafted', { mode: 'draft' }), [id, CODE_E]);
                expectRefusedEnableFirst(await booted!.del(name), [id, CODE_E]);
                expectRefusedEnableFirst(await booted!.del(name, 'draft'), [id, CODE_E]);
                expect(await everyRowBytes(booted!.engine, name)).toEqual(before);
            });
        });

        // [#33955, ADR-0150 D3/D5, red line 2] Two ENABLED packages ship the
        // name: the bare read refuses 409 naming both, so the bare save does
        // too, never a guess. It answered 200, writing a package-unbound row
        // over no stored row and updating the one package's row over one.
        it.each([
            { rows: 'no stored row', name: 'two_none_dash', laid: [] as string[] },
            { rows: 'E\'s row', name: 'two_erow_dash', laid: [CODE_E] },
            { rows: 'D\'s row', name: 'two_drow_dash', laid: [CODE_D] },
            { rows: 'a row of each (CONTROL: refused before too)', name: 'two_rows_dash', laid: [CODE_E, CODE_D] },
        ])('two enabled packages ship it, $rows: the bare save refuses 409 naming both, as the bare read does, and nothing is written', async ({ name, laid }) => {
            for (const id of laid) await layRow(booted!.engine, name, id, `${id} row`);
            const before = await everyRow(booted!.engine, name);
            expectRefusedNamingBoth(await get(booted!.kernel, `/meta/dashboard/${name}`), CODE_E, CODE_D);
            expectRefusedNamingBoth(await booted!.put(name, 'edited'), CODE_E, CODE_D);
            expect(await everyRow(booted!.engine, name)).toEqual(before);
        });

        it('two enabled packages ship it, aligned: the bare draft save and the bare delete refuse naming both and nothing moves; ?package=E saves and deletes E\'s row as before (CONTROL)', async () => {
            await layRow(booted!.engine, 'two_del_dash', CODE_E, 'E row');
            const protocol = booted!.kernel.getService<any>('protocol');
            const before = { draft: await everyRow(booted!.engine, 'two_draft_dash'), del: await everyRow(booted!.engine, 'two_del_dash') };
            expectRefusedNamingBoth(await booted!.put('two_draft_dash', 'drafted', { mode: 'draft' }), CODE_E, CODE_D);
            let refusal: any;
            try { await protocol.deleteMetaItem({ type: 'dashboard', name: 'two_del_dash' }); } catch (error) { refusal = error; }
            expect([refusal?.code, refusal?.status]).toEqual(['RESOURCE_CONFLICT', 409]);
            for (const id of [CODE_E, CODE_D]) expect(String(refusal?.message)).toContain(id);
            expect({ draft: await everyRow(booted!.engine, 'two_draft_dash'), del: await everyRow(booted!.engine, 'two_del_dash') }).toEqual(before);
            const named = await booted!.put('two_draft_dash', 'named', { package: CODE_E });
            expect(named.status, JSON.stringify(named.body)).toBe(200);
            expect(await everyRow(booted!.engine, 'two_draft_dash')).toEqual([`active:${CODE_E}:named`]);
            expect(await protocol.deleteMetaItem({ type: 'dashboard', name: 'two_del_dash', packageId: CODE_E })).toMatchObject({ success: true });
            expect(await everyRow(booted!.engine, 'two_del_dash')).toEqual([]);
        });

        // [#34346, ADR-0150 D3/D5] Two ENABLED packages ship the name and the
        // stored rows are bound to a disabled authored D and to E: the bare
        // read refuses naming E and the other shipper, so the bare publish
        // save, the bare draft save and the bare delete refuse naming the
        // same two, never the disabled D, and nothing is written or removed.
        // FROM (`main` 7213177e): the publish save answered 200 and wrote E's
        // row; the draft save and the delete refused naming E and D.
        it('[#34346] two enabled packages ship it, rows bound to a disabled D and to E: the bare publish save, draft save and delete refuse naming the two shippers, never D, and nothing moves', async () => {
            const protocol = booted!.kernel.getService<any>('protocol');
            const names = ['two_dis_pub_dash', 'two_dis_draft_dash', 'two_dis_del_dash'];
            for (const name of names) {
                await layRow(booted!.engine, name, AUTH_D, 'disabled row');
                await layRow(booted!.engine, name, CODE_E, 'E row');
            }
            const before = Object.fromEntries(await Promise.all(names.map(async (name) => [name, await everyRowBytes(booted!.engine, name)] as const)));
            const namingShippers = (answer: { status: number | undefined; body: any }, door: string) => {
                expect([door, answer.status, codeOf(answer.body)], JSON.stringify(answer.body)).toEqual([door, 409, 'RESOURCE_CONFLICT']);
                for (const id of [CODE_E, CODE_D]) expect(JSON.stringify(answer.body), door).toContain(id);
                expect(JSON.stringify(answer.body), door).not.toContain(AUTH_D);
            };
            await withDisabled(AUTH_D, async () => {
                namingShippers(await get(booted!.kernel, '/meta/dashboard/two_dis_pub_dash'), 'read');
                namingShippers(await booted!.put('two_dis_pub_dash', 'edited'), 'publish save');
                namingShippers(await booted!.put('two_dis_draft_dash', 'drafted', { mode: 'draft' }), 'draft save');
                namingShippers(await booted!.del('two_dis_del_dash'), 'delete');
                const refusal = await refusalOf(protocol.deleteMetaItem({ type: 'dashboard', name: 'two_dis_del_dash' }));
                expect([refusal?.code, refusal?.status], JSON.stringify(refusal?.resolved ?? String(refusal?.message))).toEqual(['RESOURCE_CONFLICT', 409]);
                for (const id of [CODE_E, CODE_D]) expect(String(refusal?.message)).toContain(id);
                expect(String(refusal?.message)).not.toContain(AUTH_D);
                for (const name of names) expect(await everyRowBytes(booted!.engine, name), name).toEqual(before[name]);
            });
        });

        it('[#34346] CONTROL: the same rows, ?package=E saves and deletes E\'s row as before, and D\'s row is byte-unchanged', async () => {
            await layRow(booted!.engine, 'two_dis_named_dash', AUTH_D, 'disabled row');
            await layRow(booted!.engine, 'two_dis_named_dash', CODE_E, 'E row');
            const before = await storedRows(booted!.engine, 'two_dis_named_dash');
            await withDisabled(AUTH_D, async () => {
                const saved = await booted!.put('two_dis_named_dash', 'named', { package: CODE_E });
                expect(saved.status, JSON.stringify(saved.body)).toBe(200);
                const rows = await storedRows(booted!.engine, 'two_dis_named_dash');
                expect(rows[CODE_E]?.label).toBe('named');
                expect(rows[AUTH_D]?.bytes).toBe(before[AUTH_D]?.bytes);
                expect(await booted!.kernel.getService<any>('protocol').deleteMetaItem({ type: 'dashboard', name: 'two_dis_named_dash', packageId: CODE_E })).toMatchObject({ success: true });
                expect(Object.keys(await storedRows(booted!.engine, 'two_dis_named_dash'))).toEqual([AUTH_D]);
            });
        });

        // [#33955 review#1 S2] Over NO stored row the bare delete and the bare
        // draft discard answered the no-op receipt. They are refused naming
        // both, as the bare read is.
        it('two enabled packages ship it, no stored row: the bare delete and the bare draft discard refuse naming both, not answered the no-op receipt; naming E, the receipt as before (CONTROL)', async () => {
            const protocol = booted!.kernel.getService<any>('protocol');
            for (const state of [undefined, 'draft'] as const) {
                const refusal = await refusalOf(protocol.deleteMetaItem({ type: 'dashboard', name: 'two_norow_dash', ...(state ? { state } : {}) }));
                expect([refusal?.code, refusal?.status], JSON.stringify(refusal?.resolved ?? String(refusal?.message))).toEqual(['RESOURCE_CONFLICT', 409]);
                for (const id of [CODE_E, CODE_D]) expect(String(refusal?.message)).toContain(id);
            }
            expect(await everyRow(booted!.engine, 'two_norow_dash')).toEqual([]);
            expect(await protocol.deleteMetaItem({ type: 'dashboard', name: 'two_norow_dash', packageId: CODE_E })).toMatchObject({ success: true, reset: false });
        });

        it('CONTROL: two enabled packages ship it and the environment\'s package-unbound row is stored: the bare save edits that row and the bare delete removes it, as before', async () => {
            await layRow(booted!.engine, 'two_unbound_dash', null, 'environment row');
            const saved = await booted!.put('two_unbound_dash', 'edited');
            expect(saved.status, JSON.stringify(saved.body)).toBe(200);
            expect(await everyRow(booted!.engine, 'two_unbound_dash')).toEqual(['active:null:edited']);
            expect(await booted!.kernel.getService<any>('protocol').deleteMetaItem({ type: 'dashboard', name: 'two_unbound_dash' })).toMatchObject({ success: true });
            expect(await everyRow(booted!.engine, 'two_unbound_dash')).toEqual([]);
        });

        // [#34262, ruling A] Every holder of a bundled name disabled: the bare
        // save at a member D never ships was accepted and stored (200), then
        // withheld by every read until D was enabled again. It is refused as
        // any bare save of a name only disabled packages hold is.
        it('ruling A: every holder of a bundled name disabled, the bare save at a member D never ships (and at the one it ships) is refused naming no package and stores nothing; re-enabled, the unshipped member saves (CONTROL)', async () => {
            const protocol = booted!.kernel.getService<any>('protocol');
            const mailRows = async () => ((await booted!.engine.find('sys_metadata', { where: { type: 'email_template', name: MAIL }, context: { isSystem: true } } satisfies EngineQueryOptions)) as any[]).length;
            await withDisabled(CODE_D, async () => {
                for (const locale of ['fr-FR', 'en-US']) {
                    let refusal: any;
                    try { await protocol.saveMetaItem({ type: 'email_template', name: MAIL, item: mailAt(locale, `saved ${locale}`) }); } catch (error) { refusal = error; }
                    expect([refusal?.code, refusal?.status], String(refusal?.message)).toEqual(['RESOURCE_CONFLICT', 409]);
                    expect(String(refusal?.message)).toContain('?package=');
                    expect(String(refusal?.message)).not.toContain(CODE_D);
                }
                expect(await mailRows()).toBe(0);
            });
            expect(await protocol.saveMetaItem({ type: 'email_template', name: MAIL, item: mailAt('fr-FR', 'saved fr-FR') })).toMatchObject({ success: true });
            expect(await mailRows()).toBe(1);
        });
    });
});

// ---------------------------------------------------------------------------
// [#34348, ADR-0150 D3, ruling 6942981052 option (b) as narrowed by
// 7187668758] The environment's own item answers first: a package-unbound
// row of a name two or more ENABLED packages ship in code is served by every
// read that names no package (the plain read, `/layers`, `/published`, `_env`
// and the execution read, on the runtime dispatcher and on `RestServer`), as
// the bare save edits it, so reads and writes agree. A disabled shipper
// counts for nothing. Both registration orders, before and after a reboot.
//
// FROM (`main` 198301bd, measured before the change): every one of those
// reads answered `409 RESOURCE_CONFLICT` naming both shippers while the bare
// save answered 200 and edited the row. The CONTROL: with no
// package-unbound row the bare doors still refuse naming both shippers.
// ---------------------------------------------------------------------------

describe('[#34348] a package-unbound row beside two enabled shippers is the environment\'s own item, read as the bare save edits it', () => {
    const SHIP_A = 'com.qa.env_ship_alpha';
    const SHIP_B = 'com.qa.env_ship_beta';
    const SHIP_C = 'com.qa.env_ship_gamma';
    // Two enabled shippers; the same two beside a third, disabled one; the CONTROL with no stored row.
    const TWO = 'env_two_dash';
    const MIXED = 'env_mixed_dash';
    const NONE = 'env_none_dash';
    // [contract review M1, S1] CONTROLs: the unbound row beside a row bound to
    // one shipper (X), to both (Y), and an unbound row stored with the empty
    // string as its binding (E).
    const BOUND_ONE = 'env_x_dash';
    const BOUND_BOTH = 'env_y_dash';
    const EMPTY_BINDING = 'env_e_dash';
    const shipperOf = (id: string) => ({
        id, name: id.split('.').pop(), namespace: id.split('.').pop()!.replace(/[^a-z]/g, ''), version: '1.0.0', type: 'app', objects: [],
        dashboards: [...(id === SHIP_C ? [MIXED] : [TWO, MIXED, NONE, BOUND_ONE, BOUND_BOTH, EMPTY_BINDING])].map((name) => ({ name, label: `${id} code`, widgets: [] })),
    });
    const roots: string[] = [];
    afterAll(() => { for (const dir of roots) rmSync(dir, { recursive: true, force: true }); });

    async function bootShippers(order: readonly string[], file: string): Promise<Booted> {
        const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
        const root = mkdtempSync(join(tmpdir(), 'os-meta-env-row-'));
        roots.push(root);
        const engine = new ObjectQL();
        const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true });
        engine.registerDriver(driver as any, true);
        (engine as any).__qaKnex = (driver as any).knex;
        await kernel.use(new MetadataPlugin({ watch: false, rootDir: root }));
        await kernel.use(new ObjectQLPlugin({ ql: engine }));
        const host: Plugin = {
            name: 'qa.env-row-host',
            dependencies: ['com.objectstack.engine.objectql'],
            init: async (ctx: PluginContext) => {
                for (const id of order) await ctx.getService<ManifestDoor>('manifest').register(shipperOf(id));
            },
        };
        await kernel.use(host);
        await kernel.bootstrap();
        await engine.syncSchemas();
        engine.registry.disablePackage(SHIP_C);
        return { kernel, engine, root };
    }

    /** `RestServer`'s registered handler for `method path`, answered against a stub response. */
    function restDoor(kernel: ObjectKernel) {
        const noop = () => {};
        const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
        const rest: any = new RestServer(server as any, kernel.getService('protocol') as any, { api: { requireAuth: false } } as any);
        rest.registerRoutes();
        rest.resolveExecCtx = async () => ({ ...CALLER });
        return async (method: string, path: string, params: Record<string, string>, body?: unknown) => {
            const route = rest.getRoutes().find((r: any) => r.method === method && r.path === `/api/v1/meta${path}`);
            if (!route) throw new Error(`${method} /api/v1/meta${path} is not registered`);
            const res: any = { statusCode: 200, body: undefined, headers: {} as Record<string, string> };
            res.status = (code: number) => { res.statusCode = code; return res; };
            res.json = (payload: any) => { res.body = payload; return res; };
            res.send = () => res;
            res.end = () => res;
            res.header = (k: string, v: string) => { res.headers[k] = v; return res; };
            res.setHeader = () => {};
            res.write = () => true;
            await route.handler({ method, path: `/api/v1/meta${path}`, params, headers: {}, query: {}, body }, res);
            return { status: res.statusCode as number, body: res.body };
        };
    }

    /** Every read naming no package: `[door, status, served label or refusal code, the package it states]`. */
    async function bareReads(kernel: ObjectKernel, name: string) {
        const rest = restDoor(kernel);
        const at = { type: 'dashboard', name };
        const answers = [
            ['dispatcher plain', await get(kernel, `/meta/dashboard/${name}`)],
            ['dispatcher /layers', await get(kernel, `/meta/dashboard/${name}/layers`)],
            ['dispatcher /published', await get(kernel, `/meta/dashboard/${name}/published`)],
            ['dispatcher _env', await get(kernel, `/meta/dashboard/_env/${name}`)],
            ['rest plain', await rest('GET', '/:type/:name', at)],
            ['rest /layers', await rest('GET', '/:type/:name/layers', at)],
            ['rest /published', await rest('GET', '/:type/:name/published', at)],
            ['rest _env', await rest('GET', '/:type/:ns/:name', { ...at, ns: '_env' })],
        ] as const;
        const read = answers.map(([door, answer]) => {
            const body = unwrap(answer.body);
            const served = door.endsWith('/layers') ? body?.effective : (body?.item ?? body);
            return [door, answer.status, answer.status === 200 ? served?.label : codeOf(answer.body), answer.status === 200 ? body?.packageId ?? served?._packageId : undefined];
        });
        const executed = await (kernel.getService('protocol') as any).getMetaItemForExecution({ type: 'dashboard', name }).then(
            (answer: any) => [200, answer?.item?.label, answer?.packageId ?? answer?.item?._packageId],
            (error: any) => [error?.httpStatus, error?.code, undefined],
        );
        return [...read, ['execution read', ...executed]];
    }
    const servedEverywhere = (label: string) => [
        'dispatcher plain', 'dispatcher /layers', 'dispatcher /published', 'dispatcher _env',
        'rest plain', 'rest /layers', 'rest /published', 'rest _env', 'execution read',
    ].map((door) => [door, 200, label, undefined]);
    const layersOf = async (kernel: ObjectKernel, name: string) => {
        const layers = unwrap((await get(kernel, `/meta/dashboard/${name}/layers`)).body);
        return [layers?.code ?? null, layers?.overlay?.label, layers?.effective?.label];
    };
    const storedRows = async (engine: ObjectQL, name: string) => ((await engine.find('sys_metadata', { where: { type: 'dashboard', name }, context: { isSystem: true } } satisfies EngineQueryOptions)) as any[])
        .map((row) => `${row.state}:${row.package_id ?? null}:${JSON.parse(String(row.metadata)).label}`).sort();

    describe.each([
        { regOrder: 'registered A, B, C', order: [SHIP_A, SHIP_B, SHIP_C] },
        { regOrder: 'registered C, B, A', order: [SHIP_C, SHIP_B, SHIP_A] },
    ])('$regOrder (C disabled)', ({ order }) => {
        it.each([
            { shippers: 'two enabled shippers', name: TWO },
            { shippers: 'two enabled shippers beside a disabled one', name: MIXED },
        ])('$shippers: every read naming no package serves the row, on both transports, before and after a reboot; the bare save edits it and every read serves the edit', async ({ name }) => {
            const file = join(mkdtempSync(join(tmpdir(), 'os-meta-env-row-db-')), 'meta.sqlite');
            roots.push(join(file, '..'));
            let booted = await bootShippers(order, file);
            try {
                await booted.engine.insert('sys_metadata', {
                    type: 'dashboard', name, namespace: 'default', package_id: null, scope: 'platform', strategy: 'merge', state: 'active', version: 1,
                    metadata: JSON.stringify({ name, label: 'environment row', widgets: [] }),
                }, { context: { isSystem: true } } as any);
                expect(await bareReads(booted.kernel, name)).toEqual(servedEverywhere('environment row'));
                // No package's artifact is the environment item's code layer: the row is its overlay and effective layer.
                expect(await layersOf(booted.kernel, name)).toEqual([null, 'environment row', 'environment row']);
            } finally {
                await booted.kernel.shutdown();
            }
            booted = await bootShippers(order, file);
            try {
                expect(await bareReads(booted.kernel, name)).toEqual(servedEverywhere('environment row'));
                // Reads and writes agree: the bare save on each transport edits that row, and every read serves the edit.
                const saved = await restDoor(booted.kernel)('PUT', '/:type/:name', { type: 'dashboard', name }, { name, label: 'edited on rest', widgets: [] });
                expect(saved.status, JSON.stringify(saved.body)).toBe(200);
                expect(await storedRows(booted.engine, name)).toEqual(['active:null:edited on rest']);
                expect(await bareReads(booted.kernel, name)).toEqual(servedEverywhere('edited on rest'));
                const dispatcher = new HttpDispatcher(booted.kernel as any, undefined, { enforceProjectMembership: false });
                (dispatcher as any).timedResolveExecutionContext = async () => ({ ...CALLER });
                const body = { name, label: 'edited on dispatcher', widgets: [] };
                const request = new Request(`http://localhost/api/v1/meta/dashboard/${name}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
                const out: any = await dispatcher.dispatch('PUT', `/meta/dashboard/${name}`, body, {}, { request } as any, '/api/v1');
                expect(out.response?.status, JSON.stringify(out.response?.body)).toBe(200);
                expect(await storedRows(booted.engine, name)).toEqual(['active:null:edited on dispatcher']);
                expect(await bareReads(booted.kernel, name)).toEqual(servedEverywhere('edited on dispatcher'));
                // [contract review S2] The entry's remedy: the delete naming no package removes that row, and the
                // reads refuse naming the enabled shippers again.
                const removed = await restDoor(booted.kernel)('DELETE', '/:type/:name', { type: 'dashboard', name });
                expect(removed.status, JSON.stringify(removed.body)).toBe(200);
                expect((await storedRows(booted.engine, name)).filter((row) => row.startsWith('active:'))).toEqual([]);
                for (const [door, status, code] of await bareReads(booted.kernel, name)) expect([door, status, code]).toEqual([door, 409, 'RESOURCE_CONFLICT']);
            } finally {
                await booted.kernel.shutdown();
            }
        }, 240_000);

        // [#34348 contract review M1, S1] Only the arrangement where the bare
        // save addresses the environment's row moves. Beside a row bound to a
        // shipper the save edits that package's row (one) or refuses (two),
        // and a row stored with the empty string as its binding is not the row
        // the content read finds at no package: no read naming no package
        // serves the environment's row there, before and after a reboot.
        it.each([
            { cell: 'X: the unbound row beside a row bound to one shipper', name: BOUND_ONE, rows: [[null, 'environment row'], [SHIP_A, 'A row']] },
            { cell: 'Y: the unbound row beside rows bound to both shippers', name: BOUND_BOTH, rows: [[null, 'environment row'], [SHIP_A, 'A row'], [SHIP_B, 'B row']] },
            { cell: 'E: an unbound row stored with an empty binding', name: EMPTY_BINDING, rows: [['', 'environment row']] },
        ] as const)('CONTROL, $cell: no read naming no package serves the environment\'s row, before and after a reboot', async ({ name, rows }) => {
            const file = join(mkdtempSync(join(tmpdir(), 'os-meta-env-row-db-')), 'meta.sqlite');
            roots.push(join(file, '..'));
            for (let boot = 0; boot < 2; boot += 1) {
                const booted = await bootShippers(order, file);
                try {
                    if (boot === 0) {
                        for (const [packageId, label] of rows) {
                            await booted.engine.insert('sys_metadata', {
                                type: 'dashboard', name, namespace: 'default', package_id: packageId, scope: 'platform', strategy: 'merge', state: 'active', version: 1,
                                metadata: JSON.stringify({ name, label, widgets: [] }),
                            }, { context: { isSystem: true } } as any);
                        }
                        // The engine stores an empty binding as null: write the empty string under it, as an older store holds it.
                        if (name === EMPTY_BINDING) {
                            await (booted.engine as any).__qaKnex('sys_metadata').where({ type: 'dashboard', name }).update({ package_id: '' });
                            const raw = await (booted.engine as any).__qaKnex('sys_metadata').where({ type: 'dashboard', name }).select('package_id');
                            expect(raw.map((row: any) => row.package_id)).toEqual(['']);
                        }
                    }
                    const answers = await bareReads(booted.kernel, name);
                    for (const [door, status, served, stated] of answers) {
                        expect([door, status === 200 && served === 'environment row' && stated === undefined], JSON.stringify(answers)).toEqual([door, false]);
                    }
                    if (name !== BOUND_ONE) {
                        for (const [door, status, code] of answers) expect([door, status, code], JSON.stringify(answers)).toEqual([door, 409, 'RESOURCE_CONFLICT']);
                    }
                } finally {
                    await booted.kernel.shutdown();
                }
            }
        }, 240_000);

        it('CONTROL: with no package-unbound row, every read naming no package still refuses naming both enabled shippers, never the disabled one, before and after a reboot', async () => {
            const file = join(mkdtempSync(join(tmpdir(), 'os-meta-env-row-db-')), 'meta.sqlite');
            roots.push(join(file, '..'));
            for (let boot = 0; boot < 2; boot += 1) {
                const booted = await bootShippers(order, file);
                try {
                    for (const [door, status, code] of await bareReads(booted.kernel, NONE)) {
                        expect([door, status, code]).toEqual([door, 409, 'RESOURCE_CONFLICT']);
                    }
                    const read = await get(booted.kernel, `/meta/dashboard/${NONE}`);
                    expect([...(read.body?.error?.details?.candidates ?? [])].map((c: any) => c.packageId).sort(), JSON.stringify(read.body))
                        .toEqual([SHIP_A, SHIP_B].sort());
                    expect(await storedRows(booted.engine, NONE)).toEqual([]);
                } finally {
                    await booted.kernel.shutdown();
                }
            }
        }, 240_000);
    });
});
