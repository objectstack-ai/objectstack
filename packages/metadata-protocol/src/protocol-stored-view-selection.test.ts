// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #38923 — `os migrate meta --stored` over a stored view whose list still
 * carries the retired `bulkActions`, naming actions the deployment declares.
 *
 * Measured on `origin/main` before this pin: the stored seam wraps the row
 * alone, so the conversion `view-bulk-actions-to-action-selection` called the
 * actions "not declared as an action of that object", the row was `skipped`,
 * `storedMigrationClean` answered true (exit 0), and the runtime served the
 * row invalid. Pinned here, over the same stub engine as the other stored-pass
 * tests (rows seeded straight into `sys_metadata`), with a registry holding
 * the package's declared object and actions:
 *
 *   - the TODO says the actions ARE declared and names both ways out, and the
 *     run is not clean;
 *   - where the package's actions already carry `selection`, the row alone is
 *     the write: pending on a preview, rewritten on `--apply`, then clean;
 *   - the runtime's own verdict (`convertStoredItem`, then
 *     `computeMetadataDiagnostics`, as the boot hydration judges a row) and the
 *     pass's `servedInvalid` agree row by row;
 *   - the report-only review lists still move no count and no verdict.
 */
import { describe, expect, it } from 'vitest';
// Paid during collection, not inside a clocked case: the diagnostics `import()` it in a function body (`scripts/check-test-source-alias.mjs`).
import '@objectstack/lint';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { computeMetadataDiagnostics } from './metadata-diagnostics.js';
import { NO_PACKAGE_SCOPED_READS } from './no-package-scoped-reads.testkit.js';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { judgeStoredViewBulkActions } from './protocol-stored-view-selection.js';
import { formatStoredMigrationReport, storedMigrationClean } from './stored-migration.js';

type SeedRow = { type: string; name: string; metadata: unknown; state?: string; package_id?: string | null };

function matches(r: Record<string, any>, where: Record<string, unknown>): boolean {
    for (const [k, v] of Object.entries(where)) {
        if (v === undefined) continue;
        if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
        if ((r[k] ?? null) !== v) return false;
    }
    return true;
}

/** The deployment's registry: the package's objects and its standalone actions. */
interface Declared {
    objects: Record<string, unknown>[];
    actions: Record<string, unknown>[];
}

function makeStubEngine(seedRows: SeedRow[], declared: Declared) {
    let nextId = 0;
    const tables = new Map<string, Record<string, any>[]>();
    tables.set(
        'sys_metadata',
        seedRows.map((r) => ({
            id: `r_${++nextId}`,
            organization_id: null,
            package_id: null,
            state: 'active',
            checksum: `sha256:seed_${nextId}`,
            ...r,
            metadata: JSON.stringify(r.metadata),
        })),
    );
    const rowsOf = (t: string): Record<string, any>[] => {
        let rows = tables.get(t);
        if (!rows) tables.set(t, (rows = []));
        return rows;
    };
    const engine: any = {
        async find(t: string, opts?: { where?: Record<string, unknown>; limit?: number }) {
            const rows = rowsOf(t).filter((r) => matches(r, opts?.where ?? {}));
            return typeof opts?.limit === 'number' ? rows.slice(0, opts.limit) : rows;
        },
        async findOne(t: string, opts?: { where?: Record<string, unknown> }) {
            assertEngineFindOnePredicate(t, opts);
            return rowsOf(t).find((r) => matches(r, opts?.where ?? {})) ?? null;
        },
        async insert(t: string, row: Record<string, any>) {
            const withId = { id: row.id ?? `r_${++nextId}`, ...row };
            rowsOf(t).push(withId);
            return withId;
        },
        async update(t: string, patch: Record<string, any>, opts: { where: Record<string, unknown> }) {
            assertEngineUpdateDispatch(patch, opts);
            const target = rowsOf(t).find((r) => matches(r, opts.where));
            if (target) Object.assign(target, patch);
            return target ?? { id: 'x' };
        },
        async delete(t: string, opts?: Record<string, unknown>) {
            assertEngineDeleteDispatch(opts);
            const rows = rowsOf(t);
            const at = rows.findIndex((r) => r.id === (opts as { where?: { id?: unknown } })?.where?.id);
            if (at >= 0) rows.splice(at, 1);
            return { deleted: at >= 0 ? 1 : 0 };
        },
        registry: {
            ...NO_PACKAGE_SCOPED_READS,
            getAllObjects: () => declared.objects,
            listItems: (type: string) => (type === 'action' ? declared.actions : []),
            getItem: () => undefined,
            getObject: (name: string) => declared.objects.find((o) => o.name === name),
            isPackageDisabled: () => false,
            registerItem: () => { /* no-op */ },
            registerObject: () => { /* no-op */ },
            removeRuntimeShadow: () => false,
            removeOverlayEntry: () => { /* no-op */ },
        },
    };
    return { engine, tables };
}

/** What Studio's save stored on 18: the GET body with a column changed, `bulkActions` and all. */
const storedView = (bulkActions: unknown[]) => ({
    name: 'lead_grid',
    object: 'crm_lead',
    list: {
        type: 'grid',
        data: { provider: 'object', object: 'crm_lead' },
        columns: ['name', 'status'],
        bulkActions,
    },
});

const leadObject = { name: 'crm_lead', label: 'Lead', fields: { name: { type: 'text' } } };

/** The package's actions on `crm_lead`, as 19 serves them: without `selection` (B) or with it (C). */
const packageActions = (withSelection: boolean) => [
    { name: 'merge_leads', label: 'Merge', objectName: 'crm_lead', type: 'script', ...(withSelection ? { locations: ['selection'] } : {}) },
    { name: 'score_lead', label: 'Score', objectName: 'crm_lead', type: 'script', locations: withSelection ? ['record_row', 'selection'] : ['record_row'] },
];

const viewRow = (bulkActions: unknown[]): SeedRow => ({
    type: 'view', name: 'lead_grid', package_id: 'app.crm', metadata: storedView(bulkActions),
});

describe('a stored view whose bulkActions name actions the package declares (#38923)', () => {
    it('names the actions as declared, with both ways out, and the run is not clean', async () => {
        const { engine } = makeStubEngine([viewRow(['merge_leads', 'score_lead'])], { objects: [leadObject], actions: packageActions(false) });
        const report = await new ObjectStackProtocolImplementation(engine).migrateStoredMetadata();

        expect(report).toMatchObject({ scanned: 1, skipped: 1, pending: 0, failed: 0, servedInvalid: 1 });
        const row = report.rows[0]!;
        expect(row).toMatchObject({ type: 'view', name: 'lead_grid', outcome: 'skipped' });
        const todo = row.todos.find((t) => t.conversionId === 'view-bulk-actions-to-action-selection')!;
        expect(todo.reason).not.toContain('does not declare');
        expect(todo.reason).toContain('`merge_leads`, `score_lead` are declared on its object');
        expect(todo.reason).toContain('re-save the view without `bulkActions`');
        expect(row.servedInvalid).toMatchObject({ path: 'list.bulkActions' });
        expect(storedMigrationClean(report)).toBe(false);
    });

    it('converts the row where the actions already carry selection: pending, then rewritten and clean', async () => {
        const declared = { objects: [leadObject], actions: packageActions(true) };
        const { engine, tables } = makeStubEngine([viewRow(['merge_leads', 'score_lead'])], declared);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const preview = await protocol.migrateStoredMetadata();
        expect(preview).toMatchObject({ pending: 1, skipped: 0, servedInvalid: 1 });
        expect(preview.rows[0]!.todos).toEqual([]);
        expect(preview.rows[0]!.notices.map((n) => n.path)).toContain('views[0].list.bulkActions');
        expect(storedMigrationClean(preview)).toBe(false);

        const applied = await protocol.migrateStoredMetadata({ apply: true });
        expect(applied).toMatchObject({ rewritten: 1, servedInvalid: 0, failed: 0 });
        const stored = JSON.parse(tables.get('sys_metadata')!.find((r) => r.name === 'lead_grid')!.metadata);
        expect(stored.list).not.toHaveProperty('bulkActions');
        expect(storedMigrationClean(applied)).toBe(true);

        const rerun = await protocol.migrateStoredMetadata();
        expect(rerun).toMatchObject({ canonical: 1, pending: 0, skipped: 0, servedInvalid: 0 });
        expect(storedMigrationClean(rerun)).toBe(true);
    });

    it('keeps the conversion\'s own reason where an action really is undeclared', async () => {
        const { engine } = makeStubEngine([viewRow(['merge_leads', 'ghost_action'])], { objects: [leadObject], actions: packageActions(true) });
        const report = await new ObjectStackProtocolImplementation(engine).migrateStoredMetadata();

        const todo = report.rows[0]!.todos.find((t) => t.conversionId === 'view-bulk-actions-to-action-selection')!;
        expect(todo.reason).toContain('names `ghost_action` in `bulkActions`, which this metadata does not declare');
        expect(todo.reason).not.toContain('`merge_leads`');
        expect(report.servedInvalid).toBe(1);
        expect(storedMigrationClean(report)).toBe(false);
    });

    it('prints one line naming the row id, the site and the fix', async () => {
        const { engine } = makeStubEngine([viewRow(['merge_leads'])], { objects: [leadObject], actions: packageActions(false) });
        const report = await new ObjectStackProtocolImplementation(engine).migrateStoredMetadata();
        const text = formatStoredMigrationReport(report).join('\n');

        expect(text).toContain('row(s) are served INVALID by the runtime');
        expect(text).toMatch(/view\/lead_grid \[env-wide, package=app\.crm\] id=r_1 — list\.bulkActions: /);
        expect(text).toContain('fix: correct the row (sys_metadata id r_1)');
        expect(text).not.toContain('already on protocol');
    });
});

describe('the served-invalid verdict is the runtime\'s own (#38923)', () => {
    const rows: SeedRow[] = [
        viewRow(['merge_leads']),
        { type: 'view', name: 'plain_grid', metadata: { name: 'plain_grid', list: { type: 'grid', data: { provider: 'object', object: 'crm_lead' }, columns: ['name'] } } },
        // A row no conversion touches that the 19 schema still refuses.
        { type: 'view', name: 'odd_grid', metadata: { name: 'odd_grid', list: { type: 'grid', data: { provider: 'object', object: 'crm_lead' }, columns: ['name'], notAKey: true } } },
        { type: 'permission', name: 'ops_all', metadata: { name: 'ops_all', label: 'Ops', objects: { crm_lead: { allowRead: true, viewAllRecords: true } } } },
    ];

    it('agrees row by row with convertStoredItem + computeMetadataDiagnostics, the boot hydration\'s judgement', async () => {
        const { engine } = makeStubEngine(rows, { objects: [leadObject], actions: packageActions(false) });
        const protocol = new ObjectStackProtocolImplementation(engine);
        const report = await protocol.migrateStoredMetadata();

        // The boot hydration's own seam (private on the class; the same method `loadMetaFromDb` calls).
        const hydrate = protocol as unknown as { convertStoredItem(type: string, data: unknown): unknown };
        for (const seed of rows) {
            const served = hydrate.convertStoredItem(seed.type, seed.metadata);
            const runtimeInvalid = computeMetadataDiagnostics(seed.type, served)?.valid === false;
            const listed = report.rows.find((r) => r.name === seed.name);
            expect({ name: seed.name, invalid: listed?.servedInvalid !== undefined }).toEqual({ name: seed.name, invalid: runtimeInvalid });
        }
        expect(report.servedInvalid).toBe(2);
        // The row no conversion touches is no longer counted canonical.
        expect(report.rows.find((r) => r.name === 'odd_grid')).toMatchObject({ outcome: 'skipped' });
    });

    it('leaves the report-only review list as it was: listed, no count, no verdict (ruling A on #36055)', async () => {
        const { engine } = makeStubEngine([rows[3]!], { objects: [leadObject], actions: [] });
        const report = await new ObjectStackProtocolImplementation(engine).migrateStoredMetadata();

        expect(report.viewAllFieldsReview).toHaveLength(1);
        expect(report).toMatchObject({ servedInvalid: 0, pending: 0, failed: 0 });
        expect(storedMigrationClean(report)).toBe(true);
    });
});

describe('judgeStoredViewBulkActions', () => {
    const todo = {
        conversionId: 'view-bulk-actions-to-action-selection', surface: 's', from: '["merge_leads"]',
        path: 'views[0].list.bulkActions', reason: 'blind', message: 'blind',
    };

    it('answers unchanged with no registry to read, so the chain\'s answer stands', () => {
        expect(judgeStoredViewBulkActions(storedView(['merge_leads']), [todo], undefined)).toEqual({ kind: 'unchanged' });
    });

    it('answers unchanged for a row carrying no TODO of the entry', () => {
        const registry = { getAllObjects: () => [leadObject], listItems: () => packageActions(true) };
        expect(judgeStoredViewBulkActions(storedView(['merge_leads']), [], registry)).toEqual({ kind: 'unchanged' });
    });
});
