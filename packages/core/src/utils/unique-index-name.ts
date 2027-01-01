// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a unique key is called in the database, and which columns the key of a
 * `unique: 'company'` has.
 *
 * The SQL drivers create their indexes by these two rules, and the engine reads
 * a refusal by them: a key with an expression in it, as the company key has, is
 * reported by SQLite and MySQL under the name of its index alone. The engine may
 * not depend on a driver, so the rules stand in the layer below both, as
 * `resolveTenantFieldName` does. ⛔ Never spell one a second time beside them.
 */

import { createHash } from 'node:crypto';
import { SystemFieldName } from '@objectstack/spec/system';

const COMPANY_FIELD: string = SystemFieldName.OWNING_COMPANY_ID;

/** Identifier budget for generated index names (Postgres caps at 63, MySQL 64). */
const INDEX_NAME_MAX = 60;
/** Chars kept from `<prefix>_<table>` before the `_<hash8>` suffix of a truncated name. */
const INDEX_NAME_HEAD = INDEX_NAME_MAX - 9;

/**
 * Build a deterministic index name so repeated syncs converge on the same
 * identifier (and an already-materialized index is recognisable by name).
 * Long names are hash-suffixed to stay inside the dialect identifier limits.
 *
 * This is the single definition: the names the driver *creates*, the names its
 * differ *looks for* and the names the engine *reads* cannot drift apart.
 */
export function buildIndexName(table: string, columns: readonly string[], unique: boolean): string {
  const prefix = unique ? 'uniq' : 'idx';
  const base = `${prefix}_${table}_${columns.join('_')}`;
  if (base.length <= INDEX_NAME_MAX) return base;
  const hash = createHash('sha1').update(base).digest('hex').slice(0, 8);
  return `${`${prefix}_${table}`.slice(0, INDEX_NAME_HEAD)}_${hash}`;
}

/**
 * The columns of a `unique: 'company'` over `listed`, in the order of its key
 * (ADR-0120 D1, the note of 2026-12-27): the organization, the company, then the
 * author's columns. A listed organization or company column stays where the
 * author put it and is never repeated. A company the author did not list goes
 * right after the organization; with no tenant column it comes first.
 */
export function companyKeyColumns(listed: readonly string[], tenantField: string | null | undefined): string[] {
  const columns = tenantField && !listed.includes(tenantField) ? [tenantField, ...listed] : [...listed];
  if (!columns.includes(COMPANY_FIELD)) {
    columns.splice(tenantField ? columns.indexOf(tenantField) + 1 : 0, 0, COMPANY_FIELD);
  }
  return columns;
}
