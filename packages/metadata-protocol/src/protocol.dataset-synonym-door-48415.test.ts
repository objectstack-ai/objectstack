// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #48415 — the metadata save and publish door tells the author of a dataset
 * that a new synonym hides another member's published translation.
 *
 * The gate reads the catalog the `i18n` service serves (packaged and stored
 * translations in one) on a dataset write, and the save answers the finding on
 * its `advisories`, at `warning`. Never a 422, and a catalog that cannot be
 * read refuses nothing.
 *
 * Harness: the real repository write path over a stub engine, the shape of
 * `protocol.translation-apps-door-38649.test.ts`, with an `i18n` service.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    assertEngineDeleteDispatch,
    assertEngineFindOnePredicate,
    assertEngineUpdateDispatch,
} from '@objectstack/metadata-core';
// The protocol module reaches a dynamic `import('@objectstack/lint')` (metadata diagnostics): pay its load at collection.
import '@objectstack/lint';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { NO_PACKAGE_SCOPED_READS } from './no-package-scoped-reads.testkit.js';

interface Row {
    id: string;
    type: string;
    name: string;
    organization_id: string | null;
    state: string;
    metadata: string;
}

const keyOf = (w: Record<string, unknown>) =>
    `${w.type}|${w.name}|${w.organization_id ?? '__env__'}|${w.state ?? 'active'}`;

const whereValueMatches = (actual: unknown, want: unknown): boolean =>
    want !== null && typeof want === 'object' && Array.isArray((want as { $in?: unknown }).$in)
        ? (want as { $in: unknown[] }).$in.includes(actual)
        : actual === want;

/** [#38174] A save of a new item names an installed writable package (ADR-0070 D1). */
const TEST_PKG = 'test_pkg';

const LIVE_OBJECTS = [{ name: 'cost_line', label: 'Cost line', fields: { kind: { type: 'text' }, amount: { type: 'currency' } } }];

/** What `i18n` answers; a function that throws is a service that failed. */
type Catalog = () => Record<string, unknown>;

function makeProtocol(catalog?: Catalog) {
    const tables = new Map<string, Map<string, Row>>();
    const tableOf = (table: string): Map<string, Row> => {
        let t = tables.get(table);
        if (!t) tables.set(table, (t = new Map()));
        return t;
    };
    let nextId = 0;
    const findRow = (table: string, w: Record<string, unknown>): { key: string; row: Row } | null => {
        for (const [k, r] of tableOf(table)) {
            if (w.id !== undefined) {
                if (r.id === w.id) return { key: k, row: r };
                continue;
            }
            if (w.type !== undefined && !whereValueMatches(r.type, w.type)) continue;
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
        async find(table: string, opts: { where: Record<string, unknown>; limit?: number }) {
            const rows = Array.from(tableOf(table).values()).filter((r) =>
                Object.entries(opts.where ?? {}).every(([key, want]) =>
                    want === undefined || whereValueMatches((r as unknown as Record<string, unknown>)[key], want)));
            return typeof opts?.limit === 'number' ? rows.slice(0, opts.limit) : rows;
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
        async syncObjectSchema() {
            return true;
        },
        registry: {
            ...NO_PACKAGE_SCOPED_READS,
            registerItem: () => {},
            registerObject: () => {},
            listItems: (type: string) => (type === 'object' ? LIVE_OBJECTS : []),
            getItem: () => undefined,
            // [#38174] the installed writable package a create names (ADR-0070 D1).
            getPackage: (id: string) => (id === TEST_PKG ? { manifest: { id } } : undefined),
        },
    };
    let reads = 0;
    const i18n = {
        getLocales: () => { reads += 1; return Object.keys(catalog!()); },
        getTranslations: (locale: string) => catalog!()[locale] ?? {},
    };
    const services = new Map<string, unknown>(catalog ? [['i18n', i18n]] : []);
    const protocol = new ObjectStackProtocolImplementation(engine, () => services, 'env_test');
    return { protocol: protocol as any, catalogReads: () => reads };
}

const RULE = 'dataset-synonym-hides-translated-label';
const CATALOG: Catalog = () => ({
    'pt-BR': { datasets: { spend: { measures: { lines: { label: 'Gasto' } } } } },
    'de-DE': { datasets: { spend: { measures: { lines: { label: 'Zeilen' } } } } },
});

const saveDataset = (protocol: any, synonyms: string[], extra: Record<string, unknown> = {}) =>
    protocol.saveMetaItem({
        type: 'dataset',
        name: 'spend',
        packageId: TEST_PKG,
        item: {
            name: 'spend',
            label: 'Spend',
            object: 'cost_line',
            dimensions: [{ name: 'kind', field: 'kind', label: 'Kind', description: 'The kind of cost.' }],
            measures: [
                { name: 'total', aggregate: 'sum', field: 'amount', label: 'Total', description: 'All costs.', synonyms },
                { name: 'lines', aggregate: 'count', label: 'Lines', description: 'How many lines.' },
            ],
        },
        ...extra,
    });

const said = (result: any) => (result.advisories ?? []).filter((a: any) => a.rule === RULE);

describe('the metadata door compares a dataset\'s synonyms with the served translations (#48415)', () => {
    let warn: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => {
        warn.mockRestore();
    });

    it('an active save that adds the synonym succeeds and names the language and both members', async () => {
        const { protocol } = makeProtocol(CATALOG);
        expect(said(await saveDataset(protocol, ['cost']))).toEqual([]);

        const result = await saveDataset(protocol, ['cost', 'gasto']);
        expect(result.success).toBe(true);
        expect(said(result)).toHaveLength(1);
        expect(said(result)[0]).toMatchObject({ severity: 'warning', path: 'datasets.spend.measures[0].synonyms[1]' });
        for (const word of ['pt-BR', 'gasto', 'measure "lines"']) expect(said(result)[0].message).toContain(word);
        expect(said(result)[0].where).toContain('measure "total"');

        // Said while the clash stands, gone once the synonym is.
        expect(said(await saveDataset(protocol, ['cost', 'gasto', 'outlay']))).toHaveLength(1);
        expect(said(await saveDataset(protocol, ['cost', 'outlay']))).toEqual([]);
    });

    it('a draft is told at its publish', async () => {
        const { protocol } = makeProtocol(CATALOG);
        expect(said(await saveDataset(protocol, ['gasto'], { mode: 'draft' }))).toEqual([]);
        const published = await protocol.publishMetaItem({ type: 'dataset', name: 'spend' });
        expect(published.success).toBe(true);
        expect(said(published)).toHaveLength(1);
    });

    it('a catalog that cannot be read, or none, refuses nothing', async () => {
        const failing = makeProtocol(() => { throw new Error('catalog down'); });
        const result = await saveDataset(failing.protocol, ['gasto']);
        expect(result.success).toBe(true);
        expect(said(result)).toEqual([]);
        expect(warn.mock.calls.map((call: unknown[]) => String(call[0]))).toContainEqual(expect.stringContaining('catalog down'));

        expect((await saveDataset(makeProtocol().protocol, ['gasto'])).success).toBe(true);
    });

    it('cost: the gate reads the catalog on a dataset write, and not on a dashboard write', async () => {
        const { protocol, catalogReads } = makeProtocol(CATALOG);
        await protocol.saveMetaItem({
            type: 'dashboard', name: 'board', packageId: TEST_PKG, item: { name: 'board', label: 'Board', widgets: [] },
        });
        const before = catalogReads();
        await saveDataset(protocol, ['cost']);
        expect([before, catalogReads() > before]).toEqual([0, true]);
    });
});
