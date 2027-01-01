// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #8195 — every auth email names the deployment-default locale.
 *
 * Maintainer ruling 2026-09-02 (#14319), which SUPERSEDED the 2026-08-13 one
 * this file was written against: a request-triggered auth email takes the
 * caller's own `Accept-Language` first (only when it names a locale in
 * `AUTH_EMAIL_TEMPLATE_LOCALES`), and the deployment default second. The
 * 2026-08-13 ruling had made the deployment default the whole answer and
 * rejected `Accept-Language` outright. Commit 35e94c96b then added the rung ABOVE both,
 * per the #14788 option-D ruling of 2026-09-03: the recipient's own
 * `sys_user.locale` (#13881) when the account holds one.
 *
 * #14641 reached the INVITATION send last, and it is the one send with two
 * branches rather than one. The card's terminal state read "choose the
 * template by the invitee's stored language", which cannot hold for every
 * invitee — an invitee generally has no `sys_user` row until acceptance, so
 * there is no stored language to read. What IS implementable, and what this
 * file pins, is the two-branch shape:
 *
 *   1. the address ALREADY carries a `sys_user` row — an existing platform
 *      user invited into a second organization, or a re-invitation → their own
 *      `locale`;
 *   2. a genuinely new invitee with NO row → the deployment default, because
 *      their language is still truly unknown at invitation time.
 *
 * ⛔ The INVITER direction stays rejected on both branches: #13881's ruling
 * item 3 fixes the chain as RECIPIENT locale → deployment default, and
 * stamping the inviter's `Accept-Language` onto the invitee's mail would move
 * the defect one seat over. That abstention is pinned here too, now against a
 * manager that HAS the top rung wired — the stronger form of the #14319 pin.
 *
 * The ruling text of record lives on `AuthManager.setDefaultEmailLocale` /
 * `authEmailLocaleFromRequest` / `emailLocaleArg`; the request rung's own
 * cases, the stored rung's, and the invitation's two branches are the last
 * three describe blocks in this file.
 *
 * Before this, no `sendTemplate` call in `auth-manager.ts` passed a `locale`,
 * so `EmailService`'s ladder always resolved `en-US` and the localized rows
 * were unreachable through the platform's own send path — a zh-CN deployment
 * received English credential mail while its UI spoke Chinese.
 *
 * This file owns the SENDING half: that all five sites name a locale, that
 * an unconfigured deployment still names nothing, and that the catalog spelling
 * (`en`) is mapped onto the row spelling (`en-US`). The template half — that a
 * row actually exists in each locale and reads naturally — is
 * `plugin-email/src/auth-templates-locales.test.ts`.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AuthManager, normalizeAuthEmailLocale, authEmailLocaleFromRequest } from './auth-manager';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';
import { memoryVerificationStore } from './__tests__/verification-store.testkit';
// The SSO discovery egress guard the source loads with a dynamic import, paid
// here, during collection (check-test-source-alias, "The source reach").
import '@objectstack/core/egress';

vi.mock('better-auth', () => ({
  betterAuth: vi.fn(() => ({ handler: vi.fn(), api: {} })),
}));

vi.mock('better-auth/plugins/organization', () => ({
  organization: vi.fn((opts: any) => ({ id: 'organization', _opts: opts })),
}));

// Unlike the shared mock in `auth-manager.test.ts`, this one EXPOSES the
// options — `sendMagicLink` is one of the five call sites and has to be
// invocable rather than merely present.
vi.mock('better-auth/plugins/magic-link', () => ({
  magicLink: vi.fn((opts: any) => ({ id: 'magic-link', _opts: opts })),
}));

vi.mock('better-auth/plugins/two-factor', () => ({
  twoFactor: vi.fn((opts: any) => ({ id: 'two-factor', _opts: opts })),
}));

vi.mock('better-auth/plugins/custom-session', () => ({
  customSession: vi.fn((fn: any) => ({ id: 'custom-session', _fn: fn })),
}));

vi.mock('better-auth/plugins/haveibeenpwned', () => ({
  haveIBeenPwned: vi.fn((opts: any) => ({ id: 'have-i-been-pwned', _opts: opts })),
}));

// ── harness ────────────────────────────────────────────────────────────────

/**
 * Boot an AuthManager with the better-auth config captured, so each of the
 * send callbacks can be invoked directly. Same shape as the placeholder-email
 * suite in `auth-manager.test.ts`.
 */
async function boot(locale: string | undefined, extra: Record<string, unknown> = {}) {
  const { betterAuth } = await import('better-auth');
  let capturedConfig: any;
  (betterAuth as any).mockImplementation((config: any) => {
    capturedConfig = config;
    return { handler: vi.fn(), api: {}, $context: Promise.resolve({ internalAdapter: memoryVerificationStore() }) };
  });
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const manager = new AuthManager({
    secret: 'test-secret-at-least-32-chars-long',
    baseUrl: 'http://localhost:3000',
    emailAndPassword: { enabled: true },
    emailVerification: { sendOnSignUp: true },
    plugins: { magicLink: true },
    ...extra,
  } as never);
  const sent: any[] = [];
  manager.setEmailService({
    async send() {
      return { id: 'e', status: 'sent' };
    },
    async sendTemplate(input: any) {
      sent.push(input);
      return { id: `e${sent.length}`, status: 'sent' };
    },
  } as never);
  manager.setDefaultEmailLocale(locale);
  await manager.getAuthInstance();
  warnSpy.mockRestore();
  return { manager, capturedConfig, sent };
}

const USER = { id: 'u1', email: 'ada@example.com', name: 'Ada' };

/**
 * A reset requested through the public door (a call that carries its
 * `Request`) is sent after the response, so the drives below wait for it to
 * land before reading what was sent; a call with no request is awaited inline.
 */
const resetSent = (sent: any[]) =>
  vi.waitFor(() => expect(sent.some((x: any) => x.template === 'auth.password_reset')).toBe(true));

/**
 * Drive all five auth sends and return the recorded `sendTemplate` inputs.
 *
 * The change-email notice fires from the global after-hook rather than a named
 * callback — that placement is itself the #8019 "does not gate" guarantee — so
 * it is driven through that hook with a synthetic success context.
 */
async function driveAllFive(locale: string | undefined, extra: Record<string, unknown> = {}) {
  const { capturedConfig, sent } = await boot(locale, extra);

  await capturedConfig.emailAndPassword.sendResetPassword({
    user: USER,
    url: 'http://x/reset',
    token: 't',
  });

  await capturedConfig.emailVerification.sendVerificationEmail({
    user: USER,
    url: 'http://x/verify',
    token: 't',
  });

  const org = capturedConfig.plugins.find((p: any) => p.id === 'organization');
  await org._opts.sendInvitationEmail({
    email: 'invitee@example.com',
    invitation: { id: 'inv1', organizationId: 'o1', role: 'member' },
    organization: { name: 'Northwind' },
    inviter: { user: { email: 'dana@example.com', name: 'Dana' } },
  });

  const magic = capturedConfig.plugins.find((p: any) => p.id === 'magic-link');
  await magic._opts.sendMagicLink({
    email: 'ada@example.com',
    url: 'http://x/magic',
    token: 't',
  });

  await capturedConfig.hooks.after({
    path: '/change-email',
    body: { newEmail: 'new@example.com' },
    context: {
      session: { user: { email: 'ada@example.com', name: 'Ada', id: 'u1' } },
      returned: { status: true },
    },
  });

  return sent;
}

const TEMPLATES = [
  'auth.password_reset',
  'auth.verify_email',
  'auth.invitation',
  'auth.magic_link',
  'auth.email_change_notice',
] as const;

describe('#8195 — all five auth sends name the deployment locale', () => {
  const prevMcpEnv = process.env.OS_MCP_SERVER_ENABLED;
  beforeEach(() => {
    vi.clearAllMocks();
    // Keep the plugin list to what this file drives; the MCP surface is
    // default-ON and would append jwt + oauth-provider everywhere.
    process.env.OS_MCP_SERVER_ENABLED = 'false';
  });
  afterEach(() => {
    if (prevMcpEnv === undefined) delete process.env.OS_MCP_SERVER_ENABLED;
    else process.env.OS_MCP_SERVER_ENABLED = prevMcpEnv;
  });

  it('a zh-CN deployment stamps zh-CN on every one of the five sends', async () => {
    const sent = await driveAllFive('zh-CN');
    // All five reached the transport — a send that never happened would make
    // the locale assertion below vacuously true.
    expect(sent.map((s) => s.template)).toEqual([...TEMPLATES]);
    for (const input of sent) {
      expect(input.locale, `${input.template} did not name a locale`).toBe('zh-CN');
    }
  });

  it.each(['ja-JP', 'es-ES'])('and the same for a %s deployment', async (locale) => {
    const sent = await driveAllFive(locale);
    expect(sent).toHaveLength(5);
    for (const input of sent) expect(input.locale).toBe(locale);
  });

  it('an unconfigured deployment names NO locale — the pre-#8195 behaviour', async () => {
    // Not `locale: undefined`: the ladder's contract is written against an
    // ABSENT key ("no locale means the DOCUMENTED default"), so the key must
    // not be present at all.
    const sent = await driveAllFive(undefined);
    expect(sent).toHaveLength(5);
    for (const input of sent) {
      expect(input.locale).toBeUndefined();
      expect(Object.prototype.hasOwnProperty.call(input, 'locale')).toBe(false);
    }
  });

  it('naming a locale does not disturb the rest of the send payload', async () => {
    // Guards against the spread landing in the wrong place and shadowing a key.
    const sent = await driveAllFive('zh-CN');
    const reset = sent.find((s) => s.template === 'auth.password_reset')!;
    expect(reset.data.resetUrl).toBe('http://x/reset');
    expect(reset.data.user.email).toBe('ada@example.com');
    expect(reset.relatedObject).toBe('sys_user');
    expect(reset.relatedId).toBe('u1');
    const invite = sent.find((s) => s.template === 'auth.invitation')!;
    expect(invite.data.organization.name).toBe('Northwind');
    expect(invite.data.acceptUrl).toContain('/accept-invitation/inv1');
  });
});

// ── the catalog-vs-row spelling gap ────────────────────────────────────────

describe('#8195 — normalizeAuthEmailLocale', () => {
  it('promotes the bare catalog language to the row it ships', () => {
    // The load-bearing case: `FileI18nAdapter` defaults to the BARE `en`
    // (`options.defaultLocale ?? 'en'`) while `sys_email_template` rows are
    // keyed `en-US`, and `SendTemplateInput.locale` is documented as matched
    // exactly, with "no language-only prefix matching". Passed through raw,
    // the commonest deployment of all would miss every row.
    expect(normalizeAuthEmailLocale('en')).toBe('en-US');
    expect(normalizeAuthEmailLocale('zh')).toBe('zh-CN');
    expect(normalizeAuthEmailLocale('ja')).toBe('ja-JP');
    expect(normalizeAuthEmailLocale('es')).toBe('es-ES');
  });

  it('returns a shipped tag canonically, whatever its case', () => {
    expect(normalizeAuthEmailLocale('en-US')).toBe('en-US');
    expect(normalizeAuthEmailLocale('zh-cn')).toBe('zh-CN');
    expect(normalizeAuthEmailLocale('JA-JP')).toBe('ja-JP');
    expect(normalizeAuthEmailLocale('  es-ES  ')).toBe('es-ES');
  });

  it('passes an unshipped REGIONAL tag through untouched', () => {
    // `en-GB` and `fr-FR` may well be a tenant's own overlay rows. Swallowing
    // them here would re-create, for the fifth locale onward, exactly the bug
    // this card closes — a locale row the platform cannot ask for.
    expect(normalizeAuthEmailLocale('en-GB')).toBe('en-GB');
    expect(normalizeAuthEmailLocale('fr-FR')).toBe('fr-FR');
    expect(normalizeAuthEmailLocale('pt-BR')).toBe('pt-BR');
  });

  it('passes an unshipped bare language through rather than inventing a region', () => {
    expect(normalizeAuthEmailLocale('fr')).toBe('fr');
    expect(normalizeAuthEmailLocale('de')).toBe('de');
  });

  it('treats blank and absent as "name nothing"', () => {
    expect(normalizeAuthEmailLocale(undefined)).toBeUndefined();
    expect(normalizeAuthEmailLocale('')).toBeUndefined();
    expect(normalizeAuthEmailLocale('   ')).toBeUndefined();
  });

  it('is what setDefaultEmailLocale applies, not merely an exported helper', async () => {
    // A normalizer nothing calls is the dormant-surface shape this whole card
    // is about.
    const sent = await driveAllFive('en');
    expect(sent).toHaveLength(5);
    for (const input of sent) expect(input.locale).toBe('en-US');
  });
});

// ── #14319 — the request rung ──────────────────────────────────────────────

/**
 * Maintainer ruling 2026-09-02, quoted verbatim and untranslated:
 *
 * > 注册 / 登录 / 重置密码等由请求触发的 auth 邮件，语言优先取请求的
 * > `Accept-Language`（命中 `AUTH_EMAIL_TEMPLATE_LOCALES` 才生效），其次才是
 * > 部署默认（`localization.locale` → `i18n.defaultLocale`）。
 *
 * Asserted at the LOCALE named on the send, which is this layer's whole output.
 * That a `zh-CN` row then renders a Chinese subject and no en-US text is
 * `plugin-email/src/auth-templates-locales.test.ts`, which owns the row half;
 * the two together are the card's acceptance criterion.
 *
 * The four sends driven here are the ones where the requester IS the recipient.
 * The invitation is asserted to ABSTAIN in its own case below — better-auth
 * hands it a request too, but it is the inviter's.
 */
async function driveWithHeader(
  deploymentLocale: string | undefined,
  header: string | undefined,
) {
  const { capturedConfig, sent } = await boot(deploymentLocale);
  const request =
    header === undefined
      ? undefined
      : new Request('http://x/any', { headers: { 'accept-language': header } });

  // Measured better-auth 1.7.x shapes, NOT assumed: reset / verify / invitation
  // receive `ctx.request`, magic-link receives the endpoint `ctx`, and the
  // change-email notice fires from the global after-hook's `ctx`.
  await capturedConfig.emailAndPassword.sendResetPassword(
    { user: USER, url: 'http://x/reset', token: 't' },
    request,
  );
  await resetSent(sent);
  await capturedConfig.emailVerification.sendVerificationEmail(
    { user: USER, url: 'http://x/verify', token: 't' },
    request,
  );

  const org = capturedConfig.plugins.find((p: any) => p.id === 'organization');
  await org._opts.sendInvitationEmail(
    {
      email: 'invitee@example.com',
      invitation: { id: 'inv1', organizationId: 'o1', role: 'member' },
      organization: { name: 'Northwind' },
      inviter: { user: { email: 'dana@example.com', name: 'Dana' } },
    },
    request,
  );

  const magic = capturedConfig.plugins.find((p: any) => p.id === 'magic-link');
  await magic._opts.sendMagicLink(
    { email: 'ada@example.com', url: 'http://x/magic', token: 't' },
    request ? { request } : undefined,
  );

  await capturedConfig.hooks.after({
    path: '/change-email',
    body: { newEmail: 'new@example.com' },
    request,
    context: {
      session: { user: { email: 'ada@example.com', name: 'Ada', id: 'u1' } },
      returned: { status: true },
    },
  });

  const byTemplate = (name: string) => sent.find((x: any) => x.template === name);
  return {
    sent,
    /** The four sends whose recipient is the requester. */
    requesterIsRecipient: [
      'auth.password_reset',
      'auth.verify_email',
      'auth.magic_link',
      'auth.email_change_notice',
    ].map((t) => byTemplate(t)!),
    invitation: byTemplate('auth.invitation')!,
  };
}

describe('#14319 — Accept-Language outranks the deployment default', () => {
  const prevMcpEnv = process.env.OS_MCP_SERVER_ENABLED;
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.OS_MCP_SERVER_ENABLED = 'false';
  });
  afterEach(() => {
    if (prevMcpEnv === undefined) delete process.env.OS_MCP_SERVER_ENABLED;
    else process.env.OS_MCP_SERVER_ENABLED = prevMcpEnv;
  });

  it('a zh-CN caller gets zh-CN even though the deployment speaks English', async () => {
    // The card's repro: Chinese browser, English deployment default. Before
    // this ruling every one of these read `en-US`.
    const { sent, requesterIsRecipient } = await driveWithHeader('en', 'zh-CN,zh;q=0.9,en;q=0.8');
    // A send that never happened would make the locale assertion vacuous.
    expect(sent).toHaveLength(5);
    for (const input of requesterIsRecipient) {
      expect(input.locale, `${input.template} did not follow the request`).toBe('zh-CN');
    }
  });

  it.each([
    // What the Console sends: `<html lang>`, a tag of the platform locale table.
    ['zh-Hans', 'zh-CN'],
    ['ja', 'ja-JP'],
    ['es', 'es-ES'],
  ])('a Console in %s gets the %s mail on every request-triggered send', async (tag, row) => {
    const { sent, requesterIsRecipient } = await driveWithHeader('en', tag);
    expect(sent).toHaveLength(5);
    for (const input of requesterIsRecipient) {
      expect(input.locale, `${input.template} did not follow the request`).toBe(row);
    }
  });

  it('a Console in zh-Hant keeps the deployment default, never the Simplified mail', async () => {
    const { requesterIsRecipient } = await driveWithHeader('en', 'zh-Hant');
    for (const input of requesterIsRecipient) expect(input.locale).toBe('en-US');
  });

  it.each(['ja-JP', 'es-ES', 'en-US'])('and the same for a %s caller', async (tag) => {
    const { requesterIsRecipient } = await driveWithHeader('zh-CN', tag);
    for (const input of requesterIsRecipient) expect(input.locale).toBe(tag);
  });

  it('a caller who asked for nothing falls back to the deployment default', async () => {
    const { sent, requesterIsRecipient } = await driveWithHeader('zh-CN', undefined);
    expect(sent).toHaveLength(5);
    for (const input of requesterIsRecipient) expect(input.locale).toBe('zh-CN');
  });

  it.each(['fr-FR', 'de', 'pt-BR', '*'])(
    'a caller asking for %s — a locale we ship no auth row for — falls back to the deployment default',
    async (tag) => {
      // The ruling's "命中 AUTH_EMAIL_TEMPLATE_LOCALES 才生效" half. Honouring
      // an unshipped tag would name a row that does not exist, which is the
      // row-locale vs filter-locale split all over again.
      const { requesterIsRecipient } = await driveWithHeader('zh-CN', tag);
      for (const input of requesterIsRecipient) expect(input.locale).toBe('zh-CN');
    },
  );

  it('with NO deployment default and an unshipped request, nothing is named at all', async () => {
    // Both rungs silent ⇒ absent key, which is what EmailService's ladder
    // contract ("no locale means the DOCUMENTED default") is written against.
    const { requesterIsRecipient } = await driveWithHeader(undefined, 'fr-FR');
    for (const input of requesterIsRecipient) {
      expect(input.locale).toBeUndefined();
      expect(Object.prototype.hasOwnProperty.call(input, 'locale')).toBe(false);
    }
  });

  it('the INVITATION abstains — the request belongs to the inviter, not the invitee', async () => {
    const { invitation } = await driveWithHeader('zh-CN', 'en-US');
    // An English-speaking admin must not force English on their Chinese
    // workspace's invitees; this send keeps the deployment rung.
    expect(invitation.locale).toBe('zh-CN');
  });

  it('naming a request locale does not disturb the rest of the payload', async () => {
    const { requesterIsRecipient } = await driveWithHeader('en', 'zh-CN');
    const reset = requesterIsRecipient.find((x: any) => x.template === 'auth.password_reset')!;
    expect(reset.data.resetUrl).toBe('http://x/reset');
    expect(reset.relatedObject).toBe('sys_user');
    expect(reset.relatedId).toBe('u1');
  });
});

describe('#14319 — authEmailLocaleFromRequest', () => {
  it('reads a Web Request and strips the quality weights', () => {
    const req = new Request('http://x/', { headers: { 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8' } });
    expect(authEmailLocaleFromRequest(req)).toBe('zh-CN');
  });

  it('reads a better-auth endpoint ctx too — the shape sendMagicLink is handed', () => {
    // Measured, not assumed: magic-link/index.mjs calls `sendMagicLink({...}, ctx)`.
    const req = new Request('http://x/', { headers: { 'accept-language': 'ja-JP' } });
    expect(authEmailLocaleFromRequest({ request: req })).toBe('ja-JP');
  });

  it('reads a plain header bag, either spelling', () => {
    expect(authEmailLocaleFromRequest({ headers: { 'accept-language': 'es-ES' } })).toBe('es-ES');
    expect(authEmailLocaleFromRequest({ headers: { 'Accept-Language': 'es-ES' } })).toBe('es-ES');
  });

  it('promotes a bare language to the row we ship for it', () => {
    expect(authEmailLocaleFromRequest({ headers: { 'accept-language': 'zh' } })).toBe('zh-CN');
    expect(authEmailLocaleFromRequest({ headers: { 'accept-language': 'en' } })).toBe('en-US');
  });

  it('answers every tag of the platform locale table, each one a tag the Console can send', () => {
    const answers = Object.fromEntries(
      PLATFORM_LOCALE_TAGS.map((tag) => [tag, authEmailLocaleFromRequest({ headers: { 'accept-language': tag } })]),
    );
    const shipped = { en: 'en-US', 'zh-Hans': 'zh-CN', es: 'es-ES', ja: 'ja-JP' };
    for (const tag of PLATFORM_LOCALE_TAGS) {
      expect(answers[tag], tag).toBe((shipped as Record<string, string>)[tag]);
    }
  });

  it.each(['zh', 'zh-CN', 'zh-SG', 'zh-Hans', 'zh-hans', 'zh-Hans-CN', 'zh-Hans-SG', 'zh-Hans;q=0.9,en;q=0.8'])(
    'reads %s as Simplified Chinese',
    (header) => {
      expect(authEmailLocaleFromRequest({ headers: { 'accept-language': header } })).toBe('zh-CN');
    },
  );

  it.each(['zh-Hant', 'zh-TW', 'zh-HK', 'zh-MO', 'zh-Hant-TW'])('never reads %s as Simplified Chinese', (header) => {
    expect(authEmailLocaleFromRequest({ headers: { 'accept-language': header } })).toBeUndefined();
  });

  it('refuses a locale we ship no auth row for, rather than naming a missing row', () => {
    for (const tag of ['fr-FR', 'de', 'pt-BR', 'en-GB']) {
      expect(authEmailLocaleFromRequest({ headers: { 'accept-language': tag } })).toBeUndefined();
    }
  });

  it('treats an absent, empty or wildcard header as no preference', () => {
    expect(authEmailLocaleFromRequest(undefined)).toBeUndefined();
    expect(authEmailLocaleFromRequest(null)).toBeUndefined();
    expect(authEmailLocaleFromRequest({})).toBeUndefined();
    expect(authEmailLocaleFromRequest({ headers: {} })).toBeUndefined();
    expect(authEmailLocaleFromRequest({ headers: { 'accept-language': '' } })).toBeUndefined();
    expect(authEmailLocaleFromRequest({ headers: { 'accept-language': '*' } })).toBeUndefined();
  });

  it('never throws when the header bag itself is hostile', () => {
    // A vendor changing the shape it hands a callback must degrade to the
    // deployment default, never fail the send.
    const hostile = { headers: { get() { throw new Error('boom'); } } };
    expect(() => authEmailLocaleFromRequest(hostile)).not.toThrow();
    expect(authEmailLocaleFromRequest(hostile)).toBeUndefined();
  });
});

// ── commit 35e94c96b — the stored rung ─────────────────────────────────────

/**
 * #14788 was ruled option D on 2026-09-03 (maintainer verbatim 「同意」):
 *
 *   `sys_user.locale` when set → the request's `Accept-Language` → the
 *   deployment default.
 *
 * The recorded reasoning: a value the user chose is stronger evidence of
 * intent than the `Accept-Language` the browser just sent. The case that
 * forces the order is the send where the requester is NOT the recipient — an
 * admin-initiated password reset (`admin-import-users.ts` calls
 * `requestPasswordReset`), where the request rung would otherwise stamp the
 * ADMIN's browser language onto the USER's mail.
 *
 * ⚠️ Every rung below is given a DIFFERENT locale, so each assertion names
 * exactly one rung. A pin that set two rungs to the same tag would pass
 * whichever produced the value.
 */
async function driveResetWith(opts: {
  stored?: unknown;
  header?: string;
  deployment?: string;
  engine?: unknown;
}) {
  const reads: any[] = [];
  const dataEngine =
    opts.engine ??
    {
      async findOne(object: string, query: any) {
        reads.push({ object, query });
        return object === 'sys_user' ? { locale: opts.stored } : null;
      },
    };
  const { capturedConfig, sent } = await boot(opts.deployment, { dataEngine } as never);
  const request =
    opts.header === undefined
      ? undefined
      : new Request('http://x/any', { headers: { 'accept-language': opts.header } });
  await capturedConfig.emailAndPassword.sendResetPassword(
    { user: USER, url: 'http://x/reset', token: 't' },
    request,
  );
  await resetSent(sent);
  return { sent, reads };
}

describe('#14762 — sys_user.locale is the top rung of the auth-mail ladder', () => {
  const prevMcpEnv = process.env.OS_MCP_SERVER_ENABLED;
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.OS_MCP_SERVER_ENABLED = 'false';
  });
  afterEach(() => {
    if (prevMcpEnv === undefined) delete process.env.OS_MCP_SERVER_ENABLED;
    else process.env.OS_MCP_SERVER_ENABLED = prevMcpEnv;
  });

  it('the stored column outranks BOTH the request header and the deployment default', async () => {
    // Three rungs, three distinct locales — the pin the card names.
    const { sent } = await driveResetWith({
      stored: 'ja-JP',
      header: 'zh-CN',
      deployment: 'es-ES',
    });
    expect(sent).toHaveLength(1);
    expect(sent[0].locale).toBe('ja-JP');
  });

  it('with no stored column the request rung answers — #14319 intact', async () => {
    const { sent } = await driveResetWith({ stored: null, header: 'zh-CN', deployment: 'es-ES' });
    expect(sent[0].locale).toBe('zh-CN');
  });

  it('with neither stored nor request, the deployment rung answers — #8195 intact', async () => {
    const { sent } = await driveResetWith({ stored: null, deployment: 'es-ES' });
    expect(sent[0].locale).toBe('es-ES');
  });

  it('with nothing at all, NO locale is named and the documented en-US floor applies', async () => {
    const { sent } = await driveResetWith({ stored: null });
    expect(sent[0].locale).toBeUndefined();
    // The ladder's contract is written against an ABSENT key, not an explicit
    // `undefined` — see the #8195 case above.
    expect(Object.prototype.hasOwnProperty.call(sent[0], 'locale')).toBe(false);
  });

  it('reads the column off the recipient row by id, projected, under a system context', async () => {
    // Establishes which rung produced the value above.
    const { reads } = await driveResetWith({ stored: 'ja-JP', header: 'zh-CN' });
    const userRead = reads.find((r) => r.object === 'sys_user');
    expect(userRead, 'no sys_user read happened').toBeTruthy();
    expect(userRead.query.where).toEqual({ id: 'u1' });
    expect(userRead.query.fields).toEqual(['locale']);
    expect(userRead.query.context?.isSystem).toBe(true);
  });

  it('maps a stored catalog language onto the row spelling', async () => {
    // `zh` is a legal BCP-47 tag and a legal value of the column; auth rows
    // are keyed `zh-CN` and matched exactly.
    const { sent } = await driveResetWith({ stored: 'zh', deployment: 'es-ES' });
    expect(sent[0].locale).toBe('zh-CN');
  });

  it('passes a stored tag we ship no row for through, unlike the request rung', async () => {
    // The asymmetry is deliberate: the request rung REQUIRES a hit in
    // AUTH_EMAIL_TEMPLATE_LOCALES because "a per-request header is a weaker
    // claim than a deployment's declaration". A column the user set for
    // themselves is not that weak claim — a tenant overlaying en-GB rows must
    // be able to ask for them.
    const { sent } = await driveResetWith({ stored: 'en-GB', header: 'zh-CN', deployment: 'es-ES' });
    expect(sent[0].locale).toBe('en-GB');
    // Same tag through the request rung is refused, unchanged.
    expect(authEmailLocaleFromRequest({ headers: { 'accept-language': 'en-GB' } })).toBeUndefined();
  });

  it('refuses the stringified-nothing literals a lossy producer leaves at rest', async () => {
    // hotcrm's measured dead-letter shape. `normalizeRecipientLocale` — the
    // messaging seam's normalizer, reused rather than re-written — refuses it.
    for (const junk of ['undefined', 'null', '', '   ', 42, {}]) {
      const { sent } = await driveResetWith({ stored: junk, deployment: 'es-ES' });
      expect(sent[0].locale, `stored ${JSON.stringify(junk)} named a locale`).toBe('es-ES');
    }
  });

  it('a failing recipient read never blocks the mail', async () => {
    const { sent } = await driveResetWith({
      engine: { async findOne() { throw new Error('sys_user unavailable'); } },
      header: 'zh-CN',
      deployment: 'es-ES',
    });
    expect(sent).toHaveLength(1);
    expect(sent[0].locale).toBe('zh-CN');
  });

  it('an auth manager with no data engine keeps exactly the two-rung behaviour', async () => {
    const { capturedConfig, sent } = await boot('es-ES');
    await capturedConfig.emailAndPassword.sendResetPassword(
      { user: USER, url: 'http://x/reset', token: 't' },
      new Request('http://x/any', { headers: { 'accept-language': 'zh-CN' } }),
    );
    await resetSent(sent);
    expect(sent[0].locale).toBe('zh-CN');
  });

  it('the INVITATION send reads the SAME rung, on the address — #14641', async () => {
    // Was a scope fence ("untouched — its rung is #14641's") until #14641
    // landed. The rung is the same one; only the predicate differs, because
    // this callback is handed an address rather than a user row.
    const dataEngine = { async findOne() { return { locale: 'ja-JP' }; } };
    const { capturedConfig, sent } = await boot('es-ES', { dataEngine } as never);
    const org = capturedConfig.plugins.find((p: any) => p.id === 'organization');
    await org._opts.sendInvitationEmail({
      email: 'invitee@example.com',
      invitation: { id: 'inv1', organizationId: 'o1', role: 'member' },
      organization: { name: 'Northwind' },
      inviter: { user: { email: 'dana@example.com', name: 'Dana' } },
    });
    expect(sent[0].template).toBe('auth.invitation');
    expect(sent[0].locale).toBe('ja-JP');
    expect(sent[0].locale).not.toBe('es-ES');
  });
});

// ── #14641 — the invitation send's two branches ────────────────────────────

/**
 * A `sys_user` table keyed by ADDRESS, so the only thing separating the two
 * branches is whether the invitee's address carries a row. One engine object
 * is shared between drives wherever a test needs the branches to be provably
 * the same lookup — otherwise "no row" and "no read" would be indistinguishable
 * from the outside, since both land on the deployment default.
 */
function emailKeyedEngine(rows: Record<string, unknown>) {
  const reads: any[] = [];
  return {
    reads,
    engine: {
      async findOne(object: string, query: any) {
        reads.push({ object, query });
        if (object !== 'sys_user') return null;
        const email = (query?.where ?? {}).email as string;
        return Object.prototype.hasOwnProperty.call(rows, email)
          ? { locale: rows[email] }
          : null;
      },
    },
  };
}

async function driveInvitation(opts: {
  engine: unknown;
  deployment?: string;
  invitee?: string;
  /** The INVITER's browser language — better-auth hands this callback its request. */
  header?: string;
}) {
  const { capturedConfig, sent } = await boot(opts.deployment, {
    dataEngine: opts.engine,
  } as never);
  const org = capturedConfig.plugins.find((p: any) => p.id === 'organization');
  await org._opts.sendInvitationEmail(
    {
      email: opts.invitee ?? 'invitee@example.com',
      invitation: { id: 'inv1', organizationId: 'o1', role: 'member' },
      organization: { name: 'Northwind' },
      inviter: { user: { email: 'dana@example.com', name: 'Dana' } },
    },
    opts.header === undefined
      ? undefined
      : new Request('http://x/invite', { headers: { 'accept-language': opts.header } }),
  );
  return sent;
}

describe("#14641 — an invitation reads the INVITEE's own sys_user.locale", () => {
  const prevMcpEnv = process.env.OS_MCP_SERVER_ENABLED;
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.OS_MCP_SERVER_ENABLED = 'false';
  });
  afterEach(() => {
    if (prevMcpEnv === undefined) delete process.env.OS_MCP_SERVER_ENABLED;
    else process.env.OS_MCP_SERVER_ENABLED = prevMcpEnv;
  });

  it('BRANCH 1 — an address that already has a row is written in THAT locale', async () => {
    const { engine } = emailKeyedEngine({ 'invitee@example.com': 'zh-CN' });
    const sent = await driveInvitation({ engine, deployment: 'en-US' });
    expect(sent[0].template).toBe('auth.invitation');
    expect(sent[0].locale).toBe('zh-CN');
    // The direction that makes the pin real: the deployment's own tag is NOT
    // what went out.
    expect(sent[0].locale).not.toBe('en-US');
  });

  it('and the reverse — an en-US invitee on a zh-CN deployment gets English', async () => {
    // Swapping the two tags is what rules out a pin that would pass because
    // one of them always wins.
    const { engine } = emailKeyedEngine({ 'invitee@example.com': 'en-US' });
    const sent = await driveInvitation({ engine, deployment: 'zh-CN' });
    expect(sent[0].locale).toBe('en-US');
    expect(sent[0].locale).not.toBe('zh-CN');
  });

  it('BRANCH 2 — a genuinely new invitee, no row, still takes the deployment default', async () => {
    // ⚠️ Positive control for the zero, and the reason ONE engine drives both
    // sends: the same table, the same predicate and the same deployment answer
    // zh-CN for an address that carries a row and en-US for one that does not.
    // That is what separates "the read ran and found nothing" from "the read
    // never ran" / "this engine answers nothing" — both of which would also
    // land on the deployment default and look identical from the payload.
    const { engine, reads } = emailKeyedEngine({ 'known@example.com': 'zh-CN' });

    const known = await driveInvitation({ engine, deployment: 'en-US', invitee: 'known@example.com' });
    expect(known[0].locale).toBe('zh-CN');

    const newcomer = await driveInvitation({ engine, deployment: 'en-US', invitee: 'newcomer@example.com' });
    expect(newcomer[0].locale).toBe('en-US');
    expect(newcomer[0].locale).not.toBe('zh-CN');

    // ...and the newcomer's read really was attempted, on their address.
    const userReads = reads.filter((r) => r.object === 'sys_user');
    expect(userReads.map((r) => r.query.where)).toEqual([
      { email: 'known@example.com' },
      { email: 'newcomer@example.com' },
    ]);
  });

  it("reads the column off the INVITEE's address — never the inviter's", async () => {
    // Establishes WHICH rung produced the value, and on WHOSE identity. The
    // inviter has a row too, carrying a different language; it must not be
    // reached at all.
    const { engine, reads } = emailKeyedEngine({
      'invitee@example.com': 'zh-CN',
      'dana@example.com': 'ja-JP',
    });
    const sent = await driveInvitation({ engine, deployment: 'en-US' });
    expect(sent[0].locale).toBe('zh-CN');
    expect(sent[0].locale).not.toBe('ja-JP');

    const userReads = reads.filter((r) => r.object === 'sys_user');
    expect(userReads).toHaveLength(1);
    expect(userReads[0].query.where).toEqual({ email: 'invitee@example.com' });
    expect(userReads[0].query.fields).toEqual(['locale']);
    expect(userReads[0].query.context?.isSystem).toBe(true);
  });

  it("⛔ the INVITER's Accept-Language still loses — with the top rung now wired", async () => {
    // The #14319 abstention, re-pinned in its stronger form: this send reads a
    // recipient rung now, so "no request argument" is no longer trivially true
    // of the whole callback. An English-speaking admin must still not force
    // English onto a Chinese workspace's new hire.
    const { engine } = emailKeyedEngine({});
    const sent = await driveInvitation({ engine, deployment: 'zh-CN', header: 'en-US' });
    expect(sent[0].locale).toBe('zh-CN');
    expect(sent[0].locale).not.toBe('en-US');
  });

  it("...and does not win over the invitee's stored column either", async () => {
    const { engine } = emailKeyedEngine({ 'invitee@example.com': 'ja-JP' });
    const sent = await driveInvitation({ engine, deployment: 'zh-CN', header: 'en-US' });
    expect(sent[0].locale).toBe('ja-JP');
    expect(sent[0].locale).not.toBe('en-US');
  });

  it('refuses the stringified-nothing literals a lossy producer leaves at rest', async () => {
    for (const junk of ['undefined', 'null', '', '   ', 42, {}]) {
      const { engine } = emailKeyedEngine({ 'invitee@example.com': junk });
      const sent = await driveInvitation({ engine, deployment: 'en-US' });
      expect(sent[0].locale, `stored ${JSON.stringify(junk)} named a locale`).toBe('en-US');
    }
  });

  it('a failing recipient read never blocks the invitation', async () => {
    const engine = { async findOne() { throw new Error('sys_user unavailable'); } };
    const sent = await driveInvitation({ engine, deployment: 'en-US' });
    expect(sent).toHaveLength(1);
    expect(sent[0].template).toBe('auth.invitation');
    expect(sent[0].locale).toBe('en-US');
  });

  it('with no data engine at all, the deployment rung answers exactly as before', async () => {
    const { capturedConfig, sent } = await boot('en-US');
    const org = capturedConfig.plugins.find((p: any) => p.id === 'organization');
    await org._opts.sendInvitationEmail({
      email: 'invitee@example.com',
      invitation: { id: 'inv1', organizationId: 'o1', role: 'member' },
      organization: { name: 'Northwind' },
      inviter: { user: { email: 'dana@example.com', name: 'Dana' } },
    });
    expect(sent[0].locale).toBe('en-US');
  });

  it('with neither a row nor a deployment default, NO locale is named at all', async () => {
    // The ladder's contract is written against an ABSENT key.
    const { engine } = emailKeyedEngine({});
    const sent = await driveInvitation({ engine });
    expect(sent[0].locale).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(sent[0], 'locale')).toBe(false);
  });

  it('does not disturb the rest of the invitation payload', async () => {
    const { engine } = emailKeyedEngine({ 'invitee@example.com': 'zh-CN' });
    const sent = await driveInvitation({ engine, deployment: 'en-US' });
    expect(sent[0].to).toBe('invitee@example.com');
    expect(sent[0].relatedObject).toBe('sys_invitation');
    expect(sent[0].relatedId).toBe('inv1');
    expect(sent[0].organizationId).toBe('o1');
    expect(sent[0].data.organization.name).toBe('Northwind');
    // #24154 — the role travels as its option LABEL; with no i18n service
    // wired here, the authored one (`invitation-role-label.test.ts` owns it).
    expect(sent[0].data.role).toBe('Member');
  });

  it('a placeholder address is still refused BEFORE any recipient read', async () => {
    // #2766 V1.5 ordering, re-pinned now that a read sits on this path: the
    // refusal must not be preceded by a lookup for an address that is not a
    // real recipient.
    const { engine, reads } = emailKeyedEngine({});
    const { capturedConfig } = await boot('en-US', { dataEngine: engine } as never);
    const org = capturedConfig.plugins.find((p: any) => p.id === 'organization');
    await expect(
      org._opts.sendInvitationEmail({
        email: 'u-abcdefghijklmnopqrst@placeholder.invalid',
        invitation: { id: 'inv1', organizationId: 'o1', role: 'member' },
        organization: { name: 'Northwind' },
        inviter: { user: { email: 'dana@example.com', name: 'Dana' } },
      }),
    ).rejects.toThrow(/placeholder address/);
    expect(reads.filter((r) => r.object === 'sys_user')).toHaveLength(0);
  });
});

// ── #15106 — the magic-link send reaches the same top rung ─────────────────

/**
 * The last of the five sends to read the recipient's own `sys_user.locale`.
 *
 * ⚠️ POPULATION of the class claim these blocks close, stated rather than
 * implied: the auth mail surface is the five `sendTemplate` call sites in
 * `auth-manager.ts`, `auth-manager-auth-instance.ts` (the body of
 * `createAuthInstance`), `auth-manager-organization-plugin.ts` (the body of
 * the organization plugin's factory), `auth-manager-plugin-list.ts` (the body
 * of `buildPluginList`) and `auth-manager-email-sms-delivery.ts`
 * (the body of the change-email notice) — `IEmailService` declares exactly two delivering
 * members (`send`, `sendTemplate`), plugin-auth's only `.send(` calls are the
 * SMS service's, and no other file under `plugin-auth/src` calls either.
 * Those five are the same five `driveAllFive` above drives and `TEMPLATES`
 * names.
 * Before this change four of them read the column and `sendMagicLink` did not;
 * `the whole surface reads it` is pinned below by driving all five against one
 * recipient-keyed engine, not by asserting it about this send alone.
 *
 * Two branches, because a magic link is BOTH a sign-in for an existing account
 * and a sign-up for a new address (re-measured 2026-10-21 for #25096 on
 * better-auth 1.7.12, unchanged since 1.7.2: the `/sign-in/magic-link` handler
 * takes `email` straight off the body, stores a verification value and calls
 * `sendMagicLink` — no user lookup on that path at all — while
 * `/magic-link/verify` reads `findUserByEmail` and, finding nobody, calls
 * `createUser` unless `disableSignUp`). Branch 2 is therefore a real state
 * here, not a theoretical one.
 *
 * ⛔ The request rung is kept, not replaced. Ruling D (#14788, 2026-09-03,
 * maintainer verbatim 「同意」) reads `sys_user.locale` when set → the
 * request's `Accept-Language` → the deployment default; a magic link is
 * requested by its own recipient, so its `ctx` header is the recipient's and
 * stays the legitimate SECOND rung. The pins below assert both directions:
 * the column outranks the header, and the header still answers with no column.
 */
function recipientKeyedEngine(rows: { byId?: Record<string, unknown>; byEmail?: Record<string, unknown> }) {
  const reads: any[] = [];
  const has = (o: Record<string, unknown> | undefined, k: unknown) =>
    typeof k === 'string' && !!o && Object.prototype.hasOwnProperty.call(o, k);
  return {
    reads,
    engine: {
      async findOne(object: string, query: any) {
        reads.push({ object, query });
        if (object !== 'sys_user') return null;
        const where = (query?.where ?? {}) as Record<string, unknown>;
        if (has(rows.byId, where.id)) return { locale: rows.byId![where.id as string] };
        if (has(rows.byEmail, where.email)) return { locale: rows.byEmail![where.email as string] };
        return null;
      },
    },
  };
}

async function driveMagicLink(opts: {
  engine?: unknown;
  deployment?: string;
  recipient?: string;
  /** The RECIPIENT's own browser language — magic link is requested by them. */
  header?: string;
}) {
  const { capturedConfig, sent } = await boot(
    opts.deployment,
    opts.engine === undefined ? {} : ({ dataEngine: opts.engine } as never),
  );
  const magic = capturedConfig.plugins.find((p: any) => p.id === 'magic-link');
  await magic._opts.sendMagicLink(
    { email: opts.recipient ?? 'ada@example.com', url: 'http://x/magic', token: 't' },
    opts.header === undefined
      ? undefined
      : { request: new Request('http://x/magic', { headers: { 'accept-language': opts.header } }) },
  );
  return sent;
}

describe("#15106 — the magic link reads the recipient's own sys_user.locale", () => {
  const prevMcpEnv = process.env.OS_MCP_SERVER_ENABLED;
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.OS_MCP_SERVER_ENABLED = 'false';
  });
  afterEach(() => {
    if (prevMcpEnv === undefined) delete process.env.OS_MCP_SERVER_ENABLED;
    else process.env.OS_MCP_SERVER_ENABLED = prevMcpEnv;
  });

  it('the stored column outranks BOTH the request header and the deployment default', async () => {
    // Three rungs, three distinct tags — each assertion names exactly one.
    const { engine } = recipientKeyedEngine({ byEmail: { 'ada@example.com': 'ja-JP' } });
    const sent = await driveMagicLink({ engine, header: 'zh-CN', deployment: 'es-ES' });
    expect(sent).toHaveLength(1);
    expect(sent[0].template).toBe('auth.magic_link');
    expect(sent[0].locale).toBe('ja-JP');
    expect(sent[0].locale).not.toBe('zh-CN');
    expect(sent[0].locale).not.toBe('es-ES');
  });

  it('and the reverse — swapping the tags swaps nothing but the answer', async () => {
    // Rules out a pin that passes because one particular tag always wins.
    const { engine } = recipientKeyedEngine({ byEmail: { 'ada@example.com': 'zh-CN' } });
    const sent = await driveMagicLink({ engine, header: 'ja-JP', deployment: 'es-ES' });
    expect(sent[0].locale).toBe('zh-CN');
    expect(sent[0].locale).not.toBe('ja-JP');
  });

  it('BRANCH 2 — an address with no row still takes the request rung, #14319 intact', async () => {
    // ⚠️ Positive control for the zero, driven through ONE engine: the same
    // table and the same predicate answer ja-JP for an address that carries a
    // row and fall through for one that does not. Without it, "the read ran
    // and found nothing" is indistinguishable from "the read never ran".
    const { engine, reads } = recipientKeyedEngine({ byEmail: { 'known@example.com': 'ja-JP' } });

    const known = await driveMagicLink({ engine, recipient: 'known@example.com', header: 'zh-CN', deployment: 'es-ES' });
    expect(known[0].locale).toBe('ja-JP');

    const newcomer = await driveMagicLink({ engine, recipient: 'newcomer@example.com', header: 'zh-CN', deployment: 'es-ES' });
    expect(newcomer[0].locale).toBe('zh-CN');
    expect(newcomer[0].locale).not.toBe('ja-JP');

    // ...and the newcomer's read really was attempted, on their address.
    const userReads = reads.filter((r) => r.object === 'sys_user');
    expect(userReads.map((r) => r.query.where)).toEqual([
      { email: 'known@example.com' },
      { email: 'newcomer@example.com' },
    ]);
  });

  it('with neither a row nor a request, the deployment rung answers — #8195 intact', async () => {
    const { engine } = recipientKeyedEngine({});
    const sent = await driveMagicLink({ engine, deployment: 'es-ES' });
    expect(sent[0].locale).toBe('es-ES');
  });

  it('with nothing at all, NO locale is named and the documented en-US floor applies', async () => {
    // The ladder's contract is written against an ABSENT key, not an explicit
    // `undefined` — the same shape the other four sends are pinned on.
    const { engine } = recipientKeyedEngine({});
    const sent = await driveMagicLink({ engine });
    expect(sent[0].locale).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(sent[0], 'locale')).toBe(false);
  });

  it("reads the column off the recipient's ADDRESS, projected, under a system context", async () => {
    // Establishes WHICH rung produced the value and on WHAT predicate: this
    // callback is handed no user row, so an id-keyed read would be a bug.
    const { engine, reads } = recipientKeyedEngine({ byEmail: { 'ada@example.com': 'ja-JP' } });
    const sent = await driveMagicLink({ engine, header: 'zh-CN' });
    expect(sent[0].locale).toBe('ja-JP');
    const userReads = reads.filter((r) => r.object === 'sys_user');
    expect(userReads).toHaveLength(1);
    expect(userReads[0].query.where).toEqual({ email: 'ada@example.com' });
    expect(userReads[0].query.fields).toEqual(['locale']);
    expect(userReads[0].query.context?.isSystem).toBe(true);
  });

  it('matches the address better-auth itself will resolve the link with — lowercased', async () => {
    // ⚠️ Measured against better-auth 1.7.12 (2026-10-21, #25096), not
    // assumed, and unchanged since the 1.7.2 reading:
    // `signInMagicLinkBodySchema` declares `email: z.email()` with no case
    // transform, so a typed `Ada@Example.com` arrives here verbatim, while
    // `internalAdapter.findUserByEmail` — what `/magic-link/verify` resolves
    // this very link with — matches on `email.toLowerCase()`. The column must
    // be read for the row the link will sign into.
    const { engine, reads } = recipientKeyedEngine({ byEmail: { 'ada@example.com': 'ja-JP' } });
    const sent = await driveMagicLink({ engine, recipient: 'Ada@Example.com', deployment: 'es-ES' });
    const userReads = reads.filter((r) => r.object === 'sys_user');
    expect(userReads, 'no sys_user read happened at all').toHaveLength(1);
    expect(userReads[0].query.where).toEqual({ email: 'ada@example.com' });
    expect(sent[0].locale).toBe('ja-JP');
    // ...and the address the mail is actually sent to is untouched.
    expect(sent[0].to).toBe('Ada@Example.com');
  });

  it('refuses the stringified-nothing literals a lossy producer leaves at rest', async () => {
    for (const junk of ['undefined', 'null', '', '   ', 42, {}]) {
      const { engine } = recipientKeyedEngine({ byEmail: { 'ada@example.com': junk } });
      const sent = await driveMagicLink({ engine, deployment: 'es-ES' });
      expect(sent[0].locale, `stored ${JSON.stringify(junk)} named a locale`).toBe('es-ES');
    }
  });

  it('a failing recipient read never blocks the magic link', async () => {
    // A magic link IS the credential — a locale lookup must never be why one
    // fails to arrive.
    const sent = await driveMagicLink({
      engine: { async findOne() { throw new Error('sys_user unavailable'); } },
      header: 'zh-CN',
      deployment: 'es-ES',
    });
    expect(sent).toHaveLength(1);
    expect(sent[0].template).toBe('auth.magic_link');
    expect(sent[0].locale).toBe('zh-CN');
  });

  it('with no data engine at all, the two-rung #14319 behaviour is exactly intact', async () => {
    const sent = await driveMagicLink({ header: 'zh-CN', deployment: 'es-ES' });
    expect(sent[0].locale).toBe('zh-CN');
  });

  it('does not disturb the rest of the magic-link payload', async () => {
    const { engine } = recipientKeyedEngine({ byEmail: { 'ada@example.com': 'ja-JP' } });
    const sent = await driveMagicLink({ engine, deployment: 'es-ES' });
    expect(sent[0].to).toBe('ada@example.com');
    expect(sent[0].data.magicLinkUrl).toBe('http://x/magic');
    expect(sent[0].data.token).toBe('t');
    expect(sent[0].data.expiresInMinutes).toBe(5);
  });

  it('the mail states the lifetime the mount gives the link, from one source', async () => {
    // The copy reads "expires in N minutes"; the link lives the mount's
    // `expiresIn` seconds. Both must be the same number, and the mount must
    // state it rather than lean on the vendor default (300 s today), which a
    // dependency bump could move under the mail.
    const { capturedConfig } = await boot('es-ES');
    const magic = capturedConfig.plugins.find((p: any) => p.id === 'magic-link');
    expect(magic._opts.expiresIn).toBe(300);
    const sent = await driveMagicLink({ deployment: 'es-ES' });
    expect(sent[0].data.expiresInMinutes * 60).toBe(magic._opts.expiresIn);
  });

  it('a placeholder address is still refused BEFORE any recipient read', async () => {
    // #2766 V1.5 ordering, re-pinned now that a read sits on this path too.
    const { engine, reads } = recipientKeyedEngine({});
    const { capturedConfig } = await boot('es-ES', { dataEngine: engine } as never);
    const magic = capturedConfig.plugins.find((p: any) => p.id === 'magic-link');
    await expect(
      magic._opts.sendMagicLink({
        email: 'u-abcdefghijklmnopqrst@placeholder.invalid',
        url: 'http://x/magic',
        token: 't',
      }),
    ).rejects.toThrow(/placeholder address/);
    expect(reads.filter((r) => r.object === 'sys_user')).toHaveLength(0);
  });

  it('no recipient read happens at all when no transport is wired', async () => {
    // The no-email-service branch returns before the lookup: an unwired
    // deployment must not pay for a query whose answer it cannot use.
    const { engine, reads } = recipientKeyedEngine({ byEmail: { 'ada@example.com': 'ja-JP' } });
    const { betterAuth } = await import('better-auth');
    let capturedConfig: any;
    (betterAuth as any).mockImplementation((config: any) => {
      capturedConfig = config;
      return { handler: vi.fn(), api: {}, $context: Promise.resolve({ internalAdapter: memoryVerificationStore() }) };
    });
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const manager = new AuthManager({
      secret: 'test-secret-at-least-32-chars-long',
      baseUrl: 'http://localhost:3000',
      emailAndPassword: { enabled: true },
      plugins: { magicLink: true },
      dataEngine: engine,
    } as never);
    await manager.getAuthInstance();
    const magic = capturedConfig.plugins.find((p: any) => p.id === 'magic-link');
    await magic._opts.sendMagicLink({ email: 'ada@example.com', url: 'http://x/magic', token: 't' });
    warnSpy.mockRestore();
    expect(reads.filter((r) => r.object === 'sys_user')).toHaveLength(0);
  });
});

describe('#15106 — the CLASS claim: all five auth sends read the recipient column', () => {
  const prevMcpEnv = process.env.OS_MCP_SERVER_ENABLED;
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.OS_MCP_SERVER_ENABLED = 'false';
  });
  afterEach(() => {
    if (prevMcpEnv === undefined) delete process.env.OS_MCP_SERVER_ENABLED;
    else process.env.OS_MCP_SERVER_ENABLED = prevMcpEnv;
  });

  it('every one of the five sends is written in the stored language of its own recipient', async () => {
    // ⚠️ POPULATION: the five `sendTemplate` sites in `auth-manager.ts`,
    // `auth-manager-auth-instance.ts`, `auth-manager-organization-plugin.ts`,
    // `auth-manager-plugin-list.ts` and `auth-manager-email-sms-delivery.ts` — the
    // same five `driveAllFive` drives and `TEMPLATES` names, and the whole of
    // plugin-auth's mail surface (see this section's header). This is the pin
    // that closes the class; the per-send pins above only cover one member.
    //
    // The tags are chosen so no send can borrow another's answer: the three
    // id-keyed sends read `ja-JP`, the invitation reads `zh-CN` off the
    // invitee's address, and the magic link reads `en-GB` off ITS recipient's
    // address — a different tag from the SAME person's id-keyed row, which is
    // what proves the magic link reads by address rather than by id.
    const { engine } = recipientKeyedEngine({
      byId: { u1: 'ja-JP' },
      byEmail: { 'invitee@example.com': 'zh-CN', 'ada@example.com': 'en-GB' },
    });
    const sent = await driveAllFive('es-ES', { dataEngine: engine } as never);

    expect(sent.map((s: any) => s.template)).toEqual([...TEMPLATES]);
    expect(sent.map((s: any) => s.locale)).toEqual([
      'ja-JP', // auth.password_reset        — id u1
      'ja-JP', // auth.verify_email          — id u1
      'zh-CN', // auth.invitation            — invitee@example.com
      'en-GB', // auth.magic_link            — ada@example.com (by ADDRESS)
      'ja-JP', // auth.email_change_notice   — id u1
    ]);
    // The direction that makes it real: not one of the five fell through to
    // the deployment default.
    expect(sent.some((s: any) => s.locale === 'es-ES')).toBe(false);
  });

  it('...and with an empty table every one of the five falls back, none stuck', async () => {
    // The negative half of the same population: the class claim is about the
    // rung being WIRED at all five sites, so the fallback must also be five.
    const { engine } = recipientKeyedEngine({});
    const sent = await driveAllFive('es-ES', { dataEngine: engine } as never);
    expect(sent.map((s: any) => s.template)).toEqual([...TEMPLATES]);
    expect(sent.map((s: any) => s.locale)).toEqual(['es-ES', 'es-ES', 'es-ES', 'es-ES', 'es-ES']);
  });
});
