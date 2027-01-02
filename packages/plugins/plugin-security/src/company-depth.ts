// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117 D6] The `company` record depth: which records it adds for a person,
 * by the company they are marked with.
 *
 * ## The rule
 *
 * The other depths go by a record's owner. `company` goes by the record's own
 * mark (`owning_company_id`): a post whose permission sets declare it reaches
 * the records of the companies the post covers, whoever owns them
 * (`core/src/post-companies.ts` says which those are). So it is a part of its
 * own beside the others, as `own_and_reports` is, and no narrower or wider
 * depth of the same person stands in for it. `org`, View All and Modify All
 * reach every record and cover it.
 *
 *  - An organization with fewer than two companies has nothing to keep apart:
 *    `company` is `org` there, on every object.
 *  - On an object whose records name no company it adds nothing.
 *  - A person who acts through an agent: a ceiling of `company` on the agent's
 *    sets is held at no post, so it is the companies of the units the PERSON
 *    belongs to. The person's own depth applies beside it, as always.
 *
 * ## Failure
 *
 * Units, memberships or an organization that cannot be read add nothing: the
 * person keeps what their other depths reach, and the log says why.
 *
 * ## What is kept
 *
 * The coverage of one person is read once per request, for all their posts
 * together, and only when a set declares the depth. The list of set addresses
 * is one object per resolution of the person's grants, so it is the key, and
 * the write epoch ends it: a session that lives longer follows a changed post,
 * unit or membership.
 */

import {
  reachesNoCompany,
  recordsNameACompany,
  NO_COMPANY_REACHED,
  resolvePostCompanies,
  unitedCompanyReach,
  type PostCompanies,
  type PostCompaniesEngine,
  type PostPlace,
} from '@objectstack/core';
import type { RecordDepth } from '@objectstack/spec/contracts';
import type { WriteEpochSource } from './write-epoch-source.js';

/** What `company` adds to a depth; `undefined` where it adds nothing. */
export type CompanyDepthReach = RecordDepth['companies'];

/** Whose posts are asked about, and what the answer may be kept by. */
export interface CompanyDepthRequest {
  readonly object: string;
  /** The person's context: `userId`, `tenantId`. */
  readonly context: any;
  /** The object the answer is kept by: the address list the posts were read from, or the context. */
  readonly anchor: object;
  /** Every place the person holds a right at. One coverage is read for all of them. */
  readonly places: readonly PostPlace[];
  /** The places a `company` depth on this object is held at. */
  readonly posts: readonly PostPlace[];
}

/** The `company` depth, as a record depth asks for it (`record-depth.ts`). */
export interface CompanyDepthAsker {
  reachOf(request: CompanyDepthRequest): Promise<CompanyDepthReach>;
}

/** Adds nothing: for a caller that asks about objects without a company, or outside a running plugin. */
export const NO_COMPANY_DEPTH: CompanyDepthAsker = Object.freeze({ reachOf: async () => undefined });

/** What the depth reads of the plugin, each read live. */
export interface CompanyDepthHost {
  readonly ql: unknown;
  readonly logger?: { warn?: (message: string, meta?: Record<string, unknown>) => void };
  readonly epoch: Pick<WriteEpochSource, 'current'>;
  readonly resolveKernelService: ((name: string) => unknown) | null;
}

const text = (value: unknown): string | null => (value === undefined || value === null || value === '' ? null : String(value));

/** What one request's posts cover. */
interface Coverage {
  readonly posts: PostCompanies;
  /** The organization the posts apply in. */
  readonly organization: string | null;
}

/** One per plugin. */
export class CompanyDepth implements CompanyDepthAsker {
  private readonly coverageMemo = new WeakMap<object, { readonly epoch: number; readonly key: string; readonly coverage: Promise<Coverage | null> }>();

  constructor(private readonly host: CompanyDepthHost) {}

  async reachOf(request: CompanyDepthRequest): Promise<CompanyDepthReach> {
    const covered = await this.coverage(request);
    if (!covered) return undefined;
    if (covered.posts.fewerThanTwoCompanies) return 'every';
    const schema = (this.host.ql as { getSchema?: (name: string) => unknown } | null | undefined)?.getSchema?.(request.object);
    if (!schema) return undefined;
    const reach = recordsNameACompany(schema) ? unitedCompanyReach(request.posts.map((post) => covered.posts.reach(post))) : NO_COMPANY_REACHED;
    return reachesNoCompany(reach) ? undefined : reach;
  }

  /**
   * What each of `places` covers, for the explainer (`explain-company.ts`): the
   * coverage {@link reachOf} judges by, and the same one where it was asked
   * already. `null` where nothing is told apart: fewer than two companies, no
   * organization, a record of another one than the posts apply in, or a
   * coverage that could not be read.
   */
  async coverageOf(
    request: Pick<CompanyDepthRequest, 'context' | 'anchor' | 'places'>,
    recordOrganization: string | null,
  ): Promise<PostCompanies | null> {
    const covered = await this.coverage(request);
    if (!covered || covered.organization === null || covered.posts.fewerThanTwoCompanies) return null;
    return recordOrganization === null || recordOrganization === covered.organization ? covered.posts : null;
  }

  private coverage({ context, anchor, places }: Pick<CompanyDepthRequest, 'context' | 'anchor' | 'places'>): Promise<Coverage | null> {
    const units = [...new Set(places.map(({ unit }) => unit || null))].sort();
    // The units are in the key: a context whose sets grow later asks again.
    const key = JSON.stringify([String(context.userId), text(context.tenantId), units]);
    const epoch = this.host.epoch.current;
    const known = this.coverageMemo.get(anchor);
    if (known?.epoch === epoch && known.key === key) return known.coverage;
    const coverage = this.read(context, units.map((unit) => ({ unit }))).catch((error: unknown) => {
      this.host.logger?.warn?.(
        '[security] the companies a person\'s posts cover could not be read, so the depth \'company\' adds no records to this request',
        { userId: String(context.userId), error: error instanceof Error ? error.message : String(error) },
      );
      return null;
    });
    this.coverageMemo.set(anchor, { epoch, key, coverage });
    return coverage;
  }

  /**
   * A request that names no organization in an installation with one is that
   * organization's, as the company of a new record is found there.
   */
  private async read(context: any, posts: readonly PostPlace[]): Promise<Coverage> {
    const ql = this.host.ql as PostCompaniesEngine;
    const userId = String(context.userId);
    const organizationId = text(context.tenantId) ?? await onlyOrganizationOf(this.host.resolveKernelService);
    return { posts: await resolvePostCompanies(ql, { userId, organizationId, posts }), organization: organizationId };
  }
}

/** The one organization of an installation without a wall between organizations. */
export async function onlyOrganizationOf(resolveKernelService: CompanyDepthHost['resolveKernelService']): Promise<string | null> {
  const tenancy = resolveKernelService?.('tenancy') as { defaultOrgId?: () => Promise<string | null> } | undefined | null;
  return typeof tenancy?.defaultOrgId === 'function' ? text(await tenancy.defaultOrgId()) : null;
}
