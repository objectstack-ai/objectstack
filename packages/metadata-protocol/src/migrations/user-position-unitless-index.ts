// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `sys_user_position` — one assignment per `(user_id, position,
 * organization_id)` among the assignments that name no business unit, delivered
 * at runtime (ADR-0120 D4, #44073).
 *
 * ## What is broken without it
 *
 * A person may hold one position in several business units, once in each, so the
 * assignment's declared key is `(user_id, position, business_unit_id,
 * organization_id)`. `business_unit_id` is NULL on an assignment without a unit
 * (its depth applies in every unit the person belongs to), and a SQL UNIQUE
 * treats NULLs as distinct, so for exactly those assignments the declared key
 * constrains nothing. The key it replaced, `(user_id, position,
 * organization_id)`, held them to one. Two of them say the same thing twice, and
 * removing one would leave the other granting the position.
 *
 * ## Why THIS route
 *
 * The route of `sys_user_permission_set`'s guard
 * (`user-permission-set-packageless-index.ts`, whose docblock carries the full
 * argument) and `sys_connector_connection`'s: `IndexSchema` can say neither
 * "NULL-safe" for a non-tenant column nor `WHERE`, so a runtime migration ADDS an
 * index beside the declared key and replaces nothing. Its key is the old key's
 * columns in the old key's order, because that is what `driver-sql`'s widening
 * arm (`widenedUniqueReplacements`) asks of a guard before it retires the old key
 * (`hasPartialUniqueGuard`). Without it that arm keeps the old key, and an
 * upgraded database would go on refusing a second unit.
 *
 * ## When
 *
 * At schema sync, on every kernel that runs the table's DDL, by the shared
 * scheduler (`runtime-indexes-at-schema-sync.ts`): a pass that performs no DDL
 * builds nothing, a standing index costs a catalog read, and a refusal is
 * reported once per boot.
 *
 * ## The index, per dialect
 *
 * - SQLite and PostgreSQL: a partial unique index,
 *   `(user_id, position, organization_id) WHERE business_unit_id IS NULL`.
 * - MySQL (8.0.13+): a functional key part over the driver's hash-shadow digest,
 *   NULL for an assignment that names a unit, which UNIQUE then exempts.
 * - MariaDB (10.3+): a UNIQUE key over an INVISIBLE generated column carrying
 *   that digest, `uniq_sys_user_position_unitless__hash`.
 * - `driver-mongodb` builds its own copy at collection sync (`mongodb-schema.ts`,
 *   `RUNTIME_OWNED_UNIQUES`).
 * - `driver-memory` is no SQL host (`no-driver`): a declared limit, pinned in its
 *   `memory-user-position-unitless.test.ts`.
 *
 * Every key part is a plain column, so an assignment whose organization is NULL
 * is exempt here exactly as it is under the plain old key.
 *
 * ## The old key retires on the next sync
 *
 * The drift plan is read during the table's sync, before this index is built. So
 * on an upgraded database the sync that builds it still keeps the old key, and
 * the next one that applies safe drift (dev `autoMigrate: 'safe'`, or `os migrate
 * apply`) retires it. Until then a second unit is refused, as before.
 *
 * ## A dialect with no form keeps the old key
 *
 * MySQL before 8.0.13 and MariaDB before 10.3 can build no form of this index
 * (`'unsupported'`). There the old key stays, or is built under the name
 * `driver-sql` generates for it ({@link USER_POSITION_OLD_KEY_INDEX_NAME}) where
 * it is missing. It refuses everything this index would, and also a person's
 * second unit in one position: a declared limit of those servers.
 *
 * ## Refuse, never keep-one (ADR-0120 D4)
 *
 * The build fails only on a database that already holds two assignments without a
 * unit for one key. Nothing here deletes either or guesses a unit for it: the
 * operator gets the key that is not enforced, the consequence, the duplicated
 * keys (a user id, a position name and an organization id, no secret) and the
 * query that lists the rows ({@link buildUserPositionUnitlessDuplicateProbeSql},
 * also what `os migrate duplicates` runs). A refused build is tried again on the
 * next boot.
 */

import { operatorFacingErrorText } from '@objectstack/types';

import { isDuplicateColumnName, isDuplicateKeyName, isMariaDb } from './activation-ledger-packageless-index.js';
import {
    classifyIndexFailure,
    countDuplicateKeys,
    describeDuplicateKeys,
    logProblem,
    type IndexExec,
    type IndexMigrationLogger,
    type PartialIndexStatus,
} from './partial-index-probe.js';
import {
    buildIndexPresenceSql,
    catalogFamilyOf,
    isResultSet,
    normalizeRows,
    readIndexPresence,
    readTablePresence,
} from './read-probe.js';

/** The one table this migration touches. */
export const USER_POSITION_TABLE = 'sys_user_position';

/**
 * The index name. Its own name, never one the driver generates: that name for
 * these columns is the old key's, and claiming it would let the widening arm read
 * this index as the superseded one.
 */
export const USER_POSITION_UNITLESS_INDEX_NAME = 'uniq_sys_user_position_unitless';

/**
 * The old three-column key's name: what `driver-sql`'s `buildIndexName` generates
 * for `(user_id, position, organization_id)` on this table. Built only where this
 * index cannot be (module doc, "A dialect with no form").
 */
export const USER_POSITION_OLD_KEY_INDEX_NAME = 'uniq_sys_user_position_user_id_position_organization_id';

/** The key columns, in key order: the old key's, so the widening arm reads this index as its guard. */
export const USER_POSITION_UNITLESS_INDEX_COLUMNS = ['user_id', 'position', 'organization_id'] as const;

/** The rows the index covers. */
export const USER_POSITION_UNITLESS_ROW_SCOPE = 'business_unit_id IS NULL';

/**
 * MariaDB's carrier column: the name `driver-sql`'s `hashShadowColumnFor` derives
 * from the index name, or the drift differ reads it as an orphan column.
 */
export const USER_POSITION_UNITLESS_SHADOW_COLUMN = `${USER_POSITION_UNITLESS_INDEX_NAME}__hash`;

/** How many duplicated keys a refusal names before it says how many more there are. */
const NAMED_DUPLICATE_KEYS = 10;

const COLUMN_LIST = USER_POSITION_UNITLESS_INDEX_COLUMNS.join(', ');

/** The key as every message names it. */
const KEY = `(${COLUMN_LIST}) WHERE ${USER_POSITION_UNITLESS_ROW_SCOPE}`;

const CONSEQUENCE =
    'one person can be assigned the same position twice without a business unit, and removing one assignment leaves ' +
    'the other in force';

/** The value both MySQL-family forms key: the driver's own hash-shadow digest, NULL for a row that names a unit. */
const SCOPED_DIGEST =
    `CASE WHEN ${USER_POSITION_UNITLESS_ROW_SCOPE} THEN ` +
    `unhex(sha2(concat(${USER_POSITION_UNITLESS_INDEX_COLUMNS.join(', 0x1f, ')}), 256)) END`;

/**
 * The MariaDB statement: the INVISIBLE generated carrier and the UNIQUE key over
 * it in one `ALTER TABLE`, so the column never stands without its key.
 */
export function buildUserPositionUnitlessMariaDbSql(): string {
    return (
        `ALTER TABLE ${USER_POSITION_TABLE} ADD COLUMN ${USER_POSITION_UNITLESS_SHADOW_COLUMN} VARBINARY(32) ` +
        `GENERATED ALWAYS AS (${SCOPED_DIGEST}) VIRTUAL INVISIBLE, ` +
        `ADD UNIQUE KEY ${USER_POSITION_UNITLESS_INDEX_NAME} (${USER_POSITION_UNITLESS_SHADOW_COLUMN})`
    );
}

/** The key alone, over a carrier column that already stands (ER_DUP_FIELDNAME). */
export function buildUserPositionUnitlessMariaDbKeySql(): string {
    return (
        `ALTER TABLE ${USER_POSITION_TABLE} ADD UNIQUE KEY ${USER_POSITION_UNITLESS_INDEX_NAME} ` +
        `(${USER_POSITION_UNITLESS_SHADOW_COLUMN})`
    );
}

/**
 * `CREATE UNIQUE INDEX …` for the connected dialect (a knex client name). MySQL
 * has no `IF NOT EXISTS` here: an existing index answers ER_DUP_KEYNAME.
 */
export function buildUserPositionUnitlessIndexSql(client?: string): string {
    if (catalogFamilyOf(client) === 'mysql') {
        return `CREATE UNIQUE INDEX ${USER_POSITION_UNITLESS_INDEX_NAME} ON ${USER_POSITION_TABLE} ((${SCOPED_DIGEST}))`;
    }
    return `CREATE UNIQUE INDEX IF NOT EXISTS ${USER_POSITION_UNITLESS_INDEX_NAME} ON ${USER_POSITION_TABLE} ${KEY}`;
}

/** The old three-column key, for a dialect this index has no form on. */
export function buildUserPositionOldKeySql(client?: string): string {
    const ifNotExists = catalogFamilyOf(client) === 'mysql' ? '' : 'IF NOT EXISTS ';
    return `CREATE UNIQUE INDEX ${ifNotExists}${USER_POSITION_OLD_KEY_INDEX_NAME} ON ${USER_POSITION_TABLE} (${COLUMN_LIST})`;
}

/** The fallback "is this table here?" statement, for a dialect `read-probe.ts` has no catalog arm for. */
export function buildUserPositionPresenceSql(): string {
    return `SELECT 1 FROM ${USER_POSITION_TABLE} WHERE 1 = 0`;
}

/** The catalog statement that answers "does the index already stand?" (`buildIndexPresenceSql`). */
export function buildUserPositionUnitlessIndexPresenceSql(client?: string): string | undefined {
    return buildIndexPresenceSql(USER_POSITION_TABLE, USER_POSITION_UNITLESS_INDEX_NAME, client);
}

/**
 * The assignments blocking the index, grouped by its key. A row with a NULL key
 * part conflicts with nothing under a UNIQUE index, so it is no duplicate to list.
 */
export function buildUserPositionUnitlessDuplicateProbeSql(): string {
    return (
        `SELECT ${COLUMN_LIST}, COUNT(*) AS duplicate_rows FROM ${USER_POSITION_TABLE} ` +
        `WHERE ${USER_POSITION_UNITLESS_ROW_SCOPE} AND ` +
        `${USER_POSITION_UNITLESS_INDEX_COLUMNS.map((c) => `${c} IS NOT NULL`).join(' AND ')} ` +
        `GROUP BY ${COLUMN_LIST} HAVING COUNT(*) > 1`
    );
}

export interface EnsureUserPositionUnitlessIndexResult {
    /** The shared vocabulary plus `'absent'` (no such table on this kernel). */
    status: PartialIndexStatus | 'absent';
    /** Driver error text, when there was one. */
    detail?: string;
    /**
     * On `'unsupported'` only: whether the old key stands in its place (`'kept'`)
     * or could not be built (`'failed'`, its driver text in `oldKeyDetail`).
     */
    oldKey?: 'kept' | 'failed';
    oldKeyDetail?: string;
}

/** Build the MariaDB form; where the carrier already stands, key it. */
async function buildOnMariaDb(exec: IndexExec): Promise<void> {
    try {
        await exec(buildUserPositionUnitlessMariaDbSql());
    } catch (err: unknown) {
        if (!isDuplicateColumnName(err)) throw err;
        await exec(buildUserPositionUnitlessMariaDbKeySql());
    }
}

/** The duplicated keys a `'conflict'` line names; `''` when they cannot be read. */
async function nameDuplicateKeys(exec: IndexExec): Promise<string> {
    try {
        const result = await exec(buildUserPositionUnitlessDuplicateProbeSql());
        const rows = isResultSet(result) ? normalizeRows(result) : [];
        if (rows.length === 0) return '';
        const named = rows.slice(0, NAMED_DUPLICATE_KEYS).map((r) =>
            `${USER_POSITION_UNITLESS_INDEX_COLUMNS.map((c) => `${c}=${String(r[c])}`).join(', ')} ` +
            `(${String(r.duplicate_rows)} assignments)`);
        const more = rows.length > NAMED_DUPLICATE_KEYS ? `; and ${rows.length - NAMED_DUPLICATE_KEYS} more` : '';
        return `: ${named.join('; ')}${more}`;
    } catch {
        return '';
    }
}

/** Build (or find) the old key where this index has no form. */
async function keepOldKey(exec: IndexExec, client?: string): Promise<{ oldKey: 'kept' | 'failed'; oldKeyDetail?: string }> {
    try {
        await exec(buildUserPositionOldKeySql(client));
        return { oldKey: 'kept' };
    } catch (err: unknown) {
        if (isDuplicateKeyName(err)) return { oldKey: 'kept' };
        return { oldKey: 'failed', oldKeyDetail: operatorFacingErrorText(err) };
    }
}

/**
 * Ensure the one-assignment-without-a-unit index (module doc).
 *
 * Idempotent: a standing index is found by a catalog read before any DDL and
 * reported `created`. A boot never fails because the index could not be built, so
 * every branch returns a status, and every branch that leaves the key unenforced
 * says so at `error` (ADR-0120 D4's wording contract).
 */
export async function ensureUserPositionUnitlessIndex(
    exec: IndexExec | undefined,
    logger?: IndexMigrationLogger,
    opts: { client?: string } = {},
): Promise<EnsureUserPositionUnitlessIndexResult> {
    if (!exec) return { status: 'no-driver' };

    const presence = await readTablePresence(exec, {
        table: USER_POSITION_TABLE,
        client: opts.client,
        fallbackSql: buildUserPositionPresenceSql(),
    });
    if (presence.verdict === 'absent') return { status: 'absent' };
    if (presence.verdict === 'unreadable') {
        logProblem(
            logger,
            `[metadata-protocol] could not read whether "${USER_POSITION_TABLE}" exists, so the index on ${KEY} was NOT ` +
                'ensured this boot. This is not the table being absent, which is a normal, silent no-op. Verify by hand ' +
                `with: ${buildUserPositionPresenceSql()}`,
            presence.detail ?? '',
        );
        return { status: 'failed', detail: presence.detail };
    }

    const standing = await readIndexPresence(exec, {
        table: USER_POSITION_TABLE,
        index: USER_POSITION_UNITLESS_INDEX_NAME,
        client: opts.client,
    });
    if (standing === 'present') return { status: 'created' };

    try {
        if (catalogFamilyOf(opts.client) === 'mysql' && (await isMariaDb(exec))) await buildOnMariaDb(exec);
        else await exec(buildUserPositionUnitlessIndexSql(opts.client));
        return { status: 'created' };
    } catch (err: unknown) {
        if (isDuplicateKeyName(err)) return { status: 'created' };
        const status = classifyIndexFailure(err);
        const detail = operatorFacingErrorText(err);
        const head = `'${USER_POSITION_UNITLESS_INDEX_NAME}' on "${USER_POSITION_TABLE}"`;
        if (status === 'unsupported') {
            const kept = await keepOldKey(exec, opts.client);
            logProblem(
                logger,
                `[metadata-protocol] this database cannot build ${head} — it has no partial index, no functional key part ` +
                    'and no INVISIBLE column (MySQL before 8.0.13, or MariaDB before 10.3) — so ' +
                    `${KEY} is NOT enforced by an index of its own. The old (${COLUMN_LIST}) index ` +
                    `'${USER_POSITION_OLD_KEY_INDEX_NAME}' ` +
                    (kept.oldKey === 'kept'
                        ? 'stands in its place (kept, or built where it was missing) and refuses every second assignment ' +
                          'without a business unit, but it also refuses one person the same position in a second business ' +
                          'unit. Upgrade to MySQL 8.0.13+ or MariaDB 10.3+ and restart to build the index; the next safe ' +
                          'sync then retires the old one.'
                        : `could not be built in its place either, so ${CONSEQUENCE}. Fix the cause below, or list the ` +
                          `duplicates with: ${buildUserPositionUnitlessDuplicateProbeSql()}, then restart.`),
                kept.oldKeyDetail ?? detail,
            );
            return { status, detail, ...kept };
        }
        if (status === 'conflict') {
            const duplicates =
                describeDuplicateKeys(await countDuplicateKeys(exec, buildUserPositionUnitlessDuplicateProbeSql())) +
                (await nameDuplicateKeys(exec));
            logProblem(
                logger,
                `[metadata-protocol] cannot build ${head} — existing assignments violate ${KEY}${duplicates}. Nothing is ` +
                    `enforced on that key, so ${CONSEQUENCE}. No assignment is deleted, and no business unit is guessed ` +
                    'for one: this migration keeps refusing until an administrator removes the extra assignment or gives ' +
                    `it its business unit. List them with: ${buildUserPositionUnitlessDuplicateProbeSql()} — or run ` +
                    '"os migrate duplicates" — then restart (ADR-0120 D4).',
                detail,
            );
            return { status, detail };
        }
        logProblem(
            logger,
            `[metadata-protocol] could not build ${head}, so ${KEY} is not enforced and ${CONSEQUENCE}, while everything ` +
                'else looks healthy. Fix the cause below and restart.',
            detail,
        );
        return { status, detail };
    }
}
