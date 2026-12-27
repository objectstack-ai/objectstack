// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44842] The two cached reads of the stored overlay rows (a type's rows, one
// item's rows) share a read in flight, one statement can fill the by-name
// entries of many items ahead of their reads, and an item's `version` is made of
// the rows its read holds.
//
// With `held`, the store double answers a read only when the test lets it, with
// the rows as they stood when the read was sent, so a case can let a write land
// while an older read is still under way.

import { afterEach, describe, expect, it, vi } from 'vitest';
// The protocol loads this package inside its bodies; loading it here keeps that out of a case's clock.
import '@objectstack/lint';
import { assertEngineFindOnePredicate } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { servedVersionToken } from './protocol-stored-overlay-reads.js';
import { META_OVERLAY_CACHE_DEFAULT_TTL_MS, META_OVERLAY_CACHE_TTL_ENV, retireOverlayCacheOnRollback } from './meta-overlay-cache.js';

type Row = Record<string, unknown>;
type Middleware = (ctx: { object: string; operation: string }, next: () => Promise<void>) => Promise<void>;

const row = (type: string, name: string, package_id: string | null = null, label = name): Row => ({
    id: `${type}/${name}/${package_id}`, type, name, package_id, state: 'active', metadata: { name, label },
});
const labels = (rows: Row[]) => rows.map((r) => (r.metadata as { label: string }).label);

const matches = (stored: Row, where: Row): boolean => Object.entries(where).every(([key, wanted]) => {
    if (key.startsWith('$')) throw new Error(`store double: unsupported combinator ${key}`);
    if (wanted === null || typeof wanted !== 'object') return (stored[key] ?? null) === wanted;
    const set = (wanted as { $in?: unknown }).$in;
    if (!Array.isArray(set)) throw new Error(`store double: unsupported operator in ${JSON.stringify(wanted)}`);
    return set.includes(stored[key]);
});

/** The address an item read asks its version at. */
interface VersionRequest { type: string; name: string; packageId?: string; member?: string }

/** One statement the store holds until the test answers it. */
interface Pending { where: Row; answer: () => void; fail: (error: Error) => void }

function harness(rows: Row[], opts: { seam?: boolean; held?: boolean } = {}) {
    const sent: Row[] = [];
    const pending: Pending[] = [];
    const middlewares: Middleware[] = [];
    const ambient: { store?: { transaction?: unknown } } = {};
    const engine: Record<string, unknown> = {
        txStore: { getStore: () => ambient.store },
        find: async (table: string, query: { where: Row; limit?: number }) => {
            if (table !== 'sys_metadata') return [];
            sent.push(query.where);
            const selected = rows.filter((stored) => matches(stored, query.where));
            const found = structuredClone(typeof query.limit === 'number' ? selected.slice(0, query.limit) : selected);
            if (opts.held !== true) return found;
            return new Promise<Row[]>((resolve, reject) => {
                pending.push({ where: query.where, answer: () => resolve(found), fail: reject });
            });
        },
        findOne: async (table: string, query: { where: Row }) => {
            assertEngineFindOnePredicate(table, query as never);
            if (table !== 'sys_metadata') return null;
            sent.push(query.where);
            return structuredClone(rows.find((stored) => matches(stored, query.where)) ?? null);
        },
        registerMiddleware: (fn: Middleware) => { middlewares.push(fn); },
        ...(opts.seam === false ? {} : { writeEpoch: { current: 0, bump: () => 0, subscribe: () => () => {} } }),
    };
    const protocol = new ObjectStackProtocolImplementation(engine as never, () => new Map()) as unknown as {
        readItemActiveRows(type: string, name: string, cached?: boolean): Promise<Row[]>;
        readActiveOverlayRows(request: { type: string; packageId?: string }): Promise<Row[]>;
        primeItemRows(request: { items: Array<{ type: string; name: string }> }): Promise<void>;
        readVersionToken(request: VersionRequest, state: 'active', binding?: string | null): Promise<string | null>;
    };
    /** A `sys_metadata` write as the engine makes one: the middleware chain around the row. */
    const write = async (apply: () => void) => {
        const step = (i: number): Promise<void> => (i < middlewares.length
            ? middlewares[i]!({ object: 'sys_metadata', operation: 'update' }, () => step(i + 1))
            : Promise.resolve(apply()));
        await step(0);
    };
    /**
     * A save as the repository makes one: the row's statement settles inside the
     * transaction, and other connections see `apply`'s row only at the commit.
     * `commit` ends it; `within` runs after the statement, before the commit.
     */
    const save = async (apply: () => void, within?: () => Promise<void>) => {
        let commit!: () => void;
        const committed = new Promise<void>((resolve) => { commit = resolve; });
        const answered = retireOverlayCacheOnRollback(engine, async () => {
            await write(() => undefined);
            await within?.();
            await committed;
            apply();
        });
        await settle();
        return { commit: () => { commit(); return answered; } };
    };
    return { protocol, engine, rows, sent, pending, write, save, ambient };
}

/** Let every step that waits for nothing but promises run. */
const settle = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

const READS = [
    ['one item\'s rows', (h: ReturnType<typeof harness>) => h.protocol.readItemActiveRows('page', 'home', true)],
    ['a type\'s rows', (h: ReturnType<typeof harness>) => h.protocol.readActiveOverlayRows({ type: 'page' })],
] as const;

describe.each(READS)('[#44842] %s: a read in flight is shared', (_label, read) => {
    it('two identical reads at the same time send one query, and neither answer reaches the other', async () => {
        const h = harness([row('page', 'home')], { held: true });
        const both = Promise.all([read(h), read(h)]);
        await settle();
        expect(h.sent).toHaveLength(1);
        h.pending[0]!.answer();
        const [first, second] = await both;
        expect(second).toEqual(first);
        (first[0]!.metadata as { label: string }).label = 'edited by the first caller';
        expect(labels(second)).toEqual(['home']);
        expect(labels(await read(h))).toEqual(['home']);
        expect(h.sent).toHaveLength(1);
    });

    it('a read that starts after a write sees the write, while an older read of the same key is still in flight', async () => {
        const h = harness([row('page', 'home')], { held: true });
        const before = read(h);
        await settle();
        await h.write(() => { h.rows[0] = row('page', 'home', null, 'renamed'); });
        const after = read(h);
        await settle();
        expect(h.sent).toHaveLength(2);
        h.pending[1]!.answer();
        expect(labels(await after)).toEqual(['renamed']);
        // The older read ends last. What it read answers its own caller alone.
        h.pending[0]!.answer();
        expect(labels(await before)).toEqual(['home']);
        expect(labels(await read(h))).toEqual(['renamed']);
        expect(h.sent).toHaveLength(2);
    });

    it('a read that starts after a commit sees the save, while a read sent before the commit is still in flight', async () => {
        const h = harness([row('page', 'home')], { held: true });
        const first = read(h); // the engine is wired before the save, as in a running server
        await settle();
        h.pending[0]!.answer();
        await first;
        const open = await h.save(() => { h.rows[0] = row('page', 'home', null, 'saved'); });
        const before = read(h);
        await settle();
        expect(h.sent).toHaveLength(2);
        await open.commit();
        const after = read(h);
        await settle();
        expect(h.sent).toHaveLength(3);
        // The older read ends first, and its rows answer its own caller alone.
        h.pending[1]!.answer();
        expect(labels(await before)).toEqual(['home']);
        h.pending[2]!.answer();
        expect(labels(await after)).toEqual(['saved']);
        expect(labels(await read(h))).toEqual(['saved']);
        expect(h.sent).toHaveLength(3);
    });

    it('a read that ended before the commit is not kept past it', async () => {
        const h = harness([row('page', 'home')]);
        await read(h);
        const open = await h.save(() => { h.rows[0] = row('page', 'home', null, 'saved'); });
        expect(labels(await read(h))).toEqual(['home']);
        await open.commit();
        const sent = h.sent.length;
        expect(labels(await read(h))).toEqual(['saved']);
        expect(labels(await read(h))).toEqual(['saved']);
        expect(h.sent).toHaveLength(sent + 1);
    });

    it('a joined transaction that returns keeps the rows; the outer commit retires them', async () => {
        const h = harness([row('page', 'home')]);
        await read(h);
        let inside = 0;
        const open = await h.save(() => { h.rows[0] = row('page', 'home', null, 'saved'); }, async () => {
            h.ambient.store = { transaction: {} };
            await retireOverlayCacheOnRollback(h.engine, async () => {
                await h.write(() => undefined);
                await read(h);
                inside = h.sent.length;
            });
            await read(h);
            expect(h.sent).toHaveLength(inside);
            h.ambient.store = undefined;
        });
        expect(inside).toBeGreaterThan(0);
        await open.commit();
        expect(labels(await read(h))).toEqual(['saved']);
        expect(h.sent).toHaveLength(inside + 1);
    });

    it('a read older than the time bound is not waited for', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const h = harness([row('page', 'home')], { held: true });
        const stuck = read(h);
        await settle();
        vi.setSystemTime(Date.now() + META_OVERLAY_CACHE_DEFAULT_TTL_MS);
        const later = Promise.all([read(h), read(h)]);
        await settle();
        expect(h.sent).toHaveLength(2);
        // The stuck read ends without dropping the one that replaced it.
        h.pending[0]!.answer();
        await stuck;
        const third = read(h);
        await settle();
        expect(h.sent).toHaveLength(2);
        h.pending[1]!.answer();
        for (const rows of [...await later, await third]) expect(labels(rows)).toEqual(['home']);
    });

    it('a failed read fails every caller that waited, and is not kept', async () => {
        const h = harness([row('page', 'home')], { held: true });
        const both = Promise.allSettled([read(h), read(h)]);
        await settle();
        h.pending[0]!.fail(new Error('connection terminated'));
        for (const outcome of await both) expect(outcome).toMatchObject({ status: 'rejected', reason: { message: 'connection terminated' } });
        const next = read(h);
        await settle();
        expect(h.sent).toHaveLength(2);
        h.pending[1]!.answer();
        expect(labels(await next)).toEqual(['home']);
    });

    it.each([
        ['the cache is off', () => { vi.stubEnv(META_OVERLAY_CACHE_TTL_ENV, '0'); return harness([row('page', 'home')], { held: true }); }],
        ['the engine has no write epoch', () => harness([row('page', 'home')], { held: true, seam: false })],
    ])('%s: each caller sends its own query, as before', async (_why, boot) => {
        const h = boot();
        const both = Promise.all([read(h), read(h)]);
        await settle();
        expect(h.sent).toHaveLength(2);
        for (const each of h.pending) each.answer();
        for (const rows of await both) expect(labels(rows)).toEqual(['home']);
    });

    it('a call inside a transaction reads for itself, and nobody waits for its read', async () => {
        const h = harness([row('page', 'home')], { held: true });
        const outside = read(h);
        h.ambient.store = { transaction: {} };
        const inside = read(h);
        await settle();
        expect(h.sent).toHaveLength(2);
        h.ambient.store = undefined;
        h.pending[1]!.answer();
        expect(labels(await inside)).toEqual(['home']);
        h.pending[0]!.answer();
        expect(labels(await outside)).toEqual(['home']);
    });
});

describe('[#44842] an authoring read stays its own', () => {
    it('sends its query while a served read of the item is in flight, and after it', async () => {
        const h = harness([row('page', 'home')], { held: true });
        const served = h.protocol.readItemActiveRows('page', 'home', true);
        const authoring = h.protocol.readItemActiveRows('page', 'home');
        await settle();
        expect(h.sent).toHaveLength(2);
        for (const each of h.pending) each.answer();
        await Promise.all([served, authoring]);
        const again = h.protocol.readItemActiveRows('page', 'home');
        await settle();
        expect(h.sent).toHaveLength(3);
        h.pending[2]!.answer();
        await again;
    });
});

describe('[#44842] one statement for the rows of many items', () => {
    const ITEMS = [
        { type: 'page', name: 'home' }, { type: 'page', name: 'none' },
        { type: 'dashboard', name: 'board' }, { type: 'dashboard', name: 'home' },
    ];
    // Both spellings of a type, several packages of a name, a name two types
    // hold, and rows nobody asked for. Not in any key's order.
    const STORED = [
        row('pages', 'home', 'com.acme.z'), row('page', 'home', 'com.acme.b'), row('page', 'home'),
        row('dashboards', 'board'), row('page', 'board'), row('view', 'home'),
        { ...row('page', 'none'), state: 'draft' },
    ];

    it('each item then reads what its own statement returns, a name with no row included', async () => {
        const primed = harness(STORED);
        await primed.protocol.primeItemRows({ items: ITEMS });
        const alone = harness(STORED);
        for (const { type, name } of ITEMS) {
            const own = await alone.protocol.readItemActiveRows(type, name, true);
            expect(await primed.protocol.readItemActiveRows(type, name, true)).toEqual(own);
        }
        expect(alone.sent).toHaveLength(ITEMS.length);
        expect(primed.sent).toEqual([{
            type: { $in: ['dashboard', 'dashboards', 'page', 'pages'] }, name: { $in: ['board', 'home', 'none'] }, state: 'active',
        }]);
        // CONTROL: the fixture tells the items apart.
        expect(await alone.protocol.readItemActiveRows('page', 'home', true)).toHaveLength(3);
        expect(await alone.protocol.readItemActiveRows('dashboard', 'home', true)).toEqual([]);
    });

    it('a plural type fills the entry the item read looks up; a misspelled one is refused', async () => {
        const h = harness(STORED);
        await h.protocol.primeItemRows({ items: [{ type: 'pages', name: 'home' }, { type: 'dashboards', name: 'board' }] });
        expect(h.sent).toHaveLength(1);
        expect(await h.protocol.readItemActiveRows('page', 'home', true)).toHaveLength(3);
        expect(h.sent).toHaveLength(1);
        await expect(h.protocol.primeItemRows({ items: [{ type: 'objectes', name: 'board' }, { type: 'page', name: 'home' }] }))
            .rejects.toMatchObject({ code: 'INVALID_REQUEST', status: 400 });
    });

    it('two callers at the same time send it once; a repeat sends nothing', async () => {
        const h = harness(STORED, { held: true });
        const both = Promise.all([h.protocol.primeItemRows({ items: ITEMS }), h.protocol.primeItemRows({ items: [...ITEMS].reverse() })]);
        await settle();
        expect(h.sent).toHaveLength(1);
        h.pending[0]!.answer();
        await both;
        await h.protocol.primeItemRows({ items: ITEMS });
        expect(h.sent).toHaveLength(1);
    });

    it('a write that lands during it leaves nothing behind: each item reads the new rows', async () => {
        const h = harness([row('page', 'home')], { held: true });
        const priming = h.protocol.primeItemRows({ items: ITEMS });
        await settle();
        await h.write(() => { h.rows[0] = row('page', 'home', null, 'renamed'); });
        h.pending[0]!.answer();
        await priming;
        const read = h.protocol.readItemActiveRows('page', 'home', true);
        await settle();
        h.pending[1]!.answer();
        expect(labels(await read)).toEqual(['renamed']);
    });

    it('a failure is the items\' own to report', async () => {
        const h = harness(STORED, { held: true });
        const priming = h.protocol.primeItemRows({ items: ITEMS });
        await settle();
        h.pending[0]!.fail(new Error('connection terminated'));
        await expect(priming).resolves.toBeUndefined();
        const read = h.protocol.readItemActiveRows('page', 'home', true);
        await settle();
        h.pending[1]!.fail(new Error('connection terminated'));
        await expect(read).rejects.toMatchObject({ message: 'connection terminated' });
    });

    it('sends nothing for a single item, with the cache off, or on an engine without the write epoch', async () => {
        const one = harness(STORED);
        await one.protocol.primeItemRows({ items: ITEMS.slice(0, 1) });
        const noSeam = harness(STORED, { seam: false });
        await noSeam.protocol.primeItemRows({ items: ITEMS });
        vi.stubEnv(META_OVERLAY_CACHE_TTL_ENV, '0');
        const off = harness(STORED);
        await off.protocol.primeItemRows({ items: ITEMS });
        expect([one.sent, noSeam.sent, off.sent]).toEqual([[], [], []]);
    });
});

describe('[#44842] the version of an item is made of the rows its read holds', () => {
    /** A row as a save leaves it: stamped. */
    const saved = (type: string, name: string, package_id: string | null = null, extra: Row = {}): Row => ({
        ...row(type, name, package_id), checksum: `sha256:${type}/${name}/${package_id}/${String(extra.bundle_member ?? '')}`, ...extra,
    });
    const ROWS = [
        saved('page', 'home', 'com.acme.b'), saved('page', 'home'), saved('pages', 'home', 'com.acme.z'),
        saved('dashboards', 'board'), saved('view', 'home'),
        saved('email_template', 'welcome'), saved('email_template', 'welcome', null, { id: 'fr', bundle_member: 'fr-FR' }),
    ];
    const read = async (h: ReturnType<typeof harness>, request: VersionRequest, binding: string | null | undefined, held = true) => {
        const rows = held ? await h.protocol.readItemActiveRows(request.type, request.name, true) : undefined;
        const before = h.sent.length;
        const token = await servedVersionToken(h.protocol as never, request, binding, rows as never);
        return { token, statements: h.sent.length - before };
    };

    it.each([
        ['the package-less row', { type: 'page', name: 'home' }, null, true],
        ['the one package the item is bound to', { type: 'page', name: 'home' }, 'com.acme.b', true],
        ['the package named', { type: 'page', name: 'home', packageId: 'com.acme.b' }, undefined, true],
        ['a package named with no row of its own', { type: 'page', name: 'home', packageId: 'com.acme.c' }, undefined, false],
        ['a package whose row has the other spelling of the type', { type: 'page', name: 'home', packageId: 'com.acme.z' }, undefined, false],
        ['a type asked in the plural', { type: 'pages', name: 'home' }, null, true],
        ['an item stored under the plural alone', { type: 'dashboard', name: 'board' }, null, false],
        ['the canonical member of a bundle', { type: 'email_template', name: 'welcome' }, null, true],
        ['a member of a bundle', { type: 'email_template', name: 'welcome', member: 'fr-FR' }, null, true],
        ['a member with no row', { type: 'email_template', name: 'welcome', member: 'de-DE' }, null, false],
    ] as Array<[string, VersionRequest, string | null | undefined, boolean]>)('%s: the token the store read makes, with no statement', async (_label, request, binding, stored) => {
        const h = harness(ROWS);
        const own = await h.protocol.readVersionToken(request, 'active', binding);
        expect(await read(h, request, binding)).toEqual({ token: own, statements: 0 });
        expect(own).toEqual(stored ? expect.stringMatching(/^hmac-sha256:/) : null);
    });

    it('CONTROL: the rows of one name make different tokens', async () => {
        const h = harness(ROWS);
        const tokens = [
            (await read(h, { type: 'page', name: 'home' }, null)).token, (await read(h, { type: 'page', name: 'home' }, 'com.acme.b')).token,
            (await read(h, { type: 'email_template', name: 'welcome' }, null)).token,
            (await read(h, { type: 'email_template', name: 'welcome', member: 'fr-FR' }, null)).token,
        ];
        expect(new Set(tokens).size).toBe(4);
    });

    it.each([
        ['an authoring read, which hands no rows', ROWS, {}, null, false],
        ['an item whose binding is not known', ROWS, {}, undefined, true],
        ['a row with no stamp', [row('page', 'home')], {}, null, true],
        ['two rows at one address', [saved('page', 'home'), saved('page', 'home', null, { id: 'twin' })], {}, null, true],
        ['an engine without the write epoch', ROWS, { seam: false }, null, true],
        ['the cache off', ROWS, { off: true }, null, true],
    ] as Array<[string, Row[], { seam?: boolean; off?: boolean }, string | null | undefined, boolean]>)('%s: asks the store', async (_label, rows, opts, binding, held) => {
        if (opts.off) vi.stubEnv(META_OVERLAY_CACHE_TTL_ENV, '0');
        const h = harness(rows, { seam: opts.seam });
        const request = { type: 'page', name: 'home' };
        const { token, statements } = await read(h, request, binding, held);
        expect(statements).toBeGreaterThan(0);
        expect(token).toBe(await h.protocol.readVersionToken(request, 'active', binding));
        expect(token).toMatch(/^hmac-sha256:/);
    });

    it('a store read that fails is the read\'s own failure', async () => {
        const h = harness([row('page', 'home')]);
        const rows = await h.protocol.readItemActiveRows('page', 'home', true);
        h.engine.findOne = async () => { throw new Error('connection terminated'); };
        await expect(servedVersionToken(h.protocol as never, { type: 'page', name: 'home' }, null, rows as never)).rejects.toThrow('connection terminated');
    });
});
