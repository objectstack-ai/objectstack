// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [cloud ADR-0118 D5] The metadata save door refuses a `skill` save that would
 * put the app (package) it lands in over the skill text cap — draft and publish
 * mode alike, so Studio, the REST metadata API and an MCP draft save all meet
 * it — with `422 INVALID_METADATA`, and the refusal names the app's total
 * after the save and the cap. Nothing is stored.
 *
 * Each refusal is paired with a CONTROL through the same door (a save within
 * the cap, a `build` skill, a save that lowers an over-cap app), so a door that
 * refused everything could not pass.
 *
 * The engine double is `protocol.permission-set-name-cross-package.test.ts`'s
 * — a store of rows plus a registry keyed by name — copied, not imported, so
 * each pin can fail on its own.
 */

// The source under test reaches a dynamic import of this module: its first load is paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/lint';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    assertEngineDeleteDispatch,
    assertEngineUpdateDispatch,
    assertEngineFindOnePredicate,
} from '@objectstack/metadata-core';
import { PACKAGE_SKILL_TEXT_CAP, packageSkillTextLength } from '@objectstack/spec/ai';
import { ObjectStackProtocolImplementation } from './protocol.js';

const APP = 'app.skill_cap';
const OTHER_APP = 'app.skill_cap_other';
const INSTALLED_PACKAGES: ReadonlySet<string> = new Set([APP, OTHER_APP]);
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
    const registered = new Map<string, Map<string, unknown>>();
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
            try {
                return await cb(undefined, { owned: true });
            } catch (error) {
                rows.clear();
                for (const [k, r] of rowsAtBegin) rows.set(k, r);
                historyRows.splice(0, historyRows.length, ...historyAtBegin);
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
        },
    };
    return {
        engine,
        rows,
        historyRows,
        registered,
        serveCommit: (c: unknown) => { commit = c; },
    };
}

function makeProtocol() {
    const h = makeStubEngine();
    const protocol = new ObjectStackProtocolImplementation(h.engine, () => new Map(), undefined) as any;
    ObjectStackProtocolImplementation.resetEnvWritableCache();
    return { protocol, ...h };
}

type Harness = ReturnType<typeof makeProtocol>;

afterEach(() => vi.restoreAllMocks());

/** A skill whose composed section is `size` characters long. */
function skillOf(name: string, size: number, surface?: 'ask' | 'build' | 'both') {
    const base = { name, label: 'Skill', tools: [] as string[], ...(surface ? { surface } : {}) };
    return { ...base, instructions: 'x'.repeat(size - packageSkillTextLength({ ...base, surface: 'ask' }) - 1) };
}

async function attempt<T>(run: () => Promise<T>): Promise<{ result: T | null; error: any }> {
    try {
        return { result: await run(), error: null };
    } catch (error) {
        return { result: null, error };
    }
}

const storedSkills = (h: Harness) => Array.from(h.rows.values())
    .filter((r) => r.type === 'skill')
    .map((r) => `${r.package_id ?? '-'}/${r.name}/${r.state}`)
    .sort();

const save = (h: Harness, name: string, size: number, opts: { mode?: 'draft' | 'publish'; packageId?: string | null; surface?: 'ask' | 'build' | 'both'; active?: boolean } = {}) =>
    h.protocol.saveMetaItem({
        type: 'skill', name,
        item: { ...skillOf(name, size, opts.surface), ...(opts.active === undefined ? {} : { active: opts.active }) },
        ...(opts.packageId === null ? {} : { packageId: opts.packageId ?? APP }),
        ...(opts.mode ? { mode: opts.mode } : {}),
    });

describe('the save door refuses a skill save that puts its app over the skill text cap', () => {
    it('premise: the fixture measures what it says', () => {
        expect(packageSkillTextLength(skillOf('a', 5000))).toBe(5000);
        expect(PACKAGE_SKILL_TEXT_CAP).toBe(8000);
    });

    it.each(['publish', 'draft'] as const)('%s mode: 5,000 held + 3,520 saved is refused 422 INVALID_METADATA naming 8,520 / 8,000; nothing stored', async (mode) => {
        const h = makeProtocol();
        await save(h, 'skill_a', 5000);
        const before = storedSkills(h);

        const { error } = await attempt(() => save(h, 'skill_b', 3520, { mode }));

        expect(error).toBeInstanceOf(Error);
        expect(error.code).toBe('INVALID_METADATA');
        expect(error.status).toBe(422);
        expect(error.message).toContain(`App "${APP}" binds 8,520 characters of skill text on the ask surface; the cap is 8,000`);
        expect(error.issues.map((i: any) => i.message)).toEqual([expect.stringContaining('(8,520 / 8,000)')]);
        expect(storedSkills(h)).toEqual(before);
    });

    it.each(['publish', 'draft'] as const)('CONTROL %s mode: 5,000 held + 3,000 saved (exactly the cap) is accepted', async (mode) => {
        const h = makeProtocol();
        await save(h, 'skill_a', 5000);
        const { error } = await attempt(() => save(h, 'skill_b', 3000, { mode }));
        expect(error).toBeNull();
        expect(storedSkills(h)).toContain(`${APP}/skill_b/${mode === 'draft' ? 'draft' : 'active'}`);
    });

    it('editing a held skill counts its new body, not the old one beside it', async () => {
        const h = makeProtocol();
        await save(h, 'skill_a', 5000);
        await save(h, 'skill_b', 2000);
        // 5,000 + 2,000 → 5,000 + 3,000: within the cap, accepted.
        expect((await attempt(() => save(h, 'skill_b', 3000))).error).toBeNull();
        // 5,000 + 3,000 → 5,000 + 3,001: over, refused.
        const { error } = await attempt(() => save(h, 'skill_b', 3001));
        expect([error?.code, error?.status]).toEqual(['INVALID_METADATA', 422]);
        expect(error.message).toContain('8,001 characters');
    });

    it('CONTROL: a build skill counts nothing, and another app\'s skills are not this app\'s', async () => {
        const h = makeProtocol();
        await save(h, 'skill_a', 5000);
        await save(h, 'skill_other', 5000, { packageId: OTHER_APP });
        expect((await attempt(() => save(h, 'skill_build', 5000, { surface: 'build' }))).error).toBeNull();
        expect((await attempt(() => save(h, 'skill_b', 3000))).error).toBeNull();
    });

    it('a surface switch from build to ask that tips the app over is refused', async () => {
        const h = makeProtocol();
        await save(h, 'skill_a', 5000);
        await save(h, 'skill_b', 5000, { surface: 'build' });
        const { error } = await attempt(() => save(h, 'skill_b', 5000, { surface: 'both' }));
        expect([error?.code, error?.status]).toEqual(['INVALID_METADATA', 422]);
        expect(error.message).toContain('10,000 characters');
    });

    it('CONTROL: an app already over the cap may be brought down one save at a time', async () => {
        const h = makeProtocol();
        await save(h, 'skill_a', 5000);
        await save(h, 'skill_b', 5000, { surface: 'build' });
        // Stage an over-cap app the way a deployment can hold one from before
        // this door judged it: the surface switch, with the refusal off.
        const off = vi.spyOn(await import('./protocol-skill-text-cap.js'), 'packageSkillTextCapRefusal');
        off.mockResolvedValue(undefined);
        await save(h, 'skill_b', 5000, { surface: 'ask' });
        off.mockRestore();
        // 10,000 → 9,000: still over, but lower — accepted.
        expect((await attempt(() => save(h, 'skill_b', 4000))).error).toBeNull();
        // 9,000 → 9,500: higher and over — refused.
        const { error } = await attempt(() => save(h, 'skill_b', 4500));
        expect([error?.code, error?.status]).toEqual(['INVALID_METADATA', 422]);
    });

    it('CONTROL: setting active: false on a skill of an over-cap app lowers its total and is accepted', async () => {
        const h = makeProtocol();
        await save(h, 'skill_a', 5000);
        await save(h, 'skill_b', 5000, { surface: 'build' });
        const off = vi.spyOn(await import('./protocol-skill-text-cap.js'), 'packageSkillTextCapRefusal');
        off.mockResolvedValue(undefined);
        await save(h, 'skill_b', 5000, { surface: 'ask' });
        off.mockRestore();
        // 10,000 → 5,000: the inactive skill counts nothing — accepted.
        expect((await attempt(() => save(h, 'skill_b', 5000, { active: false }))).error).toBeNull();
        // …and turning it back on raises the app over the cap again — refused.
        const { error } = await attempt(() => save(h, 'skill_b', 5000, { active: true }));
        expect([error?.code, error?.status]).toEqual(['INVALID_METADATA', 422]);
        expect(error.message).toContain('10,000 characters');
    });

    it('a package-less DRAFT save whose draft address lands in a package (its `into`) is judged against that package', async () => {
        const h = makeProtocol();
        await save(h, 'skill_a', 5000);
        await save(h, 'skill_b', 3000);
        // No package named: over the package's active row the draft is that package's.
        const { error } = await attempt(() => save(h, 'skill_b', 3520, { mode: 'draft', packageId: null }));
        expect([error?.code, error?.status]).toEqual(['INVALID_METADATA', 422]);
        expect(error.message).toContain(`App "${APP}" binds 8,520 characters`);
        expect(storedSkills(h)).toEqual([`${APP}/skill_a/active`, `${APP}/skill_b/active`]);
    });

    it('CONTROL: the same package-less draft within the cap is stored as that package\'s draft', async () => {
        const h = makeProtocol();
        await save(h, 'skill_a', 5000);
        await save(h, 'skill_b', 3000);
        expect((await attempt(() => save(h, 'skill_b', 2900, { mode: 'draft', packageId: null }))).error).toBeNull();
        expect(storedSkills(h)).toContain(`${APP}/skill_b/draft`);
    });
});
