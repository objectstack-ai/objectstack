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
    /** The stored positions that name a permission set, for the sets that have any. */
    const named = new Map<string, string[]>();
    /** What a save of a renamed position moves to it, how many of those would go back, and the old names in use again. */
    const moves = new Map<string, { count: number; from: string[]; back: number; inUse?: string[] }>();
    const movedBack: string[] = [];
    /** Thrown by the next write of the `sys_metadata` row of this name. */
    const brokenRow: { name?: string } = {};
    /** The next `stop` of the recorder throws, against its contract. */
    const brokenStop: { next?: boolean } = {};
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
            listItems: (type: string) => (type === 'object' ? [{ name: 'crm_lead', _packageId: APP, fields: { name: { type: 'text' }, email: { type: 'text' } } }] : []),
            getItem: () => undefined,
            getAllObjects: () => [],
            getObject: (name: string) => (name === 'crm_lead' ? { name, fields: { name: { type: 'text' }, email: { type: 'text' } } } : undefined),
            getArtifactItem: () => undefined,
            isPackageDisabled: () => false,
            getPackage: (id: string) => (id === APP ? { manifest: MANIFEST, status: 'installed', enabled: true } : undefined),
            getNamespaceOwners: () => [APP],
        },
    };
    const holders = (object: string) => async ({ name }: { name: string }) => ({ count: held.has(name) ? moves.get(name)?.count ?? 1 : 0, object, ...(named.has(name) ? { positions: named.get(name)! } : {}) });
    bindCatalogNameHolderReaders(engine, {
        position: holders('sys_user_position'), permission: holders('sys_user_permission_set'),
        recordPositionMoves: (position) => ({
            stop: async () => {
                if (brokenStop.next) { brokenStop.next = false; throw new Error('recorder is broken'); }
                const move = moves.get(position) ?? { count: 0, from: [], back: 0, inUse: undefined };
                if (move.count > 0) held.add(position);
                return {
                    count: move.count, from: move.from,
                    returnable: async () => move.back,
                    moveBack: async () => { movedBack.push(position); return { stayed: move.count - move.back, ...(move.inUse ? { inUse: move.inUse } : {}) }; },
                };
            },
        }),
    });
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map());
    /** What stands stored, whole bodies, whatever order the rows are in. */
    const stored = () => Object.fromEntries(table('sys_metadata')
        .map((r): [string, unknown] => [`${r.type}/${r.name}`, typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata])
        .sort(([a], [b]) => a.localeCompare(b)));
    const history = (name: string) => table('sys_metadata_history').filter((r) => r.name === name).map((r) => r.operation_type);
    return { protocol, engine, table, stored, history, held, named, moves, movedBack, brokenRow, brokenStop, registerItem };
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
        expect(await saves.keptItems()).toEqual([]);

        registerItem.mockClear();
        expect(await saves.undo(TRAIL)).toEqual({
            restored: [{ type: 'dashboard', name: 'shop_same' }, { type: 'dashboard', name: 'shop_ours' }],
            removed: [{ type: 'dashboard', name: 'shop_new' }],
            notUndone: [],
            leftBehind: [],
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
        expect(await saves.undo(TRAIL)).toEqual({ restored: [{ type: 'dashboard', name: 'shop_ours' }], removed: [], notUndone: [], leftBehind: [] });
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
        expect(await saves.undo(TRAIL)).toEqual({ restored: [], removed: [{ type: 'form', name: 'crm_lead.quick' }], notUndone: [], leftBehind: [] });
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
        expect(await saves.keptItems()).toEqual(changed);
        expect(await saves.undo(TRAIL)).toEqual({
            restored: [{ type: 'dashboard', name: 'shop_a' }],
            removed: [],
            notUndone: [...changed].reverse().map((item) => ({ ...item, reason: 'changed_since', existedBefore: item.name !== 'shop_new' })),
            leftBehind: [],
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

    it('an item whose write failed, and whose row cannot be read since, is named: nobody can say what stands there', async () => {
        const { protocol, engine, stored } = setup();
        for (const name of ['shop_a', 'shop_b']) await protocol.saveMetaItem(board(name, 'Ours'));
        const saves = undoableMetaItemSaves(protocol, APP);
        await saves.save(board('shop_a', 'From the file'));
        const save = protocol.saveMetaItem.bind(protocol);
        const findOne = engine.findOne;
        vi.spyOn(protocol, 'saveMetaItem').mockImplementationOnce(async (sent) => {
            await save(sent);
            engine.findOne = async (t: string, q: { where: Record<string, unknown> }) => {
                if (q.where.name === 'shop_b') throw new Error('connection lost');
                return findOne(t, q);
            };
            throw new Error('connection lost');
        });
        await expect(saves.save(board('shop_b', 'From the file'))).rejects.toThrow('connection lost');
        expect(await saves.keptItems()).toEqual([{ type: 'dashboard', name: 'shop_b' }]);
        expect(await saves.undo(TRAIL)).toEqual({
            restored: [{ type: 'dashboard', name: 'shop_a' }], removed: [],
            notUndone: [{ type: 'dashboard', name: 'shop_b', reason: 'unknown', existedBefore: true }], leftBehind: [],
        });
        expect(stored()).toMatchObject({ 'dashboard/shop_a': { label: 'Ours' } });

        // Readable again by the undo and still the earlier row: nothing was written, so nothing is named.
        engine.findOne = findOne;
        vi.spyOn(protocol, 'saveMetaItem').mockImplementationOnce(async () => {
            engine.findOne = async () => { throw new Error('connection lost'); };
            throw new Error('connection lost');
        });
        const again = undoableMetaItemSaves(protocol, APP);
        await expect(again.save(board('shop_a', 'From the file'))).rejects.toThrow('connection lost');
        engine.findOne = findOne;
        expect(await again.undo(TRAIL)).toEqual({ restored: [], removed: [], notUndone: [], leftBehind: [] });
    });
});

describe('undoableMetaItemSaves tells what else the package holds', () => {
    it('every item these saves did not write, drafts included, and none they did', async () => {
        const { protocol } = setup();
        const saves = undoableMetaItemSaves(protocol, APP);
        await saves.save(board('shop_new', 'From the file'));
        expect(await saves.addedByOthers()).toEqual([]);
        await protocol.saveMetaItem(board('shop_theirs', 'Theirs'));
        await protocol.saveMetaItem({ ...board('shop_new', 'A draft of it'), mode: 'draft' });
        expect(await saves.addedByOthers()).toEqual([{ type: 'dashboard', name: 'shop_theirs' }, { type: 'dashboard', name: 'shop_new' }]);
    });
});

describe('undoableMetaItemSaves tells what a save changed beside its item', () => {
    const FIELDS = { name: { type: 'text', label: 'Name' } };
    const shed = (extra: Row = {}) => request('object', 'shop_shed', { label: 'Shed', sharingModel: 'private', fields: { ...FIELDS, ...extra } });

    it('the table of a new object, and the columns of a changed one, stay and are named; a formula has none', async () => {
        const { protocol } = setup();
        const first = undoableMetaItemSaves(protocol, APP);
        await first.save(shed());
        expect(await first.undo(TRAIL)).toEqual({
            restored: [], removed: [{ type: 'object', name: 'shop_shed' }], notUndone: [],
            leftBehind: [{ type: 'object', name: 'shop_shed', what: 'table' }],
        });

        await protocol.saveMetaItem(shed());
        const formula = undoableMetaItemSaves(protocol, APP);
        await formula.save(shed({ shout: { type: 'formula', label: 'Shout', returnType: 'text', expression: 'record.name' } }));
        expect((await formula.undo(TRAIL)).leftBehind).toEqual([]);
        const column = undoableMetaItemSaves(protocol, APP);
        await column.save(shed({ size: { type: 'number', label: 'Size' } }));
        expect((await column.undo(TRAIL)).leftBehind).toEqual([{ type: 'object', name: 'shop_shed', what: 'columns' }]);
    });

    it('a whole package delete takes the tables of its own objects along', async () => {
        const { protocol } = setup();
        const saves = undoableMetaItemSaves(protocol, APP);
        await saves.save(shed());
        expect(await saves.afterPackageDeleted()).toEqual([]);
    });

    it('the undo also moves the holders of a renamed position back, and the position goes', async () => {
        const { protocol, moves, movedBack, stored } = setup();
        moves.set('shop_rep', { count: 2, from: ['shop_seller'], back: 2 });
        const saves = undoableMetaItemSaves(protocol, APP);
        await saves.save(request('position', 'shop_rep', { renamedFrom: ['shop_seller'] }));
        expect(await saves.keptItems()).toEqual([]);
        expect(await saves.undo(TRAIL)).toMatchObject({ removed: [{ type: 'position', name: 'shop_rep' }], notUndone: [], leftBehind: [] });
        expect(movedBack).toEqual(['shop_rep']);
        expect(stored()).toEqual({});
    });

    it('holders that do not go back are named with the name they had', async () => {
        const { protocol, moves } = setup();
        await protocol.saveMetaItem(request('position', 'shop_rep', { label: 'Ours' }));
        moves.set('shop_rep', { count: 2, from: ['shop_seller'], back: 1 });
        const saves = undoableMetaItemSaves(protocol, APP);
        await saves.save(request('position', 'shop_rep', { renamedFrom: ['shop_seller'] }));
        expect(await saves.undo(TRAIL)).toMatchObject({
            restored: [{ type: 'position', name: 'shop_rep' }], notUndone: [],
            leftBehind: [{ type: 'position', name: 'shop_rep', what: 'holders', from: ['shop_seller'] }],
        });
    });

    it('a new position that stays in use gives back the holders nobody changed, and no longer claims their earlier name', async () => {
        const { protocol, moves, movedBack, stored } = setup();
        moves.set('shop_rep', { count: 3, from: ['shop_seller'], back: 1 });
        const saves = undoableMetaItemSaves(protocol, APP);
        await saves.save(request('position', 'shop_rep', { renamedFrom: ['shop_seller'] }));
        expect(await saves.undo(TRAIL)).toMatchObject({
            removed: [], notUndone: [{ type: 'position', name: 'shop_rep', reason: 'in_use', existedBefore: false }],
            leftBehind: [{ type: 'position', name: 'shop_rep', what: 'holders', from: ['shop_seller'] }],
        });
        expect(movedBack).toEqual(['shop_rep']);
        // With the claim still stored, the next boot would move the holders here again.
        expect(stored()).toEqual({ 'position/shop_rep': expect.not.objectContaining({ renamedFrom: expect.anything() }) });
    });

    it('a new position that stays loses its claim also when not one holder goes back: one put back by hand would be moved again', async () => {
        const { protocol, moves, stored } = setup();
        moves.set('shop_rep', { count: 1, from: ['shop_seller'], back: 0 });
        const saves = undoableMetaItemSaves(protocol, APP);
        await saves.save(request('position', 'shop_rep', { renamedFrom: ['shop_seller', 'shop_clerk'] }));
        expect(await saves.undo(TRAIL)).toMatchObject({
            notUndone: [{ type: 'position', name: 'shop_rep', reason: 'in_use', releasedNames: ['shop_seller'] }],
            leftBehind: [{ type: 'position', name: 'shop_rep', what: 'holders', from: ['shop_seller'] }],
        });
        // A name nobody was moved from is not this undo's to take off.
        expect(stored()).toMatchObject({ 'position/shop_rep': { renamedFrom: ['shop_clerk'] } });
    });

    it('the undo leaves the holders where they are when the old name is in use again: the new position stays without its claim, and the name is told', async () => {
        const { protocol, moves, stored } = setup();
        moves.set('shop_rep', { count: 2, from: ['shop_seller'], back: 0, inUse: ['shop_seller'] });
        const saves = undoableMetaItemSaves(protocol, APP);
        await saves.save(request('position', 'shop_rep', { renamedFrom: ['shop_seller'] }));
        expect(await saves.keptItems()).toEqual([{ type: 'position', name: 'shop_rep' }]);
        expect(await saves.undo(TRAIL)).toMatchObject({
            removed: [], notUndone: [{ type: 'position', name: 'shop_rep', reason: 'in_use', releasedNames: ['shop_seller'] }],
            leftBehind: [{ type: 'position', name: 'shop_rep', what: 'holders', from: ['shop_seller'], inUse: ['shop_seller'] }],
        });
        expect(stored()).toEqual({ 'position/shop_rep': expect.not.objectContaining({ renamedFrom: expect.anything() }) });
    });

    it('a package that was deleted whole tells an old name that is in use again too', async () => {
        const { protocol, moves } = setup();
        moves.set('shop_rep', { count: 2, from: ['shop_seller'], back: 0, inUse: ['shop_seller'] });
        const saves = undoableMetaItemSaves(protocol, APP);
        await saves.save(request('position', 'shop_rep', { renamedFrom: ['shop_seller'] }));
        expect(await saves.afterPackageDeleted()).toEqual([
            { type: 'position', name: 'shop_rep', what: 'holders', from: ['shop_seller'], inUse: ['shop_seller'] },
        ]);
    });

    it('a claim taken off what is stored, and not off what is served, is told with its cause, and the holders stay', async () => {
        const { protocol, moves, movedBack, registerItem, stored } = setup();
        moves.set('shop_rep', { count: 3, from: ['shop_seller'], back: 1 });
        const saves = undoableMetaItemSaves(protocol, APP);
        await saves.save(request('position', 'shop_rep', { renamedFrom: ['shop_seller'] }));
        registerItem.mockImplementation(() => { throw new Error('registry is sealed'); });
        const { notUndone, leftBehind } = await saves.undo(TRAIL);
        expect(notUndone).toEqual([{
            type: 'position', name: 'shop_rep', reason: 'in_use', existedBefore: false, stillServedNames: ['shop_seller'],
            error: expect.objectContaining({ message: 'registry is sealed' }),
        }]);
        expect(leftBehind).toEqual([{ type: 'position', name: 'shop_rep', what: 'holders', from: ['shop_seller'] }]);
        expect(movedBack).toEqual([]);
        expect(stored()).toEqual({ 'position/shop_rep': expect.not.objectContaining({ renamedFrom: expect.anything() }) });
    });

    it('a new position in use whose claim cannot be taken off keeps the holders: the next boot would move them again', async () => {
        const { protocol, moves, movedBack, brokenRow } = setup();
        moves.set('shop_rep', { count: 3, from: ['shop_seller'], back: 1 });
        const saves = undoableMetaItemSaves(protocol, APP);
        await saves.save(request('position', 'shop_rep', { renamedFrom: ['shop_seller'] }));
        brokenRow.name = 'shop_rep';
        expect(await saves.undo(TRAIL)).toMatchObject({
            removed: [], notUndone: [{ type: 'position', name: 'shop_rep', reason: 'failed', existedBefore: false }],
            leftBehind: [{ type: 'position', name: 'shop_rep', what: 'holders', from: ['shop_seller'] }],
        });
        expect(movedBack).toEqual([]);
    });

    it('a recorder that throws once the save is done fails nothing: the item is saved, and undone with the others', async () => {
        const { protocol, brokenStop, stored } = setup();
        const saves = undoableMetaItemSaves(protocol, APP);
        brokenStop.next = true;
        await expect(saves.save(request('position', 'shop_rep', { renamedFrom: ['shop_seller'] }))).resolves.toMatchObject({ success: true });
        expect(await saves.undo(TRAIL)).toMatchObject({ removed: [{ type: 'position', name: 'shop_rep' }], notUndone: [], leftBehind: [] });
        expect(stored()).toEqual({});
    });

    it('the table of a new object whose write failed, and whose row cannot be read until the undo, is not named: there is none', async () => {
        const { protocol, engine } = setup();
        const saves = undoableMetaItemSaves(protocol, APP);
        const findOne = engine.findOne;
        vi.spyOn(protocol, 'saveMetaItem').mockImplementationOnce(async () => {
            engine.findOne = async () => { throw new Error('connection lost'); };
            throw new Error('connection lost');
        });
        await expect(saves.save(shed())).rejects.toThrow('connection lost');
        engine.findOne = findOne;
        expect(await saves.undo(TRAIL)).toEqual({ restored: [], removed: [], notUndone: [], leftBehind: [] });
    });

    it('a new permission set that only a new position of the same saves names goes with it', async () => {
        const { protocol, held, named, stored, engine } = setup();
        const saves = undoableMetaItemSaves(protocol, APP);
        await saves.save(request('permission', 'shop_read', { objects: {} }));
        await saves.save(request('position', 'shop_rep', { permissionSets: ['shop_read'] }));
        named.set('shop_read', ['shop_rep']);
        expect(await saves.keptItems()).toEqual([]);
        // The position's own delete is what takes its name off the set.
        const remove = engine.delete;
        engine.delete = async (t: string, q: any) => { const gone = await remove(t, q); if (!Object.keys(stored()).includes('position/shop_rep')) named.clear(); return gone; };
        expect(await saves.undo(TRAIL)).toMatchObject({
            removed: [{ type: 'position', name: 'shop_rep' }, { type: 'permission', name: 'shop_read' }], notUndone: [],
        });
        expect(held.size).toBe(0);
        expect(stored()).toEqual({});
    });

    describe('a stored credential', () => {
        // The channel keeps an item's credentials beside its body, by node id and header, as the real one does.
        beforeAll(() => registerMetadataTypeRedactor('flow', (item) => ({ item, redactedKeys: [] })));
        const strip = (body: any) => {
            const out = structuredClone(body);
            for (const node of out?.nodes ?? []) delete node.config?.signingSecret;
            return out;
        };
        const withChannel = () => {
            const world = setup();
            const kept = new Map<string, string>();
            /** How many of the next reads of the places fail. */
            const failing: { places?: number } = {};
            const nodesOf = (body: any): any[] => body?.nodes ?? [];
            world.protocol.registerCredentialChannel('flow', {
                strip,
                discard: async () => undefined,
                heldPaths: async ({ item }: { item: unknown }) => {
                    if (failing.places && failing.places-- > 0) throw new Error('unreadable');
                    return nodesOf(item).flatMap((node, at) => (kept.has(node.id) ? [`nodes.${at}.config.signingSecret`] : []));
                },
                store: async ({ body }: { body: unknown }) => {
                    for (const node of nodesOf(body)) {
                        const value = node.config?.signingSecret;
                        if (value === '') kept.delete(node.id);
                        else if (value !== undefined) kept.set(node.id, value);
                    }
                    for (const id of kept.keys()) if (!nodesOf(body).some((node) => node.id === id)) kept.delete(id);
                    return strip(body);
                },
            } as never);
            return { ...world, kept, failing };
        };
        const OURS = { signingSecret: 'placeholder-of-ours' };
        const FILES = { signingSecret: 'placeholder-of-the-file' };
        const FLOW = { type: 'flow', name: 'shop_notify' };
        const bare = () => request('flow', 'shop_notify', {
            type: 'autolaunched', status: 'active', runAs: 'user',
            nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'end', type: 'end', label: 'End' }],
            edges: [{ id: 'a', source: 'start', target: 'end' }],
        });

        it('that no place of the saved body has is gone: the item goes back, and that is named', async () => {
            const { protocol, stored, kept } = withChannel();
            await protocol.saveMetaItem(flow('Ours', OURS));
            const before = stored();
            const saves = undoableMetaItemSaves(protocol, APP);
            await saves.save(bare());
            expect([...kept.keys()]).toEqual([]);
            expect(await saves.undo(TRAIL)).toEqual({ restored: [FLOW], removed: [], notUndone: [], leftBehind: [{ ...FLOW, what: 'credential_removed' }] });
            expect(stored()).toEqual(before);
        });

        it('is named as well when the item\'s own write is the one that failed', async () => {
            const { protocol, stored, brokenRow } = withChannel();
            await protocol.saveMetaItem(flow('Ours', OURS));
            const before = stored();
            const saves = undoableMetaItemSaves(protocol, APP);
            brokenRow.name = 'shop_notify';
            await expect(saves.save(bare())).rejects.toThrow('disk full');
            expect(await saves.undo(TRAIL)).toEqual({ restored: [], removed: [], notUndone: [], leftBehind: [{ ...FLOW, what: 'credential_removed' }] });
            expect(stored()).toEqual(before);
        });

        it('that the saved body carried another one for is named as replaced; a body that carries none names nothing', async () => {
            const { protocol } = withChannel();
            await protocol.saveMetaItem(flow('Ours', OURS));
            const plain = undoableMetaItemSaves(protocol, APP);
            await plain.save(flow('From the file'));
            expect(await plain.undo(TRAIL)).toEqual({ restored: [FLOW], removed: [], notUndone: [], leftBehind: [] });
            const carrying = undoableMetaItemSaves(protocol, APP);
            await carrying.save(flow('From the file', FILES));
            expect(await carrying.undo(TRAIL)).toEqual({ restored: [FLOW], removed: [], notUndone: [], leftBehind: [{ ...FLOW, what: 'credential_replaced' }] });
        });

        it('is not told as replaced when the write failed and its row could not be read: nobody can say it was', async () => {
            const { protocol, engine } = withChannel();
            await protocol.saveMetaItem(flow('Ours', OURS));
            const saves = undoableMetaItemSaves(protocol, APP);
            const findOne = engine.findOne;
            vi.spyOn(protocol, 'saveMetaItem').mockImplementationOnce(async () => {
                engine.findOne = async () => { throw new Error('connection lost'); };
                throw new Error('connection lost');
            });
            await expect(saves.save(flow('From the file', FILES))).rejects.toThrow('connection lost');
            engine.findOne = findOne;
            expect(await saves.undo(TRAIL)).toEqual({ restored: [], removed: [], notUndone: [], leftBehind: [{ ...FLOW, what: 'credential_unknown' }] });
        });

        it('the save added where there was none is cleared again, and nothing is named', async () => {
            const { protocol, kept } = withChannel();
            await protocol.saveMetaItem(flow('Ours'));
            const saves = undoableMetaItemSaves(protocol, APP);
            await saves.save(flow('From the file', FILES));
            expect([...kept.keys()]).toEqual(['call']);
            expect(await saves.undo(TRAIL)).toEqual({ restored: [FLOW], removed: [], notUndone: [], leftBehind: [] });
            expect([...kept.keys()]).toEqual([]);
        });

        it('that cannot be asked about is named as unknown, before the save and after it', async () => {
            const { protocol, failing } = withChannel();
            await protocol.saveMetaItem(flow('Ours', OURS));
            const unread = undoableMetaItemSaves(protocol, APP);
            // The first read is this module's; the save's own ones answer.
            failing.places = 1;
            await unread.save(flow('From the file'));
            expect((await unread.undo(TRAIL)).leftBehind).toEqual([{ ...FLOW, what: 'credential_unknown' }]);
            const later = undoableMetaItemSaves(protocol, APP);
            await later.save(flow('From the file'));
            failing.places = 1;
            expect((await later.undo(TRAIL)).leftBehind).toEqual([{ ...FLOW, what: 'credential_unknown' }]);
        });
    });
});
