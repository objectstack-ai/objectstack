// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.1, note of 2026-12-27] "Own company" in an object's default
 * visibility, as record sharing applies it: beside what the bucket admits
 * (`defaultVisibilityOf`, `@objectstack/spec/data`), a record is read, or
 * updated, by the people of the company it is marked with.
 *
 * ## Whose company
 *
 * The companies of every unit the PERSON is a member of
 * (`core/src/post-companies.ts`), never of the posts they hold: a default is
 * said of the object, and no post brings it. A person in no unit, and an
 * account in none, gets nothing by it. An agent acting for a person has that
 * person's companies.
 *
 *  - A record marked with the top of a group is reached by the people of each
 *    company below it. A record marked with no company is reached by nobody
 *    this way, the people of the group's top included.
 *  - An organization with fewer than two companies has nothing to keep apart:
 *    own company is everyone there. For an agent's write it is not: the floor on
 *    what an agent changes is lifted by `public_read_write` alone, so it changes
 *    what it changes on a `private` object, as with the `company` depth.
 *  - A request that reads several organizations (posture `group`) judges each
 *    record by its own.
 *  - An external member and a guest get nothing by it, however many companies
 *    there are.
 *
 * ## What it is not
 *
 * Update only: delete, a change of owner and the right to manage a record's
 * shares stay where they were (ADR-0111 D1, D3). A write that changes the owner,
 * the queue or the company is an update by its verb; plugin-security marks it
 * (`core/src/security/own-company-default.ts`) and own company opens it to nobody.
 *
 * ## Failure and cost
 *
 * Units or memberships that cannot be read add nothing, and the log says why.
 * The answer is kept for one request and ends with the engine's write epoch, so
 * a request that writes several records one by one asks again after each.
 * On an object whose default does not say "own company" nothing is read.
 */

import {
  companyReachAdmits,
  companyReachFilter,
  isExternalAudienceContext,
  ownCompanyDefaultWithheld,
  reachesNoCompany,
  recordsNameACompany,
  recordsNameAnOrganization,
  resolvePostCompanies,
  type PostCompaniesEngine,
} from '@objectstack/core';
import type { CompanyReach } from '@objectstack/spec/contracts';
import { defaultVisibilityOf } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { SystemFieldName } from '@objectstack/spec/system';

/** `'every'`: the default reads as "everyone" here. `null`: it adds nothing for this person. */
export type OwnCompanyReach = CompanyReach | 'every' | null;

/** What the arm reads of the service it belongs to, each read live. */
export interface OwnCompanyHost {
  readonly engine: PostCompaniesEngine & { readonly writeEpoch?: { readonly current: number } };
  readonly tenancy?: () => { readonly posture?: unknown; defaultOrgId?(): Promise<string | null> } | null | undefined;
  readonly logger?: { warn?: (message: string, meta?: Record<string, unknown>) => void };
}

const text = (value: unknown): string | null => (value === undefined || value === null || value === '' ? null : String(value));

/** The person's companies in every organization the request reads. */
interface Membership {
  readonly companies: readonly string[];
  /** The organizations with fewer than two companies. */
  readonly whole: readonly string[];
  /** Is that every organization the request reads? */
  readonly every: boolean;
}

/** Does the default of `schema` open records of this class to "own company", with a company on them to go by? */
export function defaultOpensToOwnCompany(schema: unknown, opClass: 'read' | 'write'): boolean {
  const { companyReads, companyWrites } = defaultVisibilityOf(schema);
  return (opClass === 'read' ? companyReads : companyWrites) && recordsNameACompany(schema);
}

/** The columns {@link ownCompanyAdmits} judges a row of `schema` by. */
export function ownCompanyColumns(schema: unknown): string[] {
  return [SystemFieldName.OWNING_COMPANY_ID, ...(recordsNameAnOrganization(schema) ? [SystemFieldName.ORGANIZATION_ID] : [])];
}

/** The arm `reach` adds to a scope. Not asked of `'every'`, where there is no scope to add to. */
export function ownCompanyArms(reach: OwnCompanyReach): Record<string, unknown>[] {
  return reach === null || reach === 'every' ? [] : [companyReachFilter(reach)];
}

/** Does `reach` admit `row`, read with {@link ownCompanyColumns}? No row is no admission. */
export function ownCompanyAdmits(reach: OwnCompanyReach, row: Readonly<Record<string, unknown>> | undefined): boolean {
  if (reach === null || !row) return false;
  return reach === 'every' || companyReachAdmits(reach, row);
}

/** One per sharing service. */
export class OwnCompanyDefault {
  private readonly memo = new WeakMap<object, { readonly epoch: number | undefined; readonly key: string; readonly answer: Promise<Membership | null> }>();

  constructor(private readonly host: OwnCompanyHost) {}

  /** What the default of `schema` adds for the person behind `context`. */
  async reach(schema: unknown, context: ExecutionContext, opClass: 'read' | 'write'): Promise<OwnCompanyReach> {
    if (!defaultOpensToOwnCompany(schema, opClass)) return null;
    const withheld = ownCompanyDefaultWithheld(context);
    if (isExternalAudienceContext(context) || context.principalKind === 'guest' || withheld === 'all') return null;
    const userId = text(context.onBehalfOf?.userId ?? context.userId);
    if (userId === null) return null;
    const membership = await this.membershipOf(userId, context);
    if (membership === null) return null;
    if (membership.every) return 'every';
    // A transfer rests on another right than being of the record's company.
    const companies = withheld === 'transfer' && opClass === 'write' ? [] : membership.companies;
    const reach: CompanyReach = {
      companies,
      withoutCompany: false,
      // A company's id is of one organization, so the marks need no organization beside them.
      ...(membership.whole.length > 0 && recordsNameAnOrganization(schema) ? { wholeOrganizations: membership.whole } : {}),
    };
    return reachesNoCompany(reach) ? null : reach;
  }

  private membershipOf(userId: string, context: ExecutionContext): Promise<Membership | null> {
    const organizations = this.organizationsRead(context);
    const key = JSON.stringify([userId, organizations]);
    const epoch = this.host.engine.writeEpoch?.current;
    // The list of set addresses is one object per resolution of a person's grants, and survives the copies
    // of a context that one operation makes.
    const anchor: object = context.permissionSetAddresses ?? context;
    const known = this.memo.get(anchor);
    // Without an epoch nothing says when a unit changed, so nothing is kept.
    if (known && epoch !== undefined && known.epoch === epoch && known.key === key) return known.answer;
    const answer = this.read(userId, organizations).catch((error: unknown) => {
      this.host.logger?.warn?.(
        '[sharing] the companies a person belongs to could not be read, so a default visibility of "own company" adds no records to this request',
        { userId, error: error instanceof Error ? error.message : String(error) },
      );
      return null;
    });
    this.memo.set(anchor, { epoch, key, answer });
    return answer;
  }

  /** The active organization first (`null` where the request names none), then the others a `group` request reads. */
  private organizationsRead(context: ExecutionContext): (string | null)[] {
    const active = text(context.tenantId);
    let posture: unknown;
    try { posture = this.host.tenancy?.()?.posture; } catch { posture = undefined; }
    const accessible = posture === 'group' && Array.isArray(context.accessible_org_ids) ? context.accessible_org_ids : [];
    const others = [...new Set(accessible.map(text))].filter((id): id is string => id !== null && id !== active).sort();
    return [active, ...others];
  }

  private async read(userId: string, organizations: readonly (string | null)[]): Promise<Membership> {
    // A request that names no organization in an installation with one is that organization's.
    const named = organizations[0] ?? await this.onlyOrganization();
    const read = [...new Set([named, ...organizations.slice(1)])];
    const answers = await Promise.all(read.map((organizationId) =>
      resolvePostCompanies(this.host.engine, { userId, organizationId, posts: [{ unit: null }] })));
    return {
      companies: [...new Set(answers.flatMap((answer) => [...answer.reach({ unit: null }).companies]))].sort(),
      whole: read.filter((id, i): id is string => id !== null && answers[i]!.fewerThanTwoCompanies).sort(),
      every: answers.every(({ fewerThanTwoCompanies }) => fewerThanTwoCompanies),
    };
  }

  private async onlyOrganization(): Promise<string | null> {
    const tenancy = this.host.tenancy?.();
    return typeof tenancy?.defaultOrgId === 'function' ? text(await tenancy.defaultOrgId()) : null;
  }
}
