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
 * the link's door, through
 * every gate the link meets: the lock, the second factor, a credential change
 * that ends links issued before it, the sign-in audit, and the deployment's
 * `autoSignInAfterVerification`. A correct code signs the person in exactly
 * when the link would, and lands where the link would. No new door, no new
 * session path.
 *
 * ## What bounds a guess
 *
 * A code is one in a million where the link is a signed token, so guesses are
 * rate-limited per client address ({@link VERIFICATION_CODE_DOOR_RATE_LIMIT},
 * by the vendor's own limiter, which runs before the door) and capped per
 * ADDRESS, not per request or per code:
 *
 *  - each wrong guess is counted on the stored row, under the vendor's atomic
 *    consume (`consumeVerificationValue`), so concurrent guesses do not each
 *    get a free try: a guess that finds the row taken answers "wrong code"
 *    without being compared;
 *  - {@link VERIFICATION_CODE_MAX_ATTEMPTS} wrong guesses end the code
 *    (`VERIFICATION_CODE_ATTEMPTS_EXHAUSTED`), and the count is carried to the
 *    code a resend issues for as long as {@link VERIFICATION_CODE_ATTEMPT_WINDOW_SECONDS}
 *    has not passed since the first counted guess, so resending buys no new
 *    guesses. The link in the mail keeps working throughout;
 *  - a correct code is consumed: it verifies once.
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

/** Wrong guesses an address may make before its code is ended. */
export const VERIFICATION_CODE_MAX_ATTEMPTS = 5;

/**
 * How long counted wrong guesses follow an address across resends, from the
 * first one. After it, a resend starts the count again.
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
    message: 'Too many wrong codes. Use the link in the email, or request a new code later.',
  },
};

/** The stored row's identifier for an address. */
export function verificationCodeIdentifier(email: string): string {
  return `email-verification-code-${email.trim().toLowerCase()}`;
}

/** The vendor's internal adapter, as far as the code reads and writes it. */
export interface VerificationStore {
  findVerificationValue(identifier: string): Promise<StoredVerification | null | undefined>;
  createVerificationValue(data: { identifier: string; value: string; expiresAt: Date }): Promise<unknown>;
  deleteVerificationByIdentifier(identifier: string): Promise<unknown>;
  consumeVerificationValue(identifier: string): Promise<StoredVerification | null | undefined>;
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
  /** Wrong guesses counted so far. */
  a: number;
  /** When the first of them was counted (epoch ms), or when the count began. */
  w: number;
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
    if (
      typeof parsed.c === 'string' &&
      typeof parsed.t === 'string' &&
      typeof parsed.a === 'number' &&
      typeof parsed.w === 'number'
    ) {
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
 * with the link's expiry, replacing any earlier code for the address while
 * carrying the earlier code's counted wrong guesses inside their window.
 * Answers the code to put in the mail.
 */
export async function issueVerificationCode(
  store: VerificationStore,
  seal: VerificationCodeSeal,
  input: { email: string; token: string; expiresInSeconds: number; now?: number },
): Promise<string> {
  const now = input.now ?? Date.now();
  const identifier = verificationCodeIdentifier(input.email);
  const prior = await store.findVerificationValue(identifier);
  const priorCode = prior ? parseStored(prior.value) : null;
  const carried =
    priorCode && now - priorCode.w < VERIFICATION_CODE_ATTEMPT_WINDOW_SECONDS * 1000
      ? { a: priorCode.a, w: priorCode.w }
      : { a: 0, w: now };
  const code = generateVerificationCode();
  const stored: StoredCode = {
    c: macOf(seal.secret, identifier, code),
    t: await seal.encrypt(input.token),
    ...carried,
  };
  await store.deleteVerificationByIdentifier(identifier);
  await store.createVerificationValue({
    identifier,
    value: JSON.stringify(stored),
    expiresAt: new Date(now + input.expiresInSeconds * 1000),
  });
  return code;
}

export type VerificationCodeRedemption =
  | { ok: true; token: string }
  | { ok: false; code: VerificationCodeRefusalCode };

/**
 * Redeem a code: the link token it stands for, or the refusal. A correct code
 * is consumed; a wrong one is written back with one more counted guess.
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
  if (existing && parseStored(existing.value) && expiryMs(existing) < now) {
    return { ok: false, code: VERIFICATION_CODE_EXPIRED };
  }
  const consumed = await store.consumeVerificationValue(identifier);
  const row = consumed ? parseStored(consumed.value) : null;
  if (!consumed || !row) return { ok: false, code: VERIFICATION_CODE_INVALID };
  const expiresAt = new Date(expiryMs(consumed));
  if (expiresAt.getTime() < now) return { ok: false, code: VERIFICATION_CODE_EXPIRED };
  const writeBack = (next: StoredCode) =>
    store.createVerificationValue({ identifier, value: JSON.stringify(next), expiresAt });
  if (row.a >= VERIFICATION_CODE_MAX_ATTEMPTS) {
    await writeBack(row);
    return { ok: false, code: VERIFICATION_CODE_ATTEMPTS_EXHAUSTED };
  }
  if (!sameMac(row.c, macOf(seal.secret, identifier, code))) {
    const counted = { ...row, a: row.a + 1 };
    await writeBack(counted);
    return {
      ok: false,
      code: counted.a >= VERIFICATION_CODE_MAX_ATTEMPTS ? VERIFICATION_CODE_ATTEMPTS_EXHAUSTED : VERIFICATION_CODE_INVALID,
    };
  }
  let token: string;
  try {
    token = await seal.decrypt(row.t);
  } catch {
    return { ok: false, code: VERIFICATION_CODE_INVALID };
  }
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
 * The rate limit on {@link VERIFY_EMAIL_CODE_DOOR_PATH}, per client address:
 * at most `max` requests in `window` seconds. A deployment's own
 * `rateLimit.customRules['/verify-email']` still wins over it.
 */
export const VERIFICATION_CODE_DOOR_RATE_LIMIT = { window: 60, max: 10 } as const;

/** The part of better-auth's plugin shape the code door uses. */
export interface VerificationCodeDoorPlugin {
  id: string;
  rateLimit: Array<{ pathMatcher: (path: string) => boolean; window: number; max: number }>;
  onRequest: (
    request: Request,
    ctx: { internalAdapter: VerificationStore },
  ) => Promise<{ request: Request } | { response: Response } | undefined>;
}

/**
 * The code's door, as a better-auth plugin. The vendor's router runs its rate
 * limiter BEFORE any plugin's `onRequest`, so every code request, a refused one
 * included, is counted against the client address
 * ({@link VERIFICATION_CODE_DOOR_RATE_LIMIT}) before a code is read. Then
 * {@link verificationCodeRequest} answers the refusal, or hands the router the
 * same request carrying the link's token, which it routes to `/verify-email`
 * and its hooks as it routes the link.
 */
export function verificationCodeDoor(deps: {
  endpointPath: (request: Request) => string | undefined;
  seal: () => Promise<VerificationCodeSeal>;
}): VerificationCodeDoorPlugin {
  return {
    id: 'objectstack-email-verification-code',
    rateLimit: [{ pathMatcher: (path) => path === VERIFY_EMAIL_CODE_DOOR_PATH, ...VERIFICATION_CODE_DOOR_RATE_LIMIT }],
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
