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
 *    the door: code requests to `/verify-email` take
 *    {@link VERIFICATION_CODE_DOOR_RATE_LIMIT} ({@link verificationCodeRateLimitRule});
 *    the link's requests keep the vendor's limits;
 *  - per ADDRESS, by attempts: every check of a code first takes one of
 *    {@link VERIFICATION_CODE_MAX_ATTEMPTS} attempts, BEFORE it is compared,
 *    or is refused (`VERIFICATION_CODE_ATTEMPTS_EXHAUSTED`) without one. An
 *    attempt is a row reserved through the vendor's first-writer-wins
 *    `reserveVerificationValue`, keyed by the address, the clock hour
 *    ({@link VERIFICATION_CODE_ATTEMPT_WINDOW_SECONDS}) and a slot number, so
 *    concurrent checks cannot share one, and no check is compared without one.
 *    An hour's attempts are what the previous hour left, so any hour holds at
 *    most {@link VERIFICATION_CODE_MAX_ATTEMPTS} checks, and once they are
 *    spent, codes for the address are refused until the next clock hour but
 *    one begins (two hours at most).
 *
 * The attempts live in rows of their own, never in the code's row: issuing a
 * code (a resend) neither reads nor writes them, so a resend never buys new
 * guesses, also when a check is in flight, and a link that expires sooner
 * than an hour does not shorten them. The link in the mail keeps working throughout. A
 * correct code is spent: its row is deleted, so it verifies once.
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

import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import type { RegisteredErrorCode } from '@objectstack/spec/api';

/** The vendor's verification-link door: the code is redeemed there. */
export const VERIFY_EMAIL_CODE_DOOR_PATH = '/verify-email';

/** Digits in a code. */
export const VERIFICATION_CODE_LENGTH = 6;

/** Checks of a code an address may make in any hour. */
export const VERIFICATION_CODE_MAX_ATTEMPTS = 5;

/**
 * The clock-hour length attempts are counted in. An hour's allowance is what
 * the hour before it left.
 */
export const VERIFICATION_CODE_ATTEMPT_WINDOW_SECONDS = 60 * 60;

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
    if (typeof parsed.c === 'string' && typeof parsed.t === 'string') {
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
 * Take one attempt for an address, or answer `null` when its hour has none
 * left. The hour's allowance is {@link VERIFICATION_CODE_MAX_ATTEMPTS} less
 * what the previous hour used; a slot is a reserved row, so two checks never
 * hold the same one. `last` says this attempt was the final one.
 */
async function takeAttempt(
  store: VerificationStore,
  email: string,
  now: number,
): Promise<{ last: boolean } | null> {
  const windowMs = VERIFICATION_CODE_ATTEMPT_WINDOW_SECONDS * 1000;
  const hour = Math.floor(now / windowMs);
  let usedBefore = 0;
  for (let slot = 1; slot <= VERIFICATION_CODE_MAX_ATTEMPTS; slot++) {
    if (await store.findVerificationValue(verificationCodeAttemptIdentifier(email, hour - 1, slot))) usedBefore++;
  }
  // A slot row lives until the end of the hour after its own, the last moment
  // it is read as "the previous hour".
  const expiresAt = new Date((hour + 2) * windowMs);
  for (let slot = 1; slot + usedBefore <= VERIFICATION_CODE_MAX_ATTEMPTS; slot++) {
    const taken = await store.reserveVerificationValue({
      identifier: verificationCodeAttemptIdentifier(email, hour, slot),
      value: '1',
      expiresAt,
    });
    if (taken) return { last: slot + usedBefore >= VERIFICATION_CODE_MAX_ATTEMPTS };
  }
  return null;
}

export type VerificationCodeRedemption =
  | { ok: true; token: string }
  | { ok: false; code: VerificationCodeRefusalCode };

/**
 * Redeem a code: the link token it stands for, or the refusal. An address
 * with no code, or a malformed code, is refused without taking an attempt; an
 * expired code says so; every other check takes an attempt before the code is
 * compared. A correct code is spent.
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
  await store.deleteVerificationByIdentifier(identifier);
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
 * The request seam's half: a `GET /verify-email` that names an address and a
 * code (and no token) is answered here. A correct code answers the same
 * request with the link's token in place of the address and code; anything
 * else answers the refusal. Every other request is answered `undefined`, to be
 * left as it came.
 */
export async function verificationCodeRequest(
  request: Request,
  endpointPath: string | undefined,
  deps: { store: () => Promise<VerificationStore>; seal: () => Promise<VerificationCodeSeal> },
): Promise<Request | Response | undefined> {
  if (endpointPath !== VERIFY_EMAIL_CODE_DOOR_PATH || request.method !== 'GET') return undefined;
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return undefined;
  }
  const code = url.searchParams.get('code');
  if (code === null || url.searchParams.has('token')) return undefined;
  const email = (url.searchParams.get('email') ?? '').trim();
  if (!email) return verificationCodeRefusalResponse(VERIFICATION_CODE_INVALID);
  const redeemed = await redeemVerificationCode(await deps.store(), await deps.seal(), { email, code });
  if (!redeemed.ok) return verificationCodeRefusalResponse(redeemed.code);
  const kept = [...url.searchParams].filter(([key]) => key !== 'code' && key !== 'email');
  url.search = new URLSearchParams([...kept, ['token', redeemed.token]]).toString();
  return new Request(url.toString(), request);
}

/**
 * The rate limit on code requests to {@link VERIFY_EMAIL_CODE_DOOR_PATH}, per
 * client address: at most `max` requests in `window` seconds.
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
 * The vendor `customRules` entry for `/verify-email`: a code request takes
 * {@link VERIFICATION_CODE_DOOR_RATE_LIMIT}; a link request keeps the limit
 * the vendor would give it.
 */
export const verificationCodeRateLimitRule = (request: Request, current: RateLimitRule): RateLimitRule =>
  isCodeRequest(request) ? { ...VERIFICATION_CODE_DOOR_RATE_LIMIT } : current;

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
 *   `customRules` at `/verify-email`, under a deployment's own rule for that
 *   path, which wins.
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
            customRules: { [VERIFY_EMAIL_CODE_DOOR_PATH]: verificationCodeRateLimitRule, ...ctx.rateLimit.customRules },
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
