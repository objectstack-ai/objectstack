// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44491] Reverting a commit of the move door (`moveIntoPackage`) puts each
 * item back where it stood: loose, with the body the package holds, its draft
 * with it. It used to delete the item and answer `success: true`: the move's
 * plan records each item as one the package did not hold before
 * (`existedBefore: false`), and `revertCommit` removed every such item as one
 * the commit created.
 *
 * Measured before the fix on this harness and on a real SQLite engine: the
 * revert answered `{ success: true, reverted: [{ action: 'removed' }] }` and
 * no row of the item was left, with or without a package.
 *
 * The engine double is `protocol.permission-set-name-cross-package.test.ts`'s
 * (rows, history, a registry keyed by name), copied, not imported, with a
 * commit store that keeps every commit the protocol records, so a revert can
 * be read back and reverted in its turn, and `$in` read on every table. The
 * import is the same-package relative `./protocol.js`, so vitest compiles the
 * source itself.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    assertEngineDeleteDispatch,
    assertEngineUpdateDispatch,
    assertEngineFindOnePredicate,
} from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { isMoveInCommit, isMoveInRevertCommit, moveInCommitMessage } from './protocol-package-move-in.js';
// Pays these dist-resolved deps' first load at collection, never inside a clocked case.
import '@objectstack/lint';

const PKG = 'app.acme';
const INSTALLED_PACKAGES: ReadonlySet<string> = new Set([PKG]);
const installedPackage = (id: string) => (INSTALLED_PACKAGES.has(id) ? { manifest: { id } } : undefined);

type Row = Record<string, unknown> & { id: string; type: string; name: string; state: string; package_id: string | null; metadata: string };

/** ADR-0048 overlay key — (type, name, org, state, package_id). */
const keyOf = (w: Record<string, unknown>) =>
    `${w.type}|${w.name}|${w.organization_id ?? '__env__'}|${w.state ?? 'active'}|${w.package_id ?? '__nopkg__'}`;

/**
 * Equality, `$in` and `$or` (ANDed with its siblings): every predicate the
 * doors under test send. Any other combinator or operator is refused, never
 * read as a field name (`check:where-matcher`).
 */
function matchesWhere(r: Record<string, unknown>, where: Record<string, unknown>): boolean {
    for (const [k, v] of Object.entries(where)) {
        if (k === '$or') {
            if (!(v as Array<Record<string, unknown>>).some((c) => matchesWhere(r, c))) return false;
            continue;
        }
        if (k.startsWith('$')) throw new Error(`stub engine: unsupported combinator ${k}`);
        if (v === undefined) continue;
        if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
            const ops = Object.keys(v);
            if (ops.length !== 1 || ops[0] !== '$in' || !Array.isArray((v as { $in: unknown }).$in)) {
                throw new Error(`stub engine: unsupported operator ${ops.join(', ')} on ${k}`);
            }
            if (!(v as { $in: unknown[] }).$in.includes(r[k] ?? null)) return false;
            continue;
        }
        if ((r[k] ?? null) !== v) return false;
    }
    return true;
}

function makeStubEngine() {
    const rows = new Map<string, Row>();
    const historyRows: Array<Record<string, unknown>> = [];
    const commits: Array<Record<string, unknown>> = [];
    const registered = new Map<string, Map<string, unknown>>();
    let nextId = 0;

    const findRow = (w: Record<string, unknown>): { key: string; row: Row } | null => {
        if (w.id !== undefined) {
            for (const [k, r] of rows) if (r.id === w.id) return { key: k, row: r };
            return null;
        }
        if (w.package_id !== undefined && typeof w.package_id !== 'object') {
            const k = keyOf(w);
            const r = rows.get(k);
            if (r) return { key: k, row: r };
        }
        for (const [k, r] of rows) if (matchesWhere(r, w)) return { key: k, row: r };
        return null;
    };

    const engine: any = {
        async findOne(table: string, opts: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(table, opts);
            if (table === 'sys_metadata_commit') return commits.find((c) => c.id === opts.where.id) ?? null;
            if (table === 'sys_metadata_history') return historyRows.find((h) => matchesWhere(h, opts.where)) ?? null;
            if (table !== 'sys_metadata') return null;
            return findRow(opts.where)?.row ?? null;
        },
        async find(table: string, opts?: { where?: Record<string, unknown>; limit?: number }) {
            const bound = <T>(all: T[]): T[] => (typeof opts?.limit === 'number' ? all.slice(0, opts.limit) : all);
            const where = opts?.where ?? {};
            if (table === 'sys_metadata_commit') return bound(commits.filter((c) => matchesWhere(c, where)));
            if (table === 'sys_metadata_history') return bound(historyRows.filter((h) => matchesWhere(h, where)));
            if (table !== 'sys_metadata') return [];
            return bound(Array.from(rows.values()).filter((r) => matchesWhere(r, where)));
        },
        async insert(table: string, data: Record<string, unknown>) {
            nextId += 1;
            if (table === 'sys_metadata_commit') {
                commits.push({ ...data });
                return { id: data.id };
            }
            if (table === 'sys_metadata_history') {
                const h = { ...data, id: `h_${nextId}` };
                historyRows.push(h);
                return { id: h.id };
            }
            if (table !== 'sys_metadata') return { id: 'side_effect_skip' };
            const row = { ...(data as Row), id: `r_${nextId}` };
            rows.set(keyOf(data), row);
            return { id: row.id };
        },
        async update(_t: string, data: Record<string, unknown>, opts: { where: Record<string, unknown> }) {
            assertEngineUpdateDispatch(data, opts);
            const found = findRow(opts.where);
            if (!found) return { id: null };
            const merged = { ...found.row, ...(data as Row) };
            rows.delete(found.key);
            rows.set(keyOf(merged), merged);
            return { id: found.row.id };
        },
        async delete(_t: string, opts: { where: Record<string, unknown> }) {
            assertEngineDeleteDispatch(opts);
            const found = findRow(opts.where);
            if (!found) return { deleted: 0 };
            rows.delete(found.key);
            return { deleted: 1 };
        },
        async count() { return 0; },
        async transaction<T>(cb: (ctx: unknown, info: { owned: boolean }) => Promise<T>): Promise<T> {
            const rowsAtBegin = new Map(rows);
            const historyAtBegin = historyRows.slice();
            const commitsAtBegin = commits.slice();
            try {
                return await cb(undefined, { owned: true });
            } catch (error) {
                rows.clear();
                for (const [k, r] of rowsAtBegin) rows.set(k, r);
                historyRows.splice(0, historyRows.length, ...historyAtBegin);
                commits.splice(0, commits.length, ...commitsAtBegin);
                throw error;
            }
        },
        async syncObjectSchema() { return true; },
        async dropObjectSchema() { return true; },
        registry: {
            registerItem: (type: string, item: any) => {
                if (!registered.has(type)) registered.set(type, new Map());
                registered.get(type)!.set(item?.name, item);
            },
            unregisterItem: (type: string, name: string) => { registered.get(type)?.delete(name); },
            registerObject: () => {},
            unregisterObject: () => true,
            removeObjectOverlay: () => {},
            removeRuntimeShadow: () => false,
            removeOverlayEntry: () => true,
            listItems: (type: string) => Array.from(registered.get(type)?.values() ?? []),
            getItem: (type: string, name: string) => registered.get(type)?.get(name),
            getObject: () => undefined,
            getPackage: installedPackage,
            getArtifactItem: () => undefined,
            isPackageDisabled: () => false,
            packageHeldSecurityCatalogNames: () => [],
        },
    };
    return { engine, rows, historyRows, commits };
}

function makeProtocol() {
    const h = makeStubEngine();
    const protocol = new ObjectStackProtocolImplementation(h.engine, () => new Map(), undefined) as any;
    ObjectStackProtocolImplementation.resetEnvWritableCache();
    return { protocol, ...h };
}

type Harness = ReturnType<typeof makeProtocol>;

afterEach(() => vi.restoreAllMocks());

/** A position: an item with no reference of its own, so no judge of what it names is in play. */
const position = (name: string, label: string) => ({ name, label });

/**
 * [#38174] A package-less CREATE is refused (ADR-0070 D1): a loose row is
 * stored as the repository stores one, its history with it.
 */
async function seedLoose(h: Harness, name: string, label: string, state: 'active' | 'draft' = 'active') {
    await h.protocol.ensureOverlayIndex();
    await h.protocol.getOverlayRepo().put({ type: 'position', name, org: 'env' }, position(name, label), {
        state, parentVersion: null, source: 'seed', intent: 'runtime-only', packageId: null,
    });
}

/** Every stored row of a name as `{ state, binding, label }`, active first. */
const stored = (h: Harness, name: string) => Array.from(h.rows.values())
    .filter((r) => r.name === name)
    .map((r) => ({ state: r.state, binding: r.package_id ?? null, label: JSON.parse(r.metadata).label }))
    .sort((a, b) => a.state.localeCompare(b.state));

async function moveIn(h: Harness, names: string[]): Promise<string> {
    const moved = await h.protocol.moveIntoPackage({ targetPackageId: PKG, items: names.map((name) => ({ type: 'position', name })) });
    expect(moved).toMatchObject({ outcome: 'moved', refused: [] });
    expect(typeof moved.commitId).toBe('string');
    return moved.commitId;
}

describe('[#44491] reverting a move commit moves each item back out', () => {
    it('several items, one with a draft: each is loose again with its body and its draft, and none is left in the package', async () => {
        const h = makeProtocol();
        await seedLoose(h, 'v_one', 'One');
        await seedLoose(h, 'v_one', 'One (draft)', 'draft');
        await seedLoose(h, 'v_two', 'Two');
        const commitId = await moveIn(h, ['v_one', 'v_two']);
        expect(stored(h, 'v_one')).toEqual([
            { state: 'active', binding: PKG, label: 'One' },
            { state: 'draft', binding: PKG, label: 'One (draft)' },
        ]);

        const reverted = await h.protocol.revertCommit({ commitId, packageId: PKG });

        expect(reverted).toMatchObject({ success: true, failedCount: 0, failed: [] });
        expect(reverted.reverted).toEqual(expect.arrayContaining([
            { type: 'position', name: 'v_one', action: 'restored' },
            { type: 'position', name: 'v_two', action: 'restored' },
        ]));
        expect(stored(h, 'v_one')).toEqual([
            { state: 'active', binding: null, label: 'One' },
            { state: 'draft', binding: null, label: 'One (draft)' },
        ]);
        expect(stored(h, 'v_two')).toEqual([{ state: 'active', binding: null, label: 'Two' }]);
    });

    it('an edit made in the package since stays with the item: `replace` moves it back out with that body, never deletes it', async () => {
        const h = makeProtocol();
        await seedLoose(h, 'v_one', 'One');
        const commitId = await moveIn(h, ['v_one']);
        expect((await h.protocol.saveMetaItem({ type: 'position', name: 'v_one', item: position('v_one', 'Edited'), packageId: PKG, mode: 'publish' })).success).toBe(true);

        const asked = await h.protocol.revertCommit({ commitId, packageId: PKG }).catch((e: any) => e);
        expect(asked).toMatchObject({ code: 'COMMIT_REVERT_CONFIRMATION_REQUIRED', status: 409 });
        expect(stored(h, 'v_one')).toEqual([{ state: 'active', binding: PKG, label: 'Edited' }]);

        const reverted = await h.protocol.revertCommit({ commitId, packageId: PKG, laterEdits: 'replace', findingSet: asked.details?.findingSet ?? asked.findingSet });
        expect(reverted).toMatchObject({ success: true, reverted: [{ type: 'position', name: 'v_one', action: 'restored' }] });
        expect(stored(h, 'v_one')).toEqual([{ state: 'active', binding: null, label: 'Edited' }]);
    });

    it('a commit recorded before the repair (the same message, no written version) is recognised: it asks, then moves the item back out', async () => {
        const h = makeProtocol();
        await seedLoose(h, 'v_old', 'Old');
        const commitId = await moveIn(h, ['v_old']);
        // As an earlier release recorded it: the plan carried no `writtenVersion`.
        const commit = h.commits.find((c) => c.id === commitId)!;
        commit.items = JSON.stringify(JSON.parse(String(commit.items)).map(({ writtenVersion: _w, ...item }: any) => item));

        const asked = await h.protocol.revertCommit({ commitId, packageId: PKG }).catch((e: any) => e);
        expect(asked).toMatchObject({ code: 'COMMIT_REVERT_CONFIRMATION_REQUIRED', status: 409 });
        const reverted = await h.protocol.revertCommit({ commitId, packageId: PKG, laterEdits: 'replace', findingSet: asked.details?.findingSet ?? asked.findingSet });
        expect(reverted).toMatchObject({ success: true, reverted: [{ type: 'position', name: 'v_old', action: 'restored' }] });
        expect(stored(h, 'v_old')).toEqual([{ state: 'active', binding: null, label: 'Old' }]);
    });

    it('a rollback over a move commit moves its items back out', async () => {
        const h = makeProtocol();
        expect((await h.protocol.saveMetaItem({ type: 'position', name: 'base_v', item: position('base_v', 'Base'), packageId: PKG, mode: 'draft' })).success).toBe(true);
        expect((await h.protocol.publishPackageDrafts({ packageId: PKG })).success).toBe(true);
        const first = h.commits[0]!.id as string;
        await seedLoose(h, 'v_one', 'One');
        await moveIn(h, ['v_one']);

        const rolled = await h.protocol.rollbackToPackageCommit({ packageId: PKG, commitId: first });

        expect(rolled).toMatchObject({ success: true, failed: [] });
        expect(stored(h, 'v_one')).toEqual([{ state: 'active', binding: null, label: 'One' }]);
        expect(stored(h, 'base_v')).toEqual([{ state: 'active', binding: PKG, label: 'Base' }]);
    });

    it('a loose row stored again since the move refuses the item, nothing written: the package keeps it and the loose one stays', async () => {
        const h = makeProtocol();
        await seedLoose(h, 'v_one', 'One');
        const commitId = await moveIn(h, ['v_one']);
        await seedLoose(h, 'v_one', 'Another loose one');

        const reverted = await h.protocol.revertCommit({ commitId, packageId: PKG });

        expect(reverted).toMatchObject({ success: false, reverted: [], failedCount: 1 });
        expect(reverted.failed[0]).toMatchObject({ type: 'position', name: 'v_one' });
        expect(reverted.failed[0].error).toMatch(/^Commit item 'position\/v_one' moved a loose item into package 'app\.acme', and was not moved back out: /);
        expect(stored(h, 'v_one')).toHaveLength(2);
        expect(stored(h, 'v_one')).toEqual(expect.arrayContaining([
            { state: 'active', binding: null, label: 'Another loose one' },
            { state: 'active', binding: PKG, label: 'One' },
        ]));
    });

    it('the move\'s message on a commit whose item no move took out of the environment refuses the item, and never removes it', async () => {
        const h = makeProtocol();
        expect((await h.protocol.saveMetaItem({ type: 'position', name: 'v_pub', item: position('v_pub', 'Published'), packageId: PKG, mode: 'draft' })).success).toBe(true);
        // A publish's message is the caller's: it can spell the move's.
        expect((await h.protocol.publishPackageDrafts({ packageId: PKG, message: moveInCommitMessage(1, PKG) })).success).toBe(true);
        const commitId = h.commits[0]!.id as string;

        const reverted = await h.protocol.revertCommit({ commitId, packageId: PKG });

        expect(reverted).toMatchObject({ success: false, reverted: [], failedCount: 1 });
        expect(reverted.failed[0].error).toMatch(/its history records no loose row of it that a move removed/);
        expect(stored(h, 'v_pub')).toEqual([{ state: 'active', binding: PKG, label: 'Published' }]);
    });

    it('a revert of that revert writes nothing and names the move door: it never puts a second definition into the package', async () => {
        const h = makeProtocol();
        await seedLoose(h, 'v_one', 'One');
        const commitId = await moveIn(h, ['v_one']);
        const reverted = await h.protocol.revertCommit({ commitId, packageId: PKG });

        const again = await h.protocol.revertCommit({ commitId: reverted.revertCommitId, packageId: PKG });

        expect(again).toMatchObject({ success: false, reverted: [], failedCount: 1 });
        expect(again.failed[0].error).toMatch(/was moved back out of package 'app\.acme' by this revert/);
        expect(again.failed[0].error).toMatch(/POST \/api\/v1\/packages\/app\.acme\/move-in/);
        expect(stored(h, 'v_one')).toEqual([{ state: 'active', binding: null, label: 'One' }]);
    });

    it('CONTROL: a publish commit that created an item is reverted as before, by removing it', async () => {
        const h = makeProtocol();
        expect((await h.protocol.saveMetaItem({ type: 'position', name: 'v_new', item: position('v_new', 'New'), packageId: PKG, mode: 'draft' })).success).toBe(true);
        expect((await h.protocol.publishPackageDrafts({ packageId: PKG })).success).toBe(true);
        const commitId = h.commits[0]!.id as string;

        const reverted = await h.protocol.revertCommit({ commitId, packageId: PKG });

        expect(reverted).toMatchObject({ success: true, reverted: [{ type: 'position', name: 'v_new', action: 'removed' }] });
        expect(stored(h, 'v_new')).toEqual([]);
    });
});

describe('[#44491] which commits are the move door\'s', () => {
    it('an apply commit carrying the move\'s message for its own package; its revert; nothing else', () => {
        const message = moveInCommitMessage(2, PKG);
        expect(message).toBe("Move 2 loose item(s) into package 'app.acme'");
        expect(isMoveInCommit({ operation: 'apply', message, package_id: PKG })).toBe(true);
        expect(isMoveInCommit({ message, package_id: PKG })).toBe(true);
        expect(isMoveInCommit({ operation: 'apply', message, package_id: 'app.other' })).toBe(false);
        expect(isMoveInCommit({ operation: 'revert', message, package_id: PKG })).toBe(false);
        expect(isMoveInCommit({ operation: 'apply', message: 'publish draft', package_id: PKG })).toBe(false);
        expect(isMoveInRevertCommit({ operation: 'revert', message: `Revert: ${message}`, package_id: PKG })).toBe(true);
        expect(isMoveInRevertCommit({ operation: 'apply', message: `Revert: ${message}`, package_id: PKG })).toBe(false);
        expect(isMoveInRevertCommit({ operation: 'revert', message: 'Revert: publish draft', package_id: PKG })).toBe(false);
    });
});
