// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @objectstack/spec/contracts/position-company-holders-service
 *
 * [#48182] Who holds a position, by the company each holder is reached in:
 * the one reading behind "only within the record's company". A sharing rule
 * asks it (`sharedWith.withinRecordCompany`), and so does a flow's `notify`
 * step with the key of the same name. `@objectstack/plugin-sharing` implements
 * it beside the rule and registers it in `init`; a consumer resolves it on
 * every use.
 *
 * Absence is never "everybody": a consumer that was asked to keep an audience
 * within a company and finds no service, or whose read fails, names nobody and
 * says so.
 */

/** Kernel service name the reading registers under. */
export const POSITION_COMPANY_HOLDERS_SERVICE = 'position-company-holders';

/** The holders of one position, by the company they are reached in. */
export interface PositionCompanyHolders {
  /** Everybody reached in at least one company: a caller that has no record yet asks this. */
  readonly anybody: ReadonlySet<string>;
  /**
   * Who is reached for a record marked with `company`: the holders one of whose
   * posts is at it, inside it or above it. A record marked with the top of a
   * group goes to the holders at that unit alone. One marked with nothing, or
   * with something that is neither, goes to the holders at the top of any group,
   * and to nobody where no unit stands above the companies.
   */
  of(company: unknown): ReadonlySet<string>;
}

/** The position-company-holders service. */
export interface IPositionCompanyHoldersService {
  /**
   * Read the holders of the position named `position` in `organizationId`
   * (`null`: the deployment is one organization). `null` is the answer of an
   * organization with fewer than two companies, where the limit changes
   * nothing: the caller keeps its own list of holders.
   *
   * Rejects when a read behind it fails. ⛔ Never `null` for that.
   */
  readHolders(position: string, organizationId: string | null): Promise<PositionCompanyHolders | null>;
}
