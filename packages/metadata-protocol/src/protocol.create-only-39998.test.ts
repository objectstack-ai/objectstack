// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39998, seat ruling D] The save's create intent, `createOnly`
 * (`SaveMetaItemRequestSchema.createOnly`), at the door.
 *
 * The first-write pin (`parentVersion: null`, `If-None-Match: *`) asserts "no
 * row of THIS lifecycle": a first DRAFT over a published item with no pending
 * draft passes it, and that is the meaning the edit flows rely on (they save
 * their first draft after a publish with it). A create asks more — no row of
 * the name in the target package in ANY lifecycle — and it says so with
 * `createOnly: true`. Pinned here:
 *
 *  - a create over a published row of the same package is refused with the
 *    conflict envelope (`METADATA_CONFLICT` / 409), and nothing is written;
 *  - so is a create over a pending draft of that package (draft and publish
 *    mode both);
 *  - a create of a name another package holds saves (ADR-0150 D2/D9);
 *  - without `createOnly` the first-draft-after-publish edit still saves
 *    (the pin's meaning is unchanged), and with it a brand-new name saves;
 *  - a row landing at the address after the check is refused inside the put's
 *    transaction, the other lifecycle included, and its conflict audit row is
 *    written after the rollback, so it stays.
 *
 * The engine double is `protocol.permission-set-name-cross-package.test.ts`'s
 * (a store of rows plus a registry keyed by name), copied, not imported, so
 * each pin can fail on its own.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    assertEngineDeleteDispatch,
    assertEngineUpdateDispatch,
    assertEngineFindOnePredicate,
} from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from './protocol.js';
// Pays these dist-resolved deps' first load at collection, never inside a clocked case.
import '@objectstack/lint';

/** The owners these cases publish into, installed (a save naming an uninstalled package is refused first). */
const OWNER_A = 'app.owner_a';
const OWNER_B = 'app.owner_b';
const INSTALLED_PACKAGES: ReadonlySet<string> = new Set([OWNER_A, OWNER_B]);
const installedPackage = (id: string) => (INSTALLED_PACKAGES.has(id) ? { manifest: { id } } : undefined);

interface Row {
    id: string;
    type: string;
    name: string;
    organization_id: string | null;
    package_id: string | null;
    state: string;
    metadata: string;
    checksum?: string;
    version?: number;
}

interface HistoryRow {
    id: string;
    type: string;
    name: string;
    version: number;
    organization_id: string | null;
    operation_type: string;
    metadata?: string | null;
}

/** ADR-0048 overlay key — (type, name, org, state, package_id). */
const keyOf = (w: Record<string, unknown>) =>
    `${w.type}|${w.name}|${w.organization_id ?? '__env__'}|${w.state ?? 'active'}|${w.package_id ?? '__nopkg__'}`;

function matchesWhere(r: Row, where: Record<string, unknown>): boolean {
    for (const [k, v] of Object.entries(where)) {
        if (k === '$or') {
            const clauses = v as Array<Record<string, unknown>>;
            if (!clauses.some((c) => matchesWhere(r, c))) return false;
            continue;
        }
        if (v === undefined) continue;
        if ((r as unknown as Record<string, unknown>)[k] !== v) return false;
    }
    return true;
}

function makeStubEngine() {
    const rows = new Map<string, Row>();
    const historyRows: HistoryRow[] = [];
    /** `sys_metadata_audit` rows; a rolled-back transaction takes its own with it, as a real engine's does. */
    const auditRows: Array<Record<string, unknown>> = [];
    const registered = new Map<string, Map<string, unknown>>();
    /** Install claims: permission-set name → the package whose install declared it. */
    const claims = new Map<string, string>();
    let nextId = 0;
    let commit: unknown = null;

    const findRow = (w: Record<string, unknown>): { key: string; row: Row } | null => {
        if (w.id !== undefined) {
            for (const [k, r] of rows) if (r.id === w.id) return { key: k, row: r };
            return null;
        }
        if (w.package_id !== undefined) {
            const k = keyOf(w);
            const r = rows.get(k);
            if (r) return { key: k, row: r };
        }
        for (const [k, r] of rows) if (matchesWhere(r, w)) return { key: k, row: r };
        return null;
    };

    const matchesHistory = (h: HistoryRow, w: Record<string, unknown>): boolean => {
        if (w.organization_id !== undefined && h.organization_id !== w.organization_id) return false;
        if (w.type !== undefined && h.type !== w.type) return false;
        if (w.name !== undefined && h.name !== w.name) return false;
        if (w.version !== undefined && h.version !== w.version) return false;
        if (w.operation_type !== undefined && h.operation_type !== w.operation_type) return false;
        return true;
    };

    const engine: any = {
        async findOne(table: string, opts: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(table, opts);
            if (table === 'sys_metadata_commit') return commit;
            if (table === 'sys_metadata_history') {
                return historyRows.find((h) => matchesHistory(h, opts.where)) ?? null;
            }
            if (table !== 'sys_metadata') return null;
            return findRow(opts.where)?.row ?? null;
        },
        async find(table: string, opts?: { where?: Record<string, unknown>; limit?: number }) {
            const bound = <T>(all: T[]): T[] =>
                typeof opts?.limit === 'number' ? all.slice(0, opts.limit) : all;
            if (table === 'sys_metadata_history') {
                return bound(historyRows.filter((h) => matchesHistory(h, opts?.where ?? {})));
            }
            if (table !== 'sys_metadata') return [];
            return bound(Array.from(rows.values()).filter((r) => matchesWhere(r, opts?.where ?? {})));
        },
        async insert(table: string, data: Record<string, unknown>) {
            if (table === 'sys_metadata_history') {
                nextId += 1;
                const h = { ...(data as unknown as HistoryRow), id: `h_${nextId}` };
                historyRows.push(h);
                return { id: h.id };
            }
            if (table === 'sys_metadata_audit') {
                auditRows.push({ ...data });
                return { id: `a_${auditRows.length}` };
            }
            if (table !== 'sys_metadata') return { id: 'side_effect_skip' };
            nextId += 1;
            const row = { ...(data as unknown as Row), id: `r_${nextId}` };
            rows.set(keyOf(data), row);
            return { id: row.id };
        },
        async update(_t: string, data: Record<string, unknown>, opts: { where: Record<string, unknown> }) {
            assertEngineUpdateDispatch(data, opts);
            const found = findRow(opts.where);
            if (!found) return { id: null };
            const merged = { ...found.row, ...(data as unknown as Row) };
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
            const auditAtBegin = auditRows.slice();
            try {
                return await cb(undefined, { owned: true });
            } catch (error) {
                rows.clear();
                for (const [k, r] of rowsAtBegin) rows.set(k, r);
                historyRows.splice(0, historyRows.length, ...historyAtBegin);
                auditRows.splice(0, auditRows.length, ...auditAtBegin);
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
            // The registry's own package-held reading — the member
            // `findPackageHeldSecurityCatalogNames` (`@objectstack/objectql`)
            // answers — over this double's install claims.
            packageHeldSecurityCatalogNames: () => Array.from(claims, ([name, packageId]) => ({
                catalogType: 'permission', name, packageIds: [packageId],
            })),
        },
    };
    return {
        engine,
        rows,
        historyRows,
        auditRows,
        registered,
        /** A package's install declares `name` (a claim: no stored row, no registered item). */
        claim: (name: string, packageId: string) => { claims.set(name, packageId); },
        serveCommit: (c: unknown) => { commit = c; },
    };
}

function makeProtocol() {
    const h = makeStubEngine();
    const protocol = new ObjectStackProtocolImplementation(h.engine, () => new Map(), undefined) as any;
    ObjectStackProtocolImplementation.resetEnvWritableCache();
    const saveDoor = vi.spyOn(protocol, 'saveMetaItem');
    return { protocol, saveDoor, ...h };
}

type Harness = ReturnType<typeof makeProtocol>;

const perm = (name: string) => ({ name, label: 'Set', objects: {} });
const app = (name: string, label = 'App') => ({ name, label });

/** Every stored row of `type` as `{ row, state, binding, label }`. */
const stored = (h: Harness, type: string) => Array.from(h.rows.values())
    .filter((r) => r.type === type)
    .map((r) => ({ row: r.name, state: r.state, binding: r.package_id ?? null, label: JSON.parse(r.metadata).label }));

/** The optimistic-conflict audit rows written for a save of `name`. */
const conflictAudits = (h: Harness, name: string) => h.auditRows
    .filter((a) => a.name === name && a.code === 'metadata_conflict')
    .map((a) => ({ type: a.type, operation: a.operation, outcome: a.outcome }));

/** The minimum a rejection pin asserts: the ADR-0112 envelope, not "it threw". */
function expectCreateRefused(error: any) {
    expect(error).toBeInstanceOf(Error);
    expect(error.code).toBe('METADATA_CONFLICT');
    expect(error.status).toBe(409);
}

async function attempt<T>(run: () => Promise<T>): Promise<{ result: T | null; error: any }> {
    try {
        return { result: await run(), error: null };
    } catch (error) {
        return { result: null, error };
    }
}

afterEach(() => vi.restoreAllMocks());

const SET = 'walk_reader';

describe('createOnly: a create is refused over a row of its name in the target package, in any lifecycle', () => {
    it.each(['draft', 'publish'] as const)('%s mode: a PUBLISHED set in package A is not replaced — 409 METADATA_CONFLICT, the live row untouched, no draft written', async (mode) => {
        const h = makeProtocol();
        await h.protocol.saveMetaItem({ type: 'permission', name: SET, item: { ...perm(SET), label: 'Live' }, packageId: OWNER_A });

        const { error } = await attempt(() => h.protocol.saveMetaItem({
            type: 'permission', name: SET, item: { ...perm(SET), label: 'Clobber' }, packageId: OWNER_A,
            mode, parentVersion: null, createOnly: true,
        }));

        expectCreateRefused(error);
        expect(error.message).toContain('createOnly');
        expect(error.message).toContain(`package "${OWNER_A}"`);
        expect(error.message).toContain('a published item');
        expect(typeof error.currentVersion).toBe('string');
        expect(stored(h, 'permission')).toEqual([{ row: SET, state: 'active', binding: OWNER_A, label: 'Live' }]);
        expect(conflictAudits(h, SET)).toEqual([{ type: 'permission', operation: 'save', outcome: 'denied' }]);
    });

    it.each(['draft', 'publish'] as const)('%s mode: a pending DRAFT in package A (never published) is refused the same way, and stays as it was', async (mode) => {
        const h = makeProtocol();
        await h.protocol.saveMetaItem({ type: 'permission', name: SET, item: { ...perm(SET), label: 'Pending' }, packageId: OWNER_A, mode: 'draft' });

        const { error } = await attempt(() => h.protocol.saveMetaItem({
            type: 'permission', name: SET, item: { ...perm(SET), label: 'Clobber' }, packageId: OWNER_A,
            mode, createOnly: true,
        }));

        expectCreateRefused(error);
        expect(error.message).toContain('a pending draft');
        expect(stored(h, 'permission')).toEqual([{ row: SET, state: 'draft', binding: OWNER_A, label: 'Pending' }]);
    });

    it('a create of a name ANOTHER package holds saves (ADR-0150 D2/D9: an item is (package, name))', async () => {
        const h = makeProtocol();
        await h.protocol.saveMetaItem({ type: 'app', name: 'walk_app', item: app('walk_app', 'In B'), packageId: OWNER_B });

        const res = await h.protocol.saveMetaItem({
            type: 'app', name: 'walk_app', item: app('walk_app', 'In A'), packageId: OWNER_A,
            mode: 'draft', parentVersion: null, createOnly: true,
        });

        expect(res.success).toBe(true);
        expect(stored(h, 'app')).toEqual([
            { row: 'walk_app', state: 'active', binding: OWNER_B, label: 'In B' },
            { row: 'walk_app', state: 'draft', binding: OWNER_A, label: 'In A' },
        ]);
    });

    it('beside a string parentVersion and no row of the name, a create is refused 409 by the ordinary version conflict, nothing written', async () => {
        const h = makeProtocol();
        const { error } = await attempt(() => h.protocol.saveMetaItem({
            type: 'permission', name: SET, item: perm(SET), packageId: OWNER_A,
            mode: 'draft', parentVersion: 'v-stale-token', createOnly: true,
        }));

        expectCreateRefused(error);
        expect(error.message).not.toContain('createOnly');
        expect(stored(h, 'permission')).toEqual([]);
    });

    it('CONTROL: a create of a name nobody holds saves, draft then publish', async () => {
        const h = makeProtocol();
        const res = await h.protocol.saveMetaItem({
            type: 'permission', name: SET, item: perm(SET), packageId: OWNER_A, mode: 'draft', parentVersion: null, createOnly: true,
        });
        expect(res.success).toBe(true);
        expect(stored(h, 'permission')).toEqual([{ row: SET, state: 'draft', binding: OWNER_A, label: 'Set' }]);
    });
});

describe('without createOnly the save is unchanged: the first-write pin means "no row of this lifecycle"', () => {
    it('the edit flow\'s first draft after a publish (`parentVersion: null`, no createOnly) still saves over the published item', async () => {
        const h = makeProtocol();
        await h.protocol.saveMetaItem({ type: 'permission', name: SET, item: { ...perm(SET), label: 'Live' }, packageId: OWNER_A });

        const res = await h.protocol.saveMetaItem({
            type: 'permission', name: SET, item: { ...perm(SET), label: 'Edited' }, packageId: OWNER_A,
            mode: 'draft', parentVersion: null,
        });

        expect(res.success).toBe(true);
        expect(stored(h, 'permission')).toEqual([
            { row: SET, state: 'active', binding: OWNER_A, label: 'Live' },
            { row: SET, state: 'draft', binding: OWNER_A, label: 'Edited' },
        ]);
    });

    it('`createOnly: false` is the same as absent', async () => {
        const h = makeProtocol();
        await h.protocol.saveMetaItem({ type: 'permission', name: SET, item: { ...perm(SET), label: 'Live' }, packageId: OWNER_A });

        const res = await h.protocol.saveMetaItem({
            type: 'permission', name: SET, item: { ...perm(SET), label: 'Edited' }, packageId: OWNER_A,
            mode: 'draft', parentVersion: null, createOnly: false,
        });

        expect(res.success).toBe(true);
    });
});

describe('createOnly: a row stored at the address after the check is refused inside the put\'s transaction', () => {
    it('a published row landing between the door\'s check and the put (the other lifecycle) is refused 409, the draft is not written, and the conflict audit row survives the rollback', async () => {
        const h = makeProtocol();
        // The pre-write check reads no row; the in-transaction re-check runs
        // after a concurrent publish stored one.
        const realTransaction = h.engine.transaction;
        h.engine.transaction = async (cb: any) => {
            h.engine.transaction = realTransaction;
            await h.engine.insert('sys_metadata', {
                type: 'permission', name: SET, organization_id: null, package_id: OWNER_A, state: 'active',
                metadata: JSON.stringify({ ...perm(SET), label: 'Raced' }), checksum: 'sha256:' + '0'.repeat(64), version: 1,
            });
            return realTransaction(cb);
        };

        const { error } = await attempt(() => h.protocol.saveMetaItem({
            type: 'permission', name: SET, item: { ...perm(SET), label: 'Clobber' }, packageId: OWNER_A,
            mode: 'draft', parentVersion: null, createOnly: true,
        }));

        expectCreateRefused(error);
        expect(error.message).toContain('a published item');
        expect(stored(h, 'permission')).toEqual([{ row: SET, state: 'active', binding: OWNER_A, label: 'Raced' }]);
        // The refusal is built after the transaction rolled back, so its
        // optimistic-conflict audit row is not taken with it.
        expect(conflictAudits(h, SET)).toEqual([{ type: 'permission', operation: 'save', outcome: 'denied' }]);
    });
});
