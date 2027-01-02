// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The host-resolved sign-up offer served as `features.signUpOffer` on
 * `GET /auth/config`: what an account created on this deployment gets, in the
 * host's own words (objectui ADR-0060: the console is a product-neutral
 * renderer, so neither it nor this package carries product copy).
 *
 * The host answers per request, handed that request's `accept-language`, and
 * the answer is checked against the public contract
 * (`AuthFeaturesConfigSchema.shape.signUpOffer`) before it is served, the
 * same way `AuthManagerOptions.organizationEditions` is.
 *
 * Fail-soft, as that precedent: `getPublicConfig()` also feeds the login
 * page, the `kernel:ready` sign-up reads and the sign-in-method floor, so an
 * answer that throws, answers a promise, or fails the schema (one blank
 * translated line) must not take those down. It serves no offer instead (the
 * key absent) and the failure is reported once, at `error`, naming the host
 * option and the first issue.
 */

import { AuthFeaturesConfigSchema, type SignUpOfferText } from '@objectstack/spec/api';

/** `AuthManagerOptions.signUpOffer`: the host's offer for one request, or `undefined` for none. */
export type SignUpOfferOption = (request: { acceptLanguage?: string }) => SignUpOfferText | undefined;

/**
 * How many distinct `AuthManagerOptions.signUpOffer` failures one process
 * reports before it stops logging new ones. Each key is already bounded text,
 * so this is the backstop against a host whose error class names vary without
 * limit: the memo and the error log stay finite whatever an anonymous
 * `/auth/config` caller sends.
 */
export const MAX_REPORTED_SIGN_UP_OFFER_FAILURES = 32;

const OPTION = 'AuthManagerOptions.signUpOffer';

const FAILURE_MESSAGE =
  `[AuthManager] ${OPTION} answered an offer that is not a valid features.signUpOffer value, `
  + 'so /auth/config serves no sign-up offer and the register page draws none until the host '
  + 'option is fixed: the offer needs a non-blank title and one to three non-blank lines, each at most 40 characters, '
  + 'and an application, when it names one, needs a non-blank heading of at most 80 characters, a tagline of at most 160 and an https iconUrl; answered '
  + 'synchronously (or undefined for no offer). Each distinct failure is reported once per process.';

/**
 * Resolves the host option for one request and remembers which failures it
 * has already reported. One per `AuthManager`: the option and the error sink
 * are read through getters, so the manager can build it before its own
 * config is assigned.
 */
export class SignUpOfferResolver {
  /**
   * Each distinct failure already reported. Every key is bounded text: a
   * schema issue's path and zod message (neither carries the input value), or
   * a constant naming the throw's error class. The host's own error message,
   * which may quote the caller's `accept-language`, never becomes a key; it
   * travels in the log meta only.
   */
  private readonly reported = new Set<string>();

  constructor(
    private readonly option: () => SignUpOfferOption | undefined,
    private readonly logError: (message: string, meta: Record<string, unknown>) => void,
  ) {}

  /** The checked offer for this request, or `undefined` when the host sets none or its answer fails. */
  resolve(acceptLanguage: string | undefined): SignUpOfferText | undefined {
    const host = this.option();
    if (!host) return undefined;
    try {
      const answer: unknown = host({ acceptLanguage });
      if (answer === undefined) return undefined;
      if (isThenable(answer)) {
        // The option is synchronous by type. A promise is refused, and its
        // rejection is handled here so it cannot surface as an unhandled one.
        void Promise.resolve(answer).catch(() => undefined);
        this.report('the option answered a promise; it must answer the offer synchronously');
        return undefined;
      }
      const checked = AuthFeaturesConfigSchema.shape.signUpOffer.safeParse(answer);
      if (checked.success) return checked.data;
      const first = checked.error.issues[0];
      this.report(first ? `${first.path.join('.') || '(offer)'}: ${first.message}` : 'invalid');
    } catch (error) {
      const errorClass = error instanceof Error ? error.name : typeof error;
      this.report(`the option threw (${errorClass})`, {
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return undefined;
  }

  /** The number of distinct failures reported so far (read by tests). */
  get reportedCount(): number {
    return this.reported.size;
  }

  /**
   * Reports one failure at `error`, once per distinct `reason` and at most
   * {@link MAX_REPORTED_SIGN_UP_OFFER_FAILURES} times per process. Never
   * throws: a logger that throws is swallowed here, so it cannot escape
   * `getPublicConfig()` either.
   */
  private report(reason: string, detail?: { error: string }): void {
    try {
      if (this.reported.has(reason)) return;
      if (this.reported.size >= MAX_REPORTED_SIGN_UP_OFFER_FAILURES) return;
      this.reported.add(reason);
      this.logError(FAILURE_MESSAGE, { option: OPTION, firstIssue: reason, ...detail });
    } catch {
      // A logger fault must not fail the public config; the offer is already
      // withheld, which is the fail-soft answer.
    }
  }
}

/** Whether a host answer is a promise-like value (a `then` method), which a synchronous option must not answer. */
function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === 'object' || typeof value === 'function')
    && value !== null
    && typeof (value as { then?: unknown }).then === 'function'
  );
}
