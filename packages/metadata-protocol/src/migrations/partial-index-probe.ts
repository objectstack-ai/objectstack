// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Probe-first partial-index replacement — the one description of an order two
 * runtime migrations in this directory both need (#6418).
 *
 * ## The order, and why it is the whole point
 *
 * Both migrations here replace an index that is ALREADY protecting a table
 * with a tighter one (a `WHERE`-scoped UNIQUE, NULL-safe key parts, or both).
 * The obvious sequence — `DROP` the old, `CREATE` the new — has a failure mode
 * with no recovery: the drop always succeeds, and if the create then fails
 * (dialect cannot express the form, or existing rows violate the tighter key)
 * the table is left with NO index under that name at all. Nothing restores it,
 * and on the dialects that DO support the form the loss is silent.
 *
 * That was `ensureOverlayIndex`'s shape until #6418, and it is the exact defect
 * #5839's `sys_view_definition` migration was written to avoid (retired with
 * its table, ADR-0131 D13). The order this module implements:
 *
 * 1. build the tighter index under a THROWAWAY probe name — nothing that is
 *    currently enforcing is touched, so a failure here costs nothing;
 * 2. drop the probe;
 * 3. only now drop the real name and rebuild it with the tighter definition.
 *
 * The cost is building a small index twice on the boot that migrates. The
 * benefit is that no failure mode can destroy a live constraint: on any dialect
 * or dataset that cannot take the tighter form, what was there stays there —
 * degraded to yesterday's behaviour, never below it.
 *
 * ## What this module deliberately does NOT do
 *
 * It does not report. Each caller owns its own wording, because what is lost
 * when a tightening fails differs per table (ADR-0120 D4 requires naming the
 * key that is not enforced and the consequence of it not being enforced), and
 * one generic sentence would be true of neither table. This module hands back
 * a classified status plus the OPERATOR-facing text and stays out of the way.
 *
 * ⚠️ That text is no longer simply "whatever the seam threw". Since #16019 the
 * raw-SQL seam declares its own fault — `DATABASE_ERROR` / 500 with a COMPOSED
 * message that discloses neither the statement nor the diagnostic — and carries
 * the dialect error whole under a non-enumerable `cause`. Read bare, `detail`
 * became *"the database refused to run a raw statement"* for every caller that
 * stores it. `operatorFacingErrorText` (`@objectstack/types`, commit 5a95b0e93) reads the
 * dialect's own words back out of that chain, so a stored record still names
 * `no such column: foo`. The envelope itself is left exactly as the driver
 * declared it: this is a READ of the cause, never a widening of the disclosure.
 *
 * ## Per dialect
 *
 * The order above is dialect-blind and runs as written on SQLite. A caller that
 * names its table and its seam's dialect gets a catalog read first on SQLite and
 * PostgreSQL, which ends it when the index already stands (#42845, #42938), and
 * PostgreSQL's arm (a constraint-aware drop and a read-back, #26630) or MySQL's (#41873): MySQL has neither
 * `DROP INDEX IF EXISTS` nor `CREATE INDEX IF NOT EXISTS`, so there every drop
 * is guarded by a catalog read, the verdict is a read-back, and the builder is
 * handed the dialect so it can emit MySQL's own statement.
 *
 * MariaDB has no functional key parts at any version, so nothing can be replaced
 * there: {@link ensureMariaDbEmptyKeyGuard} adds a second unique key beside the
 * declared one instead (#43181).
 */

import { isUniqueViolationError, operatorFacingErrorText } from '@objectstack/types';

import { driverCanRunSql, resolveDriverClientName, resolveDriverExec } from './driver-exec.js';
import {
    SEAM_NO_ANSWER_DETAIL,
    catalogFamilyOf,
    isResultSet,
    normalizeRows,
    readColumnPresence,
    readIndexPresence,
} from './read-probe.js';
import { NULL_TENANT_SENTINEL, TENANT_TAKES_NULL, tenantKeyFormOf, type TenantKeyForm } from './tenant-key-form.js';

/**
 * Raw-SQL seam. The surface is resolved by `./driver-exec.ts`: `execute()`
 * first — the member `IDataDriver` declares non-optionally — then `raw()` as
 * the fallback for a host or third-party driver that defines it. That module's
 * header carries the argument; this order is shared with `ensureOverlayIndex`
 * and `seed-tenancy-backfill.ts`, which used to disagree with it.
 */
export type IndexExec = (sql: string) => Promise<unknown>;

/**
 * Resolve a raw-SQL seam for ONE table.
 *
 * Asks the engine which driver OWNS that table first (`getDriverForObject`)
 * rather than grabbing the engine-wide default: on a multi-datasource kernel the
 * platform objects can sit on their own datasource, and issuing DDL to the wrong
 * connection would either fail or tighten a table in the wrong database.
 *
 * ⚠️ Deliberately does NOT use `ensureOverlayIndex`'s bare `getDriver?.()`.
 * `ObjectQL.getDriver(objectName)` is REQUIRED to take an object name and THROWS
 * `No driver available for object 'undefined'` without one; the paradigm gets
 * away with it only because its whole body sits inside a swallow-everything
 * try/catch. Every probe here is individually guarded so this function returns
 * `undefined` instead of throwing into a boot hook.
 *
 * Returns `undefined` on hosts with no raw-SQL-capable driver — memory engines
 * and test doubles, where there is no DDL to issue and nothing to warn about.
 *
 * Table-parameterized since #8629, when `sys_setting` became the third caller.
 * The two older migrations each hard-coded their own table into a private copy
 * of this body; the copy is now one function and the table is its argument,
 * because a resolver that asks about the WRONG table is exactly the bug
 * `getDriverForObject` is here to prevent.
 */
export function resolveIndexExecForTable(engine: unknown, table: string): IndexExec | undefined {
    return resolveIndexSeamForTable(engine, table)?.exec;
}

/**
 * The raw-SQL seam for ONE table, PLUS the dialect the driver behind it speaks.
 *
 * [#17175] The pair, for the same structural reason `seed-tenancy-backfill.ts`
 * takes a seam rather than a bare exec (#9381): a statement compiled for a
 * dialect nobody resolved is a statement compiled for a guess. The presence
 * probe in `read-probe.ts` needs the dialect to pick a catalog arm, and
 * {@link resolveIndexExecForTable} — the pre-existing entry point, unchanged in
 * signature and behaviour — now reads its `exec` off this.
 *
 * `client` is `undefined` on a host that does not say, which is a real answer
 * and ⛔ never defaulted; the probe falls back to the caller's own statement.
 */
export function resolveIndexSeamForTable(
    engine: unknown,
    table: string,
): { exec: IndexExec; client?: string } | undefined {
    const driver: any = resolveSqlDriverForTable(engine, table);
    if (!driver) return undefined;
    const exec = resolveDriverExec(driver);
    // `resolveSqlDriverForTable` answers only a driver for which this
    // resolution succeeds, so `exec` is present here; the guard is for the
    // type, not for a reachable state.
    if (!exec) return undefined;
    return { exec, client: resolveDriverClientName(driver) };
}

/**
 * [#32164] Does the driver behind `table` hold its schema DDL back right now?
 *
 * `true` only while a one-shot CLI boot has armed deferred DDL on it
 * (`setDeferredDdl`, read back as the driver's `schemaDdlDeferred`): `os migrate
 * plan`, every other dry-run mode, and `os migrate apply` before its
 * confirmation. A schema-sync pass on such a boot records its DDL instead of
 * performing it, so an index a migration would build beside that DDL is a
 * write the operator never confirmed. The same reading `ObjectQLPlugin` takes
 * to leave the boot's schema-migration lock to that command. `false` for a
 * host with no raw-SQL driver, which builds nothing anyway.
 */
export function isSchemaDdlHeldBackForTable(engine: unknown, table: string): boolean {
    const driver = resolveSqlDriverForTable(engine, table);
    try {
        return (driver as { schemaDdlDeferred?: unknown } | undefined)?.schemaDdlDeferred === true;
    } catch {
        return false;
    }
}

/** The raw-SQL-capable driver behind `table`, the walk {@link resolveIndexSeamForTable} documents. */
function resolveSqlDriverForTable(engine: unknown, table: string): unknown {
    const engineAny = engine as any;
    const attempt = (fn: () => unknown): any => {
        try {
            return fn();
        } catch {
            return undefined;
        }
    };
    const canRunSql = (d: any): boolean => driverCanRunSql(d);

    let driver: any = attempt(() => engineAny?.getDriverForObject?.(table));
    if (!canRunSql(driver)) driver = attempt(() => engineAny?.driver);
    if (!canRunSql(driver)) driver = attempt(() => engineAny?.getDriver?.(table));
    if (!canRunSql(driver) && engineAny?.drivers instanceof Map) {
        driver = undefined;
        for (const candidate of engineAny.drivers.values()) {
            if (canRunSql(candidate)) {
                driver = candidate;
                break;
            }
        }
    }
    return canRunSql(driver) ? driver : undefined;
}

/**
 * Minimal logger surface, structurally compatible with `@objectstack/spec`'s
 * `Logger` (a bare console or a test double fits — but see `warn` below, which
 * #9754 made non-optional, so a double must now declare it).
 * Signatures mirror that contract exactly — notably `error(msg, Error, meta)`
 * versus `warn(msg, meta)` — so a host `Logger` is assignable as-is.
 */
export interface IndexMigrationLogger {
    info?(message: string, meta?: Record<string, any>): void;
    /**
     * The GUARANTEED fallback channel (#9754). `error` stays optional — hosts do
     * inject reduced sinks — so `warn` is where a durability report lands when
     * `error` is absent, and a fallback that may itself be missing is not a
     * fallback. `logProblem` below is exactly that degrade, and until this member
     * was required it could reach for two channels and find neither. Call sites
     * keep the `logger?.warn?.(…)` spelling as the backstop for hosts the TYPE
     * cannot reach; `SweepLogger` in plugin-email's `outbox-sweep.ts` carries the
     * full reasoning and the measurement.
     */
    warn(message: string, meta?: Record<string, any>): void;
    error?(message: string, error?: Error, meta?: Record<string, any>): void;
}

/**
 * Report a problem at the loudest level the host offers, bridging the two
 * different shapes (`error` takes an Error, `warn` takes metadata) so callers
 * never have to care which one exists.
 */
export function logProblem(
    logger: IndexMigrationLogger | undefined,
    message: string,
    detail: string,
): void {
    if (logger?.error) {
        logger.error(message, new Error(detail));
        return;
    }
    logger?.warn?.(message, { detail });
}

export type PartialIndexStatus =
    /** The tighter index is in place under its real name. */
    | 'created'
    /**
     * The dialect rejects the form — `CREATE INDEX … WHERE` (no dialect of
     * MySQL has partial indexes) or `COALESCE` functional key parts
     * (MySQL < 8.0.13 / MariaDB). Previous index kept.
     */
    | 'unsupported'
    /** Existing rows violate the tighter key. Previous index kept, operator told. */
    | 'conflict'
    /** No raw-SQL-capable driver reachable (memory/mock hosts). No-op. */
    | 'no-driver'
    /** Anything else, best-effort. Previous index kept. */
    | 'failed';

/**
 * How far to follow an `error.cause` chain — deliberately the same bound as
 * `isUniqueViolationError`'s `MAX_CAUSE_DEPTH` in `@objectstack/types` (#6848).
 *
 * Counted the same way too: the thrown value itself is depth 0, so this admits
 * the outer error plus four wrapper levels below it. The two arms of {@link
 * classifyIndexFailure} reading the SAME depth is the whole point — see that
 * function's "Why both arms walk" note.
 *
 * It is also the only cycle guard, again matching the predicate: a `cause`
 * chain that loops back on itself is bounded rather than detected, because a
 * bound terminates a cycle just as well as a visited-set does and the predicate
 * this mirrors has no visited-set to mirror.
 */
const MAX_CAUSE_DEPTH = 4;

/**
 * Every message channel on one thrown value and its `cause` chain, in order.
 *
 * Deliberately a local walk. `@objectstack/types` owns the *conflict* question
 * and exports a predicate for it, but it exposes no reusable message-collecting
 * helper — its own chain walkers (`matchesUniqueViolation`,
 * `findUniqueViolationColumn`) are private and each answers its own question
 * rather than handing back text. Hoisting a shared collector there would widen
 * that package's contract for a single consumer, so this stays here and stays
 * pinned to the bound above.
 */
function collectIndexFailureText(error: unknown, depth: number, into: string[]): void {
    if (error === null || error === undefined || depth > MAX_CAUSE_DEPTH) return;
    if (typeof error === 'string') {
        into.push(error);
        return;
    }
    if (typeof error !== 'object') {
        into.push(String(error));
        return;
    }
    const err = error as { message?: unknown; cause?: unknown };
    if (typeof err.message === 'string') into.push(err.message);
    collectIndexFailureText(err.cause, depth + 1, into);
}

/**
 * The text the DIALECT arm judges, from a thrown value of any shape.
 *
 * `message` first, because that is the channel a driver writes its refusal on;
 * then the same channel one step at a time down `cause`, because pool and
 * query-builder layers re-throw with the original attached and the refusal is
 * then the ONLY copy of the dialect's answer (#6848). `String()` only as the
 * last resort — which is what a bare string resolves to unchanged, so a caller
 * holding nothing but prose is judged exactly as before.
 *
 * ⚠️ The levels are joined with a NEWLINE, never a space. Two of the dialect
 * vocabulary's alternatives are multi-word (`where clause`, `near "where"`), so
 * a space would let a phrase be synthesised across a wrapper boundary that no
 * single driver ever wrote — an outer message ending in `where` above a cause
 * beginning with `clause` would read as a dialect refusal. A newline cannot
 * match the literal space in those alternatives, so each level is still judged
 * on text some layer actually emitted.
 */
function indexFailureText(error: unknown): string {
    const texts: string[] = [];
    collectIndexFailureText(error, 0, texts);
    return texts.length > 0 ? texts.join('\n') : String(error);
}

/**
 * Was the statement refused because an index of that NAME already exists?
 *
 * Several processes that start at the same moment all build under one probe
 * name, and the later ones meet the first one's index. `isUniqueViolationError`
 * claims that refusal, because its wording says "duplicate key" as well, and
 * the report then says that existing rows repeat when none do. Two forms:
 *
 * - MySQL and MariaDB, `Duplicate key name 'idx'` (ER_DUP_KEYNAME, 1061). A
 *   repeated row is `Duplicate entry '…' for key '…'` (ER_DUP_ENTRY, 1062), and
 *   its entry is a stored value that can hold any words, these included, so a
 *   text with that opening is never read as a taken name.
 * - PostgreSQL, where `CREATE INDEX IF NOT EXISTS` run twice at once collides
 *   in the catalog's own unique index: `duplicate key value violates unique
 *   constraint "pg_class_relname_nsp_index"` (23505, the code of a repeated
 *   row). A repeated row names the index being built instead.
 *
 * Read down `cause` to the depth both arms of {@link classifyIndexFailure} read.
 */
function isIndexNameTaken(error: unknown, depth: number): boolean {
    if (error === null || error === undefined || depth > MAX_CAUSE_DEPTH) return false;
    if (typeof error !== 'object') return saysIndexNameTaken(String(error));
    const err = error as { code?: unknown; errno?: unknown; message?: unknown; cause?: unknown };
    if (err.code === 'ER_DUP_KEYNAME' || err.code === 1061 || err.errno === 1061) return true;
    if (err.code === 'ER_DUP_ENTRY' || err.code === 1062 || err.errno === 1062) return false;
    if (typeof err.message === 'string' && saysIndexNameTaken(err.message)) return true;
    return isIndexNameTaken(err.cause, depth + 1);
}

function saysIndexNameTaken(text: string): boolean {
    if (/duplicate entry/i.test(text)) return false;
    return /duplicate key name '|unique constraint "pg_class_relname_nsp_index"/i.test(text);
}

/**
 * Classify a failed `CREATE UNIQUE INDEX`, from the thrown ERROR (#6699).
 *
 * ## The two arms, and why the order is load-bearing
 *
 * Duplicate-row wording is checked BEFORE dialect wording: MySQL's duplicate
 * error mentions the key, and some drivers wrap both facts in one string, so
 * the more specific verdict has to win or a real data conflict would be
 * misreported as "this dialect cannot build this index".
 *
 * The dialect arm covers both refusals a single `unsupported` verdict has to
 * stand for, because MySQL hits them together and one error string cannot be
 * split: no partial indexes at all, and (before 8.0.13 / on MariaDB) no
 * functional key parts for `COALESCE` parts. Both leave the same outcome — the
 * previous index stays — so one verdict is enough.
 *
 * An index NAME that is already taken is neither ({@link isIndexNameTaken}): no
 * row repeats, and the dialect can build the index. It is `failed`, whose report
 * names no rows and carries the refusal.
 *
 * ## Why the first arm is not this module's own regex any more
 *
 * "Is this a unique-constraint violation?" is one question, and #6250 gave it
 * one named answer — `isUniqueViolationError` in `@objectstack/types`. This
 * function carried a **fifth** private vocabulary for it (#6699, missed by that
 * inventory because it lives in a package none of the other four touched), and
 * the copy was strictly weaker in the way that inventory was about: it read the
 * **message channel only**. A driver that reports the conflict on `code` /
 * `errno` — SQLite's `SQLITE_CONSTRAINT_UNIQUE`, MySQL's `ER_DUP_ENTRY` /
 * errno `1062`, Postgres' SQLSTATE `23505` — while giving unhelpful prose
 * (`insert failed`, a pooled wrapper's `Write failed`, or the condition one step
 * down `error.cause`) was classified `failed` here, where the shared predicate
 * answers `true`. Same shape as the hole that made every MySQL conflict a 500
 * in `mapDataError` before #6541.
 *
 * The predicate answers the FIRST arm only. It has no opinion about dialect
 * support, so the second arm stays this module's own — and stays second.
 *
 * ## Why both arms walk `cause` (#6848)
 *
 * They read the same depth because they are asked the same way. #6699 gave the
 * first arm the shared predicate's four-level `cause` walk and left the second
 * on the outer message alone; the two then disagreed about how deeply a driver
 * is allowed to wrap. A dialect refusal arriving behind a pooled wrapper —
 * outer prose `Write failed`, the real `near "WHERE": syntax error` one step
 * down — was graded `failed` rather than `unsupported`.
 *
 * That gap is **not** a wording difference, which is why it was worth closing
 * rather than documenting. `sys-setting-identity-index.ts` disposes of the
 * two verdicts identically (keep the previous index, report at `error`), but
 * `overlay-index.ts` builds the composite **fallback lookup index** on
 * `unsupported` and only there — offered precisely because a dialect that
 * cannot take the partial form should still get the lookup. Under a `failed`
 * verdict that branch never runs and the fallback is reported `not-attempted`
 * instead of `ensured` / `refused`, so the wrap depth silently decides whether
 * the degradation target is built at all.
 *
 * No driver shipped today produces that shape — every one hands knex's error
 * back with the dialect text on the outer message, which is why every case here
 * matched on the first read. This closes a dormant asymmetry, not a live defect.
 *
 * ⚠️ Pass the **error**, not `err.message`. A string still works (the predicate
 * reads it on the message channel, and so does {@link indexFailureText}), but a
 * caller that unwraps first throws away the `code` / `errno` / `cause` channels
 * that are the whole reason this reads the object — and, since #6848, the
 * dialect answer too when a wrapper holds the useless half.
 */
export function classifyIndexFailure(error: unknown): PartialIndexStatus {
    if (isUniqueViolationError(error) && !isIndexNameTaken(error, 0)) {
        return 'conflict';
    }
    if (/partial|where clause|near "where"|near 'where'|functional|syntax/i.test(indexFailureText(error))) {
        return 'unsupported';
    }
    return 'failed';
}

/**
 * [#26630] How many identity keys the existing rows duplicate, and how many rows
 * hold them — the count a `'conflict'` report owes the operator (ADR-0120 D4),
 * read through the caller's own duplicate probe so the two can never disagree
 * about what counts as a duplicate.
 *
 * Counts only. ⛔ No key value leaves this function: the rows being counted can
 * be secret settings, and the caller already prints the statement that lists
 * them for an operator who decides to look.
 *
 * `duplicateProbeSql` must be a grouped statement projecting `duplicate_rows`
 * (both identity migrations' `build…DuplicateProbeSql` are). Answers `undefined`
 * when the count cannot be read, and the report then simply carries no count —
 * a best-effort addition must never cost the report it is added to.
 */
export async function countDuplicateKeys(
    exec: IndexExec,
    duplicateProbeSql: string,
): Promise<{ keys: number; rows: number } | undefined> {
    try {
        const result = await exec(
            `SELECT COUNT(*) AS duplicate_keys, SUM(duplicate_rows) AS duplicate_rows ` +
                `FROM (${duplicateProbeSql}) duplicates`,
        );
        if (!isResultSet(result)) return undefined;
        const row = normalizeRows(result)[0];
        const keys = Number(row?.duplicate_keys ?? 0);
        const rows = Number(row?.duplicate_rows ?? 0);
        if (!Number.isFinite(keys) || !Number.isFinite(rows)) return undefined;
        return { keys, rows };
    } catch {
        return undefined;
    }
}

/**
 * The count as the clause a `'conflict'` line carries, or `''` when there is
 * none to give. Shared so both identity migrations word it the same way.
 */
export function describeDuplicateKeys(count: { keys: number; rows: number } | undefined): string {
    if (!count || count.keys < 1) return '';
    return (
        ` (${count.keys} duplicated ${count.keys === 1 ? 'key' : 'keys'}, ` +
        `held by ${count.rows} ${count.rows === 1 ? 'row' : 'rows'})`
    );
}

/**
 * `DROP INDEX IF EXISTS`, swallowing everything.
 *
 * Best-effort by contract. MySQL has no `DROP INDEX IF EXISTS <name>` form at
 * all, so this throws there on every call — and `driver-sql` logs each refused
 * raw statement at `error`, which is why a caller that names its table and
 * dialect never reaches this on MySQL: {@link probeThenReplaceIndex} takes the
 * catalog-guarded MySQL order there (#41873).
 */
export async function dropIndexQuietly(exec: IndexExec, indexName: string): Promise<void> {
    try {
        await exec(`DROP INDEX IF EXISTS ${indexName}`);
    } catch {
        // Best-effort — see above.
    }
}

export interface ProbeThenReplaceOptions {
    /** The real index name, which the rebuilt index must claim. */
    indexName: string;
    /** Throwaway name used to prove the form is possible before dropping anything. */
    probeIndexName: string;
    /**
     * Builds the tighter `CREATE …` statement for a given index name, in the
     * spelling of `client` (the same value as {@link client} below, handed
     * through so a builder with a MySQL form can pick it; a builder with one
     * spelling ignores it).
     */
    buildSql: (indexName: string, client?: string) => string;
    /**
     * [#26630] The table the index is on, and the knex client name of the seam
     * (`resolveIndexSeamForTable`'s `client`). Together they select the
     * PostgreSQL or the MySQL arm of the replace step — see
     * {@link probeThenReplaceIndex} — and, on SQLite and PostgreSQL, the read
     * that leaves a standing index alone. Either one missing keeps the
     * dialect-blind order exactly as it was.
     */
    table?: string;
    client?: string;
}

export interface ProbeThenReplaceOutcome {
    status: PartialIndexStatus;
    /** Driver error text, when there was one. */
    detail?: string;
    /**
     * Which step failed, when one did.
     *
     * `'probe'` — nothing was touched; whatever index held {@link
     * ProbeThenReplaceOptions.indexName} is exactly as it was.
     *
     * `'replace'` — the probe had already proven the form buildable, so the
     * real name was dropped and the rebuild then failed anyway (a race with
     * another process is the only way to get here). The caller owes the loudest
     * report it has: this is the one branch where the name may now hold nothing.
     *
     * `'verify'` — [#26630] PostgreSQL and MySQL. The definition read back
     * under the real name is not the one the probe built, so the tighter key
     * is NOT in place. The one way there is the name still being held by what
     * the drop could not remove (`detail` carries the refusal): on PostgreSQL
     * `CREATE … IF NOT EXISTS` then succeeds as a no-op, and on MySQL the
     * create is not attempted at all. The previous index is what is
     * enforcing, so it is reported as `'failed'` with the caller's "existing
     * index unchanged" wording, never as `'created'`.
     */
    failedAt?: 'probe' | 'replace' | 'verify';
    /**
     * MySQL only, after a `'created'` that replaced a hash-shadow-carried
     * index: the shadow column that index was keyed on, which nothing keys any
     * more. See {@link retireMysqlShadowColumn}. `dropped: false` carries the
     * refusal in `detail`; the index itself is in place either way.
     */
    retiredShadowColumn?: { column: string; dropped: boolean; detail?: string };
}

/**
 * MySQL's identifier quote — backticks, with an embedded backtick doubled.
 * Every identifier, never only the reserved ones: MySQL adds reserved words in
 * point releases, so a list of them is wrong sooner or later (the reasoning
 * `sys-setting-identity-index.ts` records at its own copy of this rule).
 */
export function quoteMysqlIdentifier(name: string): string {
    return `\`${name.replace(/`/g, '``')}\``;
}

/**
 * The CREATE statement of a NULL-safe UNIQUE index on MySQL 8.0.13+: ONE
 * functional key part over the driver's hash-shadow digest of the key parts,
 * `UNHEX(SHA2(CONCAT(part, 0x1f, part, …), 256))`.
 *
 * Why a digest and not the key parts themselves: measured on MySQL 8.0.46, the
 * driver keys both identity tables on a hash shadow already, because their
 * columns are too wide for InnoDB's 3072-byte key (a five-part key over
 * `VARCHAR(255)` utf8mb4 columns is refused, ER_TOO_LONG_KEY), and a 32-byte
 * digest always fits. It is the spelling `user-permission-set-packageless-index.ts`
 * already builds on this dialect, and the digest `driver-sql`'s own shadow
 * column stores; the one difference is that the NULL-safe parts arrive here
 * already folded through `COALESCE`, so a NULL no longer turns the whole
 * digest NULL (which a UNIQUE index exempts, the defect this index fixes).
 *
 * `keyParts` are spelled by the caller for MySQL, backtick-quoted. No
 * `IF NOT EXISTS`: MySQL has none for `CREATE INDEX`.
 *
 * `rowScope` is the partial index's `WHERE`, which MySQL has none of: a row
 * outside it digests to NULL, and a UNIQUE index exempts NULLs. MySQL stores
 * the `CASE` and the comparison in it each in parentheses of its own, so both
 * are written that way and {@link comparableMysqlIndexKey} knows a standing
 * index again; the caller brings the comparison's.
 */
export function buildMysqlDigestUniqueIndexSql(
    indexName: string,
    table: string,
    keyParts: readonly string[],
    rowScope?: string,
): string {
    const digest = `UNHEX(SHA2(CONCAT(${keyParts.join(', 0x1f, ')}), 256))`;
    return (
        `CREATE UNIQUE INDEX ${quoteMysqlIdentifier(indexName)} ON ${quoteMysqlIdentifier(table)} ` +
        `((${rowScope === undefined ? digest : `(CASE WHEN ${rowScope} THEN ${digest} END)`}))`
    );
}

/**
 * The definition PostgreSQL holds under `indexName`, from the part after ` ON `
 * — the table, the access method and the key parts — so two indexes built from
 * one statement under two names compare equal. `pg_get_indexdef` prints both
 * the same way (it, not this repo, normalizes `''` to `''::text`), which is why
 * the probe's own definition is the target rather than a literal of ours.
 *
 * Resolved through `to_regclass` and the search path, the way `read-probe.ts`'s
 * PostgreSQL arm resolves a table, so it answers about the index the unqualified
 * DDL above it just touched. `undefined` = no index holds the name.
 */
async function readPostgresIndexDefinition(
    exec: IndexExec,
    indexName: string,
): Promise<{ definition?: string } | { error: string }> {
    let result: unknown;
    try {
        result = await exec(`SELECT pg_get_indexdef(to_regclass('"${indexName}"')) AS indexdef`);
    } catch (err: unknown) {
        return { error: operatorFacingErrorText(err) };
    }
    if (!isResultSet(result)) {
        return { error: `the read-back of '${indexName}' returned no result set` };
    }
    const value = normalizeRows(result)[0]?.indexdef;
    if (typeof value !== 'string') return { definition: undefined };
    const on = value.indexOf(' ON ');
    return { definition: on < 0 ? value : value.slice(on) };
}

/**
 * [#43198] Apply `respell` to a statement outside its string literals. A literal
 * is part of the key it stands in, so its letters and spaces are kept as they
 * are; `respell` sees `'<number>'` in its place. `undefined` when the quotes do
 * not pair up.
 */
function respellOutsideLiterals(text: string, respell: (masked: string) => string): string | undefined {
    const literals: string[] = [];
    const masked = text.replace(/'(?:[^']|'')*'/g, (literal) => `'${literals.push(literal) - 1}'`);
    if (masked.replace(/'\d+'/g, '').includes("'")) return undefined;
    return respell(masked).replace(/'(\d+)'/g, (_masked, at: string) => literals[Number(at)]!);
}

/**
 * [#42845] One spelling for the two texts of a PostgreSQL index definition: the
 * `CREATE [UNIQUE] INDEX` a caller builds, and what `pg_get_indexdef` prints for
 * the index it built. PostgreSQL adds casts (`''::character varying`), wraps the
 * predicate in parentheses, and names the schema and the access method; those
 * are removed here, nothing else is, and nothing inside a string literal. The
 * table is not compared: the caller reads the index off the table it asked about.
 *
 * `undefined` for a text this does not recognise, and for any access method but
 * btree, which is the only one these migrations build. ⛔ Never widen it to make
 * two texts meet: an unmatched definition only costs the rebuild it always cost,
 * a wrongly matched one leaves a looser key in force.
 */
export function comparablePostgresIndexKey(sql: string): string | undefined {
    const parsed = /^\s*CREATE (UNIQUE )?INDEX .*? ON .*?(?: USING (\w+))? ?(\(.*)$/s.exec(sql);
    if (!parsed || (parsed[2] ?? 'btree') !== 'btree') return undefined;
    const key = respellOutsideLiterals(parsed[3]!, (masked) =>
        masked
            .replace(/"/g, '')
            // A cast. PostgreSQL prints type names in lowercase and keywords in
            // uppercase, so `''::character varying IS NULL` loses only the type.
            .replace(/::[a-z_]+(?: [a-z_]+)*(?:\(\d+(?:, ?\d+)*\))?/g, '')
            // `(state)::text` leaves `(state)`: one bare name in its own parentheses,
            // where no function name precedes them.
            .replace(/(^|[\s(,])\((\w+)\)(?=[ =)])/g, '$1$2')
            .replace(/ WHERE \((.*)\)$/s, ' WHERE $1')
            .replace(/\s+/g, ' ')
            .trim(),
    );
    return key === undefined ? undefined : `${parsed[1] ? 'unique ' : ''}${key}`;
}

/** What {@link readIndexStanding} found under an index name. */
export interface IndexStanding {
    /**
     * - `stands`: the name holds the wanted definition, so building it would
     *   change nothing;
     * - `missing`: the catalog answered, and the name holds another definition
     *   (the declared, NULL-distinct one these migrations replace) or nothing;
     * - `unreadable`: the catalog could not be asked, and `detail` says why.
     *   ⛔ Never read as either of the others.
     */
    verdict: 'stands' | 'missing' | 'unreadable';
    detail?: string;
}

/**
 * [#42845, #42938] Does `indexName` on `table` already hold the definition
 * `wantedSql` would build? One catalog read, no DDL.
 *
 * The NAME alone cannot say so: these migrations claim the declared index's own
 * name, so it is held on a table that never had the tighter key too. What is
 * compared, per dialect:
 *
 * - PostgreSQL: `pg_get_indexdef` against the statement
 *   ({@link comparablePostgresIndexKey}), and only for an index PostgreSQL
 *   enforces (`indisvalid`).
 * - SQLite: the statement itself, which `sqlite_master` keeps verbatim from the
 *   index name on.
 * - MySQL: that the name holds one UNIQUE functional key part, which has no
 *   column name in the catalog. The declared form never has one (plain columns,
 *   or the driver's shadow column). It does not compare the expression, which
 *   the server stores in its own spelling, so it answers a plan and ⛔ never
 *   spares {@link probeThenReplaceIndexMysql} its read-back. The one part it
 *   asks for is the folded organization, when that is wanted (#46588).
 *
 * [#46588] `tenantTakesNull` is a catalog expression read in the same statement
 * (`tenant-key-form.ts`), and `wantedSql` is then asked for the key form it calls
 * for. PostgreSQL and SQLite only: MySQL's caller settles the form first.
 *
 * Why it is asked before the probe on PostgreSQL and SQLite: the probe is a
 * `CREATE INDEX`, which PostgreSQL allows only to the table's owner. A server
 * running as a role without DDL rights got one refused statement and one `could
 * not rebuild` line per index on every boot, for an index that was in place. And
 * these builds run after every schema-sync pass, where a rebuild would leave a
 * serving table without its key for a moment.
 */
export async function readIndexStanding(
    exec: IndexExec,
    { table, indexName, wantedSql: asked, client, tenantTakesNull }: {
        table: string;
        indexName: string;
        wantedSql: string | ((tenantKey: TenantKeyForm) => string);
        client?: string;
        tenantTakesNull?: string;
    },
): Promise<IndexStanding> {
    const family = catalogFamilyOf(client);
    const wantedFor = (row?: Record<string, unknown>): string =>
        typeof asked === 'string' ? asked : asked(tenantKeyFormOf(row));
    const alsoRead = tenantTakesNull === undefined ? '' : `, ${tenantTakesNull} AS ${TENANT_TAKES_NULL}`;
    let sql: string;
    let holds: (rows: Record<string, unknown>[]) => boolean;
    if (family === 'postgres') {
        if (comparablePostgresIndexKey(wantedFor()) === undefined) return { verdict: 'unreadable', detail: `the definition of '${indexName}' cannot be compared` };
        sql =
            `SELECT pg_get_indexdef(i.indexrelid) AS standing_indexdef${alsoRead} FROM pg_index i ` +
            `JOIN pg_class c ON c.oid = i.indexrelid ` +
            `WHERE i.indrelid = to_regclass('"${table}"') AND c.relname = '${indexName}' AND i.indisvalid`;
        holds = (rows) => {
            const definition = rows[0]?.standing_indexdef;
            return typeof definition === 'string' && comparablePostgresIndexKey(definition) === comparablePostgresIndexKey(wantedFor(rows[0]));
        };
    } else if (family === 'sqlite') {
        sql =
            `SELECT sql AS standing_indexdef${alsoRead} FROM sqlite_master ` +
            `WHERE type = 'index' AND name = '${indexName}' AND tbl_name = '${table}'`;
        holds = (rows) =>
            rows[0]?.standing_indexdef === wantedFor(rows[0]).replace(/^(CREATE (?:UNIQUE )?INDEX) IF NOT EXISTS /, '$1 ');
    } else if (family === 'mysql') {
        // Only a server with functional key parts has the `expression` column, and only it can hold this form.
        const folds = wantedFor().includes(NULL_TENANT_SENTINEL);
        sql =
            `SELECT column_name AS column_name, non_unique AS non_unique${folds ? ', expression AS expression' : ''} ` +
            `FROM information_schema.statistics ` +
            `WHERE table_schema = DATABASE() AND table_name = '${table}' AND index_name = '${indexName}'`;
        holds = (rows) =>
            rows.length === 1 &&
            rows[0]!.column_name === null &&
            String(rows[0]!.non_unique) === '0' &&
            (!folds || String(rows[0]!.expression).includes(NULL_TENANT_SENTINEL));
    } else {
        return {
            verdict: 'unreadable',
            detail: `there is no catalog statement for the ${client ? `'${client}'` : 'unnamed'} dialect`,
        };
    }
    let result: unknown;
    try {
        result = await exec(sql);
    } catch (err: unknown) {
        return { verdict: 'unreadable', detail: operatorFacingErrorText(err) };
    }
    if (!isResultSet(result)) return { verdict: 'unreadable', detail: SEAM_NO_ANSWER_DETAIL };
    return { verdict: holds(normalizeRows(result)) ? 'stands' : 'missing' };
}

/**
 * [#26630] Free `indexName` on PostgreSQL, where it can be held by a CONSTRAINT.
 *
 * knex's `table.unique()` — what `SqlDriver.syncDeclaredIndexes` calls for a
 * declared unique with no NULL-safe column — compiles there to `ALTER TABLE …
 * ADD CONSTRAINT … UNIQUE`, and `DROP INDEX` on the index backing it is refused
 * (2BP01). The spelling is the driver's own `dropIndexIfExists`: the constraint
 * form first, then the index form, each `IF EXISTS` so whichever one does not
 * hold the name is a no-op. ⛔ No `CASCADE`: nothing else may depend on an
 * identity key, and if something does the refusal is the report.
 *
 * Returns the first refusal's text, or `undefined` when both ran. It is not
 * the verdict — the read-back after the create is — only what `detail` names
 * when the read-back says the name is still held.
 */
async function freePostgresIndexName(
    exec: IndexExec,
    table: string,
    indexName: string,
): Promise<string | undefined> {
    let refusal: string | undefined;
    for (const sql of [
        `ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS ${indexName}`,
        `DROP INDEX IF EXISTS ${indexName}`,
    ]) {
        try {
            await exec(sql);
        } catch (err: unknown) {
            refusal ??= operatorFacingErrorText(err);
        }
    }
    return refusal;
}

/**
 * Build `indexName`'s tighter definition without ever leaving the table
 * unprotected. See the module header for the order and its rationale.
 *
 * Never throws: a boot must not fail because an index could not be tightened,
 * so every branch returns a status instead.
 */
export async function probeThenReplaceIndex(
    exec: IndexExec,
    { indexName, probeIndexName, buildSql, table, client }: ProbeThenReplaceOptions,
): Promise<ProbeThenReplaceOutcome> {
    const family = catalogFamilyOf(client);
    // An index that already holds the wanted definition is left alone, with no
    // DDL. MySQL's arm asks the same with its own, stricter comparison.
    if (table !== undefined && (family === 'postgres' || family === 'sqlite')) {
        const wantedSql = buildSql(indexName, client);
        const { verdict } = await readIndexStanding(exec, { table, indexName, wantedSql, client });
        if (verdict === 'stands') return { status: 'created' };
    }
    if (table !== undefined && family === 'postgres') {
        return probeThenReplaceIndexPostgres(exec, { indexName, probeIndexName, buildSql, table, client });
    }
    if (table !== undefined && family === 'mysql') {
        return probeThenReplaceIndexMysql(exec, { indexName, probeIndexName, buildSql, table, client });
    }
    // ── Step 1: prove the form is possible WITHOUT touching the index that is
    // currently protecting the table. The leading drop clears residue from a
    // process that died mid-probe on an earlier boot. ─────────────────────────
    await dropIndexQuietly(exec, probeIndexName);
    try {
        await exec(buildSql(probeIndexName, client));
    } catch (err: unknown) {
        // `detail` is the OPERATOR-facing text: the dialect's own prose, read
        // out of the `cause` the raw seam attaches when it declares its fault
        // (#16019/commit 5a95b0e93 — see the module header). Callers STORE it, and a
        // stored record is the only copy its reader ever gets.
        // The VERDICT is taken from the error object itself, so a conflict
        // reported on `code` / `errno` / `cause` with unhelpful prose is still
        // classified as one (#6699) — unwrapping first is exactly what the
        // migration onto the shared predicate exists to stop.
        const detail = operatorFacingErrorText(err);
        await dropIndexQuietly(exec, probeIndexName);
        return { status: classifyIndexFailure(err), detail, failedAt: 'probe' };
    }
    await dropIndexQuietly(exec, probeIndexName);

    // ── Step 2: the form is known-buildable on this dialect, over this data.
    // Claim the real name. ────────────────────────────────────────────────────
    await dropIndexQuietly(exec, indexName);
    try {
        await exec(buildSql(indexName, client));
    } catch (err: unknown) {
        const detail = operatorFacingErrorText(err);
        return { status: 'failed', detail, failedAt: 'replace' };
    }
    return { status: 'created' };
}

/**
 * [#26630] The same order on PostgreSQL, with the two steps the dialect-blind
 * order gets wrong there.
 *
 * 1. **The drop.** The real name can be held by a UNIQUE CONSTRAINT (see
 *    {@link freePostgresIndexName}), which `DROP INDEX` cannot remove. Measured
 *    on 18.2.0 against PostgreSQL 16: both identity migrations printed a 2BP01
 *    on every boot and left the plain, NULL-distinct key in place.
 * 2. **The verdict.** Both callers build `CREATE UNIQUE INDEX IF NOT EXISTS`,
 *    and under a name still held that statement succeeds and does nothing — so
 *    `'created'` was reported for a no-op. Here `'created'` is only answered
 *    after the definition under the real name READS BACK equal to the one the
 *    probe built. Anything else is `'failed'` at `'verify'`.
 *
 * The probe step is unchanged except for reading the probe's definition before
 * dropping it; a probe whose definition cannot be read fails at `'probe'`,
 * before anything that is enforcing was touched.
 *
 * [#42845] An index that already holds the wanted definition never gets here
 * ({@link probeThenReplaceIndex}).
 */
async function probeThenReplaceIndexPostgres(
    exec: IndexExec,
    { indexName, probeIndexName, buildSql, table, client }: ProbeThenReplaceOptions & { table: string },
): Promise<ProbeThenReplaceOutcome> {
    await dropIndexQuietly(exec, probeIndexName);
    try {
        await exec(buildSql(probeIndexName, client));
    } catch (err: unknown) {
        const detail = operatorFacingErrorText(err);
        await dropIndexQuietly(exec, probeIndexName);
        return { status: classifyIndexFailure(err), detail, failedAt: 'probe' };
    }
    const target = await readPostgresIndexDefinition(exec, probeIndexName);
    await dropIndexQuietly(exec, probeIndexName);
    if ('error' in target || target.definition === undefined) {
        return {
            status: 'failed',
            detail:
                'error' in target
                    ? target.error
                    : `the probe index '${probeIndexName}' was created but its definition could not be read back`,
            failedAt: 'probe',
        };
    }

    const refusal = await freePostgresIndexName(exec, table, indexName);
    try {
        await exec(buildSql(indexName, client));
    } catch (err: unknown) {
        const detail = operatorFacingErrorText(err);
        return { status: 'failed', detail, failedAt: 'replace' };
    }
    const landed = await readPostgresIndexDefinition(exec, indexName);
    if (!('error' in landed) && landed.definition === target.definition) return { status: 'created' };
    const found =
        'error' in landed
            ? `its definition could not be read back (${landed.error})`
            : landed.definition === undefined
              ? 'no index holds that name'
              : `it reads back as '${landed.definition.trim()}'`;
    return {
        status: 'failed',
        detail:
            `'${indexName}' does not carry the tighter definition (${target.definition.trim()}): ${found}` +
            (refusal ? `. The drop was refused: ${refusal}` : ''),
        failedAt: 'verify',
    };
}

/**
 * One index as MySQL's catalog holds it: its key parts in key order (a plain
 * column, or a functional key part's stored expression) and whether it is
 * UNIQUE. `definition` is those facts as one comparable string — what the
 * probe built and what the real name holds compare equal exactly when they
 * enforce the same key, because MySQL normalizes both from one statement the
 * same way (the reason the PostgreSQL arm compares `pg_get_indexdef` output
 * rather than a literal of ours).
 */
interface MysqlIndexShape {
    definition: string;
    /** The one plain column the index keys, when it keys exactly one. */
    soleColumn?: string;
}

/**
 * Read `indexName` on `table` out of `information_schema.statistics`, scoped to
 * the connected schema the unqualified DDL acts on. `undefined` = no index
 * holds the name; `{ error }` = the catalog could not be read.
 *
 * Why the catalog is read before every drop on this dialect: MySQL has no
 * `DROP INDEX IF EXISTS`, and `driver-sql` logs every raw statement the server
 * refuses at `error`. So a drop issued blind at a name that is not there — the
 * probe name, on every boot — is an `ER_CANT_DROP_FIELD_OR_KEY` line in a
 * healthy boot's log. A drop issued here names an index the catalog has just
 * shown to exist.
 */
async function readMysqlIndex(
    exec: IndexExec,
    table: string,
    indexName: string,
): Promise<{ shape?: MysqlIndexShape } | { error: string }> {
    let result: unknown;
    try {
        result = await exec(
            `SELECT column_name AS column_name, expression AS expression, non_unique AS non_unique ` +
                `FROM information_schema.statistics ` +
                `WHERE table_schema = DATABASE() AND table_name = '${table}' AND index_name = '${indexName}' ` +
                `ORDER BY seq_in_index`,
        );
    } catch (err: unknown) {
        return { error: operatorFacingErrorText(err) };
    }
    if (!isResultSet(result)) {
        return { error: `the catalog read of '${indexName}' returned no result set` };
    }
    const rows = normalizeRows(result);
    if (rows.length === 0) return { shape: undefined };
    const parts = rows.map((r) => (r.column_name != null ? `\`${String(r.column_name)}\`` : `(${String(r.expression)})`));
    const unique = String(rows[0]!.non_unique) === '0';
    const soleColumn = rows.length === 1 && rows[0]!.column_name != null ? String(rows[0]!.column_name) : undefined;
    return { shape: { definition: `${unique ? 'UNIQUE ' : ''}(${parts.join(', ')})`, soleColumn } };
}

/** `DROP INDEX … ON …`, MySQL's only form. The refusal's text, or `undefined` when it ran. */
async function dropMysqlIndex(exec: IndexExec, table: string, indexName: string): Promise<string | undefined> {
    try {
        await exec(`DROP INDEX ${quoteMysqlIdentifier(indexName)} ON ${quoteMysqlIdentifier(table)}`);
        return undefined;
    } catch (err: unknown) {
        return operatorFacingErrorText(err);
    }
}

/**
 * The suffix `driver-sql`'s `hashShadowColumnFor` ends every hash-shadow column
 * name with (`HASH_SHADOW_SUFFIX` there). Re-spelled rather than imported, as
 * `read-probe.ts` re-spells the client vocabularies: this package does not
 * depend on the driver.
 */
const HASH_SHADOW_SUFFIX = '__hash';

/**
 * After the real name was rebuilt on MySQL: retire the hash-shadow column the
 * PREVIOUS index was keyed on, when it was one.
 *
 * On MySQL `driver-sql` carries a UNIQUE it cannot key directly on a STORED
 * generated `VARBINARY(32)` column (measured on 8.0.46: both identity tables).
 * Dropping the index by name leaves that column behind, keyed by nothing but
 * still recomputed on every insert and on every update of its sources, and the
 * driver's orphan-column pass skips shadows by design — so nobody else would
 * ever remove it. It is derived data, so dropping it loses nothing.
 *
 * Only a column that is (a) the previous index's one key part, (b) named the
 * way the driver names a shadow, (c) a GENERATED column, and (d) keyed by no
 * other index is dropped. Anything else is left exactly where it is.
 */
async function retireMysqlShadowColumn(
    exec: IndexExec,
    table: string,
    column: string,
): Promise<{ column: string; dropped: boolean; detail?: string } | undefined> {
    if (!column.endsWith(HASH_SHADOW_SUFFIX)) return undefined;
    try {
        const generated = normalizeRows(
            await exec(
                `SELECT extra AS extra FROM information_schema.columns ` +
                    `WHERE table_schema = DATABASE() AND table_name = '${table}' AND column_name = '${column}'`,
            ),
        );
        if (generated.length !== 1 || !/generated/i.test(String(generated[0]!.extra ?? ''))) return undefined;
        const keyedBy = normalizeRows(
            await exec(
                `SELECT index_name AS index_name FROM information_schema.statistics ` +
                    `WHERE table_schema = DATABASE() AND table_name = '${table}' AND column_name = '${column}'`,
            ),
        );
        if (keyedBy.length > 0) return undefined;
        await exec(`ALTER TABLE ${quoteMysqlIdentifier(table)} DROP COLUMN ${quoteMysqlIdentifier(column)}`);
        return { column, dropped: true };
    } catch (err: unknown) {
        return { column, dropped: false, detail: operatorFacingErrorText(err) };
    }
}

/**
 * Say what {@link retireMysqlShadowColumn} did, when it did anything: `info`
 * for a column dropped, `warn` for one that could not be — a functional
 * degradation (writes keep paying to compute a digest nothing reads), never a
 * durability one: the NULL-safe index is in place either way. Shared so both
 * identity migrations say it the same way.
 */
export function reportRetiredShadowColumn(
    logger: IndexMigrationLogger | undefined,
    table: string,
    retired: ProbeThenReplaceOutcome['retiredShadowColumn'],
): void {
    if (!retired) return;
    if (retired.dropped) {
        logger?.info?.(
            `[metadata-protocol] dropped the hash-shadow column "${retired.column}" on "${table}": the unique ` +
                'index it carried was replaced by the NULL-safe one, so nothing keys it any more.',
        );
        return;
    }
    logger?.warn?.(
        `[metadata-protocol] could not drop the hash-shadow column "${retired.column}" on "${table}", which ` +
            'nothing keys any more since its unique index was replaced by the NULL-safe one. The index is in place; ' +
            `the column only costs a digest on every write. Drop it by hand with: ALTER TABLE ` +
            `${quoteMysqlIdentifier(table)} DROP COLUMN ${quoteMysqlIdentifier(retired.column)}`,
        { detail: retired.detail ?? '' },
    );
}

/** What `SELECT VERSION()` answers, or `''` when it cannot be read. */
async function readMysqlVersion(exec: IndexExec): Promise<string> {
    try {
        const row = normalizeRows(await exec('SELECT VERSION() AS version'))[0];
        return String(row?.version ?? row?.VERSION ?? '');
    } catch {
        return '';
    }
}

/** MariaDB before 10.3 has no `INVISIBLE` column. A version that cannot be parsed is taken as newer. */
function isMariaDbWithoutInvisibleColumns(version: string): boolean {
    const parsed = /(\d+)\.(\d+)\.\d+-mariadb/i.exec(version);
    return parsed !== null && Number(parsed[1]) * 100 + Number(parsed[2]) < 1003;
}

/**
 * [#43078] Why this MySQL-family server cannot build an index over a functional
 * key part, or `undefined` when nothing says it cannot. Read from the version:
 * MariaDB has no functional key parts at any version, MySQL has them since
 * 8.0.13. A version that cannot be read or parsed is no obstacle: the build is
 * tried, and the server's own refusal answers.
 *
 * [#43198] TiDB answers as an old MySQL (`8.0.11-TiDB-v7.5.0`) and is named for
 * what it is. By its documentation it takes only listed functions in an
 * expression index, and the digest's `SHA2` and `UNHEX` are not among them,
 * unless its `allow-expression-index` setting is on. Not run on a TiDB.
 */
export async function readFunctionalKeyObstacle(exec: IndexExec): Promise<string | undefined> {
    const version = await readMysqlVersion(exec);
    if (/mariadb/i.test(version)) {
        const invisible = isMariaDbWithoutInvisibleColumns(version) ? ', and no INVISIBLE columns before 10.3' : '';
        return `the server is MariaDB (${version}), which has no functional key parts${invisible}`;
    }
    if (/tidb/i.test(version)) {
        return `the server is TiDB (${version}), which does not allow this index's functions in an index by default`;
    }
    const parsed = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
    if (!parsed) return undefined;
    const [major, minor, patch] = parsed.slice(1).map(Number) as [number, number, number];
    if (major * 10_000 + minor * 100 + patch >= 80_013) return undefined;
    return `the server is MySQL ${version}, and functional key parts came with MySQL 8.0.13`;
}

/**
 * [#43078] One spelling for a UNIQUE functional key, from the statement that
 * builds it or from {@link MysqlIndexShape.definition}: MySQL stores the
 * expression lower-cased, without spaces after commas, and its string literals
 * as `_utf8mb4\'…\'`. `undefined` for a statement that keys anything else.
 *
 * ⛔ Equal must mean the same key. What is dropped is the backslash before a
 * quote and, outside string literals, letter case, spaces and the charset
 * introducer. A literal that itself holds a backslash or an escaped quote is not
 * read (`undefined`). A server that spells it another way compares unequal, and
 * then only pays for the probe.
 */
function comparableMysqlIndexKey(text: string): string | undefined {
    const key = /^(?:CREATE UNIQUE INDEX `[^`]+` ON `[^`]+`|UNIQUE) (\(\(.*\)\))$/s.exec(text)?.[1];
    const unescaped = key?.replace(/\\'/g, "'");
    if (unescaped === undefined || unescaped.includes('\\')) return undefined;
    return respellOutsideLiterals(unescaped, (masked) =>
        masked
            .replace(/_\w+(?=')/g, '')
            .replace(/\s+/g, '')
            .toLowerCase(),
    );
}

/**
 * The same order on MySQL 8.0.13+, where the dialect-blind order cannot run at
 * all: MySQL has no `DROP INDEX IF EXISTS` and no `CREATE INDEX IF NOT EXISTS`,
 * so every statement of that order is `ER_PARSE_ERROR` there, each one logged
 * by the driver, and the probe is then misread as a dialect that cannot build
 * the index.
 *
 * 1. **Every drop is catalog-guarded** ({@link readMysqlIndex}): a statement
 *    the server refuses is an `error` line in the operator's log, so a healthy
 *    boot issues none.
 * 2. **The verdict is a read-back**, as on PostgreSQL: the probe's catalog
 *    definition is the target, and `'created'` is answered only when the real
 *    name reads back equal to it.
 * 3. **The replace is one statement**: the probe index takes the real name in
 *    the `ALTER TABLE` that drops the previous index, so the table is never
 *    without its key, and a refused statement leaves the previous one in force.
 * 4. **A real name that already holds the target is left alone**, and
 *    [#43078] with no probe when the catalog already says so
 *    ({@link comparableMysqlIndexKey}): the probe is DDL, which a server running
 *    as a user without that right was refused on every boot, over an index that
 *    was in place. A spelling the comparison does not know takes the probe, and
 *    the real index is still not dropped and rebuilt: a rebuild leaves the table
 *    without its key for the length of a DDL statement, and on this dialect each
 *    one is an online ALTER of the table.
 *
 * After a replace, the hash-shadow column the previous index was keyed on is
 * retired ({@link retireMysqlShadowColumn}).
 *
 * A server with no functional key parts (MySQL before 8.0.13, MariaDB) is
 * `'unsupported'` at `'probe'` with nothing touched. [#43078] Its version says
 * so ({@link readFunctionalKeyObstacle}) before the catalog is read, because
 * those servers' `information_schema.statistics` has no `expression` column and
 * the refused read was reported as the cause.
 */
async function probeThenReplaceIndexMysql(
    exec: IndexExec,
    { indexName, probeIndexName, buildSql, table, client }: ProbeThenReplaceOptions & { table: string },
): Promise<ProbeThenReplaceOutcome> {
    const unreadable = (detail: string): ProbeThenReplaceOutcome => ({ status: 'failed', detail, failedAt: 'probe' });

    const wanted = comparableMysqlIndexKey(buildSql(indexName, client));
    const obstacle = wanted === undefined ? undefined : await readFunctionalKeyObstacle(exec);
    if (obstacle !== undefined) return { status: 'unsupported', detail: obstacle, failedAt: 'probe' };

    // Residue of a process that died mid-probe on an earlier boot.
    const residue = await readMysqlIndex(exec, table, probeIndexName);
    if ('error' in residue) return unreadable(residue.error);
    if (residue.shape !== undefined) await dropMysqlIndex(exec, table, probeIndexName);

    const current = await readMysqlIndex(exec, table, indexName);
    if ('error' in current) return unreadable(current.error);
    if (current.shape !== undefined && wanted !== undefined && comparableMysqlIndexKey(current.shape.definition) === wanted) {
        return { status: 'created' };
    }

    try {
        await exec(buildSql(probeIndexName, client));
    } catch (err: unknown) {
        // A refused CREATE INDEX creates nothing on MySQL, so there is no probe
        // to clean up — and a blind drop would be one more refused statement.
        return { status: classifyIndexFailure(err), detail: operatorFacingErrorText(err), failedAt: 'probe' };
    }
    const target = await readMysqlIndex(exec, table, probeIndexName);
    if ('error' in target || target.shape === undefined || current.shape?.definition === target.shape.definition) {
        await dropMysqlIndex(exec, table, probeIndexName);
        if ('error' in target) return unreadable(target.error);
        if (target.shape !== undefined) return { status: 'created' };
        return unreadable(`the probe index '${probeIndexName}' was created but its definition could not be read back`);
    }

    const dropPrevious = current.shape === undefined ? '' : `DROP INDEX ${quoteMysqlIdentifier(indexName)}, `;
    try {
        await exec(
            `ALTER TABLE ${quoteMysqlIdentifier(table)} ${dropPrevious}` +
                `RENAME INDEX ${quoteMysqlIdentifier(probeIndexName)} TO ${quoteMysqlIdentifier(indexName)}`,
        );
    } catch (err: unknown) {
        await dropMysqlIndex(exec, table, probeIndexName);
        const previous =
            current.shape === undefined
                ? `no index holds '${indexName}'`
                : `'${indexName}' still holds its previous definition (${current.shape.definition})`;
        return { status: 'failed', detail: `${previous}: the replace was refused: ${operatorFacingErrorText(err)}`, failedAt: 'verify' };
    }
    const landed = await readMysqlIndex(exec, table, indexName);
    if ('error' in landed || landed.shape?.definition !== target.shape.definition) {
        const found =
            'error' in landed
                ? `its definition could not be read back (${landed.error})`
                : landed.shape === undefined
                  ? 'no index holds that name'
                  : `it reads back as '${landed.shape.definition}'`;
        return {
            status: 'failed',
            detail: `'${indexName}' does not carry the tighter definition (${target.shape.definition}): ${found}`,
            failedAt: 'replace',
        };
    }
    const retired =
        current.shape?.soleColumn !== undefined ? await retireMysqlShadowColumn(exec, table, current.shape.soleColumn) : undefined;
    return retired ? { status: 'created', retiredShadowColumn: retired } : { status: 'created' };
}

/**
 * [#43181] A second unique key for the rows whose nullable key column is empty,
 * on MariaDB, where the declared key cannot be tightened in place.
 *
 * The declared key stays: MariaDB keys its columns directly, so it goes on
 * enforcing every row that has a value in {@link emptyColumn}. It was measured
 * (10.11.14) that replacing it with the folded key makes `os migrate plan`
 * report a destructive `recreate_index` on the declared name, so the guard has
 * a name of its own.
 */
export interface MariaDbEmptyKeyGuard {
    table: string;
    /** The guard's own name, at most 58 characters: its carrier column is this plus `__hash`. */
    indexName: string;
    /** The nullable key column. The guard covers the rows where it `IS NULL`. */
    emptyColumn: string;
    /** The rest of the declared key, in key order. */
    keyColumns: readonly string[];
}

/** An index as `os migrate plan` describes it. */
export interface RuntimeIndexForm {
    index: string;
    keyParts: string[];
    rowScope: string | null;
    /** [#46588] `folded` when the declared name's key folds the empty organization on this database. */
    tenantKey?: TenantKeyForm;
}

/** The guard's row subset. */
export function mariaDbEmptyKeyGuardRowScope(guard: MariaDbEmptyKeyGuard): string {
    return `${guard.emptyColumn} IS NULL`;
}

/**
 * The guard's one `ALTER TABLE`, in the shape of the package-less guards'
 * MariaDB form (`activation-ledger-packageless-index.ts`): an INVISIBLE
 * generated column holding the driver's hash-shadow digest on the covered rows
 * and NULL on the others, which a UNIQUE key exempts, and the key over it. The
 * carrier's name and expression are what `driver-sql` reads as a partial unique
 * (`parseHashShadowRowScope`), so the drift differ leaves both alone.
 */
export function buildMariaDbEmptyKeyGuardSql(guard: MariaDbEmptyKeyGuard): string {
    const digest = `UNHEX(SHA2(CONCAT(${guard.keyColumns.map(quoteMysqlIdentifier).join(', 0x1f, ')}), 256))`;
    const carrier = quoteMysqlIdentifier(guard.indexName + HASH_SHADOW_SUFFIX);
    return (
        `ALTER TABLE ${quoteMysqlIdentifier(guard.table)} ADD COLUMN ${carrier} VARBINARY(32) ` +
        `GENERATED ALWAYS AS (CASE WHEN ${quoteMysqlIdentifier(guard.emptyColumn)} IS NULL THEN ${digest} END) ` +
        `VIRTUAL INVISIBLE, ADD UNIQUE KEY ${quoteMysqlIdentifier(guard.indexName)} (${carrier})`
    );
}

/** The key alone, over a carrier column that stands without it (a key dropped by hand). */
export function buildMariaDbEmptyKeyGuardKeySql(guard: MariaDbEmptyKeyGuard): string {
    return (
        `ALTER TABLE ${quoteMysqlIdentifier(guard.table)} ADD UNIQUE KEY ${quoteMysqlIdentifier(guard.indexName)} ` +
        `(${quoteMysqlIdentifier(guard.indexName + HASH_SHADOW_SUFFIX)})`
    );
}

/** Is this seam a MariaDB that can hold the guard (10.3 or later)? An unreadable version is not. */
export async function takesMariaDbEmptyKeyGuard(exec: IndexExec, client?: string): Promise<boolean> {
    if (catalogFamilyOf(client) !== 'mysql') return false;
    const version = await readMysqlVersion(exec);
    return /mariadb/i.test(version) && !isMariaDbWithoutInvisibleColumns(version);
}

/**
 * Build the guard where it does not stand. Never throws, never drops anything
 * and never touches a row.
 *
 * The catalog is read before any DDL and colliding rows are counted before the
 * build, because the driver logs every statement the server refuses at `error`.
 * `duplicateSql` is the owning migration's own listing, so the count, the report
 * and `os migrate duplicates` name the same rows. A build refused because
 * another process built the guard in between reads as `'created'`.
 */
export async function ensureMariaDbEmptyKeyGuard(
    exec: IndexExec,
    guard: MariaDbEmptyKeyGuard,
    { client, duplicateSql }: { client?: string; duplicateSql: string },
): Promise<{ status: PartialIndexStatus; detail?: string; duplicates?: string }> {
    const stands = async () =>
        (await readIndexPresence(exec, { table: guard.table, index: guard.indexName, client })) === 'present';
    if (await stands()) return { status: 'created' };

    const blocking = await countDuplicateKeys(exec, duplicateSql);
    if (blocking !== undefined && blocking.keys > 0) {
        return {
            status: 'conflict',
            detail: 'the colliding rows were read before the build, so the build was not attempted',
            duplicates: describeDuplicateKeys(blocking),
        };
    }

    const carrier = await readColumnPresence(exec, {
        table: guard.table,
        column: guard.indexName + HASH_SHADOW_SUFFIX,
        client,
    });
    try {
        await exec(carrier === 'present' ? buildMariaDbEmptyKeyGuardKeySql(guard) : buildMariaDbEmptyKeyGuardSql(guard));
        return { status: 'created' };
    } catch (err: unknown) {
        if (await stands()) return { status: 'created' };
        const status = classifyIndexFailure(err);
        const duplicates = status === 'conflict' ? describeDuplicateKeys(await countDuplicateKeys(exec, duplicateSql)) : '';
        return { status, detail: operatorFacingErrorText(err), duplicates };
    }
}
