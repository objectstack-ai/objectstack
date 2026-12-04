// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #7529 — a dashboard widget dataset binding that names nothing, refused at
 * PUBLISH, end to end through `saveMetaItem` / `publishMetaItem`.
 *
 * ## What is being pinned
 *
 * The card's measured symptom: a widget bound to a dataset that exists nowhere
 * answered `200` on both save and publish, with referential integrity enforced
 * only at runtime (a visible error on the live board). Root cause, measured
 * rather than inherited: `validateWidgetBindings` provably catches this body
 * and was never invoked, because `dashboard` was not a runtime-gated type.
 *
 * The maintainer's 2026-08-12 ruling (option B): allow at save, refuse at
 * publish — a DRAFT may hold a forward reference to a dataset not yet
 * authored; publishing asserts the board works, with the offending key path
 * named, never a 200. Both halves are pinned below, because the ruling is a
 * boundary in each direction: refusing the draft would destroy the "widget
 * first, dataset second" authoring flow the decision deliberately preserved.
 *
 * ## The thread-through is load-bearing (why the legit-board test matters)
 *
 * The gate resolves bindings against the LIVE dataset universe —
 * `listCollection('dataset', 'datasets')` in `assertRuntimeAuthoringRules`,
 * carried as `RuntimeStackContext.datasets`. Without that thread-through a
 * per-write snapshot holds no datasets at all and every widget on a fully
 * legitimate board reads as dangling (3 phantom `widget-dataset-unknown`
 * errors measured on a 3-widget board). The "publishes a legitimate board"
 * test below is therefore the DISCRIMINATING one: it fails with phantom
 * refusals if the datasets ever stop reaching the gate, which is exactly the
 * wired-and-running-on-nothing state (#4449) that cannot be caught by
 * asserting refusals alone.
 *
 * Harness: the real repository write path over a stub engine — the same shape
 * as `protocol.runtime-authoring-gate.test.ts`, because a gate INSIDE
 * `saveMetaItem` cannot be tested against a harness that mocks `saveMetaItem`.
 * Assertions on the throwing surface follow the ADR-0112 envelope discipline:
 * `code` AND `status` together, never a bare `rejects.toThrow()`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// The producer's OWN write-verb dispatch decisions (#4550 delete / #5480
// update), so the fake engine below cannot accept a call ObjectQL refuses.
// Imported from `@objectstack/metadata-core` and not from
// `@objectstack/objectql`: objectql DEPENDS ON this package, so that import
// would close a dependency cycle turbo rejects outright (#5619).
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch, assertEngineFindOnePredicate } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from './protocol.js';
// Pays these dist-resolved deps' first load at collection, never inside a clocked case.
import '@objectstack/lint';

// ─────────────────────────────────────────────────────────────────────────────
// Fixtures — every one of them Zod-valid, so the refusal under test is the one
// being measured and not a schema failure wearing its clothes. (`saveMetaItem`
// runs `DashboardSchema.safeParse` BEFORE this gate; `dataset` is a required
// widget key, so an invalid fixture would 422 with `failed spec validation`
// and the test would pass for the wrong reason.)
// ─────────────────────────────────────────────────────────────────────────────

/** The card's body: a widget whose dataset binding names nothing. */
const danglingBoard = () => ({
    name: 'ops_board',
    label: 'Ops Board',
    widgets: [
        {
            id: 'kpi_orders',
            type: 'metric',
            title: 'Orders',
            dataset: 'no_such_dataset_xyz',
            values: ['order_count'],
        },
    ],
});

/** A fully legitimate 3-widget board bound to the registry's real dataset. */
const legitBoard = () => ({
    name: 'ops_board',
    label: 'Ops Board',
    widgets: [
        { id: 'kpi_orders', type: 'metric', title: 'Orders', dataset: 'orders_ds', values: ['order_count'] },
        {
            id: 'by_status',
            type: 'bar',
            title: 'By Status',
            dataset: 'orders_ds',
            dimensions: ['status'],
            values: ['order_count'],
        // ⚠️ The `chartConfig` on these two widgets carried `type` / `xAxis` /
        // `yAxis` / `series`, which are refused on a dataset-bound widget since the
        // chart-structure ownership ruling (ADR-0021; 2026-09-12): the dataset
        // decides which series exist and which column each one reads. The board is
        // still a legitimate three-widget board — the bindings it used to restate
        // are the `dimensions` / `values` on the very same widgets — so the fixture
        // keeps an APPEARANCE `chartConfig` rather than dropping the key, which is
        // what keeps this fixture exercising the key at all.
            chartConfig: { title: 'By Status', showLegend: false },
        },
        {
            id: 'by_region',
            type: 'donut',
            title: 'By Region',
            dataset: 'orders_ds',
            dimensions: ['region'],
            values: ['order_count'],
            chartConfig: { title: 'By Region' },
        },
    ],
});

interface Row {
    id: string;
    type: string;
    name: string;
    organization_id: string | null;
    state: string;
    metadata: string;
    checksum?: string;
}

const keyOf = (w: Record<string, unknown>) =>
    `${w.type}|${w.name}|${w.organization_id ?? '__env__'}|${w.state ?? 'active'}`;

/** The writable package a new board or report is saved into; it declares no dependencies. */
const TEST_PKG = 'test_pkg';

function makeStubEngine() {
    // ⚠️ Keyed BY TABLE, and that is a correctness property of this harness
    // rather than tidiness. One flat row map answers a read of `sys_metadata`
    // with rows the protocol wrote to `sys_metadata_history` and
    // `sys_metadata_commit`: a DRAFT save appends a history row carrying no
    // `state`, the declared `defaultValue: 'active'` modelled below fills it
    // in, and the draft comes back as an ACTIVE metadata row. Measured in
    // #16223, where one assertion's polarity was the only thing that caught it.
    const tables = new Map<string, Map<string, Row>>();
    const tableOf = (table: string): Map<string, Row> => {
        const existing = tables.get(table);
        if (existing) return existing;
        const created = new Map<string, Row>();
        tables.set(table, created);
        return created;
    };
    /** The store table these tests assert on; the journals get their own. */
    const rows = tableOf('sys_metadata');
    let nextId = 0;
    const findRow = (table: string, w: Record<string, unknown>): { key: string; row: Row } | null => {
        if (w.id !== undefined) {
            for (const [k, r] of tableOf(table)) if (r.id === w.id) return { key: k, row: r };
            return null;
        }
        for (const [k, r] of tableOf(table)) {
            if (w.type !== undefined && r.type !== w.type) continue;
            if (w.name !== undefined && r.name !== w.name) continue;
            if (w.organization_id !== undefined && r.organization_id !== w.organization_id) continue;
            if (w.state !== undefined && r.state !== w.state) continue;
            return { key: k, row: r };
        }
        return null;
    };
    const engine: any = {
        async findOne(table: string, opts: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(table, opts);
            return findRow(table, opts.where)?.row ?? null;
        },
        async find(table: string, opts: { where: Record<string, unknown> }) {
            return Array.from(tableOf(table).values()).filter((r) => {
                if (opts.where.type && r.type !== opts.where.type) return false;
                if (opts.where.organization_id !== undefined
                    && r.organization_id !== opts.where.organization_id) return false;
                if (opts.where.state && r.state !== opts.where.state) return false;
                return true;
            });
        },
        async insert(table: string, data: Record<string, unknown>) {
            nextId += 1;
            const row = { id: `r_${nextId}`, ...(data as any) } as Row;
            tableOf(table).set(keyOf(data), row);
            return { id: row.id };
        },
        async update(table: string, data: Record<string, unknown>, opts: { where: Record<string, unknown> }) {
            assertEngineUpdateDispatch(data, opts);
            const found = findRow(table, opts.where);
            if (!found) return { id: null };
            tableOf(table).set(found.key, { ...found.row, ...(data as any) });
            return { id: found.row.id };
        },
        async delete(table: string, opts: { where: Record<string, unknown> }) {
            assertEngineDeleteDispatch(opts);
            const found = findRow(table, opts.where);
            if (!found) return { deleted: 0 };
            tableOf(table).delete(found.key);
            return { deleted: 1 };
        },
        registry: {
            registerItem: () => {},
            registerObject: () => {},
            // The live resolution universe — objects AND datasets, the
            // collection this card threads through to the gate. The dataset is
            // exactly what the legit board binds; the dangling board names
            // something that is not here, which is the whole defect.
            listItems: (type: string) => {
                if (type === 'object') {
                    return [{
                        name: 'orders',
                        fields: [
                            { name: 'amount', type: 'number' },
                            { name: 'status', type: 'text' },
                            { name: 'region', type: 'text' },
                        ],
                    }];
                }
                if (type === 'dataset') {
                    return [{
                        name: 'orders_ds',
                        object: 'orders',
                        dimensions: [
                            { name: 'status', field: 'status' },
                            { name: 'region', field: 'region' },
                        ],
                        measures: [{ name: 'order_count', aggregate: 'count' }],
                    }];
                }
                return [];
            },
            getItem: () => undefined,
            // [#38174] installs {@link TEST_PKG}: a new item is saved into a
            // writable package (ADR-0070 D1).
            getPackage: (id: string) => (id === TEST_PKG ? { manifest: { id } } : undefined),
        },
    };
    return { engine, rows, tableOf };
}

/** A protocol on the ordinary tenant posture (environment id, default channel). */
function makeProtocol() {
    const { engine, rows, tableOf } = makeStubEngine();
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map(), 'env_test');
    return { protocol: protocol as any, engine, rows, tableOf };
}

const dashboardRows = (rows: Map<string, Row>) =>
    Array.from(rows.values()).filter((r) => r.type === 'dashboard');

const save = (protocol: any, item: unknown, extra: Record<string, unknown> = {}) =>
    protocol.saveMetaItem({ type: 'dashboard', name: 'ops_board', item, ...extra });

describe('dashboard dataset bindings at the publish door (#7529)', () => {
    let warn: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;
    });
    afterEach(() => {
        warn.mockRestore();
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;
    });

    // ── The refusal: never 200 on a publish of a board that cannot render ──

    it('REFUSES an ACTIVE save of the dangling board with a located 422', async () => {
        const { protocol, rows } = makeProtocol();

        const err = await save(protocol, danglingBoard()).catch((e: any) => e);

        // The ADR-0112 envelope — code AND status, never a bare throw: the
        // unfixed door does not throw at all, so a throw-only assertion would
        // report "the promise resolved" and never "the envelope is missing".
        expect(err).toBeInstanceOf(Error);
        expect(err.status).toBe(422);
        expect(err.code).toBe('INVALID_METADATA');

        // The ruling's own words: refuse "with the offending key path named".
        const issue = err.issues.find((i: any) => i.rule === 'widget-dataset-unknown');
        expect(issue, `issues: ${JSON.stringify(err.issues)}`).toBeDefined();
        expect(issue.path).toBe('dashboards[0].widgets[0]');
        expect(issue.message).toMatch(/no_such_dataset_xyz/);
        expect(issue.hint.length).toBeGreaterThan(10);

        // Which rules produced the verdict — "clean" and "nothing ran" stay
        // distinguishable from the outside.
        expect(err.rulesRun).toContain('validateWidgetBindings');

        // And nothing landed. The card's symptom was a 200 that persisted.
        expect(dashboardRows(rows)).toEqual([]);
    });

    // ── Option B's other half: a draft may hold a forward reference ──

    it('lets the identical body through as a DRAFT — the forward-reference workflow', async () => {
        const { protocol, rows } = makeProtocol();

        const result = await save(protocol, danglingBoard(), { mode: 'draft', packageId: TEST_PKG });

        expect(
            result.success,
            `the 2026-08-12 ruling chose refuse-at-publish PRECISELY so an author can build the ` +
                `widget first and the dataset second — a draft makes no claim to work (#4463 D1).`,
        ).toBe(true);
        const states = dashboardRows(rows).map((r) => r.state);
        expect(states).toContain('draft');
        expect(states, 'a draft save must not mint an active row').not.toContain('active');
    });

    it('gates the draft→active PROMOTION, so the draft door is not a bypass', async () => {
        const { protocol } = makeProtocol();
        await save(protocol, danglingBoard(), { mode: 'draft', packageId: TEST_PKG });

        const err = await protocol
            .publishMetaItem({ type: 'dashboard', name: 'ops_board' })
            .catch((e: any) => e);

        expect(
            err?.status,
            `publish IS the verb the ruling gates — Studio saves ?mode=draft and POSTs /publish on ` +
                `every edit, so an ungated promotion would be the card's 200-on-publish unchanged.`,
        ).toBe(422);
        expect(err.code).toBe('INVALID_METADATA');
        expect(err.issues.map((i: any) => i.rule)).toContain('widget-dataset-unknown');
    });

    // ── The thread-through is live: a legitimate board still publishes ──

    it('publishes a fully legitimate 3-widget board — the datasets really reach the gate', async () => {
        const { protocol, rows } = makeProtocol();

        const result = await save(protocol, legitBoard(), { packageId: TEST_PKG });

        expect(
            result.success,
            `a refusal here means the dataset universe did not reach the gate ` +
                `(listCollection('dataset','datasets') → RuntimeStackContext.datasets) and every ` +
                `binding read as dangling — the 3-phantom state that would 422 every legitimate ` +
                `dashboard publish in the product: ${JSON.stringify(result)}`,
        ).toBe(true);
        expect(dashboardRows(rows).length).toBe(1);
    });

    it('publishes a clean draft of the same legitimate board', async () => {
        const { protocol } = makeProtocol();
        await save(protocol, legitBoard(), { mode: 'draft', packageId: TEST_PKG });
        const result = await protocol.publishMetaItem({ type: 'dashboard', name: 'ops_board' });
        expect(result.success).toBe(true);
    });

    // ── The workflow the ruling preserved, end to end ──

    it('draft with a forward reference → dataset appears → publish succeeds', async () => {
        // The authoring flow option B exists for, in one test: the draft holds
        // a reference that resolves to nothing YET; once the registry knows the
        // dataset, publishing the same draft succeeds without edits.
        const { engine, rows } = makeStubEngine();
        const datasets: unknown[] = [];
        const realListItems = engine.registry.listItems;
        engine.registry.listItems = (type: string) =>
            type === 'dataset' ? datasets : realListItems(type);
        const protocol: any = new ObjectStackProtocolImplementation(engine, () => new Map(), 'env_test');

        await protocol.saveMetaItem({
            type: 'dashboard', name: 'ops_board', item: legitBoard(), mode: 'draft', packageId: TEST_PKG,
        });

        // Publishing while the dataset does not exist anywhere: refused.
        const err = await protocol
            .publishMetaItem({ type: 'dashboard', name: 'ops_board' })
            .catch((e: any) => e);
        expect(err?.status).toBe(422);
        expect(err.issues.map((i: any) => i.rule)).toContain('widget-dataset-unknown');

        // The dataset gets authored; the same draft now publishes untouched.
        // (Only `success` is asserted — the stub engine defaults an absent
        // `state` to active in its row key, so the state FIELD is not a
        // faithful readback surface here; the refusal-then-success flip is the
        // behaviour under test.)
        datasets.push(...realListItems('dataset'));
        const result = await protocol.publishMetaItem({ type: 'dashboard', name: 'ops_board' });
        expect(result.success).toBe(true);
        expect(dashboardRows(rows).length).toBeGreaterThan(0);
    });
});

// ─────────────────────────────────────────────────────────────────────────────
// #29900 — a report's `runtimeFilter` keys, at the same publish door
// ─────────────────────────────────────────────────────────────────────────────
//
// The card's reproduction through the same harness: a report whose
// `runtimeFilter` names a field its dataset's object lacks is refused at the
// PUBLISH of its draft, at the key's path, by `report-filter-field-unknown` —
// the report half of `widget-filter-field-unknown`, whose dashboard control on
// the same dataset is pinned unchanged beside it. The registry universe gains
// one dataset over `orders` whose dimension is named APART from the field it
// reads, so "a dimension key is accepted" is a different fact from "a field key
// is accepted".

/** The harness, with `orders_states` (dimension `state` over field `status`) added. */
function makeReportProtocol() {
    const { engine, rows } = makeStubEngine();
    const realListItems = engine.registry.listItems;
    engine.registry.listItems = (type: string) =>
        type === 'dataset'
            ? [
                ...realListItems('dataset'),
                {
                    name: 'orders_states',
                    object: 'orders',
                    dimensions: [{ name: 'state', field: 'status' }],
                    measures: [{ name: 'amount_sum', aggregate: 'sum', field: 'amount' }],
                },
            ]
            : realListItems(type);
    const protocol: any = new ObjectStackProtocolImplementation(engine, () => new Map(), 'env_test');
    return { protocol, rows };
}

/** The card's report body, step 2 of its reproduction. */
const filteredReport = (runtimeFilter: Record<string, unknown>) => ({
    name: 'orders_report',
    label: 'Bad',
    type: 'summary',
    dataset: 'orders_states',
    values: ['amount_sum'],
    rows: ['state'],
    runtimeFilter,
});

/** Draft PUT, then POST publish: the two calls the card's reproduction makes. */
async function draftThenPublish(type: 'report' | 'dashboard', name: string, item: unknown) {
    const { protocol, rows } = makeReportProtocol();
    const draft = await protocol.saveMetaItem({ type, name, item, mode: 'draft', packageId: TEST_PKG });
    const published = await protocol.publishMetaItem({ type, name }).catch((e: any) => e);
    return { draft, published, rows };
}

describe('#29900 — a report `runtimeFilter` key resolves at the publish door', () => {
    let warn: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;
    });
    afterEach(() => {
        warn.mockRestore();
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;
    });

    it('the card\'s repro: the draft saves, the publish is REFUSED 422 naming the key\'s path', async () => {
        const { draft, published, rows } = await draftThenPublish('report', 'orders_report', filteredReport({ no_such_field: 'x' }));

        expect(draft.success, 'a draft makes no claim to work (#4463 D1)').toBe(true);
        expect(published).toBeInstanceOf(Error);
        expect(published.status).toBe(422);
        expect(published.code).toBe('INVALID_METADATA');
        const issue = published.issues.find((i: any) => i.rule === 'report-filter-field-unknown');
        expect(issue, `issues: ${JSON.stringify(published.issues)}`).toBeDefined();
        expect(issue.path).toBe('reports[0].runtimeFilter.no_such_field');
        expect(published.rulesRun).toContain('validateReferenceIntegrity');
        expect(Array.from(rows.values()).filter((r) => r.type === 'report').map((r) => r.state)).not.toContain('active');
    });

    it('an ACTIVE save of the same body is refused the same way', async () => {
        const { protocol, rows } = makeReportProtocol();
        const err = await protocol
            .saveMetaItem({ type: 'report', name: 'orders_report', item: filteredReport({ no_such_field: 'x' }) })
            .catch((e: any) => e);
        expect(err.status).toBe(422);
        expect(err.code).toBe('INVALID_METADATA');
        expect(err.issues.map((i: any) => [i.rule, i.path])).toContainEqual([
            'report-filter-field-unknown',
            'reports[0].runtimeFilter.no_such_field',
        ]);
        expect(Array.from(rows.values()).filter((r) => r.type === 'report')).toEqual([]);
    });

    it.each([
        ['a field of the object', { status: 'open' }],
        ['a dimension of the dataset', { state: 'open' }],
        ['a system column under `$` operators', { $and: [{ created_at: { $gte: '{today}' } }, { amount: { $gt: 1 } }] }],
    ])('CONTROL — %s publishes', async (_label, filter) => {
        const { draft, published } = await draftThenPublish('report', 'orders_report', filteredReport(filter));
        expect(draft.success).toBe(true);
        expect(published.success, JSON.stringify(published?.issues ?? published)).toBe(true);
    });

    it('CONTROL — the dashboard twin on the same dataset is unchanged: refused 422 at its path', async () => {
        const board = {
            name: 'orders_board',
            label: 'Bad',
            widgets: [{ id: 'w1', type: 'metric', title: 'T', dataset: 'orders_states', values: ['amount_sum'], filter: { no_such_field: 'x' } }],
        };
        const { draft, published } = await draftThenPublish('dashboard', 'orders_board', board);
        expect(draft.success).toBe(true);
        expect(published.status).toBe(422);
        expect(published.code).toBe('INVALID_METADATA');
        expect(published.issues.map((i: any) => [i.rule, i.path])).toContainEqual([
            'widget-filter-field-unknown',
            'dashboards[0].widgets[0].filter.no_such_field',
        ]);
    });
});

// ─────────────────────────────────────────────────────────────────────────────
// #30005 — another package's dataset, under the written package's closure
// ─────────────────────────────────────────────────────────────────────────────
//
// The filer's reproduction at the door: a runtime package (`app.runtime`, which
// declares no dependency on the showcase) saves a dashboard on
// `showcase_task_metrics`, a dataset the showcase package ships over its own
// `showcase_task`. The write names its package, so the gate narrows `objects`
// to that package's closure; `datasets` stays whole. Before the fix the dataset
// resolved, its object did not, and the misspelled key saved `200`.

const RUNTIME_PKG = 'app.runtime';

/** The harness, with a showcase-stamped object and dataset and an installed runtime package. */
function makeClosureProtocol() {
    const { engine, rows } = makeStubEngine();
    const realListItems = engine.registry.listItems;
    engine.registry.listItems = (type: string) => {
        if (type === 'object') {
            return [
                ...realListItems('object'),
                {
                    name: 'showcase_task',
                    _packageId: 'com.example.showcase',
                    fields: [
                        { name: 'name', type: 'text' },
                        { name: 'status', type: 'text' },
                    ],
                },
            ];
        }
        if (type === 'dataset') {
            return [
                ...realListItems('dataset'),
                {
                    name: 'showcase_task_metrics',
                    object: 'showcase_task',
                    _packageId: 'com.example.showcase',
                    dimensions: [{ name: 'status', field: 'status' }],
                    measures: [{ name: 'task_count', aggregate: 'count' }],
                },
            ];
        }
        return realListItems(type);
    };
    // The written package is installed and declares no dependencies, so its
    // closure is itself plus platform and unpackaged rows.
    (engine.registry as any).getPackage = (id: string) =>
        id === RUNTIME_PKG ? { manifest: { id: RUNTIME_PKG } } : undefined;
    const protocol: any = new ObjectStackProtocolImplementation(engine, () => new Map(), 'env_test');
    return { protocol, rows };
}

const crossPackageBoard = (filter: Record<string, unknown>) => ({
    name: 'runtime_ops_board',
    label: 'Runtime Ops',
    widgets: [
        { id: 'tasks', type: 'metric', title: 'Tasks', dataset: 'showcase_task_metrics', values: ['task_count'], filter },
    ],
});

describe('#30005 — a filter key on another package\'s dataset, under the written package\'s closure', () => {
    let warn: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;
    });
    afterEach(() => {
        warn.mockRestore();
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;
    });

    it('the filer\'s repro: the save is REFUSED 422 INVALID_METADATA at the widget path, and nothing is stored', async () => {
        const { protocol, rows } = makeClosureProtocol();
        const err = await protocol
            .saveMetaItem({ type: 'dashboard', name: 'runtime_ops_board', item: crossPackageBoard({ no_such_field: 'x' }), packageId: RUNTIME_PKG })
            .then(() => null, (e: any) => e);
        expect({ status: err?.status, code: err?.code }).toEqual({ status: 422, code: 'INVALID_METADATA' });
        expect(err.issues.map((i: any) => [i.rule, i.path])).toContainEqual([
            'widget-filter-field-unknown',
            'dashboards[0].widgets[0].filter.no_such_field',
        ]);
        expect(dashboardRows(rows).filter((r) => r.state === 'active')).toEqual([]);
    });

    it('CONTROL — a key the dataset\'s object has saves under the same closure', async () => {
        const { protocol, rows } = makeClosureProtocol();
        const saved = await protocol.saveMetaItem({
            type: 'dashboard', name: 'runtime_ops_board', item: crossPackageBoard({ status: 'done' }), packageId: RUNTIME_PKG,
        });
        expect(saved.success, JSON.stringify(saved?.issues ?? saved)).toBe(true);
        expect(dashboardRows(rows).map((r) => r.state)).toContain('active');
    });
});

// ─────────────────────────────────────────────────────────────────────────────
// #30006 — a bare filter key naming a dataset dimension or measure, same door
// ─────────────────────────────────────────────────────────────────────────────
//
// The dataset door binds a bare key naming a DIMENSION through that
// dimension's field (`state` → `status = ?`), so a widget filter keyed on it
// now publishes, as the report twin's already did. A key naming a MEASURE is
// refused by both rules with its own message: the door would compile
// `amount_sum > 100` to the row-level `amount > 100`, never a filter on the
// total. Same harness and `orders_states` dataset as the #29900 block.

const stateBoard = (filter: Record<string, unknown>) => ({
    name: 'orders_board',
    label: 'Orders',
    widgets: [{ id: 'w1', type: 'metric', title: 'T', dataset: 'orders_states', values: ['amount_sum'], filter }],
});

describe('#30006 — dataset dimension and measure filter keys at the publish door', () => {
    let warn: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;
    });
    afterEach(() => {
        warn.mockRestore();
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;
    });

    it('a widget filter keyed on a dimension name publishes', async () => {
        const { draft, published } = await draftThenPublish('dashboard', 'orders_board', stateBoard({ state: 'open' }));
        expect(draft.success).toBe(true);
        expect(published.success, JSON.stringify(published?.issues ?? published)).toBe(true);
    });

    it('a report runtimeFilter keyed on a measure name is REFUSED 422 with the measure message', async () => {
        const { published, rows } = await draftThenPublish(
            'report', 'orders_report', filteredReport({ amount_sum: { $gt: 100 } }),
        );
        expect(published).toBeInstanceOf(Error);
        expect(published.status).toBe(422);
        expect(published.code).toBe('INVALID_METADATA');
        const issue = published.issues.find((i: any) => i.rule === 'report-filter-field-unknown');
        expect(issue, `issues: ${JSON.stringify(published.issues)}`).toBeDefined();
        expect(issue.path).toBe('reports[0].runtimeFilter.amount_sum');
        expect(issue.message).toContain('names a measure of dataset "orders_states"');
        expect(Array.from(rows.values()).filter((r) => r.type === 'report').map((r) => r.state)).not.toContain('active');
    });

    it('the widget twin refuses the same measure key the same way', async () => {
        const { published } = await draftThenPublish('dashboard', 'orders_board', stateBoard({ amount_sum: { $gt: 100 } }));
        expect(published.status).toBe(422);
        expect(published.code).toBe('INVALID_METADATA');
        const issue = published.issues.find((i: any) => i.rule === 'widget-filter-field-unknown');
        expect(issue?.path).toBe('dashboards[0].widgets[0].filter.amount_sum');
        expect(issue.message).toContain('names a measure of dataset "orders_states"');
    });

    it('CONTROL — an unknown key on the dimension board is still refused as unknown', async () => {
        const { published } = await draftThenPublish('dashboard', 'orders_board', stateBoard({ state: 'open', no_such_field: 'x' }));
        expect(published.status).toBe(422);
        expect(published.code).toBe('INVALID_METADATA');
        expect(published.issues.map((i: any) => [i.rule, i.path])).toEqual([
            ['widget-filter-field-unknown', 'dashboards[0].widgets[0].filter.no_such_field'],
        ]);
    });
});

// ─────────────────────────────────────────────────────────────────────────────
// #16225 — the stub answers the table it was asked about, and only that one
// ─────────────────────────────────────────────────────────────────────────────
//
// This block is what makes the table-keying above a MEASUREMENT rather than a
// rename. Every other test in this file passes identically with the tables
// merged back into one map, because none of them reads `sys_metadata` as a
// table — which is exactly how the shape survived in eight harnesses.
//
// The incident it pins is #16223's: one save writes `sys_metadata`,
// `sys_metadata_history` and `sys_metadata_audit`, all three addressed to the
// same `(type, name)`, and the two journal rows carry no `state` of their own.
// A flat map hands them back to a `sys_metadata` read; a harness that also
// models `sys_metadata.state`'s declared `defaultValue: 'active'` — correctly,
// which is what made it convincing — serves a DRAFT-only artifact back as an
// ACTIVE metadata row.
describe('#16225 a `sys_metadata` read is not answered from the journal tables', () => {
    let warn: ReturnType<typeof vi.spyOn>;
    beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
    afterEach(() => { warn.mockRestore(); });

    it('serves the store row only, never the history/audit rows the same save wrote', async () => {
        const { protocol, engine, tableOf } = makeProtocol();

        const saved = await save(protocol, legitBoard(), { mode: 'draft', packageId: TEST_PKG });
        expect(saved.success).toBe(true);
        expect(saved.state, 'the artifact exists as a DRAFT and nothing else').toBe('draft');

        // The firing control. If one save ever stops writing the journals, the
        // read below is measuring an empty universe rather than a separation,
        // and this line says so instead of going quietly green. It is read
        // through `tableOf`, so it stays satisfied under a re-merge — the pin
        // and not the control is what a re-merge is meant to break.
        const journal = [
            ...tableOf('sys_metadata_history').values(),
            ...tableOf('sys_metadata_audit').values(),
            // `Partial<Row>` and not `Record<string, unknown>`: `Row` declares no
            // index signature, so that widening is a TS2352, and `Partial` is
            // the honest type anyway — a journal row carries `type` and `name`
            // and does NOT carry the `state` the assertions below look for.
        ] as Partial<Row>[];
        expect(
            journal.length,
            'the firing control: one save must WRITE the journal tables, or the read below '
            + 'proves nothing about which table answered it',
        ).toBeGreaterThan(0);

        // ── The pin ──────────────────────────────────────────────────────────
        // Asserted on a STORE-ONLY column rather than on the row count, because
        // a journal row is addressed to the same `(type, name, organization_id)`
        // as the store row and can therefore COLLIDE with it under `keyOf` —
        // a merged map can hold the audit row in the store row's place and
        // still answer with one row of the right name. `checksum` and `state`
        // are written by the store leg alone, so this fails either way.
        const stored = await engine.find('sys_metadata', { where: { type: 'dashboard' } });
        expect(
            stored.map((r: Row) => r.state),
            'a `sys_metadata` read must answer with the store row and nothing else',
        ).toEqual(['draft']);
        expect(
            stored.map((r: Row) => typeof r.checksum),
            'and the row it answers with must be a STORE row, not a journal row wearing '
            + 'the same `(type, name)`',
        ).toEqual(['string']);

        // The mechanics of the incident, recorded once the separation holds:
        // every journal row is addressed to the same `(type, name)` as the
        // store row, and none of them declares a `state` — so a harness
        // modelling `sys_metadata.state`'s declared `defaultValue: 'active'`
        // hands a DRAFT-only artifact back as an ACTIVE metadata row (#16223).
        expect(journal.map((r) => `${r.type}|${r.name}`))
            .toEqual(new Array(journal.length).fill('dashboard|ops_board'));
        expect(journal.some((r) => 'state' in r)).toBe(false);
    });
});
