// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48282] A chart of a list view on a dataset of the same package, at the two
 * doors that write a package's items one at a time: the unmanaged install and
 * the duplicate. Objects and views are written before datasets, and a dataset
 * stands on an object, so the chart is judged with the datasets the same step
 * writes, dimensions and measures included.
 *
 * Pinned beside it: what neither the package nor the deployment holds is
 * refused in the same words as before, and a fault of a dataset is the
 * dataset's own, never that of the object it stands on.
 *
 * The rig is a real store (better-sqlite3 behind the real `ObjectQL`) and the
 * real protocol, as in `object-field-target.test.ts`.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadata, SysMetadataHistoryObject, SysMetadataAuditObject } from '@objectstack/platform-objects/metadata';

const live: ObjectQL[] = [];
afterEach(async () => {
    while (live.length) {
        try { await live.pop()?.destroy(); } catch { /* noop */ }
    }
});

const TIMEOUT = 60_000;
const SYSTEM = { isSystem: true };
type Item = Record<string, any>;

const object = (name: string, over: Item = {}): Item => ({
    name, label: name, sharingModel: 'public_read_write', fields: { name: { type: 'text', label: 'Name' } }, ...over,
});
const dataset = (name = 'trp_stops', over: Item = {}): Item => ({
    name, label: name, object: 'trp_stop',
    dimensions: [{ name: 'by_name', label: 'Name', field: 'name', type: 'string' }],
    measures: [{ name: 'stops', label: 'Stops', aggregate: 'count' }],
    ...over,
});
const chart = (over: Item = {}): Item => ({ chartType: 'bar', dataset: 'trp_stops', dimensions: ['by_name'], values: ['stops'], ...over });
const list = (over: Item = {}): Item => ({ type: 'chart', label: 'Chart', columns: ['name'], chart: chart(over) });
const view = (over: Item = {}): Item => ({ name: 'trp_stop.chart', object: 'trp_stop', viewKind: 'list', label: 'Chart', config: list(over) });
const charted = (over: Item = {}): Item => object('trp_stop', { listViews: { by_name: { name: 'by_name', ...list(over) } } });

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
    const install = (items: Record<string, Item[]>, request: Item = {}) => p.importUnmanagedPackage({
        manifest: { id: 'com.vendor.trips', name: 'Trips', version: '1.0.0', type: 'app', namespace: 'trp', ...structuredClone(items) }, ...request,
    });
    /** The live items of a package, by `type/name`. */
    const stored = async (packageId: string): Promise<Record<string, Item>> => Object.fromEntries(
        ((await engine.find('sys_metadata', { where: { package_id: packageId, state: 'active' }, context: SYSTEM })) as Item[])
            .map((row) => [`${row.type}/${row.name}`, typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata]),
    );
    /** What the history of an object says, oldest first. */
    const history = async (name: string): Promise<string[]> =>
        ((await engine.find('sys_metadata_history', { where: { type: 'object', name }, context: SYSTEM })) as Item[])
            .sort((a, b) => a.event_seq - b.event_seq).map((row) => row.change_note);
    return { p, install, stored, history };
}

const refusalOf = async (run: () => Promise<unknown>): Promise<any> => {
    try { await run(); } catch (e) { return e; }
    return undefined;
};

describe('[#48282] an unmanaged install of a package that charts its own dataset', () => {
    const COPY = 'com.vendor.trips-copy';

    it.each([
        ['a list view', { objects: [object('trp_stop')], viewItems: [view()] }],
        ['a list view of a view container', { objects: [object('trp_stop')], views: [{ list: { name: 'all_stops', data: { provider: 'object', object: 'trp_stop' }, ...list() } }] }],
        ["an object's own list view", { objects: [charted()] }],
    ] as Array<[string, Record<string, Item[]>]>)('installs: %s', async (_what, items) => {
        const rig = await boot();
        await rig.install({ ...items, datasets: [dataset()] });
        expect(Object.keys(await rig.stored(COPY))).toContain('dataset/trp_stops');
    }, TIMEOUT);

    it('installs under another namespace, the chart on the renamed dataset', async () => {
        const rig = await boot();
        await rig.install({ objects: [charted()], viewItems: [view()], datasets: [dataset()] }, { targetNamespace: 'tour' });
        const items = await rig.stored(COPY);
        expect(Object.keys(items).sort()).toEqual(['dataset/tour_stops', 'object/tour_stop', 'view/tour_stop.chart']);
        expect(items['object/tour_stop']!.listViews.by_name.chart.dataset).toBe('tour_stops');
        expect(items['view/tour_stop.chart']!.config.chart.dataset).toBe('tour_stops');
    }, TIMEOUT);

    it.each([
        ['dataset', { dataset: 'trp_nowhere' }, 'dataset', 'chart-dataset-unknown',
            'binds dataset "trp_nowhere", which resolves to no declared dataset — there is no data to render.'],
        ['dimension', { dimensions: ['by_day'] }, 'dimensions[0]', 'chart-dimension-unknown',
            '"by_day" is not a dimension declared by dataset "trp_stops". Post-ADR-0021 result rows are keyed by DIMENSION NAME, not the base field, '
            + 'so this axis renders with no categories.'],
        ['measure', { values: ['legs'] }, 'values[0]', 'chart-measure-unknown',
            '"legs" is not a measure declared by dataset "trp_stops", so this series comes back empty (result rows are keyed by measure name, not the base field)'],
    ] as Array<[string, Item, string, string, string]>)('still refuses a chart on a %s nobody holds, and leaves nothing behind', async (_what, over, at, rule, message) => {
        for (const [items, base] of [
            [{ objects: [object('trp_stop')], viewItems: [view(over)] }, 'views[0].config.chart'],
            [{ objects: [charted(over)] }, 'objects.trp_stop.listViews.by_name.chart'],
        ] as Array<[Record<string, Item[]>, string]>) {
            const rig = await boot();
            const refused = await refusalOf(() => rig.install({ ...items, datasets: [dataset()] }));
            expect({ code: refused?.code, status: refused?.status }, refused?.message).toEqual({ code: 'INVALID_METADATA', status: 422 });
            expect(refused.issues.map((i: Item) => [i.path, i.rule, i.message])).toEqual([[`${base}.${at}`, rule, message]]);
            expect(await rig.stored(COPY)).toEqual({});
        }
    }, TIMEOUT);

    it('still refuses a chart of a list view on a dataset of another object, whichever object is written first', async () => {
        const first = object('trp_first', { listViews: { by_name: { name: 'by_name', ...list() } } });
        for (const objects of [[first, object('trp_stop')], [object('trp_stop'), first]]) {
            const rig = await boot();
            const refused = await refusalOf(() => rig.install({ objects, datasets: [dataset()] }));
            expect(refused?.issues?.map((i: Item) => [i.path, i.rule]), refused?.message)
                .toEqual([['objects.trp_first.listViews.by_name.chart.dataset', 'list-view-chart-dataset-foreign-object']]);
        }
    }, TIMEOUT);

    it('a page with a chart on a dataset of the file is judged as before, without the dataset', async () => {
        const rig = await boot();
        await rig.install({
            objects: [object('trp_stop', { fields: { name: { type: 'text', label: 'Name' }, day: { type: 'date', label: 'Day' } } })],
            pages: [{ name: 'trp_home', label: 'Home', type: 'home', regions: [{ name: 'main', components: [{
                type: 'object-chart',
                properties: { chartType: 'bar', dataset: 'trp_stops', dimensions: ['by_name'], values: ['stops'], filter: { day: 'last_30_days' } },
            }] }] }],
            datasets: [dataset()],
        });
        expect(Object.keys(await rig.stored(COPY)).sort()).toEqual(['dataset/trp_stops', 'object/trp_stop', 'page/trp_home']);
    }, TIMEOUT);

    it('a fault of the dataset is refused at the dataset, not at the object it stands on', async () => {
        const rig = await boot();
        const refused = await refusalOf(() => rig.install({
            objects: [charted({ values: ['total'] })].map((o) => ({ ...o, fields: {
                ...o.fields, code: { type: 'text', label: 'Code', valueDomain: 'iso_4217_currency' },
                amount: { type: 'currency', label: 'Amount', currencyConfig: { currencyMode: 'record', currencyField: 'code' } },
            } })),
            datasets: [dataset('trp_stops', { measures: [{ name: 'total', label: 'Total', aggregate: 'sum', field: 'amount' }] })],
        }));
        expect(refused?.issues?.map((i: Item) => i.rule), refused?.message).toEqual(['measure-record-mode-ungrouped-refused']);
        expect(refused.message).toContain("dataset 'trp_stops' could not be written");
    }, TIMEOUT);
});

describe('[#48282] a duplicate of a package whose object charts its own dataset', () => {
    const SOURCE = 'com.acme.trips';
    const COPY = 'com.acme.tours';

    /** A package made here, its object charting a dataset that stands on it. */
    async function source(over: { chart?: Item } = {}) {
        const rig = await boot();
        const save = (packageId: string, type: string, item: Item) => rig.p.saveMetaItem({ type, name: item.name, item: structuredClone(item), mode: 'publish', packageId });
        await rig.p.installPackage({ manifest: { id: SOURCE, name: 'Trips', version: '1.0.0', type: 'app', namespace: 'trp' } });
        await rig.p.installPackage({ manifest: { id: 'com.acme.other', name: 'Other', version: '1.0.0', type: 'app', namespace: 'oth', dependencies: { [SOURCE]: '*' } } });
        rig.p.updatePackage({ packageId: SOURCE, patch: { dependencies: { 'com.acme.other': '*' } } });
        await save(SOURCE, 'object', object('trp_stop'));
        await save(SOURCE, 'dataset', dataset());
        await save('com.acme.other', 'dataset', dataset('oth_stops'));
        await save(SOURCE, 'object', charted(over.chart));
        const duplicate = () => rig.p.duplicatePackage({ sourcePackageId: SOURCE, targetPackageId: COPY, targetNamespace: 'tour' });
        return { ...rig, save, duplicate };
    }

    it('copies both, the chart on the renamed dataset', async () => {
        const rig = await source();
        const answer = await rig.duplicate();
        expect(answer.failed, JSON.stringify(answer)).toEqual([]);
        const items = await rig.stored(COPY);
        expect(Object.keys(items).sort()).toEqual(['dataset/tour_stops', 'object/tour_stop']);
        expect(items['object/tour_stop']!.listViews.by_name.chart.dataset).toBe('tour_stops');
        expect(items['dataset/tour_stops']!.object).toBe('tour_stop');
    }, TIMEOUT);

    it('a chart on a dataset of a third package stays refused: it is not copied, and stands on the original object', async () => {
        const rig = await source({ chart: { dataset: 'oth_stops' } });
        const answer = await rig.duplicate();
        expect(answer.copied).toEqual([]);
        expect(answer.failed.find((f: Item) => f.type === 'object').error)
            .toBe('object/tour_stop failed author-time validation: 1 issue — objects.tour_stop.listViews.by_name.chart.dataset [list-view-chart-dataset-foreign-object]');
        expect(await rig.stored(COPY)).toEqual({});
    }, TIMEOUT);

    it('an object whose dataset could not be copied is taken back, and the answer names both', async () => {
        const rig = await source();
        const save = rig.p.saveMetaItem.bind(rig.p);
        rig.p.saveMetaItem = async (request: Item) => {
            if (request.type === 'dataset') throw Object.assign(new Error('no dataset today'), { code: 'INVALID_METADATA', status: 422 });
            return save(request);
        };
        const answer = await rig.duplicate();
        expect(answer.copied).toEqual([]);
        const errors = Object.fromEntries(answer.failed.map((f: Item) => [`${f.type}/${f.name}`, f.error]));
        expect(errors['dataset/trp_stops']).toBe('no dataset today');
        expect(errors['object/trp_stop']).toBe(
            "the copy 'tour_stop' charts dataset 'tour_stops' at `listViews.by_name.chart.dataset`, but this duplicate did not write 'tour_stops' "
            + "(the copy of dataset 'trp_stops' is in failed[]), so the copy was withdrawn with it; fix that dataset, then copy again.",
        );
        expect(await rig.stored(COPY)).toEqual({});
        const history = await rig.history('tour_stop');
        expect(history.at(-1)).toBe('undo the copy of object/trp_stop: a dataset it names was not copied');
    }, TIMEOUT);

    it('copied again over its copy, a chart is judged by the dataset the source has now, not by the one copied before', async () => {
        const rig = await source();
        // The first copy holds no chart yet, so it was made before this change too.
        await rig.save(SOURCE, 'object', object('trp_stop'));
        expect((await rig.duplicate()).failed).toEqual([]);
        await rig.save(SOURCE, 'object', charted());
        await rig.save(SOURCE, 'dataset', dataset('trp_stops', { dimensions: [{ name: 'by_title', label: 'Title', field: 'name', type: 'string' }] }));
        const answer = await rig.duplicate();
        expect(answer.copied.map((c: Item) => `${c.type}/${c.name}`)).toEqual(['dataset/tour_stops']);
        expect(answer.failed.map((f: Item) => [f.type, f.name, f.error])).toEqual([['object', 'trp_stop',
            'object/tour_stop failed author-time validation: 1 issue — objects.tour_stop.listViews.by_name.chart.dimensions[0] [chart-dimension-unknown]']]);
    }, TIMEOUT);
});
