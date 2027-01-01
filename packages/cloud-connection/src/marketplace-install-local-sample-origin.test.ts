// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47862] Who created a row that carries a sample's key: what each record says,
 * and that a record which cannot be read makes the row unclear, never a sample.
 *
 * The engine is a double, so that either record can be missing or refuse to
 * answer. The real doors, audit log and automation are in
 * `packages/qa/dogfood/test/install-local-purge-samples-only.dogfood.test.ts`.
 */

import { describe, expect, it, vi } from 'vitest';
import { assertEngineDeleteDispatch } from '@objectstack/metadata-core';
import { countSeedRows, matchSeedRows, purgeSeedRows, type PurgeSeedDataset } from './marketplace-install-local-purge.js';

type Row = Record<string, any>;
const LANDED = 'sys_seed_landed_key';
const AUDIT = 'sys_audit_log';

const DATASETS: PurgeSeedDataset[] = [{ object: 'acc', externalId: 'name', records: [{ name: 'Acme', size: 5 }] }];
const GRAPH = { insertOrder: ['acc'], nodes: [{ object: 'acc', dependsOn: [], references: [] }] };

/** `refuse` names the objects whose read throws; an object absent from `tables` is not registered. */
function engineOver(tables: Record<string, Row[]>, refuse: string[] = []) {
    const matches = (row: Row, where: Row = {}) => Object.entries(where).every(([field, value]) => {
        if (value === null || typeof value !== 'object') return row[field] === value;
        if (!Array.isArray(value.$in)) throw new Error(`engine double: unsupported operator on ${field}`);
        return value.$in.includes(row[field]);
    });
    return {
        registry: { getObject: (name: string) => (name in tables || refuse.includes(name) ? { name, fields: {} } : undefined) },
        find: vi.fn(async (object: string, query?: any) => {
            if (refuse.includes(object)) throw new Error(`${object} is offline`);
            return (tables[object] ?? []).filter((row) => matches(row, query?.where));
        }),
        delete: vi.fn(async (object: string, options: any) => {
            const dispatch = assertEngineDeleteDispatch(options);
            if (dispatch.kind !== 'by-id') throw new Error('engine double: the purge deletes by primary key only');
            const at = tables[object].findIndex((row) => row.id === String(dispatch.id));
            if (at < 0) return false;
            tables[object].splice(at, 1);
            return true;
        }),
    } as any;
}

const landed = (record_id?: string, organization_id = 'o1'): Row =>
    ({ id: `k-${record_id}`, object_name: 'acc', seed_key: '[["name","Acme"]]', record_id: record_id ?? null, organization_id, created_at: T2 });
const created = (record_id: string, values: Row, by: Row = {}): Row =>
    ({ id: `e-${record_id}`, object_name: 'acc', action: 'create', record_id, user_id: null, actor: null, ...by, new_value: JSON.stringify(values) });
/** The key was recorded at T2; a load records a key after it created the row. */
const [T1, T2, T3] = ['2027-01-01T10:00:00.000Z', '2027-01-01T10:00:01.000Z', '2027-02-01T10:00:00.000Z'];
const BY_USER = { user_id: 'u1' };
const ACME = { id: 'r1', name: 'Acme', size: 5, organization_id: 'o1', created_at: T1 };
const SEEDED = { name: 'Acme', size: 5 };

async function originOf(engine: any, organizationId?: string) {
    const match = await matchSeedRows({ engine, datasets: DATASETS, graph: GRAPH, organizationId, report: vi.fn() });
    return match.rows.length ? 'sample' : match.unclear.length ? 'unclear' : 'not a sample';
}

describe('who created a row that carries a sample\'s key', () => {
    it.each<[string, Record<string, Row[]>, string]>([
        ['the recorded row, created by nobody', { [LANDED]: [landed('r1')], [AUDIT]: [created('r1', { name: 'Acme', size: 1 })] }, 'sample'],
        ['the recorded id on a row a person created after the sample was deleted', { [LANDED]: [landed('r1')], [AUDIT]: [created('r1', SEEDED, { created_at: T1 }), created('r1', SEEDED, { ...BY_USER, created_at: T3 })] }, 'not a sample'],
        ['the recorded id, a person\'s row under it deleted and loaded again', { [LANDED]: [landed('r1')], [AUDIT]: [created('r1', SEEDED, { created_at: T3 }), created('r1', SEEDED, { ...BY_USER, created_at: T1 })] }, 'sample'],
        ['the recorded id, two entries whose times do not tell, one by a person', { [LANDED]: [landed('r1')], [AUDIT]: [created('r1', SEEDED, { ...BY_USER, created_at: T1 }), created('r1', SEEDED, { created_at: T1 })] }, 'not a sample'],
        ['the recorded row, no younger than its key, no entry', { [LANDED]: [landed('r1')], [AUDIT]: [] }, 'sample'],
        ['the recorded row, no younger than its key, no audit log', { [LANDED]: [landed('r1')] }, 'sample'],
        ['another row than the recorded one, created by a person', { [LANDED]: [landed('gone')], [AUDIT]: [created('r1', SEEDED, BY_USER)] }, 'not a sample'],
        ['another row than the recorded one, no entry', { [LANDED]: [landed('gone')], [AUDIT]: [] }, 'not a sample'],
        ['another row than the recorded one, created by nobody: a load that kept no record', { [LANDED]: [landed('gone')], [AUDIT]: [created('r1', SEEDED)] }, 'unclear'],
        ['no id recorded, created by nobody with the sample\'s values', { [LANDED]: [landed()], [AUDIT]: [created('r1', SEEDED)] }, 'sample'],
        ['nothing recorded at all, created by nobody with the sample\'s values', { [LANDED]: [], [AUDIT]: [created('r1', SEEDED)] }, 'sample'],
        ['created by nobody with other values', { [LANDED]: [landed()], [AUDIT]: [created('r1', { name: 'Acme', size: 1 })] }, 'unclear'],
        ['created by a person, with the sample\'s values', { [LANDED]: [landed()], [AUDIT]: [created('r1', SEEDED, { user_id: 'u1' })] }, 'not a sample'],
        ['created by a named service', { [LANDED]: [landed()], [AUDIT]: [created('r1', SEEDED, { actor: 'svc:flow:f' })] }, 'not a sample'],
        ['no entry of its creation', { [LANDED]: [landed()], [AUDIT]: [] }, 'unclear'],
        ['an entry that does not parse', { [LANDED]: [landed()], [AUDIT]: [{ ...created('r1', {}), new_value: '{' }] }, 'unclear'],
        ['no audit log on this runtime', { [LANDED]: [landed()] }, 'unclear'],
        ['neither record on this runtime', {}, 'unclear'],
    ])('%s: %s', async (_what, records, origin) => {
        expect(await originOf(engineOver({ acc: [{ ...ACME }], ...records }))).toBe(origin);
    });

    it('under a wall only the organization\'s own record speaks', async () => {
        const engine = engineOver({ acc: [{ ...ACME }], [LANDED]: [landed('r1', 'o2')], [AUDIT]: [] });
        expect(await originOf(engine, 'o1')).toBe('unclear');
    });

    it('a row two languages\' datasets name is a sample when it holds the values of either', async () => {
        const engine = engineOver({ acc: [{ ...ACME }], [LANDED]: [], [AUDIT]: [created('r1', SEEDED)] });
        const match = await matchSeedRows({
            engine, graph: GRAPH, report: vi.fn(),
            datasets: [{ object: 'acc', externalId: 'name', records: [{ name: 'Acme', size: 9 }] }, ...DATASETS],
        });
        expect(match).toMatchObject({ rows: [{ object: 'acc', id: 'r1' }], unclear: [], absent: 1 });
    });

    it.each([AUDIT, LANDED])('%s cannot be read: the row stays, the answer counts it, and the reason is said', async (offline) => {
        const tables = { acc: [{ ...ACME }], [LANDED]: [landed()], [AUDIT]: [created('r1', SEEDED)] };
        const engine = engineOver(tables, [offline]);
        const kept = { count: 1, holdingRecords: 0, needed: 0, unclear: 1 };
        const warn = vi.fn();

        expect(await countSeedRows({ engine, datasets: DATASETS, graph: GRAPH, report: vi.fn() })).toEqual({ count: 0, unidentified: 0, kept });
        expect(await purgeSeedRows({ engine, datasets: DATASETS, graph: GRAPH, warn })).toEqual({ deleted: 0, skipped: 0, errors: 0, kept });

        expect(tables.acc).toHaveLength(1);
        expect(warn.mock.calls.flat().join('\n')).toContain(`${offline} is offline`);
    });

    it.each([['younger than its key', T3], ['with no time of creation', undefined]])('the recorded id on a row %s, no entry: unclear', async (_what, created_at) => {
        expect(await originOf(engineOver({ acc: [{ ...ACME, created_at }], [LANDED]: [landed('r1')], [AUDIT]: [] }))).toBe('unclear');
        expect(await originOf(engineOver({ acc: [{ ...ACME, created_at }], [LANDED]: [landed('r1')] }))).toBe('unclear');
    });

    it('an object the datasets name by its short name is found in the audit log under its registered one', async () => {
        const engine = engineOver({ acc: [{ ...ACME }], [LANDED]: [], [AUDIT]: [{ ...created('r1', SEEDED), object_name: 'crm__acc' }] });
        const { getObject } = engine.registry;
        engine.registry.getObject = (name: string) => (name === 'acc' ? { name: 'crm__acc', fields: {} } : getObject(name));
        expect(await originOf(engine)).toBe('sample');
    });

    it('the recorded id, and the audit log cannot be read: unclear', async () => {
        expect(await originOf(engineOver({ acc: [{ ...ACME }], [LANDED]: [landed('r1')] }, [AUDIT]))).toBe('unclear');
    });
});
