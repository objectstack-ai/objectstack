// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The 6-digit code that rides beside the email-verification link.
 *
 * ## The rule
 *
 * A sign-up's verification mail carries the link AND a 6-digit code. The code
 * is the link's short alias: it is issued in the same send, with the same
 * expiry, and it is redeemed by handing the server the address and the code,
 * `GET /verify-email?email=ADDRESS&code=NNNNNN`. A vendor plugin's
 * `onRequest` ({@link verificationCodeDoor}) swaps a correct code for the
 * link's own token before the request is routed, so the code is redeemed AT
 * the link's door, through every gate the link meets: the lock, the second factor, a credential change
 * that ends links issued before it, the sign-in audit, and the deployment's
 * `autoSignInAfterVerification`. A correct code signs the person in exactly
 * when the link would, and lands where the link would. No new door, no new
 * session path.
 *
 * ## What bounds a guess
 *
 * A code is one in a million where the link is a signed token, so guesses are
 * bounded twice:
 *
 *  - per client address, by the vendor's own rate limiter, which runs before
 *    the door: code requests take {@link VERIFICATION_CODE_DOOR_RATE_LIMIT}
 *    ({@link verificationCodeRateLimitRule}). The limiter counts per address
 *    and path, so the request seam hands code requests on under a path of
 *    their own ({@link VERIFY_EMAIL_CODE_COUNT_PATH}): they are counted apart
 *    from the link's requests, which keep the vendor's limits;
 *  - per ADDRESS, by attempts: every check of a code first takes one of
 *    {@link VERIFICATION_CODE_MAX_ATTEMPTS} attempts, BEFORE it is compared,
 *    or is refused (`VERIFICATION_CODE_ATTEMPTS_EXHAUSTED`) without one. An
 *    attempt is a row reserved through the vendor's first-writer-wins
 *    `reserveVerificationValue`, keyed by the address, the clock hour
 *    ({@link VERIFICATION_CODE_ATTEMPT_WINDOW_SECONDS}) and a slot number, so
 *    concurrent checks cannot share one, and no check is compared without one.
 *    An hour's attempts are what the previous hour left, so any hour holds at
 *    most {@link VERIFICATION_CODE_MAX_ATTEMPTS} checks (also across an
 *    hour's edge: see `takeAttempt`), and once they are spent, codes for the
 *    address are refused until the next clock hour but one begins (two hours
 *    at most).
 *
 * The attempts live in rows of their own, never in the code's row: issuing a
 * code (a resend) neither reads nor writes them, so a resend never buys new
 * guesses, also when a check is in flight, and a link that expires sooner
 * than an hour does not shorten them. The link in the mail keeps working
 * throughout. A correct code is spent in one step, a first-writer-wins marker
 * named by a nonce of its issue, so it verifies once, also among checks that
 * overlap. The marker is what ends a spent code: a check reads it before it
 * takes an attempt, so a spent code is refused as an address with no code is,
 * using no check. The code's row is left in place (to expire, or to be
 * replaced by a resend), so a resend is the only writer of that row, and one
 * that lands while a correct check is being answered keeps its new code. The
 * marker outlives the row by {@link VERIFICATION_CODE_SPENT_MARKER_GRACE_SECONDS},
 * so the vendor's sweep of expired rows never clears the marker while the row
 * it ends can still be read.
 *
 * The fifth wrong code of an hour ends the code for that hour. Where the
 * link outlives that (an expiry over an hour), the code may be checked again
 * once the hours free their attempts, still at most five an hour.
 *
 * The stored row holds no code and no readable link: the code as an HMAC
 * under the deployment's auth secret, the link token encrypted under it.
 *
 * ## Which mails carry one
 *
 * Only a verification of the address the account already holds. The vendor
 * also sends the confirmation of an email CHANGE through the same callback
 * (its token carries `updateTo`); that mail gets no code, so the change keeps
 * its one door.
 *
 * Answers to a wrong, expired or exhausted code are the platform's envelope
 * (`{ success: false, error: { code, message } }`) with a code ledgered under
 * `@objectstack/plugin-auth` (`error-code-ledger.zod.ts`). A wrong code and an
 * address with no code answer the same.
 */

import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { RegisteredErrorCode } from '@objectstack/spec/api';

/** The vendor's verification-link door: the code is redeemed there. */
export const VERIFY_EMAIL_CODE_DOOR_PATH = '/verify-email';

/**
 * The path a code request travels under between the request seam and the
 * door ({@link labelVerificationCodeRequest}). The vendor limiter counts per
 * client address AND path, so code requests are counted here, apart from the
 * link's clicks at {@link VERIFY_EMAIL_CODE_DOOR_PATH}.
 */
export const VERIFY_EMAIL_CODE_COUNT_PATH = `${VERIFY_EMAIL_CODE_DOOR_PATH}/code`;

/** Digits in a code. */
export const VERIFICATION_CODE_LENGTH = 6;

/** Checks of a code an address may make in any hour. */
export const VERIFICATION_CODE_MAX_ATTEMPTS = 5;

/**
 * The clock-hour length attempts are counted in. An hour's allowance is what
 * the hour before it left.
 */
export const VERIFICATION_CODE_ATTEMPT_WINDOW_SECONDS = 60 * 60;

/**
 * How long a spent marker outlives the code it ends: two attempt windows, the
 * longest an attempt row lives. A spent code's row is not deleted, so the
 * marker must outlast it: the vendor clears expired rows on its own schedule,
 * and a marker cleared before its row would let a check that read the row
 * just inside its expiry spend the code again.
 */
export const VERIFICATION_CODE_SPENT_MARKER_GRACE_SECONDS = 2 * VERIFICATION_CODE_ATTEMPT_WINDOW_SECONDS;

/** The three refusals of a code redemption. */
export const VERIFICATION_CODE_INVALID = 'VERIFICATION_CODE_INVALID';
export const VERIFICATION_CODE_EXPIRED = 'VERIFICATION_CODE_EXPIRED';
export const VERIFICATION_CODE_ATTEMPTS_EXHAUSTED = 'VERIFICATION_CODE_ATTEMPTS_EXHAUSTED';

export type VerificationCodeRefusalCode =
  | typeof VERIFICATION_CODE_INVALID
  | typeof VERIFICATION_CODE_EXPIRED
  | typeof VERIFICATION_CODE_ATTEMPTS_EXHAUSTED;

// Keyed by the codes the error-code ledger registers: a refusal code missing
// from the ledger leaves its key out of this type, and the table fails to compile.
const REFUSALS: Record<VerificationCodeRefusalCode & RegisteredErrorCode, { status: number; message: string }> = {
  [VERIFICATION_CODE_INVALID]: { status: 400, message: 'The verification code is not correct.' },
  [VERIFICATION_CODE_EXPIRED]: { status: 400, message: 'The verification code has expired. Request a new one.' },
  [VERIFICATION_CODE_ATTEMPTS_EXHAUSTED]: {
    status: 429,
    message: 'Too many codes were tried. Use the link in the email, or try a code again later.',
  },
};

/** The stored row's identifier for an address. */
export function verificationCodeIdentifier(email: string): string {
  return `email-verification-code-${email.trim().toLowerCase()}`;
}

/** One attempt slot of an address in one clock hour. */
export function verificationCodeAttemptIdentifier(email: string, hour: number, slot: number): string {
  return `email-verification-code-attempt-${email.trim().toLowerCase()}-${hour}-${slot}`;
}

/** The marker that one issued code has been spent, by the nonce it was issued with. */
export function verificationCodeSpentIdentifier(email: string, nonce: string): string {
  return `email-verification-code-spent-${email.trim().toLowerCase()}-${nonce}`;
}

/** The vendor's internal adapter, as far as the code reads and writes it. */
export interface VerificationStore {
  findVerificationValue(identifier: string): Promise<StoredVerification | null | undefined>;
  createVerificationValue(data: { identifier: string; value: string; expiresAt: Date }): Promise<unknown>;
  deleteVerificationByIdentifier(identifier: string): Promise<unknown>;
  /** First writer wins: `true` for the one caller that created the row. */
  reserveVerificationValue(data: { identifier: string; value: string; expiresAt: Date }): Promise<boolean>;
}

export interface StoredVerification {
  value: string;
  expiresAt: Date | string;
}

/** What the row's `value` holds. */
interface StoredCode {
  /** HMAC of the code. */
  c: string;
  /** The link token, encrypted. */
  t: string;
  /** A nonce of this issue: names the marker that spends it. */
  n: string;
}

/** The secret and the vendor's symmetric cipher the row is sealed with. */
export interface VerificationCodeSeal {
  secret: string;
  encrypt(data: string): Promise<string>;
  decrypt(data: string): Promise<string>;
}

/** The vendor's own cipher (`better-auth/crypto`) under `secret`. */
export async function vendorSeal(secret: string): Promise<VerificationCodeSeal> {
  const { symmetricEncrypt, symmetricDecrypt } = await import('better-auth/crypto');
  return {
    secret,
    encrypt: (data) => symmetricEncrypt({ key: secret, data }),
    decrypt: (data) => symmetricDecrypt({ key: secret, data }),
  };
}

function macOf(secret: string, identifier: string, code: string): string {
  return createHmac('sha256', Buffer.from(secret, 'utf8')).update(`${identifier}:${code}`).digest('base64url');
}

function sameMac(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

function parseStored(value: unknown): StoredCode | null {
  if (typeof value !== 'string') return null;
  try {
    const parsed = JSON.parse(value) as Partial<StoredCode>;
    if (typeof parsed.c === 'string' && typeof parsed.t === 'string' && typeof parsed.n === 'string') {
      return parsed as StoredCode;
    }
  } catch {
    // not a row this module wrote
  }
  return null;
}

function expiryMs(row: StoredVerification): number {
  return new Date(row.expiresAt).getTime();
}

/** A fresh code: uniform over the 10^6 six-digit strings. */
export function generateVerificationCode(): string {
  return String(randomInt(0, 10 ** VERIFICATION_CODE_LENGTH)).padStart(VERIFICATION_CODE_LENGTH, '0');
}

/**
 * Whether a verification token is the confirmation of an email change (the
 * vendor's token carries `updateTo`). Such a mail gets no code. A token that
 * does not decode is not judged a change: the vendor would refuse it anyway.
 */
export async function isEmailChangeToken(token: string): Promise<boolean> {
  try {
    const { decodeJwt } = await import('jose');
    return typeof (decodeJwt(token) as Record<string, unknown>).updateTo === 'string';
  } catch {
    return false;
  }
}

/**
 * Issue the code for one verification mail: store it beside its link token,
 * with the link's expiry, replacing any earlier code for the address. The
 * address's attempts are not touched. Answers the code to put in the mail.
 */
export async function issueVerificationCode(
  store: VerificationStore,
  seal: VerificationCodeSeal,
  input: { email: string; token: string; expiresInSeconds: number; now?: number },
): Promise<string> {
  const now = input.now ?? Date.now();
  const identifier = verificationCodeIdentifier(input.email);
  const code = generateVerificationCode();
  const stored: StoredCode = {
    c: macOf(seal.secret, identifier, code),
    t: await seal.encrypt(input.token),
    n: randomBytes(12).toString('base64url'),
  };
  await store.deleteVerificationByIdentifier(identifier);
  await store.createVerificationValue({
    identifier,
    value: JSON.stringify(stored),
    expiresAt: new Date(now + input.expiresInSeconds * 1000),
  });
  return code;
}

/**
 * How many attempt slots an address took in an hour. Slots are taken in
 * order (slot k is tried only once slot k-1 was found taken), so the taken
 * ones are always 1..n and the count stops at the first free one.
 */
async function attemptsIn(store: VerificationStore, email: string, hour: number): Promise<number> {
  let used = 0;
  while (
    used < VERIFICATION_CODE_MAX_ATTEMPTS &&
    (await store.findVerificationValue(verificationCodeAttemptIdentifier(email, hour, used + 1)))
  ) {
    used++;
  }
  return used;
}

/**
 * Take one attempt for an address, or answer `null` when it has none left.
 * An hour's allowance is {@link VERIFICATION_CODE_MAX_ATTEMPTS} less what the
 * hour before it used; a slot is a reserved row, so two checks never hold the
 * same one. `last` says this attempt was the final one.
 *
 * At an hour's edge, a check of the old hour and one of the new can each read
 * the other's hour before the other's slot is written. So once a slot is
 * taken, both neighbouring hours are read again, and the check goes on only if
 * its slot fits beside each: of two checks that overlap there, at least one
 * reads the other's slot (each writes before it reads), and is refused.
 */
async function takeAttempt(
  store: VerificationStore,
  email: string,
  now: number,
): Promise<{ last: boolean } | null> {
  const windowMs = VERIFICATION_CODE_ATTEMPT_WINDOW_SECONDS * 1000;
  const hour = Math.floor(now / windowMs);
  const usedBefore = await attemptsIn(store, email, hour - 1);
  // A slot row lives until the end of the hour after its own, the last moment
  // it is read as "the previous hour".
  const expiresAt = new Date((hour + 2) * windowMs);
  for (let slot = 1; slot + usedBefore <= VERIFICATION_CODE_MAX_ATTEMPTS; slot++) {
    const taken = await store.reserveVerificationValue({
      identifier: verificationCodeAttemptIdentifier(email, hour, slot),
      value: '1',
      expiresAt,
    });
    if (!taken) continue;
    const neighbour = Math.max(await attemptsIn(store, email, hour - 1), await attemptsIn(store, email, hour + 1));
    if (slot + neighbour > VERIFICATION_CODE_MAX_ATTEMPTS) return null;
    return { last: slot + neighbour >= VERIFICATION_CODE_MAX_ATTEMPTS };
  }
  return null;
}

export type VerificationCodeRedemption =
  | { ok: true; token: string }
  | { ok: false; code: VerificationCodeRefusalCode };

/**
 * Redeem a code: the link token it stands for, or the refusal. An address
 * with no code, a spent code, or a malformed code is refused without taking
 * an attempt; an expired code says so; every other check takes an attempt
 * before the code is compared. A correct code is spent, once, also among
 * checks that overlap.
 */
export async function redeemVerificationCode(
  store: VerificationStore,
  seal: VerificationCodeSeal,
  input: { email: string; code: string; now?: number },
): Promise<VerificationCodeRedemption> {
  const now = input.now ?? Date.now();
  const identifier = verificationCodeIdentifier(input.email);
  const code = input.code.trim();
  if (!new RegExp(`^\\d{${VERIFICATION_CODE_LENGTH}}$`).test(code)) {
    return { ok: false, code: VERIFICATION_CODE_INVALID };
  }
  const existing = await store.findVerificationValue(identifier);
  const row = existing ? parseStored(existing.value) : null;
  if (!existing || !row) return { ok: false, code: VERIFICATION_CODE_INVALID };
  // A spent code reads as no code: refused before an attempt is taken.
  if (await store.findVerificationValue(verificationCodeSpentIdentifier(input.email, row.n))) {
    return { ok: false, code: VERIFICATION_CODE_INVALID };
  }
  if (expiryMs(existing) < now) return { ok: false, code: VERIFICATION_CODE_EXPIRED };
  const attempt = await takeAttempt(store, input.email, now);
  if (!attempt) return { ok: false, code: VERIFICATION_CODE_ATTEMPTS_EXHAUSTED };
  if (!sameMac(row.c, macOf(seal.secret, identifier, code))) {
    return { ok: false, code: attempt.last ? VERIFICATION_CODE_ATTEMPTS_EXHAUSTED : VERIFICATION_CODE_INVALID };
  }
  let token: string;
  try {
    token = await seal.decrypt(row.t);
  } catch {
    return { ok: false, code: VERIFICATION_CODE_INVALID };
  }
  // Spend it in one step: of checks carrying this code at once, the one that
  // reserves its marker is answered; the others find it spent. The code's row
  // is not deleted: the marker ends it, and a delete here would take the row
  // of a resend that landed since it was read.
  const spent = await store.reserveVerificationValue({
    identifier: verificationCodeSpentIdentifier(input.email, row.n),
    value: '1',
    expiresAt: new Date(Math.max(expiryMs(existing), now) + VERIFICATION_CODE_SPENT_MARKER_GRACE_SECONDS * 1000),
  });
  if (!spent) return { ok: false, code: VERIFICATION_CODE_INVALID };
  return { ok: true, token };
}

/** The platform envelope a refused redemption answers. */
export function verificationCodeRefusalResponse(code: VerificationCodeRefusalCode): Response {
  const { status, message } = REFUSALS[code];
  return new Response(JSON.stringify({ success: false, error: { code, message } }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/**
 * The request seam's half, before the vendor's router: a code request at the
 * link's door (`GET /verify-email` naming a code and no token) travels on
 * under {@link VERIFY_EMAIL_CODE_COUNT_PATH}, so the vendor limiter counts it
 * apart from the link's clicks. The count path is the seam's own: a request
 * that arrives there from outside is answered what the vendor's router
 * answers a path it does not serve (`404`, no body), so it is no second
 * spelling of the public entry. Every other request goes on as it came.
 */
export function labelVerificationCodeRequest(request: Request, endpointPath: string | undefined): Request | Response {
  if (endpointPath === VERIFY_EMAIL_CODE_COUNT_PATH) {
    return new Response(null, { status: 404, statusText: 'Not Found' });
  }
  if (endpointPath !== VERIFY_EMAIL_CODE_DOOR_PATH || !isCodeRequest(request)) return request;
  const url = new URL(request.url);
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/code`;
  return new Request(url.toString(), request);
}

/**
 * The door's half: a `GET` at {@link VERIFY_EMAIL_CODE_COUNT_PATH} that names
 * an address and a code is answered here (only the seam sends requests to
 * that path: one that arrives there from outside is refused before routing). A correct code answers the link's
 * own request, at {@link VERIFY_EMAIL_CODE_DOOR_PATH}, with the link's token in
 * place of the address and code; anything else answers the refusal. Every
 * request at another path is answered `undefined`, to be left as it came.
 */
export async function verificationCodeRequest(
  request: Request,
  endpointPath: string | undefined,
  deps: { store: () => Promise<VerificationStore>; seal: () => Promise<VerificationCodeSeal> },
): Promise<Request | Response | undefined> {
  if (endpointPath !== VERIFY_EMAIL_CODE_COUNT_PATH) return undefined;
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const email = (url.searchParams.get('email') ?? '').trim();
  if (!isCodeRequest(request) || code === null || !email) {
    return verificationCodeRefusalResponse(VERIFICATION_CODE_INVALID);
  }
  const redeemed = await redeemVerificationCode(await deps.store(), await deps.seal(), { email, code });
  if (!redeemed.ok) return verificationCodeRefusalResponse(redeemed.code);
  const kept = [...url.searchParams].filter(([key]) => key !== 'code' && key !== 'email');
  url.pathname = url.pathname.replace(/\/code\/*$/, '');
  url.search = new URLSearchParams([...kept, ['token', redeemed.token]]).toString();
  return new Request(url.toString(), request);
}

/**
 * The rate limit on code requests, per client address: at most `max`
 * requests in `window` seconds, counted at {@link VERIFY_EMAIL_CODE_COUNT_PATH}.
 */
export const VERIFICATION_CODE_DOOR_RATE_LIMIT = { window: 60, max: 10 } as const;

/** Whether a request is a code request at the door (and not the link's). */
function isCodeRequest(request: Request): boolean {
  try {
    const url = new URL(request.url);
    return request.method === 'GET' && url.searchParams.has('code') && !url.searchParams.has('token');
  } catch {
    return false;
  }
}

/** A vendor rate-limit rule: a fixed one, or one read off the request. */
type RateLimitRule = { window: number; max: number };
type RateLimitCustomRule =
  | RateLimitRule
  | false
  | ((request: Request, current: RateLimitRule) => RateLimitRule | false | Promise<RateLimitRule | false>);

/**
 * The vendor `customRules` entry for {@link VERIFY_EMAIL_CODE_COUNT_PATH}:
 * {@link VERIFICATION_CODE_DOOR_RATE_LIMIT}, or, where the deployment states
 * its own rule for `/verify-email`, that rule, counted for code requests on
 * their own. The link's requests keep the limit the vendor gives them.
 */
export function verificationCodeRateLimitRule(
  deploymentDoorRule: RateLimitCustomRule | undefined,
): (request: Request, current: RateLimitRule) => Promise<RateLimitRule | false> {
  return async (request, current) => {
    if (deploymentDoorRule === undefined) return { ...VERIFICATION_CODE_DOOR_RATE_LIMIT };
    if (typeof deploymentDoorRule === 'function') return deploymentDoorRule(request, current);
    return deploymentDoorRule;
  };
}

/** The part of better-auth's plugin shape the code door uses. */
export interface VerificationCodeDoorPlugin {
  id: string;
  init: (ctx: { rateLimit: { customRules?: Record<string, RateLimitCustomRule> } & Record<string, unknown> }) => {
    context: { rateLimit: Record<string, unknown> };
  };
  onRequest: (
    request: Request,
    ctx: { internalAdapter: VerificationStore },
  ) => Promise<{ request: Request } | { response: Response } | undefined>;
}

/**
 * The code's door, as a better-auth plugin.
 *
 * - `init` adds {@link verificationCodeRateLimitRule} to the vendor limiter's
 *   `customRules` at {@link VERIFY_EMAIL_CODE_COUNT_PATH}, where the request
 *   seam ({@link labelVerificationCodeRequest}) sends code requests; a
 *   deployment's own rule for `/verify-email` or for that path wins.
 * - The vendor's router runs its rate limiter BEFORE any plugin's
 *   `onRequest`, so every code request, a refused one included, is counted
 *   against the client address before a code is read. Then
 *   {@link verificationCodeRequest} answers the refusal, or hands the router
 *   the same request carrying the link's token, which it routes to
 *   `/verify-email` and its hooks as it routes the link.
 */
export function verificationCodeDoor(deps: {
  endpointPath: (request: Request) => string | undefined;
  seal: () => Promise<VerificationCodeSeal>;
}): VerificationCodeDoorPlugin {
  return {
    id: 'objectstack-email-verification-code',
    init(ctx) {
      return {
        context: {
          rateLimit: {
            ...ctx.rateLimit,
            customRules: {
              [VERIFY_EMAIL_CODE_COUNT_PATH]: verificationCodeRateLimitRule(
                ctx.rateLimit.customRules?.[VERIFY_EMAIL_CODE_DOOR_PATH],
              ),
              ...ctx.rateLimit.customRules,
            },
          },
        },
      };
    },
    async onRequest(request, ctx) {
      const answer = await verificationCodeRequest(request, deps.endpointPath(request), {
        store: async () => ctx.internalAdapter,
        seal: deps.seal,
      });
      if (answer instanceof Response) return { response: answer };
      return answer ? { request: answer } : undefined;
    },
  };
}
