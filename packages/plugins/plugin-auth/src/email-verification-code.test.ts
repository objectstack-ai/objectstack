// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The rule under test (`email-verification-code.ts`): a sign-up's verification
// mail carries the link AND a 6-digit code with the link's expiry; the code,
// handed to `GET /verify-email?email=&code=`, verifies the address and signs
// the person in exactly where the link does; wrong guesses are capped per
// address, in rows of their own that a resend never touches; the link keeps
// working throughout.
//
// Real better-auth pipeline: requests go in as `Request` objects through
// `AuthManager.handleRequest`, the codes and links are the ones the running
// plugin handed to the email service, and "is this person signed in" is asked
// at `GET /get-session`.

import { describe, it, expect, vi, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AuthManager } from './auth-manager';
import { authIdentityObjects } from './manifest.js';
import { inviteForAudienceGate } from './audience-gate-test-support';
import {
  VERIFICATION_CODE_ATTEMPT_WINDOW_SECONDS,
  VERIFICATION_CODE_DOOR_RATE_LIMIT,
  VERIFICATION_CODE_MAX_ATTEMPTS,
  VERIFICATION_CODE_SPENT_MARKER_GRACE_SECONDS,
  isEmailChangeToken,
  issueVerificationCode,
  redeemVerificationCode,
  verificationCodeAttemptIdentifier,
  verificationCodeIdentifier,
  vendorSeal,
  type VerificationCodeSeal,
  type VerificationStore,
} from './email-verification-code';
import { memoryVerificationStore } from './__tests__/verification-store.testkit';
// Vendor modules paid at module load, never inside a clocked case.
import 'better-auth';
import 'better-auth/api';
import 'better-auth/crypto';
import 'better-auth/plugins';
import '@better-auth/core/context';
import '@objectstack/core/egress';

const SECRET = 'test-secret-at-least-32-chars-long!!';
const PASSWORD = 'S3cure!Passw0rd-verify-code';
const ORIGIN = 'http://localhost:3000';
const BASE = `${ORIGIN}/api/v1/auth`;

const cookieHeader = (res: Response): string =>
  (res.headers.getSetCookie?.() ?? [])
    .filter((c) => !/max-age=0/i.test(c))
    .map((c) => c.split(';')[0])
    .join('; ');

const engines: ObjectQL[] = [];
afterAll(async () => {
  while (engines.length) {
    try {
      await engines.pop()!.destroy();
    } catch {
      /* noop */
    }
  }
});

type Row = Record<string, any>;

/** A rolling-window limiter store over one Map, in the shape better-auth's `customStorage` takes. */
const rigLimiterStorage = () => {
  const hits = new Map<string, number[]>();
  return {
    async consume(key: string, rule: { window: number; max: number }) {
      const now = Date.now();
      const live = (hits.get(key) ?? []).filter((t) => now - t < rule.window * 1000);
      const allowed = live.length < rule.max;
      if (allowed) live.push(now);
      hits.set(key, live);
      return { allowed, retryAfter: allowed ? null : rule.window };
    },
  };
};

const arrange = async (opts: { rateLimit?: boolean | Record<string, unknown>; vendorLimiterStore?: boolean } = {}) => {
  // A real store: the SQL driver keeps the primary key a reservation forces,
  // which is what makes an attempt slot taken once and only once.
  const engine = new ObjectQL();
  engines.push(engine);
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
    true,
  );
  await engine.init();
  for (const object of authIdentityObjects) engine.registry.registerObject(object as never, '@objectstack/plugin-auth');
  await engine.syncSchemas();
  const driver = (
    engine as unknown as {
      getDriver(o: string): {
        find(o: string, q: unknown): Promise<unknown>;
        update(o: string, id: unknown, data: Row): Promise<unknown>;
      };
    }
  ).getDriver('sys_verification');
  /** Rows of `object` as the SQL driver stores them, below every read mask. */
  const rows = async (object: string): Promise<Row[]> => {
    const found = await driver.find(object, { where: {} });
    return (Array.isArray(found) ? found : [found]).filter(Boolean) as Row[];
  };
  const mails: any[] = [];
  const manager = new AuthManager({
    secret: SECRET,
    baseUrl: ORIGIN,
    dataEngine: engine,
    // The vendor limiter is off outside production unless a deployment turns it on.
    ...(opts.rateLimit
      ? {
          rateLimit: { enabled: true, ...(opts.rateLimit === true ? {} : opts.rateLimit) },
          // Counters of this rig's own: the vendor's memory store lives in the
          // module, so one case's requests would count against the next.
          ...(opts.vendorLimiterStore ? {} : { rateLimitStorage: rigLimiterStorage() }),
        }
      : {}),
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

  const userRow = async (email: string) => {
    const row = (await rows('sys_user')).find((r) => r.email === email);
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

  const codeRow = async (email: string) =>
    (await rows('sys_verification')).find((r) => r.identifier === verificationCodeIdentifier(email));

  const attemptRows = async (email: string) =>
    (await rows('sys_verification')).filter((r) =>
      String(r.identifier).startsWith(`email-verification-code-attempt-${email}-`),
    );

  /** Move a stored row's expiry, as time passing would. */
  const expire = (row: Row, at: Date) => driver.update('sys_verification', row.id, { expires_at: at });

  return { engine, manager, mails, post, get, userRow, signUp, resend, redeem, whoIs, codeRow, attemptRows, expire };
};

const errorCode = async (res: Response) => ((await res.json()) as any)?.error?.code;
const wrongOf = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

describe('the verification mail carries a 6-digit code beside the link', () => {
  it('the mail carries both, with one expiry, and the code is stored as neither code nor link', async () => {
    const rig = await arrange();
    const mail = await rig.signUp('ada@example.com');
    expect(mail.data.verificationUrl).toContain('/verify-email?token=');
    expect(mail.data.verificationCode).toMatch(/^\d{6}$/);
    const row = await rig.codeRow('ada@example.com');
    if (!row) throw new Error('the code row is stored');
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
    expect((await rig.userRow('grace@example.com')).email_verified).toBeFalsy();

    const res = await rig.redeem('grace@example.com', mail.data.verificationCode);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(((await res.clone().json()) as any).status).toBe(true);
    expect((await rig.userRow('grace@example.com')).email_verified).toBeTruthy();
    expect(await rig.whoIs(cookieHeader(res))).toBe(String((await rig.userRow('grace@example.com')).id));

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
    expect((await rig.userRow('linus@example.com')).email_verified).toBeTruthy();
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
    expect((await rig.userRow('ken@example.com')).email_verified).toBeFalsy();
  });

  it('the internal count path asked for by name answers the router\'s 404, reads no code and takes no check', async () => {
    const rig = await arrange();
    const email = 'otto@example.com';
    const mail = await rig.signUp(email);
    const code = mail.data.verificationCode;
    for (const path of [
      `/verify-email/code?${new URLSearchParams({ email, code })}`,
      `/verify-email/code/?${new URLSearchParams({ email, code })}`,
      '/verify-email/code',
    ]) {
      const res = await rig.get(path);
      expect(res.status, path).toBe(404);
      expect(await res.text(), path).toBe('');
    }
    expect(await rig.attemptRows(email)).toHaveLength(0);
    expect((await rig.userRow(email)).email_verified).toBeFalsy();
    // The public entry still takes the same code.
    const res = await rig.redeem(email, code);
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await rig.userRow(email)).email_verified).toBeTruthy();
  });

  it('an expired code says so, and verifies nothing', async () => {
    const rig = await arrange();
    const mail = await rig.signUp('barbara@example.com');
    await rig.expire((await rig.codeRow('barbara@example.com'))!, new Date(Date.now() - 1000));
    const res = await rig.redeem('barbara@example.com', mail.data.verificationCode);
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe('VERIFICATION_CODE_EXPIRED');
    expect((await rig.userRow('barbara@example.com')).email_verified).toBeFalsy();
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
    expect((await rig.userRow('rita@example.com')).email_verified).toBeFalsy();
    // Refused before the code was read: no attempt was taken.
    expect(await rig.attemptRows('rita@example.com')).toHaveLength(0);
  });

  it('link requests keep the vendor\'s own limit: the code rule does not refuse them', async () => {
    const rig = await arrange({ rateLimit: true });
    for (let i = 0; i <= VERIFICATION_CODE_DOOR_RATE_LIMIT.max + 2; i++) {
      const res = await rig.get(`/verify-email?token=not-a-token-${i}`);
      expect(res.status, `link request ${i + 1}`).not.toBe(429);
    }
  });

  it('code requests are counted apart from link clicks, on the vendor\'s own store: a link among them buys no more codes in the minute', async () => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    try {
      // The vendor's default limiter store (memory, one count per client
      // address and path, its window taken from the request in hand). Only
      // this case in the file uses it.
      const rig = await arrange({ rateLimit: true, vendorLimiterStore: true });
      const codeStatus = async (i: number) => (await rig.redeem(`mixed-${i}@example.com`, '123456')).status;
      const statuses: number[] = [];
      const half = VERIFICATION_CODE_DOOR_RATE_LIMIT.max / 2;
      for (let i = 0; i < half; i++) statuses.push(await codeStatus(i));
      // Past the vendor's default 10-second window, well inside the code's minute.
      vi.setSystemTime(Date.now() + 11_000);
      expect((await rig.get('/verify-email?token=not-a-token')).status).not.toBe(429);
      for (let i = half; i < VERIFICATION_CODE_DOOR_RATE_LIMIT.max; i++) statuses.push(await codeStatus(i));
      expect(statuses).toEqual(Array(VERIFICATION_CODE_DOOR_RATE_LIMIT.max).fill(400));
      expect(await codeStatus(VERIFICATION_CODE_DOOR_RATE_LIMIT.max)).toBe(429);
      // And the link keeps its own count: it is not refused for the codes.
      expect((await rig.get('/verify-email?token=not-a-token-2')).status).not.toBe(429);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a deployment\'s own rule for /verify-email wins over the code rule', async () => {
    const rig = await arrange({ rateLimit: { customRules: { '/verify-email': { window: 60, max: 2 } } } });
    expect((await rig.redeem('nobody-1@example.com', '123456')).status).toBe(400);
    expect((await rig.redeem('nobody-2@example.com', '123456')).status).toBe(400);
    expect((await rig.redeem('nobody-3@example.com', '123456')).status).toBe(429);
  });

  it(`${VERIFICATION_CODE_MAX_ATTEMPTS} wrong guesses end the code for the hour (the link's own default expiry): the right one is then refused too, and the link still verifies`, async () => {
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
    expect((await rig.userRow('mallory@example.com')).email_verified).toBeFalsy();

    const token = new URL(String(mail.data.verificationUrl)).searchParams.get('token')!;
    const link = await rig.get(`/verify-email?token=${encodeURIComponent(token)}`);
    expect(link.status, await link.clone().text()).toBe(200);
    expect((await rig.userRow('mallory@example.com')).email_verified).toBeTruthy();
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
    expect((await rig.userRow('eve@example.com')).email_verified).toBeFalsy();
  });

  it('asking again after the code is ended keeps it ended, so a later resend still buys no new guesses', async () => {
    const rig = await arrange();
    const first = await rig.signUp('fay@example.com');
    for (let i = 0; i < VERIFICATION_CODE_MAX_ATTEMPTS; i++) {
      await rig.redeem('fay@example.com', wrongOf(String(Number(first.data.verificationCode) + i)));
    }
    // One more request after the code was ended must not reopen it.
    const again = await rig.redeem('fay@example.com', first.data.verificationCode);
    expect(again.status).toBe(429);
    expect(await errorCode(again)).toBe('VERIFICATION_CODE_ATTEMPTS_EXHAUSTED');
    expect(await rig.codeRow('fay@example.com')).toBeTruthy();
    expect(await rig.attemptRows('fay@example.com')).toHaveLength(VERIFICATION_CODE_MAX_ATTEMPTS);

    const second = await rig.resend('fay@example.com');
    const res = await rig.redeem('fay@example.com', second.data.verificationCode);
    expect(res.status).toBe(429);
    expect(await errorCode(res)).toBe('VERIFICATION_CODE_ATTEMPTS_EXHAUSTED');
    expect((await rig.userRow('fay@example.com')).email_verified).toBeFalsy();
  });
});

// ── The store rule on its own, with a clock ───────────────────────────────

const HOUR_MS = VERIFICATION_CODE_ATTEMPT_WINDOW_SECONDS * 1000;
/** The start of a clock hour. */
const T0 = Math.floor(Date.UTC(2026, 0, 1, 9) / HOUR_MS) * HOUR_MS;

const wrongGuesses = async (
  store: VerificationStore,
  seal: VerificationCodeSeal,
  email: string,
  code: string,
  times: number,
  at: number,
) => {
  const answers: unknown[] = [];
  for (let i = 0; i < times; i++) {
    answers.push(await redeemVerificationCode(store, seal, { email, code: wrongOf(String(Number(code) + i)), now: at + i }));
  }
  return answers;
};

describe('attempts follow the address, not the code', () => {
  it('an hour holds what the hour before it left; the count is free again the hour after', async () => {
    const store = memoryVerificationStore();
    const seal = await vendorSeal(SECRET);
    const email = 'trudy@example.com';
    let code = await issueVerificationCode(store, seal, { email, token: 'tok-1', expiresInSeconds: 3600, now: T0 });
    await wrongGuesses(store, seal, email, code, VERIFICATION_CODE_MAX_ATTEMPTS, T0 + 50 * 60_000);
    // A resend in the same hour: the new code is refused unread.
    code = await issueVerificationCode(store, seal, { email, token: 'tok-2', expiresInSeconds: 3600, now: T0 + 55 * 60_000 });
    expect(await redeemVerificationCode(store, seal, { email, code, now: T0 + 56 * 60_000 })).toEqual({
      ok: false,
      code: 'VERIFICATION_CODE_ATTEMPTS_EXHAUSTED',
    });
    // The next hour: the previous one used them all, so none are left.
    code = await issueVerificationCode(store, seal, { email, token: 'tok-3', expiresInSeconds: 3600, now: T0 + HOUR_MS + 1 });
    expect(await redeemVerificationCode(store, seal, { email, code, now: T0 + HOUR_MS + 2 })).toEqual({
      ok: false,
      code: 'VERIFICATION_CODE_ATTEMPTS_EXHAUSTED',
    });
    // The hour after that: the count starts again.
    const later = T0 + 2 * HOUR_MS + 1;
    code = await issueVerificationCode(store, seal, { email, token: 'tok-4', expiresInSeconds: 3600, now: later });
    expect(await redeemVerificationCode(store, seal, { email, code, now: later + 1 })).toEqual({ ok: true, token: 'tok-4' });
  });

  it('no hour-long span holds more than the cap: guesses late in one hour shrink the next', async () => {
    const store = memoryVerificationStore();
    const seal = await vendorSeal(SECRET);
    const email = 'walter@example.com';
    const code = await issueVerificationCode(store, seal, { email, token: 'tok', expiresInSeconds: 3 * 3600, now: T0 });
    await wrongGuesses(store, seal, email, code, 3, T0 + 59 * 60_000);
    const next = await wrongGuesses(store, seal, email, code, 3, T0 + HOUR_MS + 60_000);
    expect(next).toEqual([
      { ok: false, code: 'VERIFICATION_CODE_INVALID' },
      { ok: false, code: 'VERIFICATION_CODE_ATTEMPTS_EXHAUSTED' },
      { ok: false, code: 'VERIFICATION_CODE_ATTEMPTS_EXHAUSTED' },
    ]);
  });

  it('a link that expires within the hour does not end the count with it', async () => {
    const store = memoryVerificationStore();
    const seal = await vendorSeal(SECRET);
    const email = 'victor@example.com';
    let code = await issueVerificationCode(store, seal, { email, token: 'tok-1', expiresInSeconds: 600, now: T0 });
    await wrongGuesses(store, seal, email, code, VERIFICATION_CODE_MAX_ATTEMPTS, T0 + 1000);
    // The first code has expired; the resend's code still finds the attempts spent.
    code = await issueVerificationCode(store, seal, { email, token: 'tok-2', expiresInSeconds: 600, now: T0 + 700_000 });
    expect(await redeemVerificationCode(store, seal, { email, code, now: T0 + 701_000 })).toEqual({
      ok: false,
      code: 'VERIFICATION_CODE_ATTEMPTS_EXHAUSTED',
    });
  });

  it('a resend keeps the attempt count when a check is in flight', async () => {
    const base = memoryVerificationStore();
    const seal = await vendorSeal(SECRET);
    const email = 'olivia@example.com';
    let current = await issueVerificationCode(base, seal, { email, token: 'tok-0', expiresInSeconds: 3600, now: T0 });
    let resends = 0;
    // Every check is joined by a resend, issued while that check is between
    // reading the code and comparing it.
    const store: VerificationStore = {
      ...base,
      async reserveVerificationValue(data) {
        const taken = await base.reserveVerificationValue(data);
        current = await issueVerificationCode(base, seal, { email, token: `tok-${++resends}`, expiresInSeconds: 3600, now: T0 });
        return taken;
      },
    };
    for (let i = 0; i < VERIFICATION_CODE_MAX_ATTEMPTS; i++) {
      await redeemVerificationCode(store, seal, { email, code: wrongOf(current), now: T0 + 1000 + i });
    }
    expect(await redeemVerificationCode(base, seal, { email, code: current, now: T0 + 2000 })).toEqual({
      ok: false,
      code: 'VERIFICATION_CODE_ATTEMPTS_EXHAUSTED',
    });
  });

  it('checks that arrive together cannot share an attempt', async () => {
    const store = memoryVerificationStore();
    const seal = await vendorSeal(SECRET);
    const email = 'carol@example.com';
    const code = await issueVerificationCode(store, seal, { email, token: 'tok', expiresInSeconds: 3600, now: T0 });
    await Promise.all(
      Array.from({ length: 3 * VERIFICATION_CODE_MAX_ATTEMPTS }, (_, i) =>
        redeemVerificationCode(store, seal, { email, code: wrongOf(String(Number(code) + i)), now: T0 + 1000 }),
      ),
    );
    const slots = [...store.rows.keys()].filter((k) => k.startsWith(`email-verification-code-attempt-${email}-`));
    expect(slots).toHaveLength(VERIFICATION_CODE_MAX_ATTEMPTS);
    expect(await redeemVerificationCode(store, seal, { email, code, now: T0 + 2000 })).toEqual({
      ok: false,
      code: 'VERIFICATION_CODE_ATTEMPTS_EXHAUSTED',
    });
  });

  it('two checks carrying the same correct code at once spend it once', async () => {
    const base = memoryVerificationStore();
    const seal = await vendorSeal(SECRET);
    const email = 'quinn@example.com';
    const code = await issueVerificationCode(base, seal, { email, token: 'tok', expiresInSeconds: 3600, now: T0 });
    // Both checks have read the code before either goes on.
    let reads = 0;
    let release!: () => void;
    const bothRead = new Promise<void>((resolve) => (release = resolve));
    const store: VerificationStore = {
      ...base,
      async findVerificationValue(identifier) {
        const row = await base.findVerificationValue(identifier);
        if (identifier === verificationCodeIdentifier(email)) {
          if (++reads === 2) release();
          await bothRead;
        }
        return row;
      },
    };
    const answers = await Promise.all([
      redeemVerificationCode(store, seal, { email, code, now: T0 + 1000 }),
      redeemVerificationCode(store, seal, { email, code, now: T0 + 1000 }),
    ]);
    expect(answers).toContainEqual({ ok: true, token: 'tok' });
    expect(answers).toContainEqual({ ok: false, code: 'VERIFICATION_CODE_INVALID' });
  });

  it('at an hour\'s edge, a check of the old hour and one of the new cannot both be compared past the cap', async () => {
    const base = memoryVerificationStore();
    const seal = await vendorSeal(SECRET);
    const email = 'nina@example.com';
    const hour = T0 / HOUR_MS;
    const code = await issueVerificationCode(base, seal, { email, token: 'tok', expiresInSeconds: 2 * 3600, now: T0 });
    await wrongGuesses(base, seal, email, code, VERIFICATION_CODE_MAX_ATTEMPTS - 1, T0 + HOUR_MS - 10_000);
    // The old hour's last check writes its slot only after a check of the new
    // hour has run whole, having read the old hour without that slot.
    let newHour: unknown;
    const store: VerificationStore = {
      ...base,
      async reserveVerificationValue(data) {
        if (newHour === undefined && data.identifier === verificationCodeAttemptIdentifier(email, hour, VERIFICATION_CODE_MAX_ATTEMPTS)) {
          newHour = await redeemVerificationCode(base, seal, { email, code: wrongOf(code), now: T0 + HOUR_MS + 1 });
        }
        return base.reserveVerificationValue(data);
      },
    };
    const oldHour = await redeemVerificationCode(store, seal, { email, code, now: T0 + HOUR_MS - 1000 });
    // The new hour's check took the one attempt left and was compared; the old
    // hour's, carrying the right code, finds the cap reached beside it.
    expect(newHour).toEqual({ ok: false, code: 'VERIFICATION_CODE_ATTEMPTS_EXHAUSTED' });
    expect(oldHour).toEqual({ ok: false, code: 'VERIFICATION_CODE_ATTEMPTS_EXHAUSTED' });
  });

  it('a resend that lands while a correct check is being answered keeps its new code', async () => {
    const base = memoryVerificationStore();
    const seal = await vendorSeal(SECRET);
    const email = 'rosa@example.com';
    const code = await issueVerificationCode(base, seal, { email, token: 'tok-0', expiresInSeconds: 3600, now: T0 });
    let resent: string | undefined;
    // The resend is issued right after the check spends its code.
    const store: VerificationStore = {
      ...base,
      async reserveVerificationValue(data) {
        const taken = await base.reserveVerificationValue(data);
        if (resent === undefined && data.identifier.startsWith(`email-verification-code-spent-${email}-`)) {
          resent = await issueVerificationCode(base, seal, { email, token: 'tok-1', expiresInSeconds: 3600, now: T0 + 1000 });
        }
        return taken;
      },
    };
    expect(await redeemVerificationCode(store, seal, { email, code, now: T0 + 1000 })).toEqual({ ok: true, token: 'tok-0' });
    expect(resent).toBeDefined();
    expect(await redeemVerificationCode(base, seal, { email, code: resent!, now: T0 + 2000 })).toEqual({ ok: true, token: 'tok-1' });
  });

  it('a spent code, and any code beside it, is refused as no code is: without taking an attempt', async () => {
    const store = memoryVerificationStore();
    const seal = await vendorSeal(SECRET);
    const email = 'sven@example.com';
    const code = await issueVerificationCode(store, seal, { email, token: 'tok', expiresInSeconds: 3600, now: T0 });
    const slots = () => [...store.rows.keys()].filter((k) => k.startsWith(`email-verification-code-attempt-${email}-`));
    expect(await redeemVerificationCode(store, seal, { email, code, now: T0 + 1000 })).toEqual({ ok: true, token: 'tok' });
    expect(slots()).toHaveLength(1);
    for (let i = 0; i < 2 * VERIFICATION_CODE_MAX_ATTEMPTS; i++) {
      expect(await redeemVerificationCode(store, seal, { email, code: i % 2 ? code : wrongOf(code), now: T0 + 2000 + i })).toEqual({
        ok: false,
        code: 'VERIFICATION_CODE_INVALID',
      });
    }
    expect(slots()).toHaveLength(1);
  });

  it('the spent marker outlives the code it ends by two attempt windows', async () => {
    const store = memoryVerificationStore();
    const seal = await vendorSeal(SECRET);
    const email = 'tara@example.com';
    const code = await issueVerificationCode(store, seal, { email, token: 'tok', expiresInSeconds: 600, now: T0 });
    expect(await redeemVerificationCode(store, seal, { email, code, now: T0 + 1000 })).toEqual({ ok: true, token: 'tok' });
    const codeExpiry = new Date(store.rows.get(verificationCodeIdentifier(email))!.expiresAt).getTime();
    const markers = [...store.rows.entries()].filter(([k]) => k.startsWith(`email-verification-code-spent-${email}-`));
    expect(markers).toHaveLength(1);
    expect(VERIFICATION_CODE_SPENT_MARKER_GRACE_SECONDS).toBe(2 * VERIFICATION_CODE_ATTEMPT_WINDOW_SECONDS);
    expect(new Date(markers[0][1].expiresAt).getTime()).toBe(codeExpiry + VERIFICATION_CODE_SPENT_MARKER_GRACE_SECONDS * 1000);
  });

  it('a code past its expiry answers expired without taking an attempt, and one inside it answers its token once', async () => {
    const store = memoryVerificationStore();
    const seal = await vendorSeal(SECRET);
    const code = await issueVerificationCode(store, seal, { email: 'Pat@Example.com', token: 'tok', expiresInSeconds: 600, now: T0 });
    expect(await redeemVerificationCode(store, seal, { email: 'pat@example.com', code, now: T0 + 600_001 })).toEqual({
      ok: false,
      code: 'VERIFICATION_CODE_EXPIRED',
    });
    expect([...store.rows.keys()].some((k) => k.includes('-attempt-'))).toBe(false);
    expect(await redeemVerificationCode(store, seal, { email: 'pat@example.com', code, now: T0 + 599_000 })).toEqual({
      ok: true,
      token: 'tok',
    });
    expect(await redeemVerificationCode(store, seal, { email: 'pat@example.com', code, now: T0 + 599_500 })).toEqual({
      ok: false,
      code: 'VERIFICATION_CODE_INVALID',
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
