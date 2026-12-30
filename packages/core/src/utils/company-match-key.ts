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
 * - **One record, one row.** The rows of a file are compared before any is
 *   written, but the lookup of a row may name an earlier row, and then its
 *   company is known only in its own turn. So each written record is remembered
 *   ({@link recordNames}), and every later row asks: a record this import has
 *   written is not written again.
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
/**
 * Where a row's company stands while the rows of a file are compared: beside the
 * columns of the row, ⛔ never in one. In `owning_company_id` it would fill a
 * blank of the author's own key sets, and the row would be compared by another
 * set than the one it is matched by.
 */
const ROW_COMPANY = 'the company of the row';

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

/**
 * Read the target's declaration, once per import. Where it cannot be read, the
 * one the caller has read already (`declaration`) says whether a key set is
 * unique inside a company only: matched by the key alone, such a row would write
 * another company's record. An import by another key keeps the key alone.
 */
export async function loadMatchTarget(
  { p, objectName, context, declaration }: Pick<RunImportOptions, 'p' | 'objectName' | 'context' | 'declaration'>, keySets: readonly string[][],
): Promise<MatchTarget> {
  let item: unknown;
  try {
    item = typeof p.getMetaItem === 'function'
      ? ((await p.getMetaItem({ type: 'object', name: objectName })) as { item?: unknown } | undefined)?.item
      : undefined;
  } catch { /* nothing to read off it */ }
  if (item === undefined && keySets.some((set) => isCompanyKeySet(declaration, set))) item = declaration;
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

/**
 * The same, for a caller that can do without: `undefined` for a row whose company
 * cannot be told. Rows that are refused together are asked alone, so only the one
 * at fault has no answer.
 */
export async function companiesAsFarAsKnown(
  opts: Pick<RunImportOptions, 'p' | 'objectName' | 'environmentId'>, records: Row[], context: any,
): Promise<Array<string | null | undefined>> {
  if (records.length === 0) return [];
  const together = await companiesOfRows(opts, records, context).catch(() => undefined);
  if (together || records.length === 1) return together ?? [undefined];
  const alone: Array<string | null | undefined> = [];
  for (const record of records) alone.push(await companiesOfRows(opts, [record], context).then(([own]) => own, () => undefined));
  return alone;
}

/** `keySets` with the company as a part of each key that is unique inside one, to compare the rows of a file by. Index-aligned. */
export const withCompany = (keySets: readonly string[][], isCompanyKey: MatchTarget['isCompanyKey']): string[][] =>
  keySets.map((set) => (isCompanyKey(set) ? [...set, ROW_COMPANY] : set));

/** `data` as the row of this company; `blankKeyFields` as such a key reads them, where no company is a value too. */
export const inCompany = (data: Readonly<Row>, company: string | null): Row => ({ ...data, [ROW_COMPANY]: company });
export const blankWithCompany = (blankKeyFields: readonly string[]): string[] => [...blankKeyFields, ROW_COMPANY];

/**
 * What an import remembers the record a row goes on to write by: its id, and the
 * key and the company it was looked for by, which a record not stored yet has too.
 */
function recordNames({ match, keySet }: Awaited<ReturnType<typeof findExisting>>, data: Readonly<Row>, company: string | null | undefined): string[] {
  const names = typeof match === 'object' ? [String(match.id)] : [];
  if (company !== undefined) names.push(JSON.stringify([keySet, company, keySet.map((f) => (data[f] === '' ? null : data[f] ?? null))]));
  return names;
}

/**
 * `findExisting`, within `company` where one is given (`null`: no company). The
 * key set it answers is the author's; `names` are {@link recordNames}.
 */
export async function findExistingIn(
  company: string | null | undefined, args: FindArgs,
): Promise<Awaited<ReturnType<typeof findExisting>> & { names: string[] }> {
  const own = company === undefined ? undefined : keySetOf(args.keySets, args.data, args.blankKeyFields);
  if (own === undefined) {
    const found = await findExisting(args);
    return { ...found, names: recordNames(found, args.data, undefined) };
  }
  const found = await findExisting({
    ...args,
    // The row's own set first. The others stay: a list in any key field refuses the row.
    keySets: [[...own, COMPANY_FIELD], ...args.keySets.filter((set) => set !== own)],
    data: { ...args.data, [COMPANY_FIELD]: company },
    blankKeyFields: [...args.blankKeyFields ?? [], COMPANY_FIELD],
  });
  const answer = { ...found, keySet: found.keySet.length > 0 ? own : [] };
  return { ...answer, names: recordNames(answer, args.data, company) };
}

/** An update of a record found in its row's company: the row without the company. */
export function withoutCompany(data: Readonly<Row>): Row {
  const patch = { ...data };
  delete patch[COMPANY_FIELD];
  return patch;
}
