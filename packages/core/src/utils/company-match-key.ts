// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44091, ADR-0117 D2, ADR-0120 D1] An import whose match key is unique inside
 * a company only.
 *
 * Under `unique: 'company'` each company may hold a value once, so the value
 * alone names one record per company. Such a key is read within the company of
 * the ROW: the one a create of this very row would be given. The insert's own
 * derivation answers that ({@link ImportProtocolLike.owningCompaniesOf}), ⛔ never
 * a second reading of the rule here, so a row cannot be matched in one company
 * and then be created in another.
 *
 * - **No company** is one group, as the unique index counts it: such a row
 *   matches only a record without a company.
 * - **A key that is unique more widely**, that names the company column itself,
 *   or that holds more than the unique one, matches as it always did.
 * - **The lookup stays the caller's read.** A record of that company the caller
 *   cannot read is not there, and the row goes on as a plain create, which asks
 *   and refuses what it always does.
 * - **An update leaves the company alone.** The record was found in the row's
 *   company, so there is nothing to change in it.
 *
 * Named limit: a hook of the app that chooses a new record's company, source or
 * owner has not run yet when the row is matched. The unique index still refuses
 * a second record in the company the hook chose.
 *
 * Shared by `runImport` and `runDocumentImport`. The batch upsert takes no such
 * key (`protocol-batch-upsert-match.ts` in `@objectstack/metadata-protocol`).
 */

import { isCompanyUnique, isUniqueDeclared } from '@objectstack/spec/data';
import { SystemFieldName } from '@objectstack/spec/system';
import type { ImportProtocolLike, RunImportOptions } from './import-runner.js';
import { findExisting, keySetOf, matchScopeOf } from './match-key.js';

const COMPANY_FIELD = SystemFieldName.OWNING_COMPANY_ID;

type FindArgs = Parameters<typeof findExisting>[0];
type Row = Record<string, any>;

/** What the declaration of an import's object says about finding a record in it. */
export interface MatchTarget {
  /** The organization the lookup is scoped to (`matchScopeOf`). */
  scope: ReturnType<typeof matchScopeOf>;
  /** Is this key set unique inside a company only? */
  isCompanyKey: (keySet: readonly string[]) => boolean;
}

/** One field that is unique inside a company, or exactly the fields of such an index, and nothing wider covers them. */
function isCompanyKeySet(declaration: any, keySet: readonly string[]): boolean {
  const set = new Set(keySet);
  if (set.has(COMPANY_FIELD)) return false;
  const indexes: any[] = Array.isArray(declaration?.indexes) ? declaration.indexes : [];
  const scopes: unknown[] = indexes
    .filter((i) => Array.isArray(i?.fields) && new Set(i.fields).size === set.size && i.fields.every((f: string) => set.has(f)))
    .map((i) => i.unique);
  if (set.size === 1) scopes.push(declaration?.fields?.[keySet[0]!]?.unique);
  return scopes.some(isCompanyUnique) && !scopes.some((s) => isUniqueDeclared(s) && !isCompanyUnique(s));
}

/** Read the target's declaration, once per import. One that cannot be read says nothing: the lookup is the key alone. */
export async function loadMatchTarget(p: ImportProtocolLike, objectName: string, context: { tenantId?: unknown } | undefined): Promise<MatchTarget> {
  let item: unknown;
  try {
    item = typeof p.getMetaItem === 'function'
      ? ((await p.getMetaItem({ type: 'object', name: objectName })) as { item?: unknown } | undefined)?.item
      : undefined;
  } catch { /* nothing to read off it */ }
  return { scope: matchScopeOf(item, context), isCompanyKey: (keySet) => isCompanyKeySet(item, keySet) };
}

/**
 * The company a create of each of these rows would be given, `null` for none.
 * `context` is the one the import writes with. A host that cannot say refuses
 * the rows: a guess would write one company's record over another's.
 */
export async function companiesOfRows(
  { p, objectName, environmentId }: Pick<RunImportOptions, 'p' | 'objectName' | 'environmentId'>, records: Row[], context: any,
): Promise<Array<string | null>> {
  if (typeof p.owningCompaniesOf !== 'function') {
    throw new Error('The match key is unique inside each company only, and this import cannot tell which company a row belongs to.');
  }
  const companies = await p.owningCompaniesOf({ object: objectName, records, context, ...(environmentId ? { environmentId } : {}) });
  if (companies.length !== records.length) throw new Error(`owningCompaniesOf answered ${companies.length} company(ies) for ${records.length} row(s)`);
  return companies;
}

/** `keySets` with the company as a part of each key that is unique inside one. Index-aligned. */
export const withCompany = (keySets: readonly string[][], isCompanyKey: MatchTarget['isCompanyKey']): string[][] =>
  keySets.map((set) => (isCompanyKey(set) ? [...set, COMPANY_FIELD] : set));

/** `data` as the row of this company; `blankKeyFields` as such a key reads them, where no company is a value too. */
export const inCompany = (data: Readonly<Row>, company: string | null): Row => ({ ...data, [COMPANY_FIELD]: company });
export const blankWithCompany = (blankKeyFields: readonly string[]): string[] => [...blankKeyFields, COMPANY_FIELD];

/** `findExisting`, within `company` where one is given (`null`: no company). The key set it answers is the author's. */
export async function findExistingIn(company: string | null | undefined, args: FindArgs): ReturnType<typeof findExisting> {
  const own = company === undefined ? undefined : keySetOf(args.keySets, args.data, args.blankKeyFields);
  if (own === undefined) return findExisting(args);
  const found = await findExisting({
    ...args,
    // The row's own set first. The others stay: a list in any key field refuses the row.
    keySets: [[...own, COMPANY_FIELD], ...args.keySets.filter((set) => set !== own)],
    data: inCompany(args.data, company!),
    blankKeyFields: blankWithCompany(args.blankKeyFields ?? []),
  });
  return { ...found, keySet: found.keySet.length > 0 ? own : [] };
}

/** An update of a record found in its row's company: the row without the company. */
export function withoutCompany(data: Readonly<Row>): Row {
  const patch = { ...data };
  delete patch[COMPANY_FIELD];
  return patch;
}
