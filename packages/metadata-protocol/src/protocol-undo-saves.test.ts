// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44074] `undoableMetaItemSaves`: saves of several items that can be taken
 * back when one of them fails.
 *
 * The protocol and its repository are the real ones, over a stub store that
 * keeps every row, so "put back" is read off `sys_metadata` and compared with
 * what stood there before the saves. The rule under test: an item is either
 * back as it was, or named with the reason it is not.
 */

// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { bindCatalogNameHolderReaders } from '@objectstack/core';
import { registerMetadataTypeRedactor } from '@objectstack/spec/kernel';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { undoableMetaItemSaves } from './protocol-undo-saves.js';
import { NO_PACKAGE_SCOPED_READS } from './no-package-scoped-reads.testkit.js';

type Row = Record<string, any>;

const APP = 'com.example.shop';
const MANIFEST = { id: APP, name: 'Shop', version: '0.1.0', type: 'app', scope: 'project', namespace: 'shop' };
const TRAIL = { actor: 'usr_admin', message: 'put back: the install failed' };

function matches(row: Row, where: Record<string, unknown> = {}): boolean {
    return Object.entries(where).every(([key, want]) => {
        if (want === undefined) return true;
        if (key === '$or') return (want as Array<Record<string, unknown>>).some((c) => matches(row, c));
        const have = row[key] ?? null;
        if (want !== null && typeof want === 'object') return (want as { $in: unknown[] }).$in.includes(have);
        return have === want;
    });
}

function setup() {
    const tables = new Map<string, Row[]>();
    const table = (name: string) => {
        if (!tables.has(name)) tables.set(name, []);
        return tables.get(name)!;
    };
    /** Position names people hold. */
    const held = new Set<string>();
    /** Thrown by the next write of the `sys_metadata` row of this name. */
    const brokenRow: { name?: string } = {};
    const registerItem = vi.fn();
    let ids = 0;
    const select = (t: string, q?: { where?: Record<string, unknown>; orderBy?: Array<{ field: string; order: string }> }) => {
        const rows = table(t).filter((r) => matches(r, q?.where));
        const [by] = q?.orderBy ?? [];
        return by ? rows.sort((a, b) => (a[by.field] < b[by.field] ? -1 : 1) * (by.order === 'desc' ? -1 : 1)) : rows;
    };
    const refuseBroken = (rows: Row[]) => {
        if (brokenRow.name !== undefined && rows.some((r) => r.name === brokenRow.name)) throw new Error('disk full');
    };
    const engine: any = {
        async find(t: string, q?: { where?: Record<string, unknown>; limit?: number }) {
            const rows = select(t, q);
            return (typeof q?.limit === 'number' ? rows.slice(0, q.limit) : rows).map((r) => ({ ...r }));
        },
        async findOne(t: string, q: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(t, q);
            const [row] = select(t, q);
            return row ? { ...row } : null;
        },
        async insert(t: string, data: Row) {
            const row = { id: `${t}_${++ids}`, ...data };
            table(t).push(row);
            return { ...row };
        },
        async update(t: string, data: Row, q?: Record<string, unknown>) {
            assertEngineUpdateDispatch(data, q);
            const where = (q as { where?: Record<string, unknown> } | undefined)?.where ?? { id: data.id };
            const hit = table(t).filter((r) => matches(r, where));
            if (t === 'sys_metadata') refuseBroken(hit);
            for (const r of hit) Object.assign(r, data);
            return { id: hit[0]?.id ?? null };
        },
        async delete(t: string, q?: Record<string, unknown>) {
            assertEngineDeleteDispatch(q);
            const gone = table(t).filter((r) => matches(r, (q as { where: Record<string, unknown> }).where));
            if (t === 'sys_metadata') refuseBroken(gone);
            tables.set(t, table(t).filter((r) => !gone.includes(r)));
            return { deleted: gone.length };
        },
        async transaction<T>(cb: (ctx: any, info: { owned: boolean }) => Promise<T>): Promise<T> {
            return cb(undefined, { owned: true });
        },
        registry: {
            ...NO_PACKAGE_SCOPED_READS,
            registerItem,
            registerObject: () => {},
            unregisterItem: () => {},
            listItems: () => [],
            getItem: () => undefined,
            getAllObjects: () => [],
            getObject: (name: string) => (name === 'crm_lead' ? { name, fields: { name: { type: 'text' }, email: { type: 'text' } } } : undefined),
            getArtifactItem: () => undefined,
            isPackageDisabled: () => false,
            getPackage: (id: string) => (id === APP ? { manifest: MANIFEST, status: 'installed', enabled: true } : undefined),
            getNamespaceOwners: () => [APP],
        },
    };
    const holders = (object: string) => async ({ name }: { name: string }) => ({ count: held.has(name) ? 1 : 0, object });
    bindCatalogNameHolderReaders(engine, { position: holders('sys_user_position'), permission: holders('sys_user_permission_set') });
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map());
    /** What stands stored, whole bodies, whatever order the rows are in. */
    const stored = () => Object.fromEntries(table('sys_metadata')
        .map((r): [string, unknown] => [`${r.type}/${r.name}`, typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata])
        .sort(([a], [b]) => a.localeCompare(b)));
    const history = (name: string) => table('sys_metadata_history').filter((r) => r.name === name).map((r) => r.operation_type);
    return { protocol, engine, table, stored, history, held, brokenRow, registerItem };
}

const request = (type: string, name: string, item: Row) =>
    ({ type, name, item: { name, label: name, ...item }, mode: 'publish' as const, packageId: APP, actor: 'usr_admin' });
const board = (name: string, label: string) => request('dashboard', name, { label, columns: 12, widgets: [] });
const flow = (description: string, config: Row = {}) => request('flow', 'shop_notify', {
    description, type: 'autolaunched', status: 'active', runAs: 'user',
    nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'call', type: 'http', label: 'Call', config: { url: 'https://example.com', method: 'POST', ...config } },
        { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'a', source: 'start', target: 'call' }, { id: 'b', source: 'call', target: 'end' }],
});

describe('undoableMetaItemSaves puts back what its saves changed', () => {
    it('a replaced item is back at its earlier version, a new one is gone, an unchanged one is untouched, and the history keeps every step', async () => {
        const { protocol, stored, history, registerItem } = setup();
        await protocol.saveMetaItem(board('shop_ours', 'Ours'));
        await protocol.saveMetaItem(board('shop_same', 'Same'));
        const before = stored();

        const saves = undoableMetaItemSaves(protocol, APP);
        await saves.save(board('shop_ours', 'From the file'));
        await saves.save(board('shop_same', 'Same'));
        await saves.save(board('shop_new', 'New'));
        expect(stored()).toMatchObject({ 'dashboard/shop_ours': { label: 'From the file' }, 'dashboard/shop_new': { label: 'New' } });
        expect(await saves.changedSince()).toEqual([]);

        registerItem.mockClear();
        expect(await saves.undo(TRAIL)).toEqual({
            restored: [{ type: 'dashboard', name: 'shop_same' }, { type: 'dashboard', name: 'shop_ours' }],
            removed: [{ type: 'dashboard', name: 'shop_new' }],
            notUndone: [],
        });
        expect(stored()).toEqual(before);
        expect(history('shop_ours')).toHaveLength(3);
        expect(history('shop_ours').slice(-1)).toEqual(['revert']);
        expect(history('shop_new').slice(-1)).toEqual(['delete']);
        // Served again as well as stored again.
        expect(registerItem.mock.calls.filter(([type]) => type === 'dashboard').map(([, item]) => item.label)).toContain('Ours');
    });

    it('a save that threw after its row was written is put back with the others; a refused one left nothing to put back', async () => {
        const { protocol, stored } = setup();
        await protocol.saveMetaItem(board('shop_ours', 'Ours'));
        const before = stored();
        const saves = undoableMetaItemSaves(protocol, APP);
        const save = protocol.saveMetaItem.bind(protocol);
        vi.spyOn(protocol, 'saveMetaItem').mockImplementationOnce(async (sent) => { await save(sent); throw new Error('connection lost'); });
        await expect(saves.save(board('shop_ours', 'From the file'))).rejects.toThrow('connection lost');
        await expect(saves.save(request('dashboard', 'shop_bad', { widgets: 'none' }))).rejects.toMatchObject({ status: 422 });
        expect(stored()).toMatchObject({ 'dashboard/shop_ours': { label: 'From the file' } });
        expect(await saves.undo(TRAIL)).toEqual({ restored: [{ type: 'dashboard', name: 'shop_ours' }], removed: [], notUndone: [] });
        expect(stored()).toEqual(before);
    });

    it('a form: the old-shape view row its publish removed is back too', async () => {
        const { protocol, stored, table } = setup();
        const sections = [{ label: 'Main', fields: ['name', 'email'] }];
        // As a release before the form type stored it: no door of today writes such a row.
        const body = { name: 'crm_lead.quick', label: 'Quick', object: 'crm_lead', viewKind: 'form', config: { type: 'simple', sections } };
        table('sys_metadata').push({
            id: 'old_view', type: 'view', name: 'crm_lead.quick', package_id: APP, organization_id: null, state: 'active', version: 1,
            metadata: JSON.stringify(body), checksum: null,
        });

        const saves = undoableMetaItemSaves(protocol, APP);
        await saves.save(request('form', 'crm_lead.quick', { object: 'crm_lead', type: 'simple', sections }));
        expect(Object.keys(stored())).toEqual(['form/crm_lead.quick']);
        expect(await saves.undo(TRAIL)).toEqual({ restored: [], removed: [{ type: 'form', name: 'crm_lead.quick' }], notUndone: [] });
        expect(stored()).toEqual({ 'view/crm_lead.quick': body });
    });
});

describe('undoableMetaItemSaves names what it did not put back', () => {
    it('an item somebody changed or removed since is left as they left it, and the others still go back', async () => {
        const { protocol, stored } = setup();
        for (const name of ['shop_a', 'shop_b', 'shop_c']) await protocol.saveMetaItem(board(name, 'Ours'));
        const saves = undoableMetaItemSaves(protocol, APP);
        for (const name of ['shop_a', 'shop_b', 'shop_c', 'shop_new']) await saves.save(board(name, 'From the file'));
        await protocol.saveMetaItem(board('shop_b', 'Edited meanwhile'));
        await protocol.saveMetaItem(board('shop_new', 'Edited meanwhile'));
        await protocol.deleteMetaItem({ type: 'dashboard', name: 'shop_c', packageId: APP });

        const changed = ['shop_b', 'shop_c', 'shop_new'].map((name) => ({ type: 'dashboard', name }));
        expect(await saves.changedSince()).toEqual(changed);
        expect(await saves.undo(TRAIL)).toEqual({
            restored: [{ type: 'dashboard', name: 'shop_a' }],
            removed: [],
            notUndone: [...changed].reverse().map((item) => ({ ...item, reason: 'changed_since', existedBefore: item.name !== 'shop_new' })),
        });
        expect(stored()).toMatchObject({
            'dashboard/shop_a': { label: 'Ours' }, 'dashboard/shop_b': { label: 'Edited meanwhile' }, 'dashboard/shop_new': { label: 'Edited meanwhile' },
        });
        expect(stored()).not.toHaveProperty('dashboard/shop_c');
    });

    it('an edit that lands between the comparison and the write is not overwritten', async () => {
        const { protocol, engine, stored } = setup();
        await protocol.saveMetaItem(board('shop_a', 'Ours'));
        const saves = undoableMetaItemSaves(protocol, APP);
        await saves.save(board('shop_a', 'From the file'));
        // The undo's own write opens the first transaction after the comparison.
        const open = engine.transaction;
        engine.transaction = async (cb: any) => {
            engine.transaction = open;
            await protocol.saveMetaItem(board('shop_a', 'Edited meanwhile'));
            return open(cb);
        };
        expect((await saves.undo(TRAIL)).notUndone).toEqual([{ type: 'dashboard', name: 'shop_a', reason: 'changed_since', existedBefore: true }]);
        expect(stored()).toMatchObject({ 'dashboard/shop_a': { label: 'Edited meanwhile' } });
    });

    it('a step the store fails is named with its cause, and the others still go back', async () => {
        const { protocol, stored, brokenRow } = setup();
        for (const name of ['shop_a', 'shop_b']) await protocol.saveMetaItem(board(name, 'Ours'));
        const saves = undoableMetaItemSaves(protocol, APP);
        for (const name of ['shop_a', 'shop_b', 'shop_new']) await saves.save(board(name, 'From the file'));
        brokenRow.name = 'shop_b';
        const undone = await saves.undo(TRAIL);
        expect(undone.restored).toEqual([{ type: 'dashboard', name: 'shop_a' }]);
        expect(undone.removed).toEqual([{ type: 'dashboard', name: 'shop_new' }]);
        expect(undone.notUndone).toEqual([{ type: 'dashboard', name: 'shop_b', reason: 'failed', existedBefore: true, error: expect.any(Error) }]);
        expect(stored()).toMatchObject({ 'dashboard/shop_a': { label: 'Ours' }, 'dashboard/shop_b': { label: 'From the file' } });
    });

    it('a new position people hold by now stays, and one nobody holds goes', async () => {
        const { protocol, stored, held } = setup();
        const saves = undoableMetaItemSaves(protocol, APP);
        for (const name of ['shop_rep', 'shop_clerk']) await saves.save(request('position', name, {}));
        held.add('shop_rep');
        const undone = await saves.undo(TRAIL);
        expect(undone.removed).toEqual([{ type: 'position', name: 'shop_clerk' }]);
        expect(undone.notUndone).toMatchObject([{ type: 'position', name: 'shop_rep', reason: 'in_use', existedBefore: false }]);
        expect(Object.keys(stored())).toEqual(['position/shop_rep']);
    });

    it('a row that is back while the served one could not follow is told apart', async () => {
        const { protocol, stored, registerItem } = setup();
        await protocol.saveMetaItem(board('shop_a', 'Ours'));
        const saves = undoableMetaItemSaves(protocol, APP);
        await saves.save(board('shop_a', 'From the file'));
        registerItem.mockImplementation(() => { throw new Error('registry is sealed'); });
        expect((await saves.undo(TRAIL)).notUndone).toMatchObject([{ name: 'shop_a', reason: 'still_served', existedBefore: true }]);
        expect(stored()).toMatchObject({ 'dashboard/shop_a': { label: 'Ours' } });
    });

    describe('a credential the saved body carried', () => {
        // The channel keeps the one credential of an item, outside its body.
        beforeAll(() => registerMetadataTypeRedactor('flow', (item) => ({ item, redactedKeys: [] })));
        const strip = (body: any) => {
            const out = structuredClone(body);
            for (const node of out?.nodes ?? []) delete node.config?.headers;
            return out;
        };

        it('replaced the one the item had: the item is back and that is named', async () => {
            const { protocol, stored } = setup();
            protocol.registerCredentialChannel('flow', {
                store: async ({ body }: { body: unknown }) => strip(body), heldPaths: async () => [], strip, discard: async () => undefined,
            } as never);
            await protocol.saveMetaItem(flow('Ours'));
            const before = stored();

            const plain = undoableMetaItemSaves(protocol, APP);
            await plain.save(flow('From the file'));
            expect(await plain.undo(TRAIL)).toMatchObject({ restored: [{ type: 'flow', name: 'shop_notify' }], notUndone: [] });

            const carrying = undoableMetaItemSaves(protocol, APP);
            await carrying.save(flow('From the file', { headers: { 'X-Key': 'not-a-real-token' } }));
            expect(await carrying.undo(TRAIL)).toEqual({
                restored: [], removed: [],
                notUndone: [{ type: 'flow', name: 'shop_notify', reason: 'credential_replaced', existedBefore: true }],
            });
            expect(stored()).toEqual(before);
        });
    });
});
