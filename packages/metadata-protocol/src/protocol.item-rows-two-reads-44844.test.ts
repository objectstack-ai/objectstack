// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44844, step C] A save and a publish read the item's stored rows twice: once
 * before the write's transaction, once inside it.
 *
 * Before, each question was a store read of its own (the `_lock` gate, the lock
 * family, the create-only check, the parent, the draft, the published row, then
 * the same again inside), one round trip each on a hosted database.
 *
 * Pinned here, over an engine double that records every read of the item's rows
 * and where it was made:
 *
 *  - how many reads there are, on which side, and what they ask;
 *  - that the held rows never stand in for the ones read inside: a row another
 *    writer stored in between is what the write is judged against, whatever the
 *    caller pinned;
 *  - that a failed read is not kept, and is the gate's 503, not an unlocked item;
 *  - that a bundled row's member is filled before the rows are held;
 *  - that the refusals keep their order and words;
 *  - when the history counters are asked for.
 *
 * Which of several rows is picked is `sys-metadata-repository.stored-row-pick-cases-44844.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    assertEngineDeleteDispatch,
    assertEngineFindOnePredicate,
    assertEngineUpdateDispatch,
} from '@objectstack/metadata-core';
import { sortAsAsked, type EngineOrder } from './engine-order.testkit.js';
import { ObjectStackProtocolImplementation } from './protocol.js';
// Pays this dist-resolved dep's first load at collection, never inside a clocked case.
import '@objectstack/lint';

type Row = Record<string, any>;

const PKG = 'app.owner_a';
const BOARD = 'sales_board';
const REQUEST = { type: 'dashboard', name: BOARD, packageId: PKG };
const board = (label: string, extra: Row = {}) => ({ name: BOARD, label, widgets: [], ...extra });
const storedBoard = (state: 'active' | 'draft', label: string, extra: Row = {}): Row => ({
    id: `${state}-${label}`, type: 'dashboard', name: BOARD, state, package_id: PKG,
    metadata: JSON.stringify(board(label, extra)), checksum: `sum-${state}-${label}`, version: 1,
});

/**
 * `transactions`: `none` answers the callback with no handle, as an engine over
 * a store without them does (remote Turso), and undoes nothing; `real` hands
 * one over and rolls back.
 */
function setup(options: { rows?: Row[]; transactions?: 'none' | 'real' } = {}) {
    const tables: Record<string, Row[]> = { sys_metadata: structuredClone(options.rows ?? []), sys_metadata_history: [] };
    const table = (name: string) => (tables[name] ??= []);
    const matches = (row: Row, where: Row = {}): boolean => Object.entries(where).every(([key, value]) => {
        if (value !== null && typeof value === 'object' && Array.isArray(value.$in)) return value.$in.includes(row[key]);
        if (key.startsWith('$')) throw new Error(`fake matcher: unimplemented combinator ${key}`);
        return (row[key] ?? null) === (value ?? null);
    });
    /** Every read of the board's rows and of the history, in the order sent. */
    const reads: Array<{ of: 'rows' | 'version' | 'event_seq'; where: Row; inside: boolean }> = [];
    const faults: { rows?: Error; history?: Error } = {};
    let depth = 0;
    let nextId = 1;
    /** Runs once, as the `opening`-th transaction from here opens: what another writer stored since the read before it. */
    let rival: { store: (tables: Record<string, Row[]>) => void; opening: number } | undefined;
    /** What each open transaction would roll back to. The other writer's commit is in all of them: no rollback here undoes it. */
    const openTransactions: Array<Record<string, Row[]>> = [];

    const note = (name: string, query: { where?: Row; orderBy?: EngineOrder }) => {
        if (name === 'sys_metadata' && query.where?.name === BOARD) {
            reads.push({ of: 'rows', where: query.where, inside: depth > 0 });
            if (faults.rows) throw faults.rows;
        }
        if (name === 'sys_metadata_history') {
            reads.push({ of: query.orderBy?.[0]?.field as 'version' | 'event_seq', where: query.where ?? {}, inside: depth > 0 });
            if (faults.history) throw faults.history;
        }
    };
    const engine: any = {
        async find(name: string, query: { where?: Row; orderBy?: EngineOrder; limit?: number } = {}) {
            note(name, query);
            const rows = table(name).filter((row) => matches(row, query.where));
            sortAsAsked(rows, name === 'sys_metadata_history' ? query.orderBy : undefined);
            return (typeof query.limit === 'number' ? rows.slice(0, query.limit) : rows).map((row) => ({ ...row }));
        },
        async findOne(name: string, query: { where: Row }) {
            assertEngineFindOnePredicate(name, query);
            note(name, query);
            const row = table(name).find((stored) => matches(stored, query.where));
            return row ? { ...row } : null;
        },
        async insert(name: string, data: Row) {
            const row = { id: `new_${nextId++}`, ...data };
            table(name).push(row);
            return { id: row.id };
        },
        async update(name: string, data: Row, opts: { where: Row }) {
            assertEngineUpdateDispatch(data, opts);
            const row = table(name).find((stored) => matches(stored, opts.where));
            if (row) Object.assign(row, data);
            return { id: row?.id };
        },
        async delete(name: string, opts: { where: Row }) {
            assertEngineDeleteDispatch(opts);
            const before = table(name).length;
            tables[name] = table(name).filter((row) => !matches(row, opts.where));
            return { deleted: before - tables[name]!.length };
        },
        async count() { return 0; },
        async transaction(run: (ctx: unknown, info: { owned: boolean }) => Promise<unknown>) {
            if (rival && --rival.opening === 0) {
                const { store } = rival;
                rival = undefined;
                for (const seen of [tables, ...openTransactions]) store(seen);
            }
            const before = structuredClone(tables);
            openTransactions.push(before);
            depth += 1;
            try {
                return await run(options.transactions === 'real' ? { transaction: { handle: true } } : undefined, { owned: true });
            } catch (error) {
                if (options.transactions === 'real') {
                    for (const name of Object.keys(tables)) delete tables[name];
                    Object.assign(tables, before);
                }
                throw error;
            } finally {
                openTransactions.pop();
                depth -= 1;
            }
        },
        getDefaultDriverName: () => 'store',
        getDriverByName: () => ({
            beginTransaction: () => {}, supports: { transactionsUnsupported: options.transactions !== 'real' },
        }),
        async syncObjectSchema() { return true; },
        async dropObjectSchema() { return true; },
        registry: {
            registerItem: () => {}, unregisterItem: () => {}, registerObject: () => {}, unregisterObject: () => true,
            removeObjectOverlay: () => {}, removeRuntimeShadow: () => false, removeOverlayEntry: () => true,
            listItems: () => [], getItem: () => undefined, getObject: () => undefined,
            getPackage: (id: string) => (id === PKG ? { manifest: { id } } : undefined),
            getArtifactItem: () => undefined, isPackageDisabled: () => false, packageHeldSecurityCatalogNames: () => [],
        },
    };
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map(), undefined) as any;
    return {
        engine, protocol, reads, faults,
        boards: () => table('sys_metadata').filter((row) => row.type === 'dashboard')
            .map((row) => ({ state: row.state, label: JSON.parse(row.metadata).label })),
        audits: () => (tables.sys_metadata_audit ?? []).map((row) => ({ code: row.code, outcome: row.outcome })),
        /** `store` runs when the write's transaction opens, after everything judged before it: the `opening`-th to open. */
        beforeTheWrite(store: (tables: Record<string, Row[]>) => void, opening = 1) { rival = { store, opening }; },
    };
}

const refusalOf = (run: Promise<unknown>) =>
    run.then(() => { throw new Error('expected a refusal'); }, (error: Error & Record<string, unknown>) => error);

beforeEach(() => {
    ObjectStackProtocolImplementation.resetEnvWritableCache();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const ITEM = { type: 'dashboard', name: BOARD };

describe('[#44844] the item\'s rows are read once before the write and once inside it', () => {
    const LIVE = storedBoard('active', 'Live');
    const PENDING = storedBoard('draft', 'Pending');

    it.each([
        { title: 'a new draft, as a create', rows: [], save: { mode: 'draft', createOnly: true, parentVersion: null } },
        { title: 'the first draft over a published item', rows: [LIVE], save: { mode: 'draft' } },
        { title: 'a draft saved again', rows: [LIVE, PENDING], save: { mode: 'draft' } },
        { title: 'a draft saved again, its version pinned as none', rows: [LIVE], save: { mode: 'draft', parentVersion: null } },
        // It is written at a key it states whole, so its write asks for that row alone.
        { title: 'a published save', rows: [LIVE], save: { mode: 'publish' }, judges: { ...ITEM, state: 'active', package_id: PKG } },
    ])('$title', async ({ rows, save, judges = ITEM }) => {
        const h = setup({ rows });
        await h.protocol.saveMetaItem({ ...REQUEST, item: board('Mine'), ...save });
        expect(h.boards()).toContainEqual({ state: save.mode === 'draft' ? 'draft' : 'active', label: 'Mine' });
        expect(h.reads.filter((read) => read.of === 'rows').slice(0, 2)).toEqual([
            { of: 'rows', where: ITEM, inside: false },
            { of: 'rows', where: judges, inside: true },
        ]);
        expect(h.reads.filter((read) => read.of === 'rows' && read.inside)).toHaveLength(1);
        expect(h.reads.filter((read) => read.of === 'rows' && !read.inside && read.where.state !== 'active')).toHaveLength(1);
    });

    it('a publish: the draft judged, the one promoted and the row replaced', async () => {
        const h = setup({ rows: [LIVE, PENDING] });
        await h.protocol.publishMetaItem(REQUEST);
        expect(h.boards()).toEqual([{ state: 'active', label: 'Pending' }]);
        const rows = h.reads.filter((read) => read.of === 'rows');
        expect(rows.slice(0, 2)).toEqual([
            { of: 'rows', where: ITEM, inside: false },
            { of: 'rows', where: ITEM, inside: true },
        ]);
        // The one read left is the drain's: the draft it promoted, or none.
        expect(rows.slice(2)).toEqual([
            { of: 'rows', where: expect.objectContaining({ ...ITEM, state: 'draft', package_id: PKG }), inside: true },
        ]);
    });
});

describe('[#44844] the write is judged against the rows read inside it, never the held ones', () => {
    const LIVE = storedBoard('active', 'Live');
    const PENDING = storedBoard('draft', 'Pending');
    const edited = (tables: Record<string, Row[]>, id: string, label: string) => {
        Object.assign(tables.sys_metadata!.find((row) => row.id === id)!, {
            metadata: JSON.stringify(board(label)), checksum: `sum-${label}`,
        });
    };

    it.each([
        { title: 'a draft edited since', rows: [LIVE, PENDING], moved: PENDING.id, mode: 'draft' },
        { title: 'a published item changed since', rows: [LIVE], moved: LIVE.id, mode: 'publish' },
    ])('$title is refused 409 and left as it stands', async ({ rows, moved, mode }) => {
        const h = setup({ rows: rows });
        h.beforeTheWrite((tables) => edited(tables, moved, 'Theirs'));
        const refusal = await refusalOf(h.protocol.saveMetaItem({ ...REQUEST, item: board('Mine'), mode }));
        expect(refusal).toMatchObject({ code: 'METADATA_CONFLICT', status: 409 });
        expect(h.boards()).toContainEqual({ state: mode === 'draft' ? 'draft' : 'active', label: 'Theirs' });
        expect(h.boards()).not.toContainEqual(expect.objectContaining({ label: 'Mine' }));
        expect(h.audits()).toEqual([{ code: 'metadata_conflict', outcome: 'denied' }]); // adr0112-ok: D6b persisted audit column
    });

    it('a first draft another caller wrote since is refused, not replaced', async () => {
        const h = setup({ rows: [LIVE] });
        h.beforeTheWrite((tables) => tables.sys_metadata!.push(storedBoard('draft', 'Theirs')));
        const refusal = await refusalOf(h.protocol.saveMetaItem({ ...REQUEST, item: board('Mine'), mode: 'draft' }));
        expect(refusal).toMatchObject({ code: 'METADATA_CONFLICT', status: 409 });
        expect(h.boards()).toEqual([{ state: 'active', label: 'Live' }, { state: 'draft', label: 'Theirs' }]);
    });

    it.each(['active', 'draft'] as const)('a create is refused by a row (%s) stored since, in the create\'s own words', async (state) => {
        const h = setup();
        h.beforeTheWrite((tables) => tables.sys_metadata!.push(storedBoard(state, 'Theirs')));
        const refusal = await refusalOf(h.protocol.saveMetaItem({
            ...REQUEST, item: board('Mine'), mode: 'draft', createOnly: true, parentVersion: null,
        }));
        expect(refusal).toMatchObject({ code: 'METADATA_CONFLICT', status: 409 });
        expect(refusal.message).toContain(
            `this save is a create (createOnly), but "${BOARD}" already exists in package "${PKG}" as ${state === 'draft' ? 'a pending draft' : 'a published item'}`,
        );
        expect(h.boards()).toEqual([{ state, label: 'Theirs' }]);
        expect(h.audits()).toEqual([{ code: 'metadata_conflict', outcome: 'denied' }]); // adr0112-ok: D6b persisted audit column
    });

    it('a draft edited after a publish judged it is not published, and survives', async () => {
        const h = setup({ rows: [LIVE, PENDING] });
        h.beforeTheWrite((tables) => edited(tables, PENDING.id, 'Newer'));
        const refusal = await refusalOf(h.protocol.publishMetaItem(REQUEST));
        expect(refusal).toMatchObject({ code: 'METADATA_CONFLICT', status: 409 });
        expect(refusal.message).toContain('draft changed after this publish judged it');
        expect(h.boards()).toEqual([{ state: 'active', label: 'Live' }, { state: 'draft', label: 'Newer' }]);
    });

    it('a publish does not replace an item another writer published since', async () => {
        const h = setup({ rows: [LIVE, PENDING] });
        h.beforeTheWrite((tables) => edited(tables, LIVE.id, 'Theirs'));
        const refusal = await refusalOf(h.protocol.publishMetaItem(REQUEST));
        expect(refusal).toMatchObject({ code: 'METADATA_CONFLICT', status: 409 });
        expect(refusal.message).toContain('published row advanced while you held the draft');
        expect(h.boards()).toEqual([{ state: 'active', label: 'Theirs' }, { state: 'draft', label: 'Pending' }]);
    });
});

/**
 * The one behaviour of a publish that this change makes stricter: a draft
 * replaced after the publish judged it, in the last moment before the write.
 * The judged draft used to go live and the newer one stayed pending; now the
 * publish is refused. A person meets it at two doors, so both must say it alike
 * and the same click again must go through.
 */
describe('[#44844] a draft replaced at the last moment: the refusal of both publish doors, and the retry', () => {
    const LIVE = storedBoard('active', 'Live');
    const PENDING = storedBoard('draft', 'Pending');
    const newerDraft = (tables: Record<string, Row[]>) => {
        Object.assign(tables.sys_metadata!.find((row) => row.id === PENDING.id)!, {
            metadata: JSON.stringify(board('Newer')), checksum: 'sum-newer',
        });
    };
    const WORDS = `dashboard/${BOARD} draft changed after this publish judged it, so nothing was published. `
        + 'Publish again to judge and promote the current draft.';
    const conflicts = (h: ReturnType<typeof setup>) => h.audits().filter((row) => row.code === 'metadata_conflict'); // adr0112-ok: D6b persisted audit column

    it.each(['none', 'real'] as const)('one item (transactions: %s)', async (transactions) => {
        const h = setup({ rows: [LIVE, PENDING], transactions });
        h.beforeTheWrite(newerDraft);
        const refusal = await refusalOf(h.protocol.publishMetaItem(REQUEST));
        expect(refusal).toMatchObject({ code: 'METADATA_CONFLICT', status: 409 });
        expect(refusal.message).toContain(WORDS);
        expect(h.boards()).toEqual([{ state: 'active', label: 'Live' }, { state: 'draft', label: 'Newer' }]);
        expect(conflicts(h)).toEqual([{ code: 'metadata_conflict', outcome: 'denied' }]); // adr0112-ok: D6b persisted audit column

        await h.protocol.publishMetaItem(REQUEST);
        expect(h.boards()).toEqual([{ state: 'active', label: 'Newer' }]);
    });

    it.each(['none', 'real'] as const)('a whole package (transactions: %s)', async (transactions) => {
        const h = setup({ rows: [LIVE, PENDING], transactions });
        // The batch opens its own transaction first; the promotion's write is the second.
        h.beforeTheWrite(newerDraft, 2);
        const refused = await h.protocol.publishPackageDrafts({ packageId: PKG });
        expect(refused).toMatchObject({
            success: false, publishedCount: 0,
            failed: [{ type: 'dashboard', name: BOARD, code: 'METADATA_CONFLICT' }],
        });
        expect(refused.failed[0].error).toContain(WORDS);
        expect(h.boards()).toEqual([{ state: 'active', label: 'Live' }, { state: 'draft', label: 'Newer' }]);
        expect(conflicts(h)).toEqual([{ code: 'metadata_conflict', outcome: 'denied' }]); // adr0112-ok: D6b persisted audit column

        const again = await h.protocol.publishPackageDrafts({ packageId: PKG });
        expect(again).toMatchObject({ success: true, publishedCount: 1, failed: [] });
        expect(h.boards()).toEqual([{ state: 'active', label: 'Newer' }]);
    });
});

describe('[#44844] a read that fails is not an answer, and is not kept', () => {
    it('is the lock gate\'s 503, and the next save reads again', async () => {
        const h = setup();
        h.faults.rows = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
        const save = () => h.protocol.saveMetaItem({ ...REQUEST, item: board('Mine'), mode: 'draft' });
        expect(await refusalOf(save())).toMatchObject({ status: 503 });
        expect(h.boards()).toEqual([]);
        h.faults.rows = undefined;
        await save();
        expect(h.boards()).toEqual([{ state: 'draft', label: 'Mine' }]);
    });
});

describe('[#44844] a bundled row stored before its member column existed, saved first by a process that hydrated nothing', () => {
    const letter = (subject: string) => ({
        name: 'order_shipped', label: 'Order shipped', locale: 'de-DE', category: 'workflow', subject, bodyHtml: '<p>Hallo</p>',
    });
    const letterRow = (state: 'active' | 'draft', subject: string): Row => ({
        id: `${state}-letter`, type: 'email_template', name: 'order_shipped', state, package_id: PKG,
        metadata: JSON.stringify(letter(subject)), checksum: `sum-${state}`, version: 1,
    });

    it.each([
        { state: 'active', mode: 'publish' },
        { state: 'draft', mode: 'draft' },
    ] as const)('mode $mode: the save replaces that row, and is not refused as a conflict with it', async ({ state, mode }) => {
        const h = setup({ rows: [letterRow(state, 'Alt')] });
        const save = (subject: string) => h.protocol.saveMetaItem({
            type: 'email_template', name: 'order_shipped', packageId: PKG, item: letter(subject), mode,
        });
        const letters = async () => (await h.engine.find('sys_metadata', { where: { type: 'email_template' } }))
            .map((row: Row) => ({ id: row.id, member: row.bundle_member, subject: JSON.parse(row.metadata).subject }));

        await save('Neu');
        expect(await letters()).toEqual([{ id: `${state}-letter`, member: 'de-DE', subject: 'Neu' }]);
        // The control: a warm process, its rows filled, saves the same way.
        await save('Neuer');
        expect(await letters()).toEqual([{ id: `${state}-letter`, member: 'de-DE', subject: 'Neuer' }]);
    });
});

describe('[#44844] one item, every refusal due at once: the order is the one it was', () => {
    // Locked, already stored, and saved with a lock of its own and a version
    // that is not current: each fix uncovers the next refusal.
    const everything = { mode: 'draft', createOnly: true, parentVersion: 'not-the-version' } as const;

    it('the lock, then the lock family, then the create, then the version', async () => {
        const locked = setup({ rows: [storedBoard('active', 'Live', { _lock: 'full' })] });
        expect(await refusalOf(locked.protocol.saveMetaItem({
            ...REQUEST, item: board('Mine', { _lock: 'no-delete' }), ...everything,
        }))).toMatchObject({ code: 'ITEM_LOCKED', status: 403 });

        const open = setup({ rows: [storedBoard('active', 'Live')] });
        const family = await refusalOf(open.protocol.saveMetaItem({
            ...REQUEST, item: board('Mine', { _lock: 'no-delete' }), ...everything,
        }));
        expect(family).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
        expect(family.message).toContain('_lock');

        const create = await refusalOf(open.protocol.saveMetaItem({ ...REQUEST, item: board('Mine'), ...everything }));
        expect(create).toMatchObject({ code: 'METADATA_CONFLICT', status: 409 });
        expect(create.message).toContain('this save is a create');

        const version = await refusalOf(open.protocol.saveMetaItem({
            ...REQUEST, item: board('Mine'), ...everything, createOnly: undefined,
        }));
        expect(version).toMatchObject({ code: 'METADATA_CONFLICT', status: 409 });
        expect(version.message).toContain('has been modified since you loaded it');
        expect(open.boards()).toEqual([{ state: 'active', label: 'Live' }]);
    });
});

describe('[#44844] when the history counters are asked for', () => {
    const save = (h: ReturnType<typeof setup>, label: string, extra: Row = {}) =>
        h.protocol.saveMetaItem({ ...REQUEST, item: board(label), mode: 'draft', ...extra });
    const inside = (h: ReturnType<typeof setup>) => h.reads.filter((read) => read.inside).map((read) => read.of);

    it('without a transaction, together with the rows read inside the write', async () => {
        const h = setup();
        // Every read sent while another is still out: none waits for the answer of one before it.
        const { find } = h.engine;
        let out = 0;
        let together = 0;
        h.engine.find = async (...args: [string, Row]) => {
            out += 1;
            together = Math.max(together, out);
            await new Promise((resolve) => setImmediate(resolve));
            try { return await find(...args); } finally { out -= 1; }
        };
        await save(h, 'Mine');
        expect(inside(h).sort()).toEqual(['event_seq', 'rows', 'version']);
        expect(together).toBeGreaterThanOrEqual(3);
    });

    it('inside a transaction, after the rows are judged, and not at all for a save that is refused or changes nothing', async () => {
        const h = setup({ transactions: 'real' });
        await save(h, 'Mine');
        expect(inside(h)).toEqual(['rows', 'version', 'event_seq']);

        h.reads.length = 0;
        await save(h, 'Mine');
        expect(inside(h)).toEqual(['rows']);

        h.reads.length = 0;
        h.beforeTheWrite((tables) => { tables.sys_metadata![0]!.checksum = 'sum-theirs'; });
        expect(await refusalOf(save(h, 'Mine again'))).toMatchObject({ code: 'METADATA_CONFLICT' });
        expect(inside(h)).toEqual(['rows']);
    });

    it('a history that cannot be read stops the save that needs its number, and says nothing of one that does not', async () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
        const h = setup();
        await save(h, 'Mine');
        h.faults.history = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });

        await save(h, 'Mine');
        expect(logged).not.toHaveBeenCalled();

        await expect(save(h, 'Changed')).rejects.toThrow();
        expect(logged.mock.calls.filter(([line]) => String(line).includes('sys_metadata_history'))).toHaveLength(1);
        expect(h.boards()).toEqual([{ state: 'draft', label: 'Mine' }]);
    });
});
