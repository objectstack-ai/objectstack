// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { DatabaseSync } from 'node:sqlite';

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

import {
    buildMysqlDigestUniqueIndexSql,
    classifyIndexFailure,
    comparablePostgresIndexKey,
    countDuplicateKeys,
    describeDuplicateKeys,
    dropIndexQuietly,
    logProblem,
    probeThenReplaceIndex,
    readFunctionalKeyObstacle,
    readIndexStanding,
    reportRetiredShadowColumn,
    type IndexExec,
} from './partial-index-probe.js';
import type { IndexMigrationLogger } from './partial-index-probe.js';
import { buildNotificationPreferenceIdentityIndexSql } from './notification-preference-identity-index.js';
import { buildOverlayIndexSql } from './overlay-index.js';
import { buildSysSettingIdentityIndexSql } from './sys-setting-identity-index.js';

/**
 * The probe-first order, tested where it lives (#6418).
 *
 * Both migrations in this directory delegate their DDL sequence here, so the
 * ORDER is asserted once — against a real SQLite database — rather than
 * inferred twice from each caller's outcomes.
 */
describe('probe-first partial index replacement (#6418)', () => {
    let db: DatabaseSync;
    let exec: IndexExec;

    const REAL = 'idx_probe_real';
    const PROBE = 'idx_probe_probe';
    const EXISTING_DDL = 'CREATE UNIQUE INDEX `idx_probe_real` on `t` (`k`)';

    const buildSql = (indexName: string): string =>
        `CREATE UNIQUE INDEX IF NOT EXISTS ${indexName} ON t (COALESCE(k, '')) WHERE live = 1`;

    const indexDdl = (name: string): string | undefined =>
        (db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND name=?").get(name) as
            | { sql?: string }
            | undefined)?.sql ?? undefined;

    beforeEach(() => {
        db = new DatabaseSync(':memory:');
        db.exec('CREATE TABLE t (id TEXT PRIMARY KEY, k TEXT, live INTEGER);');
        db.exec(EXISTING_DDL);
        exec = async (sql: string) => db.exec(sql);
    });

    afterEach(() => {
        db.close();
    });

    it('builds under the probe name FIRST, and only then claims the real one', async () => {
        const seen: string[] = [];
        const recording: IndexExec = async (sql: string) => {
            seen.push(sql);
            return db.exec(sql);
        };

        const outcome = await probeThenReplaceIndex(recording, {
            indexName: REAL,
            probeIndexName: PROBE,
            buildSql,
        });

        expect(outcome).toEqual({ status: 'created' });
        // The real name is never mentioned until the probe has been built AND
        // dropped — that ordering IS the fix.
        const firstRealMention = seen.findIndex((sql) => sql.includes(REAL));
        const probeCreate = seen.findIndex((sql) => sql.startsWith('CREATE') && sql.includes(PROBE));
        expect(probeCreate).toBeGreaterThanOrEqual(0);
        expect(firstRealMention).toBeGreaterThan(probeCreate);
        expect(seen[firstRealMention]).toContain('DROP INDEX IF EXISTS');
        // No probe residue survives.
        expect(indexDdl(PROBE)).toBeUndefined();
        expect(indexDdl(REAL)!.toLowerCase()).toContain('where live = 1');
    });

    it('a failed probe touches NOTHING — the previous index is byte-for-byte intact', async () => {
        // Two live rows sharing a key: the tighter index cannot be built.
        db.prepare('INSERT INTO t (id, k, live) VALUES (?,?,?)').run('a', null, 1);
        db.prepare('INSERT INTO t (id, k, live) VALUES (?,?,?)').run('b', null, 1);

        const outcome = await probeThenReplaceIndex(exec, {
            indexName: REAL,
            probeIndexName: PROBE,
            buildSql,
        });

        expect(outcome.status).toBe('conflict');
        expect(outcome.failedAt).toBe('probe');
        expect(outcome.detail).toContain('UNIQUE constraint failed');
        expect(indexDdl(REAL)).toEqual(EXISTING_DDL);
        expect(indexDdl(PROBE)).toBeUndefined();
    });

    it('clears probe residue left by a process that died mid-probe', async () => {
        db.exec(`CREATE INDEX ${PROBE} ON t (id)`);

        const outcome = await probeThenReplaceIndex(exec, {
            indexName: REAL,
            probeIndexName: PROBE,
            buildSql,
        });

        expect(outcome.status).toBe('created');
        expect(indexDdl(PROBE)).toBeUndefined();
    });

    it('distinguishes a post-probe rebuild failure, the one branch that CAN leave the name empty', async () => {
        const racing: IndexExec = async (sql: string) => {
            if (sql.includes(REAL) && sql.startsWith('CREATE')) throw new Error('database is locked');
            return db.exec(sql);
        };

        const outcome = await probeThenReplaceIndex(racing, {
            indexName: REAL,
            probeIndexName: PROBE,
            buildSql,
        });

        expect(outcome.status).toBe('failed');
        expect(outcome.failedAt).toBe('replace');
        expect(indexDdl(REAL)).toBeUndefined();
    });

    it('never throws, whatever the driver does', async () => {
        const hostile: IndexExec = async () => {
            throw new Error('connection reset');
        };

        await expect(
            probeThenReplaceIndex(hostile, { indexName: REAL, probeIndexName: PROBE, buildSql }),
        ).resolves.toEqual({ status: 'failed', detail: 'connection reset', failedAt: 'probe' });
        // …including a driver that rejects with a non-Error.
        const weird: IndexExec = async () => Promise.reject('just a string');
        const outcome = await probeThenReplaceIndex(weird, {
            indexName: REAL,
            probeIndexName: PROBE,
            buildSql,
        });
        expect(outcome.detail).toBe('just a string');
    });

    it('dropIndexQuietly swallows the dialects that have no IF EXISTS form', async () => {
        const mysqlish: IndexExec = vi.fn(async () => {
            throw new Error("You have an error in your SQL syntax near 'IF EXISTS'");
        });
        await expect(dropIndexQuietly(mysqlish, REAL)).resolves.toBeUndefined();
        expect(mysqlish).toHaveBeenCalledWith(`DROP INDEX IF EXISTS ${REAL}`);
    });

    it('classifies data conflicts ahead of dialect refusals', () => {
        // MySQL's duplicate message mentions the key, so the data verdict has to
        // win or a real conflict reads as "no partial index support here".
        expect(classifyIndexFailure("Duplicate entry 'a-b' for key 'idx_probe_real'")).toBe('conflict');
        expect(classifyIndexFailure('UNIQUE constraint failed: t.k')).toBe('conflict');
        expect(classifyIndexFailure('duplicate key value violates unique constraint')).toBe('conflict');
        expect(classifyIndexFailure('near "WHERE": syntax error')).toBe('unsupported');
        expect(classifyIndexFailure('Functional index on a column is not supported')).toBe('unsupported');
        expect(classifyIndexFailure('disk I/O error')).toBe('failed');
    });

    /**
     * #6699 — the substance of the migration onto `@objectstack/types`'
     * `isUniqueViolationError`: the conflict is judged on the channels the
     * driver actually wrote it to, not on prose alone.
     *
     * Every message below is deliberately USELESS — none carries a word any
     * unique-violation vocabulary's message limb looks for — so each case can
     * pass ONLY by reading `code` / `errno`. The second assertion in each case
     * proves that: run the same prose through the classifier on its own and the
     * verdict is `failed`, which is what this module answered for all of them
     * while it carried its own message-only regex.
     */
    it.each([
        ['a SQLite extended result code', { code: 'SQLITE_CONSTRAINT_UNIQUE' }],
        ["mysql2's symbolic name", { code: 'ER_DUP_ENTRY' }],
        ['a bare MySQL errno', { errno: 1062 }],
        ['a Postgres SQLSTATE', { code: '23505' }],
    ])('reads a conflict off %s when the message says nothing (#6699)', (_label, channels) => {
        const error = Object.assign(new Error('insert failed'), channels);
        expect(classifyIndexFailure(error)).toBe('conflict');
        expect(classifyIndexFailure(error.message)).toBe('failed');
    });

    it('follows a pooled wrapper down to the cause (#6699)', () => {
        // Pool and query-builder layers re-throw with the original attached, so
        // the only copy of the condition is one step down.
        const wrapped = Object.assign(new Error('Write failed'), {
            cause: Object.assign(new Error('insert failed'), { code: '23505' }),
        });
        expect(classifyIndexFailure(wrapped)).toBe('conflict');
        expect(classifyIndexFailure(wrapped.message)).toBe('failed');
    });

    it('keeps the data verdict ahead of the dialect verdict on the OBJECT channel too (#6699)', () => {
        // The arm order, re-pinned where widening the input could have broken
        // it: a duplicate reported on `code`, wrapped by a layer whose prose is
        // a dialect refusal. Judged on the message alone this is `unsupported`
        // — "this database cannot build this index" for a real data conflict,
        // exactly the misreport the ordering exists to prevent.
        const both = Object.assign(new Error('near "WHERE": syntax error'), {
            code: 'SQLITE_CONSTRAINT_UNIQUE',
        });
        expect(classifyIndexFailure(both)).toBe('conflict');
        expect(classifyIndexFailure(both.message)).toBe('unsupported');
        // …and on a single string carrying both facts, unchanged since #6418.
        expect(
            classifyIndexFailure('near "WHERE": syntax error — duplicate key value violates unique constraint'),
        ).toBe('conflict');
    });

    // Each text and code as MySQL 8.0.46 and PostgreSQL 16.16 answered it to processes that built one probe index at once.
    it.each([
        ['MySQL, by code', Object.assign(new Error('refused'), { code: 'ER_DUP_KEYNAME', errno: 1061 })],
        ['MySQL, by text alone', "Duplicate key name 'idx_t_k_probe'"],
        ['MySQL, wrapped', Object.assign(new Error('the database refused to run a raw statement'), {
            cause: Object.assign(new Error("CREATE UNIQUE INDEX … - Duplicate key name 'idx_t_k_probe'"), { code: 'ER_DUP_KEYNAME', errno: 1061 }),
        })],
        ['PostgreSQL', Object.assign(new Error('duplicate key value violates unique constraint "pg_class_relname_nsp_index"'), { code: '23505' })],
    ])('an index name that is already taken is no conflict: %s', (_label, error) => {
        expect(classifyIndexFailure(error)).toBe('failed');
    });

    it.each([
        ['a stored value with those words, by code', Object.assign(new Error("Duplicate entry 'Duplicate key name 'x'' for key 't.u'"), { code: 'ER_DUP_ENTRY', errno: 1062 })],
        ['a stored value with those words, by text alone', "Duplicate entry 'Duplicate key name 'x'' for key 't.u'"],
        ['PostgreSQL, the index being built', Object.assign(new Error('could not create unique index "idx_t_k_probe"'), { code: '23505' })],
    ])('CONTROL a repeated row is still a conflict: %s', (_label, error) => {
        expect(classifyIndexFailure(error)).toBe('conflict');
    });

    it('a dialect refusal carrying its own code is still `unsupported` (#6699)', () => {
        // Widening the input from `string` to the error object must not blind
        // the second arm: MySQL's parse error has `code` and `errno` too, and
        // neither is a unique-violation signal, so the verdict has to come from
        // the message exactly as before.
        const parseError = Object.assign(
            new Error("You have an error in your SQL syntax ... near 'WHERE state'"),
            { code: 'ER_PARSE_ERROR', errno: 1064 },
        );
        expect(classifyIndexFailure(parseError)).toBe('unsupported');
        const io = Object.assign(new Error('disk I/O error'), { code: 'SQLITE_IOERR', errno: 10 });
        expect(classifyIndexFailure(io)).toBe('failed');
    });

    it('the probe hands the ERROR to the classifier, not its message (#6699)', async () => {
        // The threading pin, and the only test here that can see it: every
        // assertion above still passes if `probeThenReplaceIndex` keeps
        // unwrapping `err.message` before classifying. This one cannot — the
        // verdict exists nowhere but on `code`.
        const codeOnly: IndexExec = async (sql: string) => {
            if (sql.startsWith('CREATE')) {
                throw Object.assign(new Error('insert failed'), { code: 'SQLITE_CONSTRAINT_UNIQUE' });
            }
            return db.exec(sql);
        };

        const outcome = await probeThenReplaceIndex(codeOnly, {
            indexName: REAL,
            probeIndexName: PROBE,
            buildSql,
        });

        expect(outcome.status).toBe('conflict');
        expect(outcome.failedAt).toBe('probe');
        // `detail` is unchanged — still the driver's own prose, for the operator.
        expect(outcome.detail).toBe('insert failed');
        // The probe is what failed, so the previous index is untouched.
        expect(indexDdl(REAL)).toEqual(EXISTING_DDL);
        expect(indexDdl(PROBE)).toBeUndefined();
    });

    /* ────────────────────────────────────────────────────────────────────── *
     *  #6848 — the DIALECT arm walks `cause` to the same depth as the first
     * ────────────────────────────────────────────────────────────────────── */

    /** A neutral wrapper: matches NEITHER vocabulary, so it can only carry. */
    const wrap = (cause: unknown): Error => Object.assign(new Error('pool query failed'), { cause });

    /** `leaf` behind `depth` neutral wrappers (`depth: 0` is the leaf itself). */
    const nest = (depth: number, leaf: unknown): unknown =>
        depth === 0 ? leaf : wrap(nest(depth - 1, leaf));

    it('grades a WRAPPED dialect refusal `unsupported`, not `failed` (#6848)', () => {
        // The shape a pooled or query-builder layer produces: useless outer
        // prose, the dialect's actual answer one step down `cause`. Before this
        // the second arm stopped at the outer message and returned `failed` —
        // which costs `overlay-index` its fallback lookup index, because that
        // branch is reached on `unsupported` and nowhere else.
        const wrapped = Object.assign(new Error('Write failed'), {
            cause: new Error('near "WHERE": syntax error'),
        });
        expect(classifyIndexFailure(wrapped)).toBe('unsupported');
        // The control: the outer prose alone is still, correctly, `failed`.
        expect(classifyIndexFailure('Write failed')).toBe('failed');

        // …and the same for the functional-key-parts refusal, one layer deeper
        // and on a plain object rather than an Error.
        expect(classifyIndexFailure({ message: 'Write failed', cause: { cause: { message: 'Functional index on a column is not supported' } } })).toBe(
            'unsupported',
        );
    });

    it('keeps the data verdict ahead of the dialect verdict ACROSS the chain (#6848)', () => {
        // The inversion risk of widening the second arm: both arms now walk, so
        // the ordering has to hold at every depth, not just at the top. Outer
        // prose is a dialect refusal; the real condition is a conflict reported
        // on `code` two levels down. `conflict` must still win.
        const misleading = Object.assign(new Error('near "WHERE": syntax error'), {
            cause: wrap(Object.assign(new Error('insert failed'), { code: '23505' })),
        });
        expect(classifyIndexFailure(misleading)).toBe('conflict');
    });

    it('reads the dialect arm to exactly the depth the conflict arm reads (#6848)', () => {
        // The card's whole point, pinned as a PARITY rather than as a number:
        // whatever depth `isUniqueViolationError` reaches, this module's dialect
        // arm reaches the same one. Expressed this way the assertion survives a
        // deliberate change to the shared bound and still goes red the moment
        // the two arms drift apart again.
        const DEPTHS = [0, 1, 2, 3, 4, 5, 6];
        const dialectReach = DEPTHS.map(
            (d) => classifyIndexFailure(nest(d, new Error('near "WHERE": syntax error'))) === 'unsupported',
        );
        const conflictReach = DEPTHS.map(
            (d) =>
                classifyIndexFailure(nest(d, Object.assign(new Error('insert failed'), { code: '23505' }))) ===
                'conflict',
        );

        expect(dialectReach).toEqual(conflictReach);
        // …and the shared profile is the predicate's `MAX_CAUSE_DEPTH` of 4
        // counted from the thrown value, so the equality above cannot pass by
        // both arms reaching nothing (or everything).
        expect(dialectReach).toEqual([true, true, true, true, true, false, false]);
    });

    it('joins the chain with a newline, so no phrase is synthesised across a wrapper (#6848)', () => {
        // Two of the dialect alternatives are multi-word. Neither message below
        // is a refusal on its own, and joining them with a SPACE would forge
        // `where clause` out of text no layer ever wrote.
        const spliced = Object.assign(new Error('rebuild attempt landed where'), {
            cause: new Error('clause parsing completed'),
        });
        expect(classifyIndexFailure('rebuild attempt landed where')).toBe('failed');
        expect(classifyIndexFailure('clause parsing completed')).toBe('failed');
        expect(classifyIndexFailure(spliced)).toBe('failed');
    });

    it('terminates on a `cause` chain that loops, exactly as the predicate does (#6848)', () => {
        // `isUniqueViolationError` bounds rather than detects cycles — it keeps
        // no visited set — so this walk must not either, and the bound has to be
        // what stops both. A self-referential cause must return a verdict rather
        // than exhaust the stack.
        const loop = new Error('disk I/O error') as Error & { cause?: unknown };
        loop.cause = loop;
        expect(classifyIndexFailure(loop)).toBe('failed');

        // …and a two-node cycle whose refusal is only on the INNER node is still
        // found, because the bound is reached after the answer, not before it.
        const outer = new Error('Write failed') as Error & { cause?: unknown };
        const inner = new Error('near "WHERE": syntax error') as Error & { cause?: unknown };
        outer.cause = inner;
        inner.cause = outer;
        expect(classifyIndexFailure(outer)).toBe('unsupported');
    });

    it('the probe classifies a wrapped refusal, and leaves `detail` the OUTER prose (#6848)', async () => {
        // End-to-end through `probeThenReplaceIndex`: the verdict widens, the
        // operator-facing text does not. `detail` stays the driver's own outer
        // message, which is the contract `probeThenReplaceIndex` already had.
        const wrapping: IndexExec = async (sql: string) => {
            if (sql.startsWith('CREATE')) {
                throw Object.assign(new Error('Write failed'), {
                    cause: new Error('near "WHERE": syntax error'),
                });
            }
            return db.exec(sql);
        };

        const outcome = await probeThenReplaceIndex(wrapping, {
            indexName: REAL,
            probeIndexName: PROBE,
            buildSql,
        });

        expect(outcome.status).toBe('unsupported');
        expect(outcome.failedAt).toBe('probe');
        expect(outcome.detail).toBe('Write failed');
        // The probe is what failed, so the previous index is untouched.
        expect(indexDdl(REAL)).toEqual(EXISTING_DDL);
        expect(indexDdl(PROBE)).toBeUndefined();
    });

    it('logProblem prefers error(), falls back to warn(), and tolerates neither', () => {
        const full = { warn: vi.fn(), error: vi.fn() };
        logProblem(full, 'msg', 'detail');
        expect(full.error).toHaveBeenCalledTimes(1);
        expect(full.error.mock.calls[0]![1]).toBeInstanceOf(Error);
        expect(full.warn).not.toHaveBeenCalled();

        const warnOnly = { warn: vi.fn() };
        logProblem(warnOnly, 'msg', 'detail');
        expect(warnOnly.warn).toHaveBeenCalledWith('msg', { detail: 'detail' });

        expect(() => logProblem(undefined, 'msg', 'detail')).not.toThrow();
        // `{}` is no longer a legal `IndexMigrationLogger` — #9754 made `warn`
        // non-optional precisely so a sink with NEITHER channel cannot be
        // written. The cast is deliberate and is the point of the case: it
        // forces through the one host the TYPE cannot reach (a plain-JS
        // embedder, or a cast at the boundary) and pins that `logProblem`'s
        // `?.` backstop still degrades to silence instead of throwing
        // `logger.warn is not a function` inside a migration probe. Type-level
        // guarantee and runtime backstop are different promises; this asserts
        // the second one, and the compile error that used to be impossible here
        // is now what proves the first.
        expect(() =>
            logProblem({} as unknown as IndexMigrationLogger, 'msg', 'detail'),
        ).not.toThrow();
    });
});

/**
 * [#26630] The PostgreSQL arm of the replace step, as the statements it sends.
 *
 * The live behaviour is pinned in `identity-index.live-postgres.test.ts`; this
 * pins the ORDER and the spelling without a server, and — the half a server
 * cannot give — that every other client still gets the dialect-blind order,
 * statement for statement.
 */
describe('probe-first replacement, PostgreSQL arm (#26630)', () => {
    const REAL = 'uniq_t_k';
    const PROBE = 'idx_t_k_probe';
    const buildSql = (indexName: string): string =>
        `CREATE UNIQUE INDEX IF NOT EXISTS ${indexName} ON t (COALESCE(k, ''))`;
    const TARGET = " ON public.t USING btree (COALESCE(k, ''::text))";

    /**
     * A catalog double: `pg_get_indexdef` answers from `defs`, and any statement
     * matching `refuse` throws. Every statement is recorded.
     */
    const pgDouble = (opts: { defs: Record<string, string | null>; refuse?: RegExp; standing?: string }) => {
        const seen: string[] = [];
        const exec: IndexExec = async (sql: string) => {
            seen.push(sql);
            if (opts.refuse?.test(sql)) {
                throw new Error(`cannot drop index ${REAL} because constraint ${REAL} on table t requires it`);
            }
            // [#42845] "Does the wanted index already stand?", asked by table.
            if (sql.includes('standing_indexdef')) {
                return { rows: opts.standing === undefined ? [] : [{ standing_indexdef: opts.standing }] };
            }
            const read = /to_regclass\('"(\w+)"'\)/.exec(sql);
            if (read) return { rows: [{ indexdef: opts.defs[read[1]!] ?? null }] };
            return { rows: [] };
        };
        return { exec, seen };
    };

    it('frees the name constraint-first, then index, with no CASCADE, and answers created only on a matching read-back', async () => {
        const { exec, seen } = pgDouble({
            defs: {
                [PROBE]: `CREATE UNIQUE INDEX ${PROBE}${TARGET}`,
                [REAL]: `CREATE UNIQUE INDEX ${REAL}${TARGET}`,
            },
        });

        const outcome = await probeThenReplaceIndex(exec, {
            indexName: REAL,
            probeIndexName: PROBE,
            buildSql,
            table: 't',
            client: 'pg',
        });

        expect(outcome).toEqual({ status: 'created' });
        expect(seen[0]).toContain('standing_indexdef');
        expect(seen.slice(1)).toEqual([
            `DROP INDEX IF EXISTS ${PROBE}`,
            buildSql(PROBE),
            `SELECT pg_get_indexdef(to_regclass('"${PROBE}"')) AS indexdef`,
            `DROP INDEX IF EXISTS ${PROBE}`,
            `ALTER TABLE t DROP CONSTRAINT IF EXISTS ${REAL}`,
            `DROP INDEX IF EXISTS ${REAL}`,
            buildSql(REAL),
            `SELECT pg_get_indexdef(to_regclass('"${REAL}"')) AS indexdef`,
        ]);
        expect(seen.some((sql) => /cascade/i.test(sql))).toBe(false);
    });

    it('a CREATE … IF NOT EXISTS that no-ops under a still-held name is failed at verify, naming the refusal', async () => {
        const { exec } = pgDouble({
            defs: {
                [PROBE]: `CREATE UNIQUE INDEX ${PROBE}${TARGET}`,
                // What the constraint's own index reads back as.
                [REAL]: `CREATE UNIQUE INDEX ${REAL} ON public.t USING btree (k)`,
            },
            refuse: /^(ALTER TABLE t DROP CONSTRAINT|DROP INDEX IF EXISTS uniq_t_k)/,
        });

        const outcome = await probeThenReplaceIndex(exec, {
            indexName: REAL,
            probeIndexName: PROBE,
            buildSql,
            table: 't',
            client: 'postgresql',
        });

        expect(outcome.status).toBe('failed');
        expect(outcome.failedAt).toBe('verify');
        expect(outcome.detail).toContain('USING btree (k)');
        expect(outcome.detail).toContain('cannot drop index');
    });

    it('a probe whose definition cannot be read fails at probe, before the real name is touched', async () => {
        const { exec, seen } = pgDouble({ defs: {} });

        const outcome = await probeThenReplaceIndex(exec, {
            indexName: REAL,
            probeIndexName: PROBE,
            buildSql,
            table: 't',
            client: 'pg',
        });

        expect(outcome.status).toBe('failed');
        expect(outcome.failedAt).toBe('probe');
        // The one statement that names the real index is the read before it all.
        expect(seen[0]).toMatch(/^SELECT /);
        expect(seen.slice(1).some((sql) => sql.includes(REAL))).toBe(false);
    });

    // ── [#42845] an index that already stands ───────────────────────────────

    it('an index that already holds the wanted definition is left alone: one read, no DDL', async () => {
        const { exec, seen } = pgDouble({ defs: {}, standing: `CREATE UNIQUE INDEX ${REAL}${TARGET}`, refuse: /^(CREATE|DROP|ALTER)/ });
        const outcome = await probeThenReplaceIndex(exec, { indexName: REAL, probeIndexName: PROBE, buildSql, table: 't', client: 'pg' });
        expect(outcome).toEqual({ status: 'created' });
        expect(seen).toHaveLength(1);
        expect(seen[0]).toMatch(/^SELECT .*to_regclass\('"t"'\).*relname = 'uniq_t_k' AND i\.indisvalid$/);
    });

    it.each([
        ['the plain, NULL-distinct key', `CREATE UNIQUE INDEX ${REAL} ON public.t USING btree (k)`],
        ['the same key, not unique', `CREATE INDEX ${REAL}${TARGET}`],
        ['another sentinel', `CREATE UNIQUE INDEX ${REAL} ON public.t USING btree (COALESCE(k, '__global__'::text))`],
        ['the same key over some rows only', `CREATE UNIQUE INDEX ${REAL}${TARGET} WHERE (k IS NOT NULL)`],
        ['NULLS NOT DISTINCT', `CREATE UNIQUE INDEX ${REAL}${TARGET} NULLS NOT DISTINCT`],
        ['another access method', `CREATE INDEX ${REAL} ON public.t USING hash (COALESCE(k, ''::text))`],
    ])('%s under the real name is not taken for it: the replacement runs', async (_label, standing) => {
        const { exec, seen } = pgDouble({
            defs: { [PROBE]: `CREATE UNIQUE INDEX ${PROBE}${TARGET}`, [REAL]: `CREATE UNIQUE INDEX ${REAL}${TARGET}` },
            standing,
        });
        const outcome = await probeThenReplaceIndex(exec, { indexName: REAL, probeIndexName: PROBE, buildSql, table: 't', client: 'pg' });
        expect(outcome).toEqual({ status: 'created' });
        expect(seen).toContain(buildSql(REAL));
    });

    it('the statement a caller builds and what PostgreSQL 16 prints for it compare equal', () => {
        for (const [built, printed] of [
            [
                buildSysSettingIdentityIndexSql('x', 'pg'),
                "CREATE UNIQUE INDEX x ON public.sys_setting USING btree (organization_id, namespace, key, scope, COALESCE(user_id, ''::character varying))",
            ],
            [
                buildNotificationPreferenceIdentityIndexSql('x', 'pg'),
                "CREATE UNIQUE INDEX x ON \"my-schema\".sys_notification_preference USING btree (organization_id, COALESCE(user_id, ''::character varying), topic, channel)",
            ],
            [
                buildOverlayIndexSql('x', 'active'),
                "CREATE UNIQUE INDEX x ON public.sys_metadata USING btree (type, name, COALESCE(package_id, ''::character varying), COALESCE(bundle_member, ''::character varying)) WHERE ((state)::text = 'active'::text)",
            ],
            [
                buildOverlayIndexSql('x', 'draft'),
                "CREATE UNIQUE INDEX x ON public.sys_metadata USING btree (type, name, COALESCE(package_id, ''::text), COALESCE(bundle_member, ''::text)) WHERE (state = 'draft'::text)",
            ],
        ] as const) {
            expect(comparablePostgresIndexKey(built)).toBeDefined();
            expect(comparablePostgresIndexKey(printed)).toBe(comparablePostgresIndexKey(built));
        }
        expect(comparablePostgresIndexKey('DROP INDEX x')).toBeUndefined();
    });

    it('[#43198] a string literal is compared as it is written: its spaces, letters, quotes and casts are part of the key', () => {
        const key = (literal: string) => comparablePostgresIndexKey(`CREATE UNIQUE INDEX x ON t (COALESCE(k,  ${literal}))`);
        const literals = ["''", "' '", "'  '", "'a'", "'A'", `'"a"'`, "'a::text'", "'it''s'", "'its'", "'0'", "'1'"];
        expect(new Set(literals.map(key)).size).toBe(literals.length);
        expect(key("'a  b'")).toBe("unique (COALESCE(k, 'a  b'))");
        expect(key("'a")).toBeUndefined();
    });

    it('every other client — and a pg caller that names no table — keeps the dialect-blind order, statement for statement', async () => {
        const legacy = [
            `DROP INDEX IF EXISTS ${PROBE}`,
            buildSql(PROBE),
            `DROP INDEX IF EXISTS ${PROBE}`,
            `DROP INDEX IF EXISTS ${REAL}`,
            buildSql(REAL),
        ];
        // [#42938] A SQLite caller that names its table reads the catalog first,
        // and with nothing standing there the order after it is the same.
        for (const client of ['sqlite3', 'better-sqlite3']) {
            const { exec, seen } = pgDouble({ defs: {} });
            const outcome = await probeThenReplaceIndex(exec, { indexName: REAL, probeIndexName: PROBE, buildSql, table: 't', client });
            expect(outcome, client).toEqual({ status: 'created' });
            expect(seen[0], client).toContain('sqlite_master');
            expect(seen.slice(1), client).toEqual(legacy);
        }
        for (const opts of [
            { table: 't', client: undefined },
            { table: undefined, client: 'pg' },
            // [#41873] A MySQL caller that names no table cannot take the
            // catalog-guarded arm, and keeps the order it always had.
            { table: undefined, client: 'mysql2' },
        ]) {
            const { exec, seen } = pgDouble({ defs: {} });
            const outcome = await probeThenReplaceIndex(exec, { indexName: REAL, probeIndexName: PROBE, buildSql, ...opts });
            expect(outcome, JSON.stringify(opts)).toEqual({ status: 'created' });
            expect(seen, JSON.stringify(opts)).toEqual(legacy);
        }
    });

    it('[#42938] readIndexStanding: the NAME alone never answers, on any dialect', async () => {
        const ask = (client: string | undefined, rows: unknown) =>
            readIndexStanding(async () => rows, { table: 't', indexName: REAL, wantedSql: buildSql(REAL), client });
        const pgDef = (key: string) => [{ standing_indexdef: `CREATE UNIQUE INDEX ${REAL} ON public.t USING btree (${key})` }];

        expect(await ask('pg', pgDef("COALESCE(k, ''::text)"))).toEqual({ verdict: 'stands' });
        expect(await ask('pg', pgDef('k'))).toEqual({ verdict: 'missing' });
        // `sqlite_master` keeps the statement verbatim, without IF NOT EXISTS.
        expect(await ask('sqlite3', [{ standing_indexdef: `CREATE UNIQUE INDEX ${REAL} ON t (COALESCE(k, ''))` }])).toEqual({ verdict: 'stands' });
        expect(await ask('sqlite3', [{ standing_indexdef: `CREATE UNIQUE INDEX \`${REAL}\` on \`t\` (\`k\`)` }])).toEqual({ verdict: 'missing' });
        // MySQL names no column for a functional key part; a plain or shadow column has one.
        expect(await ask('mysql2', [{ column_name: null, non_unique: 0 }])).toEqual({ verdict: 'stands' });
        expect(await ask('mysql2', [{ column_name: `${REAL}__hash`, non_unique: 0 }])).toEqual({ verdict: 'missing' });
        expect(await ask('mysql2', [{ column_name: null, non_unique: 1 }])).toEqual({ verdict: 'missing' });
        for (const client of ['pg', 'sqlite3', 'mysql2']) expect(await ask(client, []), client).toEqual({ verdict: 'missing' });

        // Not looking is neither answer.
        expect((await ask('sqlite3', null)).verdict).toBe('unreadable');
        expect((await ask(undefined, [])).verdict).toBe('unreadable');
        const refused = await readIndexStanding(async () => { throw new Error('connection reset'); }, {
            table: 't', indexName: REAL, wantedSql: buildSql(REAL), client: 'pg',
        });
        expect(refused).toEqual({ verdict: 'unreadable', detail: 'connection reset' });
    });

    it('countDuplicateKeys counts through the caller\'s probe and never hands back a value', async () => {
        const db = new DatabaseSync(':memory:');
        try {
            db.exec('CREATE TABLE d (k TEXT, secret TEXT)');
            for (const [k, secret] of [['a', 's1'], ['a', 's2'], ['a', 's3'], ['b', 's4'], ['b', 's5'], ['c', 's6']]) {
                db.prepare('INSERT INTO d (k, secret) VALUES (?, ?)').run(k, secret);
            }
            const exec: IndexExec = async (sql: string) => db.prepare(sql).all();
            const count = await countDuplicateKeys(
                exec,
                'SELECT k, COUNT(*) AS duplicate_rows FROM d GROUP BY k HAVING COUNT(*) > 1',
            );
            expect(count).toEqual({ keys: 2, rows: 5 });
            expect(describeDuplicateKeys(count)).toBe(' (2 duplicated keys, held by 5 rows)');
        } finally {
            db.close();
        }
        // Unreadable is no count, never a throw, and never a fabricated zero clause.
        const refusing: IndexExec = async () => {
            throw new Error('permission denied');
        };
        expect(await countDuplicateKeys(refusing, 'SELECT 1')).toBeUndefined();
        expect(describeDuplicateKeys(undefined)).toBe('');
        expect(describeDuplicateKeys({ keys: 0, rows: 0 })).toBe('');
    });
});

describe('probe-first replacement, MySQL arm (#41873)', () => {
    const REAL = 'uniq_t_k';
    const PROBE = 'idx_t_k_probe';
    const SHADOW = 'uniq_t_k__hash';
    const buildSql = (indexName: string, client?: string): string =>
        client === 'mysql2'
            ? buildMysqlDigestUniqueIndexSql(indexName, 't', ['`a`', "COALESCE(`k`, '')"])
            : `CREATE UNIQUE INDEX IF NOT EXISTS ${indexName} ON t (a, COALESCE(k, ''))`;
    const OPTS = { indexName: REAL, probeIndexName: PROBE, buildSql, table: 't', client: 'mysql2' };

    type IndexRow = { column_name: string | null; expression: string | null; non_unique: number };

    /**
     * A MySQL catalog double, strict where MySQL is: `DROP INDEX` of a name that
     * is not there and `CREATE INDEX` of a name that is both THROW, as the server
     * does (ER_CANT_DROP_FIELD_OR_KEY, ER_DUP_KEYNAME) — and the real driver logs
     * every refused statement at `error`, so a refusal the arm provokes is a red
     * line in a healthy boot's log. `information_schema` reads answer in mysql2's
     * `[rows, fields]` shape. Every statement is recorded.
     */
    const mysqlDouble = (opts: {
        indexes?: Record<string, IndexRow[]>;
        columns?: Record<string, string>;
        refuse?: RegExp;
        refusal?: Error;
        /** What `SELECT VERSION()` answers; `null` refuses it. */
        version?: string | null;
    }) => {
        const indexes = new Map(Object.entries(opts.indexes ?? {}));
        const columns = new Map(Object.entries(opts.columns ?? {}));
        const seen: string[] = [];
        const refused: string[] = [];
        const exec: IndexExec = async (sql: string) => {
            seen.push(sql);
            const refuse = (err: Error) => {
                refused.push(sql);
                throw err;
            };
            if (opts.refuse?.test(sql)) refuse(opts.refusal ?? new Error("You have an error in your SQL syntax near '((UNHEX'"));
            if (sql === 'SELECT VERSION() AS version') {
                if (opts.version === null) refuse(new Error('denied'));
                return [[{ version: opts.version ?? '8.0.46' }], []];
            }
            let m = /information_schema\.statistics .*index_name = '(\w+)'/.exec(sql);
            if (m) return [indexes.get(m[1]!) ?? [], []];
            m = /information_schema\.columns .*column_name = '(\w+)'/.exec(sql);
            if (m) return [columns.has(m[1]!) ? [{ extra: columns.get(m[1]!) }] : [], []];
            m = /information_schema\.statistics .*column_name = '(\w+)'/.exec(sql);
            if (m) {
                const keyedBy = [...indexes].filter(([, rows]) => rows.some((r) => r.column_name === m![1]));
                return [keyedBy.map(([index_name]) => ({ index_name })), []];
            }
            m = /^DROP INDEX `(\w+)` ON `t`$/.exec(sql);
            if (m) {
                if (!indexes.delete(m[1]!)) refuse(new Error(`Can't DROP '${m[1]}'; check that column/key exists`));
                return [{ affectedRows: 0 }, undefined];
            }
            m = /^CREATE UNIQUE INDEX `(\w+)` ON `t` \(\((.*)\)\)$/.exec(sql);
            if (m) {
                if (indexes.has(m[1]!)) refuse(new Error(`Duplicate key name '${m[1]}'`));
                indexes.set(m[1]!, [{ column_name: null, expression: m[2]!.toLowerCase(), non_unique: 0 }]);
                return [{ affectedRows: 0 }, undefined];
            }
            m = /^ALTER TABLE `t` (?:DROP INDEX `(\w+)`, )?RENAME INDEX `(\w+)` TO `(\w+)`$/.exec(sql);
            if (m) {
                if (m[1] !== undefined && !indexes.has(m[1])) refuse(new Error(`Can't DROP '${m[1]}'; check that column/key exists`));
                const renamed = indexes.get(m[2]!);
                if (renamed === undefined) return refuse(new Error(`Key '${m[2]}' doesn't exist in table 't'`));
                if (m[1] === undefined && indexes.has(m[3]!)) refuse(new Error(`Duplicate key name '${m[3]}'`));
                indexes.delete(m[2]!);
                indexes.set(m[3]!, renamed);
                return [{ affectedRows: 0 }, undefined];
            }
            m = /^ALTER TABLE `t` DROP COLUMN `(\w+)`$/.exec(sql);
            if (m) {
                columns.delete(m[1]!);
                return [{ affectedRows: 0 }, undefined];
            }
            return refuse(new Error(`the double does not know: ${sql}`));
        };
        return { exec, seen, refused, indexes, columns };
    };

    /** The one statement that replaces the previous index with the probe. */
    const REPLACE = `ALTER TABLE \`t\` DROP INDEX \`${REAL}\`, RENAME INDEX \`${PROBE}\` TO \`${REAL}\``;

    /** The driver's hash-shadow-carried UNIQUE, as `driver-sql` builds the declared key on MySQL. */
    const SHADOW_CARRIED: IndexRow[] = [{ column_name: SHADOW, expression: null, non_unique: 0 }];

    it('replaces a hash-shadow-carried key with the digest form, drops nothing blind, and retires the shadow column', async () => {
        const db = mysqlDouble({ indexes: { [REAL]: SHADOW_CARRIED }, columns: { [SHADOW]: 'STORED GENERATED' } });

        const outcome = await probeThenReplaceIndex(db.exec, OPTS);

        expect(outcome).toEqual({ status: 'created', retiredShadowColumn: { column: SHADOW, dropped: true } });
        // Every statement the server would refuse is an `error` line in the
        // driver's log; a healthy migration provokes none.
        expect(db.refused).toEqual([]);
        // Nothing MySQL cannot parse: no IF [NOT] EXISTS anywhere.
        expect(db.seen.some((sql) => /IF (NOT )?EXISTS/i.test(sql))).toBe(false);
        // The previous index goes in the statement that puts the probe in its place:
        // the table is never without its key.
        expect(db.seen.filter((sql) => /^(CREATE|DROP|ALTER)/.test(sql))).toEqual([
            buildSql(PROBE, 'mysql2'),
            REPLACE,
            `ALTER TABLE \`t\` DROP COLUMN \`${SHADOW}\``,
        ]);
        expect(db.indexes.get(REAL)![0]!.expression).toContain("coalesce(`k`, '')");
        expect(db.indexes.has(PROBE)).toBe(false);
        expect(db.columns.has(SHADOW)).toBe(false);
    });

    const isDdl = (sql: string) => /^(CREATE|DROP|ALTER)/.test(sql);
    /** The digest key as MySQL 8.0.46 stores it: lower case, no spaces, an escaped literal with its charset. */
    const STORED = "unhex(sha2(concat(`a`,0x1f,coalesce(`k`,_utf8mb4\\'\\')),256))";

    it('[#43078] a real name that already holds the target is left alone, with no DDL: a user without that right starts clean', async () => {
        const db = mysqlDouble({
            indexes: { [REAL]: [{ column_name: null, expression: STORED, non_unique: 0 }] },
            refuse: /^(CREATE|DROP|ALTER)/,
            refusal: new Error("INDEX command denied to user 'rt'"),
        });

        expect(await probeThenReplaceIndex(db.exec, OPTS)).toEqual({ status: 'created' });
        expect(db.seen.filter(isDdl)).toEqual([]);
        expect(db.refused).toEqual([]);
    });

    it('[#43078] a functional key that is not the wanted one, or not UNIQUE, is replaced', async () => {
        for (const row of [
            { column_name: null, expression: STORED.replace(/coalesce\((`k`),[^)]*\)/, '$1'), non_unique: 0 },
            { column_name: null, expression: STORED, non_unique: 1 },
        ]) {
            const db = mysqlDouble({ indexes: { [REAL]: [row] } });
            expect(await probeThenReplaceIndex(db.exec, OPTS)).toEqual({ status: 'created' });
            expect(db.seen, JSON.stringify(row)).toContain(REPLACE);
            expect(db.indexes.get(REAL)![0]).toMatchObject({ non_unique: 0, expression: expect.stringContaining('coalesce(') });
        }
    });

    it.each([
        ["a space where the wanted one is empty", "''", "_utf8mb4\\' \\'"],
        ['another letter case', "'A'", "_utf8mb4\\'a\\'"],
        ['an introducer that is text', "'a_b'", "_utf8mb4\\'a\\'"],
        ['a literal that holds an escape', "'a'", "_utf8mb4\\'a\\\\\\'\\'"],
    ])('[#43198] a literal is part of the key: %s is replaced', async (_label, wanted, stored) => {
        const custom = (indexName: string) => buildMysqlDigestUniqueIndexSql(indexName, 't', ['`a`', `COALESCE(\`k\`, ${wanted})`]);
        const expression = STORED.replace("_utf8mb4\\'\\'", () => stored);
        const db = mysqlDouble({ indexes: { [REAL]: [{ column_name: null, expression, non_unique: 0 }] } });
        expect(await probeThenReplaceIndex(db.exec, { ...OPTS, buildSql: custom })).toEqual({ status: 'created' });
        expect(db.seen.filter(isDdl)).toEqual([custom(PROBE), REPLACE]);
    });

    it('[#43198] the wanted literal in the stored spelling is left alone', async () => {
        const custom = (indexName: string) => buildMysqlDigestUniqueIndexSql(indexName, 't', ['`a`', "COALESCE(`k`, 'No User_x')"]);
        const expression = STORED.replace("_utf8mb4\\'\\'", "_utf8mb4\\'No User_x\\'");
        const db = mysqlDouble({ indexes: { [REAL]: [{ column_name: null, expression, non_unique: 0 }] } });
        expect(await probeThenReplaceIndex(db.exec, { ...OPTS, buildSql: custom })).toEqual({ status: 'created' });
        expect(db.seen.filter(isDdl)).toEqual([]);
    });

    it('a spelling the comparison does not know takes the probe, and the real index is still not rebuilt', async () => {
        const db = mysqlDouble({});
        const respelling: IndexExec = async (sql) => {
            const answer = await db.exec(sql);
            if (!sql.includes('expression')) return answer;
            const [rows, fields] = answer as [IndexRow[], unknown];
            return [rows.map((r) => ({ ...r, expression: `cast(${r.expression} as binary(32))` })), fields];
        };
        await probeThenReplaceIndex(respelling, OPTS);
        const before = db.seen.length;

        expect(await probeThenReplaceIndex(respelling, OPTS)).toEqual({ status: 'created' });
        const ddl = db.seen.slice(before).filter(isDdl);
        expect(ddl).toEqual([buildSql(PROBE, 'mysql2'), `DROP INDEX \`${PROBE}\` ON \`t\``]);
    });

    it('[#43078] a server whose version has no functional key parts is unsupported before any other statement, and the detail names it', async () => {
        for (const [version, named] of [
            ['10.11.14-MariaDB-0ubuntu0.24.04.1', 'MariaDB (10.11.14-MariaDB'],
            ['8.0.12', 'MySQL 8.0.12'],
            ['5.7.44-log', 'MySQL 5.7.44-log'],
            // [#43198] Named for what it is, never as an old MySQL.
            ['8.0.11-TiDB-v7.5.0', 'the server is TiDB (8.0.11-TiDB-v7.5.0)'],
        ] as const) {
            const db = mysqlDouble({ indexes: { [REAL]: SHADOW_CARRIED }, version });
            const outcome = await probeThenReplaceIndex(db.exec, OPTS);
            expect(outcome, version).toMatchObject({ status: 'unsupported', failedAt: 'probe', detail: expect.stringContaining(named) });
            expect(db.seen, version).toEqual(['SELECT VERSION() AS version']);
        }
    });

    it('[#43078] readFunctionalKeyObstacle: none from 8.0.13 on, and none when the version says nothing', async () => {
        for (const version of ['8.0.13', '8.0.46-0ubuntu0.24.04', '8.4.3', '9.1.0', 'unknown', null]) {
            expect(await readFunctionalKeyObstacle(mysqlDouble({ version }).exec), String(version)).toBeUndefined();
        }
    });

    it('a server that refuses the form with its version unread is unsupported at probe, with nothing touched and no blind drop', async () => {
        const db = mysqlDouble({
            indexes: { [REAL]: SHADOW_CARRIED },
            columns: { [SHADOW]: 'STORED GENERATED' },
            refuse: /^CREATE UNIQUE INDEX/,
            version: null,
        });

        const outcome = await probeThenReplaceIndex(db.exec, OPTS);

        expect(outcome.status).toBe('unsupported');
        expect(outcome.failedAt).toBe('probe');
        expect(db.refused).toEqual(['SELECT VERSION() AS version', buildSql(PROBE, 'mysql2')]);
        expect(db.seen.some((sql) => sql.startsWith('DROP') || sql.startsWith('ALTER'))).toBe(false);
        expect(db.indexes.get(REAL)).toEqual(SHADOW_CARRIED);
        expect(db.columns.has(SHADOW)).toBe(true);
    });

    it('existing rows that violate the key are a conflict, and the previous index and its shadow stay', async () => {
        const dup = Object.assign(new Error("Duplicate entry 'x' for key 't.idx_t_k_probe'"), { code: 'ER_DUP_ENTRY', errno: 1062 });
        const db = mysqlDouble({
            indexes: { [REAL]: SHADOW_CARRIED },
            columns: { [SHADOW]: 'STORED GENERATED' },
            refuse: /^CREATE UNIQUE INDEX/,
            refusal: dup,
        });

        const outcome = await probeThenReplaceIndex(db.exec, OPTS);

        expect(outcome.status).toBe('conflict');
        expect(db.indexes.get(REAL)).toEqual(SHADOW_CARRIED);
        expect(db.columns.has(SHADOW)).toBe(true);
    });

    it('a probe name another process took after the catalog was read is failed, not a conflict: no row repeats', async () => {
        const db = mysqlDouble({ indexes: { [REAL]: SHADOW_CARRIED }, columns: { [SHADOW]: 'STORED GENERATED' } });
        const theirs: IndexRow[] = [{ column_name: null, expression: 'theirs', non_unique: 0 }];
        const exec: IndexExec = (sql) => {
            if (sql.startsWith('CREATE UNIQUE INDEX')) db.indexes.set(PROBE, theirs);
            return db.exec(sql);
        };

        const outcome = await probeThenReplaceIndex(exec, OPTS);

        expect(outcome).toEqual({ status: 'failed', detail: `Duplicate key name '${PROBE}'`, failedAt: 'probe' });
        // The other process goes on with its own probe, and the standing key was not touched.
        expect(db.indexes.get(PROBE)).toEqual(theirs);
        expect(db.indexes.get(REAL)).toEqual(SHADOW_CARRIED);
    });

    it('clears probe residue only when the catalog shows it', async () => {
        const residue: IndexRow[] = [{ column_name: null, expression: 'stale', non_unique: 0 }];
        const db = mysqlDouble({ indexes: { [PROBE]: residue } });

        expect((await probeThenReplaceIndex(db.exec, OPTS)).status).toBe('created');
        expect(db.seen.filter((sql) => sql === `DROP INDEX \`${PROBE}\` ON \`t\``)).toHaveLength(1);
        expect(db.refused).toEqual([]);
    });

    it('a refused replace is failed at verify, naming the refusal, with the previous index in force and no probe left', async () => {
        const db = mysqlDouble({
            indexes: { [REAL]: SHADOW_CARRIED },
            refuse: /RENAME INDEX/,
            refusal: new Error('Lock wait timeout exceeded'),
        });

        const outcome = await probeThenReplaceIndex(db.exec, OPTS);

        expect(outcome.status).toBe('failed');
        expect(outcome.failedAt).toBe('verify');
        expect(outcome.detail).toContain('Lock wait timeout exceeded');
        expect(db.indexes.get(REAL)).toEqual(SHADOW_CARRIED);
        expect(db.indexes.has(PROBE)).toBe(false);
    });

    it('[#46612] a row scope: rows outside it digest to NULL, and the index as MySQL stores it is left alone', async () => {
        const scoped = (indexName: string) =>
            buildMysqlDigestUniqueIndexSql(indexName, 't', ['`a`', "COALESCE(`k`, '')"], "(`state` = 'active')");
        expect(scoped(REAL)).toBe(
            "CREATE UNIQUE INDEX `uniq_t_k` ON `t` (((CASE WHEN (`state` = 'active') THEN " +
                "UNHEX(SHA2(CONCAT(`a`, 0x1f, COALESCE(`k`, '')), 256)) END)))",
        );
        const stored = (state: string) => `(case when (\`state\` = _utf8mb4\\'${state}\\') then ${STORED} end)`;
        const standing = mysqlDouble({ indexes: { [REAL]: [{ column_name: null, expression: stored('active'), non_unique: 0 }] } });
        expect(await probeThenReplaceIndex(standing.exec, { ...OPTS, buildSql: scoped })).toEqual({ status: 'created' });
        expect(standing.seen.filter(isDdl)).toEqual([]);

        const other = mysqlDouble({ indexes: { [REAL]: [{ column_name: null, expression: stored('draft'), non_unique: 0 }] } });
        expect(await probeThenReplaceIndex(other.exec, { ...OPTS, buildSql: scoped })).toEqual({ status: 'created' });
        expect(other.seen).toContain(REPLACE);
    });

    it('retires only a GENERATED column named as a shadow and keyed by nothing else', async () => {
        // A real column the previous index keyed: not ours, never dropped.
        const plain = mysqlDouble({
            indexes: { [REAL]: [{ column_name: 'k__hash', expression: null, non_unique: 0 }] },
            columns: { k__hash: '' },
        });
        expect(await probeThenReplaceIndex(plain.exec, OPTS)).toEqual({ status: 'created' });
        expect(plain.columns.has('k__hash')).toBe(true);

        // A shadow another index still keys: kept.
        const shared = mysqlDouble({
            indexes: { [REAL]: SHADOW_CARRIED, other: SHADOW_CARRIED },
            columns: { [SHADOW]: 'STORED GENERATED' },
        });
        expect(await probeThenReplaceIndex(shared.exec, OPTS)).toEqual({ status: 'created' });
        expect(shared.columns.has(SHADOW)).toBe(true);
    });

    it('the digest statement: one parenthesized functional key part, every identifier quoted', () => {
        expect(buildMysqlDigestUniqueIndexSql('uniq_t_k', 't', ['`a`', "COALESCE(`k`, '')"])).toBe(
            "CREATE UNIQUE INDEX `uniq_t_k` ON `t` ((UNHEX(SHA2(CONCAT(`a`, 0x1f, COALESCE(`k`, '')), 256))))",
        );
    });

    it('reportRetiredShadowColumn: info for a drop, warn with the statement for a refusal, silence for nothing', () => {
        const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
        reportRetiredShadowColumn(logger, 't', undefined);
        expect(logger.info).not.toHaveBeenCalled();
        expect(logger.warn).not.toHaveBeenCalled();

        reportRetiredShadowColumn(logger, 't', { column: SHADOW, dropped: true });
        expect(logger.info).toHaveBeenCalledTimes(1);

        reportRetiredShadowColumn(logger, 't', { column: SHADOW, dropped: false, detail: 'denied' });
        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(logger.warn.mock.calls[0]![0]).toContain(`ALTER TABLE \`t\` DROP COLUMN \`${SHADOW}\``);
        expect(logger.error).not.toHaveBeenCalled();
    });
});
