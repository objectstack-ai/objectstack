// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { hashSpec } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { assertEngineDeleteDispatch } from './engine-delete-dispatch.js';
import { assertEngineUpdateDispatch } from './engine-update-dispatch.js';
import { assertEngineFindOnePredicate } from './engine-findone-predicate.js';

/**
 * Repository write-path coverage (post PR-10d.6).
 *
 * `saveMetaItem` unconditionally routes overlay-allowed metadata types
 * through `SysMetadataRepository.put`; the feature flag is gone. These
 * tests stub the engine surface that both the protocol and the repository
 * touch: findOne / find / insert / update / delete on `sys_metadata`,
 * plus a minimal registry (only consulted for `type === 'object'`).
 */

interface Row {
    id: string;
    type: string;
    name: string;
    organization_id: string | null;
    state: string;
    metadata: string;
    checksum?: string;
    version?: number;
    updated_at?: string;
    created_at?: string;
}

/**
 * [#38174] A package-less create is refused (ADR-0070 D1): each view's first
 * save runs in place over a package-less row laid down through the engine (this
 * double's registry knows no objects, so a view named into a package would be
 * judged outside its closure). The seeded body differs from every saved one.
 */
const seedLooseView = (engine: any, name: string) => engine.insert('sys_metadata', {
    type: 'view', name, organization_id: null, package_id: null, state: 'active', version: 1,
    metadata: JSON.stringify({ name, type: 'grid', label: 'Seeded', columns: ['id'], object: 'case', viewKind: 'list' }),
});

function keyOf(w: Record<string, unknown>) {
    return `${w.type}|${w.name}|${w.organization_id ?? '__env__'}`;
}

function makeStubEngine() {
    // ⚠️ Keyed BY TABLE, and that is a correctness property of this harness
    // rather than tidiness. One flat row map answers a read of `sys_metadata`
    // with rows the protocol wrote to `sys_metadata_history` and
    // `sys_metadata_commit`: a DRAFT save appends a history row carrying no
    // `state`, the declared `defaultValue: 'active'` modelled below fills it
    // in, and the draft comes back as an ACTIVE metadata row. Measured in
    // #16223, where one assertion's polarity was the only thing that caught it.
    const tables = new Map<string, Map<string, Row>>();
    const tableOf = (table: string): Map<string, Row> => {
        const existing = tables.get(table);
        if (existing) return existing;
        const created = new Map<string, Row>();
        tables.set(table, created);
        return created;
    };
    /** The store table these tests assert on; the journals get their own. */
    const rows = tableOf('sys_metadata');
    let nextId = 0;
    const findRow = (table: string, w: Record<string, unknown>): { key: string; row: Row } | null => {
        if (w.id !== undefined) {
            for (const [k, r] of tableOf(table)) if (r.id === w.id) return { key: k, row: r };
            return null;
        }
        const k = keyOf(w);
        const r = tableOf(table).get(k);
        return r ? { key: k, row: r } : null;
    };
    const engine: any = {
        async findOne(table: string, opts: { where: Record<string, unknown> }) {
            // [#11957] Pinned to ObjectQL.findOne's OWN #4419 predicate: `findOne`
            // applies limit: 1, so a query naming no record returns an ARBITRARY row
            // and the engine REFUSES it. A double that answers it anyway is how
            // #11767 shipped a bootstrap bypass that was inert on every real
            // deployment while a 641-line unit matrix stayed green.
            assertEngineFindOnePredicate(table, opts);
            return findRow(table, opts.where)?.row ?? null;
        },
        async find(table: string, opts: { where: Record<string, unknown> }) {
            return Array.from(tableOf(table).values()).filter((r) => {
                if (opts.where.type && r.type !== opts.where.type) return false;
                if (opts.where.organization_id !== undefined
                    && r.organization_id !== opts.where.organization_id) return false;
                if (opts.where.state && r.state !== opts.where.state) return false;
                return true;
            });
        },
        async insert(table: string, data: Record<string, unknown>) {
            nextId += 1;
            const row = { id: `r_${nextId}`, ...(data as any) } as Row;
            tableOf(table).set(keyOf(data), row);
            return { id: row.id };
        },
        async update(table: string, data: Record<string, unknown>, opts: { where: Record<string, unknown> }) {
            // [#5480] Pinned to ObjectQL.update's OWN dispatch predicate, the
            // twin of the delete pin below and on the same argument: this file
            // could bind one write verb to the producer and not the other only
            // because `update` had no shared predicate to bind to.
            assertEngineUpdateDispatch(data, opts);
            const found = findRow(table, opts.where);
            if (!found) return { id: null };
            tableOf(table).set(found.key, { ...found.row, ...(data as any) });
            return { id: found.row.id };
        },
        async delete(table: string, opts: { where: Record<string, unknown> }) {
            // [#4550] Pinned to ObjectQL.delete's OWN dispatch predicate. A double
            // looser than the engine it stands in for is how #4434 shipped a REST
            // route that answered 500 to every caller with its suite green.
            assertEngineDeleteDispatch(opts);
            const found = findRow(table, opts.where);
            if (!found) return { deleted: 0 };
            tableOf(table).delete(found.key);
            return { deleted: 1 };
        },
        registry: {
            registerItem: () => {},
            registerObject: () => {},
        },
    };
    return { engine, rows, tableOf };
}

describe('saveMetaItem — repository write path (post PR-10d.6)', () => {
    it('overlay-allowed types take the repository path: checksum + seq are emitted', async () => {
        // PR-10d.6 removed the `useRepositoryWritePath` flag — overlay-allowed
        // types unconditionally route through SysMetadataRepository.put.
        const { engine, rows } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await seedLooseView(engine, 'case_grid');
        const result = await protocol.saveMetaItem({
            type: 'view',
            name: 'case_grid',
            item: { name: 'case_grid', type: 'grid', label: 'Cases', columns: ['id', 'title'], object: 'case', viewKind: 'list' },
        });
        expect(result.success).toBe(true);
        expect((result as any).seq).toBeGreaterThan(0);
        const row = Array.from(rows.values())[0];
        expect(typeof row.checksum).toBe('string');
        expect(row.checksum.startsWith('sha256:')).toBe(true);
    });

    it('repository path writes the checksum and surfaces seq', async () => {
        const { engine, rows } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await seedLooseView(engine, 'case_grid');
        const body = { name: 'case_grid', type: 'grid', label: 'Cases', columns: ['id', 'title'], object: 'case', viewKind: 'list' };
        const result = await protocol.saveMetaItem({
            type: 'view',
            name: 'case_grid',
            item: body,
        });
        expect(result.success).toBe(true);
        expect((result as any).seq).toBe(1);
        const row = Array.from(rows.values())[0];
        expect(row.checksum).toBe(hashSpec(body));
    });

    // [#21470] Every view body below is named for the row it is saved under:
    // a body `name` that is not its row's is refused by the write doors.
    it('repository path increments seq across writes and updates the body', async () => {
        const { engine, rows } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await seedLooseView(engine, 'v');
        const r1 = await protocol.saveMetaItem({
            type: 'view', name: 'v',
            item: { name: 'v', type: 'grid', label: 'A', columns: ['id'], object: 'case', viewKind: 'list' },
        });
        const r2 = await protocol.saveMetaItem({
            type: 'view', name: 'v',
            item: { name: 'v', type: 'grid', label: 'B', columns: ['id'], object: 'case', viewKind: 'list' },
        });
        expect((r1 as any).seq).toBe(1);
        expect((r2 as any).seq).toBe(2);
        const row = Array.from(rows.values())[0];
        expect(JSON.parse(row.metadata).label).toBe('B');
    });

    it('repository path returns 409 on parentVersion mismatch', async () => {
        const { engine } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await seedLooseView(engine, 'v');
        // First write establishes a HEAD.
        await protocol.saveMetaItem({
            type: 'view', name: 'v',
            item: { name: 'v', type: 'grid', label: 'A', columns: ['id'], object: 'case', viewKind: 'list' },
        });
        // Second write with an explicit stale parentVersion → conflict.
        await expect(
            protocol.saveMetaItem({
                type: 'view', name: 'v',
                item: { name: 'v', type: 'grid', label: 'B', columns: ['id'], object: 'case', viewKind: 'list' },
                parentVersion: 'sha256:notTheCurrentHead',
            }),
        ).rejects.toMatchObject({
            code: 'METADATA_CONFLICT',
            status: 409,
        });
    });

    it('repository path no-ops when body is identical (idempotent put)', async () => {
        const { engine, rows } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await seedLooseView(engine, 'v');
        const body = { name: 'v', type: 'grid', label: 'A', columns: ['id'], object: 'case', viewKind: 'list' };
        const r1 = await protocol.saveMetaItem({
            type: 'view', name: 'v', item: body,
        });
        const r2 = await protocol.saveMetaItem({
            type: 'view', name: 'v', item: body,
        });
        // No new seq allocated for an identical body.
        expect((r1 as any).seq).toBe(1);
        expect((r2 as any).seq).toBe(1);
        // Still only one row in the store.
        expect(rows.size).toBe(1);
    });

    it('plural type (e.g. "views") is normalized to singular before the repo gate (rubber-duck #5)', async () => {
        const { engine, rows } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await seedLooseView(engine, 'case_grid');
        // 'views' must succeed — the repo only knows the singular form, so
        // without normalization this would throw 403 not_overridable.
        const result = await protocol.saveMetaItem({
            type: 'views',
            name: 'case_grid',
            item: { name: 'case_grid', type: 'grid', label: 'OK', columns: ['id'], object: 'case', viewKind: 'list' },
        });
        expect(result.success).toBe(true);
        const row = Array.from(rows.values())[0];
        // The stored row keeps the SINGULAR type since the repo writes it.
        expect(row.type).toBe('view');
    });

    it('rejects the layered read envelope as a write body (regression: stub overlay rows)', async () => {
        // A designer surface that lacks a dedicated editor for a type can
        // accidentally PUT the layered GET (`?layers=true`) envelope straight
        // back. That shape — { type, name, code, overlay, overlayScope,
        // effective } — is never a real metadata body, and persisting it
        // produced all-null stub rows that surfaced as metadata diagnostic
        // errors in the admin UI. saveMetaItem must reject it before any write.
        const { engine, rows } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await expect(
            protocol.saveMetaItem({
                type: 'report',
                name: 'accounts_by_industry_type',
                item: {
                    type: 'report',
                    name: 'accounts_by_industry_type',
                    code: null,
                    overlay: null,
                    overlayScope: null,
                    effective: null,
                },
            }),
        ).rejects.toMatchObject({ code: 'INVALID_METADATA', status: 422 });
        // Nothing was persisted.
        expect(rows.size).toBe(0);
    });

    it('on ConflictError the overlay row body is unchanged (rubber-duck #3 invariant)', async () => {
        const { engine, rows } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await seedLooseView(engine, 'cases');

        // Establish a HEAD overlay.
        await protocol.saveMetaItem({
            type: 'view',
            name: 'cases',
            item: { name: 'cases', type: 'grid', label: 'Original', columns: ['id'], object: 'case', viewKind: 'list' },
        });
        const beforeBody = (Array.from(rows.values())[0] as any).metadata;

        // Stale parentVersion → 409. The stored body must not change.
        await expect(
            protocol.saveMetaItem({
                type: 'view',
                name: 'cases',
                item: { name: 'cases', type: 'grid', label: 'Mutated (should not land)', columns: ['id'], object: 'case', viewKind: 'list' },
                parentVersion: 'sha256:stale',
            }),
        ).rejects.toMatchObject({ code: 'METADATA_CONFLICT', status: 409 });

        const afterBody = (Array.from(rows.values())[0] as any).metadata;
        expect(afterBody).toBe(beforeBody);
    });

    // ── runtime-only writes must not be stamped into a code package ──────
    // Regression: a custom object authored in Studio while a CODE package was
    // selected in the dropdown (`?package=`) was persisted with
    // `package_id = <code package>`, then read back as "code-provided" and
    // locked read-only after publish. saveMetaItem now coerces such a
    // runtime-only write to an org-owned overlay (`package_id = null`).
    //
    // We spy on the `sys_metadata` insert rather than reading back the stub
    // row map (whose key ignores the table, so lineage/history inserts can
    // collide with — and clobber — the parent row's `package_id`).
    function spyInserts(engine: any): Array<Record<string, unknown>> {
        const captured: Array<Record<string, unknown>> = [];
        const orig = engine.insert.bind(engine);
        engine.insert = async (t: string, data: Record<string, unknown>, opts?: unknown) => {
            if (t === 'sys_metadata') captured.push(data);
            return orig(t, data, opts);
        };
        return captured;
    }

    it('runtime-only create into a LOADED code package is rejected (writable_package_required)', async () => {
        // ADR-0070 D1: a brand-new object authored while a loaded code package
        // is selected must NOT be silently coerced to a package-less orphan
        // (the old #2252 behaviour) — it is rejected so the authoring surface
        // redirects the user to pick or create a writable base first.
        const { engine } = makeStubEngine();
        engine.manifests = new Map([['app.objectstack.hotcrm', { id: 'app.objectstack.hotcrm' }]]);
        const inserts = spyInserts(engine);
        const protocol = new ObjectStackProtocolImplementation(engine);
        await expect(
            protocol.saveMetaItem({
                type: 'object',
                name: 'maint_asset',
                packageId: 'app.objectstack.hotcrm', // Studio had a code package selected
                mode: 'draft',
                item: { name: 'maint_asset', label: 'Asset', fields: { name: { type: 'text', label: 'Name' } } },
            }),
        ).rejects.toMatchObject({ code: 'WRITABLE_PACKAGE_REQUIRED', status: 422 });
        // The orphan is never created — nothing was persisted.
        expect(inserts.find((d) => d.type === 'object' && d.name === 'maint_asset')).toBeUndefined();
    });

    it('runtime-only create into a system-scoped installed package is rejected', async () => {
        // ADR-0070 D2: read-only is also detected via manifest scope — an
        // installed/platform package (scope system|cloud) that is NOT in the
        // engine manifest map is still not a writable base.
        const { engine } = makeStubEngine();
        engine.registry.getPackage = (id: string) =>
            id === 'platform.core' ? { manifest: { id, scope: 'system' } } : undefined;
        const inserts = spyInserts(engine);
        const protocol = new ObjectStackProtocolImplementation(engine);
        await expect(
            protocol.saveMetaItem({
                type: 'object',
                name: 'maint_asset',
                packageId: 'platform.core',
                mode: 'draft',
                item: { name: 'maint_asset', label: 'Asset', fields: { name: { type: 'text', label: 'Name' } } },
            }),
        ).rejects.toMatchObject({ code: 'WRITABLE_PACKAGE_REQUIRED', status: 422 });
        expect(inserts.find((d) => d.type === 'object' && d.name === 'maint_asset')).toBeUndefined();
    });

    it('runtime-only create into a NON-loaded package keeps its binding (ADR-0048 #1824 authoring scope)', async () => {
        // A package *authoring workspace* is a bare id with no booted manifest
        // and no registered metadata. Per-package authoring scope must survive,
        // so the guard must leave such a binding intact.
        const { engine } = makeStubEngine();
        // No manifests map / empty → isLoadedPackage('com.acme.beta') is false.
        // [#26708] …but the workspace IS installed, as `POST /packages` installs
        // an authored base: a save naming a package no installed package has is
        // refused before it is written.
        engine.registry.getPackage = (id: string) => (id === 'com.acme.beta' ? { manifest: { id } } : undefined);
        const inserts = spyInserts(engine);
        const protocol = new ObjectStackProtocolImplementation(engine);
        // [#6190] Env-wide — the org was scenery; this case is about the
        // PACKAGE binding surviving a runtime-only create.
        await protocol.saveMetaItem({
            type: 'object',
            name: 'maint_ticket',
            packageId: 'com.acme.beta',
            mode: 'draft',
            item: { name: 'maint_ticket', label: 'Ticket', fields: { name: { type: 'text', label: 'Name' } } },
        });
        const create = inserts.find((d) => d.type === 'object' && d.name === 'maint_ticket');
        expect(create).toBeTruthy();
        expect(create!.package_id).toBe('com.acme.beta');
    });

    it('override-artifact write keeps its package binding (guard only touches runtime-only creates)', async () => {
        // An org overlay OF a packaged item (intent = 'override-artifact') must
        // stay bound to that package even though the package is loaded. Make the
        // packaged view artifact-backed so the write is an override, not a fresh
        // create. (Objects are not override-allowed, so the control uses a view.)
        const { engine } = makeStubEngine();
        engine.manifests = new Map([['app.objectstack.hotcrm', { id: 'app.objectstack.hotcrm' }]]);
        // [#26708] A loaded package is installed in the registry too, as
        // `registerApp` installs it.
        engine.registry.getPackage = (id: string) =>
            (id === 'app.objectstack.hotcrm' ? { manifest: { id } } : undefined);
        engine.registry.getArtifactItem = (type: string, name: string) =>
            type === 'view' && name === 'case_grid'
                ? { _packageId: 'app.objectstack.hotcrm', name, type: 'grid' }
                : undefined;
        const inserts = spyInserts(engine);
        const protocol = new ObjectStackProtocolImplementation(engine);
        await protocol.saveMetaItem({
            type: 'view',
            name: 'case_grid',
            packageId: 'app.objectstack.hotcrm',
            mode: 'draft',
            item: { name: 'case_grid', type: 'grid', label: 'Cases (org overlay)', columns: ['id', 'title'], object: 'case', viewKind: 'list' },
        });
        const create = inserts.find((d) => d.type === 'view' && d.name === 'case_grid');
        expect(create).toBeTruthy();
        expect(create!.package_id).toBe('app.objectstack.hotcrm');
    });
});

// -----------------------------------------------------------------------------
// #16225 — the stub answers the table it was asked about, and only that one
// -----------------------------------------------------------------------------
//
// The objectql half of the pin that makes the table-keying above a MEASUREMENT
// and not a rename: every other test in this file passes identically with the
// maps merged back into one, because none of them reads `sys_metadata` as a
// table. One `saveMetaItem` writes `sys_metadata`, `sys_metadata_history` and
// `sys_metadata_audit`, all three addressed to the same `(type, name)`, and the
// two journal rows carry no `state` of their own — so a flat map serves them
// back to a `sys_metadata` read as rows of the store (#16223).
describe('#16225 a `sys_metadata` read is not answered from the journal tables', () => {
    it('serves the store row only, never the history/audit rows the same save wrote', async () => {
        const { engine, tableOf } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        await seedLooseView(engine, 'case_grid');

        const result = await protocol.saveMetaItem({
            type: 'view',
            name: 'case_grid',
            item: {
                name: 'case_grid', type: 'grid', label: 'Cases',
                columns: ['id', 'title'], object: 'case', viewKind: 'list',
            },
        });
        expect(result.success).toBe(true);

        const journal = [
            ...tableOf('sys_metadata_history').values(),
            ...tableOf('sys_metadata_commit').values(),
            ...tableOf('sys_metadata_audit').values(),
        ] as Partial<Row>[];

        // The firing control. Without it a green here would be consistent with
        // this save having stopped writing the journals altogether, which
        // measures nothing about which table answered the read below.
        expect(
            journal.length,
            'the firing control: one save must WRITE the journal tables, or the read below '
            + 'proves nothing about which table answered it',
        ).toBeGreaterThan(0);

        // ── The pin ──────────────────────────────────────────────────────
        // Asserted on STORE-ONLY columns rather than on the row count. A
        // journal row is addressed to the same `(type, name)`
        // as the store row, which is this file's whole `keyOf`, so under a
        // merged map the audit row simply OVERWRITES the store row and a
        // count- or name-based assertion still reads one row called
        // `case_grid`. `checksum` and `state` are written by the store leg
        // alone; a journal row carries neither.
        const stored = await engine.find('sys_metadata', {
            where: { type: 'view' },
        });
        expect(
            stored.map((r: Row) => r.name),
            'a `sys_metadata` read must answer with the store row and nothing else',
        ).toEqual(['case_grid']);
        expect(
            stored.map((r: Row) => [typeof r.checksum, r.state]),
            'and the row it answers with must be a STORE row, not a journal row wearing '
            + 'the same `(type, name)`',
        ).toEqual([['string', 'active']]);
    });
});
