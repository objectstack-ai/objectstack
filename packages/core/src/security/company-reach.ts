// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117 D6] The records a `company` depth reaches, by the company they are
 * marked with (`owning_company_id`).
 *
 * ## One condition, two forms
 *
 * {@link companyReachFilter} is the condition a query carries, and
 * {@link companyReachAdmits} judges a row already read. Both render one
 * {@link CompanyReach}, so a list, a bulk write and a write by id agree.
 * ⛔ Nobody else writes a condition on `owning_company_id` for access.
 */

import type { CompanyReach } from '@objectstack/spec/contracts';
import { resolveInjectedColumnProvenance } from '@objectstack/spec/data';
import { SystemFieldName } from '@objectstack/spec/system';

/** The column that names a record's company. */
export const COMPANY_REACH_FIELD = SystemFieldName.OWNING_COMPANY_ID;

/** Reaches nothing. */
export const NO_COMPANY_REACHED: CompanyReach = Object.freeze({ companies: Object.freeze([]), withoutCompany: false });

/** The column {@link CompanyReach.organization} and `wholeOrganizations` are read against. */
const ORGANIZATION_FIELD = SystemFieldName.ORGANIZATION_ID;

/** Does this reach no record at all? */
export function reachesNoCompany({ companies, withoutCompany, wholeOrganizations }: CompanyReach): boolean {
  return companies.length === 0 && !withoutCompany && !wholeOrganizations?.length;
}

/** What the reaches of several posts in one organization come to together, in canonical form: ids sorted, each once. */
export function unitedCompanyReach(reaches: readonly CompanyReach[]): CompanyReach {
  if (reaches.every(reachesNoCompany)) return NO_COMPANY_REACHED;
  const atTop = reaches.find(({ withoutCompany }) => withoutCompany);
  const topOf = [...new Set(reaches.flatMap((reach) => reach.topOf ?? []))].sort();
  return {
    companies: [...new Set(reaches.flatMap(({ companies }) => companies))].sort(),
    withoutCompany: atTop !== undefined,
    ...(atTop?.countedUnits ? { countedUnits: atTop.countedUnits } : {}),
    ...(topOf.length > 0 ? { topOf } : {}),
  };
}

/**
 * Do the records of `schema` name a company: has it the platform's own column,
 * with storage behind it? An object without an owning person has no such
 * column, and a federated one has none in its remote table. A `company` depth
 * adds nothing there, and a condition on the column would fail.
 */
export function recordsNameACompany(schema: unknown): boolean {
  return resolveInjectedColumnProvenance(schema, COMPANY_REACH_FIELD) === 'injected-provisioned';
}

/** Can a record of `schema` be told by its organization: is that column the platform's own, with storage behind it? */
export function recordsNameAnOrganization(schema: unknown): boolean {
  return resolveInjectedColumnProvenance(schema, ORGANIZATION_FIELD) === 'injected-provisioned';
}

/** The columns `reach` judges a row by: only those its condition reads, since an object may lack the other. */
export function companyReachColumns({ companies, withoutCompany, organization, wholeOrganizations }: CompanyReach): string[] {
  return [
    ...(companies.length > 0 || withoutCompany ? [COMPANY_REACH_FIELD] : []),
    ...((withoutCompany && organization !== undefined) || wholeOrganizations?.length ? [ORGANIZATION_FIELD] : []),
  ];
}

/** The condition that `reach` stands for. */
export function companyReachFilter({ companies, withoutCompany, countedUnits, organization, wholeOrganizations }: CompanyReach): Record<string, unknown> {
  const arms: Array<Record<string, unknown>> = [];
  if (companies.length > 0) arms.push({ [COMPANY_REACH_FIELD]: { $in: [...companies] } });
  if (withoutCompany) {
    const unmarked: Array<Record<string, unknown>> = [{ [COMPANY_REACH_FIELD]: null }];
    if (countedUnits?.length) unmarked.push({ [COMPANY_REACH_FIELD]: { $nin: [...countedUnits] } });
    if (organization === undefined) arms.push(...unmarked);
    else arms.push({ $and: [{ [ORGANIZATION_FIELD]: organization }, unmarked.length === 1 ? unmarked[0] : { $or: unmarked }] });
  }
  if (wholeOrganizations?.length) arms.push({ [ORGANIZATION_FIELD]: { $in: [...wholeOrganizations] } });
  if (arms.length === 0) return { [COMPANY_REACH_FIELD]: { $in: [] } };
  return arms.length === 1 ? arms[0]! : { $or: arms };
}

const text = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));

/** Does `reach` admit `row`, read with {@link companyReachColumns}? The answer of {@link companyReachFilter} on that row. */
export function companyReachAdmits(reach: CompanyReach, row: Readonly<Record<string, unknown>>): boolean {
  const { companies, withoutCompany, countedUnits, organization, wholeOrganizations } = reach;
  const company = text(row[COMPANY_REACH_FIELD]);
  const of = text(row[ORGANIZATION_FIELD]);
  if (company !== null && companies.includes(company)) return true;
  if (of !== null && wholeOrganizations?.includes(of)) return true;
  if (!withoutCompany || (organization !== undefined && of !== organization)) return false;
  return company === null || (Boolean(countedUnits?.length) && !countedUnits!.includes(company));
}
