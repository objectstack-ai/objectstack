// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A datasource save that changes `driver` does not carry a withheld credential
 * from the stored driver's `config` onto the new driver's.
 *
 * The kernel save's credential carry-forward re-grafts a stored value wherever
 * the incoming body sends back what a read served. A `datasource` read
 * withholds `config.password` (and the other credential positions of the
 * STORED driver), so an edit that re-points the datasource at another driver
 * and leaves the withheld position as served used to have the old driver's
 * credential stored on the new driver's config — while the Setup door, whose
 * own restore skips a driver change, built the pool without it. The row at
 * rest and the live pool disagreed, and the next restart connected the new
 * driver with a credential meant for the old one.
 *
 * Pinned on `saveMetaItem`, the one save the `/meta` doors and the Setup
 * datasource door store through, reading the row AT REST (never the answer):
 *
 *  - a driver change drops every withheld position of the stored config and
 *    names each on the answer (`withheld-key-dropped`), so the row and a pool
 *    built from the author's body agree;
 *  - an unchanged driver still keeps its stored credential (the GET → edit →
 *    PUT round trip), and a legacy alias spelling of the same driver counts as
 *    unchanged.
 *
 * Harness: the real write path over a stub engine, the shape of
 * `protocol.datasource-credentials-ref-own-reference.test.ts`; the legacy row
 * holding an inline credential is seeded directly, since no authoring door
 * accepts one any more.
 */
import { describe, expect, it } from 'vitest';
// The producer's own dispatch decisions, so the stub cannot accept a call ObjectQL refuses.
import { assertEngineFindOnePredicate, assertEngineUpdateDispatch, hashSpec } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from './protocol.js';
// Pays these dist-resolved deps' first load at collection, never inside a clocked case.
import '@objectstack/lint';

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

const whereValueMatches = (actual: unknown, want: unknown): boolean =>
    want !== null && typeof want === 'object' && Array.isArray((want as { $in?: unknown }).$in)
        ? (want as { $in: unknown[] }).$in.includes(actual)
        : actual === want;

const matches = (r: Row, where: Record<string, unknown>): boolean =>
    Object.entries(where).every(([k, v]) => v === undefined || whereValueMatches((r as any)[k], v));

const keyOf = (w: Record<string, unknown>) =>
    `${w.type}|${w.name}|${w.organization_id ?? '__env__'}|${w.state ?? 'active'}|${w.package_id ?? '__nopkg__'}`;

/** A stub engine over one `sys_metadata` map. */
function makeStubEngine() {
    const rows = new Map<string, Row>();
    let nextId = 0;
    const findRow = (w: Record<string, unknown>) => {
        for (const [k, r] of rows) if (matches(r, w)) return { key: k, row: r };
        return null;
    };
    const engine: any = {
        async findOne(table: string, opts: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(table, opts);
            return findRow(opts.where)?.row ?? null;
        },
        async find(_table: string, opts: { where: Record<string, unknown>; limit?: number }) {
            const hits = Array.from(rows.values()).filter((r) => matches(r, opts.where));
            return typeof opts?.limit === 'number' ? hits.slice(0, opts.limit) : hits;
        },
        async insert(table: string, data: Record<string, unknown>) {
            if (table !== 'sys_metadata') return { id: 'side_table' };
            const row = { id: `r_${++nextId}`, ...(data as any) } as Row;
            rows.set(keyOf(data), row);
            return { id: row.id };
        },
        async update(table: string, data: Record<string, unknown>, opts: { where: Record<string, unknown> }) {
            assertEngineUpdateDispatch(data, opts);
            if (table !== 'sys_metadata') return { id: null };
            const found = findRow(opts.where);
            if (!found) return { id: null };
            const merged = { ...found.row, ...(data as any) };
            rows.delete(found.key);
            rows.set(keyOf(merged), merged);
            return { id: found.row.id };
        },
        async transaction<T>(cb: (ctx: any, info: { owned: boolean }) => Promise<T>): Promise<T> {
            return cb(undefined, { owned: true });
        },
        async syncObjectSchema() { /* no DDL in this stub */ },
        registry: {
            listItems: () => [],
            isPackageDisabled: () => false,
            getItem: () => undefined,
            registerItem: () => {},
            registerObject: () => {},
        },
    };
    return { engine, rows };
}

/** The legacy credential the stored postgres row holds inline, written before the write door closed on it. */
const PG_SECRET = 'pg-inline-secret-39737';

/** A legacy `postgres` row holding an inline `config.password`. */
function seed(rows: Map<string, Row>, name: string, config: Record<string, unknown>, driver = 'postgres') {
    const where = { type: 'datasource', name, organization_id: null, package_id: null, state: 'active' };
    const body = { name, label: name, driver, config };
    rows.set(keyOf(where), {
        id: `r_seed_${name}`,
        ...where,
        metadata: JSON.stringify(body),
        checksum: hashSpec(body),
        version: 1,
    });
}

function session(config: Record<string, unknown> = { host: 'db.internal', database: 'ledger', username: 'app', password: PG_SECRET }) {
    const stub = makeStubEngine();
    seed(stub.rows, 'ledger', config);
    return { ...stub, protocol: new ObjectStackProtocolImplementation(stub.engine) };
}

/** The body the row holds AT REST — never the save's answer, never a served read. */
const atRest = (rows: Map<string, Row>, name = 'ledger') => {
    const row = Array.from(rows.values()).find((r) => r.type === 'datasource' && r.name === name && r.state === 'active');
    return row ? JSON.parse(row.metadata) : undefined;
};

/** What a read serves for `ledger`: the starting point of every edit below. */
async function served(s: ReturnType<typeof session>): Promise<Record<string, any>> {
    return (await s.protocol.getMetaItem({ type: 'datasource', name: 'ledger' })).item as Record<string, any>;
}

describe('[#39737] the kernel save carries a withheld datasource credential only while the driver is unchanged', () => {
    it('a read withholds the stored credential (the premise every case below edits from)', async () => {
        const s = session();
        const item = await served(s);
        expect(item.config).toEqual({ host: 'db.internal', database: 'ledger', username: 'app' });
        expect(atRest(s.rows).config.password).toBe(PG_SECRET);
    });

    it('a driver change stores no credential of the old driver, and names the dropped position on the answer', async () => {
        const s = session();
        const item = await served(s);
        const res: any = await s.protocol.saveMetaItem({ type: 'datasource', name: 'ledger', item: { ...item, driver: 'mysql' } });

        const stored = atRest(s.rows);
        expect(stored.driver).toBe('mysql');
        // The body the author sent, which is what a pool is built from.
        expect(stored.config).toEqual({ host: 'db.internal', database: 'ledger', username: 'app' });
        expect(JSON.stringify(stored)).not.toContain(PG_SECRET);
        expect(res.advisories?.map((a: any) => [a.rule, a.path])).toEqual([['withheld-key-dropped', 'datasources[0].config.password']]);
    });

    it('a driver change drops a URL-embedded password too, keeping the URL the author sent', async () => {
        const s = session({ url: `postgres://app:${PG_SECRET}@db.internal/ledger` });
        const item = await served(s);
        expect(item.config).toEqual({ url: 'postgres://app@db.internal/ledger' });
        await s.protocol.saveMetaItem({
            type: 'datasource', name: 'ledger', item: { ...item, driver: 'mysql', config: { url: 'mysql://app@db.internal/ledger' } },
        });
        expect(atRest(s.rows).config).toEqual({ url: 'mysql://app@db.internal/ledger' });
    });

    // The served URL echo is not the author's word: a URL whose credential the
    // read stripped in place is served as a PRESENT value, and sending it back
    // unchanged drops the stored password exactly as omitting `password` does.
    it('a driver change that sends the served URL back as-is drops its embedded password and names the drop', async () => {
        const s = session({ url: `postgres://app:${PG_SECRET}@db.internal/ledger` });
        const item = await served(s);
        const res: any = await s.protocol.saveMetaItem({ type: 'datasource', name: 'ledger', item: { ...item, driver: 'mysql' } });

        const stored = atRest(s.rows);
        expect(stored.driver).toBe('mysql');
        expect(stored.config).toEqual({ url: 'postgres://app@db.internal/ledger' });
        expect(JSON.stringify(stored)).not.toContain(PG_SECRET);
        expect(res.advisories?.map((a: any) => [a.rule, a.path])).toEqual([['withheld-key-dropped', 'datasources[0].config.url']]);
    });

    it('a driver change that sends a served URL back as-is drops a credential query parameter and names the drop', async () => {
        const s = session({ url: `postgres://db.internal/ledger?user=app&password=${PG_SECRET}` });
        const item = await served(s);
        expect(JSON.stringify(item)).not.toContain(PG_SECRET);
        const res: any = await s.protocol.saveMetaItem({ type: 'datasource', name: 'ledger', item: { ...item, driver: 'mysql' } });

        const stored = atRest(s.rows);
        expect(stored.config).toEqual(item.config);
        expect(JSON.stringify(stored)).not.toContain(PG_SECRET);
        expect(res.advisories?.map((a: any) => [a.rule, a.path])).toEqual([['withheld-key-dropped', 'datasources[0].config.url']]);
    });

    it('a driver change with a URL the author rewrote names no drop: the new URL is their word', async () => {
        const s = session({ url: `postgres://app:${PG_SECRET}@db.internal/ledger` });
        const item = await served(s);
        const res: any = await s.protocol.saveMetaItem({
            type: 'datasource', name: 'ledger', item: { ...item, driver: 'mysql', config: { url: 'mysql://app@db.internal/ledger' } },
        });
        expect(atRest(s.rows).config).toEqual({ url: 'mysql://app@db.internal/ledger' });
        expect(res).not.toHaveProperty('advisories');
    });

    it('an unchanged driver keeps the stored credential on an edit of the served form', async () => {
        const s = session();
        const item = await served(s);
        const res: any = await s.protocol.saveMetaItem({ type: 'datasource', name: 'ledger', item: { ...item, label: 'Ledger (edited)' } });

        const stored = atRest(s.rows);
        expect(stored.label).toBe('Ledger (edited)');
        expect(stored.config.password).toBe(PG_SECRET);
        expect(res).not.toHaveProperty('advisories');
    });

    it('a legacy alias spelling of the same driver is no driver change', async () => {
        const s = session();
        const item = await served(s);
        await s.protocol.saveMetaItem({ type: 'datasource', name: 'ledger', item: { ...item, driver: 'postgresql' } });
        expect(atRest(s.rows).config.password).toBe(PG_SECRET);
    });
});
