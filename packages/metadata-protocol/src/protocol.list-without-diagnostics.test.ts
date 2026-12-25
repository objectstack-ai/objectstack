// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#45509] `getMetaItems(request, { diagnostics: false })`: the list a runtime
// gate reads for what its items DECLARE. It is the served list, item for item
// and key for key, without `_diagnostics`: the same rows merged over the same
// code items, the same items hidden, the same credentials redacted, and no
// verdict computed for any of them.
//
// Every parity row also asserts that the served list IS diagnosed, so the
// equality cannot hold by both reads skipping the verdict.

// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { NO_PACKAGE_SCOPED_READS } from './no-package-scoped-reads.testkit.js';
import { decorateMetadataItem } from './metadata-diagnostics.js';

vi.mock('./metadata-diagnostics.js', async (load) => {
    const actual = await load<typeof import('./metadata-diagnostics.js')>();
    return { ...actual, decorateMetadataItem: vi.fn(actual.decorateMetadataItem) };
});

type Row = Record<string, unknown>;

const ON = 'com.qa.on';
const OFF = 'com.qa.off';
const text = (name: string) => ({ name, label: name, type: 'text' });
const script = { language: 'js', source: 'return 1;', capabilities: [] };

/** The code items the registry holds, by type: one of each belongs to a disabled package. */
const CODE: Record<string, Row[]> = {
    object: [
        { name: 'qa_shipped', label: 'Shipped', fields: { title: text('title') }, actions: [{ name: 'approve', label: 'Approve', type: 'script', body: script }], _packageId: ON },
        { name: 'qa_customized', label: 'Before', fields: { title: text('title') }, _packageId: ON },
        { name: 'qa_hidden', label: 'Hidden', fields: { title: text('title') }, _packageId: OFF },
    ],
    action: [
        { name: 'approve', label: 'Approve', type: 'script', body: script, objectName: 'qa_shipped', requiredPermissions: ['qa_approve'], _packageId: ON },
        { name: 'hidden', label: 'Hidden', type: 'script', body: script, objectName: 'qa_hidden', _packageId: OFF },
        // Refused by the action schema: its verdict is `valid: false`.
        { name: 'broken', label: 'Broken', type: 'no_such_type', objectName: 'qa_shipped', _packageId: ON },
    ],
    datasource: [],
    seed: [],
};

const row = (type: string, name: string, body: Row): Row => ({
    id: `r_${type}_${name}`, type, name, state: 'active', package_id: null, metadata: JSON.stringify(body),
});

const ROWS: Row[] = [
    row('object', 'qa_customized', { name: 'qa_customized', label: 'After', fields: { title: text('title'), note: text('note') } }),
    row('object', 'qa_authored', { name: 'qa_authored', label: 'Authored', fields: {} }),
    row('action', 'authored', { name: 'authored', label: 'Authored', type: 'script', body: script, objectName: 'qa_shipped' }),
    // The type with a registered redactor, and an inline credential in it.
    row('datasource', 'warehouse', {
        name: 'warehouse', label: 'Warehouse', driver: 'postgres',
        config: { host: 'db.internal', database: 'warehouse', username: 'reporting', password: 'hunter2' },
    }),
    // [#31399] A body that states no name: served with its row's.
    row('seed', 'opening_stock', { object: 'qa_shipped', records: [{ title: 'one' }] }),
];

const matches = (r: Row, where: Row = {}): boolean => Object.entries(where).every(([k, v]) => {
    if (k.startsWith('$')) throw new Error(`store double: unsupported combinator ${k}`);
    if (v !== null && typeof v === 'object') {
        const set = (v as { $in?: unknown }).$in;
        if (!Array.isArray(set)) throw new Error(`store double: unsupported operator in ${JSON.stringify(v)}`);
        return set.includes(r[k] ?? null);
    }
    return v === undefined || (r[k] ?? null) === (v ?? null);
});

function make() {
    const engine = {
        manifests: new Map(),
        registry: {
            ...NO_PACKAGE_SCOPED_READS,
            listItems: (type: string) => structuredClone(CODE[type] ?? []),
            getItem: () => undefined,
            getObject: () => undefined,
            getPackage: () => undefined,
            getArtifactItem: () => undefined,
            isPackageDisabled: (id?: string) => id === OFF,
            registerItem: () => undefined,
            registerObject: () => undefined,
            applyNavContributions: (app: unknown) => app,
        },
        find: async (table: string, q: { where?: Row; limit?: number } = {}) => {
            if (table !== 'sys_metadata') return [];
            const hits = ROWS.filter((r) => matches(r, q.where));
            return typeof q.limit === 'number' ? hits.slice(0, q.limit) : hits;
        },
    };
    return new ObjectStackProtocolImplementation(engine as never, () => new Map() as never);
}

const withoutVerdict = (item: any) => {
    const { _diagnostics, ...rest } = item;
    return rest;
};

describe('getMetaItems(…, { diagnostics: false }) is the served list without its verdicts (#45509)', () => {
    beforeEach(() => vi.mocked(decorateMetadataItem).mockClear());

    it.each([
        ['object', ['qa_authored', 'qa_customized', 'qa_shipped']],
        ['action', ['approve', 'authored', 'broken']],
        ['datasource', ['warehouse']],
        ['seed', ['opening_stock']],
    ])('%s: the same items, item for item, and the same envelope', async (type, names) => {
        const protocol = make();
        const served: any = await protocol.getMetaItems({ type });
        const plain: any = await protocol.getMetaItems({ type }, { diagnostics: false });

        expect(served.items.map((it: any) => it.name).sort(), 'the disabled package\'s item is hidden').toEqual(names);
        for (const it of served.items) expect(it._diagnostics, `${it.name} is diagnosed on the served list (anti-vacuity)`).toBeDefined();
        for (const it of plain.items) expect(Object.keys(it)).not.toContain('_diagnostics');
        expect(plain.items).toEqual(served.items.map(withoutVerdict));
        expect({ ...plain, items: [] }).toEqual({ ...served, items: [] });
    });

    it('serves the stored row over the code item, and never a stored credential', async () => {
        const protocol = make();
        const objects: any = await protocol.getMetaItems({ type: 'object' }, { diagnostics: false });
        expect(objects.items.find((it: any) => it.name === 'qa_customized').label).toBe('After');
        const datasources: any = await protocol.getMetaItems({ type: 'datasource' }, { diagnostics: false });
        expect(JSON.stringify(datasources)).toContain('db.internal');
        expect(JSON.stringify(datasources)).not.toContain('hunter2');
    });

    it('computes no verdict; the served list computes one per item', async () => {
        const protocol = make();
        await protocol.getMetaItems({ type: 'object' }, { diagnostics: false });
        await protocol.getMetaItems({ type: 'action' }, { diagnostics: false });
        expect(decorateMetadataItem).not.toHaveBeenCalled();
        await protocol.getMetaItems({ type: 'object' });
        expect(decorateMetadataItem).toHaveBeenCalledTimes(3);
    });
});
