// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43160] A purge never deletes a record the seed did not create.
 *
 * ## The defect these pin
 *
 * The purge deletes each sample row through the engine, and the engine's delete
 * cascades: a line item a person added to a sample opportunity was deleted with
 * the opportunity, and neither the count before the purge nor its answer said
 * so, while the console's confirm said "User-added records will NOT be touched".
 *
 * ## The engine here is the real one
 *
 * `ObjectQL` over SQLite. What a delete takes along is the engine's decision,
 * so a double could only repeat this module's own reading of it. The first
 * block asks the engine itself, by deleting a parent of every relation kind,
 * and holds the guard to that answer.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { ExecutionContext } from '@objectstack/spec/kernel';

// The package entry reaches the runtime lazily: loaded here, outside any case's clock.
import '@objectstack/runtime';

import { deleteSampleRows } from './index.js';
import { countSeedRows, purgeSeedRows, type PurgeSeedDataset } from './marketplace-install-local-purge.js';
import { refusesTargetDelete, rowKey, seedRowsToKeep, type RowRef } from './marketplace-install-local-purge-guard.js';

const SYSTEM = { isSystem: true } as ExecutionContext;
const NAME = { type: 'text' };

type Fields = Record<string, Record<string, unknown>>;
interface TestObject { name: string; fields: Fields; managedBy?: string; pkg?: string }

const engines: ObjectQL[] = [];
afterEach(async () => {
    for (const ql of engines.splice(0)) await ql.destroy();
});

const LANDED_KEY: TestObject = {
    name: 'sys_seed_landed_key', managedBy: 'engine-owned', pkg: 'com.sys',
    fields: { object_name: NAME, seed_key: NAME, record_id: NAME },
};

const AUDIT_LOG: TestObject = {
    name: 'sys_audit_log', managedBy: 'engine-owned', pkg: 'com.sys',
    fields: { object_name: NAME, action: NAME, record_id: NAME, user_id: NAME, new_value: NAME },
};

/**
 * A real engine over an in-memory SQLite, with `objects` registered, each by its
 * own package, and the two that tell a load's rows, which {@link insert} fills.
 */
async function boot(objects: TestObject[]): Promise<ObjectQL> {
    const ql = new ObjectQL();
    engines.push(ql);
    ql.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await ql.init();
    for (const { pkg = 'com.sample', ...object } of [...objects, LANDED_KEY, AUDIT_LOG]) ql.registry.registerObject(object as never, pkg);
    await ql.syncSchemas();
    return ql;
}

/**
 * A row written as the system, in `org_a` where the object has a tenant column
 * and `row` names no organization. Recorded as a load's own, which says nothing
 * about a row no seed record names.
 */
async function insert(ql: ObjectQL, object: string, row: Record<string, unknown>): Promise<string> {
    const scoped: Record<string, unknown> = ql.getSchema(object)?.fields?.organization_id ? { organization_id: 'org_a', ...row } : row;
    const id = String((await ql.insert(object, scoped, { context: SYSTEM })).id);
    const organization_id = String(scoped.organization_id ?? 'org_a');
    await ql.insert('sys_seed_landed_key', { object_name: object, seed_key: `[["id","${id}"]]`, record_id: id, organization_id }, { context: SYSTEM });
    await ql.insert('sys_audit_log', { object_name: object, action: 'create', record_id: id, organization_id }, { context: SYSTEM });
    return id;
}

async function names(ql: ObjectQL, object: string): Promise<string[]> {
    return (await ql.find(object, { context: SYSTEM })).map((r: any) => String(r.name)).sort();
}

/** The purge's own inputs for seed records keyed by `name`, objects in parents-first order. */
function sampleSet(sets: Array<[object: string, names: string[]]>) {
    const datasets: PurgeSeedDataset[] = sets.map(([object, keys]) => ({ object, externalId: 'name', records: keys.map((name) => ({ name })) }));
    const order = [...new Set(sets.map(([object]) => object))];
    return { datasets, graph: { insertOrder: order, nodes: order.map((object) => ({ object, dependsOn: [], references: [] })) } };
}

/** Count, then purge, the way the two doors do, and hold them to one answer. */
async function countAndPurge(ql: ObjectQL, sets: Array<[string, string[]]>) {
    const set = sampleSet(sets);
    const count = await countSeedRows({ engine: ql, ...set, report: vi.fn() });
    const warn = vi.fn();
    const purge = await purgeSeedRows({ engine: ql, ...set, warn });
    expect(purge.deleted, `the count said ${count.count}: ${warn.mock.calls.join('\n')}`).toBe(count.count);
    expect(purge.kept).toEqual(count.kept);
    expect(purge.errors).toBe(count.unidentified);
    return purge;
}

/** Every relation a record can hold to a sample row, and what deleting that row does to the record. */
const RELATIONS: Array<{ kind: string; field: Record<string, unknown>; onDelete: 'deleted' | 'emptied' | 'refused' }> = [
    { kind: 'master-detail, cascade', field: { type: 'master_detail', deleteBehavior: 'cascade' }, onDelete: 'deleted' },
    { kind: 'master-detail, no deleteBehavior', field: { type: 'master_detail', required: true }, onDelete: 'deleted' },
    { kind: 'master-detail, restrict', field: { type: 'master_detail', deleteBehavior: 'restrict' }, onDelete: 'refused' },
    { kind: 'lookup, cascade', field: { type: 'lookup', deleteBehavior: 'cascade' }, onDelete: 'deleted' },
    { kind: 'required lookup, cascade', field: { type: 'lookup', required: true, deleteBehavior: 'cascade' }, onDelete: 'deleted' },
    { kind: 'plain lookup', field: { type: 'lookup' }, onDelete: 'emptied' },
    { kind: 'lookup, set_null', field: { type: 'lookup', deleteBehavior: 'set_null' }, onDelete: 'emptied' },
    { kind: 'lookup, restrict', field: { type: 'lookup', deleteBehavior: 'restrict' }, onDelete: 'refused' },
    { kind: 'required lookup', field: { type: 'lookup', required: true }, onDelete: 'refused' },
    { kind: 'list lookup, cascade', field: { type: 'lookup', multiple: true, deleteBehavior: 'cascade' }, onDelete: 'deleted' },
    { kind: 'list lookup', field: { type: 'lookup', multiple: true }, onDelete: 'emptied' },
    { kind: 'list lookup, restrict', field: { type: 'lookup', multiple: true, deleteBehavior: 'restrict' }, onDelete: 'refused' },
    { kind: 'required list lookup', field: { type: 'lookup', multiple: true, required: true }, onDelete: 'refused' },
    { kind: 'user field', field: { type: 'user' }, onDelete: 'emptied' },
    { kind: 'user field, cascade', field: { type: 'user', deleteBehavior: 'cascade' }, onDelete: 'deleted' },
    { kind: 'user field, restrict', field: { type: 'user', deleteBehavior: 'restrict' }, onDelete: 'refused' },
    { kind: 'user field, set_null, required', field: { type: 'user', deleteBehavior: 'set_null', required: true }, onDelete: 'refused' },
];

const parentOf = (field: Record<string, unknown>) => (field.type === 'user' ? 'sys_user' : 'smp_deal');
const linkTo = (field: Record<string, unknown>, id: string) => (field.multiple ? [id] : id);
const bootRelation = (field: Record<string, unknown>) => boot([
    { name: parentOf(field), fields: { name: NAME } },
    { name: 'smp_line', fields: { name: NAME, link: { ...field, reference: parentOf(field) } } },
]);

describe('what a purge does to a record a person added under a sample row, per relation', () => {
    it.each(RELATIONS)('$kind: the engine answers "$onDelete", and the guard reads it the same way', async ({ field, onDelete }) => {
        const ql = await bootRelation(field);
        const parent = await insert(ql, parentOf(field), { name: 'Sample' });
        await insert(ql, 'smp_line', { name: 'Mine', link: linkTo(field, parent) });

        const refused = await ql.delete(parentOf(field), { where: { id: parent }, context: SYSTEM }).then(() => false, (err: any) => {
            expect(err.code).toBe('DELETE_RESTRICTED');
            return true;
        });
        const lineStays = (await names(ql, 'smp_line')).length === 1;
        expect(refused ? 'refused' : lineStays ? 'emptied' : 'deleted').toBe(onDelete);
        expect(refusesTargetDelete(field) !== undefined).toBe(refused);
    });

    it.each(RELATIONS)('$kind: the added record is there after the purge, and only a sample row it depends on stays', async ({ field, onDelete }) => {
        const ql = await bootRelation(field);
        const parent = parentOf(field);
        const held = await insert(ql, parent, { name: 'Sample held' });
        await insert(ql, parent, { name: 'Sample free' });
        await insert(ql, 'smp_line', { name: 'Mine', link: linkTo(field, held) });

        const purge = await countAndPurge(ql, [[parent, ['Sample held', 'Sample free']]]);

        expect(await names(ql, 'smp_line')).toEqual(['Mine']);
        expect(purge.errors).toBe(0);
        if (onDelete === 'emptied') {
            expect(purge).toEqual({ deleted: 2, skipped: 0, errors: 0 });
            expect(await names(ql, parent)).toEqual([]);
        } else {
            expect(await names(ql, parent)).toEqual(['Sample held']);
            expect(purge.kept).toEqual(onDelete === 'deleted'
                ? { count: 1, holdingRecords: 1, needed: 0 }
                : { count: 1, holdingRecords: 0, needed: 1 });
        }
    });

    it.each([
        ['cascade', { count: 1, holdingRecords: 1, needed: 0 }],
        ['restrict', { count: 1, holdingRecords: 0, needed: 1 }],
        ['set_null', undefined],
    ])('a tree, %s: a node a person added under a sample node of the same object', async (deleteBehavior, kept) => {
        const ql = await boot([{ name: 'smp_node', fields: { name: NAME, parent: { type: 'tree', reference: 'smp_node', deleteBehavior } } }]);
        const root = await insert(ql, 'smp_node', { name: 'Root' });
        await insert(ql, 'smp_node', { name: 'Leaf', parent: root });
        await insert(ql, 'smp_node', { name: 'Mine', parent: root });

        const purge = await countAndPurge(ql, [['smp_node', ['Root', 'Leaf']]]);

        expect(purge.kept).toEqual(kept);
        expect(purge.errors).toBe(0);
        expect(await names(ql, 'smp_node')).toEqual(kept ? ['Mine', 'Root'] : ['Mine']);
    });

    it('a required list: a record that also names a row that stays loses only the sample member; one that names sample rows alone keeps the last', async () => {
        const field = { type: 'lookup', multiple: true, required: true };
        const ql = await bootRelation(field);
        const [a, b] = [await insert(ql, 'smp_deal', { name: 'A' }), await insert(ql, 'smp_deal', { name: 'B' })];
        const own = await insert(ql, 'smp_deal', { name: 'Own deal' });
        await insert(ql, 'smp_line', { name: 'Mixed', link: [b, own] });

        expect(await countAndPurge(ql, [['smp_deal', ['B']]])).toEqual({ deleted: 1, skipped: 0, errors: 0 });

        const c = await insert(ql, 'smp_deal', { name: 'C' });
        await insert(ql, 'smp_line', { name: 'Sample only', link: [a, c] });
        const purge = await countAndPurge(ql, [['smp_deal', ['A', 'C']]]);
        expect(purge).toMatchObject({ deleted: 1, errors: 0, kept: { count: 1, holdingRecords: 0, needed: 1 } });
        expect(await names(ql, 'smp_line')).toEqual(['Mixed', 'Sample only']);
    });
});

/** account ⟵ deal ⟵ line, all owned by their parent; `rel` overrides one step. */
const CHAIN: TestObject[] = [
    { name: 'smp_account', fields: { name: NAME } },
    { name: 'smp_deal', fields: { name: NAME, account: { type: 'master_detail', reference: 'smp_account', required: true } } },
    { name: 'smp_line', fields: { name: NAME, deal: { type: 'master_detail', reference: 'smp_deal', required: true } } },
];
const CHAIN_SET: Array<[string, string[]]> = [
    ['smp_account', ['Acme', 'Globex']],
    ['smp_deal', ['Acme deal', 'Acme other', 'Globex deal']],
    ['smp_line', ['Acme line', 'Globex line']],
];
async function seedChain(ql: ObjectQL): Promise<Record<string, string>> {
    const acme = await insert(ql, 'smp_account', { name: 'Acme' });
    const globex = await insert(ql, 'smp_account', { name: 'Globex' });
    const acmeDeal = await insert(ql, 'smp_deal', { name: 'Acme deal', account: acme });
    const acmeOther = await insert(ql, 'smp_deal', { name: 'Acme other', account: acme });
    const globexDeal = await insert(ql, 'smp_deal', { name: 'Globex deal', account: globex });
    const acmeLine = await insert(ql, 'smp_line', { name: 'Acme line', deal: acmeDeal });
    await insert(ql, 'smp_line', { name: 'Globex line', deal: globexDeal });
    return { acme, globex, acmeDeal, acmeOther, globexDeal, acmeLine };
}

describe('depth, packages and what goes', () => {
    it('sample rows with nothing added under them all go, and the answer names no kept row', async () => {
        const ql = await boot(CHAIN);
        await seedChain(ql);
        expect(await countAndPurge(ql, CHAIN_SET)).toEqual({ deleted: 7, skipped: 0, errors: 0 });
        for (const { name } of CHAIN) expect(await names(ql, name)).toEqual([]);
    });

    it('a record two levels down keeps the whole chain above it, and the rest of the sample data goes', async () => {
        const ql = await boot(CHAIN);
        const { acmeDeal } = await seedChain(ql);
        await insert(ql, 'smp_line', { name: 'Mine', deal: acmeDeal });

        const purge = await countAndPurge(ql, CHAIN_SET);

        expect(purge).toEqual({ deleted: 5, skipped: 0, errors: 0, kept: { count: 2, holdingRecords: 2, needed: 0 } });
        expect(await names(ql, 'smp_account')).toEqual(['Acme']);
        expect(await names(ql, 'smp_deal')).toEqual(['Acme deal']);
        expect(await names(ql, 'smp_line')).toEqual(['Mine']);
    });

    it('once the added record is gone, the next purge deletes the rows it kept', async () => {
        const ql = await boot(CHAIN);
        const { acmeDeal } = await seedChain(ql);
        const mine = await insert(ql, 'smp_line', { name: 'Mine', deal: acmeDeal });
        await countAndPurge(ql, CHAIN_SET);
        await ql.delete('smp_line', { where: { id: mine }, context: SYSTEM });

        expect(await countAndPurge(ql, CHAIN_SET)).toEqual({ deleted: 2, skipped: 5, errors: 0 });
        expect(await names(ql, 'smp_account')).toEqual([]);
    });

    it('a record in an object of another package counts the same', async () => {
        const ql = await boot([...CHAIN, {
            name: 'own_visit', pkg: 'com.customer.own',
            fields: { name: NAME, deal: { type: 'master_detail', reference: 'smp_deal', required: true } },
        }]);
        const { globexDeal } = await seedChain(ql);
        await insert(ql, 'own_visit', { name: 'My visit', deal: globexDeal });

        const purge = await countAndPurge(ql, CHAIN_SET);

        expect(purge).toMatchObject({ deleted: 5, errors: 0, kept: { count: 2, holdingRecords: 2, needed: 0 } });
        expect(await names(ql, 'own_visit')).toEqual(['My visit']);
        expect(await names(ql, 'smp_account')).toEqual(['Globex']);
    });

    it('a sample row a kept one requires stays with it, through a reference that cascades nothing', async () => {
        const ql = await boot([
            { name: 'smp_account', fields: { name: NAME } },
            { name: 'smp_deal', fields: { name: NAME, account: { type: 'lookup', reference: 'smp_account', required: true } } },
            { name: 'smp_line', fields: { name: NAME, deal: { type: 'master_detail', reference: 'smp_deal', required: true } } },
        ]);
        const { acmeDeal } = await seedChain(ql);
        await insert(ql, 'smp_line', { name: 'Mine', deal: acmeDeal });

        const purge = await countAndPurge(ql, CHAIN_SET);

        expect(purge).toEqual({ deleted: 5, skipped: 0, errors: 0, kept: { count: 2, holdingRecords: 1, needed: 1 } });
        expect(await names(ql, 'smp_account')).toEqual(['Acme']);
    });

    it('a sample row that must stay keeps every sample row above it, when only a refusal holds it', async () => {
        const ql = await boot([...CHAIN, {
            name: 'own_note', fields: { name: NAME, line: { type: 'lookup', reference: 'smp_line', required: true } },
        }]);
        const { acmeLine } = await seedChain(ql);
        await insert(ql, 'own_note', { name: 'My note', line: acmeLine });

        const purge = await countAndPurge(ql, CHAIN_SET);

        expect(purge).toEqual({ deleted: 4, skipped: 0, errors: 0, kept: { count: 3, holdingRecords: 0, needed: 3 } });
        expect(await names(ql, 'smp_line')).toEqual(['Acme line']);
        expect(await names(ql, 'smp_deal')).toEqual(['Acme deal']);
    });

    it.each([
        ['engine-owned', true],
        ['append-only', true],
        ['system-data', false],
        [undefined, false],
    ])('a row of an object declared managedBy: %s goes with its sample row: %s', async (managedBy, goes) => {
        const ql = await boot([
            { name: 'smp_deal', fields: { name: NAME } },
            { name: 'smp_history', managedBy, fields: { name: NAME, deal: { type: 'master_detail', reference: 'smp_deal', required: true } } },
        ]);
        const deal = await insert(ql, 'smp_deal', { name: 'Sample' });
        await insert(ql, 'smp_history', { name: 'stage changed', deal });

        const purge = await countAndPurge(ql, [['smp_deal', ['Sample']]]);

        expect(purge).toEqual(goes
            ? { deleted: 1, skipped: 0, errors: 0 }
            : { deleted: 0, skipped: 0, errors: 0, kept: { count: 1, holdingRecords: 1, needed: 0 } });
        expect(await names(ql, 'smp_history')).toEqual(goes ? [] : ['stage changed']);
    });

    it('a record of another organization under a sample row keeps it: the delete would cross the wall', async () => {
        const ql = await boot([
            { name: 'smp_deal', fields: { name: NAME } },
            { name: 'smp_line', fields: { name: NAME, deal: { type: 'master_detail', reference: 'smp_deal', required: true } } },
        ]);
        const deal = await insert(ql, 'smp_deal', { name: 'Sample' });
        await insert(ql, 'smp_line', { name: 'Theirs', deal, organization_id: 'org_b' });
        const set = sampleSet([['smp_deal', ['Sample']]]);

        const purge = await purgeSeedRows({ engine: ql, ...set, organizationId: 'org_a', warn: vi.fn() });

        expect(purge).toEqual({ deleted: 0, skipped: 0, errors: 0, kept: { count: 1, holdingRecords: 1, needed: 0 } });
        expect(await names(ql, 'smp_line')).toEqual(['Theirs']);
    });
});

describe('what the guard does when it cannot know, and when the rows move', () => {
    /** `ql` with `over` in place of some of its members; every other call is the real engine's. */
    const engineWith = (ql: ObjectQL, over: Record<string, unknown>) => new Proxy(ql, {
        get: (target, key) => {
            const value = key in over ? over[key as string] : Reflect.get(target, key, target);
            return typeof value === 'function' ? value.bind(target) : value;
        },
    });

    it('a row whose delete cannot be judged is an error and stays; it is never counted as one that goes', async () => {
        const ql = await boot(CHAIN);
        await seedChain(ql);
        const engine = engineWith(ql, {
            inspectCascadeDelete: async (object: string, id: string) => {
                if (object === 'smp_deal') throw new Error('connection reset');
                return ql.inspectCascadeDelete(object, id);
            },
        });
        const set = sampleSet([['smp_deal', ['Acme deal']]]);
        const warn = vi.fn();

        expect(await countSeedRows({ engine, ...set, report: vi.fn() })).toEqual({ count: 0, unidentified: 1 });
        expect(await purgeSeedRows({ engine, ...set, warn })).toEqual({ deleted: 0, skipped: 0, errors: 1 });
        expect(warn.mock.calls.join('\n')).toContain('connection reset');
        expect(await names(ql, 'smp_deal')).toContain('Acme deal');
    });

    it('an engine that declares relations but cannot list what a delete takes along gets nothing deleted', async () => {
        const ql = await boot(CHAIN);
        await seedChain(ql);
        const engine = engineWith(ql, { inspectCascadeDelete: undefined });
        const purge = await purgeSeedRows({ engine, ...sampleSet([['smp_account', ['Acme', 'Globex']]]), warn: vi.fn() });
        expect(purge).toEqual({ deleted: 0, skipped: 0, errors: 2 });
        expect(await names(ql, 'smp_account')).toEqual(['Acme', 'Globex']);
    });

    it('a record added after the guard read, before its sample row is deleted, still keeps the row', async () => {
        const ql = await boot(CHAIN);
        const { acme } = await seedChain(ql);
        let added = false;
        const engine = engineWith(ql, {
            delete: async (object: string, options: any) => {
                const result = await ql.delete(object, options);
                if (!added) {
                    added = true;
                    await insert(ql, 'smp_deal', { name: 'Mine', account: acme });
                }
                return result;
            },
        });

        const purge = await purgeSeedRows({ engine, ...sampleSet(CHAIN_SET), warn: vi.fn() });

        expect(purge).toEqual({ deleted: 6, skipped: 0, errors: 0, kept: { count: 1, holdingRecords: 1, needed: 0 } });
        expect(await names(ql, 'smp_deal')).toEqual(['Mine']);
        expect(await names(ql, 'smp_account')).toEqual(['Acme']);
    });

    it('asked on its own, it names the rows that hold a record and deletes nothing', async () => {
        const ql = await boot(CHAIN);
        const { acme, globex, acmeDeal } = await seedChain(ql);
        await insert(ql, 'smp_line', { name: 'Mine', deal: acmeDeal });
        const rows: RowRef[] = [{ object: 'smp_account', id: acme }, { object: 'smp_account', id: globex }, { object: 'smp_deal', id: acmeDeal }];

        const { keep, unread } = await seedRowsToKeep({ engine: ql, rows });

        // Globex's own deal and line are not in `rows`, so they are somebody's records to this caller.
        expect([...keep]).toEqual(rows.map((row) => [rowKey(row), 'holds-record']));
        expect(unread.size).toBe(0);
        expect(await names(ql, 'smp_account')).toEqual(['Acme', 'Globex']);
    });
});

/**
 * [#43574] The door for a host whose purge already holds the sample rows' ids,
 * imported from the package entry, as that host imports it.
 */
describe('deleteSampleRows: the same purge, for rows named by id', () => {
    const rowsOf = (ids: Record<string, string>): RowRef[] => [
        ...[ids.acme, ids.globex].map((id) => ({ object: 'smp_account', id })),
        ...[ids.acmeDeal, ids.acmeOther, ids.globexDeal].map((id) => ({ object: 'smp_deal', id })),
        ...[ids.acmeLine, ids.globexLine].map((id) => ({ object: 'smp_line', id })),
    ];
    async function seedRows(ql: ObjectQL) {
        const ids = await seedChain(ql);
        const [globexLine] = await ql.find('smp_line', { where: { name: 'Globex line' }, context: SYSTEM });
        return { ids, rows: rowsOf({ ...ids, globexLine: String(globexLine.id) }) };
    }

    it('with nothing added, deletes every row, and answers no kept', async () => {
        const ql = await boot(CHAIN);
        const { rows } = await seedRows(ql);
        expect(await deleteSampleRows({ engine: ql, rows, warn: vi.fn() })).toEqual({ deleted: 7, skipped: 0, errors: 0 });
        for (const { name } of CHAIN) expect(await names(ql, name)).toEqual([]);
    });

    it('a record a person added survives with the rows above it, counted as kept', async () => {
        const ql = await boot(CHAIN);
        const { ids, rows } = await seedRows(ql);
        await insert(ql, 'smp_line', { name: 'Mine', deal: ids.acmeDeal });

        expect(await deleteSampleRows({ engine: ql, rows, warn: vi.fn() }))
            .toEqual({ deleted: 5, skipped: 0, errors: 0, kept: { count: 2, holdingRecords: 2, needed: 0 } });
        expect(await names(ql, 'smp_line')).toEqual(['Mine']);
        expect(await names(ql, 'smp_deal')).toEqual(['Acme deal']);
        expect(await names(ql, 'smp_account')).toEqual(['Acme']);
    });

    it('a row that is already gone is skipped, neither an error nor reported', async () => {
        const ql = await boot(CHAIN);
        const { ids, rows } = await seedRows(ql);
        // Takes its deal and line along: three of the seven rows are gone.
        await ql.delete('smp_account', { where: { id: ids.globex }, context: SYSTEM });
        const warn = vi.fn();

        expect(await deleteSampleRows({ engine: ql, rows, warn })).toEqual({ deleted: 4, skipped: 3, errors: 0 });
        expect(warn).not.toHaveBeenCalled();
    });

    it('a delete the engine refuses is an error, reported with its row', async () => {
        const ql = await boot(CHAIN);
        const { ids } = await seedRows(ql);
        ql.registerHook('beforeDelete', async () => { throw new Error('locked by a hook'); }, { object: 'smp_line' } as never);
        const warn = vi.fn();

        expect(await deleteSampleRows({ engine: ql, rows: [{ object: 'smp_line', id: ids.acmeLine }], warn }))
            .toEqual({ deleted: 0, skipped: 0, errors: 1 });
        expect(warn.mock.calls.join('\n')).toMatch(new RegExp(`smp_line#${ids.acmeLine}.*locked by a hook`));
    });

    // The registry answers `smp__account` to its short name too, and the engine's walk uses both.
    it.each([
        ['their short names', 'account', 'line'],
        ['their registered names', 'smp__account', 'smp__line'],
    ])('rows of prefixed objects, given under %s, are recognised as the sample\'s own', async (_, account, line) => {
        const ql = await boot([
            { name: 'smp__account', fields: { name: NAME } },
            { name: 'smp__line', fields: { name: NAME, account: { type: 'master_detail', reference: 'account', required: true } } },
        ]);
        const [free, held] = [await insert(ql, account, { name: 'Free' }), await insert(ql, account, { name: 'Held' })];
        const sample = await insert(ql, line, { name: 'Sample line', account: free });
        await insert(ql, line, { name: 'Mine', account: held });

        const purge = await deleteSampleRows({
            engine: ql,
            rows: [{ object: account, id: free }, { object: account, id: held }, { object: line, id: sample }],
            warn: vi.fn(),
        });

        expect(purge).toEqual({ deleted: 2, skipped: 0, errors: 0, kept: { count: 1, holdingRecords: 1, needed: 0 } });
        expect(await names(ql, account)).toEqual(['Held']);
        expect(await names(ql, line)).toEqual(['Mine']);
    });
});

describe('a sample with no recorded id, in an object registered under a prefixed name (#47862)', () => {
    it.each(['account', 'smp__account'])('is found in the audit log when the dataset says %s', async (object) => {
        const ql = await boot([{ name: 'smp__account', fields: { name: NAME, city: NAME } }]);
        // The audit log's writer copies the name the engine gives a hook.
        ql.registerHook('afterInsert', async (ctx: any) => {
            if (ctx.object.startsWith('sys_')) return;
            await ql.insert('sys_audit_log', {
                object_name: ctx.object, action: 'create', record_id: String(ctx.result.id), organization_id: 'org_a', new_value: JSON.stringify(ctx.result),
            }, { context: SYSTEM });
        });
        await ql.insert(object, { name: 'Acme', city: 'Oslo', organization_id: 'org_a' }, { context: SYSTEM });
        expect(await ql.find('sys_audit_log', { context: SYSTEM })).toHaveLength(1);

        const graph = { insertOrder: [object], nodes: [{ object, dependsOn: [], references: [] }] };
        const datasets: PurgeSeedDataset[] = [{ object, externalId: 'name', records: [{ name: 'Acme', city: 'Oslo' }] }];
        expect(await countSeedRows({ engine: ql, datasets, graph, report: vi.fn() })).toMatchObject({ count: 1 });
    });
});
