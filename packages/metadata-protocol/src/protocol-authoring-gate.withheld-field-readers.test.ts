// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A dataset, a report and a dashboard naming a field a DISABLED package
 * contributes are judged at the save door against the storage fold, as a
 * view and a form are.
 *
 * Package P extends `crm_expense` with `crm_project`. A dataset saved while P
 * was on names it as a dimension; a report's runtime filter and a widget's
 * filter name it as a filter key. Disabling P withholds the field from the
 * served object. Judged against the served objects, every later save of such
 * a body (a label rename) was refused as a typo — `dataset-field-unknown`,
 * `report-filter-field-unknown`, `widget-filter-field-unknown` — though the
 * field is real, stored, and served again the moment P is re-enabled. Pinned
 * here, through `saveMetaItem`, the door Studio, REST `/meta` and MCP write
 * through:
 *
 *   - THE PIN: with P off, the dataset's label rename, the report and the
 *     dashboard save;
 *   - REFUSING CONTROL: with P off, the same bodies with the field misspelt
 *     are still refused `422 INVALID_METADATA`, each by its own rule, at the
 *     misspelt key's path;
 *   - CONTROL: with P on, the bodies save and the typos are refused, as before.
 *
 * Harness: the real repository write path over a stub engine (the shape of
 * `protocol.dashboard-dataset-publish-gate.test.ts`). The registry double
 * models the three registry readings the fold consumes, as the real
 * `SchemaRegistry` answers them: the served object lacks a disabled package's
 * extension field, `getWithheldExtensionFields` names it with its package,
 * and `foldObjectExtendersOnto(…, { includeDisabledExtensions: true })` folds
 * it back on. Refusals are asserted on the ADR-0112 envelope: `code` AND
 * `status`, then the rule and its path.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from './protocol.js';
// Pays this dist-resolved dep's first load at collection, never inside a case.
import '@objectstack/lint';

const PKG = 'com.example.expenses_custom';
const P = 'com.example.projects';
const OBJECT = 'crm_expense';
const DATASET = 'crm_expense_by_project';

const SERVED_FIELDS = { name: { name: 'name', type: 'text' }, amount: { name: 'amount', type: 'number' } };
const EXTENSION_FIELDS = {
    crm_project: { name: 'crm_project', type: 'text' },
    crm_started: { name: 'crm_started', type: 'datetime' },
    crm_ended: { name: 'crm_ended', type: 'datetime' },
};

const datasetBody = (label: string, field = 'crm_project') => ({
    name: DATASET,
    label,
    object: OBJECT,
    dimensions: [{ name: 'project', field, synonyms: ['project'] }],
    measures: [{ name: 'expense_count', aggregate: 'count', synonyms: ['number of expenses'] }],
});

/** A dataset whose duration measure spans two fields P adds; `from` is the one misspelt. */
const durationDatasetBody = (from: string) => ({
    name: 'crm_expense_durations',
    label: 'Expense durations',
    object: OBJECT,
    dimensions: [{ name: 'expense', field: 'name', synonyms: ['expense'] }],
    measures: [{ name: 'active_hours', aggregate: 'avg', duration: { from, to: 'crm_ended', unit: 'hours' }, synonyms: ['active hours'] }],
});

const reportBody = (filterKey: string) => ({
    name: 'crm_expense_report',
    label: 'Expenses by project',
    type: 'summary',
    dataset: DATASET,
    values: ['expense_count'],
    rows: ['project'],
    runtimeFilter: { [filterKey]: 'apollo' },
});

const dashboardBody = (filterKey: string) => ({
    name: 'crm_expense_board',
    label: 'Expenses',
    widgets: [{ id: 'kpi', type: 'metric', title: 'Apollo expenses', dataset: DATASET, values: ['expense_count'], filter: { [filterKey]: 'apollo' } }],
});

interface Row { id: string; type: string; name: string; organization_id?: string | null; state?: string; [k: string]: unknown }

function makeHarness() {
    let disabled = false;
    const tables = new Map<string, Row[]>();
    const tableOf = (name: string): Row[] => {
        let t = tables.get(name);
        if (!t) { t = []; tables.set(name, t); }
        return t;
    };
    // Equality on plain keys only; a combinator or operator this double does
    // not implement is refused, never read as a field name.
    const matches = (row: Row, where: Record<string, unknown>) =>
        Object.entries(where).every(([k, v]) => {
            if (k.startsWith('$')) throw new Error(`harness: unsupported where combinator ${k}`);
            if (v !== null && typeof v === 'object') throw new Error(`harness: unsupported where operator on ${k}`);
            return v === undefined || row[k] === v;
        });
    let nextId = 0;
    const engine: any = {
        async findOne(table: string, opts: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(table, opts);
            return tableOf(table).find((r) => matches(r, opts.where)) ?? null;
        },
        async find(table: string, opts: { where?: Record<string, unknown>; limit?: number }) {
            const hits = tableOf(table).filter((r) => matches(r, opts?.where ?? {}));
            return typeof opts?.limit === 'number' ? hits.slice(0, opts.limit) : hits;
        },
        async insert(table: string, data: Record<string, unknown>) {
            nextId += 1;
            // `sys_metadata.state`'s declared `defaultValue: 'active'`.
            const row = { id: `r_${nextId}`, state: 'active', ...(data as any) } as Row;
            if (row.state === undefined) row.state = 'active';
            tableOf(table).push(row);
            return { id: row.id };
        },
        async update(table: string, data: Record<string, unknown>, opts: { where: Record<string, unknown> }) {
            assertEngineUpdateDispatch(data, opts);
            const t = tableOf(table);
            const idx = t.findIndex((r) => matches(r, opts.where));
            if (idx < 0) return { id: null };
            t[idx] = { ...t[idx], ...(data as any) };
            return { id: t[idx].id };
        },
        async delete(table: string, opts: { where: Record<string, unknown> }) {
            assertEngineDeleteDispatch(opts);
            const t = tableOf(table);
            const idx = t.findIndex((r) => matches(r, opts.where));
            if (idx < 0) return { deleted: 0 };
            t.splice(idx, 1);
            return { deleted: 1 };
        },
        registry: {
            registerItem: () => {},
            registerObject: () => {},
            getItem: () => undefined,
            getPackage: (id: string) => (id === PKG ? { manifest: { id } } : undefined),
            isPackageDisabled: (id: string) => disabled && id === P,
            // The SERVED object: P's field is folded on only while P is on.
            listItems: (type: string) => {
                if (type === 'object') return [{ name: OBJECT, fields: disabled ? { ...SERVED_FIELDS } : { ...SERVED_FIELDS, ...EXTENSION_FIELDS } }];
                if (type === 'dataset') return [datasetBody('Expenses by project')];
                return [];
            },
            // What a disable withholds, and from which package.
            getWithheldExtensionFields: (name: string) => (disabled && name === OBJECT ? { crm_project: { packageId: P } } : {}),
            // The storage fold: every extender, a disabled one included.
            foldObjectExtendersOnto: (name: string, body: any, options?: { includeDisabledExtensions?: true }) => {
                if (name !== OBJECT || !body || typeof body !== 'object') return body;
                if (disabled && options?.includeDisabledExtensions !== true) return body;
                return { ...body, fields: { ...(body.fields ?? {}), ...EXTENSION_FIELDS } };
            },
        },
    };
    const protocol: any = new ObjectStackProtocolImplementation(engine, () => new Map(), 'env_test');
    return { protocol, disable: () => { disabled = true; }, enable: () => { disabled = false; } };
}

async function outcome(fn: () => Promise<unknown>) {
    try {
        await fn();
        return { ok: true as const };
    } catch (e: any) {
        return {
            ok: false as const,
            code: e?.code,
            status: e?.status,
            issues: ((e?.issues ?? []) as any[]).map((i) => `${i.rule}@${i.path}`),
        };
    }
}

const save = (protocol: any, type: string, item: { name: string }) =>
    outcome(() => protocol.saveMetaItem({ type, name: item.name, item, packageId: PKG }));

/** Each reader type, its body naming the field, and the refusal its typo gets. */
const READERS: Array<[string, (field: string) => { name: string }, string, string, string?]> = [
    ['dataset', (f) => datasetBody('Expenses by project (renamed)', f), 'dataset-field-unknown', 'datasets.crm_expense_by_project.dimensions[0].field'],
    ['dataset', (f) => durationDatasetBody(f === 'crm_project' ? 'crm_started' : 'crm_strated'), 'dataset-field-unknown', 'datasets.crm_expense_durations.measures[0].duration.from', 'dataset duration measure'],
    ['report', (f) => reportBody(f), 'report-filter-field-unknown', 'reports[0].runtimeFilter.crm_projcet'],
    ['dashboard', (f) => dashboardBody(f), 'widget-filter-field-unknown', 'dashboards[0].widgets[0].filter.crm_projcet'],
];

describe('a dataset, a report and a dashboard over a field a disabled package withholds', () => {
    let warn: ReturnType<typeof vi.spyOn>;
    beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
    afterEach(() => { warn.mockRestore(); });

    it('THE PIN: with P off, a label rename of a dataset saved while P was on saves', async () => {
        const { protocol, disable } = makeHarness();
        expect(await save(protocol, 'dataset', datasetBody('Expenses by project')), 'precondition: saved while P is on').toEqual({ ok: true });
        disable();
        expect(await save(protocol, 'dataset', datasetBody('Expenses by project (renamed)'))).toEqual({ ok: true });
    });

    for (const [type, body, rule, path, what = type] of READERS) {
        it(`THE PIN: with P off, a ${what} naming the withheld field saves; REFUSING CONTROL: its typo is refused 422 by ${rule}`, async () => {
            const { protocol, disable } = makeHarness();
            disable();
            expect(await save(protocol, type, body('crm_project'))).toEqual({ ok: true });
            const typo = await save(protocol, type, body('crm_projcet'));
            expect(typo).toMatchObject({ ok: false, code: 'INVALID_METADATA', status: 422 });
            expect((typo as any).issues, JSON.stringify(typo)).toContain(`${rule}@${path}`);
        });

        it(`CONTROL: with P on, a ${what} naming the field saves and its typo is refused, as before`, async () => {
            const { protocol } = makeHarness();
            expect(await save(protocol, type, body('crm_project'))).toEqual({ ok: true });
            const typo = await save(protocol, type, body('crm_projcet'));
            expect(typo).toMatchObject({ ok: false, code: 'INVALID_METADATA', status: 422 });
            expect((typo as any).issues, JSON.stringify(typo)).toContain(`${rule}@${path}`);
        });
    }
});
