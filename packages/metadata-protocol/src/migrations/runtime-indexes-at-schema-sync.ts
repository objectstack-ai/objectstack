// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42938] Runtime-owned unique indexes, built where their tables' DDL is
 * performed: `sys_setting`'s and `sys_notification_preference`'s NULL-safe keys,
 * `sys_metadata_activation`'s package-less key and, since #44073,
 * `sys_user_position`'s key of the assignments without a business unit.
 *
 * ## What was wrong
 *
 * The first three were built at `kernel:ready` alone, behind the assembly's
 * `runPlatformMigrations` gate, which every one-shot CLI boot declares off. So
 * `os migrate apply` created the three tables and left the indexes to the first
 * serving boot. The order the documentation recommends for production, an owner
 * role that runs `os migrate apply` and a server under a role without DDL
 * rights, never got them: that server may not build them, so it reported three
 * errors on every boot and admitted a second tenant-level row for one setting.
 *
 * ## When they are built now
 *
 * After each schema-sync pass (`objectql:schema-synced`), on every kernel and
 * whatever that gate says, as `sys_user_permission_set`'s package-less guard is
 * (`createUserPermissionSetGuardAtSchemaSync`, #32164): the declared indexes on
 * these tables stand wherever the tables' DDL ran, so what completes them must
 * too. `os migrate apply` triggers the event once its flush has performed the
 * DDL. `kernel:ready` stays as the repair for a boot whose schema sync ran no
 * pass (`skipSchemaSync`).
 *
 * A pass over a table an index already stands on reads the catalog and sends no
 * DDL (`readIndexStanding`, `readIndexPresence`). That is one statement on SQLite
 * and PostgreSQL: the index is asked for first, and one that stands says its
 * table does too. A boot runs several passes, and on a remote database each
 * statement is a round trip its first visitor waits for (dogfood
 * `boot-rebuild-round-trips`). MySQL is the exception for the
 * two NULL-safe keys, whose check builds a probe index, so one build per kernel
 * is enough there: only a SQLite table rebuild loses an index.
 *
 * ## The two NULL-safe keys wait while the boot may still be refused
 *
 * [#46588] They replace an index, and a schema-sync pass runs before the
 * ownership guard decides whether the boot goes on. Over an organization column
 * that still takes NULL, in a database without the ownership marker, they are
 * `'held-back'` until `kernel:ready`; built over such a column, they fold the
 * empty organization (`tenant-key-form.ts`). The other two ADD an index and
 * replace none, so a refused boot takes nothing from the database with them.
 *
 * ## What it never does
 *
 * It never writes a row. Rows that collide under a key refuse that one index
 * (ADR-0120 D4), each migration names the key, the count and the query that
 * lists the rows, and the others are still built. It never throws.
 */

import { operatorFacingErrorText } from '@objectstack/types';
import {
    ACTIVATION_LEDGER_TABLE,
    buildActivationLedgerPackagelessIndexPresenceSql,
    ensureActivationLedgerPackagelessIndex,
} from './activation-ledger-packageless-index.js';
import {
    NOTIFICATION_PREFERENCE_IDENTITY_INDEX_NAME,
    NOTIFICATION_PREFERENCE_MARIADB_GUARD,
    NOTIFICATION_PREFERENCE_TABLE,
    buildNotificationPreferenceIdentityIndexSql,
    ensureNotificationPreferenceIdentityIndex,
    notificationPreferenceIdentityKeyParts,
} from './notification-preference-identity-index.js';
import {
    isSchemaDdlHeldBackForTable,
    logProblem,
    mariaDbEmptyKeyGuardRowScope,
    readFunctionalKeyObstacle,
    readIndexStanding,
    resolveIndexSeamForTable,
    takesMariaDbEmptyKeyGuard,
    type IndexExec,
    type IndexMigrationLogger,
    type IndexStanding,
    type MariaDbEmptyKeyGuard,
    type PartialIndexStatus,
    type RuntimeIndexForm,
} from './partial-index-probe.js';
import {
    SEAM_NO_ANSWER_DETAIL,
    buildIndexPresenceSql,
    buildTablePresenceSql,
    catalogFamilyOf,
    isResultSet,
    normalizeRows,
    readTablePresence,
} from './read-probe.js';
import {
    SYS_SETTING_IDENTITY_INDEX_NAME,
    SYS_SETTING_MARIADB_GUARD,
    SYS_SETTING_TABLE,
    buildSysSettingIdentityIndexSql,
    ensureSysSettingIdentityIndex,
    sysSettingIdentityKeyParts,
} from './sys-setting-identity-index.js';
import { buildTenantTakesNullExpression, judgeTenantKey, readTenantKeyForm, type TenantKeyForm } from './tenant-key-form.js';
import {
    USER_POSITION_TABLE,
    buildUserPositionUnitlessIndexPresenceSql,
    ensureUserPositionUnitlessIndex,
} from './user-position-unitless-index.js';

interface RuntimeIndexMigration {
    table: string;
    ensure: (
        exec: IndexExec | undefined,
        logger: IndexMigrationLogger,
        opts: { client?: string; tenantKey?: () => Promise<TenantKeyForm | 'held-back'> },
    ) => Promise<{ status: PartialIndexStatus | 'absent' | 'held-back' }>;
    /** Whether the index already stands, on a table the caller has found present. */
    standing: (exec: IndexExec, client?: string) => Promise<IndexStanding>;
    /** [#43078] Why this server can never build it, when it cannot (`readFunctionalKeyObstacle`). */
    obstacle?: (exec: IndexExec, client?: string) => Promise<string | undefined>;
    /** [#43181] What MariaDB builds beside the declared index, where it cannot tighten that one. */
    mariaDbGuard?: MariaDbEmptyKeyGuard;
    /** [#46588] The key it replaces the declared index with, by how it spells the organization column. */
    replaces?: { indexName: string; keyParts: (tenantKey: TenantKeyForm) => string[] };
    /** What is not enforced when the build throws, for the one line that says so. */
    unenforced: string;
}

/**
 * Standing for a key that REPLACES the declared index under its own name, so the
 * definition is what answers. [#43181] On MariaDB nothing is replaced, and the
 * guard's own name is what answers.
 */
function tighterForm(
    table: string,
    indexName: string,
    buildSql: (indexName: string, client?: string, tenantKey?: TenantKeyForm) => string,
    guard: MariaDbEmptyKeyGuard,
): RuntimeIndexMigration['standing'] {
    return async (exec, client) => {
        if (await takesMariaDbEmptyKeyGuard(exec, client)) {
            return ownNameStanding(exec, buildIndexPresenceSql(table, guard.indexName, client));
        }
        if (catalogFamilyOf(client) === 'mysql') {
            let tenantKey: TenantKeyForm;
            try {
                tenantKey = await readTenantKeyForm(exec, table, client);
            } catch (err: unknown) {
                return { verdict: 'unreadable', detail: operatorFacingErrorText(err) };
            }
            return readIndexStanding(exec, { table, indexName, wantedSql: buildSql(indexName, client, tenantKey), client });
        }
        return readIndexStanding(exec, {
            table,
            indexName,
            wantedSql: (tenantKey) => buildSql(indexName, client, tenantKey),
            client,
            tenantTakesNull: buildTenantTakesNullExpression(table, client),
        });
    };
}

/**
 * Each of them is a functional key part on MySQL, a key over an INVISIBLE
 * generated column on MariaDB 10.3 and later, and one plain statement elsewhere.
 */
const mysqlFormObstacle: RuntimeIndexMigration['obstacle'] = async (exec, client) =>
    catalogFamilyOf(client) !== 'mysql' || (await takesMariaDbEmptyKeyGuard(exec, client))
        ? undefined
        : readFunctionalKeyObstacle(exec);

/** Standing for an index whose own name nothing else holds, so the name is what answers. */
async function ownNameStanding(exec: IndexExec, sql: string | undefined): Promise<IndexStanding> {
    if (sql === undefined) return { verdict: 'unreadable', detail: 'there is no catalog statement for this dialect' };
    try {
        const result = await exec(sql);
        if (!isResultSet(result)) return { verdict: 'unreadable', detail: SEAM_NO_ANSWER_DETAIL };
        return { verdict: normalizeRows(result).length > 0 ? 'stands' : 'missing' };
    } catch (err: unknown) {
        return { verdict: 'unreadable', detail: operatorFacingErrorText(err) };
    }
}

const MIGRATIONS: readonly RuntimeIndexMigration[] = [
    {
        table: SYS_SETTING_TABLE,
        ensure: ensureSysSettingIdentityIndex,
        standing: tighterForm(SYS_SETTING_TABLE, SYS_SETTING_IDENTITY_INDEX_NAME, buildSysSettingIdentityIndexSql, SYS_SETTING_MARIADB_GUARD),
        obstacle: mysqlFormObstacle,
        mariaDbGuard: SYS_SETTING_MARIADB_GUARD,
        replaces: { indexName: SYS_SETTING_IDENTITY_INDEX_NAME, keyParts: sysSettingIdentityKeyParts },
        unenforced:
            'the NULL-safe index that enforces the declared row identity on tenant and global settings rows ' +
            '(user_id NULL there)',
    },
    {
        table: NOTIFICATION_PREFERENCE_TABLE,
        ensure: ensureNotificationPreferenceIdentityIndex,
        standing: tighterForm(
            NOTIFICATION_PREFERENCE_TABLE,
            NOTIFICATION_PREFERENCE_IDENTITY_INDEX_NAME,
            buildNotificationPreferenceIdentityIndexSql,
            NOTIFICATION_PREFERENCE_MARIADB_GUARD,
        ),
        obstacle: mysqlFormObstacle,
        mariaDbGuard: NOTIFICATION_PREFERENCE_MARIADB_GUARD,
        replaces: { indexName: NOTIFICATION_PREFERENCE_IDENTITY_INDEX_NAME, keyParts: notificationPreferenceIdentityKeyParts },
        unenforced:
            'the NULL-safe index that allows one admin-global default (an empty User) per topic and channel in an ' +
            'organization',
    },
    {
        table: ACTIVATION_LEDGER_TABLE,
        ensure: ensureActivationLedgerPackagelessIndex,
        standing: (exec, client) => ownNameStanding(exec, buildActivationLedgerPackagelessIndexPresenceSql(client)),
        obstacle: mysqlFormObstacle,
        unenforced: 'the index that keeps one row per (metadata_type, name) among rows naming no package',
    },
    {
        table: USER_POSITION_TABLE,
        ensure: ensureUserPositionUnitlessIndex,
        standing: (exec, client) => ownNameStanding(exec, buildUserPositionUnitlessIndexPresenceSql(client)),
        obstacle: mysqlFormObstacle,
        unenforced:
            'the index that keeps one assignment per (user_id, position, organization_id) among assignments without a ' +
            'business unit',
    },
];

/** {@link IndexStanding}, or that the table is not on this database. */
export type RuntimeIndexStanding = IndexStanding | { verdict: 'table-absent'; detail?: undefined };

/**
 * Does the runtime-owned index of one of these tables already stand? What
 * `os migrate plan` and `os migrate apply` ask before they list it. Reads the
 * catalog only, so a table this database does not have costs no refused
 * statement in the driver's log.
 */
export async function readRuntimeIndexStanding(
    exec: IndexExec,
    table: string,
    client?: string,
): Promise<RuntimeIndexStanding> {
    const migration = MIGRATIONS.find((m) => m.table === table);
    if (!migration) throw new Error(`No runtime index is built on "${table}" at schema sync.`);
    // A dialect with no catalog statement has no standing to read either.
    if (buildTablePresenceSql(table, client) !== undefined) {
        const presence = await readTablePresence(exec, { table, client, fallbackSql: '' });
        if (presence.verdict === 'absent') return { verdict: 'table-absent' };
        if (presence.verdict !== 'present') return { verdict: 'unreadable', detail: presence.detail };
    }
    return migration.standing(exec, client);
}

/**
 * [#43078] Why the server behind this seam can never build the table's runtime
 * index, or `undefined` when nothing says so. `os migrate plan` and `os migrate
 * apply` ask it of an index that does not stand, so that one no run can build is
 * not listed as work on every run. Needs no table: it is asked of one the same
 * apply creates, too.
 */
export async function readRuntimeIndexObstacle(
    exec: IndexExec,
    table: string,
    client?: string,
): Promise<string | undefined> {
    return MIGRATIONS.find((m) => m.table === table)?.obstacle?.(exec, client);
}

/**
 * [#43181] The index this server gets on the table when it is NOT the one the
 * preflight describes: MariaDB's guard, which stands beside the declared index
 * under its own name. [#46588] Or the declared name with the empty organization
 * folded, where the column still takes NULL. `undefined` everywhere else.
 */
export async function readRuntimeIndexForm(
    exec: IndexExec,
    table: string,
    client?: string,
): Promise<RuntimeIndexForm | undefined> {
    const { mariaDbGuard: guard, replaces } = MIGRATIONS.find((m) => m.table === table) ?? {};
    if (guard && (await takesMariaDbEmptyKeyGuard(exec, client))) {
        return { index: guard.indexName, keyParts: [...guard.keyColumns], rowScope: mariaDbEmptyKeyGuardRowScope(guard) };
    }
    if (!replaces || (await readTenantKeyForm(exec, table, client)) === 'plain') return undefined;
    return { index: replaces.indexName, keyParts: replaces.keyParts('folded'), rowScope: null, tenantKey: 'folded' };
}

/**
 * [#46588] Does a schema-sync pass hold this table's index back on this
 * database? `os migrate apply` ends in such a pass, so what is held back is no
 * work for it. A read that fails answers `false`: the listing then says itself
 * what it could not read.
 */
export async function isRuntimeIndexHeldBack(
    engine: unknown,
    exec: IndexExec,
    table: string,
    client?: string,
): Promise<boolean> {
    if (!MIGRATIONS.find((m) => m.table === table)?.replaces) return false;
    try {
        return (await judgeTenantKey(engine, exec, { table, client, bootWentOn: false })) === 'held-back';
    } catch {
        return false;
    }
}

/**
 * What one pass did about one table's index: the migration's own status, or
 *
 * - `'held-back'`: the driver behind the table holds this pass's DDL back (a dry
 *   run, or `os migrate apply` before its confirmation), or the boot may still
 *   be refused (module doc); the next pass tries;
 * - `'refused-earlier'`: this kernel already reported a refusal, so it is
 *   neither tried nor reported again until the next boot;
 * - `'built-earlier'`: this kernel already found or built it on a dialect that
 *   loses no index to a later pass.
 */
export type RuntimeIndexPassOutcome =
    | PartialIndexStatus
    | 'absent'
    | 'held-back'
    | 'refused-earlier'
    | 'built-earlier';

/** The statuses that latch: each one was reported at `error`. */
const REFUSALS: ReadonlySet<string> = new Set(['conflict', 'unsupported', 'failed']);

/**
 * One ensurer per kernel for these indexes, run after each schema-sync pass
 * and once more at `kernel:ready`, which says so with `bootWentOn` (module doc).
 * Answers each table's outcome.
 */
export function createRuntimeIndexesAtSchemaSync(
    engine: unknown,
    logger: IndexMigrationLogger,
): (pass?: { bootWentOn?: boolean }) => Promise<Record<string, RuntimeIndexPassOutcome>> {
    const settled = new Map<string, 'refused-earlier' | 'built-earlier'>();
    /** Tables the last pass did not find: `ensure` asks for the table first, which is the one read they cost. */
    const absent = new Set<string>();

    const ensureOne = async (
        { table, ensure, standing, replaces, unenforced }: RuntimeIndexMigration,
        bootWentOn: boolean,
    ): Promise<RuntimeIndexPassOutcome> => {
        const earlier = settled.get(table);
        if (earlier) return earlier;
        try {
            if (isSchemaDdlHeldBackForTable(engine, table)) return 'held-back';
            const seam = resolveIndexSeamForTable(engine, table);
            const family = catalogFamilyOf(seam?.client);
            if (seam?.exec && (family === 'sqlite' || family === 'postgres') && !absent.has(table)) {
                if ((await standing(seam.exec, seam.client)).verdict === 'stands') return 'created';
            }
            const { status } = await ensure(seam?.exec, logger, {
                client: seam?.client,
                ...(replaces && seam?.exec
                    ? { tenantKey: () => judgeTenantKey(engine, seam.exec, { table, client: seam.client, bootWentOn }) }
                    : {}),
            });
            if (status === 'absent') absent.add(table);
            else absent.delete(table);
            if (REFUSALS.has(status)) settled.set(table, 'refused-earlier');
            else if (status === 'created' && family === 'mysql') settled.set(table, 'built-earlier');
            return status;
        } catch (err: unknown) {
            settled.set(table, 'refused-earlier');
            logProblem(
                logger,
                `[metadata-protocol] the runtime index build on "${table}" stopped, so ${unenforced} was not ensured ` +
                    'this boot. Fix the cause below, then run "os migrate apply" or restart.',
                operatorFacingErrorText(err),
            );
            return 'failed';
        }
    };

    // Once this kernel's boot has gone on, no later pass can still be refused.
    let wentOn = false;
    return async ({ bootWentOn = false } = {}) => {
        wentOn ||= bootWentOn;
        // Each asks about its own table and never throws, so none waits for another's answer.
        const outcomes = await Promise.all(MIGRATIONS.map(async (migration) => [migration.table, await ensureOne(migration, wentOn)] as const));
        return Object.fromEntries(outcomes);
    };
}
