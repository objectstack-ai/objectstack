// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @objectstack/spec/contracts/multi-company-gate
 *
 * [ADR-0117 D9, note of 2026-12-27] How many companies one organization may
 * have. The open framework asks the question and ships no answer; a
 * distribution registers the answering side as a kernel service.
 *
 * ## Who asks, and when
 *
 * `@objectstack/plugin-sharing`, inside every write of a business unit that
 * would leave the organization with more companies than it had and with more
 * than one. No other write asks, so an organization with one company never
 * does. What counts as a company is the asker's to judge; the answer is only a
 * number.
 *
 * ## What each answer does
 *
 * - No service under {@link MULTI_COMPANY_GATE_SERVICE}: one company.
 * - `{ allowed: n }`, a whole number: up to `n`. A number below one reads as
 *   one: every organization may have one company.
 * - `{ allowed: 'unlimited' }`: any number.
 * - `{ allowed: 'unconfirmed' }`, a throw, a rejection, or an answer of
 *   another shape: no company is added now, and the person reads that the
 *   licence could not be confirmed. Answer this for a licence that cannot be
 *   READ.
 * - `licenseEnded: true` beside a number or `'unlimited'`: no company is added
 *   beyond the first, whatever the number, and the person reads that the
 *   licence has ended. Answer this for a licence that was read and has ended.
 *
 * An answer decides about ADDING only. Whatever it says, companies that exist
 * stay, and can be renamed, deactivated, moved and deleted.
 *
 * ## For whoever registers it
 *
 * Register in the plugin's `init`: seed data is written before the kernel is
 * ready, and it is judged like every other write. The gate is asked at each
 * write and nothing keeps its answer, so read the licence on every call. The
 * call runs inside the transaction of the write: keep it short, and write
 * nothing.
 */

/** Kernel service name the answering side registers under. */
export const MULTI_COMPANY_GATE_SERVICE = 'multi-company-gate';

/** What the gate is asked about. */
export interface MultiCompanyQuestion {
  /** The organization the write is in; `null` for a deployment whose units name none. */
  readonly organizationId: string | null;
}

/** How many companies the organization may have. */
export interface MultiCompanyAnswer {
  /** A whole number, `'unlimited'`, or `'unconfirmed'` where the licence cannot be read. */
  readonly allowed: number | 'unlimited' | 'unconfirmed';
  /** `true` where the licence has ended: no company is added beyond the first, whatever `allowed` says. */
  readonly licenseEnded?: boolean;
}

/** The answering side, registered under {@link MULTI_COMPANY_GATE_SERVICE}. */
export interface IMultiCompanyGate {
  companiesAllowed(question: MultiCompanyQuestion): MultiCompanyAnswer | Promise<MultiCompanyAnswer>;
}
