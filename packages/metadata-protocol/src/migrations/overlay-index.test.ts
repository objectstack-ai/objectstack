// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { DatabaseSync } from 'node:sqlite';

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// The engine-double contract gate: the backfill's double reaches the real
// engine's update dispatch predicate rather than a looser copy of it.
import { assertEngineUpdateDispatch } from '@objectstack/metadata-core';

import {
    backfillOverlayBundleMembers,
    buildOverlayDuplicateProbeSql,
    buildOverlayFallbackIndexSql,
    buildOverlayIndexSql,
    ensureMetadataOverlayIndexes,
    ensureOverlayStateIndex,
    overlayIndexKeyParts,
    overlayMemberOfBody,
    overlayMemberValue,
    overlayMemberWhere,
    OVERLAY_INDEX_COLUMNS,
    OVERLAY_INDEX_NAMES,
    OVERLAY_NULL_SENTINELS,
    OVERLAY_PROBE_INDEX_NAMES,
    type OverlayMemberBackfillEngine,
} from './overlay-index.js';
import type { IndexExec } from './partial-index-probe.js';
import { ensureOverlayIndex } from '../protocol-overlay-index.js';

/**
 * `sys_metadata` — overlay uniqueness survives a failed tightening (#6418).
 *
 * Every assertion here runs against a REAL SQLite database, because the defect
 * was a claim about DDL ordering that no test ever asked a database to confirm:
 * `ensureOverlayIndex` dropped the live index and then tried to build the
 * partial one, so a rejected `CREATE` left the table with NO unique index at
 * all — silently, since both `catch` blocks were empty.
 *
 * Uses Node's built-in `node:sqlite` rather than `better-sqlite3` (which the
 * driver packages use), for the reason the sibling migration suites share:
 * this package needs no SQL dependency of its own, and the built-in gives the same real SQLite — real
 * partial indexes, real UNIQUE enforcement, real NULL-distinctness — for free.
 */
describe('sys_metadata overlay uniqueness (#6418)', () => {
    let db: DatabaseSync;
    let exec: IndexExec;

    /**
     * What `SqlDriver.syncDeclaredIndexes` materialized for
     * `sys-metadata.object.ts`'s declaration before the member part
     * (`['type','name','organization_id','package_id']`, `unique: true`) — knex's
     * form, mirrored from the sibling test's measured fixture. It is
     * UNRESTRICTED (no `WHERE`) and NULL-distinct, which is exactly why the
     * runtime migration exists and exactly what it must not destroy. Kept in
     * its four-part form on purpose (#22877): it is the index every deployed
     * store carries under this name before the next boot re-keys it, and
     * `syncDeclaredIndexes` skips by name, so it is the one the migration meets.
     */
    const DECLARED_ACTIVE_INDEX_DDL =
        'CREATE UNIQUE INDEX `idx_sys_metadata_overlay_active` on `sys_metadata` ' +
        '(`type`, `name`, `organization_id`, `package_id`)';

    /**
     * A draft index a pre-#6418 deployment can be carrying — state-scoped but
     * NULL-distinct on `package_id`. Seeded only by the draft-section cases,
     * since `sys-metadata.object.ts` declares no draft index at all and a fresh
     * boot therefore has none until this migration builds it.
     */
    const PRE_EXISTING_DRAFT_INDEX_DDL =
        'CREATE UNIQUE INDEX `idx_sys_metadata_overlay_draft` on `sys_metadata` ' +
        "(`type`, `name`, `organization_id`, `package_id`) WHERE state = 'draft'";

    const indexDdl = (name: string): string | undefined =>
        (db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND name=?").get(name) as
            | { sql?: string }
            | undefined)?.sql ?? undefined;

    const insert = (
        id: string,
        type: string,
        name: string,
        org: string | null,
        packageId: string | null,
        state: string,
        member: string | null = null,
    ): { ok: boolean; error?: string } => {
        try {
            db.prepare(
                'INSERT INTO sys_metadata (id, type, name, organization_id, package_id, state, bundle_member) '
                + 'VALUES (?,?,?,?,?,?,?)',
            ).run(id, type, name, org, packageId, state, member);
            return { ok: true };
        } catch (e) {
            return { ok: false, error: e instanceof Error ? e.message : String(e) };
        }
    };

    /** Insert bypassing every index, to seed rows the current index admits. */
    const forceInsert = (
        id: string,
        type: string,
        name: string,
        org: string | null,
        packageId: string | null,
        state: string,
    ): void => {
        const outcome = insert(id, type, name, org, packageId, state);
        if (!outcome.ok) throw new Error(`fixture insert rejected: ${outcome.error}`);
    };

    beforeEach(() => {
        db = new DatabaseSync(':memory:');
        db.exec(`CREATE TABLE sys_metadata (
            id TEXT PRIMARY KEY, type TEXT, name TEXT,
            organization_id TEXT, package_id TEXT, state TEXT, bundle_member TEXT
        );`);
        db.exec(DECLARED_ACTIVE_INDEX_DDL);
        exec = async (sql: string) => db.exec(sql);
    });

    afterEach(() => {
        db.close();
    });

    // ── What the migration is FOR ─────────────────────────────────────────

    it('BEFORE the migration, an ACTIVE and a DRAFT row for one key cannot coexist', () => {
        // The declared index is unrestricted, so it collides rows the platform
        // says are legal — that is the whole reason for two state-scoped indexes.
        expect(insert('a1', 'view', 'lead.list', 'org1', 'pkg1', 'active').ok).toBe(true);
        const draft = insert('d1', 'view', 'lead.list', 'org1', 'pkg1', 'draft');
        expect(draft.ok).toBe(false);
        expect(draft.error).toContain('UNIQUE constraint failed');
    });

    it('AFTER the migration, the ACTIVE+DRAFT pair is legal — and stays legal', async () => {
        const result = await ensureMetadataOverlayIndexes(exec);
        expect(result.active.status).toBe('created');
        expect(result.draft.status).toBe('created');

        expect(insert('a1', 'view', 'lead.list', 'org1', 'pkg1', 'active').ok).toBe(true);
        expect(insert('d1', 'view', 'lead.list', 'org1', 'pkg1', 'draft').ok).toBe(true);
    });

    it('leaves PARTIAL UNIQUE indexes under both official names, and no probe residue', async () => {
        await ensureMetadataOverlayIndexes(exec);

        const active = indexDdl(OVERLAY_INDEX_NAMES.active);
        expect(active).toBeDefined();
        expect(active!.toLowerCase()).toContain('unique');
        expect(active!.toLowerCase()).toContain("where state = 'active'");
        expect(active).toContain("COALESCE(package_id, '')");
        // Reusing the DECLARED name is what stops `syncDeclaredIndexes` — which
        // skips by name — from re-imposing the unrestricted form next boot.
        expect(active).not.toEqual(DECLARED_ACTIVE_INDEX_DDL);

        const draft = indexDdl(OVERLAY_INDEX_NAMES.draft);
        expect(draft!.toLowerCase()).toContain('unique');
        expect(draft!.toLowerCase()).toContain("where state = 'draft'");

        expect(indexDdl(OVERLAY_PROBE_INDEX_NAMES.active)).toBeUndefined();
        expect(indexDdl(OVERLAY_PROBE_INDEX_NAMES.draft)).toBeUndefined();
    });

    it('still rejects two ACTIVE rows, and two DRAFT rows, for one key', async () => {
        await ensureMetadataOverlayIndexes(exec);

        expect(insert('a1', 'view', 'lead.hot', 'org1', 'pkg1', 'active').ok).toBe(true);
        expect(insert('a2', 'view', 'lead.hot', 'org1', 'pkg1', 'active').ok).toBe(false);

        expect(insert('d1', 'view', 'lead.hot', 'org1', 'pkg1', 'draft').ok).toBe(true);
        expect(insert('d2', 'view', 'lead.hot', 'org1', 'pkg1', 'draft').ok).toBe(false);
    });

    it('closes the NULL-distinct hole for package-less rows — which is why a conflict is reachable', async () => {
        // BEFORE: the declared index treats the two NULL package_ids as
        // distinct, so this pair is legal. This is the tightening.
        expect(insert('g1', 'view', 'lead.g', 'org1', null, 'active').ok).toBe(true);
        expect(insert('g2', 'view', 'lead.g', 'org1', null, 'active').ok).toBe(true);
        db.exec("DELETE FROM sys_metadata WHERE id='g2'");

        await ensureMetadataOverlayIndexes(exec);

        // AFTER: COALESCE(package_id, '') folds them into one bucket.
        expect(insert('g3', 'view', 'lead.g', 'org1', null, 'active').ok).toBe(false);
        // …while a real package id still gets its own overlay row.
        expect(insert('g4', 'view', 'lead.g', 'org1', 'pkg1', 'active').ok).toBe(true);
    });

    it('keeps distinct types and names independent; a legacy organization is no key part (ADR-0131 C7b)', async () => {
        await ensureMetadataOverlayIndexes(exec);

        expect(insert('i1', 'view', 'lead.x', 'org1', null, 'active').ok).toBe(true);
        expect(insert('i2', 'flow', 'lead.x', 'org1', null, 'active').ok).toBe(true);
        expect(insert('i3', 'view', 'lead.y', 'org1', null, 'active').ok).toBe(true);
        // The TIGHTENING: a second organization's row of the same key, or the
        // environment's, collides — an overlay is the environment's.
        expect(insert('i4', 'view', 'lead.x', 'org2', null, 'active').ok).toBe(false);
        expect(insert('i5', 'view', 'lead.x', null, null, 'active').ok).toBe(false);
    });

    // ── Idempotence ───────────────────────────────────────────────────────

    it('is idempotent — a second run leaves the schema byte-identical', async () => {
        const first = await ensureMetadataOverlayIndexes(exec);
        const afterFirst = [indexDdl(OVERLAY_INDEX_NAMES.active), indexDdl(OVERLAY_INDEX_NAMES.draft)];

        const second = await ensureMetadataOverlayIndexes(exec);
        const afterSecond = [indexDdl(OVERLAY_INDEX_NAMES.active), indexDdl(OVERLAY_INDEX_NAMES.draft)];

        expect(first.active.status).toBe('created');
        expect(second.active.status).toBe('created');
        expect(second.draft.status).toBe('created');
        expect(afterSecond).toEqual(afterFirst);
        expect(indexDdl(OVERLAY_PROBE_INDEX_NAMES.active)).toBeUndefined();
        expect(indexDdl(OVERLAY_PROBE_INDEX_NAMES.draft)).toBeUndefined();
    });

    it('converges from a table that never had either index at all', async () => {
        db.exec(`DROP INDEX ${OVERLAY_INDEX_NAMES.active}`);

        const result = await ensureMetadataOverlayIndexes(exec);

        expect(result.active.status).toBe('created');
        expect(result.draft.status).toBe('created');
        expect(indexDdl(OVERLAY_INDEX_NAMES.active)!.toLowerCase()).toContain("where state = 'active'");
    });

    // ── Degradation: the constraint is never destroyed ────────────────────

    /**
     * The nail of #6418, on a REAL database rather than a mocked throw: seed
     * the duplicate pair the declared NULL-distinct index admits, run the
     * migration, and assert ADR-0120 D4's whole disposition.
     *
     * Under the DROP-then-CREATE order this left `sys_metadata` with no unique
     * index at all and nothing in the log.
     */
    it('a pre-existing duplicate ACTIVE pair blocks the tightening — old index kept, rows named, boot survives', async () => {
        const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
        // Two package-less ACTIVE rows under one (type, name, org) — legal for
        // the declared index because SQL UNIQUE treats NULLs as DISTINCT.
        forceInsert('g1', 'view', 'lead.dupe', 'org1', null, 'active');
        forceInsert('g2', 'view', 'lead.dupe', 'org1', null, 'active');

        const result = await ensureMetadataOverlayIndexes(exec, logger);

        // Reported, never thrown: a boot must not fail over an index.
        expect(result.active.status).toBe('conflict');
        expect(result.active.detail).toContain('UNIQUE constraint failed');
        // The PREVIOUS index survives byte-for-byte and still enforces what it
        // always did — at no point is the table left unconstrained.
        expect(indexDdl(OVERLAY_INDEX_NAMES.active)).toEqual(DECLARED_ACTIVE_INDEX_DDL);
        expect(insert('k1', 'view', 'lead.k', 'org1', 'pkg1', 'active').ok).toBe(true);
        expect(insert('k2', 'view', 'lead.k', 'org1', 'pkg1', 'active').ok).toBe(false);
        // No probe residue, and no half-built index under the real name.
        expect(indexDdl(OVERLAY_PROBE_INDEX_NAMES.active)).toBeUndefined();
        // No non-UNIQUE fallback is smuggled in on a DATA conflict — the
        // fallback is the DIALECT arm's answer only.
        expect(result.active.fallback).toBe('not-attempted');

        // The two indexes are independent: the draft one still gets built.
        expect(result.draft.status).toBe('created');

        // D4's wording contract: what is not enforced, the rows, the command.
        expect(logger.error).toHaveBeenCalledTimes(1);
        const msg = String(logger.error.mock.calls[0]![0]);
        expect(msg).toContain("COALESCE(package_id, '')");
        expect(msg).toContain('The previous index is left in place');
        expect(msg).toContain('os migrate duplicates');
        // The repointing (#8725) is only done if the FALSE referral is gone:
        // `os migrate plan` cannot report this index, by construction.
        expect(msg).not.toContain('os migrate plan');
        expect(msg).toContain(buildOverlayDuplicateProbeSql('active'));

        // …and that shipped query really does name the offenders, on this very
        // database. It is not a decorative string.
        const offenders = db
            .prepare(buildOverlayDuplicateProbeSql('active'))
            .all() as Array<Record<string, unknown>>;
        expect(offenders).toHaveLength(1);
        expect(offenders[0]!.name).toBe('lead.dupe');
        expect(offenders[0]!.duplicate_rows).toBe(2);
    });

    /**
     * MariaDB shape: `CREATE INDEX IF NOT EXISTS` is understood, `WHERE` is not.
     * The pre-existing UNIQUE index must survive, and the fallback statement
     * must not be able to downgrade it.
     */
    it('a dialect without partial indexes keeps the original index intact and never downgrades it', async () => {
        const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
        const mariadbish: IndexExec = async (sql: string) => {
            if (/where/i.test(sql)) {
                throw new Error(
                    "You have an error in your SQL syntax; check the manual … near 'WHERE state = 'active''",
                );
            }
            return db.exec(sql);
        };

        const result = await ensureOverlayStateIndex(mariadbish, 'active', logger);

        expect(result.status).toBe('unsupported');
        // The fallback statement ran and succeeded — as a NO-OP, because
        // `IF NOT EXISTS` sees the declared index already holding the name. The
        // stronger index is therefore still there, byte-for-byte.
        expect(result.fallback).toBe('ensured');
        expect(indexDdl(OVERLAY_INDEX_NAMES.active)).toEqual(DECLARED_ACTIVE_INDEX_DDL);
        expect(insert('m1', 'view', 'lead.m', 'org1', 'pkg1', 'active').ok).toBe(true);
        expect(insert('m2', 'view', 'lead.m', 'org1', 'pkg1', 'active').ok).toBe(false);

        expect(logger.error).toHaveBeenCalledTimes(1);
        const note = String(logger.error.mock.calls[0]![0]);
        expect(note).toContain('NOT enforced as specified on this dialect');
        expect(note).toContain('never replaced by something weaker');
        expect(note).toContain('deliberately NOT UNIQUE');
        expect(note).toContain('MySQL 8.0.13+, SQLite or PostgreSQL');
        expect(note).toContain(buildOverlayDuplicateProbeSql('active'));
        expect(logger.info).not.toHaveBeenCalled();
    });

    /**
     * #6848 — the same MariaDB refusal, behind a pooled wrapper.
     *
     * This is the consequence the classifier's wrap-depth actually decides, and
     * the reason the dialect arm was given the `cause` walk rather than a doc
     * comment. The fallback lookup index is built on the `unsupported` branch
     * and on no other, so while the second arm stopped at the outer message this
     * case graded `failed` and the degradation target was never attempted — the
     * dialect's answer was present, one step down, and unread.
     */
    it('a POOLED wrapper around the dialect refusal still reaches the fallback index (#6848)', async () => {
        const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
        const pooled: IndexExec = async (sql: string) => {
            if (/where/i.test(sql)) {
                throw Object.assign(new Error('Write failed'), {
                    cause: new Error(
                        "You have an error in your SQL syntax; check the manual … near 'WHERE state = 'active''",
                    ),
                });
            }
            return db.exec(sql);
        };

        const result = await ensureOverlayStateIndex(pooled, 'active', logger);

        expect(result.status).toBe('unsupported');
        // The whole point: `not-attempted` here would mean the dialect that
        // cannot take the partial form silently got no lookup index either.
        expect(result.fallback).toBe('ensured');
        // `detail` stays the operator-facing OUTER prose, unchanged.
        expect(result.detail).toBe('Write failed');
        // Nothing was downgraded — the declared UNIQUE index is byte-for-byte there.
        expect(indexDdl(OVERLAY_INDEX_NAMES.active)).toEqual(DECLARED_ACTIVE_INDEX_DDL);
        expect(insert('w1', 'view', 'lead.w', 'org1', 'pkg1', 'active').ok).toBe(true);
        expect(insert('w2', 'view', 'lead.w', 'org1', 'pkg1', 'active').ok).toBe(false);
        expect(String(logger.error.mock.calls[0]![0])).toContain('NOT enforced as specified on this dialect');
    });

    /**
     * MySQL proper, where the old code was safe only by ACCIDENT: it has
     * neither `DROP INDEX IF EXISTS` nor `CREATE INDEX IF NOT EXISTS`, so every
     * statement this migration issues is refused. Nothing may be touched, and
     * the report must say the degradation target could not be built either.
     */
    it('MySQL refuses every statement — nothing is touched, and the report says so', async () => {
        const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
        const mysqlish: IndexExec = async (sql: string) => {
            throw new Error(`You have an error in your SQL syntax near '${sql.slice(0, 24)}'`);
        };

        const result = await ensureOverlayStateIndex(mysqlish, 'active', logger);

        expect(result.status).toBe('unsupported');
        expect(result.fallback).toBe('refused');
        expect(indexDdl(OVERLAY_INDEX_NAMES.active)).toEqual(DECLARED_ACTIVE_INDEX_DDL);
        expect(String(logger.error.mock.calls[0]![0])).toContain('no index was added');
    });

    it('a conflict in MySQL wording takes the same disposition', async () => {
        const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
        const conflicting: IndexExec = async (sql: string) => {
            if (/CREATE UNIQUE INDEX/i.test(sql)) {
                throw new Error("Duplicate entry 'view-lead.dupe-org1-' for key 'idx_sys_metadata_overlay_active'");
            }
            return db.exec(sql);
        };

        const result = await ensureOverlayStateIndex(conflicting, 'active', logger);

        expect(result.status).toBe('conflict');
        expect(indexDdl(OVERLAY_INDEX_NAMES.active)).toEqual(DECLARED_ACTIVE_INDEX_DDL);
        expect(logger.error).toHaveBeenCalledTimes(1);
        expect(String(logger.error.mock.calls[0]![0])).toContain('os migrate duplicates');
        expect(String(logger.error.mock.calls[0]![0])).not.toContain('os migrate plan');
    });

    it('an unclassifiable failure is reported at error and leaves the index alone', async () => {
        const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
        const broken: IndexExec = async (sql: string) => {
            if (/CREATE UNIQUE INDEX/i.test(sql)) throw new Error('disk I/O error');
            return db.exec(sql);
        };

        const result = await ensureOverlayStateIndex(broken, 'active', logger);

        expect(result.status).toBe('failed');
        expect(result.fallback).toBe('not-attempted');
        expect(indexDdl(OVERLAY_INDEX_NAMES.active)).toEqual(DECLARED_ACTIVE_INDEX_DDL);
        expect(logger.error).toHaveBeenCalledTimes(1);
        expect(String(logger.error.mock.calls[0]![0])).toContain('can still coexist');
    });

    /**
     * The one branch where the real name CAN end up empty: another process
     * changed the data between the probe and the rebuild. It is unreachable by
     * design and reported at the loudest level anyway, because it is the only
     * state in which the operator has to act now.
     */
    it('a race between the probe and the rebuild is named, not swallowed', async () => {
        const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
        const racing: IndexExec = async (sql: string) => {
            // ⚠️ The probe name has the real name as a PREFIX, so "contains the
            // real name" also matches the probe statement. Match the probe out
            // explicitly or this mock fails the probe instead of the rebuild.
            const isProbe = sql.includes(OVERLAY_PROBE_INDEX_NAMES.active);
            if (!isProbe && sql.includes(OVERLAY_INDEX_NAMES.active) && /CREATE UNIQUE INDEX/i.test(sql)) {
                throw new Error('database is locked');
            }
            return db.exec(sql);
        };

        const result = await ensureOverlayStateIndex(racing, 'active', logger);

        expect(result.status).toBe('failed');
        expect(logger.error).toHaveBeenCalledTimes(1);
        const msg = String(logger.error.mock.calls[0]![0]);
        expect(msg).toContain('after the probe succeeded');
        expect(msg).toContain('may currently have NO unique index');
    });

    it('a host with no raw-SQL driver is a silent no-op, not a failure', async () => {
        const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
        const result = await ensureMetadataOverlayIndexes(undefined, logger);
        expect(result.active.status).toBe('no-driver');
        expect(result.draft.status).toBe('no-driver');
        expect(logger.error).not.toHaveBeenCalled();
        expect(logger.warn).not.toHaveBeenCalled();
    });

    // ── The DRAFT section gets the same treatment ─────────────────────────

    it('a duplicate DRAFT pair keeps the pre-existing draft index — and the active one still lands', async () => {
        const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
        // The draft index a pre-#6418 deployment can be carrying: state-scoped
        // but NULL-distinct on `package_id`, so two package-less DRAFT rows
        // under one (type, name, org) are legal for it and rejected by the
        // `COALESCE(package_id, '')` key. Exactly the tightening that fails.
        db.exec(PRE_EXISTING_DRAFT_INDEX_DDL);
        forceInsert('x1', 'view', 'lead.e', 'org1', null, 'draft');
        forceInsert('x2', 'view', 'lead.e', 'org1', null, 'draft');
        const draftDdlBefore = indexDdl(OVERLAY_INDEX_NAMES.draft);

        const result = await ensureMetadataOverlayIndexes(exec, logger);

        expect(result.draft.status).toBe('conflict');
        // Byte-for-byte survival of the draft index.
        expect(indexDdl(OVERLAY_INDEX_NAMES.draft)).toEqual(draftDdlBefore);
        expect(indexDdl(OVERLAY_PROBE_INDEX_NAMES.draft)).toBeUndefined();
        // …and it still enforces what it always did.
        expect(insert('y1', 'view', 'lead.f', 'org1', 'pkg1', 'draft').ok).toBe(true);
        expect(insert('y2', 'view', 'lead.f', 'org1', 'pkg1', 'draft').ok).toBe(false);
        // The ACTIVE index is unaffected by the draft conflict.
        expect(result.active.status).toBe('created');
        expect(indexDdl(OVERLAY_INDEX_NAMES.active)!.toLowerCase()).toContain("where state = 'active'");

        expect(logger.error).toHaveBeenCalledTimes(1);
        const msg = String(logger.error.mock.calls[0]![0]);
        expect(msg).toContain(OVERLAY_INDEX_NAMES.draft);
        expect(msg).toContain("state='draft'");
        expect(msg).toContain(buildOverlayDuplicateProbeSql('draft'));
        const offenders = db
            .prepare(buildOverlayDuplicateProbeSql('draft'))
            .all() as Array<Record<string, unknown>>;
        expect(offenders.map((o) => o.name)).toEqual(['lead.e']);
    });

    it('a dialect refusal on the DRAFT index reports it under the draft name', async () => {
        const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
        const mariadbish: IndexExec = async (sql: string) => {
            if (/where/i.test(sql)) throw new Error("near 'WHERE state': syntax error");
            return db.exec(sql);
        };

        const result = await ensureOverlayStateIndex(mariadbish, 'draft', logger);

        expect(result.status).toBe('unsupported');
        expect(result.fallback).toBe('ensured');
        // Nothing partial survives, and the composite lookup index is what the
        // name now holds — non-UNIQUE, so the ACTIVE+DRAFT pair stays legal.
        expect(indexDdl(OVERLAY_INDEX_NAMES.draft)!.toLowerCase()).not.toContain('unique');
        expect(String(logger.error.mock.calls[0]![0])).toContain(OVERLAY_INDEX_NAMES.draft);
    });

    it('the ACTIVE+DRAFT pair stays legal even after BOTH indexes degrade', async () => {
        const mariadbish: IndexExec = async (sql: string) => {
            if (/where/i.test(sql)) throw new Error("near 'WHERE state': syntax error");
            return db.exec(sql);
        };
        // Start from a table with no unrestricted UNIQUE, so the degradation
        // target is the only index either name holds.
        db.exec(`DROP INDEX ${OVERLAY_INDEX_NAMES.active}`);

        const result = await ensureMetadataOverlayIndexes(mariadbish);

        expect(result.active.status).toBe('unsupported');
        expect(result.draft.status).toBe('unsupported');
        // The whole reason the fallback may never become a full UNIQUE.
        expect(insert('c1', 'view', 'lead.c', 'org1', 'pkg1', 'active').ok).toBe(true);
        expect(insert('c2', 'view', 'lead.c', 'org1', 'pkg1', 'draft').ok).toBe(true);
    });

    // ── Seams ─────────────────────────────────────────────────────────────

    /**
     * The key spelling is pinned as a literal, so a later "while we are in
     * here" re-keying cannot ride in unnoticed: re-partitioning a live unique
     * index needs its own ADR-0120 D4 ceremony. The member part (#22877,
     * ruled) and the organization's departure (ADR-0131 C7b) are the two
     * re-keyings since #6418, and both NULL-folded parts use the spelling that
     * shipped for `package_id`.
     */
    it('pins the key spelling — the member part folded the way package_id is', () => {
        expect(OVERLAY_INDEX_COLUMNS).toEqual(['type', 'name', 'package_id', 'bundle_member']);
        expect(OVERLAY_NULL_SENTINELS).toEqual({ package_id: '', bundle_member: '' });
        expect(overlayIndexKeyParts()).toEqual([
            'type',
            'name',
            "COALESCE(package_id, '')",
            "COALESCE(bundle_member, '')",
        ]);
        expect(buildOverlayIndexSql(OVERLAY_INDEX_NAMES.active, 'active')).toEqual(
            'CREATE UNIQUE INDEX IF NOT EXISTS idx_sys_metadata_overlay_active '
            + "ON sys_metadata (type, name, COALESCE(package_id, ''), COALESCE(bundle_member, '')) "
            + "WHERE state = 'active'",
        );
        expect(buildOverlayIndexSql(OVERLAY_INDEX_NAMES.draft, 'draft')).toEqual(
            'CREATE UNIQUE INDEX IF NOT EXISTS idx_sys_metadata_overlay_draft '
            + "ON sys_metadata (type, name, COALESCE(package_id, ''), COALESCE(bundle_member, '')) "
            + "WHERE state = 'draft'",
        );
    });

    it('[#46612] MySQL gets the same key and row scope as one functional key part', () => {
        for (const state of ['active', 'draft'] as const) {
            expect(buildOverlayIndexSql(OVERLAY_INDEX_NAMES[state], state, 'mysql2')).toEqual(
                `CREATE UNIQUE INDEX \`idx_sys_metadata_overlay_${state}\` ON \`sys_metadata\` (((CASE WHEN (\`state\` = '${state}') THEN `
                + "UNHEX(SHA2(CONCAT(`type`, 0x1f, `name`, 0x1f, COALESCE(`package_id`, ''), 0x1f, COALESCE(`bundle_member`, '')), 256)) END)))",
            );
        }
    });

    it('[#46612] MariaDB: unsupported with no refused statement, the declared index kept and the lookup index ensured once', async () => {
        const standing = new Set<string>([OVERLAY_INDEX_NAMES.active]);
        const ddl: string[] = [];
        const mariadb: IndexExec = async (sql) => {
            if (sql === 'SELECT VERSION() AS version') return [[{ version: '10.11.14-MariaDB' }], []];
            const asked = /information_schema\.statistics .*index_name = '(\w+)'/s.exec(sql);
            if (asked) return [standing.has(asked[1]!) ? [{ present: 1 }] : [], []];
            ddl.push(sql);
            standing.add(/^CREATE INDEX (\w+) ON/.exec(sql)![1]!);
            return [{ affectedRows: 0 }, undefined];
        };
        const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
        for (let boot = 0; boot < 2; boot++) {
            const { active, draft } = await ensureMetadataOverlayIndexes(mariadb, logger, { client: 'mysql2' });
            for (const result of [active, draft]) expect(result).toMatchObject({ status: 'unsupported', fallback: 'ensured' });
        }
        expect(ddl).toEqual([`CREATE INDEX ${OVERLAY_INDEX_NAMES.draft} ON sys_metadata (type, name, package_id, bundle_member)`]);
        expect(String(logger.error.mock.calls[0]![0])).toContain('MySQL 8.0.13+');
    });

    /**
     * The scope caution, as a test. A full UNIQUE here would reject the ACTIVE
     * + DRAFT coexistence this table is built on.
     */
    it('the dialect fallback is NOT unique, and never drops anything first', () => {
        const sql = buildOverlayFallbackIndexSql(OVERLAY_INDEX_NAMES.active);
        expect(sql).toEqual(
            'CREATE INDEX IF NOT EXISTS idx_sys_metadata_overlay_active '
            + 'ON sys_metadata (type, name, package_id, bundle_member)',
        );
        expect(sql.toUpperCase()).not.toContain('UNIQUE');
        expect(sql).toContain('IF NOT EXISTS');
    });

    /**
     * The duplicate-listing query projects the nullable column through the SAME
     * `COALESCE` it groups by. A bare `package_id` projection would be rejected
     * by PostgreSQL ("must appear in the GROUP BY clause"), and this query has
     * to run on both dialects that can build the index it explains.
     */
    it('the duplicate-listing query is groupable on PostgreSQL, not only SQLite', () => {
        const sql = buildOverlayDuplicateProbeSql('active');
        expect(sql).toEqual(
            'SELECT type, name, '
            + "COALESCE(package_id, '') AS package_id_key, "
            + "COALESCE(bundle_member, '') AS bundle_member_key, COUNT(*) AS duplicate_rows "
            + "FROM sys_metadata WHERE state = 'active' "
            + "GROUP BY type, name, COALESCE(package_id, ''), COALESCE(bundle_member, '') "
            + 'HAVING COUNT(*) > 1',
        );
        // Every bare projection is a bare GROUP BY term; the folded ones are
        // projected only through their own expressions.
        expect(sql).not.toMatch(/SELECT [^,]*, package_id,/);
        expect(sql).not.toMatch(/, bundle_member,/);
    });
});

/**
 * The member part of the overlay key (#22877, ruling A): two locales of one
 * `email_template` are two overlay rows.
 *
 * Before it, the key was `(type, name, organization_id, package_id)`, so the
 * second locale's save replaced the first locale's row and the first locale
 * served the package wording again at the next boot. These cases run on the
 * same REAL SQLite as the rest of this file, starting from the four-part index
 * a deployed store carries, so the re-keying itself is what is measured.
 */
describe('sys_metadata overlay key — the bundle member part (#22877)', () => {
    let db: DatabaseSync;
    let exec: IndexExec;

    const FOUR_PART_INDEX_DDL =
        'CREATE UNIQUE INDEX `idx_sys_metadata_overlay_active` on `sys_metadata` ' +
        '(`type`, `name`, `organization_id`, `package_id`)';

    const insert = (
        id: string,
        type: string,
        name: string,
        packageId: string | null,
        state: string,
        member: string | null,
        body: Record<string, unknown> = {},
    ): { ok: boolean; error?: string } => {
        try {
            db.prepare(
                'INSERT INTO sys_metadata (id, type, name, organization_id, package_id, state, bundle_member, metadata) '
                + 'VALUES (?,?,?,?,?,?,?,?)',
            ).run(id, type, name, 'org1', packageId, state, member, JSON.stringify(body));
            return { ok: true };
        } catch (e) {
            return { ok: false, error: e instanceof Error ? e.message : String(e) };
        }
    };

    /**
     * The backfill's engine, over this database: `find` by `type`, `update` by
     * `id` — the two calls it makes. Anything else is refused, so a backfill
     * that started asking for more could not pass by being ignored.
     */
    const sqliteEngine = (): OverlayMemberBackfillEngine & { updates: Array<Record<string, unknown>> } => {
        const updates: Array<Record<string, unknown>> = [];
        return {
            updates,
            async find(table, options) {
                const keys = Object.keys(options.where);
                if (keys.length !== 1 || keys[0] !== 'type') throw new Error(`unexpected where: ${keys.join(',')}`);
                return db.prepare(`SELECT * FROM ${table} WHERE type = ?`).all(options.where.type as string) as any[];
            },
            async update(table, data, options) {
                assertEngineUpdateDispatch(data, options);
                const id = options.where.id;
                if (typeof id !== 'string') throw new Error('update by id only');
                const columns = Object.keys(data);
                db.prepare(`UPDATE ${table} SET ${columns.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`)
                    .run(...columns.map((c) => data[c] as string | null), id);
                updates.push({ id, ...data });
                return { id };
            },
        };
    };

    const allRows = (where = '1 = 1') =>
        db.prepare(`SELECT * FROM sys_metadata WHERE ${where} ORDER BY id`).all() as Array<Record<string, unknown>>;

    beforeEach(() => {
        db = new DatabaseSync(':memory:');
        db.exec(`CREATE TABLE sys_metadata (
            id TEXT PRIMARY KEY, type TEXT, name TEXT,
            organization_id TEXT, package_id TEXT, state TEXT, bundle_member TEXT, metadata TEXT
        );`);
        db.exec(FOUR_PART_INDEX_DDL);
        exec = async (sql: string) => db.exec(sql);
    });

    afterEach(() => {
        db.close();
    });

    it('BEFORE: the four-part key refuses a second locale of one template — the store keeps one row per (type, name)', () => {
        expect(insert('e1', 'email_template', 'acme.welcome', 'pkg1', 'active', null).ok).toBe(true);
        const second = insert('z1', 'email_template', 'acme.welcome', 'pkg1', 'active', 'zh-CN');
        expect(second.ok).toBe(false);
        expect(second.error).toContain('UNIQUE constraint failed');
    });

    it('AFTER the next run: the key is replaced, two members coexist, and a duplicate member is refused loudly', async () => {
        const result = await ensureMetadataOverlayIndexes(exec);
        expect(result.active.status).toBe('created');
        expect(result.draft.status).toBe('created');
        // The CHANGED key replaced the four-part index under the same name.
        const ddl = String((db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND name=?")
            .get(OVERLAY_INDEX_NAMES.active) as { sql: string }).sql);
        expect(ddl).toContain("COALESCE(bundle_member, '')");

        // Two locales, package-bound and package-less alike.
        expect(insert('e1', 'email_template', 'acme.welcome', 'pkg1', 'active', null).ok).toBe(true);
        expect(insert('z1', 'email_template', 'acme.welcome', 'pkg1', 'active', 'zh-CN').ok).toBe(true);
        expect(insert('e2', 'email_template', 'acme.welcome', null, 'active', null).ok).toBe(true);
        expect(insert('z2', 'email_template', 'acme.welcome', null, 'active', 'zh-CN').ok).toBe(true);

        // A duplicate (type, name, member) is refused by the index — the store
        // answers it, no caller has to remember to check.
        const dupMember = insert('z3', 'email_template', 'acme.welcome', 'pkg1', 'active', 'zh-CN');
        expect(dupMember.ok).toBe(false);
        expect(dupMember.error).toContain('UNIQUE constraint failed');
        // The canonical member's NULL is one bucket, as package_id's is.
        const dupCanonical = insert('e3', 'email_template', 'acme.welcome', null, 'active', null);
        expect(dupCanonical.ok).toBe(false);
        expect(dupCanonical.error).toContain('UNIQUE constraint failed');
        // A member's draft still coexists with its active row.
        expect(insert('zd', 'email_template', 'acme.welcome', 'pkg1', 'draft', 'zh-CN').ok).toBe(true);

        // The shipped duplicate query sees members as distinct keys.
        expect(db.prepare(buildOverlayDuplicateProbeSql('active')).all()).toEqual([]);
    });

    it('the member helpers: undefined for a name-only type, NULL for the canonical member, the value otherwise', () => {
        expect(overlayMemberValue('view', 'zh-CN')).toBeUndefined();
        expect(overlayMemberValue('email_template')).toBeNull();
        expect(overlayMemberValue('email_template', 'en-US')).toBeNull();
        expect(overlayMemberValue('email_template', '  ')).toBeNull();
        expect(overlayMemberValue('email_template', ' zh-CN ')).toBe('zh-CN');
        // The type's other spelling folds to the registry key.
        expect(overlayMemberValue('emailTemplates', 'zh-CN')).toBe('zh-CN');

        expect(overlayMemberOfBody('email_template', { locale: 'zh-CN' })).toBe('zh-CN');
        expect(overlayMemberOfBody('email_template', { locale: 'en-US' })).toBeNull();
        expect(overlayMemberOfBody('email_template', {})).toBeNull();
        expect(overlayMemberOfBody('view', { locale: 'zh-CN' })).toBeUndefined();

        expect(overlayMemberWhere('view')).toEqual({});
        expect(overlayMemberWhere('email_template')).toEqual({ bundle_member: null });
        expect(overlayMemberWhere('email_template', 'ja-JP')).toEqual({ bundle_member: 'ja-JP' });
    });

    it('backfills a pre-fix row from its body, and leaves every other row byte-identical', async () => {
        // Rows as the four-part key stored them: no member anywhere.
        insert('t_zh', 'email_template', 'acme.welcome', null, 'active', null, { name: 'acme.welcome', locale: 'zh-CN', subject: 'zh' });
        insert('t_en', 'email_template', 'acme.reset', null, 'active', null, { name: 'acme.reset', locale: 'en-US', subject: 'en' });
        insert('t_bare', 'email_template', 'acme.bare', null, 'active', null, { name: 'acme.bare', subject: 'no locale' });
        insert('t_draft', 'email_template', 'acme.draft', null, 'draft', null, { name: 'acme.draft', locale: 'ja-JP' });
        // A row of a type whose identity is `name` alone, carrying a locale key.
        insert('v1', 'view', 'acme.list', 'pkg1', 'active', null, { name: 'acme.list', locale: 'zh-CN' });
        insert('tr', 'translation', 'zh-CN', null, 'active', null, { name: 'zh-CN', locale: 'zh-CN' });
        db.prepare("UPDATE sys_metadata SET metadata = '{not json' WHERE id = 't_bare'").run();
        const othersBefore = allRows("type <> 'email_template'");

        const engine = sqliteEngine();
        const result = await backfillOverlayBundleMembers(engine);

        expect(result).toEqual({ status: 'done', backfilled: 2, unparseable: 1 });
        // Exactly the two non-canonical bodies are written, each by id.
        expect([...engine.updates].sort((a, b) => String(a.id).localeCompare(String(b.id)))).toEqual([
            { id: 't_draft', bundle_member: 'ja-JP' },
            { id: 't_zh', bundle_member: 'zh-CN' },
        ]);
        const members = Object.fromEntries(allRows("type = 'email_template'").map((r) => [r.id, r.bundle_member]));
        expect(members).toEqual({ t_zh: 'zh-CN', t_en: null, t_bare: null, t_draft: 'ja-JP' });
        // Every other type's rows: byte-identical, every column.
        expect(allRows("type <> 'email_template'")).toEqual(othersBefore);

        // Idempotent: a backfilled row is skipped.
        const again = sqliteEngine();
        expect(await backfillOverlayBundleMembers(again)).toEqual({ status: 'done', backfilled: 0, unparseable: 1 });
        expect(again.updates).toEqual([]);

        // …and the re-keyed index builds over the backfilled rows, every
        // other type's rows still untouched.
        const indexes = await ensureMetadataOverlayIndexes(exec);
        expect(indexes.active.status).toBe('created');
        expect(insert('t_en2', 'email_template', 'acme.welcome', null, 'active', null).ok).toBe(true);
        expect(allRows("type <> 'email_template'")).toEqual(othersBefore);
    });

    it('a store with no table is nothing to backfill; any other failure is reported at error with its consequence', async () => {
        const missing: OverlayMemberBackfillEngine = {
            async find() { throw new Error('no such table: sys_metadata'); },
            async update() { throw new Error('unreachable'); },
        };
        const quiet = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
        expect(await backfillOverlayBundleMembers(missing, quiet)).toEqual({ status: 'done', backfilled: 0, unparseable: 0 });
        expect(quiet.error).not.toHaveBeenCalled();

        const broken: OverlayMemberBackfillEngine = {
            async find() { throw new Error('no such column: bundle_member'); },
            async update() { throw new Error('unreachable'); },
        };
        const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
        const result = await backfillOverlayBundleMembers(broken, logger);
        expect(result.status).toBe('failed');
        expect(result.detail).toContain('no such column: bundle_member');
        expect(logger.error).toHaveBeenCalledTimes(1);
        const msg = String(logger.error.mock.calls[0]![0]);
        expect(msg).toContain('bundle_member');
        expect(msg).toContain('answered as the canonical one');
        expect(msg).toContain('restart');
    });
});

/**
 * [#32540, ADR-0150 D4/D6; ruling C1/C4] `@objectstack/metadata`'s
 * `DatabaseLoader` keeps a row per binding of one package's action name: an
 * object-bound action row names its object in `bundle_member`, an object-less
 * one leaves it NULL. The column is shared, the reading is the action's own —
 * ⛔ `action` is not an `ITEM_KEY_DISCRIMINATORS` type. So:
 *
 *  - the real index (this module's DDL) holds the bindings as distinct rows
 *    with no DDL change, and still refuses a second row of one binding;
 *  - this package's member readers never read an action row's member: the
 *    repository's member predicate (`overlayMemberValue`), the body reading
 *    (`overlayMemberOfBody`) and the pre-column backfill
 *    (`backfillOverlayBundleMembers`) all answer "no member" for `action`.
 */
describe('sys_metadata overlay key — an action\'s bound object in `bundle_member` (#32540)', () => {
    let db: DatabaseSync;
    beforeEach(() => {
        db = new DatabaseSync(':memory:');
        db.exec(`CREATE TABLE sys_metadata (
            id TEXT PRIMARY KEY, type TEXT, name TEXT,
            organization_id TEXT, package_id TEXT, state TEXT, bundle_member TEXT, metadata TEXT
        );`);
    });
    afterEach(() => db.close());
    const insert = (id: string, member: string | null, objectName?: string) => {
        try {
            db.prepare(
                'INSERT INTO sys_metadata (id, type, name, organization_id, package_id, state, bundle_member, metadata) VALUES (?,?,?,?,?,?,?,?)',
            ).run(id, 'action', 'digest', null, 'com.acme.alpha', 'active', member, JSON.stringify({ name: 'digest', ...(objectName ? { objectName } : {}) }));
            return 'ok';
        } catch (e) {
            return e instanceof Error ? e.message : String(e);
        }
    };

    it('the index holds one package\'s bindings on o1, o2 and object-less as three rows, and refuses a second row of one binding', async () => {
        await ensureMetadataOverlayIndexes(async (sql: string) => db.exec(sql));
        expect([insert('a-o1', 'o1', 'o1'), insert('a-o2', 'o2', 'o2'), insert('a-global', null)]).toEqual(['ok', 'ok', 'ok']);
        expect(insert('a-o1-again', 'o1', 'o1')).toContain('UNIQUE constraint failed');
        expect(insert('a-global-again', null)).toContain('UNIQUE constraint failed');
    });

    it('no member reader of this package reads an action row\'s member: the predicate, the body reading and the backfill answer none', async () => {
        expect(overlayMemberValue('action', 'o1')).toBeUndefined();
        expect(overlayMemberOfBody('action', { name: 'digest', objectName: 'o1' })).toBeUndefined();
        expect(overlayMemberWhere('action', 'o1')).toEqual(overlayMemberWhere('action', undefined));
        insert('legacy', null, 'o1');
        const updates: unknown[] = [];
        await backfillOverlayBundleMembers({
            find: async (table: string, options: any) => db.prepare(`SELECT * FROM ${table} WHERE type = ?`).all(options.where.type) as any[],
            update: async (_table: string, data: Record<string, unknown>) => { updates.push(data); return {}; },
        } as unknown as OverlayMemberBackfillEngine);
        expect(updates, 'the backfill leaves an action row\'s member to its writer').toEqual([]);
    });
});

/**
 * The PostgreSQL arm reaches the overlay index too.
 *
 * On PostgreSQL the declared `idx_sys_metadata_overlay_active` is a UNIQUE
 * CONSTRAINT (knex's `table.unique()`), so `DROP INDEX` on it is refused with
 * 2BP01 and `CREATE UNIQUE INDEX IF NOT EXISTS` under the held name is a no-op.
 * `probeThenReplaceIndex` frees such a name and confirms the rebuild by reading
 * the definition back — but only when the caller passes the table and the
 * client name. The other two callers did; this one did not, so the NULL-distinct
 * constraint stayed and the step answered `created`.
 *
 * The double below answers the way PostgreSQL does for exactly the statements
 * the migration issues: a constraint-held name refuses `DROP INDEX` and is
 * freed only by `ALTER TABLE … DROP CONSTRAINT`, a held name makes `CREATE …
 * IF NOT EXISTS` a no-op, and `pg_get_indexdef` reads back whatever the name
 * holds. The live cell is `identity-index.live-postgres.test.ts`.
 */
describe('sys_metadata overlay index — the PostgreSQL arm is taken (constraint-held name)', () => {
    const ACTIVE = OVERLAY_INDEX_NAMES.active;
    const DECLARED_DEF = 'CREATE UNIQUE INDEX idx_sys_metadata_overlay_active ON public.sys_metadata USING btree (type, name, package_id, bundle_member)';

    function pgDouble() {
        const statements: string[] = [];
        /** name → definition; a `constraint` entry can only be dropped as one. */
        const held = new Map<string, { def: string; constraint: boolean }>();
        held.set(ACTIVE, { def: DECLARED_DEF, constraint: true });
        const exec: IndexExec = async (sql: string) => {
            statements.push(sql);
            let m = /^ALTER TABLE sys_metadata DROP CONSTRAINT IF EXISTS (\S+)$/.exec(sql);
            if (m) {
                if (held.get(m[1]!)?.constraint) held.delete(m[1]!);
                return { rows: [] };
            }
            m = /^DROP INDEX IF EXISTS (\S+)$/.exec(sql);
            if (m) {
                if (held.get(m[1]!)?.constraint) {
                    throw Object.assign(
                        new Error(`cannot drop index ${m[1]} because constraint ${m[1]} on table sys_metadata requires it`),
                        { code: '2BP01' },
                    );
                }
                held.delete(m[1]!);
                return { rows: [] };
            }
            m = /^CREATE UNIQUE INDEX IF NOT EXISTS (\S+) ON (.*)$/.exec(sql);
            if (m) {
                if (!held.has(m[1]!)) held.set(m[1]!, { def: `CREATE UNIQUE INDEX ${m[1]} ON public.${m[2]}`, constraint: false });
                return { rows: [] };
            }
            m = /^SELECT pg_get_indexdef\(to_regclass\('"(\S+)"'\)\) AS indexdef$/.exec(sql);
            if (m) return { rows: [{ indexdef: held.get(m[1]!)?.def ?? null }] };
            throw new Error(`statement the double does not model: ${sql}`);
        };
        return { exec, statements, held };
    }

    it('frees the constraint-held name and lands the partial NULL-safe key, quietly', async () => {
        const { exec, statements, held } = pgDouble();
        const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

        const result = await ensureMetadataOverlayIndexes(exec, logger, { client: 'pg' });

        expect(result.active).toEqual({ status: 'created', fallback: 'not-attempted' });
        expect(result.draft).toEqual({ status: 'created', fallback: 'not-attempted' });
        expect(statements).toContain(`ALTER TABLE sys_metadata DROP CONSTRAINT IF EXISTS ${ACTIVE}`);
        expect(held.get(ACTIVE)).toEqual({ def: `CREATE UNIQUE INDEX ${ACTIVE} ON public.sys_metadata (${overlayIndexKeyParts().join(', ')}) WHERE state = 'active'`, constraint: false });
        expect(logger.error).not.toHaveBeenCalled();
        expect(logger.warn).not.toHaveBeenCalled();
    });

    it('the boot call site resolves the client off the driver and hands the read-back its result', async () => {
        const { exec, statements, held } = pgDouble();
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            const host = {
                engine: { driver: { execute: (sql: string) => exec(sql), config: { client: 'pg' } } },
                ensureOverlayMembersBackfilled: async () => undefined,
                overlayIndexEnsured: false,
            };
            await ensureOverlayIndex.call(host as any);

            expect(statements).toContain(`ALTER TABLE sys_metadata DROP CONSTRAINT IF EXISTS ${ACTIVE}`);
            expect(held.get(ACTIVE)?.constraint).toBe(false);
            expect(held.get(ACTIVE)?.def).toContain("WHERE state = 'active'");
            expect(errorSpy).not.toHaveBeenCalled();
            expect(warnSpy).not.toHaveBeenCalled();
        } finally {
            errorSpy.mockRestore();
            warnSpy.mockRestore();
        }
    });

    it('a name the drop cannot free is reported as NOT enforced (ADR-0120 D4), never as created', async () => {
        const { exec, held } = pgDouble();
        // Something depends on the constraint, so the constraint drop is refused
        // too; the `IF NOT EXISTS` create is then a no-op under the held name.
        const refusing: IndexExec = async (sql: string) => {
            if (sql.startsWith('ALTER TABLE sys_metadata DROP CONSTRAINT')) {
                throw Object.assign(new Error(`cannot drop constraint ${ACTIVE} on table sys_metadata because other objects depend on it`), { code: '2BP01' });
            }
            return exec(sql);
        };
        const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

        const result = await ensureOverlayStateIndex(refusing, 'active', logger, { client: 'pg' });

        expect(result.status).toBe('failed');
        expect(result.detail).toContain('cannot drop constraint');
        expect(held.get(ACTIVE)).toEqual({ def: DECLARED_DEF, constraint: true });
        expect(logger.error).toHaveBeenCalledTimes(1);
        const msg = String(logger.error.mock.calls[0]![0]);
        expect(msg).toContain(`[metadata-protocol] could not rebuild '${ACTIVE}'`);
        expect(msg).toContain('the existing index is unchanged');
    });
});
