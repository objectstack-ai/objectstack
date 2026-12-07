// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #7735 — the two ledgered user-lifecycle routes, driven on the wire.
 *
 * `auth-route-ledger.ts` booked `POST /change-email` and `POST /delete-user` as
 * live SDK surface. Both were dead: better-auth ships `user.changeEmail` and
 * `user.deleteUser` OFF, and `plugin-auth` configured neither, so the first
 * answered 400 `CHANGE_EMAIL_DISABLED` and the second 404 — on every deployment,
 * with no switch to flip. Every existing guard stayed green throughout, because
 * better-auth REGISTERS both endpoints unconditionally: the paths resolve, the
 * enumeration finds them, and only the request itself can tell you the
 * capability behind them is off.
 *
 * The maintainer ruling of 2026-08-12 resolves the two rows in OPPOSITE
 * directions, and that is the point — the ledger's job is to state what is
 * mounted, so one row becomes true by wiring the capability and the other by
 * withdrawing the claim:
 *
 *   - `user.changeEmail` is configured ON, with better-auth's conventional
 *     verification flow (「变更需确认,策略按 better-auth 常规」);
 *   - `user.deleteUser` stays OFF and the row is de-booked to `disabled` —
 *     self-service account deletion in a B2B tenancy needs a deliberate design,
 *     not a QA card.
 *
 * So this file asserts BEHAVIOUR, at the same seam a caller uses: real
 * `AuthManager.handleRequest` over a real better-auth pipeline, against a real
 * session minted by a real sign-up. `auth-route-ledger.conformance.test.ts`
 * holds the other half — that the ledger's disposition agrees with the switch
 * the runtime reads — and the two together are what make the ledger checkable
 * rather than merely reviewed.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch, assertEngineFindOnePredicate } from '@objectstack/objectql';
import type { IEmailService, SendEmailResult, SendTemplateInput } from '@objectstack/spec/contracts';
import { AuthManager } from './auth-manager';
import { inviteForAudienceGate } from './audience-gate-test-support';
import { CREDENTIALS_NAME_DIFFERENT_ACCOUNTS_CODE } from './one-account-per-request';
// Paid at collection, not inside a clocked case: the source reaches it through a dynamic import.
import '@objectstack/core/egress';

// ───────────────────────────────────────────────────────────────────────────
// Harness
// ───────────────────────────────────────────────────────────────────────────

interface MemoryRow { id: string; [column: string]: unknown }
/**
 * The index signature is load-bearing, not decoration: it is what makes this
 * type assignable to `EngineDeleteDispatchInput` / `EngineUpdateDispatchInput`,
 * so the dispatch predicates below are called with a REAL type rather than
 * through an `as any` the query-options rule (#4918) exists to refuse.
 */
interface MemoryQuery {
  where?: Record<string, unknown>;
  fields?: string[];
  limit?: number;
  offset?: number;
  multi?: boolean;
  [option: string]: unknown;
}

/**
 * In-memory `IDataEngine`, the same shape the #4785 session-of-record harness
 * uses — with both destructive verbs pinned to ObjectQL's OWN dispatch
 * predicates (`assertEngineUpdateDispatch` / `assertEngineDeleteDispatch`)
 * rather than a hand-written approximation, so this double cannot accept a call
 * the real engine refuses (`pnpm check:engine-double-contract`, #4550/#5480).
 */
function createMemoryEngine() {
  const tables = new Map<string, MemoryRow[]>();
  const rows = (name: string): MemoryRow[] => {
    if (!tables.has(name)) tables.set(name, []);
    return tables.get(name)!;
  };
  const eq = (a: unknown, b: unknown): boolean =>
    a instanceof Date || b instanceof Date
      ? new Date(a as string).getTime() === new Date(b as string).getTime()
      : a === b;
  const matches = (row: MemoryRow, where: Record<string, unknown> = {}): boolean =>
    Object.entries(where).every(([key, expected]) => {
      if (key.startsWith('$')) throw new Error(`fake driver: unsupported operator ${key}`);
      const actual = row[key];
      if (expected && typeof expected === 'object' && !Array.isArray(expected) && !(expected instanceof Date)) {
        const operators = expected as Record<string, unknown>;
        if ('$ne' in operators) return !eq(actual, operators.$ne);
        if ('$in' in operators) return (operators.$in as unknown[]).some((v) => eq(actual, v));
      }
      return eq(actual, expected);
    });
  /** `fields` really projects — `id` always survives, as it does in ObjectQL. */
  const project = (row: MemoryRow, fields?: string[]): MemoryRow => {
    if (!Array.isArray(fields) || fields.length === 0) return { ...row };
    const out = { id: row.id } as MemoryRow;
    for (const field of fields) if (field in row) out[field] = row[field];
    return out;
  };
  let seq = 0;
  return {
    tables,
    async insert(name: string, data: Record<string, unknown>): Promise<MemoryRow> {
      const row = { ...data, id: (data.id as string) ?? `row_${++seq}` } as MemoryRow;
      rows(name).push(row);
      return { ...row };
    },
    async findOne(name: string, query: MemoryQuery = {}): Promise<MemoryRow | null> {
      assertEngineFindOnePredicate(name, query);
      const row = rows(name).find((r) => matches(r, query.where));
      return row ? project(row, query.fields) : null;
    },
    async find(name: string, query: MemoryQuery = {}): Promise<MemoryRow[]> {
      let out = rows(name).filter((r) => matches(r, query.where));
      if (query.offset) out = out.slice(query.offset);
      if (query.limit) out = out.slice(0, query.limit);
      return out.map((r) => project(r, query.fields));
    },
    async count(name: string, query: MemoryQuery = {}): Promise<number> {
      return rows(name).filter((r) => matches(r, query.where)).length;
    },
    async update(name: string, data: Record<string, unknown>, options?: MemoryQuery): Promise<MemoryRow | null> {
      assertEngineUpdateDispatch(data, options);
      const row = rows(name).find((r) => r.id === data.id);
      if (!row) return null;
      Object.assign(row, data);
      return { ...row };
    },
    async delete(name: string, options: MemoryQuery = {}): Promise<number> {
      assertEngineDeleteDispatch(options);
      const table = rows(name);
      const keep = table.filter((r) => !matches(r, options.where));
      tables.set(name, keep);
      return table.length - keep.length;
    },
  };
}

type MemoryEngine = ReturnType<typeof createMemoryEngine>;

/**
 * Recording email transport — every `sendTemplate` call, in order.
 *
 * `failOn` makes a chosen template name throw, which is how the #8019 tests
 * below prove the old-address notice is not load-bearing: a transport that
 * refuses exactly that one template must leave the change-email flow intact.
 */
function createRecordingEmailService(failOn?: string) {
  const sent: SendTemplateInput[] = [];
  const service: IEmailService = {
    async send(): Promise<SendEmailResult> {
      return { id: 'email_send', status: 'sent' };
    },
    async sendTemplate(input: SendTemplateInput): Promise<SendEmailResult> {
      sent.push(input);
      if (failOn && input.template === failOn) {
        throw new Error(`TEMPLATE_NOT_FOUND: ${input.template} (locale=en-US)`);
      }
      return { id: `email_${sent.length}`, status: 'sent' };
    },
    // Render-only face (#9225) — nothing in these tests renders without
    // sending, so the fake honestly refuses rather than inventing content.
    async renderTemplate(input) {
      throw new Error(`TEMPLATE_NOT_FOUND: ${input.template} (locale=en-US)`);
    },
  };
  return { service, sent };
}

const SECRET = 'test-secret-at-least-32-chars-long!!';
const PASSWORD = 'S3cure!Passw0rd-7735';
const ORIGIN = 'http://localhost:3000';
const AUTH = `${ORIGIN}/api/v1/auth`;

function makeManager(engine: MemoryEngine, emailService?: IEmailService): AuthManager {
  return new AuthManager({
    secret: SECRET,
    baseUrl: ORIGIN,
    dataEngine: engine,
    ...(emailService ? { emailService } : {}),
  } as never);
}

const signUp = async (manager: AuthManager, email: string) => {
  // [#11739] default posture invite_only: fixture users beyond the first
  // enter through the invitation carve-out (see audience-gate-test-support).
  const invitationId = await inviteForAudienceGate(manager, email);
  return manager.handleRequest(
    new Request(`${AUTH}/sign-up/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: PASSWORD, name: 'Change Email Subject', invitationId }),
    }),
  );
};

const cookieFrom = (response: Response): string =>
  (response.headers.getSetCookie?.() ?? [response.headers.get('set-cookie') ?? ''])
    .map((c) => c.split(';')[0])
    .filter(Boolean)
    .join('; ');

const post = (manager: AuthManager, path: string, cookie: string, body: unknown) =>
  manager.handleRequest(
    new Request(`${AUTH}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, origin: ORIGIN },
      body: JSON.stringify(body),
    }),
  );

const userRows = (engine: MemoryEngine): MemoryRow[] => engine.tables.get('sys_user') ?? [];

/** The body of a better-auth error response, tolerant of a non-JSON body. */
const errorBody = async (response: Response): Promise<Record<string, unknown>> => {
  const text = await response.text();
  try {
    return (text ? JSON.parse(text) : {}) as Record<string, unknown>;
  } catch {
    return { raw: text };
  }
};

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

// ───────────────────────────────────────────────────────────────────────────
describe('#7735 — POST /change-email is wired, and confirmed by email', () => {
  it('accepts the change, mails the NEW address, and changes nothing until the link is followed', async () => {
    const engine = createMemoryEngine();
    const email = createRecordingEmailService();
    const manager = makeManager(engine, email.service);

    const cookie = cookieFrom(await signUp(manager, 'before@example.com'));
    expect(cookie, 'sign-up must mint a session cookie').not.toBe('');
    email.sent.length = 0; // drop anything sign-up itself sent

    const response = await post(manager, '/change-email', cookie, {
      newEmail: 'after@example.com',
      callbackURL: '/',
    });

    // The defect was a 400 with `code: 'CHANGE_EMAIL_DISABLED'` here. Assert the
    // success envelope rather than `status !== 400`, so a DIFFERENT 400 (a
    // missing email transport, say) cannot read as the capability being on.
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await response.json()).toEqual({ status: true });

    // Confirmation goes to the NEW address, through the same verification
    // callback sign-up uses — better-auth's single-step default, which is the
    // 「策略按 better-auth 常规」 the ruling names.
    //
    // Selected by TEMPLATE, not by being the only mail sent: #8019 added a
    // second, independent mail on this same request (the notice to the OLD
    // address). The claim this test makes has always been "the confirmation is
    // an auth.confirm_email_change addressed to the new address" — a count of 1 was
    // only ever a proxy for it, and the proxy is what expired. Still pinned to
    // exactly one CONFIRMATION, so a second verification mail would fail here.
    const confirmations = email.sent.filter((s) => s.template === 'auth.confirm_email_change');
    expect(confirmations).toHaveLength(1);
    const [confirmation] = confirmations;
    // The change keeps its one door: no 6-digit code rides on its mail (`email-verification-code.ts`).
    expect(confirmation.data).not.toHaveProperty('verificationCode');
    expect(confirmation.to).toMatchObject({ address: 'after@example.com' });

    // …and NOTHING has changed yet. A request nobody confirms must not move the
    // identity: this assertion is what separates "verified change" from
    // "change, then send a notice about it".
    expect(userRows(engine).map((r) => r.email)).toEqual(['before@example.com']);
  });

  it('applies the change when the emailed link is followed; from an unverified address the new one stays unverified', async () => {
    const engine = createMemoryEngine();
    const email = createRecordingEmailService();
    const manager = makeManager(engine, email.service);

    const cookie = cookieFrom(await signUp(manager, 'old@example.com'));
    email.sent.length = 0;
    // The address is unverified at this point, so the transition below is a
    // real one. (`email_verified` is 0/1 rather than false/true because the
    // ObjectQL adapter declares `supportsBooleans: false` — better-auth encodes
    // before the engine sees it, so assert the value's TRUTH, not its spelling.)
    expect(userRows(engine)[0]!.email_verified).toBeFalsy();

    await post(manager, '/change-email', cookie, { newEmail: 'new@example.com' });

    // By template, not by arrival order: since #8019 the LAST mail on this
    // request is the old-address notice, which carries no verification link by
    // design (⛔ no undo/rollback affordance), so "the last one sent" now names
    // the wrong mail.
    const verification = email.sent.find((s) => s.template === 'auth.confirm_email_change');
    const verificationUrl = (verification?.data as { verificationUrl?: string } | undefined)?.verificationUrl;
    expect(typeof verificationUrl, 'the change-email mail must carry a verification link').toBe('string');

    const applied = await manager.handleRequest(new Request(verificationUrl!, { headers: { cookie } }));
    expect([200, 302]).toContain(applied.status);

    const user = userRows(engine)[0]!;
    expect(user.email).toBe('new@example.com');
    // better-auth 1.7.29: a change-email link verifies the new address only
    // when the address being left was verified ("it verifies the new email
    // only if the current one was verified", vendor changelog). This account
    // started unverified, so the new address is unverified too.
    expect(user.email_verified).toBeFalsy();
  });

  it('without an email transport it refuses for the HONEST reason, not CHANGE_EMAIL_DISABLED', async () => {
    // A deployment with no mailbox cannot run a verified change — better-auth
    // says so in as many words. The distinction matters: "this deployment has
    // no email transport" is a fixable configuration statement, where
    // CHANGE_EMAIL_DISABLED said the platform does not offer the capability at
    // all, which is the sentence #7735 was filed about.
    const engine = createMemoryEngine();
    const manager = makeManager(engine);

    const cookie = cookieFrom(await signUp(manager, 'nomail@example.com'));
    const response = await post(manager, '/change-email', cookie, { newEmail: 'elsewhere@example.com' });

    expect(response.status).toBe(400);
    const body = await errorBody(response);
    expect(JSON.stringify(body)).not.toContain('CHANGE_EMAIL_DISABLED');
    expect(String(body.message ?? '')).toMatch(/verification email isn't enabled/i);
  });
});

// ───────────────────────────────────────────────────────────────────────────
describe('#7735 — POST /delete-user stays unwired, and the ledger says so', () => {
  it('refuses an authenticated self-delete with 404 NOT_FOUND, deleting nothing', async () => {
    const engine = createMemoryEngine();
    const manager = makeManager(engine, createRecordingEmailService().service);

    // TWO accounts, and the SECOND one asks to be deleted. With only one, the
    // platform's break-glass guard (auth-manager.ts `before` hook: never remove
    // the last local-password login) refuses first with 409 CONFLICT, and the
    // request never reaches better-auth's disabled check — a green 409 would
    // say nothing about whether `user.deleteUser` is wired. Measured on this
    // very test: it read 409 until the second account existed.
    await signUp(manager, 'keeper@example.com');
    const cookie = cookieFrom(await signUp(manager, 'leaver@example.com'));
    expect(userRows(engine)).toHaveLength(2);

    // Rejection-class, and the discriminator has to be built rather than
    // asserted: better-auth's DISABLED branch here is
    // `APIError.fromStatus('NOT_FOUND')`, which carries **no body at all** — no
    // `code`, no message — so a lone `expect(404)` could equally be a route
    // that does not exist. The anonymous call is what separates them: the path
    // IS mounted and IS authenticated, so 401-without-a-session next to
    // 404-with-one can only be the capability switch.
    const anonymous = await manager.handleRequest(
      new Request(`${AUTH}/delete-user`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN },
        body: JSON.stringify({}),
      }),
    );
    expect(anonymous.status, 'the route is mounted and session-guarded').toBe(401);

    const response = await post(manager, '/delete-user', cookie, { password: PASSWORD });
    expect(response.status).toBe(404);
    // Pinned as it really is, not as the envelope convention would like it:
    // an upstream version that starts sending a code here should surface as a
    // diff someone reads. Its `/delete-user/callback` half DOES carry
    // `code: NOT_FOUND` — asserted in the next test.
    expect(await errorBody(response)).toEqual({});

    // The half that matters: the account is still there.
    expect(userRows(engine).map((r) => r.email)).toEqual(['keeper@example.com', 'leaver@example.com']);
  });

  it('refuses the /delete-user/callback half too — a token cannot route around the switch', async () => {
    const engine = createMemoryEngine();
    const manager = makeManager(engine, createRecordingEmailService().service);

    const cookie = cookieFrom(await signUp(manager, 'callback@example.com'));
    const response = await manager.handleRequest(
      new Request(`${AUTH}/delete-user/callback?token=whatever`, { headers: { cookie, origin: ORIGIN } }),
    );

    expect(response.status).toBe(404);
    expect(JSON.stringify(await errorBody(response))).toContain('NOT_FOUND');
    expect(userRows(engine).map((r) => r.email)).toEqual(['callback@example.com']);
  });
});

// ───────────────────────────────────────────────────────────────────────────
/**
 * #8019 — the OLD address is told, and is still not a gate.
 *
 * Maintainer ruling 2026-08-12: 「notify the OLD address — do not gate on it」.
 * BOTH halves are asserted here on purpose, because each one alone passes over
 * the other's failure: a suite that only checks "the notice was sent" stays
 * green while the notification quietly becomes a blocking step, which is the
 * exact regression the ruling was written to prevent.
 *
 * The template NAME is spelled as a literal in every assertion below rather
 * than imported from `@objectstack/plugin-email`. Importing it would make the
 * expectation and the implementation read the same constant, and a rename
 * would then travel through both sides at once and fail nothing.
 */
const NOTICE_TEMPLATE = 'auth.email_change_notice';

/** Every recorded send of the old-address notice. */
const notices = (sent: SendTemplateInput[]): SendTemplateInput[] =>
  sent.filter((s) => s.template === NOTICE_TEMPLATE);

describe('#8019 — change-email notifies the previous address without gating on it', () => {
  it('mails the OLD address, mails the NEW one, and the change still completes', async () => {
    const engine = createMemoryEngine();
    const email = createRecordingEmailService();
    const manager = makeManager(engine, email.service);

    const cookie = cookieFrom(await signUp(manager, 'old@example.com'));
    email.sent.length = 0;

    const response = await post(manager, '/change-email', cookie, { newEmail: 'new@example.com' });
    expect(response.status, await response.clone().text()).toBe(200);

    // ── Half one: the previous address is told what is happening. ──────────
    expect(notices(email.sent), 'exactly one notice, to the address being left').toHaveLength(1);
    const [notice] = notices(email.sent);
    expect(notice.to).toMatchObject({ address: 'old@example.com' });
    // The notice must NAME the new address — a notice that says only "your
    // email is changing" leaves the reader unable to tell hijack from typo.
    expect(notice.data).toMatchObject({ newEmail: 'new@example.com' });
    expect((notice.data as { user?: { email?: string } }).user?.email).toBe('old@example.com');

    // ⛔ Ruling edge 3: no undo/rollback link. Assert over the whole rendered
    // payload, not just a named hole, so a link smuggled in through any other
    // variable is caught too.
    expect(JSON.stringify(notice.data)).not.toMatch(/undo|revert|rollback|cancel-change/i);

    // ── Half two: nothing about the notice altered the flow. ───────────────
    // The verification still goes to the NEW address, through the unchanged
    // single-step path #7735 established.
    const verifications = email.sent.filter((s) => s.template === 'auth.confirm_email_change');
    expect(verifications).toHaveLength(1);
    expect(verifications[0].to).toMatchObject({ address: 'new@example.com' });

    // …and following it still applies the change, unblocked. If the notice had
    // become a gate, better-auth would be waiting on the old address here and
    // this address would still read `old@example.com`.
    const verificationUrl = (verifications[0].data as { verificationUrl?: string }).verificationUrl;
    const applied = await manager.handleRequest(new Request(verificationUrl!, { headers: { cookie } }));
    expect([200, 302]).toContain(applied.status);
    expect(userRows(engine)[0]!.email).toBe('new@example.com');
    // Unverified before, unverified after (better-auth 1.7.29, see above).
    expect(userRows(engine)[0]!.email_verified).toBeFalsy();
  });

  it('a notice that CANNOT be delivered still does not block the change', async () => {
    // The failure mode the ruling names, driven directly: the transport refuses
    // the notice template (unseeded template, dead mailbox, SMTP outage). The
    // change-email flow must be indistinguishable from the happy path.
    const engine = createMemoryEngine();
    const email = createRecordingEmailService(NOTICE_TEMPLATE);
    const manager = makeManager(engine, email.service);

    const cookie = cookieFrom(await signUp(manager, 'stuck@example.com'));
    email.sent.length = 0;

    const response = await post(manager, '/change-email', cookie, { newEmail: 'moved@example.com' });
    expect(response.status, 'a failed notice must not surface as a failed change').toBe(200);
    expect(await response.json()).toEqual({ status: true });

    // It was attempted (so this test cannot pass by the notice being skipped)…
    expect(notices(email.sent)).toHaveLength(1);
    // …and the flow ran to completion regardless.
    const verification = email.sent.find((s) => s.template === 'auth.confirm_email_change');
    const url = (verification?.data as { verificationUrl?: string } | undefined)?.verificationUrl;
    expect(typeof url).toBe('string');
    const applied = await manager.handleRequest(new Request(url!, { headers: { cookie } }));
    expect([200, 302]).toContain(applied.status);
    expect(userRows(engine)[0]!.email).toBe('moved@example.com');
  });

  it('sends no notice when the request is REFUSED', async () => {
    // A false alarm is a real cost on a security notice: it trains the reader
    // to ignore the next one. better-auth refuses `newEmail === current` with
    // 400 before anything is minted, so nothing may go out.
    const engine = createMemoryEngine();
    const email = createRecordingEmailService();
    const manager = makeManager(engine, email.service);

    const cookie = cookieFrom(await signUp(manager, 'same@example.com'));
    email.sent.length = 0;

    const response = await post(manager, '/change-email', cookie, { newEmail: 'same@example.com' });
    expect(response.status).toBe(400);
    expect(notices(email.sent)).toHaveLength(0);
  });

  it('sends no notice for an unauthenticated attempt', async () => {
    const engine = createMemoryEngine();
    const email = createRecordingEmailService();
    const manager = makeManager(engine, email.service);
    await signUp(manager, 'bystander@example.com');
    email.sent.length = 0;

    const response = await manager.handleRequest(
      new Request(`${AUTH}/change-email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN },
        body: JSON.stringify({ newEmail: 'attacker@example.com' }),
      }),
    );
    expect(response.status).toBe(401);
    expect(notices(email.sent)).toHaveLength(0);
  });

  it('does not fire on sign-up verification — only a real identity move notifies', async () => {
    const engine = createMemoryEngine();
    const email = createRecordingEmailService();
    const manager = makeManager(engine, email.service);

    await signUp(manager, 'fresh@example.com');
    expect(notices(email.sent)).toHaveLength(0);
  });

  it('keeps `sendChangeEmailConfirmation` OFF — the notice is not the gate in disguise', async () => {
    // ⛔ Ruling edge 1: #7735's 「策略按 better-auth 常规」 still governs the
    // CONFIRMATION option, and that option is not a notifier — measured
    // 2026-08-20 against the installed better-auth 1.7.1, whose
    // `dist/api/routes/update-user.mjs` opens the branch at `:496` and returns
    // `ctx.json({ status: true })` at `:505`, immediately after invoking it, so
    // the NEW address is never mailed until the OLD one clicks. Setting it
    // would silently convert this card's notification into the approval gate
    // the ruling refuses, and every assertion above would still pass. Read off
    // the options object better-auth actually runs on.
    const manager = makeManager(createMemoryEngine(), createRecordingEmailService().service);
    const auth = (await manager.getAuthInstance()) as unknown as {
      options: { user?: { changeEmail?: Record<string, unknown> } };
    };
    const changeEmail = auth.options.user?.changeEmail;

    expect(changeEmail?.enabled, 'the capability itself stays on (#7735)').toBe(true);
    expect(changeEmail?.sendChangeEmailConfirmation).toBeUndefined();
    expect(changeEmail?.updateEmailWithoutVerification).toBeUndefined();
  });
});

// ───────────────────────────────────────────────────────────────────────────
/**
 * #8019, whatever way the caller is signed in. The notice is owed for every
 * accepted request, so it must reach the account's current address on the
 * session-cookie lane and on the bearer-token lane alike. Every accepted case
 * also asserts the acceptance itself (a 200, and one confirmation to the
 * requested address), so no case can pass on a request better-auth refused;
 * and every refused case asserts that nothing at all was mailed.
 */
describe('#8019 — a change-email request notifies the current address whatever way the caller is signed in', () => {
  const bearerFrom = (response: Response): string => response.headers.get('set-auth-token') ?? '';

  const changeEmailAs = (manager: AuthManager, credentials: { cookie?: string; bearer?: string }, newEmail: string) =>
    manager.handleRequest(
      new Request(`${AUTH}/change-email`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: ORIGIN,
          ...(credentials.cookie ? { cookie: credentials.cookie } : {}),
          ...(credentials.bearer ? { authorization: `Bearer ${credentials.bearer}` } : {}),
        },
        body: JSON.stringify({ newEmail }),
      }),
    );

  const confirmationsTo = (sent: SendTemplateInput[]): unknown[] =>
    sent.filter((s) => s.template === 'auth.confirm_email_change').map((s) => s.to);

  const TRANSPORTS: ReadonlyArray<readonly [string, (signedUp: Response) => { cookie?: string; bearer?: string }]> = [
    ['the session cookie', (signedUp) => ({ cookie: cookieFrom(signedUp) })],
    ['a bearer token alone', (signedUp) => ({ bearer: bearerFrom(signedUp) })],
  ];

  for (const [transport, credentialsOf] of TRANSPORTS) {
    it(`signed in by ${transport}: an accepted request mails the notice to the current address`, async () => {
      const engine = createMemoryEngine();
      const email = createRecordingEmailService();
      const manager = makeManager(engine, email.service);
      const credentials = credentialsOf(await signUp(manager, 'current@example.com'));
      expect(Object.values(credentials).join(''), 'sign-up must hand out the credential').not.toBe('');
      email.sent.length = 0;

      const response = await changeEmailAs(manager, credentials, 'requested@example.com');
      expect(response.status, await response.clone().text()).toBe(200);
      expect(await response.json()).toEqual({ status: true });
      expect(confirmationsTo(email.sent), 'the request was accepted').toEqual([
        expect.objectContaining({ address: 'requested@example.com' }),
      ]);

      expect(notices(email.sent), 'exactly one notice, to the address being left').toHaveLength(1);
      const [notice] = notices(email.sent);
      expect(notice.to).toMatchObject({ address: 'current@example.com' });
      expect(notice.data).toMatchObject({
        newEmail: 'requested@example.com',
        user: { email: 'current@example.com', id: userRows(engine)[0]!.id },
      });
      // Nothing has moved yet: the notice names the address the account holds now.
      expect(userRows(engine).map((r) => r.email)).toEqual(['current@example.com']);
    });

    it(`signed in by ${transport}: a refused request mails nothing`, async () => {
      const engine = createMemoryEngine();
      const email = createRecordingEmailService();
      const manager = makeManager(engine, email.service);
      const credentials = credentialsOf(await signUp(manager, 'current@example.com'));
      email.sent.length = 0;

      // better-auth refuses the account's own address before it mints anything.
      const response = await changeEmailAs(manager, credentials, 'current@example.com');
      expect(response.status).toBe(400);
      expect(await errorBody(response)).toMatchObject({ code: 'VALIDATION_ERROR' });
      expect(email.sent).toEqual([]);
    });
  }

  it('signed in as two accounts at once: the request is refused, nothing is mailed and no address moves', async () => {
    // An auth request is judged and executed as one account
    // (`one-account-per-request.ts`): a cookie and a bearer naming two
    // different accounts never reach the endpoint, so no confirmation and no
    // notice is owed to anyone.
    const engine = createMemoryEngine();
    const email = createRecordingEmailService();
    const manager = makeManager(engine, email.service);
    const cookie = cookieFrom(await signUp(manager, 'cookie-holder@example.com'));
    const bearer = bearerFrom(await signUp(manager, 'token-holder@example.com'));
    email.sent.length = 0;

    const response = await changeEmailAs(manager, { cookie, bearer }, 'requested@example.com');
    expect(response.status).toBe(401);
    expect(await errorBody(response)).toMatchObject({ code: CREDENTIALS_NAME_DIFFERENT_ACCOUNTS_CODE });

    expect(email.sent).toEqual([]);
    expect(userRows(engine).map((r) => r.email).sort()).toEqual(['cookie-holder@example.com', 'token-holder@example.com']);
  });
});

// ───────────────────────────────────────────────────────────────────────────
describe('#29163 — the uncoded refusals on /change-email and /update-user carry a ledgered code', () => {
  /**
   * Each refusal is asserted on its envelope (ADR-0112): the status, the
   * `code`, and the vendor's own sentence, which the stamp keeps byte-for-byte.
   * The body stays the door's flat `{ message, code }` — the shape its coded
   * siblings (pinned in the last case) already answer in.
   */
  it('the caller\'s own address: 400 VALIDATION_ERROR, nothing mailed and nothing changed', async () => {
    const engine = createMemoryEngine();
    const email = createRecordingEmailService();
    const manager = makeManager(engine, email.service);
    const cookie = cookieFrom(await signUp(manager, 'own@example.com'));
    email.sent.length = 0;

    for (const newEmail of ['own@example.com', 'OWN@example.com']) {
      const response = await post(manager, '/change-email', cookie, { newEmail });
      expect(response.status).toBe(400);
      expect(await errorBody(response)).toEqual({ message: 'Email is the same', code: 'VALIDATION_ERROR' });
    }
    expect(email.sent).toHaveLength(0);
    expect(userRows(engine).map((u) => u.email)).toEqual(['own@example.com']);
  });

  it('no email transport: 400 EMAIL_SERVICE_REQUIRED', async () => {
    const engine = createMemoryEngine();
    const manager = makeManager(engine);
    const cookie = cookieFrom(await signUp(manager, 'nomail-29163@example.com'));

    const response = await post(manager, '/change-email', cookie, { newEmail: 'elsewhere@example.com' });
    expect(response.status).toBe(400);
    expect(await errorBody(response)).toEqual({ message: "Verification email isn't enabled", code: 'EMAIL_SERVICE_REQUIRED' });
  });

  it('/update-user with nothing it can update: 400 VALIDATION_ERROR, and a real update still succeeds', async () => {
    const engine = createMemoryEngine();
    const manager = makeManager(engine, createRecordingEmailService().service);
    const cookie = cookieFrom(await signUp(manager, 'update-29163@example.com'));

    for (const body of [{}, { undeclared_key: 'x' }]) {
      const response = await post(manager, '/update-user', cookie, body);
      expect(response.status).toBe(400);
      expect(await errorBody(response)).toEqual({ message: 'No fields to update', code: 'VALIDATION_ERROR' });
    }
    const ok = await post(manager, '/update-user', cookie, { name: 'Renamed' });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ status: true });
  });

  it('refusals the vendor already codes on these doors pass through unchanged', async () => {
    const engine = createMemoryEngine();
    const manager = makeManager(engine, createRecordingEmailService().service);
    const cookie = cookieFrom(await signUp(manager, 'coded-29163@example.com'));

    const invalid = await post(manager, '/change-email', cookie, { newEmail: 'not-an-email' });
    expect(invalid.status).toBe(400);
    expect(await errorBody(invalid)).toEqual({ message: '[body.newEmail] Invalid email address', code: 'VALIDATION_ERROR' });

    const emailKey = await post(manager, '/update-user', cookie, { email: 'x@example.com' });
    expect(emailKey.status).toBe(400);
    expect(await errorBody(emailKey)).toEqual({ message: 'Email can not be updated', code: 'EMAIL_CAN_NOT_BE_UPDATED' });

    const anonymous = await post(manager, '/change-email', '', { newEmail: 'x@example.com' });
    expect(anonymous.status).toBe(401);
    expect(await errorBody(anonymous)).toEqual({ message: 'Unauthorized', code: 'UNAUTHORIZED' });
  });
});
