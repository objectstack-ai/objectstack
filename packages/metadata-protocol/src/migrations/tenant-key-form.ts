// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46588] How a runtime-owned unique key spells its organization column, and
 * when a boot may build it.
 *
 * ## What was wrong
 *
 * `sys_setting`'s and `sys_notification_preference`'s NULL-safe keys take the
 * name of the declared index and replace it. They key `organization_id` as the
 * plain column, because ADR-0131 D1 made it NOT NULL. A database 17.x or an 18.0
 * pre-release created still has it nullable, and its index folds an empty
 * organization into one value (`COALESCE(organization_id, '__global__')`, ADR-0120
 * D3). The plain key lets such rows repeat, so replacing that index removed a
 * guard. And the replacement ran at schema sync, before the ownership guard
 * refused the boot (ADR-0131 D10), so the operator went back to 17.x on a
 * database whose guard was gone. Measured on MySQL 8.0.46, PostgreSQL 16 and
 * SQLite, on databases 17.7.0 created.
 *
 * ## The two rules
 *
 * 1. **The key folds what the column admits.** Over a NOT NULL column it is the
 *    plain column. Over a nullable one it is the `COALESCE` form, so the new key
 *    never admits a row the old one refused.
 * 2. **A boot that may still be refused changes neither index.** A nullable
 *    column in a database without the ownership marker is what the guard refuses,
 *    so the build is held back until `kernel:ready`, which a refused boot never
 *    reaches. A host that composes no guard gets there, and builds then.
 *
 * A database a refused boot already changed is held to the same rules: its next
 * boot that goes on finds the plain key over a column that is NOT NULL by then
 * (the ceremony's last step), or, where the column stayed nullable, replaces it
 * with the folded key. Rows that repeat by then refuse the build and are listed;
 * none is deleted (ADR-0120 D4).
 */

import { catalogFamilyOf, isResultSet, normalizeRows } from './read-probe.js';
import type { IndexExec } from './partial-index-probe.js';

/** The tenant column (ADR-0131 D1). */
export const TENANT_COLUMN = 'organization_id';

/**
 * What an empty organization folds to in a key part. `driver-sql`'s
 * `GLOBAL_TENANT`, re-spelled because this package does not depend on the driver.
 */
export const NULL_TENANT_SENTINEL = '__global__';

/** `plain`: the column itself. `folded`: `COALESCE(organization_id, '__global__')`. */
export type TenantKeyForm = 'plain' | 'folded';

/** `sentinels`, plus the organization column's when the key folds it. */
export function withTenantSentinel(
    sentinels: Readonly<Record<string, string>>,
    form: TenantKeyForm,
): Readonly<Record<string, string>> {
    return form === 'folded' ? { ...sentinels, [TENANT_COLUMN]: NULL_TENANT_SENTINEL } : sentinels;
}

/** The name {@link buildTenantTakesNullExpression}'s answer is selected under. */
export const TENANT_TAKES_NULL = 'tenant_takes_null';

/**
 * A scalar subquery answering whether `table`'s organization column takes NULL,
 * from the catalog; NULL when the table or the column is not there. A scalar, so
 * a caller that reads an index anyway asks both in one round trip. `undefined`
 * for a dialect with no catalog statement here.
 */
export function buildTenantTakesNullExpression(table: string, client?: string): string | undefined {
    switch (catalogFamilyOf(client)) {
        case 'sqlite':
            return `(SELECT "notnull" = 0 FROM pragma_table_info('${table}') WHERE name = '${TENANT_COLUMN}')`;
        case 'postgres':
            return `(SELECT NOT attnotnull FROM pg_attribute WHERE attrelid = to_regclass('"${table}"') AND attname = '${TENANT_COLUMN}')`;
        case 'mysql':
            return (
                `(SELECT is_nullable = 'YES' FROM information_schema.columns ` +
                `WHERE table_schema = DATABASE() AND table_name = '${table}' AND column_name = '${TENANT_COLUMN}')`
            );
        default:
            return undefined;
    }
}

/** The form a row carrying {@link TENANT_TAKES_NULL} asks for. */
export function tenantKeyFormOf(row: Record<string, unknown> | undefined): TenantKeyForm {
    const takesNull = row?.[TENANT_TAKES_NULL];
    return takesNull === true || (takesNull != null && Number(takesNull) === 1) ? 'folded' : 'plain';
}

/**
 * The form `table`'s key takes on this database. `plain` where nothing can say
 * otherwise: a dialect without a catalog statement, or a seam that answers
 * nothing. ⛔ A read that FAILS is thrown, never answered: `plain` on a guess is
 * the lost guard this module is about.
 */
export async function readTenantKeyForm(exec: IndexExec, table: string, client?: string): Promise<TenantKeyForm> {
    const expression = buildTenantTakesNullExpression(table, client);
    if (expression === undefined) return 'plain';
    const result = await exec(`SELECT ${expression} AS ${TENANT_TAKES_NULL}`);
    return isResultSet(result) ? tenantKeyFormOf(normalizeRows(result)[0]) : 'plain';
}

/**
 * Does this database carry the ownership marker of this release's shape: the
 * reading the boot guard boots on (`ObjectQL.isOrganizationOwnershipCertified`)?
 * An engine that cannot say, or whose read fails, answers `false`: the build
 * then waits for `kernel:ready`, which costs nothing but time.
 */
async function isOwnershipCertified(engine: unknown): Promise<boolean> {
    try {
        const asked = engine as { isOrganizationOwnershipCertified?: () => Promise<boolean> } | undefined;
        return (await asked?.isOrganizationOwnershipCertified?.()) === true;
    } catch {
        return false;
    }
}

/** Rule 2 of the module doc: the form to build now, or `'held-back'` while the boot may still be refused. */
export async function judgeTenantKey(
    engine: unknown,
    exec: IndexExec,
    { table, client, bootWentOn }: { table: string; client?: string; bootWentOn: boolean },
): Promise<TenantKeyForm | 'held-back'> {
    const form = await readTenantKeyForm(exec, table, client);
    return form === 'plain' || bootWentOn || (await isOwnershipCertified(engine)) ? form : 'held-back';
}
