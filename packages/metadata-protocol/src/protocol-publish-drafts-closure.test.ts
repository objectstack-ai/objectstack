// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #10377 — the BATCH publish door judges a package against its OWN closure:
 * the same batch's pending drafts are part of the resolution universe.
 *
 * ## The defect, measured on a cloud rig 2026-08-21
 *
 * An AI-built package `app.shyx` drafted `dataset/shyx_customer_ds` and
 * `dashboard/customer_dashboard` (a widget bound to that dataset) together.
 * Every `publishPackageDrafts` attempt rolled back:
 *
 * ```
 * batch publish of 'app.shyx' rolled back at dashboard/customer_dashboard:
 * [invalid_metadata] … dashboards[0].widgets[0]:
 * [widget-dataset-unknown] dataset "shyx_customer_ds" does not resolve …
 * ```
 *
 * Root cause, verified at source before this file was written:
 * `assertRuntimeAuthoringRules` builds every context collection with
 * `listCollection(…)`, which reads `engine.registry` — the LIVE universe. A
 * draft is deliberately NOT in that registry (`saveMetaItem` write-through
 * runs on `mode: 'publish'` only), and the batch door's own promotions do not
 * put it there either: `applyRegistryWriteThrough` runs in Phase 2, AFTER the
 * Phase-1 transaction that gates and promotes every draft. So NO same-batch
 * draft is ever visible to any sibling's gate pass — which is why the symptom
 * is order-independent, and why re-naming the dataset (which the build agent
 * tried twice) could never help.
 *
 * ## Why datasets is where it BLOCKS, and the other collections do not
 *
 * `validateWidgetBindings` raises `widget-dataset-unknown` at
 * `severity: 'error'`, and an error finding refuses the promotion — the batch
 * being all-or-nothing (ADR-0067 D2), that refusal aborts the whole package.
 * The `objects` and `permissions` gaps are the same defect at advisory
 * severity: they do not refuse, they manufacture findings that describe
 * nothing. Both are pinned below, because a closure that is uniform is the
 * property #9612/commit 6f5a44976 declared and a per-collection patch is what produced
 * this card. [#24669] The `objects` gap now refuses on the flow door too: a
 * batch publish states its package's closure, and a flow whose trigger object
 * is outside it is an `error` there — so a phantom on that collection would
 * roll a batch back exactly as the datasets one did, and the silence pin below
 * guards a refusal, not an advisory.
 *
 * ## The discriminating tests are the ones that expect SILENCE
 *
 * A "still refuses a genuinely absent dataset" test alone would also pass with
 * the whole gate disabled. So each pair here is (clean batch publishes) +
 * (genuinely dangling still refuses), and the first half is the one that fails
 * on `origin/main`.
 *
 * Harness: the faithful multi-table stub engine used by
 * `protocol-publish-drafts-advisories.test.ts` (kept local — self-contained
 * harnesses are the established shape here, so two tripwires fail
 * independently). Nothing on the publish path is stubbed: the REAL
 * `saveMetaItem` / `publishPackageDrafts` run.
 */

// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
// The producer's OWN write-verb dispatch decisions, so the fake engine below
// cannot accept a call ObjectQL refuses. From `@objectstack/metadata-core`,
// never from `@objectstack/objectql` — that import would close a cycle.
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch, assertEngineFindOnePredicate } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { evaluateRuntimeAuthoringGate, foldPendingObjectExtensions } from './runtime-authoring-gate.js';

interface Row {
    id: string;
    type: string;
    name: string;
    organization_id: string | null;
    package_id: string | null;
    state: string;
    metadata: string;
    checksum?: string;
    version?: number;
    updated_at?: string;
    created_at?: string;
}

interface HistoryRow {
    id: string;
    event_seq: number;
    name: string;
    type: string;
    version: number;
    operation_type: string;
    metadata: string | null;
    checksum: string | null;
    previous_checksum: string | null;
    change_note?: string | null;
    source?: string | null;
    organization_id: string | null;
    recorded_by?: string | null;
    recorded_at: string;
}

// Overlay rows are keyed by (type, name, org, state, package_id) — the ADR-0048 key.
function keyOf(w: Record<string, unknown>) {
    return `${w.type}|${w.name}|${w.organization_id ?? '__env__'}|${w.state ?? 'active'}|${w.package_id ?? '__nopkg__'}`;
}

function matchesMetadataWhere(r: Row, where: Record<string, unknown>): boolean {
    for (const [k, v] of Object.entries(where)) {
        if (k === '$or') {
            const clauses = v as Array<Record<string, unknown>>;
            if (!clauses.some((c) => matchesMetadataWhere(r, c))) return false;
            continue;
        }
        if (v === undefined) continue;
        if ((r as any)[k] !== v) return false;
    }
    return true;
}

/** The LIVE object universe — the base object every fixture dataset reads. */
const liveCustomerObject = {
    name: 'shyx_customer',
    label: 'Customer',
    fields: {
        status: { type: 'text', label: 'Status' },
        amount: { type: 'number', label: 'Amount' },
    },
};

/** The LIVE permission universe — one set, granting only the live object. */
const liveReadonlySet = {
    name: 'shyx_readonly',
    label: 'Read Only',
    objects: { shyx_customer: { allowRead: true } },
};

function makeStubEngine(options?: { liveObjects?: unknown[]; livePermissions?: unknown[] }) {
    const rows = new Map<string, Row>();
    const historyRows: HistoryRow[] = [];
    let nextId = 0;

    const findRow = (w: Record<string, unknown>): { key: string; row: Row } | null => {
        if (w.id !== undefined) {
            for (const [k, r] of rows) if (r.id === w.id) return { key: k, row: r };
            return null;
        }
        if (w.package_id !== undefined) {
            const k = keyOf(w);
            const r = rows.get(k);
            return r ? { key: k, row: r } : null;
        }
        for (const [k, r] of rows) if (matchesMetadataWhere(r, w)) return { key: k, row: r };
        return null;
    };

    const matchesHistory = (h: HistoryRow, w: Record<string, unknown>): boolean => {
        if (w.organization_id !== undefined && h.organization_id !== w.organization_id) return false;
        if (w.type !== undefined && h.type !== w.type) return false;
        if (w.name !== undefined && h.name !== w.name) return false;
        if (w.version !== undefined && h.version !== w.version) return false;
        if (w.operation_type !== undefined && h.operation_type !== w.operation_type) return false;
        return true;
    };

    const engine: any = {
        async findOne(table: string, opts: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(table, opts);
            if (table === 'sys_metadata_history') {
                return historyRows.find((h) => matchesHistory(h, opts.where)) ?? null;
            }
            return findRow(opts.where)?.row ?? null;
        },
        async find(table: string, opts: { where: Record<string, unknown> }) {
            if (table === 'sys_metadata_history') {
                return historyRows.filter((h) => matchesHistory(h, opts.where));
            }
            return Array.from(rows.values()).filter((r) => matchesMetadataWhere(r, opts.where));
        },
        async insert(table: string, data: Record<string, unknown>) {
            if (table === 'sys_metadata_audit') return { id: 'audit_skip' };
            if (table === 'sys_metadata_history') {
                nextId += 1;
                const h: HistoryRow = { id: `h_${nextId}`, ...(data as any) };
                historyRows.push(h);
                return { id: h.id };
            }
            nextId += 1;
            const row = { id: `r_${nextId}`, ...(data as any) } as Row;
            rows.set(keyOf(data), row);
            return { id: row.id };
        },
        async update(_t: string, data: Record<string, unknown>, opts: { where: Record<string, unknown> }) {
            assertEngineUpdateDispatch(data, opts);
            const found = findRow(opts.where);
            if (!found) return { id: null };
            const merged = { ...found.row, ...(data as any) };
            rows.delete(found.key);
            rows.set(keyOf(merged), merged);
            return { id: found.row.id };
        },
        async delete(_t: string, opts: { where: Record<string, unknown> }) {
            assertEngineDeleteDispatch(opts);
            const found = findRow(opts.where);
            if (!found) return { deleted: 0 };
            rows.delete(found.key);
            return { deleted: 1 };
        },
        async transaction<T>(cb: (ctx: any, info: { owned: boolean }) => Promise<T>): Promise<T> {
            return cb(undefined, { owned: true });
        },
        registry: {
            registerItem: () => {},
            registerObject: () => {},
            // The LIVE universe. Deliberately holds NO dataset and NO
            // permission set: everything the fixtures resolve against comes
            // from the batch's own pending drafts, which is the whole subject.
            listItems: (type: string) => {
                if (type === 'object') return options?.liveObjects ?? [liveCustomerObject];
                // ONE live permission set, granting something unrelated to the
                // fixtures below. It is what ACTIVATES
                // `security-master-detail-ungranted` (the rule is silent when a
                // stack declares no sets at all), so the batch's own grant is
                // measured against a rule that is running in both worlds rather
                // than against a rule that is off.
                if (type === 'permission') return options?.livePermissions ?? [liveReadonlySet];
                return [];
            },
            // The base the drafts are bound to is INSTALLED — a flow may be
            // saved only into a package the registry holds (#20863) — and its
            // manifest declares no namespace → the ADR-0028 prefix pre-flight is
            // skipped (legacy-grandfathered path); it declares no dependencies
            // and no live object carries a package stamp, so
            // `resolveWritePackageScope`'s closure removes nothing.
            getPackage: (id: string) => (id === PKG ? { manifest: { id: PKG } } : undefined),
        },
    };
    return { engine, rows, historyRows };
}

const PKG = 'app.shyx';

// ─────────────────────────────────────────────────────────────────────────────
// Fixtures — every one Zod-valid, so the verdict under test is the gate's and
// not a schema failure wearing its clothes.
// ─────────────────────────────────────────────────────────────────────────────

const customerDataset = (name: string) => ({
    name,
    label: 'Customers',
    object: 'shyx_customer',
    dimensions: [{ name: 'status', field: 'status' }],
    measures: [{ name: 'customer_count', aggregate: 'count' }],
});

const boardBoundTo = (datasetName: string) => ({
    name: 'customer_dashboard',
    label: 'Customer Dashboard',
    widgets: [
        {
            id: 'kpi_customers',
            type: 'metric',
            title: 'Customers',
            dataset: datasetName,
            values: ['customer_count'],
        },
    ],
});

/** A Zod-valid autolaunched flow whose start node fires on `objectName`. */
const flowOn = (name: string, objectName: string) => ({
    name,
    label: name,
    description: `fires on ${objectName}`,
    version: 1,
    status: 'active',
    type: 'autolaunched',
    runAs: 'system',
    variables: [],
    nodes: [
        {
            id: 'start',
            type: 'start',
            label: 'On update',
            config: { objectName, triggerType: 'record-after-update' },
        },
        { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'end', type: 'default', isDefault: false }],
});

/**
 * A detail object whose master_detail child needs an object-level CRUD grant
 * — the `security-master-detail-ungranted` subject, which resolves against the
 * `permissions` collection.
 */
const detailObject = (name: string) => ({
    name,
    label: name,
    // `controlled_by_parent` is the authored OWD a master-detail child wants
    // (ADR-0090 D1 refuses an unset one at publish, `security-owd-unset`).
    sharingModel: 'controlled_by_parent',
    fields: {
        // `reference`, the sole spelling `FieldSchema` declares — the aliases do
        // not parse (strict schema, #5017) and `refOf` in the security rule
        // reads only this one.
        parent: { type: 'master_detail', label: 'Parent', reference: 'shyx_customer', required: true },
        note: { type: 'text', label: 'Note' },
    },
});

/** A permission set granting object-level CRUD on `objectName`. */
const permissionGranting = (name: string, objectName: string) => ({
    name,
    label: name,
    objects: {
        [objectName]: { allowRead: true, allowCreate: true, allowEdit: true },
    },
});

/** Stage one env-wide, package-bound draft (Studio's "Save Draft" shape). */
async function stageDraft(
    protocol: ObjectStackProtocolImplementation,
    type: string,
    item: { name: string },
): Promise<void> {
    await (protocol as any).saveMetaItem({
        type, name: item.name, item, packageId: PKG, mode: 'draft',
    });
}

const rulesOf = (res: any, name: string): string[] =>
    (res.published.find((p: any) => p.name === name)?.advisories ?? []).map((a: any) => a.rule);

describe('publishPackageDrafts judges each draft against the BATCH closure (#10377)', () => {
    let warn: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;
    });
    afterEach(() => {
        warn.mockRestore();
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;
    });

    // ── datasets: the card's own defect, and the only one that REFUSES ──

    it('publishes a dashboard together with the dataset it binds — dataset drafted FIRST', async () => {
        const { engine } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await stageDraft(protocol, 'dataset', customerDataset('shyx_customer_ds'));
        await stageDraft(protocol, 'dashboard', boardBoundTo('shyx_customer_ds'));

        const res = await protocol.publishPackageDrafts({ packageId: PKG });

        expect(
            res.failed,
            `the dataset is IN THIS BATCH. A [widget-dataset-unknown] rollback here means the gate's `
            + `datasets context still carries only ALREADY-LIVE declarations, so a package shipping a `
            + `dashboard together with its dataset can never publish — the #10377 symptom verbatim.`,
        ).toEqual([]);
        expect(res).toMatchObject({ success: true, publishedCount: 2, failedCount: 0 });
    });

    it('publishes the same pair with the dashboard drafted FIRST — order-independent', async () => {
        // The registry write-through that would make a promoted sibling visible
        // runs in Phase 2, AFTER the whole Phase-1 gate+promote transaction. So
        // intra-batch order can never be the fix, and this pins that the closure
        // — not luck of iteration order — is what resolves the binding.
        const { engine } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await stageDraft(protocol, 'dashboard', boardBoundTo('shyx_customer_ds'));
        await stageDraft(protocol, 'dataset', customerDataset('shyx_customer_ds'));

        const res = await protocol.publishPackageDrafts({ packageId: PKG });

        expect(res.failed).toEqual([]);
        expect(res).toMatchObject({ success: true, publishedCount: 2, failedCount: 0 });
    });

    it('[#47009] refuses the dashboard published by name alone while its dataset stays a draft; named together, both publish', async () => {
        const { engine } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await stageDraft(protocol, 'dataset', customerDataset('customer_dataset'));
        await stageDraft(protocol, 'dashboard', boardBoundTo('customer_dataset'));
        const board = { type: 'dashboard', name: 'customer_dashboard' };

        const alone = await (protocol as any).publishPackageDrafts({ packageId: PKG, items: [board] });
        expect([alone.outcome, alone.publishedCount]).toEqual(['refused', 0]);
        expect(alone.failed.map((f: any) => [f.name, f.code])).toEqual([['customer_dashboard', 'INVALID_METADATA']]);

        const both = await (protocol as any).publishPackageDrafts({
            packageId: PKG, items: [board, { type: 'dataset', name: 'customer_dataset' }],
        });
        expect([both.outcome, both.publishedCount]).toEqual(['published', 2]);
    });

    it('[#47977] refuses a form published without its object, draft or absent; published together, both land', async () => {
        const { engine } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        const formOn = (object: string) => ({
            name: `${object}.web`, label: 'Visit', object, type: 'simple',
            sections: [{ name: 'main', label: 'Main', fields: ['note'] }],
        });
        const form = { type: 'form', name: 'shyx_visit.web' };
        await stageDraft(protocol, 'form', formOn('shyx_visit'));

        const absent = await (protocol as any).publishPackageDrafts({ packageId: PKG, items: [form] });
        expect([absent.outcome, absent.publishedCount]).toEqual(['refused', 0]);
        expect(absent.failed[0].error).toContain('[form-object-outside-closure]');
        expect(JSON.stringify(absent.failed[0])).toContain('Declare a dependency on the package that defines');

        await stageDraft(protocol, 'object', {
            name: 'shyx_visit', label: 'Visit', sharingModel: 'private', fields: { note: { type: 'text', label: 'Note' } },
        } as never);
        const drafted = await (protocol as any).publishPackageDrafts({ packageId: PKG, items: [form] });
        expect([drafted.outcome, drafted.publishedCount]).toEqual(['refused', 0]);
        expect(JSON.stringify(drafted.failed[0])).toContain('before the form or together with it');

        const both = await (protocol as any).publishPackageDrafts({
            packageId: PKG, items: [form, { type: 'object', name: 'shyx_visit' }],
        });
        expect([both.outcome, both.publishedCount], JSON.stringify(both.failed)).toEqual(['published', 2]);
    });

    it('STILL rolls back a dashboard bound to a genuinely absent dataset', async () => {
        // ⭐ The boundary in the other direction: the closure is the package's
        // own drafts plus the live universe, NOT "anything goes". A name that is
        // in neither place is still the #7529 refusal, with its located path.
        const { engine } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await stageDraft(protocol, 'dataset', customerDataset('shyx_customer_ds'));
        await stageDraft(protocol, 'dashboard', boardBoundTo('no_such_dataset_xyz'));

        const res = await protocol.publishPackageDrafts({ packageId: PKG });

        expect(res).toMatchObject({ success: false, publishedCount: 0 });
        expect(res.published).toEqual([]);
        const causal = res.failed.find((f) => f.name === 'customer_dashboard')!;
        expect(causal.code).toBe('INVALID_METADATA');
        expect(causal.error).toMatch(/widget-dataset-unknown/);
        // [#10524] `error` is a headline now (path + rule locators); the
        // dataset NAME lives in the finding's message, once, on the
        // structured channel the batch response declares (`failed[].issues`).
        const unknownDs = (causal as any).issues.find(
            (i: any) => i.rule === 'widget-dataset-unknown',
        );
        expect(unknownDs.message).toMatch(/no_such_dataset_xyz/);
        expect(causal.error).not.toContain(unknownDs.message);
        // ADR-0067 D2 — all-or-nothing: the healthy sibling is aborted, not
        // published around the refusal.
        expect(res.failed.find((f) => f.name === 'shyx_customer_ds')?.code).toBe('BATCH_ABORTED');
    });

    it('refuses a lone dashboard whose dataset is nowhere — no batch, same verdict', async () => {
        const { engine } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await stageDraft(protocol, 'dashboard', boardBoundTo('shyx_customer_ds'));

        const res = await protocol.publishPackageDrafts({ packageId: PKG });

        expect(res).toMatchObject({ success: false, publishedCount: 0 });
        expect(res.failed[0]!.code).toBe('INVALID_METADATA');
        expect(res.failed[0]!.error).toMatch(/widget-dataset-unknown/);
    });

    // ── The repository-shape guard: a minimal double must still publish ──

    it('publishes through a repo double declaring only `listDrafts` — the closure degrades, it never throws', async () => {
        // ⭐ The patch-round regression. Collecting the batch's pending
        // declarations introduced the batch door's FIRST dependency on
        // `repo.get`; `getOverlayRepo` is the seam every publish double
        // replaces, and nine cases in `@objectstack/objectql` drive a double
        // that declares `listDrafts` alone. Unguarded, this door answered
        // `TypeError: repo.get is not a function` BEFORE any promotion — a
        // shape it used to accept, now fatal.
        const { engine } = makeStubEngine();
        const protocol: any = new ObjectStackProtocolImplementation(engine);
        protocol.ensureOverlayIndex = async () => {};
        protocol.getOverlayRepo = () => ({
            listDrafts: async () => [
                { type: 'dataset', name: 'shyx_customer_ds', organizationId: null, packageId: PKG },
            ],
        });
        protocol.runPublishSideEffects = async () => ({});
        vi.spyOn(protocol, 'promoteDraftForPublish').mockImplementation(async (req: any) => ({
            singularType: req.type,
            orgId: null,
            advisories: [],
            result: { version: 'h', seq: 1, item: { body: { name: req.name } }, packageId: null },
        }));

        const res = await protocol.publishPackageDrafts({ packageId: PKG });

        expect(res).toMatchObject({ success: true, publishedCount: 1, failedCount: 0 });
        expect(res.failed).toEqual([]);

        // ⛔ And the degrade SAYS WHY. A gate that quietly stops seeing part of
        // its input reads as "clean" from every surface downstream, so the
        // missing member and the consequence are both named — a bare silent
        // fallback would be the defect this assertion exists to forbid.
        const said = warn.mock.calls.map((c: unknown[]) => String(c[0])).join('\n');
        expect(said).toContain("declares no 'get'");
        expect(said).toMatch(/LIVE declarations only/);
    });

    // ── objects: the same gap, now at refusal severity on the flow door (#24669) ──

    it('a flow bound to a same-batch OBJECT draft raises no phantom trigger advisory', async () => {
        const { engine } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await stageDraft(protocol, 'object', detailObject('shyx_ticket'));
        await stageDraft(protocol, 'flow', flowOn('shyx_on_ticket', 'shyx_ticket'));

        const res = await protocol.publishPackageDrafts({ packageId: PKG });

        expect(res.failed).toEqual([]);
        expect(
            rulesOf(res, 'shyx_on_ticket'),
            `'shyx_ticket' is drafted in THIS batch, so the flow's trigger object resolves. A `
            + `[flow-trigger-unknown-object] here is the datasets defect on the objects collection: `
            + `it describes nothing.`,
        ).not.toContain('flow-trigger-unknown-object');
    });

    it('STILL refuses a flow bound to an object that is in neither the batch nor the registry', async () => {
        // [#24669] The batch states the package's closure, so a trigger object
        // found in neither the batch nor the registry is outside it: refused at
        // `error`, and the batch rolls back (ADR-0067 D2). It used to publish
        // with the finding as an advisory.
        const { engine } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await stageDraft(protocol, 'object', detailObject('shyx_ticket'));
        await stageDraft(protocol, 'flow', flowOn('shyx_on_ghost', 'shyx_ghost'));

        const res = await protocol.publishPackageDrafts({ packageId: PKG });

        expect(res).toMatchObject({ success: false, publishedCount: 0 });
        expect(res.published).toEqual([]);
        const causal = res.failed.find((f) => f.name === 'shyx_on_ghost')!;
        expect(causal.code).toBe('INVALID_METADATA');
        const unknown = (causal as any).issues.filter((i: any) => i.rule === 'flow-trigger-unknown-object');
        expect(unknown).toHaveLength(1);
        expect(unknown[0]).toMatchObject({ severity: 'error', path: 'flows[0].nodes[0].config.objectName' });
        expect(unknown[0].message).toMatch(/shyx_ghost/);
        // All-or-nothing: the healthy sibling is aborted, not published around it.
        expect(res.failed.find((f) => f.name === 'shyx_ticket')?.code).toBe('BATCH_ABORTED');
    });

    // ── permissions: same gap, reached through an object publish ──

    it('an object granted by a same-batch PERMISSION draft raises no phantom ungranted advisory', async () => {
        const { engine } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await stageDraft(protocol, 'object', detailObject('shyx_ticket'));
        await stageDraft(protocol, 'permission', permissionGranting('shyx_agent', 'shyx_ticket'));

        const res = await protocol.publishPackageDrafts({ packageId: PKG });

        expect(res.failed).toEqual([]);
        expect(
            rulesOf(res, 'shyx_ticket'),
            `the grant is IN THIS BATCH. A [security-master-detail-ungranted] here is the `
            + `permissions half of the same closure gap — the per-write phantom class PR #7886 `
            + `already paid for on the live collection.`,
        ).not.toContain('security-master-detail-ungranted');
    });

    it('STILL reports a master-detail object no permission set in the batch grants', async () => {
        const { engine } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await stageDraft(protocol, 'object', detailObject('shyx_ticket'));
        await stageDraft(protocol, 'permission', permissionGranting('shyx_agent', 'shyx_other'));

        const res = await protocol.publishPackageDrafts({ packageId: PKG });

        expect(res.failed).toEqual([]);
        expect(rulesOf(res, 'shyx_ticket')).toContain('security-master-detail-ungranted');
    });
});

// ─────────────────────────────────────────────────────────────────────────────
// [#32666] The flow readonly-write rule judges a flow write against the object
// universe this door gathers: the batch's own drafts, the live objects, and on
// the live save door the live objects alone. A flow `update_record` node that
// writes a field its object declares `readonly: true`, run as the user, is a
// silent no-op at run time (the engine strips the key and the step reports
// success), so `flow-update-readonly-field` refuses it at `error`.
//
// The card filed this door as never running the rule. Measured: on a FLOW
// write it runs and refuses in every order below. The control publishes the
// remedy the rule's fix line names for an autolaunched flow: a `screen` flow
// declared `runAs: 'system'`.
// ─────────────────────────────────────────────────────────────────────────────

/** An object whose `status` the object locks against hand edits. */
const leaveRequest = () => ({
    name: 'shyx_leave_req',
    label: 'Leave Request',
    sharingModel: 'private',
    fields: {
        name: { type: 'text', label: 'Name' },
        status: {
            type: 'select',
            label: 'Status',
            readonly: true,
            options: [{ label: 'Draft', value: 'draft' }, { label: 'Pending', value: 'pending' }],
        },
    },
});

/** The card's flow: an autolaunched flow, no `runAs`, one `update_record` writing `status`. */
const submitFlow = (name: string, overrides: Record<string, unknown> = {}) => ({
    name,
    label: 'Submit for approval',
    type: 'autolaunched',
    variables: [{ name: 'recordId', type: 'text', isInput: true }],
    nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        {
            id: 'mark',
            type: 'update_record',
            label: 'Mark pending',
            config: {
                objectName: 'shyx_leave_req',
                filter: { id: { dialect: 'cel', source: 'recordId' } },
                fields: { status: 'pending' },
            },
        },
        { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
        { id: 'e1', source: 'start', target: 'mark' },
        { id: 'e2', source: 'mark', target: 'end' },
    ],
    ...overrides,
});

/** The one `flow-update-readonly-field` issue a refusal carries, located on the card's node. */
const expectReadonlyWriteIssue = (issues: any[] | undefined) => {
    const found = (issues ?? []).filter((i: any) => i.rule === 'flow-update-readonly-field');
    expect(found, JSON.stringify(issues)).toHaveLength(1);
    expect(found[0]).toMatchObject({ severity: 'error', path: 'flows[0].nodes[1].config.fields.status' });
    expect(found[0].message).toMatch(/'status' of object 'shyx_leave_req'/);
};

describe('[#32666] a flow writing a readonly field is refused at both write doors', () => {
    let warn: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;
    });
    afterEach(() => {
        warn.mockRestore();
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;
    });

    it('publish-drafts: the flow and its object drafted in ONE batch, and the batch rolls back', async () => {
        const { engine } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await stageDraft(protocol, 'object', leaveRequest());
        await stageDraft(protocol, 'flow', submitFlow('shyx_leave_submit'));

        const res = await protocol.publishPackageDrafts({ packageId: PKG });

        expect(res).toMatchObject({ success: false, outcome: 'refused', publishedCount: 0 });
        const causal = res.failed.find((f) => f.name === 'shyx_leave_submit')!;
        expect(causal?.code, JSON.stringify(res.failed)).toBe('INVALID_METADATA');
        expectReadonlyWriteIssue((causal as any).issues);
        expect(res.failed.find((f) => f.name === 'shyx_leave_req')?.code).toBe('BATCH_ABORTED');
    });

    it('publish-drafts: the object published first, the flow in a later batch', async () => {
        const { engine } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await stageDraft(protocol, 'object', leaveRequest());
        expect(await protocol.publishPackageDrafts({ packageId: PKG })).toMatchObject({ outcome: 'published' });
        await stageDraft(protocol, 'flow', submitFlow('shyx_leave_submit'));

        const res = await protocol.publishPackageDrafts({ packageId: PKG });

        expect(res).toMatchObject({ success: false, outcome: 'refused', publishedCount: 0 });
        const causal = res.failed.find((f) => f.name === 'shyx_leave_submit')!;
        expect(causal?.code, JSON.stringify(res.failed)).toBe('INVALID_METADATA');
        expectReadonlyWriteIssue((causal as any).issues);
    });

    it('the live save door: a flow saved active against the live object is refused 422', async () => {
        const { engine } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await stageDraft(protocol, 'object', leaveRequest());
        expect(await protocol.publishPackageDrafts({ packageId: PKG })).toMatchObject({ outcome: 'published' });

        const flow = submitFlow('shyx_leave_submit');
        const err: any = await (protocol as any)
            .saveMetaItem({ type: 'flow', name: flow.name, item: flow, packageId: PKG })
            .then(() => null, (e: unknown) => e);

        expect({ code: err?.code, status: err?.status }, String(err?.message)).toEqual({ code: 'INVALID_METADATA', status: 422 });
        expectReadonlyWriteIssue(err?.issues);
    });

    it('control: the remedy the fix line names, a screen flow declared runAs:\'system\', publishes', async () => {
        const { engine } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await stageDraft(protocol, 'object', leaveRequest());
        await stageDraft(protocol, 'flow', submitFlow('shyx_leave_submit', { type: 'screen', runAs: 'system' }));

        const res = await protocol.publishPackageDrafts({ packageId: PKG });

        expect(res.failed, JSON.stringify(res.failed)).toEqual([]);
        expect(res).toMatchObject({ success: true, outcome: 'published', publishedCount: 2 });
        expect(rulesOf(res, 'shyx_leave_submit')).not.toContain('flow-update-readonly-field');
    });
});

// ─────────────────────────────────────────────────────────────────────────────
// [#32666, ruled letter A] The REVERSE order: the flow goes live while `status`
// is writable, then the OBJECT makes `status` readonly. The flow is untouched,
// so its own write never runs again; the object write is judged against the
// package's live flows (`RuntimeStackContext.flows`) and refused for the
// conflict it ADDS — at both doors. A conflict already on the tenant is not
// charged to it, and the way out (elevate the flow first) publishes clean.
// ─────────────────────────────────────────────────────────────────────────────

/** `leaveRequest()` with `status` writable — the shape the flow went live against. */
const writableLeaveRequest = () => {
    const o = leaveRequest();
    const { readonly: _drop, ...status } = o.fields.status;
    return { ...o, fields: { ...o.fields, status } };
};

/** `leaveRequest()` with `status` locked by a predicate instead of statically. */
const conditionalLeaveRequest = () => {
    const o = writableLeaveRequest();
    return { ...o, fields: { ...o.fields, status: { ...o.fields.status, readonlyWhen: "record.status == 'pending'" } } };
};

/** The one subject finding an object refusal carries, keyed by the flow's name. */
const expectFlowSubjectIssue = (issues: any[] | undefined, rule = 'flow-update-readonly-field') => {
    const found = (issues ?? []).filter((i: any) => i.rule === rule);
    expect(found, JSON.stringify(issues)).toHaveLength(1);
    expect(found[0]).toMatchObject({ path: 'flows.shyx_leave_submit.nodes[1].config.fields.status' });
    expect(found[0].message).toMatch(/'status' of object 'shyx_leave_req'/);
};

/** The object and the card's flow, live, with `status` writable. */
async function liveWritableWithFlow(protocol: ObjectStackProtocolImplementation, flow = submitFlow('shyx_leave_submit')) {
    await stageDraft(protocol, 'object', writableLeaveRequest());
    await stageDraft(protocol, 'flow', flow);
    const res = await protocol.publishPackageDrafts({ packageId: PKG });
    expect(res, JSON.stringify(res.failed)).toMatchObject({ outcome: 'published', publishedCount: 2 });
}

describe('[#32666] an object write that makes a field readonly is judged against the live flows that write it', () => {
    let warn: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;
    });
    afterEach(() => {
        warn.mockRestore();
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;
    });

    it('publish-drafts: the object made readonly after the flow went live is refused 422', async () => {
        const { engine } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await liveWritableWithFlow(protocol);
        await stageDraft(protocol, 'object', leaveRequest());

        const res = await protocol.publishPackageDrafts({ packageId: PKG });

        expect(res).toMatchObject({ success: false, outcome: 'refused', publishedCount: 0 });
        const causal = res.failed.find((f) => f.name === 'shyx_leave_req')!;
        expect(causal?.code, JSON.stringify(res.failed)).toBe('INVALID_METADATA');
        expectFlowSubjectIssue((causal as any).issues);
    });

    it('the live save door: the same object saved active is refused 422', async () => {
        const { engine } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await liveWritableWithFlow(protocol);

        const object = leaveRequest();
        const err: any = await (protocol as any)
            .saveMetaItem({ type: 'object', name: object.name, item: object, packageId: PKG })
            .then(() => null, (e: unknown) => e);

        expect({ code: err?.code, status: err?.status }, String(err?.message)).toEqual({ code: 'INVALID_METADATA', status: 422 });
        expectFlowSubjectIssue(err?.issues);
    });

    it('readonlyWhen: the object publishes, carrying the `-when` advisory', async () => {
        const { engine } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await liveWritableWithFlow(protocol);
        await stageDraft(protocol, 'object', conditionalLeaveRequest());

        const res = await protocol.publishPackageDrafts({ packageId: PKG });

        expect(res.failed, JSON.stringify(res.failed)).toEqual([]);
        expect(res).toMatchObject({ success: true, outcome: 'published', publishedCount: 1 });
        const advisories = res.published.find((p: any) => p.name === 'shyx_leave_req')?.advisories;
        expectFlowSubjectIssue(advisories, 'flow-update-readonly-when-field');
    });

    it('the way out: the flow elevated and published first, then the field made readonly, publishes clean', async () => {
        const { engine } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await liveWritableWithFlow(protocol);
        await stageDraft(protocol, 'flow', submitFlow('shyx_leave_submit', { type: 'screen', runAs: 'system' }));
        expect(await protocol.publishPackageDrafts({ packageId: PKG })).toMatchObject({ outcome: 'published' });
        await stageDraft(protocol, 'object', leaveRequest());

        const res = await protocol.publishPackageDrafts({ packageId: PKG });

        expect(res.failed, JSON.stringify(res.failed)).toEqual([]);
        expect(res).toMatchObject({ success: true, outcome: 'published', publishedCount: 1 });
        expect(rulesOf(res, 'shyx_leave_req')).not.toContain('flow-update-readonly-field');
    });

    it('the way out in ONE batch: the redrafted flow replaces its live copy as the subject', async () => {
        const { engine } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await liveWritableWithFlow(protocol);
        // The object staged FIRST, so it is judged before the flow's draft is
        // promoted: the live row it reads is still the runAs:'user' flow.
        await stageDraft(protocol, 'object', leaveRequest());
        await stageDraft(protocol, 'flow', submitFlow('shyx_leave_submit', { type: 'screen', runAs: 'system' }));

        const res = await protocol.publishPackageDrafts({ packageId: PKG });

        expect(res.failed, JSON.stringify(res.failed)).toEqual([]);
        expect(res).toMatchObject({ success: true, outcome: 'published', publishedCount: 2 });
    });

    it('a conflict already on the tenant is not charged to an unrelated object write', async () => {
        const { engine } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        // The broken state, made through the documented escape hatch: the
        // field is already readonly and the live flow already writes it.
        await liveWritableWithFlow(protocol);
        process.env.OS_ALLOW_UNLINTED_METADATA_WRITES = '1';
        await stageDraft(protocol, 'object', leaveRequest());
        expect(await protocol.publishPackageDrafts({ packageId: PKG })).toMatchObject({ outcome: 'published' });
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;

        // A label edit adds no conflict, so it publishes.
        const renamed = { ...leaveRequest(), label: 'Leave Request (renamed)' };
        await stageDraft(protocol, 'object', renamed);
        const res = await protocol.publishPackageDrafts({ packageId: PKG });

        expect(res.failed, JSON.stringify(res.failed)).toEqual([]);
        expect(res).toMatchObject({ success: true, outcome: 'published', publishedCount: 1 });
    });

    it('a flow of ANOTHER package is out of scope', async () => {
        const OTHER = 'app.other';
        const { engine, rows } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await liveWritableWithFlow(protocol);
        // Re-home the live flow row to another package.
        for (const r of rows.values()) if (r.type === 'flow') r.package_id = OTHER;
        await stageDraft(protocol, 'object', leaveRequest());

        const res = await protocol.publishPackageDrafts({ packageId: PKG });

        expect(res.failed, JSON.stringify(res.failed)).toEqual([]);
        expect(rulesOf(res, 'shyx_leave_req')).not.toContain('flow-update-readonly-field');
    });
    it('a flow redrafted UNFIXED in the same batch is refused on its own flow write, naming the flow', async () => {
        const { engine } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await liveWritableWithFlow(protocol);
        // The object staged first and the flow redrafted with only a label
        // edit, still runAs:'user'. The object write leaves a redrafted flow
        // to its own write; that write meets the readonly draft in the batch.
        await stageDraft(protocol, 'object', leaveRequest());
        await stageDraft(protocol, 'flow', submitFlow('shyx_leave_submit', { label: 'Submit (renamed)' }));

        const res = await protocol.publishPackageDrafts({ packageId: PKG });

        expect(res).toMatchObject({ success: false, outcome: 'refused', publishedCount: 0 });
        const causal = res.failed.find((f: any) => f.code !== 'BATCH_ABORTED')!;
        expect(causal, JSON.stringify(res.failed)).toMatchObject({ name: 'shyx_leave_submit', code: 'INVALID_METADATA' });
        const issues = ((causal as any).issues ?? []).filter((i: any) => i.rule === 'flow-update-readonly-field');
        expect(issues, JSON.stringify((causal as any).issues)).toHaveLength(1);
        // The flow write's own spelling: the written flow is `flows[0]`.
        expect(issues[0]).toMatchObject({ path: 'flows[0].nodes[1].config.fields.status' });
    });

    it('confined: an object draft that breaks a live sibling under an UNRELATED rule publishes exactly as before', async () => {
        // A master draft drops `code`, which a live detail's lookup names in
        // `lookupColumns`. In a batch the written draft is folded into the
        // object universe, so the sibling's finding cancels and the draft
        // publishes; it must still, with a live flow in the package carried
        // as a subject. Only the readonly-flow-writes judgment leaves the
        // written draft out.
        const master = () => ({
            name: 'shyx_master', label: 'Master', sharingModel: 'private',
            fields: { name: { type: 'text', label: 'Name' }, code: { type: 'text', label: 'Code' } },
        });
        const detail = () => ({
            name: 'shyx_detail', label: 'Detail', sharingModel: 'private',
            fields: { m: { type: 'lookup', label: 'Master', reference: 'shyx_master', lookupColumns: ['code'] } },
        });
        const { engine } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await liveWritableWithFlow(protocol);
        await stageDraft(protocol, 'object', master());
        await stageDraft(protocol, 'object', detail());
        expect(await protocol.publishPackageDrafts({ packageId: PKG })).toMatchObject({ outcome: 'published' });

        const { code: _code, ...fields } = master().fields;
        const withoutCode = { ...master(), fields };
        await stageDraft(protocol, 'object', withoutCode);
        const res = await protocol.publishPackageDrafts({ packageId: PKG });

        expect(res.failed, JSON.stringify(res.failed)).toEqual([]);
        expect(res).toMatchObject({ success: true, outcome: 'published', publishedCount: 1 });
    });
});

// [#33152] The batch's `object_extension` drafts join the closure by FOLDING
// onto their targets, never by replacing them: the live objects are served
// (every published extension already folded on), and an extension draft
// carries only `extend` and the fields it adds. The door-level pins — a batch
// whose formula hops into a sibling extension draft's field publishes, and a
// hop into a field no sibling adds still rolls the batch back — run on the
// real store in `packages/runtime` (`meta-object-extension-item.test.ts`);
// these pin the fold and the gate's use of it.
describe('[#33152] a batch\'s extension drafts fold onto their targets', () => {
    const regionLive = { name: 'crm_region', label: 'Region', fields: { code: { type: 'text', label: 'Code' } } };
    const account = { name: 'crm_account', label: 'Account', fields: { name: { type: 'text', label: 'Name' } } };
    const tierDraft = { extend: 'crm_region', fields: { tier__c: { type: 'text', label: 'Tier' } } };

    it('adds the draft\'s fields to its target and keeps every field the target already serves', () => {
        const folded = foldPendingObjectExtensions([regionLive, account], [tierDraft]) as any[];
        expect(Object.keys(folded[0].fields).sort()).toEqual(['code', 'tier__c']);
        expect(folded[0].label).toBe('Region');
        // An entry nothing extends is the same reference, and the live entry is not mutated.
        expect(folded[1]).toBe(account);
        expect(Object.keys(regionLive.fields)).toEqual(['code']);
    });

    it('a draft whose target is in no universe folds onto nothing', () => {
        expect(foldPendingObjectExtensions([account], [tierDraft])).toEqual([account]);
    });

    it('`withoutTarget` leaves an extension write\'s own draft to the rules that fold the written entry', () => {
        const folded = foldPendingObjectExtensions([regionLive], [tierDraft], 'crm_region') as any[];
        expect(Object.keys(folded[0].fields)).toEqual(['code']);
    });

    it('the gate judges a batch member against the target with the sibling extension draft folded on', () => {
        const deal = {
            name: 'shyx_deal', label: 'Deal', sharingModel: 'private',
            fields: {
                region: { type: 'lookup', label: 'Region', reference: 'crm_region' },
                tier_label: { type: 'formula', label: 'Tier label', expression: "record.region.tier__c + '!'" },
            },
        };
        const judge = (objectExtensions?: unknown[]) => evaluateRuntimeAuthoringGate({
            type: 'object', name: deal.name, state: 'active', body: deal,
            objects: [regionLive],
            pending: { objects: [deal], ...(objectExtensions ? { objectExtensions } : {}) },
        });
        // Without the sibling extension draft the hop is refused…
        const refused = judge().error as any;
        expect({ code: refused?.code, status: refused?.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
        expect(JSON.stringify(refused.issues)).toContain('tier__c');
        // …and with it, it resolves.
        expect(judge([tierDraft]).error).toBeNull();
    });
});

// ─────────────────────────────────────────────────────────────────────────────
// [ADR-0144 "At build"] An object edit that makes a totalled field `record`-mode
// newly leaves a stored dataset's total ungrouped (`measure-record-mode-
// ungrouped-refused`, the record-mode aggregate rule's object door). The
// per-item doors refuse it; "Publish all" and the package-bound draft verdict
// must too. In a batch the written object's own draft is in the object fold,
// so its stored self read as the edit itself and the stored pass cancelled the
// dataset's new finding as one the stored universe already held. The rule is
// judged against the fold WITHOUT the written draft, as the readonly-flow
// judgment is; the confined case above (an unrelated rule) still publishes.
// ─────────────────────────────────────────────────────────────────────────────

/** A package-owned invoice; `amount` a plain (dynamic) currency amount. */
const invoiceObject = () => ({
    name: 'shyx_invoice',
    label: 'Invoice',
    sharingModel: 'private',
    fields: {
        status: { type: 'text', label: 'Status' },
        currency_code: { type: 'text', label: 'Currency', valueDomain: 'iso_4217_currency' },
        amount: { type: 'currency', label: 'Amount' },
    },
});

/** The edit under test: `amount` now names its currency per record. */
const recordModeInvoice = () => ({
    ...invoiceObject(),
    fields: {
        ...invoiceObject().fields,
        amount: { type: 'currency', label: 'Amount', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } },
    },
});

/** A dataset that sums `amount` with only a `status` dimension; `dimensions` overrides. */
const invoiceTotals = (dimensions: unknown[] = [{ name: 'status', field: 'status' }]) => ({
    name: 'shyx_invoice_ds',
    label: 'Invoice totals',
    object: 'shyx_invoice',
    dimensions,
    measures: [{ name: 'total', aggregate: 'sum', field: 'amount' }],
});

const RECORD_MODE_RULE = 'measure-record-mode-ungrouped-refused';

describe('a batch object edit that newly leaves a stored dataset\'s record-mode total ungrouped is refused', () => {
    let warn: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;
    });
    afterEach(() => {
        warn.mockRestore();
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;
    });

    /** The invoice and its totals dataset, live, with `amount` not yet record-mode. */
    async function liveInvoiceWithTotals(protocol: ObjectStackProtocolImplementation) {
        await stageDraft(protocol, 'object', invoiceObject());
        await stageDraft(protocol, 'dataset', invoiceTotals());
        const res = await protocol.publishPackageDrafts({ packageId: PKG });
        expect(res, JSON.stringify(res.failed)).toMatchObject({ outcome: 'published', publishedCount: 2 });
    }

    it('"Publish all" refuses the edit 422 naming the dataset, and publishes nothing', async () => {
        const { engine, rows } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await liveInvoiceWithTotals(protocol);
        await stageDraft(protocol, 'object', recordModeInvoice());

        const res = await protocol.publishPackageDrafts({ packageId: PKG });

        expect(res, JSON.stringify(res.failed)).toMatchObject({ success: false, outcome: 'refused', publishedCount: 0 });
        expect(res.published).toEqual([]);
        // A batch entry carries the refusal's `code`, never an HTTP status: the
        // batch answers its outcome in the body. The 422 envelope the code names
        // is pinned at the item door below, on the same edit.
        const causal = res.failed.find((f: any) => f.name === 'shyx_invoice')!;
        expect(causal?.code, JSON.stringify(res.failed)).toBe('INVALID_METADATA');
        const issues = ((causal as any).issues ?? []).filter((i: any) => i.rule === RECORD_MODE_RULE);
        expect(issues, JSON.stringify((causal as any).issues)).toHaveLength(1);
        expect(issues[0].where).toContain('dataset "shyx_invoice_ds"');
        // Nothing published: the live object row is still the plain amount.
        const live = [...rows.values()].find((r) => r.type === 'object' && r.name === 'shyx_invoice' && r.state === 'active')!;
        expect(JSON.parse(live.metadata).fields.amount.currencyConfig).toBeUndefined();
    });

    it('the item door: the same edit saved active is refused 422 with the same rule', async () => {
        const { engine } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await liveInvoiceWithTotals(protocol);

        const object = recordModeInvoice();
        const err: any = await (protocol as any)
            .saveMetaItem({ type: 'object', name: object.name, item: object, packageId: PKG })
            .then(() => null, (e: unknown) => e);

        expect({ code: err?.code, status: err?.status }, String(err?.message)).toEqual({ code: 'INVALID_METADATA', status: 422 });
        const issues = (err?.issues ?? []).filter((i: any) => i.rule === RECORD_MODE_RULE);
        expect(issues, JSON.stringify(err?.issues)).toHaveLength(1);
        expect(issues[0].where).toContain('dataset "shyx_invoice_ds"');
    });

    it('the package-bound draft verdict refuses the same draft with the same rule', async () => {
        const { engine } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await liveInvoiceWithTotals(protocol);
        await stageDraft(protocol, 'object', recordModeInvoice());

        const judgement = await protocol.draftPublishJudgement({ type: 'object', name: 'shyx_invoice', packageId: PKG });

        const refusals = judgement.refusals.filter((i) => i.rule === RECORD_MODE_RULE);
        expect(refusals, JSON.stringify(judgement.refusals)).toHaveLength(1);
        expect(refusals[0]!.where).toContain('dataset "shyx_invoice_ds"');
    });

    it('control: the same batch carrying the dataset fix (a `currency_code` dimension) publishes', async () => {
        const { engine } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await liveInvoiceWithTotals(protocol);
        await stageDraft(protocol, 'object', recordModeInvoice());
        await stageDraft(protocol, 'dataset', invoiceTotals([
            { name: 'status', field: 'status' },
            { name: 'currency_code', field: 'currency_code' },
        ]));

        expect((await protocol.draftPublishJudgement({ type: 'object', name: 'shyx_invoice', packageId: PKG })).refusals)
            .toEqual([]);
        const res = await protocol.publishPackageDrafts({ packageId: PKG });

        expect(res.failed, JSON.stringify(res.failed)).toEqual([]);
        expect(res).toMatchObject({ success: true, outcome: 'published', publishedCount: 2 });
    });

    it('control: a dataset already ungrouped before the edit does not block an unrelated object edit', async () => {
        const { engine } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        // The broken state, made through the documented escape hatch: the
        // amount is already record-mode under the ungrouped total.
        await liveInvoiceWithTotals(protocol);
        process.env.OS_ALLOW_UNLINTED_METADATA_WRITES = '1';
        await stageDraft(protocol, 'object', recordModeInvoice());
        expect(await protocol.publishPackageDrafts({ packageId: PKG })).toMatchObject({ outcome: 'published' });
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;

        const renamed = { ...recordModeInvoice(), label: 'Invoice (renamed)' };
        await stageDraft(protocol, 'object', renamed);

        expect((await protocol.draftPublishJudgement({ type: 'object', name: 'shyx_invoice', packageId: PKG })).refusals)
            .toEqual([]);
        const res = await protocol.publishPackageDrafts({ packageId: PKG });

        expect(res.failed, JSON.stringify(res.failed)).toEqual([]);
        expect(res).toMatchObject({ success: true, outcome: 'published', publishedCount: 1 });
    });
});

// ─────────────────────────────────────────────────────────────────────────────
// `flow-decider-write-ungranted`: the step after an approval runs as the
// approver, and an approver named by position holds the sets the position
// names. The host states the served positions on a FLOW write and on a
// PERMISSION-SET write, with the package's live flows as the second one's
// subjects; the batch's own position drafts are folded in. An advisory: every
// publish below succeeds.
// ─────────────────────────────────────────────────────────────────────────────

const purchase = () => ({
    name: 'shyx_purchase', label: 'Purchase', sharingModel: 'public_read_write',
    fields: { title: { type: 'text', label: 'Title' }, status: { type: 'text', label: 'Status' } },
});
const financeSet = (allowEdit: boolean) => ({
    name: 'shyx_finance_set', label: 'Finance', objects: { shyx_purchase: { allowRead: true, allowEdit } },
});
const financePosition = () => ({ name: 'shyx_finance', label: 'Finance lead', permissionSets: ['shyx_finance_set'] });
const purchaseApproval = (over: Record<string, unknown> = {}) => ({
    name: 'shyx_purchase_approval', label: 'Purchase approval', version: 1, status: 'active', type: 'autolaunched', variables: [],
    nodes: [
        { id: 'start', type: 'start', label: 'Created', config: { objectName: 'shyx_purchase', triggerType: 'record-after-create' } },
        { id: 'ask', type: 'approval', label: 'Finance approval', config: { approvers: [{ type: 'position', value: 'shyx_finance' }] } },
        { id: 'done', type: 'update_record', label: 'Set approved', config: { objectName: 'shyx_purchase', filter: { id: 'x' }, fields: { status: 'approved' } } },
        { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
        { id: 'e1', source: 'start', target: 'ask' },
        { id: 'e2', source: 'ask', target: 'done', label: 'approve' },
        { id: 'e3', source: 'ask', target: 'end', label: 'reject' },
        { id: 'e4', source: 'done', target: 'end' },
    ],
    ...over,
});

describe('an approval whose approver may not write the record is advised at both doors', () => {
    let warn: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;
    });
    afterEach(() => {
        warn.mockRestore();
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;
    });

    const RULE = 'flow-decider-write-ungranted';
    const publish = async (protocol: ObjectStackProtocolImplementation, ...drafts: Array<[string, { name: string }]>) => {
        for (const [type, item] of drafts) await stageDraft(protocol, type, item);
        const res = await protocol.publishPackageDrafts({ packageId: PKG });
        expect(res.failed, JSON.stringify(res.failed)).toEqual([]);
        expect(res).toMatchObject({ success: true, publishedCount: drafts.length });
        return res;
    };
    const advisoryOf = (res: any, name: string) =>
        (res.published.find((p: any) => p.name === name)?.advisories ?? []).filter((a: any) => a.rule === RULE);

    it('a flow in the same batch as its position and set: named by the position the batch publishes', async () => {
        const protocol = new ObjectStackProtocolImplementation(makeStubEngine().engine);
        const res = await publish(protocol,
            ['object', purchase()], ['flow', purchaseApproval()], ['permission', financeSet(false)], ['position', financePosition()]);
        const [advisory, ...rest] = advisoryOf(res, 'shyx_purchase_approval');
        expect(rest).toEqual([]);
        expect(advisory).toMatchObject({ severity: 'warning', path: 'flows[0].nodes[2]' });
        expect(advisory.message).toContain('position "shyx_finance"');
        // The batch redrafts the flow, so its own write answers for it.
        expect(advisoryOf(res, 'shyx_finance_set')).toEqual([]);
    });

    it('a flow saved against live positions and sets, and silent once it runs as the system', async () => {
        const protocol = new ObjectStackProtocolImplementation(makeStubEngine().engine);
        await publish(protocol, ['object', purchase()], ['permission', financeSet(false)], ['position', financePosition()]);
        expect(advisoryOf(await publish(protocol, ['flow', purchaseApproval()]), 'shyx_purchase_approval')).toHaveLength(1);
        const elevated = await publish(protocol, ['flow', purchaseApproval({ runAs: 'system' })]);
        expect(advisoryOf(elevated, 'shyx_purchase_approval')).toEqual([]);
    });

    it('a permission set that takes the right away: named by the live flow, and only once', async () => {
        const protocol = new ObjectStackProtocolImplementation(makeStubEngine().engine);
        const live = await publish(protocol,
            ['object', purchase()], ['permission', financeSet(true)], ['position', financePosition()], ['flow', purchaseApproval()]);
        expect(advisoryOf(live, 'shyx_purchase_approval')).toEqual([]);

        const taken = await publish(protocol, ['permission', financeSet(false)]);
        expect(advisoryOf(taken, 'shyx_finance_set')).toEqual([
            expect.objectContaining({ severity: 'warning', path: 'flows.shyx_purchase_approval.nodes[2]' }),
        ]);

        const relabelledSet = { ...financeSet(false), label: 'Finance team' };
        const relabelled = await publish(protocol, ['permission', relabelledSet]);
        expect(advisoryOf(relabelled, 'shyx_finance_set')).toEqual([]);
    });

    it.each([['by position', { type: 'position', value: 'shyx_finance' }], ['as the manager', { type: 'manager' }]])(
        'the same when no other set allows the write either, for an approver named %s', async (_name, approver) => {
            const protocol = new ObjectStackProtocolImplementation(makeStubEngine().engine);
            const asking = { name: 'shyx_member_set', label: 'Member', objects: { shyx_purchase: { allowRead: true, allowCreate: true } } };
            const flow = purchaseApproval();
            (flow.nodes[1] as { config: unknown }).config = { approvers: [approver] };
            const live = await publish(protocol, ['object', purchase()], ['permission', asking], ['permission', financeSet(true)],
                ['position', financePosition()], ['flow', flow]);
            expect(advisoryOf(live, 'shyx_purchase_approval')).toEqual([]);

            const taken = await publish(protocol, ['permission', financeSet(false)]);
            expect(advisoryOf(taken, 'shyx_finance_set')).toEqual([
                expect.objectContaining({ severity: 'warning', path: 'flows.shyx_purchase_approval.nodes[2]' }),
            ]);
            const relabelledSet = { ...financeSet(false), label: 'Finance team' };
            expect(advisoryOf(await publish(protocol, ['permission', relabelledSet]), 'shyx_finance_set')).toEqual([]);
        });
});

// ─────────────────────────────────────────────────────────────────────────────
// [#41954] The same reverse order on a HOOK: its `condition` reads
// `record.x.name` and goes live while `x` is text, then the OBJECT makes `x` a
// lookup. The condition gate loads no related record, so every later write that
// sets `x` would be aborted; the hook's own write refuses exactly that. The
// object write is judged against the package's live hooks
// (`RuntimeStackContext.hooks`) and refused for the conflict it ADDS.
// ─────────────────────────────────────────────────────────────────────────────

/** The object with `x` of the given shape, plus a label. */
const dealWith = (x: Record<string, unknown>, label = 'Deal') => ({
    name: 'shyx_deal',
    label,
    sharingModel: 'private',
    fields: { title: { type: 'text', label: 'Title' }, x: { label: 'X', ...x } },
});
const X_TEXT = { type: 'text' };
const X_LOOKUP = { type: 'lookup', reference: 'shyx_customer' };

const dealGate = (condition: string, label = 'Deal gate') => ({
    name: 'shyx_deal_gate',
    label,
    object: 'shyx_deal',
    events: ['beforeInsert', 'beforeUpdate'],
    condition,
    body: { language: 'js', source: 'return;' },
});
const READS_THROUGH_X = "record.x != null && record.x.name == 'Acme'";
const READS_X_ITSELF = "record.x != null && record.x == 'acc_1'";

const traversalIssues = (issues: any[] | undefined) =>
    (issues ?? []).filter((i: any) => String(i.message).includes('never reads the related record'));

/** The refusal an object write carries for the hook, located on the hook by name. */
const expectHookSubjectIssue = (issues: any[] | undefined) => {
    const found = traversalIssues(issues);
    expect(found, JSON.stringify(issues)).toHaveLength(1);
    expect(found[0]).toMatchObject({
        severity: 'error', rule: 'expression-invalid', path: 'hooks.shyx_deal_gate.condition',
    });
    expect(found[0].message).toContain('through `record.x`, a `lookup` field');
};

describe('[#41954] an object write that makes a field a reference is judged against the live hooks that read through it', () => {
    let warn: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;
    });
    afterEach(() => {
        warn.mockRestore();
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;
    });

    const publish = (protocol: ObjectStackProtocolImplementation) => protocol.publishPackageDrafts({ packageId: PKG });

    /** The object with `x` as text and the hook, both live. */
    async function liveTextWithHook(condition = READS_THROUGH_X) {
        const { engine, rows } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await stageDraft(protocol, 'object', dealWith(X_TEXT));
        await stageDraft(protocol, 'hook', dealGate(condition));
        const res = await publish(protocol);
        expect(res, JSON.stringify(res.failed)).toMatchObject({ outcome: 'published', publishedCount: 2 });
        return { protocol, rows };
    }

    it('publish-drafts: the field made a lookup after the hook went live is refused 422', async () => {
        const { protocol } = await liveTextWithHook();
        await stageDraft(protocol, 'object', dealWith(X_LOOKUP));

        const res = await publish(protocol);

        expect(res).toMatchObject({ success: false, outcome: 'refused', publishedCount: 0 });
        const causal = res.failed.find((f) => f.name === 'shyx_deal')!;
        expect(causal?.code, JSON.stringify(res.failed)).toBe('INVALID_METADATA');
        expectHookSubjectIssue((causal as any).issues);
    });

    it('the live save door: the same object saved active is refused 422', async () => {
        const { protocol } = await liveTextWithHook();

        const object = dealWith(X_LOOKUP);
        const err: any = await (protocol as any)
            .saveMetaItem({ type: 'object', name: object.name, item: object, packageId: PKG })
            .then(() => null, (e: unknown) => e);

        expect({ code: err?.code, status: err?.status }, String(err?.message)).toEqual({ code: 'INVALID_METADATA', status: 422 });
        expectHookSubjectIssue(err?.issues);
    });

    it('CONTROL: the same retype publishes when the hook\'s condition stays valid', async () => {
        const { protocol } = await liveTextWithHook(READS_X_ITSELF);
        await stageDraft(protocol, 'object', dealWith(X_LOOKUP));

        const res = await publish(protocol);

        expect(res.failed, JSON.stringify(res.failed)).toEqual([]);
        expect(res).toMatchObject({ success: true, outcome: 'published', publishedCount: 1 });
    });

    it('the way out in ONE batch: the redrafted hook replaces its live copy as the subject', async () => {
        const { protocol } = await liveTextWithHook();
        // The object staged first, so it is judged while the live row is still
        // the hook that reads through `x`.
        await stageDraft(protocol, 'object', dealWith(X_LOOKUP));
        await stageDraft(protocol, 'hook', dealGate(READS_X_ITSELF));

        const res = await publish(protocol);

        expect(res.failed, JSON.stringify(res.failed)).toEqual([]);
        expect(res).toMatchObject({ success: true, outcome: 'published', publishedCount: 2 });
    });

    it('a hook redrafted UNFIXED in the same batch is refused on its own hook write', async () => {
        const { protocol } = await liveTextWithHook();
        await stageDraft(protocol, 'object', dealWith(X_LOOKUP));
        await stageDraft(protocol, 'hook', dealGate(READS_THROUGH_X, 'Deal gate (renamed)'));

        const res = await publish(protocol);

        expect(res).toMatchObject({ success: false, outcome: 'refused', publishedCount: 0 });
        const causal = res.failed.find((f: any) => f.code !== 'BATCH_ABORTED')!;
        expect(causal, JSON.stringify(res.failed)).toMatchObject({ name: 'shyx_deal_gate', code: 'INVALID_METADATA' });
        expect(traversalIssues((causal as any).issues)).toHaveLength(1);
    });

    it('a hook already broken on the tenant is not charged to an unrelated object write', async () => {
        const { protocol } = await liveTextWithHook();
        process.env.OS_ALLOW_UNLINTED_METADATA_WRITES = '1';
        await stageDraft(protocol, 'object', dealWith(X_LOOKUP));
        expect(await publish(protocol)).toMatchObject({ outcome: 'published' });
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;

        await stageDraft(protocol, 'object', dealWith(X_LOOKUP, 'Deal (renamed)'));
        const res = await publish(protocol);

        expect(res.failed, JSON.stringify(res.failed)).toEqual([]);
        expect(res).toMatchObject({ success: true, outcome: 'published', publishedCount: 1 });
    });

    it('a hook of ANOTHER package is out of scope', async () => {
        const { protocol, rows } = await liveTextWithHook();
        for (const r of rows.values()) if (r.type === 'hook') r.package_id = 'app.other';
        await stageDraft(protocol, 'object', dealWith(X_LOOKUP));

        const res = await publish(protocol);

        expect(res.failed, JSON.stringify(res.failed)).toEqual([]);
        expect(res).toMatchObject({ success: true, outcome: 'published', publishedCount: 1 });
    });
});
