// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A host's read advisor (`IMetadataReadAdvisor`) and the in-process readers
 * of the served by-name read.
 *
 * The fold sits in `getMetaItem` itself, so every caller of the served face
 * asks the advisor, not only an author's REST read. The contract says so
 * (`@objectstack/spec/contracts`, "whoever calls it: the in-process readers
 * of that face ask it too", "a write door whose own reads ask it (a seed
 * publish) answers exactly what it answers without an advisor"). Pinned here
 * with a second advised type, `object`, through a seed publish, whose loader
 * reads its object through `getMetaItem`:
 *  - the publish asks the advisor about the seed's object (the sentence's
 *    "ask it too");
 *  - its answer, and the rows it writes, are the same as with no advisor;
 *  - an advisor that hangs costs the publish one bound for the type, not one
 *    per lookup: the cool-down stops the asking.
 *
 * Harness: the stateful `sys_metadata` double of
 * `protocol.seed-external-id-refusal.test.ts`, kept local, with a services
 * registry the advisor is put in.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch, assertEngineFindOnePredicate } from '@objectstack/metadata-core';
import { METADATA_READ_ADVISOR_SERVICE, type IMetadataReadAdvisor, type MetadataReadAdvisorInput } from '@objectstack/spec/contracts';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { READ_ADVISOR_TIMEOUT_MS } from './metadata-read-advisor.js';

interface Row {
    id: string;
    type: string;
    name: string;
    organization_id: string | null;
    package_id: string | null;
    state: string;
    metadata: string;
}

const PKG = 'app.seedkey';

/** ADR-0048 overlay key — (type, name, org, state, package_id). */
const keyOf = (w: Record<string, unknown>) =>
    `${w.type}|${w.name}|${w.organization_id ?? '__env__'}|${w.state ?? 'active'}|${w.package_id ?? '__nopkg__'}`;

/** Top-level eq + `$or` + `$in` + explicit-NULL, the subset these paths emit. */
function matchesWhere(r: Row, where: Record<string, unknown>): boolean {
    for (const [k, v] of Object.entries(where)) {
        if (k === '$or') {
            if (!(v as Array<Record<string, unknown>>).some((c) => matchesWhere(r, c))) return false;
            continue;
        }
        if (v === undefined) continue;
        const actual = (r as unknown as Record<string, unknown>)[k];
        if (v !== null && typeof v === 'object' && Array.isArray((v as { $in?: unknown }).$in)) {
            if (!(v as { $in: unknown[] }).$in.includes(actual)) return false;
            continue;
        }
        if (v === null ? actual !== null && actual !== undefined : actual !== v) return false;
    }
    return true;
}

function makeSession(services: Map<string, unknown>, opts: { objects?: Record<string, Record<string, unknown>> } = {}) {
    const rows = new Map<string, Row>();
    const history: Array<Record<string, unknown>> = [];
    /** Every insert into an app table (not a `sys_*` platform table): a seed row written. */
    const dataInserts: string[] = [];
    let nextId = 0;
    const findRow = (w: Record<string, unknown>): { key: string; row: Row } | null => {
        if (w.id !== undefined) {
            for (const [k, r] of rows) if (r.id === w.id) return { key: k, row: r };
            return null;
        }
        for (const [k, r] of rows) if (matchesWhere(r, w)) return { key: k, row: r };
        return null;
    };
    const engine: any = {
        async findOne(table: string, o: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(table, o);
            if (table === 'sys_metadata_history') {
                return history.find((h) => Object.entries(o.where).every(([k, v]) => {
                    if (k.startsWith('$')) throw new Error(`history double: unsupported operator ${k}`);
                    return v === undefined || h[k] === v;
                })) ?? null;
            }
            if (table !== 'sys_metadata') return null;
            return findRow(o.where)?.row ?? null;
        },
        async find(table: string, o?: { where?: Record<string, unknown>; limit?: number }) {
            if (table !== 'sys_metadata') return [];
            // `check:objectql-double-limit` — the caller's bound, applied after the filter.
            const matched = Array.from(rows.values()).filter((r) => matchesWhere(r, o?.where ?? {}));
            return typeof o?.limit === 'number' ? matched.slice(0, o.limit) : matched;
        },
        async insert(table: string, data: Record<string, unknown>) {
            nextId += 1;
            if (table === 'sys_metadata_history') {
                history.push({ ...data, id: `h_${nextId}` });
                return { id: `h_${nextId}` };
            }
            if (table !== 'sys_metadata') {
                if (!table.startsWith('sys_')) dataInserts.push(table);
                return Array.isArray(data) ? data.map((d, i) => ({ ...d, id: `d_${nextId}_${i}` })) : { ...data, id: `d_${nextId}` };
            }
            const row = { ...(data as unknown as Row), id: `r_${nextId}` };
            rows.set(keyOf(data), row);
            return { id: row.id };
        },
        async update(_t: string, data: Record<string, unknown>, o: { where: Record<string, unknown> }) {
            assertEngineUpdateDispatch(data, o);
            const found = findRow(o.where);
            if (!found) return { id: null };
            const merged = { ...found.row, ...(data as unknown as Row) };
            rows.delete(found.key);
            rows.set(keyOf(merged), merged);
            return { id: found.row.id };
        },
        async delete(_t: string, o: { where: Record<string, unknown> }) {
            assertEngineDeleteDispatch(o);
            const found = findRow(o.where);
            if (!found) return { deleted: 0 };
            rows.delete(found.key);
            return { deleted: 1 };
        },
        async transaction<T>(cb: (ctx: any, info: { owned: boolean }) => Promise<T>): Promise<T> {
            return cb(undefined, { owned: true });
        },
        registry: {
            registerItem: () => {},
            registerObject: () => {},
            listItems: () => [],
            getItem: () => undefined,
            getObject: (name: string) => opts.objects?.[name],
            getAllObjects: () => Object.values(opts.objects ?? {}),
            // An installed authored base that declares no namespace.
            getPackage: (id: string) => (id === PKG ? { manifest: { id } } : undefined),
            getArtifactItem: () => undefined,
            isPackageDisabled: () => false,
        },
    };
    const protocol = new ObjectStackProtocolImplementation(engine, () => services as Map<string, any>) as any;
    return { protocol, rows, dataInserts };
}

/** A schema-valid object body with `name` and `sku` text fields. */
const object = (name: string) => ({
    name,
    label: 'Seed Key',
    sharingModel: 'private',
    fields: { name: { type: 'text', label: 'name' }, sku: { type: 'text', label: 'sku' } },
});

/** The registered (served) form: the authored fields plus the columns the registry injects. */
const registered = (name: string) => ({
    ...object(name),
    fields: { ...object(name).fields, id: { type: 'text' }, created_at: { type: 'datetime' }, updated_at: { type: 'datetime' } },
});

const OBJECTS = { seedkey_other: registered('seedkey_other') };
const SEED = {
    object: 'seedkey_other',
    mode: 'upsert',
    externalId: 'sku',
    records: [{ name: 'G1', sku: 'g', organization_id: 'org_seedkey' }],
};

/** An advisor for `object`: every input recorded, one advisory per read unless told otherwise. */
function objectAdvisor(advise?: () => Promise<readonly unknown[]>) {
    const inputs: MetadataReadAdvisorInput[] = [];
    const advisor: IMetadataReadAdvisor = {
        types: ['object'],
        advise: async (input) => {
            inputs.push(structuredClone(input));
            return (advise ? advise() : [{ path: 'fields.sku', message: 'An advisory on the object.' }]) as never;
        },
    };
    return { advisor, inputs };
}

/** Save the object and the seed draft, then register `advisor` (if any), then publish: every ask counted is the publish's. */
async function publishSeed(advisor?: IMetadataReadAdvisor) {
    const services = new Map<string, unknown>();
    const session = makeSession(services, { objects: OBJECTS });
    // The object stored at the package, so the served face answers it as an item.
    const objectSaved = await session.protocol.saveMetaItem({ type: 'object', name: 'seedkey_other', item: object('seedkey_other'), packageId: PKG });
    expect(objectSaved.success).toBe(true);
    const saved = await session.protocol.saveMetaItem({ type: 'seed', name: 'r_ok', item: SEED, mode: 'draft', packageId: PKG });
    expect(saved.success).toBe(true);
    if (advisor) services.set(METADATA_READ_ADVISOR_SERVICE, advisor);
    const started = Date.now();
    const res = await session.protocol.publishPackageDrafts({ packageId: PKG });
    return { ...session, res, elapsed: Date.now() - started };
}

/** The parts of a publish answer a reader acts on. */
const verdictOf = (res: any) => ({
    outcome: res.outcome, success: res.success, publishedCount: res.publishedCount,
    published: (res.published ?? []).map((p: any) => `${p.type}/${p.name}`), failed: res.failed ?? [],
});

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { warn.mockRestore(); });

describe('in-process readers of the served by-name read ask the advisor; no write verdict reads it', () => {
    it('a seed publish asks the advisor about its object and answers exactly what it answers without one', async () => {
        const control = await publishSeed();
        expect(control.res, JSON.stringify(control.res.failed)).toMatchObject({ outcome: 'published', publishedCount: 1 });

        const { advisor, inputs } = objectAdvisor();
        const advised = await publishSeed(advisor);

        // Asked, inside the publish: the loader's object lookup is a reader
        // of the served face.
        expect(inputs.length).toBeGreaterThan(0);
        expect(new Set(inputs.map((i) => `${i.type}/${i.name}`))).toEqual(new Set(['object/seedkey_other']));
        // Not read: the verdict and the rows written are the control's.
        expect(verdictOf(advised.res)).toEqual(verdictOf(control.res));
        expect(advised.dataInserts).toEqual(control.dataInserts);
        expect(advised.dataInserts).toEqual(['seedkey_other']);
    });

    it('an advisor that hangs costs the publish one bound for the type, not one per lookup', async () => {
        const { advisor, inputs } = objectAdvisor(() => new Promise(() => {}));
        const advised = await publishSeed(advisor);

        expect(advised.res, JSON.stringify(advised.res.failed)).toMatchObject({ outcome: 'published', publishedCount: 1 });
        expect(advised.dataInserts).toEqual(['seedkey_other']);
        // One ask, timed out inside the publish; the cool-down kept the
        // publish's later lookups from asking again.
        expect(inputs).toHaveLength(1);
        expect(advised.elapsed).toBeGreaterThanOrEqual(READ_ADVISOR_TIMEOUT_MS - 50);
        expect(advised.elapsed).toBeLessThan(2 * READ_ADVISOR_TIMEOUT_MS);
    });
});
