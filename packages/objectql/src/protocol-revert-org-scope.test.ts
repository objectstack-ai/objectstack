// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #7559 — the revert path's history lookup must ask under the key the history
 * WRITER used, against a REAL {@link ObjectQL} engine and the REAL
 * {@link SysMetadataRepository} behind the protocol.
 *
 * ## Why a real engine, and why the whole publish→revert round trip
 *
 * The existing ADR-0067 suites (`protocol-commit-history.test.ts`) stub
 * `repo.restoreVersion` outright, so they pin the revert PLAN — created →
 * soft-remove, edited → restoreVersion(prevVersion) — and are structurally
 * unable to see whether the number in that plan resolves to a row. #7559 lived
 * exactly in that gap: the plan was right and the lookup missed.
 *
 * ## The measurement this file pins (both sides of the same row)
 *
 * Drive a package publish twice with an active organization, over drafts
 * authored env-wide (what Studio / AI authoring writes, and what
 * `SysMetadataRepository.listDrafts`'s `$or` deliberately surfaces to a
 * non-null-org caller):
 *
 * | | writer | reader (before the fix) |
 * |---|---|---|
 * | version base | `sys_metadata_history.version`, the per-(org,type,name) lineage counter — drafts consume numbers too, so publish #1 is v2 and publish #2 is v4, and the commit records `prevVersion: 2` | asks for version `2` — AGREES |
 * | `package_id` | the package the item is saved in ([#43742]; a view's version recorded none before) | not filtered — AGREES (so NOT the #6215 scoping) |
 * | `organization_id` | `NULL` — publish routes each draft to the draft's OWN scope (#3115) | the REQUEST's active org — **DISAGREES** |
 *
 * so the revert answered `VERSION_NOT_FOUND: No history row at version 2` over
 * a row the history endpoint lists. `organization_id` is the disagreeing key,
 * alone; the other two agree, which is what makes this a distinct defect rather
 * than a regression of #6215 (that one fails LATER, at `restoreVersion`'s
 * `put()` parent lookup, with a 409).
 *
 * ## What each test is for
 *
 * The POSITIVE identity is pinned first and asserts the restored BODY, not just
 * the absence of an error: a revert that "succeeds" while restoring the wrong
 * version is the failure this card is one step away from. The refusal case then
 * asserts `code` AND `status` (ADR-0112) — a bare `rejects.toThrow()` is green
 * against an implementation that throws a naked `Error`, so it proves nothing
 * about the envelope.
 *
 * [ADR-0131 D6] Every protocol write is now environment-wide and an
 * organization-scoped write request is refused (403 NOT_OVERRIDABLE), so the
 * round trip below is driven with no organization on the write verbs; the
 * writer/reader key agreement it pins is the env-wide one.
 */

// Pays the lint root's first load at collection, never inside a clocked case.
import './__fixtures__/lint-root-preload.testkit.js';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import type { ServiceObject } from '@objectstack/spec/data';
import { ObjectQL } from './engine.js';

// `extra` is narrowed to the two keys these fixtures actually set. Typed as
// `Record<string, unknown>` the spread adds an index signature to every field,
// which makes the whole object unassignable to `ServiceObject` (TS2345) —
// invisible to the package's own `typecheck` script, which excludes tests, and
// a raw error to the shrink-only type-check-coverage ratchet, which does not.
const txt = (name: string, extra: { primaryKey?: boolean; maxLength?: number; required?: boolean } = {}) =>
    ({ name, label: name, type: 'text' as const, ...extra });
const num = (name: string) => ({ name, label: name, type: 'number' as const });
const dt = (name: string) => ({ name, label: name, type: 'datetime' as const });
// `textarea`, not `longtext`: the latter is not in the FieldType union at all
// (`packages/spec/src/data/field.zod.ts`). Several older fixtures in this
// package spell it `longtext` and it type-errors there too — part of what the
// TEST_DEBT ledger is counting.
const long = (name: string) => ({ name, label: name, type: 'textarea' as const });

const sysMetadataObject: ServiceObject = {
    name: 'sys_metadata', label: 'System Metadata',
    fields: {
        id: txt('id', { primaryKey: true }),
        type: txt('type', { required: true }), name: txt('name', { required: true }),
        organization_id: txt('organization_id'), package_id: txt('package_id'),
        metadata: long('metadata'), checksum: txt('checksum', { maxLength: 71 }),
        state: txt('state'), version: num('version'),
        created_at: dt('created_at'), updated_at: dt('updated_at'),
        created_by: txt('created_by'), updated_by: txt('updated_by'),
        // [#24395] The draft row's per-key provenance, written by every draft save.
        draft_changes: long('draft_changes'),
    },
};

const sysMetadataHistoryObject: ServiceObject = {
    name: 'sys_metadata_history', label: 'Metadata History',
    fields: {
        id: txt('id', { primaryKey: true }), event_seq: num('event_seq'),
        type: txt('type', { required: true }), name: txt('name', { required: true }),
        version: num('version'), operation_type: txt('operation_type'),
        metadata: long('metadata'), checksum: txt('checksum', { maxLength: 71 }),
        previous_checksum: txt('previous_checksum', { maxLength: 71 }),
        change_note: long('change_note'), source: txt('source'),
        organization_id: txt('organization_id'), package_id: txt('package_id'), recorded_by: txt('recorded_by'),
        recorded_at: dt('recorded_at'),
    },
};

const sysMetadataCommitObject: ServiceObject = {
    name: 'sys_metadata_commit', label: 'Metadata Commit',
    fields: {
        id: txt('id', { primaryKey: true }), package_id: txt('package_id'),
        operation: txt('operation'), message: long('message'), actor: txt('actor'),
        ai_model: txt('ai_model'), parent_commit_id: txt('parent_commit_id'),
        event_seq_start: num('event_seq_start'), event_seq_end: num('event_seq_end'),
        items: long('items'), item_count: num('item_count'),
        organization_id: txt('organization_id'), created_at: dt('created_at'),
    },
};

/**
 * Minimal driver; equality-only WHERE.
 *
 * `$and` / `$or` are conjoined WITH their sibling keys, which is the one thing
 * this stub may NOT get wrong here: `listDrafts` sends
 * `{ state:'draft', package_id, $or:[{organization_id:ORG},{organization_id:null}] }`,
 * and the short-circuiting shape some older stubs in this package use
 * (`if ($or) return $or.some(...)`) drops the `state` and `package_id` filters
 * and hands back rows no real driver would — which silently turns this whole
 * scenario into a different one.
 */
function makeStubDriver() {
    const stores = new Map<string, Map<string, Record<string, unknown>>>();
    const storeFor = (o: string) => {
        let s = stores.get(o);
        if (!s) { s = new Map(); stores.set(o, s); }
        return s;
    };
    let nextId = 0;

    const matchesWhere = (row: Record<string, unknown>, where: any): boolean => {
        if (!where || typeof where !== 'object') return true;
        for (const [k, v] of Object.entries(where)) {
            if (k === '$and') {
                if (!(v as any[]).every((w) => matchesWhere(row, w))) return false;
                continue;
            }
            if (k === '$or') {
                if (!(v as any[]).some((w) => matchesWhere(row, w))) return false;
                continue;
            }
            if (k.startsWith('$')) continue;
            const expected = (v && typeof v === 'object' && '$eq' in (v as any)) ? (v as any).$eq : v;
            const a = row[k] === undefined ? null : row[k];
            const b = expected === undefined ? null : expected;
            if (a !== b) return false;
        }
        return true;
    };

    const driver: any = {
        name: 'memory', version: '0.0.0', supports: {} as any,
        async connect() {}, async disconnect() {}, async checkHealth() { return true; },
        async execute() { return null; },
        async find(o: string, ast: any) {
            return Array.from(storeFor(o).values()).filter((r) => matchesWhere(r, ast?.where));
        },
        async findOne(o: string, ast: any) {
            for (const r of storeFor(o).values()) if (matchesWhere(r, ast?.where)) return r;
            return null;
        },
        async create(o: string, data: Record<string, unknown>) {
            nextId += 1;
            const id = (data.id as string) ?? `r_${nextId}`;
            const row = { ...data, id };
            storeFor(o).set(id, row);
            return row;
        },
        async update(o: string, id: string, data: Record<string, unknown>) {
            const s = storeFor(o);
            const cur = s.get(id);
            if (!cur) throw new Error(`not found: ${o}/${id}`);
            const u = { ...cur, ...data, id };
            s.set(id, u);
            return u;
        },
        async upsert(o: string, data: Record<string, unknown>) {
            const id = data.id as string | undefined;
            if (id && storeFor(o).has(id)) return this.update(o, id, data);
            return this.create(o, data);
        },
        async delete(o: string, id: string) { return storeFor(o).delete(id); },
        async count(o: string, ast: any) { return (await this.find(o, ast)).length; },
        async bulkCreate(o: string, rows: Record<string, unknown>[]) {
            return Promise.all(rows.map((r) => this.create(o, r)));
        },
        async bulkUpdate() { return []; }, async bulkDelete() {},
        async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
        async commit() {}, async rollback() {},
    };
    return { driver };
}

const PKG = 'app.revertscope';
// [#24668] Bound to `sys_metadata`, an object this harness registers: the overlay save door refuses a list view bound to an object that exists nowhere (it read `case`).
const viewBody = (label: string) => ({ name: 'cases', type: 'grid', label, columns: ['id'], object: 'sys_metadata', viewKind: 'list' }); // [#7741] the inline arm requires the object binding pair

describe('#7559 — the revert reads the history row under the key the writer stored it with', () => {
    let engine: ObjectQL;
    let protocol: ObjectStackProtocolImplementation;

    beforeEach(async () => {
        engine = new ObjectQL();
        const { driver } = makeStubDriver();
        engine.registerDriver(driver, true);
        await engine.init();
        // `packageId` is REQUIRED by `registerObject(schema, packageId, …)`.
        // Omitting it compiles under the package's own `typecheck` script (which
        // excludes `*.test.ts`) but is a raw TS2554 to the type-check-coverage
        // ratchet, which measures `tsc --noEmit` with the tests put back —
        // TEST_DEBT is shrink-only, so a new test file has to add zero.
        engine.registry.registerObject(sysMetadataObject, 'test');
        engine.registry.registerObject(sysMetadataHistoryObject, 'test');
        engine.registry.registerObject(sysMetadataCommitObject, 'test');
        // [#26708] The package the drafts name is installed, as an authored base
        // that binds the `test` objects its grid reads: a save naming a package
        // no installed package has is refused, and an installed package's write
        // is judged against its declared closure.
        engine.registry.installPackage({ id: PKG, name: PKG, version: '1.0.0', dependencies: { test: '*' } } as any, 'authored');
        protocol = new ObjectStackProtocolImplementation(engine);
        (protocol as any).ensureOverlayIndex = async () => {};
    });

    /** The active row's stored body, read straight out of the table. */
    const activeBody = async (orgId: string | null) => {
        const row = (await engine.findOne('sys_metadata', {
            where: { organization_id: orgId, type: 'view', name: 'cases', state: 'active' },
        })) as any;
        return row ? JSON.parse(row.metadata) : null;
    };

    /**
     * The card's reproduction: two publishes of an env-wide draft. [ADR-0131 D6]
     * The publish carries no organization any more (an org-scoped one is refused).
     */
    const publishTwiceEnvWideAsOrg = async () => {
        await protocol.saveMetaItem({
            type: 'view', name: 'cases', item: viewBody('A'), packageId: PKG, mode: 'draft',
        });
        await protocol.publishPackageDrafts({
            packageId: PKG, message: 'publish 1',
        });
        await protocol.saveMetaItem({
            type: 'view', name: 'cases', item: viewBody('B'), packageId: PKG, mode: 'draft',
        });
        const p2 = await protocol.publishPackageDrafts({
            packageId: PKG, message: 'publish 2',
        });
        return p2;
    };

    // ── POSITIVE IDENTITY FIRST ──────────────────────────────────────────
    // Pinned before any refusal so this suite cannot pass by refusing
    // everything, and asserting the restored BODY so it cannot pass by
    // reverting to the wrong version.

    it('revertCommit restores the pre-commit BODY for an env-wide item', async () => {
        const p2 = await publishTwiceEnvWideAsOrg();
        expect(p2.success).toBe(true);
        expect(p2.commitId).toBeTruthy();
        // Live state is publish #2's body before the revert.
        expect(await activeBody(null)).toMatchObject({ label: 'B' });

        const res = await protocol.revertCommit({
            commitId: p2.commitId!,
        });

        expect(res.failed).toEqual([]);
        expect(res.success).toBe(true);
        expect(res.reverted).toEqual([{ type: 'view', name: 'cases', action: 'restored' }]);
        // The identity that matters: publish #1's body is live again, in the
        // env-wide scope it was published into.
        expect(await activeBody(null)).toMatchObject({ label: 'A' });
    });

    it('the writer and the reader address the SAME row — history is env-wide, and the commit asks for a version that is in it', async () => {
        const p2 = await publishTwiceEnvWideAsOrg();

        // WRITER: every history row landed env-wide, and the lineage counter
        // numbers drafts too, so the pre-commit publish is version 2.
        const hist = (await engine.find('sys_metadata_history', { where: {} })) as any[];
        expect(hist.map((r) => ({ v: r.version, org: r.organization_id ?? null }))).toEqual([
            { v: 1, org: null }, { v: 2, org: null }, { v: 3, org: null }, { v: 4, org: null },
        ]);

        // READER: the commit's revert plan asks for exactly that version.
        const commits = await protocol.listCommits({ packageId: PKG });
        const target = commits.find((c) => c.id === p2.commitId)!;
        expect(target.items).toEqual([
            { type: 'view', name: 'cases', existedBefore: true, prevVersion: 2, writtenVersion: 4 },
        ]);

        // …and #6215's `package_id` scoping is NOT what is in play here:
        // every version records the package the commit is of (#43742).
        expect(hist.map((r) => r.package_id)).toEqual([PKG, PKG, PKG, PKG]);
    });

    it('rollbackMetaItem — the sibling item-level revert — restores the same env-wide item', async () => {
        await publishTwiceEnvWideAsOrg();
        expect(await activeBody(null)).toMatchObject({ label: 'B' });

        const res = await protocol.rollbackMetaItem({
            type: 'view', name: 'cases', toVersion: 2,
        });

        expect(res.success).toBe(true);
        expect(res.restoredFromVersion).toBe(2);
        expect(await activeBody(null)).toMatchObject({ label: 'A' });
    });

    // ── REFUSALS — `code` AND `status`, never a bare throw ────────────────

    it('a version that genuinely has no history row is still refused, with the ADR-0112 envelope', async () => {
        // The fix widens WHERE the lookup looks; it must not make a real miss
        // resolve to something. Version 99 exists in no scope.
        await publishTwiceEnvWideAsOrg();

        await expect(
            protocol.rollbackMetaItem({
                type: 'view', name: 'cases', toVersion: 99,
            }),
        ).rejects.toMatchObject({ code: 'VERSION_NOT_FOUND', status: 404 });
    });

    it('revertCommit reports a genuinely missing version per item, carrying the code', async () => {
        await publishTwiceEnvWideAsOrg();
        // Hand-write a commit whose plan points at a version nobody ever wrote.
        await engine.insert('sys_metadata_commit', {
            id: 'cmt_bogus', package_id: PKG, operation: 'apply',
            organization_id: null, item_count: 1,
            items: JSON.stringify([
                { type: 'view', name: 'cases', existedBefore: true, prevVersion: 99 },
            ]),
            created_at: '2026-08-11T00:00:00.000Z',
        });

        const res = await protocol.revertCommit({ commitId: 'cmt_bogus', laterEdits: 'replace' });

        expect(res.success).toBe(false);
        expect(res.failedCount).toBe(1);
        expect(res.failed[0]).toMatchObject({
            type: 'view', name: 'cases', code: 'VERSION_NOT_FOUND',
        });
    });

    it('an unknown commit id is refused with COMMIT_NOT_FOUND / 404', async () => {
        await expect(
            protocol.revertCommit({ commitId: 'cmt_nope' }),
        ).rejects.toMatchObject({ code: 'COMMIT_NOT_FOUND', status: 404 });
    });
});

/**
 * One revert takes back a whole commit whose items name each other. A restored
 * view is judged against the object as it stands at that moment, so the view
 * that names a dropped field again was refused `list-view-field-unknown` while
 * the object was still to be walked: the answer was `success: false` with the
 * object back and the view not, and the same revert sent again completed.
 */
describe('a revert restores an object and the views that name its fields in one call', () => {
    let engine: ObjectQL;
    let protocol: ObjectStackProtocolImplementation;
    const P = 'app.fieldback';

    const object = (...fields: string[]) => ({
        name: 'fieldback_request', label: 'Request', sharingModel: 'public_read_write',
        fields: Object.fromEntries(['title', ...fields].map((f) => [f, { type: 'text', label: f }])),
    });
    const view = (label: string, ...columns: string[]) => ({
        name: 'requests', type: 'grid', label, object: 'fieldback_request', viewKind: 'list', columns: ['title', ...columns],
    });
    const publish = async (items: Array<[type: string, name: string, item: unknown]>): Promise<string> => {
        for (const [type, name, item] of items) {
            // `force`: the draft that drops a field is a destructive change the author confirms.
            await protocol.saveMetaItem({ type, name, item, packageId: P, mode: 'draft', force: true } as any);
        }
        const res = await protocol.publishPackageDrafts({ packageId: P, message: 'publish' });
        expect(res.failed).toEqual([]);
        expect(res.success).toBe(true);
        return res.commitId!;
    };
    const both = (o: unknown, v: unknown): Array<[string, string, unknown]> =>
        [['object', 'fieldback_request', o], ['view', 'requests', v]];
    /** What stands: the object's own fields, the view's columns, and the fields the registry serves. */
    const standing = async () => {
        const body = async (type: string, name: string) => JSON.parse(((await engine.findOne('sys_metadata', {
            where: { type, name, state: 'active' },
        })) as any).metadata);
        const served = engine.registry.getObject('fieldback_request') as any;
        return {
            fields: Object.keys((await body('object', 'fieldback_request')).fields),
            columns: (await body('view', 'requests')).columns,
            served: ['title', 'note', 'reason'].filter((f) => served?.fields?.[f]),
        };
    };

    beforeEach(async () => {
        engine = new ObjectQL();
        engine.registerDriver(makeStubDriver().driver, true);
        await engine.init();
        for (const o of [sysMetadataObject, sysMetadataHistoryObject, sysMetadataCommitObject]) engine.registry.registerObject(o, 'test');
        engine.registry.installPackage({ id: P, name: P, version: '1.0.0', namespace: 'fieldback' } as any, 'authored');
        protocol = new ObjectStackProtocolImplementation(engine);
        (protocol as any).ensureOverlayIndex = async () => {};
    });

    it.each([
        ['a dropped field and its column', ['note'], []],
        ['an added field and its column', [], ['reason']],
        ['a field replaced by another, in the object and in the view', ['note'], ['reason']],
    ])('%s: one revert completes', async (_what, before, after) => {
        await publish(both(object(...before), view('before', ...before)));
        const commitId = await publish(both(object(...after), view('after', ...after)));
        const beforeState = { fields: ['title', ...before], columns: ['title', ...before], served: ['title', ...before] };

        const res = await protocol.revertCommit({ commitId });

        expect(res.failed).toEqual([]);
        expect(res).toMatchObject({ success: true, revertedCount: 2, failedCount: 0 });
        expect(res.reverted).toHaveLength(2);
        expect(res.reverted).toEqual(expect.arrayContaining([
            { type: 'object', name: 'fieldback_request', action: 'restored' },
            { type: 'view', name: 'requests', action: 'restored' },
        ]));
        expect(await standing()).toEqual(beforeState);

        // The revert is a commit of its own, and it is taken back in one call too.
        const back = await protocol.revertCommit({ commitId: res.revertCommitId! });
        expect(back.failed).toEqual([]);
        expect((await standing()).columns).toEqual(['title', ...after]);
    });

    it('a view that names a field still absent after the revert is refused, and the commit\'s other items are reverted', async () => {
        await publish([...both(object('note'), view('before', 'note')), ['dashboard', 'fieldback_board', { name: 'fieldback_board', label: 'before', widgets: [] }]]);
        const commitId = await publish([
            // The walk takes the view first, and asks it again once the dashboard is back.
            ['dashboard', 'fieldback_board', { name: 'fieldback_board', label: 'after', widgets: [] }],
            ['view', 'requests', view('after')],
        ]);
        // The field goes in a LATER commit, which this revert does not take back.
        await publish([['object', 'fieldback_request', object()]]);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

        const res = await protocol.revertCommit({ commitId });

        expect(res).toMatchObject({ success: false, revertedCount: 1, failedCount: 1 });
        expect(res.reverted).toEqual([{ type: 'dashboard', name: 'fieldback_board', action: 'restored' }]);
        expect(res.failed).toHaveLength(1);
        expect(res.failed[0]).toMatchObject({ type: 'view', name: 'requests' });
        expect(res.failed[0].error).toContain('list-view-field-unknown');
        const logged = warn.mock.calls.filter(([line]) => String(line).includes('revert of view/requests failed'));
        warn.mockRestore();
        expect(logged).toHaveLength(1);
        expect((await standing()).columns).toEqual(['title']);
    });
});
