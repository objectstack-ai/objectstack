// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48246] A dashboard, a report and a list-view chart are refused at every
 * door that makes them live when their reader would be refused the dataset
 * they bind (`409`, ADR-0150 D3), and not otherwise.
 *
 * Each verdict is compared with the read itself (the
 * protocol's `resolveCallerPackageAddress`, which the dataset doors ask), so the two cannot
 * part. The rig is a real store and the real protocol, as in
 * `object-field-target.test.ts`.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation, judgeMetaItemSave } from '@objectstack/metadata-protocol';
import { SysMetadata, SysMetadataHistoryObject, SysMetadataAuditObject } from '@objectstack/platform-objects/metadata';

let home: string;
let priorHome: string | undefined;
beforeAll(() => {
    priorHome = process.env.OS_HOME;
    home = mkdtempSync(join(tmpdir(), 'os-dataset-binding-closure-'));
    process.env.OS_HOME = home;
});
afterAll(() => {
    if (priorHome === undefined) delete process.env.OS_HOME;
    else process.env.OS_HOME = priorHome;
    rmSync(home, { recursive: true, force: true });
});

const live: ObjectQL[] = [];
afterEach(async () => {
    while (live.length) {
        try { await live.pop()?.destroy(); } catch { /* noop */ }
    }
});

const TIMEOUT = 60_000;
const PKG = 'com.acme.visits';
/** Declared by `PKG`. */
const OTHER = 'com.acme.other';
/** Not declared by it. */
const STRANGER = 'com.acme.stranger';

type Item = { name: string } & Record<string, unknown>;
const thing: Item = { name: 'oth_thing', label: 'Thing', sharingModel: 'public_read_write', fields: { name: { type: 'text', label: 'Name' } } };
const dataset = (name: string): Item => ({
    name, label: name, object: thing.name,
    dimensions: [{ name: 'nm', label: 'N', field: 'name', type: 'string' }],
    measures: [{ name: 'cnt', label: 'C', aggregate: 'count' }],
});
const board = (ds: string, label = 'Board'): Item => ({
    name: 'vis_board', label, widgets: [{ id: 'kpi', type: 'metric', title: 'K', dataset: ds, values: ['cnt'] }],
});
const report = (ds: string, label = 'Report'): Item => ({ name: 'vis_report', label, type: 'summary', dataset: ds, rows: ['nm'], values: ['cnt'] });
/** A chart list view of `oth_thing`, which every dataset here counts. */
const charted = (ds: string): Item => ({
    name: 'oth_thing.vis_chart', object: 'oth_thing', viewKind: 'list', label: 'Chart',
    config: { type: 'chart', label: 'Chart', columns: ['name'], chart: { chartType: 'bar', dataset: ds, dimensions: ['nm'], values: ['cnt'] } },
});

async function boot() {
    const engine = new ObjectQL();
    live.push(engine);
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await engine.init();
    for (const system of [SysMetadata, SysMetadataHistoryObject, SysMetadataAuditObject]) {
        engine.registry.registerObject(system as any, 'objectstack-test');
    }
    (engine.registry as unknown as { logLevel: string }).logLevel = 'silent';
    await engine.syncSchemas();
    const p = new ObjectStackProtocolImplementation(engine as any, () => new Map()) as any;
    const install = (id: string, namespace: string, dependencies?: Record<string, string>) =>
        p.installPackage({ manifest: { id, name: namespace, version: '0.1.0', type: 'app', namespace, ...(dependencies ? { dependencies } : {}) } });
    await install(OTHER, 'oth');
    await install(STRANGER, 'str', { [OTHER]: '*' });
    await install(PKG, 'vis', { [OTHER]: '*' });
    const save = (type: string, item: Item, mode: 'draft' | 'publish' = 'publish', packageId = PKG) =>
        p.saveMetaItem({ type, name: item.name, item: structuredClone(item), mode, packageId });
    await save('object', thing, 'publish', OTHER);
    for (const [ns, packageId] of [['oth', OTHER], ['str', STRANGER], ['vis', PKG]] as const) {
        await save('dataset', dataset(`${ns}_ds`), 'publish', packageId);
    }
    const declare = (...ids: string[]) => p.updatePackage({ packageId: PKG, patch: { dependencies: Object.fromEntries(ids.map((id) => [id, '*'])) } });
    /** Does the read resolve the dataset for `PKG`? */
    const readable = (name: string): boolean => {
        try { p.resolveCallerPackageAddress({ type: 'dataset', name, callerPackageId: PKG }); return true; } catch (e) { expect((e as any).status).toBe(409); return false; }
    };
    const row = async (type: string, name: string) => ((await engine.find('sys_metadata', { where: { type, name }, context: { isSystem: true } })) ?? []) as any[];
    return { engine, p, install, save, declare, readable, row };
}

const caughtFrom = async (run: () => Promise<unknown>): Promise<any> => {
    try { await run(); } catch (e) { return e; }
    return undefined;
};
const expectRefused = (caught: any, rule: string, ...said: string[]) => {
    expect({ code: caught?.code, status: caught?.status }, caught?.message).toEqual({ code: 'INVALID_METADATA', status: 422 });
    expect(caught.issues?.map((i: any) => i.rule), JSON.stringify(caught.issues)).toEqual([rule]);
    for (const text of said) expect(JSON.stringify(caught.issues[0])).toContain(text);
};

const KINDS: ReadonlyArray<[string, string, (ds: string) => Item, string]> = [
    ['a dashboard', 'dashboard', board, 'widget-dataset-unknown'],
    ['a report', 'report', report, 'chart-dataset-unknown'],
    ['a chart list view', 'view', charted, 'chart-dataset-unknown'],
];

describe('[#48246] a dataset its reader is refused is refused when the item goes live', () => {
    it.each(KINDS)('%s on a dataset of an undeclared app: the draft saves, its publish and the live save are refused', async (_what, type, item, rule) => {
        const rig = await boot();
        const bound = item('str_ds');
        expect(rig.readable('str_ds')).toBe(false);
        await rig.save(type, bound, 'draft');
        const said = [`held by package \\"${STRANGER}\\"`, `add \\"${STRANGER}\\" to the \`dependencies\` of package \\"${PKG}\\"`];
        expectRefused(await caughtFrom(() => rig.p.publishMetaItem({ type, name: bound.name, packageId: PKG })), rule, ...said);
        expectRefused(await caughtFrom(() => rig.save(type, bound)), rule, ...said);
        const batch = await rig.p.publishPackageDrafts({ packageId: PKG });
        expect(batch.failed.map((f: any) => f.name)).toEqual([bound.name]);
        expect((await rig.row(type, bound.name)).map((r) => r.state)).toEqual(['draft']);
        // What the message says to do is what makes it pass.
        rig.declare(OTHER, STRANGER);
        await rig.p.publishMetaItem({ type, name: bound.name, packageId: PKG });
        expect(rig.readable('str_ds')).toBe(true);
    }, TIMEOUT);

    it.each(KINDS)('CONTROL: %s on a dataset of its own package or of a declared one goes live', async (_what, type, item) => {
        const rig = await boot();
        for (const ds of ['vis_ds', 'oth_ds']) {
            expect(rig.readable(ds)).toBe(true);
            await rig.save(type, item(ds));
        }
    }, TIMEOUT);

    it('a name two declared packages hold is refused, naming both', async () => {
        const rig = await boot();
        rig.declare(OTHER, STRANGER);
        for (const id of [OTHER, STRANGER]) {
            rig.engine.registry.registerItem('dataset', dataset('shared_ds'), 'name' as any, id);
        }
        expect(rig.readable('shared_ds')).toBe(false);
        expectRefused(await caughtFrom(() => rig.save('dashboard', board('shared_ds'))), 'widget-dataset-unknown', OTHER, STRANGER, 'depend on only one');
    }, TIMEOUT);

    it('a holder that depends on the package is not offered as a dependency: that would be a cycle', async () => {
        const rig = await boot();
        rig.p.updatePackage({ packageId: STRANGER, patch: { dependencies: { [OTHER]: '*', [PKG]: '*' } } });
        expectRefused(await caughtFrom(() => rig.save('report', report('str_ds'))), 'chart-dataset-unknown', 'would be a dependency cycle');
    }, TIMEOUT);

    it('an override is read as the app it overrides, so it is judged on what that app reaches', async () => {
        const rig = await boot();
        const PAIR = `${OTHER}.custom`;
        await rig.install(PAIR, 'oth_custom', { [OTHER]: '*' });
        // Shipped in the other app's code, as an override's base is.
        rig.engine.registerApp({ id: OTHER, name: 'other', version: '0.1.0', type: 'app', namespace: 'oth', dashboards: [{ ...board('oth_ds'), name: 'oth_board' }] } as any);
        const overriding = (ds: string): Item => ({ ...board(ds), name: 'oth_board', overrides: { package: OTHER, basedOn: '0.1.0' } });
        const said = [`overrides one of package \\"${OTHER}\\"`, `make a new dashboard in \\"${PAIR}\\"`];
        const planned = { type: 'dashboard', name: 'oth_board', item: overriding('oth_custom_ds'), mode: 'publish', packageId: PAIR, plannedDatasets: [dataset('oth_custom_ds')] };
        // Beside the dataset it binds: in an install that writes it next, in a batch, and once it is live.
        expectRefused(await caughtFrom(() => rig.p.saveMetaItem(planned)), 'widget-dataset-unknown', ...said);
        await rig.save('dataset', dataset('oth_custom_ds'), 'draft', PAIR);
        await rig.save('dashboard', overriding('oth_custom_ds'), 'draft', PAIR);
        const batch = await rig.p.publishPackageDrafts({ packageId: PAIR });
        expect(batch.failed.filter((f: any) => f.code !== 'BATCH_ABORTED').map((f: any) => f.name), JSON.stringify(batch)).toEqual(['oth_board']);
        await rig.p.publishMetaItem({ type: 'dataset', name: 'oth_custom_ds', packageId: PAIR });
        expectRefused(await caughtFrom(() => rig.save('dashboard', overriding('oth_custom_ds'), 'publish', PAIR)), 'widget-dataset-unknown', ...said);
        await rig.save('dashboard', overriding('oth_ds'), 'publish', PAIR);
    }, TIMEOUT);

    it('a chart on an object\'s own list view is judged on the object\'s save', async () => {
        const rig = await boot();
        const visit = (ds: string): Item => ({
            ...thing, name: 'vis_visit', label: 'Visit',
            listViews: { chart: { type: 'chart', label: 'Chart', columns: ['name'], chart: { chartType: 'bar', dataset: ds, dimensions: ['nm'], values: ['cnt'] } } },
        });
        rig.engine.registry.registerItem('dataset', { ...dataset('str_visits_ds'), object: 'vis_visit' }, 'name' as any, STRANGER);
        rig.engine.registry.registerItem('dataset', { ...dataset('oth_visits_ds'), object: 'vis_visit' }, 'name' as any, OTHER);
        expectRefused(await caughtFrom(() => rig.save('object', visit('str_visits_ds'))), 'chart-dataset-unknown', STRANGER);
        await rig.save('object', visit('oth_visits_ds'));
    }, TIMEOUT);

    it('CONTROL: a dataset of the platform, and one bound to no package, are not refused here', async () => {
        const rig = await boot();
        // The platform's packages load with the runtime, never through the install door.
        rig.engine.registry.installPackage({ id: 'com.objectstack.plugin-probe', name: 'probe', version: '0.1.0', type: 'plugin', namespace: 'sys' } as any, 'code');
        rig.engine.registry.registerItem('dataset', dataset('sys_probe_ds'), 'name' as any, 'com.objectstack.plugin-probe');
        expect(rig.readable('sys_probe_ds')).toBe(true);
        await rig.save('dashboard', board('sys_probe_ds'));
        rig.engine.registry.registerItem('dataset', dataset('loose_ds'), 'name' as any);
        await rig.save('dashboard', board('loose_ds'));
    }, TIMEOUT);

    it('an install is refused for a dataset its file does not bring, and not for one it does, whoever else holds it', async () => {
        const rig = await boot();
        const file = { id: 'com.vendor.trips', name: 'Trips', version: '1.0.0', type: 'app', namespace: 'trp', dashboards: [{ ...board('str_ds'), name: 'trp_board' }] };
        const caught = await caughtFrom(() => rig.p.importUnmanagedPackage({ manifest: file }));
        expect({ status: caught?.status, message: caught?.message }).toEqual({ status: 422, message: expect.stringContaining('widget-dataset-unknown') });
        // One it brings goes live with it. A name another package holds stops the install before its first write.
        const own = { ...file, dashboards: [{ ...board('trp_ds'), name: 'trp_board' }], datasets: [dataset('trp_ds')], dependencies: { [OTHER]: '*' } };
        expect((await rig.p.importUnmanagedPackage({ manifest: own })).copiedCount).toBe(2);
        const taken = { ...file, id: 'com.vendor.tours', namespace: 'tou', dashboards: [], datasets: [dataset('str_ds')] };
        const clash = await caughtFrom(() => rig.p.importUnmanagedPackage({ manifest: taken }));
        expect({ status: clash?.status, message: clash?.message }).toEqual({ status: 409, message: expect.stringContaining("already taken — dataset 'str_ds'") });
        // The check a customization file is put to before its install writes anything.
        const check = (more: object) => judgeMetaItemSave(rig.p, { type: 'dashboard', name: 'vis_board', item: board('str_ds'), mode: 'publish', packageId: PKG, ...more } as any, []);
        expect((await check({})).accepted).toBe(false);
        expect((await check({ plannedDatasets: [dataset('str_ds')] })).accepted).toBe(true);
    }, TIMEOUT);

    it('a dataset published in the same batch resolves', async () => {
        const rig = await boot();
        await rig.save('dashboard', board('vis_new_ds'), 'draft');
        await rig.save('dataset', dataset('vis_new_ds'), 'draft');
        const batch = await rig.p.publishPackageDrafts({ packageId: PKG });
        expect(batch.failed, JSON.stringify(batch)).toEqual([]);
    }, TIMEOUT);
});

describe('[#48246] what is live on such a dataset already', () => {
    /** Published while `PKG` declared the other app, which it no longer does. */
    const withHeldBoard = async () => {
        const rig = await boot();
        rig.declare(OTHER, STRANGER);
        await rig.save('dashboard', board('str_ds'));
        rig.declare(OTHER);
        return rig;
    };

    it('stays editable, and takes no second such dataset', async () => {
        const rig = await withHeldBoard();
        await rig.save('dashboard', board('str_ds', 'Renamed'));
        await rig.save('dashboard', board('str_ds', 'Renamed again'), 'draft');
        await rig.p.publishMetaItem({ type: 'dashboard', name: 'vis_board', packageId: PKG });
        await rig.save('dataset', dataset('str_two_ds'), 'publish', STRANGER);
        const two = board('str_ds');
        (two.widgets as unknown[]).push({ id: 'kpi2', type: 'metric', title: 'K2', dataset: 'str_two_ds', values: ['cnt'] });
        expectRefused(await caughtFrom(() => rig.save('dashboard', two)), 'widget-dataset-unknown', 'str_two_ds');
    }, TIMEOUT);

    it('is copied with its package as it stands', async () => {
        const rig = await withHeldBoard();
        const copy = await rig.p.duplicatePackage({ sourcePackageId: PKG, targetPackageId: 'com.acme.visits2', targetNamespace: 'vis2' });
        expect(copy.failed ?? [], JSON.stringify(copy)).toEqual([]);
    }, TIMEOUT);

    it('moves into a package as it stands', async () => {
        const rig = await withHeldBoard();
        const [row] = await rig.row('dashboard', 'vis_board');
        await rig.engine.update('sys_metadata', { package_id: null }, { where: { id: row.id }, context: { isSystem: true } } as any);
        const answer = await rig.p.moveIntoPackage({ targetPackageId: PKG, items: [{ type: 'dashboard', name: 'vis_board' }] });
        expect(answer.outcome, JSON.stringify(answer)).toBe('moved');
    }, TIMEOUT);

    it('is not brought back by a restore of an earlier version', async () => {
        const rig = await withHeldBoard();
        await rig.save('dashboard', board('vis_ds'));
        const caught = await caughtFrom(() => rig.p.rollbackMetaItem({ type: 'dashboard', name: 'vis_board', toVersion: 1, packageId: PKG }));
        expect({ status: caught?.status, message: caught?.message }).toEqual({ status: 422, message: expect.stringContaining('widget-dataset-unknown') });
    }, TIMEOUT);
});
