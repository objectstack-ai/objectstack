// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The rule under test (`email-verification-code.ts`): a sign-up's verification
// mail carries the link AND a 6-digit code with the link's expiry; the code,
// handed to `GET /verify-email?email=&code=`, verifies the address and signs
// the person in exactly where the link does; wrong guesses are capped per
// address, across resends; the link keeps working throughout.
//
// Real better-auth pipeline: requests go in as `Request` objects through
// `AuthManager.handleRequest`, the codes and links are the ones the running
// plugin handed to the email service, and "is this person signed in" is asked
// at `GET /get-session`.

import { describe, it, expect, vi } from 'vitest';
import { AuthManager } from './auth-manager';
import { createMemoryEngine } from './impersonation-bearer-rotation.test';
import { inviteForAudienceGate } from './audience-gate-test-support';
import {
  VERIFICATION_CODE_ATTEMPT_WINDOW_SECONDS,
  VERIFICATION_CODE_DOOR_RATE_LIMIT,
  VERIFICATION_CODE_MAX_ATTEMPTS,
  isEmailChangeToken,
  issueVerificationCode,
  redeemVerificationCode,
  verificationCodeIdentifier,
  vendorSeal,
} from './email-verification-code';
import { memoryVerificationStore } from './__tests__/verification-store.testkit';
// Vendor modules paid at module load, never inside a clocked case.
import 'better-auth';
import 'better-auth/api';
import 'better-auth/crypto';
import 'better-auth/plugins';
import '@better-auth/core/context';

const SECRET = 'test-secret-at-least-32-chars-long!!';
const PASSWORD = 'S3cure!Passw0rd-verify-code';
const ORIGIN = 'http://localhost:3000';
const BASE = `${ORIGIN}/api/v1/auth`;

const cookieHeader = (res: Response): string =>
  (res.headers.getSetCookie?.() ?? [])
    .filter((c) => !/max-age=0/i.test(c))
    .map((c) => c.split(';')[0])
    .join('; ');

const arrange = async (opts: { rateLimit?: boolean } = {}) => {
  const engine: any = createMemoryEngine();
  const mails: any[] = [];
  const manager = new AuthManager({
    secret: SECRET,
    baseUrl: ORIGIN,
    dataEngine: engine,
    // The vendor limiter is off outside production unless a deployment turns it on.
    ...(opts.rateLimit ? { rateLimit: { enabled: true } } : {}),
    emailVerification: { autoSignInAfterVerification: true, sendOnSignUp: true },
    emailService: {
      async sendTemplate(input: any) {
        mails.push(input);
        return { id: 'mail_test', status: 'sent' };
      },
      async send(input: any) {
        mails.push(input);
        return { id: 'mail_test', status: 'sent' };
      },
      isConfigured: () => true,
    },
  } as any);

  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    manager.handleRequest(
      new Request(`${BASE}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers },
        body: JSON.stringify(body ?? {}),
      }),
    );
  const get = (path: string, headers: Record<string, string> = {}) =>
    manager.handleRequest(new Request(`${BASE}${path}`, { method: 'GET', headers: { origin: ORIGIN, ...headers } }));

  const userRow = (email: string) => {
    const row = ((engine.tables.get('sys_user') ?? []) as any[]).find((r) => r.email === email);
    if (!row) throw new Error(`no sys_user row for ${email}`);
    return row;
  };

  const verifyMails = (email: string) =>
    mails.filter((m) => m?.template === 'auth.verify_email' && m?.to?.address === email);

  /** Sign up, and answer the verification mail the sign-up sent. */
  const signUp = async (email: string) => {
    const invitationId = await inviteForAudienceGate(manager, email);
    const res = await post('/sign-up/email', { email, password: PASSWORD, name: email.split('@')[0], invitationId });
    expect(res.status, `sign-up/email: ${await res.clone().text()}`).toBe(200);
    await vi.waitFor(() => expect(verifyMails(email).length).toBe(1));
    return verifyMails(email)[0];
  };

  /** Ask for the mail again, as the verify page's resend does, and answer the new one. */
  const resend = async (email: string) => {
    const before = verifyMails(email).length;
    const res = await post('/send-verification-email', { email });
    expect(res.status, `send-verification-email: ${await res.clone().text()}`).toBe(200);
    await vi.waitFor(() => expect(verifyMails(email).length).toBe(before + 1));
    return verifyMails(email).at(-1);
  };

  const redeem = (email: string, code: string) =>
    get(`/verify-email?${new URLSearchParams({ email, code })}`);

  const whoIs = async (cookie: string): Promise<string | null> => {
    const res = await get('/get-session', { cookie });
    if (res.status !== 200) return null;
    const text = await res.text();
    if (!text) return null;
    const body = JSON.parse(text) as { user?: { id?: unknown } } | null;
    return typeof body?.user?.id === 'string' ? body.user.id : null;
  };

  const codeRow = (email: string) =>
    ((engine.tables.get('sys_verification') ?? []) as any[]).find(
      (r) => r.identifier === verificationCodeIdentifier(email),
    );

  return { engine, manager, mails, post, get, userRow, signUp, resend, redeem, whoIs, codeRow };
};

const errorCode = async (res: Response) => ((await res.json()) as any)?.error?.code;
const wrongOf = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

describe('the verification mail carries a 6-digit code beside the link', () => {
  it('the mail carries both, with one expiry, and the code is stored as neither code nor link', async () => {
    const rig = await arrange();
    const mail = await rig.signUp('ada@example.com');
    expect(mail.data.verificationUrl).toContain('/verify-email?token=');
    expect(mail.data.verificationCode).toMatch(/^\d{6}$/);
    const row = rig.codeRow('ada@example.com');
    expect(row, 'the code row is stored').toBeDefined();
    expect(String(row.value)).not.toContain(mail.data.verificationCode);
    expect(String(row.value)).not.toContain(mail.data.token);
    // The link's expiry (the default hour), within the time the test took.
    const ttlMs = new Date(row.expires_at ?? row.expiresAt).getTime() - Date.now();
    expect(ttlMs).toBeGreaterThan(59 * 60 * 1000);
    expect(ttlMs).toBeLessThanOrEqual(60 * 60 * 1000);
    expect(mail.data.expiresInMinutes).toBe(60);
  });

  it('a correct code verifies the address and signs the person in, as the link does, once', async () => {
    const rig = await arrange();
    const mail = await rig.signUp('grace@example.com');
    expect(rig.userRow('grace@example.com').email_verified).toBeFalsy();

    const res = await rig.redeem('grace@example.com', mail.data.verificationCode);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(((await res.clone().json()) as any).status).toBe(true);
    expect(rig.userRow('grace@example.com').email_verified).toBeTruthy();
    expect(await rig.whoIs(cookieHeader(res))).toBe(String(rig.userRow('grace@example.com').id));

    // Consumed: the same code a second time is a wrong code.
    const again = await rig.redeem('grace@example.com', mail.data.verificationCode);
    expect(again.status).toBe(400);
    expect(await errorCode(again)).toBe('VERIFICATION_CODE_INVALID');
  });

  it('the link keeps working', async () => {
    const rig = await arrange();
    const mail = await rig.signUp('linus@example.com');
    const token = new URL(String(mail.data.verificationUrl)).searchParams.get('token')!;
    const res = await rig.get(`/verify-email?token=${encodeURIComponent(token)}`);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(rig.userRow('linus@example.com').email_verified).toBeTruthy();
  });

  it('a wrong code, a code for an address that holds none, and a malformed code answer the same', async () => {
    const rig = await arrange();
    const mail = await rig.signUp('ken@example.com');
    for (const res of [
      await rig.redeem('ken@example.com', wrongOf(mail.data.verificationCode)),
      await rig.redeem('nobody@example.com', '123456'),
      await rig.redeem('ken@example.com', '12ab56'),
    ]) {
      expect(res.status).toBe(400);
      expect(await errorCode(res)).toBe('VERIFICATION_CODE_INVALID');
    }
    expect(rig.userRow('ken@example.com').email_verified).toBeFalsy();
  });

  it('an expired code says so, and verifies nothing', async () => {
    const rig = await arrange();
    const mail = await rig.signUp('barbara@example.com');
    const row = rig.codeRow('barbara@example.com');
    const past = new Date(Date.now() - 1000);
    if ('expires_at' in row) row.expires_at = past;
    else row.expiresAt = past;
    const res = await rig.redeem('barbara@example.com', mail.data.verificationCode);
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe('VERIFICATION_CODE_EXPIRED');
    expect(rig.userRow('barbara@example.com').email_verified).toBeFalsy();
  });
});

describe('guessing is capped per address', () => {
  it(`code requests are rate-limited per client address (${VERIFICATION_CODE_DOOR_RATE_LIMIT.max} a minute), before a code is read`, async () => {
    const rig = await arrange({ rateLimit: true });
    const mail = await rig.signUp('rita@example.com');
    // Spread across addresses, so no address's own cap is what stops them.
    for (let i = 0; i < VERIFICATION_CODE_DOOR_RATE_LIMIT.max; i++) {
      const res = await rig.redeem(`nobody-${i}@example.com`, '123456');
      expect(res.status).toBe(400);
      expect(await errorCode(res)).toBe('VERIFICATION_CODE_INVALID');
    }
    const limited = await rig.redeem('rita@example.com', mail.data.verificationCode);
    expect(limited.status).toBe(429);
    expect(rig.userRow('rita@example.com').email_verified).toBeFalsy();
    // Refused before the code was read: the row is untouched, no guess counted.
    expect(JSON.parse(rig.codeRow('rita@example.com').value).a).toBe(0);
  });

  it(`${VERIFICATION_CODE_MAX_ATTEMPTS} wrong guesses end the code: the right one is then refused too, and the link still verifies`, async () => {
    const rig = await arrange();
    const mail = await rig.signUp('mallory@example.com');
    const right: string = mail.data.verificationCode;
    const answers: string[] = [];
    for (let i = 0; i < VERIFICATION_CODE_MAX_ATTEMPTS; i++) {
      answers.push(await errorCode(await rig.redeem('mallory@example.com', wrongOf(String(Number(right) + i)))));
    }
    expect(answers).toEqual([
      ...Array(VERIFICATION_CODE_MAX_ATTEMPTS - 1).fill('VERIFICATION_CODE_INVALID'),
      'VERIFICATION_CODE_ATTEMPTS_EXHAUSTED',
    ]);
    const res = await rig.redeem('mallory@example.com', right);
    expect(res.status).toBe(429);
    expect(await errorCode(res)).toBe('VERIFICATION_CODE_ATTEMPTS_EXHAUSTED');
    expect(rig.userRow('mallory@example.com').email_verified).toBeFalsy();

    const token = new URL(String(mail.data.verificationUrl)).searchParams.get('token')!;
    const link = await rig.get(`/verify-email?token=${encodeURIComponent(token)}`);
    expect(link.status, await link.clone().text()).toBe(200);
    expect(rig.userRow('mallory@example.com').email_verified).toBeTruthy();
  });

  it('a resend issues a new code, ends the old one, and buys no new guesses', async () => {
    const rig = await arrange();
    const first = await rig.signUp('eve@example.com');
    for (let i = 0; i < VERIFICATION_CODE_MAX_ATTEMPTS - 1; i++) {
      await rig.redeem('eve@example.com', wrongOf(String(Number(first.data.verificationCode) + i)));
    }
    const second = await rig.resend('eve@example.com');
    expect(second.data.verificationCode).toMatch(/^\d{6}$/);

    const old = await rig.redeem('eve@example.com', first.data.verificationCode);
    // The old code is a wrong guess at the new one, and the last one left.
    expect(await errorCode(old)).toBe('VERIFICATION_CODE_ATTEMPTS_EXHAUSTED');
    const res = await rig.redeem('eve@example.com', second.data.verificationCode);
    expect(res.status).toBe(429);
    expect(rig.userRow('eve@example.com').email_verified).toBeFalsy();
  });

  it('asking again after the code is ended keeps it ended, so a later resend still buys no new guesses', async () => {
    const rig = await arrange();
    const first = await rig.signUp('fay@example.com');
    for (let i = 0; i < VERIFICATION_CODE_MAX_ATTEMPTS; i++) {
      await rig.redeem('fay@example.com', wrongOf(String(Number(first.data.verificationCode) + i)));
    }
    // One more request after the code was ended reads the row and must put it back.
    const again = await rig.redeem('fay@example.com', first.data.verificationCode);
    expect(again.status).toBe(429);
    expect(await errorCode(again)).toBe('VERIFICATION_CODE_ATTEMPTS_EXHAUSTED');
    expect(rig.codeRow('fay@example.com')).toBeTruthy();

    const second = await rig.resend('fay@example.com');
    const res = await rig.redeem('fay@example.com', second.data.verificationCode);
    expect(res.status).toBe(429);
    expect(await errorCode(res)).toBe('VERIFICATION_CODE_ATTEMPTS_EXHAUSTED');
    expect(rig.userRow('fay@example.com').email_verified).toBeFalsy();
  });
});

// ── The store rule on its own, with a clock ───────────────────────────────

describe('the count of wrong guesses follows the address for its window', () => {
  it('carries across a resend inside the window and starts again after it', async () => {
    const store = memoryVerificationStore();
    const seal = await vendorSeal(SECRET);
    const email = 'trudy@example.com';
    const t0 = Date.UTC(2026, 0, 1);
    let code = await issueVerificationCode(store, seal, { email, token: 'tok-1', expiresInSeconds: 3600, now: t0 });
    for (let i = 0; i < VERIFICATION_CODE_MAX_ATTEMPTS; i++) {
      await redeemVerificationCode(store, seal, { email, code: wrongOf(String(Number(code) + i)), now: t0 + i });
    }
    // A resend inside the window: the new code is born exhausted.
    code = await issueVerificationCode(store, seal, { email, token: 'tok-2', expiresInSeconds: 3600, now: t0 + 60_000 });
    expect(await redeemVerificationCode(store, seal, { email, code, now: t0 + 61_000 })).toEqual({
      ok: false,
      code: 'VERIFICATION_CODE_ATTEMPTS_EXHAUSTED',
    });
    // A resend once the window has passed: the count starts again.
    const later = t0 + VERIFICATION_CODE_ATTEMPT_WINDOW_SECONDS * 1000 + 1;
    code = await issueVerificationCode(store, seal, { email, token: 'tok-3', expiresInSeconds: 3600, now: later });
    expect(await redeemVerificationCode(store, seal, { email, code, now: later + 1 })).toEqual({ ok: true, token: 'tok-3' });
  });

  it('a code past its expiry answers expired, and one inside it answers its token', async () => {
    const store = memoryVerificationStore();
    const seal = await vendorSeal(SECRET);
    const t0 = Date.UTC(2026, 0, 1);
    const code = await issueVerificationCode(store, seal, { email: 'Pat@Example.com', token: 'tok', expiresInSeconds: 600, now: t0 });
    expect(await redeemVerificationCode(store, seal, { email: 'pat@example.com', code, now: t0 + 600_001 })).toEqual({
      ok: false,
      code: 'VERIFICATION_CODE_EXPIRED',
    });
    expect(await redeemVerificationCode(store, seal, { email: 'pat@example.com', code, now: t0 + 599_000 })).toEqual({
      ok: true,
      token: 'tok',
    });
  });
});

describe('an email-change confirmation carries no code', () => {
  it('reads the change from the token, and the verification mail is the plain one otherwise', async () => {
    const { createEmailVerificationToken } = await import('better-auth/api');
    expect(await isEmailChangeToken(await createEmailVerificationToken(SECRET, 'old@example.com', 'new@example.com'))).toBe(true);
    expect(await isEmailChangeToken(await createEmailVerificationToken(SECRET, 'old@example.com'))).toBe(false);
    expect(await isEmailChangeToken('not-a-jwt')).toBe(false);
  });
});
