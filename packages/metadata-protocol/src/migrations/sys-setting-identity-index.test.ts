// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { DatabaseSync } from 'node:sqlite';

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

import {
    buildSysSettingDuplicateProbeSql,
    buildSysSettingDuplicateProbeSqlMysql,
    buildSysSettingIdentityIndexSql,
    buildSysSettingPresenceSql,
    ensureSysSettingIdentityIndex,
    resolveSysSettingIndexExec,
    sysSettingIdentityKeyParts,
    SYS_SETTING_IDENTITY_INDEX_COLUMNS,
    SYS_SETTING_IDENTITY_INDEX_NAME,
    SYS_SETTING_IDENTITY_PROBE_INDEX_NAME,
    SYS_SETTING_NULL_SENTINELS,
    SYS_SETTING_TABLE,
} from './sys-setting-identity-index.js';
import type { IndexExec } from './partial-index-probe.js';

/**
 * `sys_setting` — the declared row identity, made real (#8629).
 *
 * Every assertion here runs against a REAL SQLite database, because the defect
 * is a claim about what a UNIQUE index does with NULLs that no test ever asked a
 * database to confirm — and because the fix is a tightening, whose one
 * interesting failure mode (existing duplicates) only exists over real rows.
 *
 * Uses Node's built-in `node:sqlite` rather than `better-sqlite3` (which the
 * driver packages use), for the reason both sibling migration suites give: this
 * package needs no SQL dependency of its own, and the built-in gives the same
 * real SQLite — real UNIQUE enforcement, real NULL-distinctness — for free.
 */
describe('sys_setting row-identity uniqueness (#8629)', () => {
    let db: DatabaseSync;
    let exec: IndexExec;

    /**
     * ⚠️ MEASURED, not assembled: this is byte for byte what
     * `SqlDriver.syncDeclaredIndexes` emits on SQLite for the shipped
     * declaration `{ fields: ['namespace','key','scope','user_id'], unique:
     * 'organization' }` after #8555 — captured by running the real driver over
     * the real declaration, the same way the sibling suites source their
     * fixtures — re-measured at ADR-0131 D1, which keys the organization column
     * PLAIN (the tenant column is NOT NULL). It is the NULL-DISTINCT-on-user_id
     * index this migration exists to replace, and what it must not destroy.
     */
    const DECLARED_INDEX_DDL =
        'CREATE UNIQUE INDEX `uniq_sys_setting_organization_id_namespace_key_scope_user_id` ' +
        'on `sys_setting` (`organization_id`, `namespace`, `key`, `scope`, `user_id`)';
    /**
     * What the driver emitted for the same declaration before ADR-0131 D1:
     * ADR-0120 D3's NULL-safe organization key part. A store an 18.0 release
     * built still carries it under the declared name.
     */
    const DECLARED_INDEX_DDL_18_0 =
        'CREATE UNIQUE INDEX `uniq_sys_setting_organization_id_namespace_key_scope_user_id` ' +
        "ON `sys_setting` (COALESCE(`organization_id`, '__global__'), `namespace`, `key`, `scope`, `user_id`)";

    const indexDdl = (name: string): string | undefined =>
        (db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND name=?").get(name) as
            | { sql?: string }
            | undefined)?.sql ?? undefined;

    /**
     * Explicitly created indexes only — `sql IS NOT NULL` drops SQLite's
     * implicit `sqlite_autoindex_*` for the PRIMARY KEY, which nothing here
     * creates or may touch.
     */
    const indexNames = (): string[] =>
        (
            db
                .prepare(
                    "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name=? " +
                        'AND sql IS NOT NULL ORDER BY name',
                )
                .all(SYS_SETTING_TABLE) as Array<{ name: string }>
        ).map((r) => r.name);

    const rowCount = (): number =>
        (db.prepare('SELECT COUNT(*) AS n FROM sys_setting').get() as { n: number }).n;

    /**
     * One settings row, written the way `SettingsService.set` writes them:
     * `user_id` is the caller's id on the `user` layer and NULL on every other,
     * which is the whole mechanism under test.
     */
    const insert = (
        id: string,
        over: {
            organization_id?: string | null;
            namespace?: string;
            key?: string;
            scope?: string;
            user_id?: string | null;
        } = {},
    ): { ok: boolean; error?: string } => {
        const r = {
            organization_id: null as string | null,
            namespace: 'lifecycle',
            key: 'retention_overrides',
            scope: 'tenant',
            user_id: null as string | null,
            ...over,
        };
        try {
            db.prepare(
                'INSERT INTO sys_setting (id, organization_id, namespace, key, scope, user_id, value) ' +
                    'VALUES (?,?,?,?,?,?,?)',
            ).run(id, r.organization_id, r.namespace, r.key, r.scope, r.user_id, '"v"');
            return { ok: true };
        } catch (e) {
            return { ok: false, error: e instanceof Error ? e.message : String(e) };
        }
    };

    beforeEach(() => {
        db = new DatabaseSync(':memory:');
        db.exec(`CREATE TABLE sys_setting (
            id TEXT PRIMARY KEY, organization_id TEXT, namespace TEXT, key TEXT,
            scope TEXT, user_id TEXT, value TEXT
        );`);
        db.exec(DECLARED_INDEX_DDL);
        exec = async (sql: string) => db.exec(sql);
    });

    afterEach(() => {
        db.close();
    });

    // ─────────────────────────────────────────────────────────────────────────
    // 1. The defect, on a real engine, before and after
    // ─────────────────────────────────────────────────────────────────────────

    it('BEFORE: the declared index constrains nothing on the tenant and global layers', () => {
        // The card's measurement, reproduced against the real declared DDL. Both
        // inserts land: SQL UNIQUE treats the two NULL `user_id`s as distinct.
        expect(insert('a', { organization_id: 'org_jia' }).ok).toBe(true);
        expect(insert('b', { organization_id: 'org_jia' }).ok).toBe(true);
        expect(insert('g1', { scope: 'global', key: 'smtp_host' }).ok).toBe(true);
        expect(insert('g2', { scope: 'global', key: 'smtp_host' }).ok).toBe(true);
        expect(rowCount()).toBe(4);

        // The control that identifies the mechanism: with a non-NULL user_id the
        // very same rows ARE constrained. It is the NULL, not the layer.
        expect(insert('u1', { organization_id: 'org_jia', scope: 'user', user_id: 'usr_1' }).ok).toBe(true);
        expect(insert('u2', { organization_id: 'org_jia', scope: 'user', user_id: 'usr_1' }).ok).toBe(false);
    });

    it('AFTER: a same-organization tenant-scope duplicate is refused', async () => {
        expect(await ensureSysSettingIdentityIndex(exec)).toEqual({ status: 'created' });

        expect(insert('a', { organization_id: 'org_jia' }).ok).toBe(true);
        const dup = insert('b', { organization_id: 'org_jia' });
        expect(dup.ok).toBe(false);
        expect(dup.error).toContain(SYS_SETTING_IDENTITY_INDEX_NAME);
    });

    it('AFTER: rows with NO organization are exempt — the organization key part is plain (ADR-0131 D1)', async () => {
        // The platform layer lives in `sys_platform_setting` since the
        // organization-ownership ceremony (ADR-0131 D7), and the tenant column
        // is NOT NULL, so this index keys `organization_id` plain: SQL's
        // NULL-distinct UNIQUE leaves the NULL-organization rows a pre-18 store
        // may still hold unconstrained, as the driver's own index does.
        await ensureSysSettingIdentityIndex(exec);

        expect(insert('g1', { scope: 'global', namespace: 'mail', key: 'smtp_host' }).ok).toBe(true);
        expect(insert('g2', { scope: 'global', namespace: 'mail', key: 'smtp_host' }).ok).toBe(true);
        expect(insert('n1', { namespace: 'mail', key: 'smtp_host' }).ok).toBe(true);
        expect(insert('n2', { namespace: 'mail', key: 'smtp_host' }).ok).toBe(true);
        // Control: the same tenant-scope pair, NULL user_id, inside ONE
        // organization is refused — the user_id fold is what this index adds.
        expect(insert('o1', { organization_id: 'org_jia', namespace: 'mail', key: 'smtp_host' }).ok).toBe(true);
        const dup = insert('o2', { organization_id: 'org_jia', namespace: 'mail', key: 'smtp_host' });
        expect(dup.ok).toBe(false);
        expect(dup.error).toContain(SYS_SETTING_IDENTITY_INDEX_NAME);
    });

    it('AFTER (anti-vacuity): the key stays PER-ORGANIZATION — two organizations may hold it', async () => {
        // The tightening must not become the installation-wide constraint #8555
        // just finished relaxing. Without this, "duplicates are refused" would
        // also be satisfied by a strictly worse index.
        await ensureSysSettingIdentityIndex(exec);

        expect(insert('a', { organization_id: 'org_jia' }).ok).toBe(true);
        expect(insert('b', { organization_id: 'org_yi' }).ok).toBe(true);
    });

    it('AFTER: the user layer is unchanged — same user refused, different user allowed', async () => {
        await ensureSysSettingIdentityIndex(exec);

        expect(insert('u1', { organization_id: 'org_jia', scope: 'user', user_id: 'usr_1' }).ok).toBe(true);
        expect(insert('u2', { organization_id: 'org_jia', scope: 'user', user_id: 'usr_1' }).ok).toBe(false);
        expect(insert('u3', { organization_id: 'org_jia', scope: 'user', user_id: 'usr_2' }).ok).toBe(true);
    });

    it('AFTER: the scope column still separates the layers', async () => {
        // `scope` is a key column, so one (namespace, key) may hold one row per
        // layer. A tightening that collapsed the layers would break the cascade.
        await ensureSysSettingIdentityIndex(exec);

        expect(insert('t', { organization_id: 'org_jia', scope: 'tenant' }).ok).toBe(true);
        expect(insert('g', { organization_id: 'org_jia', scope: 'global' }).ok).toBe(true);
        expect(
            insert('u', { organization_id: 'org_jia', scope: 'user', user_id: 'usr_1' }).ok,
        ).toBe(true);
    });

    // ─────────────────────────────────────────────────────────────────────────
    // 2. The index that ends up on the table
    // ─────────────────────────────────────────────────────────────────────────

    it('claims the DECLARED name, so a later boot never re-imposes the NULL-distinct form', async () => {
        await ensureSysSettingIdentityIndex(exec);

        // `syncDeclaredIndexes` skips by name — the slot being occupied by THIS
        // definition is the entire durability mechanism.
        //
        // Compared against the builder's own output rather than a hand-written
        // string, so the two can never drift; `sqlite_master` records the
        // statement verbatim EXCEPT for the `IF NOT EXISTS` clause, which it
        // normalizes away.
        expect(indexDdl(SYS_SETTING_IDENTITY_INDEX_NAME)).toBe(
            buildSysSettingIdentityIndexSql(SYS_SETTING_IDENTITY_INDEX_NAME).replace(
                'IF NOT EXISTS ',
                '',
            ),
        );
        expect(indexNames()).toEqual([SYS_SETTING_IDENTITY_INDEX_NAME]);
    });

    it('an 18.0 index under the declared name (COALESCE organization) is rebuilt to the plain key', async () => {
        // ADR-0131 D1: a store an earlier release built carries the NULL-safe
        // organization key part; the run replaces the definition, so the key
        // converges on the driver's plain form.
        db.exec(`DROP INDEX ${SYS_SETTING_IDENTITY_INDEX_NAME}`);
        db.exec(DECLARED_INDEX_DDL_18_0);

        expect(await ensureSysSettingIdentityIndex(exec)).toEqual({ status: 'created' });
        expect(indexDdl(SYS_SETTING_IDENTITY_INDEX_NAME)).toBe(
            buildSysSettingIdentityIndexSql(SYS_SETTING_IDENTITY_INDEX_NAME).replace('IF NOT EXISTS ', ''),
        );
        expect(indexDdl(SYS_SETTING_IDENTITY_INDEX_NAME)).not.toMatch(/__global__/);
        expect(indexNames()).toEqual([SYS_SETTING_IDENTITY_INDEX_NAME]);
    });

    it('leaves no probe index behind', async () => {
        await ensureSysSettingIdentityIndex(exec);
        expect(indexDdl(SYS_SETTING_IDENTITY_PROBE_INDEX_NAME)).toBeUndefined();
    });

    it('is idempotent — a second run leaves a byte-identical definition', async () => {
        await ensureSysSettingIdentityIndex(exec);
        const first = indexDdl(SYS_SETTING_IDENTITY_INDEX_NAME);
        expect(await ensureSysSettingIdentityIndex(exec)).toEqual({ status: 'created' });
        expect(indexDdl(SYS_SETTING_IDENTITY_INDEX_NAME)).toBe(first);
    });

    it('the table itself is untouched — the rows keep their NULLs', async () => {
        insert('a', { organization_id: 'org_jia' });
        await ensureSysSettingIdentityIndex(exec);

        // ADR-0120 D3's invariant, kept for `user_id`: only the INDEX folds NULL into a bucket. A
        // sentinel that reached storage would be a silent data rewrite.
        expect(rowCount()).toBe(1);
        expect(
            (db.prepare('SELECT user_id, organization_id FROM sys_setting WHERE id=?').get('a') as {
                user_id: unknown;
                organization_id: unknown;
            }),
        ).toEqual({ user_id: null, organization_id: 'org_jia' });
        expect(db.prepare("SELECT COUNT(*) AS n FROM sys_setting WHERE user_id = ''").get()).toEqual({
            n: 0,
        });
    });

    // ─────────────────────────────────────────────────────────────────────────
    // 3. Refuse-to-migrate — the maintainer's ruling, on a duplicate-carrying
    //    database (2026-08-14: never keep-newest)
    // ─────────────────────────────────────────────────────────────────────────

    describe('a database that already accumulated duplicates', () => {
        beforeEach(() => {
            // Exactly what the void constraint has been permitting all along.
            insert('d1', { organization_id: 'org_jia' });
            insert('d2', { organization_id: 'org_jia' });
        });

        it('refuses, and DELETES NOTHING', async () => {
            const result = await ensureSysSettingIdentityIndex(exec);

            expect(result.status).toBe('conflict');
            // The ruling, asserted as behaviour rather than as a comment: both
            // admin-authored rows survive, in their original form.
            expect(rowCount()).toBe(2);
            expect(
                (db.prepare('SELECT id FROM sys_setting ORDER BY id').all() as Array<{ id: string }>).map(
                    (r) => r.id,
                ),
            ).toEqual(['d1', 'd2']);
        });

        it('leaves the PREVIOUS index in place, byte for byte, and still enforcing', async () => {
            await ensureSysSettingIdentityIndex(exec);

            expect(indexDdl(SYS_SETTING_IDENTITY_INDEX_NAME)).toBe(DECLARED_INDEX_DDL);
            expect(indexDdl(SYS_SETTING_IDENTITY_PROBE_INDEX_NAME)).toBeUndefined();
            // Not merely present — still doing its job on the limb it did cover.
            expect(insert('u1', { organization_id: 'org_jia', scope: 'user', user_id: 'usr_1' }).ok).toBe(
                true,
            );
            expect(insert('u2', { organization_id: 'org_jia', scope: 'user', user_id: 'usr_1' }).ok).toBe(
                false,
            );
        });

        it('reports at ERROR, naming what is not enforced, the refusal, and the row query', async () => {
            const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn() };
            // [#26630] A seam that ANSWERS a SELECT the way the driver's does, so
            // the conflict's count has rows to read (`db.exec` returns nothing).
            const answering: IndexExec = async (sql: string) =>
                /^\s*SELECT/i.test(sql) ? db.prepare(sql).all() : db.exec(sql);
            await ensureSysSettingIdentityIndex(answering, logger);

            // `error`, not `warn`: the platform keeps looking healthy while a row
            // identity it states it enforces is void (AGENTS.md durability rule).
            expect(logger.error).toHaveBeenCalledTimes(1);
            expect(logger.warn).not.toHaveBeenCalled();
            const [message] = logger.error.mock.calls[0]!;
            expect(message).toContain(SYS_SETTING_IDENTITY_INDEX_NAME);
            expect(message).toContain('The previous index is left in place');
            // [#26630] With its size: keys and rows, and no value of any row.
            expect(message).toContain('(1 duplicated key, held by 2 rows)');
            expect(message).not.toContain('"v"');
            expect(message).toContain('no row is discarded automatically');
            expect(message).toContain(buildSysSettingDuplicateProbeSql());
            expect(message).toContain('os migrate duplicates');
            // The repointing (#8725) is only done if the FALSE referral is gone.
            expect(message).not.toContain('os migrate plan');
            // A SQLite/PostgreSQL reader gets the bare spelling; the MySQL one
            // goes to a MySQL reader only (next case).
            expect(message).not.toContain(buildSysSettingDuplicateProbeSqlMysql());
        });

        it('[#41873] a MySQL conflict prints the MySQL-spelled row query — the bare one is ERROR 1064 there', async () => {
            // Since MySQL 8.0.13+ builds the index, real rows block the probe on
            // MySQL too, and `key` is reserved there. The verdict is reached by
            // the classifier on MySQL's own error, as the live suite measures.
            const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn() };
            const mysqlConflict: IndexExec = async (sql: string) => {
                if (/information_schema\.tables/.test(sql)) return [[{ 1: 1 }], []];
                if (/information_schema\.statistics/.test(sql)) return [[], []];
                if (/^CREATE UNIQUE INDEX/.test(sql)) {
                    throw Object.assign(new Error("Duplicate entry 'x' for key 'sys_setting.idx_sys_setting_identity_probe'"), {
                        code: 'ER_DUP_ENTRY',
                        errno: 1062,
                    });
                }
                if (/^SELECT COUNT/.test(sql)) return [[{ duplicate_keys: 1, duplicate_rows: 2 }], []];
                return [[], []];
            };
            const result = await ensureSysSettingIdentityIndex(mysqlConflict, logger, { client: 'mysql2' });

            expect(result.status).toBe('conflict');
            const [message] = logger.error.mock.calls[0]!;
            expect(message).toContain(buildSysSettingDuplicateProbeSqlMysql());
            expect(message).not.toContain(buildSysSettingDuplicateProbeSql());
        });

        it('the shipped query lists the offending rows, on the folded key', () => {
            const rows = db.prepare(buildSysSettingDuplicateProbeSql()).all() as Array<
                Record<string, unknown>
            >;

            // `organization_id` is a plain key part since ADR-0131 D1, so it is
            // projected bare under its own name; only `user_id` is folded.
            expect(rows).toEqual([
                {
                    organization_id: 'org_jia',
                    namespace: 'lifecycle',
                    key: 'retention_overrides',
                    scope: 'tenant',
                    user_id_key: '',
                    duplicate_rows: 2,
                },
            ]);
        });

        it('does not list organization-less twins: the plain organization key part never refuses them (ADR-0131 D1)', () => {
            // A pre-18 table's rows with no organization share a NULL key part,
            // so the index exempts them; listing them would send an operator
            // after duplicates the constraint does not see.
            expect(insert('n1', { organization_id: null, scope: 'tenant' }).ok).toBe(true);
            expect(insert('n2', { organization_id: null, scope: 'tenant' }).ok).toBe(true);
            const rows = db.prepare(buildSysSettingDuplicateProbeSql()).all() as Array<Record<string, unknown>>;
            expect(rows.map((r) => r.organization_id)).toEqual(['org_jia']);
            db.prepare("DELETE FROM sys_setting WHERE id IN ('n1', 'n2')").run();
        });

        it('keeps refusing until an operator resolves it — and then converges', async () => {
            expect((await ensureSysSettingIdentityIndex(exec)).status).toBe('conflict');
            // The operator's decision, made by the operator.
            db.prepare('DELETE FROM sys_setting WHERE id=?').run('d2');
            expect(await ensureSysSettingIdentityIndex(exec)).toEqual({ status: 'created' });
        });
    });

    // ─────────────────────────────────────────────────────────────────────────
    // 4. The SQL, pinned
    // ─────────────────────────────────────────────────────────────────────────

    describe('the statements', () => {
        it('folds exactly the one nullable non-tenant key column, with the precedent’s sentinel', () => {
            // '' is `ensureOverlayIndex`'s spelling for a non-tenant nullable
            // discriminator, and not this module's to choose: editing it
            // re-partitions the index. `organization_id` takes no sentinel since
            // ADR-0131 D1 — the tenant column is NOT NULL and the driver keys it
            // plain, so ADR-0120 D3's '__global__' fold is gone from this key.
            expect(SYS_SETTING_NULL_SENTINELS).toEqual({ user_id: '' });
            expect(sysSettingIdentityKeyParts()).toEqual([
                'organization_id',
                'namespace',
                'key',
                'scope',
                "COALESCE(user_id, '')",
            ]);
        });

        it('keys on the driver’s normalized column order — tenant column first', () => {
            expect(SYS_SETTING_IDENTITY_INDEX_COLUMNS).toEqual([
                'organization_id',
                'namespace',
                'key',
                'scope',
                'user_id',
            ]);
        });

        it('builds an UNRESTRICTED unique index — this table has no active-row subset', () => {
            expect(buildSysSettingIdentityIndexSql(SYS_SETTING_IDENTITY_INDEX_NAME)).toBe(
                'CREATE UNIQUE INDEX IF NOT EXISTS ' +
                    'uniq_sys_setting_organization_id_namespace_key_scope_user_id ON sys_setting ' +
                    "(organization_id, namespace, key, scope, COALESCE(user_id, ''))",
            );
            expect(buildSysSettingIdentityIndexSql(SYS_SETTING_IDENTITY_INDEX_NAME)).not.toMatch(/where/i);
        });

        it('[#41873] MySQL gets its own statement: one functional key part over the digest of the same key parts', () => {
            // Byte pin for a reviewer to read against MySQL's manual; whether it
            // BUILDS is a server's answer, measured in the live-mysql suite.
            expect(buildSysSettingIdentityIndexSql(SYS_SETTING_IDENTITY_INDEX_NAME, 'mysql2')).toBe(
                'CREATE UNIQUE INDEX `uniq_sys_setting_organization_id_namespace_key_scope_user_id` ON `sys_setting` ' +
                    "((UNHEX(SHA2(CONCAT(`organization_id`, 0x1f, `namespace`, 0x1f, `key`, 0x1f, `scope`, 0x1f, " +
                    "COALESCE(`user_id`, '')), 256))))",
            );
            expect(buildSysSettingIdentityIndexSql(SYS_SETTING_IDENTITY_INDEX_NAME, 'mysql')).toBe(
                buildSysSettingIdentityIndexSql(SYS_SETTING_IDENTITY_INDEX_NAME, 'mysql2'),
            );
            // Every other dialect keeps the statement it had, byte for byte.
            for (const client of [undefined, 'pg', 'sqlite3', 'better-sqlite3']) {
                expect(buildSysSettingIdentityIndexSql(SYS_SETTING_IDENTITY_INDEX_NAME, client)).toBe(
                    buildSysSettingIdentityIndexSql(SYS_SETTING_IDENTITY_INDEX_NAME),
                );
            }
        });

        it('the index name is the DECLARED one, on the 60-character boundary', () => {
            // One more character and the driver emits a sha1-suffixed truncation
            // instead, and this constant would silently stop naming the declared
            // index — the failure that makes the whole migration a no-op.
            expect(SYS_SETTING_IDENTITY_INDEX_NAME).toBe(
                'uniq_sys_setting_organization_id_namespace_key_scope_user_id',
            );
            expect(SYS_SETTING_IDENTITY_INDEX_NAME).toHaveLength(60);
        });

        it('the probe name fits every dialect’s identifier limit', () => {
            // PostgreSQL truncates at 63 bytes and MySQL errors at 64, so the
            // usual `<declared>_probe` spelling — 66 here — is not available.
            expect(SYS_SETTING_IDENTITY_PROBE_INDEX_NAME.length).toBeLessThanOrEqual(63);
            expect(SYS_SETTING_IDENTITY_PROBE_INDEX_NAME).not.toBe(SYS_SETTING_IDENTITY_INDEX_NAME);
        });

        it('the duplicate query groups by exactly the index’s own key parts', () => {
            const sql = buildSysSettingDuplicateProbeSql();
            expect(sql).toContain(`GROUP BY ${sysSettingIdentityKeyParts().join(', ')}`);
            // Every folded column is projected through its OWN coalesce, never
            // bare: PostgreSQL rejects a bare projection of a column that appears
            // in GROUP BY only inside an expression (#6772), and this query has
            // to be legal on both dialects that can build the index. A PLAIN key
            // part (`organization_id` since ADR-0131 D1) is grouped bare, so it
            // is projected bare — and never through a coalesce it is not keyed by.
            expect(sql).toContain("COALESCE(user_id, '') AS user_id_key");
            expect(sql).not.toMatch(/SELECT user_id,|, user_id,/);
            expect(sql).toMatch(/^SELECT organization_id, /);
            expect(sql).not.toContain('__global__');
        });

        // ─────────────────────────────────────────────────────────────────────
        // #9434 — the MySQL spelling of that same query.
        //
        // ⚠️ Nothing in THIS file can prove the statement parses on MySQL: the
        // suite runs on SQLite, which accepts backticks (MySQL compatibility)
        // and also accepted the broken bare form, so a green run here is
        // compatible with the defect being fully present. That proof lives in
        // `sys-setting-identity-index.live-mysql.test.ts`, which runs the
        // statement on a real server. What these assertions add is the half a
        // live server cannot check — that the two spellings describe the SAME
        // key — plus a byte pin a reviewer can read against MySQL's manual.
        // ─────────────────────────────────────────────────────────────────────
        it('the MySQL spelling quotes EVERY identifier, and leaves the bare one untouched', () => {
            expect(buildSysSettingDuplicateProbeSqlMysql()).toBe(
                'SELECT `organization_id`, ' +
                    '`namespace`, `key`, `scope`, COALESCE(`user_id`, \'\') AS `user_id_key`, ' +
                    'COUNT(*) AS `duplicate_rows` FROM `sys_setting` ' +
                    'WHERE `organization_id` IS NOT NULL AND `namespace` IS NOT NULL AND `key` IS NOT NULL AND `scope` IS NOT NULL ' +
                    'GROUP BY `organization_id`, `namespace`, `key`, ' +
                    '`scope`, COALESCE(`user_id`, \'\') HAVING COUNT(*) > 1',
            );
            // The bare builder is the package's existing surface and several
            // callers execute it on SQLite/PostgreSQL — adding a variant must
            // not have moved it.
            expect(buildSysSettingDuplicateProbeSql()).toBe(
                'SELECT organization_id, ' +
                    "namespace, key, scope, COALESCE(user_id, '') AS user_id_key, " +
                    'COUNT(*) AS duplicate_rows FROM sys_setting ' +
                    'WHERE organization_id IS NOT NULL AND namespace IS NOT NULL AND key IS NOT NULL AND scope IS NOT NULL ' +
                    'GROUP BY organization_id, namespace, key, scope, ' +
                    "COALESCE(user_id, '') HAVING COUNT(*) > 1",
            );
            // No identifier left bare — not a list of MySQL's reserved words,
            // which is version-dependent, but the rule that makes such a list
            // unnecessary (#9381's lesson, carried forward).
            expect(buildSysSettingDuplicateProbeSqlMysql()).not.toMatch(/[ ,(]key\b/);
            expect(buildSysSettingDuplicateProbeSqlMysql()).not.toMatch(/FROM sys_setting/);
        });

        it('differs from the bare spelling ONLY in the quoting — same key, same query', () => {
            // Strip the backticks and the MySQL statement must be the bare one,
            // character for character. This is the invariant a hand-written
            // second statement would break: the two would drift into grouping by
            // different keys and the operator's list would stop matching what
            // the index rejects.
            expect(buildSysSettingDuplicateProbeSqlMysql().replace(/`/g, '')).toBe(
                buildSysSettingDuplicateProbeSql(),
            );
        });

        it('and returns the same rows — the folded key survives the re-spelling', () => {
            // SQLite takes backticks too, so it can answer the EQUIVALENCE
            // question (do both spellings select the same thing?) even though it
            // cannot answer the parse question for MySQL.
            const dup = { namespace: 'lifecycle', key: 'retention_overrides', scope: 'tenant' };
            insert('m1', { ...dup, organization_id: 'org_jia' });
            insert('m2', { ...dup, organization_id: 'org_jia' });

            const bare = db.prepare(buildSysSettingDuplicateProbeSql()).all();
            const mysql = db.prepare(buildSysSettingDuplicateProbeSqlMysql()).all();

            expect(mysql).toEqual(bare);
            expect(bare).toEqual([
                {
                    organization_id: 'org_jia',
                    namespace: 'lifecycle',
                    key: 'retention_overrides',
                    scope: 'tenant',
                    user_id_key: '',
                    duplicate_rows: 2,
                },
            ]);
        });
    });

    // ─────────────────────────────────────────────────────────────────────────
    // 5. The hosts where there is nothing to do — and nothing to say
    // ─────────────────────────────────────────────────────────────────────────

    describe('composition and dialect', () => {
        it('no sys_setting table: a silent no-op, not a degradation report', async () => {
            const bare = new DatabaseSync(':memory:');
            const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn() };
            const statements: string[] = [];
            const bareExec: IndexExec = async (sql: string) => {
                statements.push(sql);
                return bare.exec(sql);
            };

            expect(await ensureSysSettingIdentityIndex(bareExec, logger)).toEqual({ status: 'absent' });
            // `service-settings` is optional, so this is an ordinary kernel
            // composition — reporting it every boot is how the real degradation
            // lines below stop being read.
            expect(logger.error).not.toHaveBeenCalled();
            expect(logger.warn).not.toHaveBeenCalled();
            // And nothing was issued at the database beyond the presence probe.
            expect(statements).toEqual([buildSysSettingPresenceSql()]);
            bare.close();
        });

        it('the presence probe reads no rows and writes nothing', () => {
            insert('a', { organization_id: 'org_jia' });
            expect(db.prepare(buildSysSettingPresenceSql()).all()).toEqual([]);
            expect(rowCount()).toBe(1);
        });

        it('no raw-SQL driver: a no-op', async () => {
            const logger = { error: vi.fn(), warn: vi.fn() };
            expect(await ensureSysSettingIdentityIndex(undefined, logger)).toEqual({
                status: 'no-driver',
            });
            expect(logger.error).not.toHaveBeenCalled();
            expect(logger.warn).not.toHaveBeenCalled();
        });

        it('a dialect that rejects functional key parts: degraded, previous index intact', async () => {
            const logger = { error: vi.fn(), warn: vi.fn() };
            const refusing: IndexExec = async (sql: string) => {
                if (/^CREATE UNIQUE INDEX/i.test(sql)) {
                    throw new Error("You have an error in your SQL syntax near '(COALESCE'");
                }
                return db.exec(sql);
            };

            const result = await ensureSysSettingIdentityIndex(refusing, logger);

            expect(result.status).toBe('unsupported');
            expect(indexDdl(SYS_SETTING_IDENTITY_INDEX_NAME)).toBe(DECLARED_INDEX_DDL);
            const [message] = logger.error.mock.calls[0]!;
            expect(message).toContain('stays NULL-distinct on user_id');
            // #9434: this arm is reached on MySQL/MariaDB by construction, so the
            // one remedy it offers has to be spelled for MySQL — `key` is
            // reserved there and the bare form is ERROR 1064, i.e. no remedy at
            // all. The negative is the half that would have caught the defect:
            // the old message contained the bare statement and read fine.
            expect(message).toContain(buildSysSettingDuplicateProbeSqlMysql());
            expect(message).not.toContain(buildSysSettingDuplicateProbeSql());
            // [#41873] The cause it names is the one that can be true where
            // this arm is reached: no functional key part on this server. It no
            // longer tells a MySQL 8.0.13+ operator that MySQL cannot do it.
            expect(message).toContain('MySQL has them since 8.0.13, MariaDB since 10.3');
            expect(message).toContain('Upgrade to MySQL 8.0.13+ or MariaDB 10.3+');
            expect(message).not.toContain('there is no in-dialect fix');
        });

        it('an unclassifiable failure is still reported at error, with the previous index kept', async () => {
            const logger = { error: vi.fn(), warn: vi.fn() };
            const broken: IndexExec = async (sql: string) => {
                if (/^CREATE UNIQUE INDEX/i.test(sql)) throw new Error('disk I/O error');
                return db.exec(sql);
            };

            expect((await ensureSysSettingIdentityIndex(broken, logger)).status).toBe('failed');
            expect(indexDdl(SYS_SETTING_IDENTITY_INDEX_NAME)).toBe(DECLARED_INDEX_DDL);
            expect(logger.error).toHaveBeenCalledTimes(1);
        });
    });

    // ─────────────────────────────────────────────────────────────────────────
    // 6. The seam
    // ─────────────────────────────────────────────────────────────────────────

    describe('resolveSysSettingIndexExec', () => {
        it('asks which driver owns sys_setting, not the engine-wide default', async () => {
            const owner = { raw: vi.fn(async () => 'owned') };
            const engine = {
                getDriverForObject: vi.fn(() => owner),
                driver: { raw: vi.fn(async () => 'default') },
            };

            const resolved = resolveSysSettingIndexExec(engine);
            await resolved?.('SELECT 1');

            expect(engine.getDriverForObject).toHaveBeenCalledWith(SYS_SETTING_TABLE);
            // Both doubles offer only `raw`, so the fallback limb is the one
            // that runs and the OWNER-vs-default question this case exists for
            // is unaffected by the execute-first flip. Bindings are now passed
            // positionally to `raw` too (`./driver-exec.ts`), hence the `[]`.
            expect(owner.raw).toHaveBeenCalledWith('SELECT 1', []);
            expect(engine.driver.raw).not.toHaveBeenCalled();
        });

        it('returns undefined on a host with no raw-SQL-capable driver', () => {
            expect(resolveSysSettingIndexExec({ getDriverForObject: () => ({}) })).toBeUndefined();
            expect(resolveSysSettingIndexExec(undefined)).toBeUndefined();
        });

        it('does not throw when the engine rejects a driver lookup', () => {
            // `ObjectQL.getDriver` throws rather than returning undefined; a boot
            // hook must not inherit that.
            expect(
                resolveSysSettingIndexExec({
                    getDriverForObject: () => {
                        throw new Error('No driver available');
                    },
                }),
            ).toBeUndefined();
        });
    });
});
