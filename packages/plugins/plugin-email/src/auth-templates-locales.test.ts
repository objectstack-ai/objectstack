// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #8195 — every built-in auth template, in every supported locale.
 *
 * Before this, `auth.email_change_notice` was the only auth template with
 * non-`en-US` rows (#8019) and nothing named a locale on the way out, so a
 * zh-CN deployment received English credential mail. Localizing the *resolution*
 * without localizing the *templates* was measured to be worse than the English
 * status quo: the ladder in `email-service.ts` falls back to the **en-US row
 * body** on a miss while still handing the caller's locale to the render
 * filters, i.e. English prose carrying zh-CN dates and numbers inside one
 * message. Both halves land together; this file owns the template half.
 *
 * ⚠️ Every expectation below is an **independent literal**. Deriving the
 * expected subject or body from the same constants the templates are built from
 * would make this file agree with any edit — including deleting three locales,
 * or pasting the English body under a zh-CN tag. The literals are the point.
 */

import { describe, it, expect } from 'vitest';
import { EmailTemplateDefinitionSchema } from '@objectstack/spec/system';
import { EmailService, type EmailTemplateRow, type TemplateLoader } from './email-service.js';
import { BUILTIN_AUTH_TEMPLATES } from './templates/auth-templates.js';
import type {
  IEmailTransport,
  NormalizedEmailMessage,
  TransportSendResult,
} from '@objectstack/spec/contracts';

/** The four locales this platform supports, spelled out — not imported. */
const SUPPORTED_LOCALES = ['en-US', 'zh-CN', 'ja-JP', 'es-ES'] as const;
type Locale = (typeof SUPPORTED_LOCALES)[number];

/**
 * The five templates this card localizes. `auth.email_change_notice` already
 * shipped four locales with #8019 and is covered by its own file.
 */
const NEWLY_LOCALIZED = [
  'auth.password_reset',
  'auth.verify_email',
  'auth.magic_link',
  'auth.invitation',
  'auth.two_factor_otp',
] as const;
type TemplateName = (typeof NEWLY_LOCALIZED)[number];

// ── harness: the real EmailService over the real built-in templates ────────

class CaptureTransport implements IEmailTransport {
  public sent: NormalizedEmailMessage[] = [];
  async send(message: NormalizedEmailMessage): Promise<TransportSendResult> {
    this.sent.push(message);
    return { messageId: `msg-${this.sent.length}` };
  }
}

/**
 * A loader over exactly what `EmailServicePlugin` registers, matching `(name,
 * locale)` exactly and with no fallback of its own — so the fallback observed
 * in these tests is the SERVICE's ladder, which is the thing under test.
 */
const seededLoader: TemplateLoader = {
  async load(name: string, locale?: string): Promise<EmailTemplateRow | null> {
    const hit = BUILTIN_AUTH_TEMPLATES.find(
      (t) => t.name === name && (locale === undefined || t.locale === locale),
    );
    if (!hit) return null;
    return {
      name: hit.name,
      locale: hit.locale ?? 'en-US',
      subject: hit.subject,
      body_html: hit.bodyHtml ?? '',
      body_text: hit.bodyText ?? null,
      active: hit.active !== false,
      variables_json: JSON.stringify(hit.variables ?? []),
    };
  },
};

/** Render one template in one locale through the real send path. */
async function render(template: TemplateName, locale: Locale | undefined) {
  const transport = new CaptureTransport();
  const svc = new EmailService({
    transport,
    defaultFrom: { address: 'no-reply@acme.test' },
    templateLoader: seededLoader,
  });
  await svc.sendTemplate({
    template,
    to: 'recipient@acme.test',
    ...(locale ? { locale } : {}),
    data: DATA[template],
  });
  const sent = transport.sent[0];
  expect(sent, `${template} @ ${locale ?? '(none)'} was never handed to the transport`).toBeDefined();
  return {
    subject: sent!.subject ?? '',
    // Subject + both bodies: everything a recipient can actually read.
    prose: [sent!.subject ?? '', sent!.html ?? '', sent!.text ?? ''].join('\n'),
  };
}

/** Required variables per template, so every render reaches the transport. */
const DATA: Record<TemplateName, Record<string, unknown>> = {
  'auth.password_reset': {
    user: { name: 'Ada', email: 'ada@acme.test', id: 'u1' },
    resetUrl: 'https://acme.test/reset?t=TOKEN123',
    expiresInMinutes: 60,
    appName: 'Acme',
  },
  'auth.verify_email': {
    user: { name: 'Ada', email: 'ada@acme.test', id: 'u1' },
    verificationUrl: 'https://acme.test/verify?t=TOKEN123',
    verificationCode: '305417',
    expiresInMinutes: 60,
    appName: 'Acme',
  },
  'auth.magic_link': {
    magicLinkUrl: 'https://acme.test/magic?t=TOKEN123',
    expiresInMinutes: 10,
    appName: 'Acme',
  },
  'auth.invitation': {
    inviter: { name: 'Dana', email: 'dana@acme.test' },
    organization: { name: 'Northwind' },
    role: 'admin',
    acceptUrl: 'https://acme.test/accept/INV1',
    appName: 'Acme',
    expiresAt: '2031-03-04T05:06:07.000Z',
  },
  'auth.two_factor_otp': {
    otp: '482915',
    expiresInMinutes: 5,
    appName: 'Acme',
  },
};

/**
 * The rendered subject of every (template, locale) pair, written out by hand.
 * `{{appName}}` is filled with `Acme` and the invitation's holes with
 * `Dana` / `Northwind` per {@link DATA}.
 */
const EXPECTED_SUBJECT: Record<TemplateName, Record<Locale, string>> = {
  'auth.password_reset': {
    'en-US': 'Reset your Acme password',
    'zh-CN': '重置您的 Acme 密码',
    'ja-JP': 'Acme のパスワードを再設定してください',
    'es-ES': 'Restablece tu contraseña de Acme',
  },
  'auth.verify_email': {
    'en-US': 'Verify your Acme email address',
    'zh-CN': '验证您的 Acme 邮箱地址',
    'ja-JP': 'Acme のメールアドレスを確認してください',
    'es-ES': 'Verifica tu dirección de correo de Acme',
  },
  'auth.magic_link': {
    'en-US': 'Your Acme sign-in link',
    'zh-CN': '您的 Acme 登录链接',
    'ja-JP': 'Acme のサインインリンク',
    'es-ES': 'Tu enlace de acceso a Acme',
  },
  'auth.invitation': {
    'en-US': 'Dana invited you to Northwind',
    'zh-CN': 'Dana 邀请您加入 Northwind',
    'ja-JP': 'Dana さんが Northwind に招待しています',
    'es-ES': 'Dana te ha invitado a Northwind',
  },
  'auth.two_factor_otp': {
    'en-US': 'Your Acme verification code',
    'zh-CN': '您的 Acme 验证码',
    'ja-JP': 'Acme の確認コード',
    'es-ES': 'Tu código de verificación de Acme',
  },
};

/** A distinctive body phrase per pair — the prose, not just the subject line. */
const EXPECTED_BODY_PHRASE: Record<TemplateName, Record<Locale, string>> = {
  'auth.password_reset': {
    'en-US': 'We received a request to reset the password',
    'zh-CN': '我们收到了重置',
    'ja-JP': 'パスワードを再設定するリクエストを受け付けました',
    'es-ES': 'Hemos recibido una solicitud para restablecer la contraseña',
  },
  'auth.verify_email': {
    'en-US': 'Thanks for signing up for Acme',
    'zh-CN': '感谢您注册 Acme',
    'ja-JP': 'ご登録いただきありがとうございます',
    'es-ES': 'Gracias por registrarte en Acme',
  },
  'auth.magic_link': {
    'en-US': 'may only be used once',
    'zh-CN': '只能使用一次',
    'ja-JP': '一度しか使用できません',
    'es-ES': 'solo puede usarse una vez',
  },
  'auth.invitation': {
    'en-US': 'has invited you to join',
    'zh-CN': '邀请您以',
    'ja-JP': '参加するようあなたを招待しました',
    'es-ES': 'te ha invitado a unirte a',
  },
  'auth.two_factor_otp': {
    'en-US': 'Use this code to complete sign-in',
    'zh-CN': '请使用以下验证码完成登录',
    'ja-JP': 'サインインを完了してください',
    'es-ES': 'Usa este código para completar el inicio de sesión',
  },
};

/**
 * The boilerplate footer, per locale. It gets its own pin because it is the
 * likeliest half of a message to be left in English by accident — `wrap()`
 * supplies the English one by DEFAULT, so a localized row that simply forgets
 * to pass a footer still renders, still passes a subject assertion, and still
 * ships English prose to a zh-CN reader.
 */
const EXPECTED_FOOTER: Record<Locale, string> = {
  'en-US': 'you can safely ignore this message',
  'zh-CN': '可以放心忽略本邮件',
  'ja-JP': '本メールを破棄していただいて問題ありません',
  'es-ES': 'puedes ignorar este mensaje con tranquilidad',
};

/** The credential/link hole each template must still carry after translation. */
const REQUIRED_HOLE: Record<TemplateName, string> = {
  'auth.password_reset': 'https://acme.test/reset?t=TOKEN123',
  'auth.verify_email': 'https://acme.test/verify?t=TOKEN123',
  'auth.magic_link': 'https://acme.test/magic?t=TOKEN123',
  'auth.invitation': 'https://acme.test/accept/INV1',
  'auth.two_factor_otp': '482915',
};

// ── the authoring half: rows exist, are valid, and are SEEDED ──────────────

describe('#8195 — the five remaining auth templates ship in all four locales', () => {
  it.each(NEWLY_LOCALIZED)('%s has exactly one row per supported locale', (name) => {
    const rows = BUILTIN_AUTH_TEMPLATES.filter((t) => t.name === name);
    // Seeded, not merely exported: `EmailServicePlugin` upserts exactly this
    // list, so a row missing here is unreachable however it is declared.
    expect(rows.map((t) => t.locale).sort()).toEqual([...SUPPORTED_LOCALES].sort());
  });

  it('every registered auth template is a valid EmailTemplateDefinition', () => {
    for (const t of BUILTIN_AUTH_TEMPLATES) {
      const parsed = EmailTemplateDefinitionSchema.safeParse(t);
      expect(parsed.success, `${t.name} @ ${t.locale}: ${parsed.error?.message}`).toBe(true);
    }
  });

  it('adds exactly 15 rows and leaves the #8019 notice at its four', () => {
    // 5 newly-localized templates x 3 new locales. Stated as a number so that
    // silently dropping a locale fails here rather than passing quietly.
    const newly = BUILTIN_AUTH_TEMPLATES.filter(
      (t) => (NEWLY_LOCALIZED as readonly string[]).includes(t.name) && t.locale !== 'en-US',
    );
    expect(newly).toHaveLength(15);
    expect(
      BUILTIN_AUTH_TEMPLATES.filter((t) => t.name === 'auth.email_change_notice'),
    ).toHaveLength(4);
  });
});

// ── the rendered half: what a recipient actually reads ─────────────────────

describe('#8195 — per-locale rendered text', () => {
  for (const name of NEWLY_LOCALIZED) {
    for (const locale of SUPPORTED_LOCALES) {
      it(`${name} @ ${locale} renders its own subject, prose and footer`, async () => {
        const { subject, prose } = await render(name, locale);
        expect(subject).toBe(EXPECTED_SUBJECT[name][locale]);
        expect(prose).toContain(EXPECTED_BODY_PHRASE[name][locale]);
        expect(prose).toContain(EXPECTED_FOOTER[locale]);
        // A translation that dropped the link/code would still read fluently
        // and be completely useless.
        expect(prose).toContain(REQUIRED_HOLE[name]);
      });
    }
  }
});

describe('the verification mail carries the 6-digit code beside the link', () => {
  for (const locale of SUPPORTED_LOCALES) {
    it(`auth.verify_email @ ${locale} renders the code in both bodies`, async () => {
      const transport = new CaptureTransport();
      const svc = new EmailService({ transport, defaultFrom: { address: 'no-reply@acme.test' }, templateLoader: seededLoader });
      await svc.sendTemplate({ template: 'auth.verify_email', to: 'recipient@acme.test', locale, data: DATA['auth.verify_email'] });
      const sent = transport.sent[0]!;
      expect(sent.html).toContain('305417');
      expect(sent.text).toContain('305417');
      expect(sent.text).toContain('https://acme.test/verify?t=TOKEN123');
    });
  }
});

// ── the negative half: the mixed-language artefact must be absent ──────────

describe('#8195 — a zh-CN send renders NO en-US text', () => {
  for (const name of NEWLY_LOCALIZED) {
    it(`${name} @ zh-CN carries none of the en-US subject or footer`, async () => {
      const { subject, prose } = await render(name, 'zh-CN');
      // The exact failure this card exists to prevent: an en-US body reaching a
      // zh-CN reader because the row was missing and the ladder fell back.
      expect(subject).not.toContain(EXPECTED_SUBJECT[name]['en-US']);
      expect(prose).not.toContain(EXPECTED_SUBJECT[name]['en-US']);
      expect(prose).not.toContain(EXPECTED_BODY_PHRASE[name]['en-US']);
      expect(prose).not.toContain(EXPECTED_FOOTER['en-US']);
    });
  }

  it('and the same holds for ja-JP and es-ES', async () => {
    for (const name of NEWLY_LOCALIZED) {
      for (const locale of ['ja-JP', 'es-ES'] as const) {
        const { prose } = await render(name, locale);
        expect(prose, `${name} @ ${locale}`).not.toContain(EXPECTED_SUBJECT[name]['en-US']);
        expect(prose, `${name} @ ${locale}`).not.toContain(EXPECTED_FOOTER['en-US']);
      }
    }
  });

  it('a send naming NO locale still resolves en-US — the documented default', async () => {
    // The other direction: this card must not change what an unconfigured
    // deployment receives.
    for (const name of NEWLY_LOCALIZED) {
      const { subject } = await render(name, undefined);
      expect(subject).toBe(EXPECTED_SUBJECT[name]['en-US']);
    }
  });
});

// ── #24154 — the invitation's role clause, in both faces ───────────────────

/** The invitation's two bodies, apart: the card is about what EACH one says. */
async function renderInvitationFaces(locale: Locale, data: Record<string, unknown>, timezone?: string) {
  const transport = new CaptureTransport();
  const svc = new EmailService({
    transport,
    defaultFrom: { address: 'no-reply@acme.test' },
    templateLoader: seededLoader,
  });
  await svc.sendTemplate({
    template: 'auth.invitation',
    to: 'recipient@acme.test',
    locale,
    data,
    ...(timezone ? { timezone } : {}),
  });
  const sent = transport.sent[0];
  expect(sent, `auth.invitation @ ${locale} was never handed to the transport`).toBeDefined();
  return { html: sent!.html ?? '', text: sent!.text ?? '' };
}

/**
 * One distinct value per declared variable of `auth.invitation`, none a
 * substring of another, so "this face names that fact" is a plain `includes`.
 * `expiresAt` is rendered through a date formatter, so its fact is the year
 * every locale's rendering of that instant carries, and no other fact does.
 */
const INVITATION_FACT_BY_VARIABLE: Record<string, string> = {
  'inviter.name': 'INVITER_NAME_X',
  'inviter.email': 'inviter-email-x@acme.test',
  'organization.name': 'ORG_NAME_X',
  role: 'ROLE_LABEL_X',
  acceptUrl: 'https://acme.test/accept/ACCEPT_X',
  appName: 'APP_NAME_X',
  expiresAt: '2031',
};
const INVITATION_FACTS = {
  inviter: { name: 'INVITER_NAME_X', email: 'inviter-email-x@acme.test' },
  organization: { name: 'ORG_NAME_X' },
  role: 'ROLE_LABEL_X',
  acceptUrl: 'https://acme.test/accept/ACCEPT_X',
  appName: 'APP_NAME_X',
  expiresAt: '2031-03-04T05:06:07.000Z',
};

describe('#24154 — the invitation names the role label, and both faces say the same thing', () => {
  it('a zh-CN invitation carries the label in its HTML and its text body, and no raw role value', async () => {
    // The sender passes the label (`plugin-auth`'s `invitation-role-label.test.ts`).
    const { html, text } = await renderInvitationFaces('zh-CN', { ...DATA['auth.invitation'], role: '成员' });
    expect(html).toContain('邀请您以 <em>成员</em> 的身份加入');
    expect(text).toContain('邀请您以 成员 的身份加入');
    for (const face of [html, text]) expect(face).not.toMatch(/member|admin|owner/i);
  });

  it.each(SUPPORTED_LOCALES)('%s: the HTML and the text body name every declared fact', async (locale) => {
    const row = BUILTIN_AUTH_TEMPLATES.find((t) => t.name === 'auth.invitation' && t.locale === locale);
    const declared = (row?.variables ?? []).map((v) => v.name).sort();
    // The fact table covers exactly the declared variables, so a variable
    // added later cannot slip past this pin unnamed.
    expect(declared).toEqual(Object.keys(INVITATION_FACT_BY_VARIABLE).sort());
    const { html, text } = await renderInvitationFaces(locale, INVITATION_FACTS);
    const named = (face: string) => declared.filter((v) => face.includes(INVITATION_FACT_BY_VARIABLE[v]!));
    expect(named(html), `${locale} HTML body`).toEqual(declared);
    expect(named(text), `${locale} text body`).toEqual(declared);
  });
});

// ── #25802 — the invitation says when it expires, in the mail's locale ─────

/**
 * The expiry sentence FRAME each locale's bodies wrap around the date, written
 * out by hand: `[before, after]` the formatted instant.
 */
const EXPIRY_FRAME: Record<Locale, [string, string]> = {
  'en-US': ['This invitation expires on ', '.'],
  'zh-CN': ['此邀请将于 ', ' 过期。'],
  'ja-JP': ['この招待の有効期限は ', ' です。'],
  'es-ES': ['Esta invitación caduca el ', '.'],
};

/**
 * The instant as the `datetime:medium` formatter must render it: the date and
 * time in that locale and zone, computed HERE with the running Node's own
 * `Intl`, never copied from a render. The wording inside it is ICU locale
 * data and moves between releases, so a literal would pin the ICU build, not
 * the template. What does not move is pinned beside it: the year and the hour
 * are in it, and no time zone's code is.
 */
function mediumInstant(locale: Locale, timeZone: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'medium', timeZone }).format(
    new Date(INVITATION_FACTS.expiresAt),
  );
}

/** What stands between the two halves of the expiry sentence: the date the reader is shown. */
function printedExpiry(face: string, locale: Locale): string {
  const [before, after] = EXPIRY_FRAME[locale];
  const start = face.indexOf(before);
  expect(start, `${locale}: no expiry sentence`).toBeGreaterThanOrEqual(0);
  const rest = face.slice(start + before.length);
  const line = rest.split(/[\n<]/, 1)[0]!;
  expect(line.endsWith(after), `${locale}: the expiry sentence does not end as written: ${line}`).toBe(true);
  return line.slice(0, line.length - after.length);
}

/**
 * A time zone's code as `Intl` prints it (`UTC`, `GMT-8`, `PST`), by shape: a
 * run of two or more capitals that is not the `AM` / `PM` of a clock.
 */
const ZONE_CODE = /\b(?!AM\b|PM\b)[A-Z]{2,}/;

/** `[zone, the hour INVITATION_FACTS.expiresAt has there]`; Los Angeles is still on the day before. */
const HOUR_BY_ZONE: Array<[string, RegExp]> = [
  ['UTC', /\b0?5:06:07/],
  ['Asia/Shanghai', /\b(?:13|1):06:07/],
  ['America/Los_Angeles', /\b(?:21|9):06:07/],
];

describe('#25802 / #44123 — the invitation states its expiry in the mail locale, as a person writes it', () => {
  it('the zone-code check catches what the long style prints', () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const [timeZone] of HOUR_BY_ZONE) {
        const long = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeStyle: 'long', timeZone });
        expect(long.format(new Date(INVITATION_FACTS.expiresAt)), `${locale} ${timeZone}`).toMatch(ZONE_CODE);
      }
    }
  });

  it.each(SUPPORTED_LOCALES)('%s: both faces print the day and the hour of the send timezone, and no zone code', async (locale) => {
    const printed = new Set<string>();
    for (const [timeZone, hour] of HOUR_BY_ZONE) {
      const { html, text } = await renderInvitationFaces(locale, INVITATION_FACTS, timeZone);
      const expiry = printedExpiry(text, locale);
      expect(expiry, `${locale} ${timeZone} text body`).toBe(mediumInstant(locale, timeZone));
      // The HTML face escapes the hole; no locale's date carries a character it escapes.
      expect(printedExpiry(html, locale), `${locale} ${timeZone} HTML body`).toBe(expiry);
      expect(expiry).toContain('2031');
      expect(expiry).toMatch(hour);
      expect(expiry).not.toMatch(ZONE_CODE);
      printed.add(expiry);
    }
    // One instant, three zones, three different lines: the zone decides the hour.
    expect(printed.size).toBe(HOUR_BY_ZONE.length);
  });

  it.each(SUPPORTED_LOCALES)('%s: a send without expiresAt is refused (MISSING_VARIABLES), never sent with a dangling sentence', async (locale) => {
    // The engine has no conditionals, so every body states the expiry; the
    // row declares the variable required and the service refuses the send.
    const transport = new CaptureTransport();
    const svc = new EmailService({
      transport,
      defaultFrom: { address: 'no-reply@acme.test' },
      templateLoader: seededLoader,
    });
    const { expiresAt: _omitted, ...withoutExpiry } = INVITATION_FACTS;
    await expect(
      svc.sendTemplate({ template: 'auth.invitation', to: 'recipient@acme.test', locale, data: withoutExpiry }),
    ).rejects.toThrow(/^MISSING_VARIABLES: expiresAt$/);
    expect(transport.sent).toHaveLength(0);
  });

  it('a zh-CN invitation carries no English expiry sentence', async () => {
    const { html, text } = await renderInvitationFaces('zh-CN', INVITATION_FACTS, 'UTC');
    for (const face of [html, text]) expect(face).not.toContain('expires');
  });
});

// ── #25060 — auth.existing_account_sign_up, in all four locales ────────────

/**
 * The mail an address's holder receives when someone signs up with an address
 * that already has an account (ruling 1B on #25040; `plugin-auth`'s
 * `signup-existing-address-success-shape.test.ts` owns the sender half). Same
 * discipline as above: every expectation is an independent literal.
 */
const EXISTING_ACCOUNT = 'auth.existing_account_sign_up';
const SIGN_IN_URL = 'https://acme.test/_console/login';
const RESET_PAGE_URL = 'https://acme.test/_console/forgot-password';
const EXISTING_ACCOUNT_DATA = {
  user: { name: 'Ada', email: 'ada@acme.test', id: 'u1' },
  signInUrl: SIGN_IN_URL,
  resetPasswordUrl: RESET_PAGE_URL,
  appName: 'Acme',
};

async function renderExistingAccount(locale: Locale | undefined, data: Record<string, unknown> = EXISTING_ACCOUNT_DATA) {
  const transport = new CaptureTransport();
  const svc = new EmailService({ transport, defaultFrom: { address: 'no-reply@acme.test' }, templateLoader: seededLoader });
  await svc.sendTemplate({ template: EXISTING_ACCOUNT, to: 'ada@acme.test', ...(locale ? { locale } : {}), data });
  return transport;
}

const EXISTING_ACCOUNT_SUBJECT: Record<Locale, string> = {
  'en-US': 'You already have an account on Acme',
  'zh-CN': '您已拥有 Acme 账号',
  'ja-JP': 'Acme のアカウントはすでにお持ちです',
  'es-ES': 'Ya tienes una cuenta de Acme',
};

/** What happened, and that nothing changed — the reader who did not sign up needs both. */
const EXISTING_ACCOUNT_PHRASES: Record<Locale, string[]> = {
  'en-US': ['Someone just tried to create a new Acme account with', 'no new account was created and nothing on your account has changed'],
  'zh-CN': ['刚刚有人尝试使用', '没有创建新账号，您的账号也没有任何变化'],
  'ja-JP': ['の新しいアカウントを作成しようとする操作がありました', '新しいアカウントは作成されておらず、お客様のアカウントにも変更はありません'],
  'es-ES': ['Alguien acaba de intentar crear una cuenta nueva de Acme con', 'no se ha creado ninguna cuenta nueva y no ha cambiado nada en tu cuenta'],
};

const EXISTING_ACCOUNT_BUTTON: Record<Locale, string> = {
  'en-US': 'Sign in',
  'zh-CN': '登录',
  'ja-JP': 'サインイン',
  'es-ES': 'Iniciar sesión',
};

describe('#25060 — auth.existing_account_sign_up is a registered built-in in all four locales', () => {
  it('has exactly one row per supported locale, each a valid EmailTemplateDefinition', () => {
    const rows = BUILTIN_AUTH_TEMPLATES.filter((t) => t.name === EXISTING_ACCOUNT);
    expect(rows.map((t) => t.locale).sort()).toEqual([...SUPPORTED_LOCALES].sort());
    for (const t of rows) {
      const parsed = EmailTemplateDefinitionSchema.safeParse(t);
      expect(parsed.success, `${t.locale}: ${parsed.error?.message}`).toBe(true);
    }
  });

  it('declares exactly what the sender holds — two page links and no token', () => {
    for (const t of BUILTIN_AUTH_TEMPLATES.filter((r) => r.name === EXISTING_ACCOUNT)) {
      expect((t.variables ?? []).map((v) => [v.name, v.type, v.required === true]), t.locale).toEqual([
        ['user.name', 'string', false],
        ['user.email', 'string', true],
        ['signInUrl', 'url', true],
        ['resetPasswordUrl', 'url', true],
        ['appName', 'string', false],
      ]);
    }
  });
});

describe('#25060 — auth.existing_account_sign_up renders its own text in each locale', () => {
  for (const locale of SUPPORTED_LOCALES) {
    it(`${locale}: subject, what happened, both links and the footer`, async () => {
      const sent = (await renderExistingAccount(locale)).sent[0]!;
      expect(sent.subject).toBe(EXISTING_ACCOUNT_SUBJECT[locale]);
      const html = String(sent.html);
      const text = String(sent.text);
      const prose = [sent.subject, html, text].join('\n');
      for (const phrase of EXISTING_ACCOUNT_PHRASES[locale]) expect(prose, phrase).toContain(phrase);
      expect(prose).toContain('ada@acme.test');
      expect(html).toContain(EXISTING_ACCOUNT_BUTTON[locale]);
      expect(html).toContain(`href="${SIGN_IN_URL}"`);
      expect(html).toContain(`href="${RESET_PAGE_URL}"`);
      expect(text).toContain(SIGN_IN_URL);
      expect(text).toContain(RESET_PAGE_URL);
      expect(html).toContain(EXPECTED_FOOTER[locale]);
      expect(prose).not.toContain('{{');
    });
  }

  it('a zh-CN, ja-JP or es-ES send carries none of the en-US text', async () => {
    for (const locale of ['zh-CN', 'ja-JP', 'es-ES'] as const) {
      const sent = (await renderExistingAccount(locale)).sent[0]!;
      const prose = [sent.subject, sent.html, sent.text].join('\n');
      expect(prose, locale).not.toContain(EXISTING_ACCOUNT_SUBJECT['en-US']);
      for (const phrase of EXISTING_ACCOUNT_PHRASES['en-US']) expect(prose, `${locale}: ${phrase}`).not.toContain(phrase);
      expect(prose, locale).not.toContain(EXPECTED_FOOTER['en-US']);
    }
  });

  it('a send naming no locale resolves en-US — the documented default', async () => {
    const sent = (await renderExistingAccount(undefined)).sent[0]!;
    expect(sent.subject).toBe(EXISTING_ACCOUNT_SUBJECT['en-US']);
  });

  it.each(['user.email', 'signInUrl', 'resetPasswordUrl'])('without %s the send is refused and nothing reaches the transport', async (name) => {
    const data = structuredClone(EXISTING_ACCOUNT_DATA) as Record<string, any>;
    if (name === 'user.email') delete data.user.email;
    else delete data[name];
    const transport = new CaptureTransport();
    const svc = new EmailService({ transport, defaultFrom: { address: 'no-reply@acme.test' }, templateLoader: seededLoader });
    await expect(
      svc.sendTemplate({ template: EXISTING_ACCOUNT, to: 'ada@acme.test', locale: 'en-US', data }),
    ).rejects.toThrow(new RegExp(`^MISSING_VARIABLES: ${name.replace('.', '\\.')}$`));
    expect(transport.sent).toEqual([]);
  });
});

// ── auth.password_changed_notice, in all four locales ──────────────────────

/**
 * The reminder an account is sent when its password was CHANGED and it still
 * holds API keys, linked sign-in accounts or authorized apps, which a change,
 * unlike a reset, does not end (`plugin-auth`'s `password-reset-ends-added-access.test.ts`
 * owns the sender half). Same discipline as above: every expectation is an
 * independent literal.
 */
const PASSWORD_CHANGED = 'auth.password_changed_notice';
const PASSWORD_CHANGED_DATA = {
  user: { name: 'Ada', email: 'ada@acme.test', id: 'u1' },
  apiKeyCount: 2,
  apiKeys: 'ci-deploy, laptop',
  signInAccountCount: 1,
  signInAccounts: 'github',
  authorizedAppCount: 1,
  authorizedApps: 'Claude Desktop',
  ownedAppCount: 1,
  ownedApps: 'Desk Assistant',
  scimCredentialCount: 1,
  scimCredentials: 'okta-prod (rotation)',
  appName: 'Acme',
};

const PASSWORD_CHANGED_SUBJECT: Record<Locale, string> = {
  'en-US': 'Your Acme password was changed: your API keys, linked sign-ins and authorized apps stay active',
  'zh-CN': '您的 Acme 密码已修改：API 密钥、已关联的登录方式与已授权的应用仍然有效',
  'ja-JP': 'Acme のパスワードが変更されました: API キー、連携済みのサインイン、承認済みのアプリは引き続き有効です',
  'es-ES': 'Se ha cambiado tu contraseña de Acme: tus claves de API, inicios de sesión vinculados y aplicaciones autorizadas siguen activos',
};

/** What stays active, and the road that ends it — the reader who did not change the password needs both. */
const PASSWORD_CHANGED_PHRASES: Record<Locale, string[]> = {
  'en-US': [
    'API keys (2): ci-deploy, laptop',
    'Linked sign-in accounts (1): github',
    'Authorized apps (1): Claude Desktop',
    'OAuth applications you registered (1): Desk Assistant',
    'SCIM provisioning credentials you minted (1): okta-prod (rotation)',
    'A password reset ends every API key',
    'disables the OAuth applications it registered and revokes the SCIM credentials it minted',
  ],
  'zh-CN': [
    'API 密钥（2）：ci-deploy, laptop',
    '已关联的登录账号（1）：github',
    '已授权的应用（1）：Claude Desktop',
    '您注册的 OAuth 应用（1）：Desk Assistant',
    '您生成的 SCIM 同步凭据（1）：okta-prod (rotation)',
    '重置密码会结束账号的全部 API 密钥',
    '停用账号注册的 OAuth 应用',
  ],
  'ja-JP': [
    'API キー（2）: ci-deploy, laptop',
    '連携済みのサインイン アカウント（1）: github',
    '承認済みのアプリ（1）: Claude Desktop',
    '登録した OAuth アプリケーション（1）: Desk Assistant',
    '発行した SCIM プロビジョニング資格情報（1）: okta-prod (rotation)',
    'すべての API キー',
    'OAuth アプリケーションは無効化され',
  ],
  'es-ES': [
    'Claves de API (2): ci-deploy, laptop',
    'Cuentas de inicio de sesión vinculadas (1): github',
    'Aplicaciones autorizadas (1): Claude Desktop',
    'Aplicaciones OAuth que registraste (1): Desk Assistant',
    'Credenciales SCIM de aprovisionamiento que emitiste (1): okta-prod (rotation)',
    'se cierran todas las claves de API',
    'se desactivan las aplicaciones OAuth que registró',
  ],
};

describe('auth.password_changed_notice is a registered built-in in all four locales', () => {
  it('has exactly one row per supported locale, each a valid EmailTemplateDefinition', () => {
    const rows = BUILTIN_AUTH_TEMPLATES.filter((t) => t.name === PASSWORD_CHANGED);
    expect(rows.map((t) => t.locale).sort()).toEqual([...SUPPORTED_LOCALES].sort());
    for (const t of rows) {
      const parsed = EmailTemplateDefinitionSchema.safeParse(t);
      expect(parsed.success, `${t.locale}: ${parsed.error?.message}`).toBe(true);
    }
  });

  for (const locale of SUPPORTED_LOCALES) {
    it(`${locale}: subject, what stays active and the reset road, in its own language`, async () => {
      const transport = new CaptureTransport();
      const svc = new EmailService({ transport, defaultFrom: { address: 'no-reply@acme.test' }, templateLoader: seededLoader });
      await svc.sendTemplate({ template: PASSWORD_CHANGED, to: 'ada@acme.test', locale, data: PASSWORD_CHANGED_DATA });
      const sent = transport.sent[0]!;
      expect(sent.subject).toBe(PASSWORD_CHANGED_SUBJECT[locale]);
      const prose = [sent.subject, String(sent.html), String(sent.text)].join('\n');
      for (const phrase of PASSWORD_CHANGED_PHRASES[locale]) expect(prose, phrase).toContain(phrase);
      expect(prose).toContain('ada@acme.test');
      expect(prose, 'a change the owner did not make is never "safe to ignore"').not.toContain(EXPECTED_FOOTER[locale]);
      expect(prose).not.toContain('{{');
    });
  }

  it('a zh-CN, ja-JP or es-ES send carries none of the en-US text', async () => {
    for (const locale of ['zh-CN', 'ja-JP', 'es-ES'] as const) {
      const transport = new CaptureTransport();
      const svc = new EmailService({ transport, defaultFrom: { address: 'no-reply@acme.test' }, templateLoader: seededLoader });
      await svc.sendTemplate({ template: PASSWORD_CHANGED, to: 'ada@acme.test', locale, data: PASSWORD_CHANGED_DATA });
      const sent = transport.sent[0]!;
      const prose = [sent.subject, sent.html, sent.text].join('\n');
      expect(prose, locale).not.toContain(PASSWORD_CHANGED_SUBJECT['en-US']);
      for (const phrase of PASSWORD_CHANGED_PHRASES['en-US']) expect(prose, `${locale}: ${phrase}`).not.toContain(phrase);
    }
  });
});

// ── auth.password_reset_notice, in all four locales ────────────────────────

/**
 * The notice an account is sent once a self-service password reset completed:
 * what the reset ended, each OAuth application it disabled and each SCIM
 * credential it revoked by name, and what it kept (the single sign-on
 * providers and the second factor), so the owner can check them
 * (`plugin-auth`'s `password-reset-ends-added-access.test.ts` owns the sender
 * half). Same discipline as above: every expectation is an independent
 * literal.
 */
const PASSWORD_RESET = 'auth.password_reset_notice';
const PASSWORD_RESET_DATA = {
  user: { name: 'Ada', email: 'ada@acme.test', id: 'u1' },
  apiKeyCount: 2,
  signInAccountCount: 1,
  authorizedAppCount: 3,
  ownedAppCount: 2,
  ownedApps: 'Desk Assistant, Report Sync',
  scimCredentialCount: 1,
  scimCredentials: 'okta-prod (rotation)',
  ssoProviderCount: 1,
  ssoProviders: 'acme-okta',
  twoFactorCount: 1,
  appName: 'Acme',
};

const PASSWORD_RESET_SUBJECT: Record<Locale, string> = {
  'en-US': 'Your Acme password was reset',
  'zh-CN': '您的 Acme 密码已重置',
  'ja-JP': 'Acme のパスワードがリセットされました',
  'es-ES': 'Se ha restablecido tu contraseña de Acme',
};

/** What the reset ended, by name where it names, and what it kept: the reader who did not reset needs both. */
const PASSWORD_RESET_PHRASES: Record<Locale, string[]> = {
  'en-US': [
    'API keys revoked (2)',
    'Linked sign-in accounts unlinked (1)',
    'Authorized apps ended (3)',
    'OAuth applications you registered, disabled (2): Desk Assistant, Report Sync',
    'SCIM provisioning credentials you minted, revoked (1): okta-prod (rotation)',
    'Single sign-on providers you registered (1): acme-okta',
    'Two-factor authentication enrolments (1)',
    'A platform administrator can enable a disabled OAuth application again',
  ],
  'zh-CN': [
    '已吊销的 API 密钥（2）',
    '已解除关联的登录账号（1）',
    '已结束授权的应用（3）',
    '已停用的、您注册的 OAuth 应用（2）：Desk Assistant, Report Sync',
    '已吊销的、您生成的 SCIM 同步凭据（1）：okta-prod (rotation)',
    '您注册的单点登录提供方（1）：acme-okta',
    '双重验证登记（1）',
    '平台管理员可以重新启用已停用的 OAuth 应用',
  ],
  'ja-JP': [
    '失効した API キー（2）',
    '連携を解除したサインイン アカウント（1）',
    '承認を終了したアプリ（3）',
    '無効化した、登録済みの OAuth アプリケーション（2）: Desk Assistant, Report Sync',
    '失効した、発行済みの SCIM プロビジョニング資格情報（1）: okta-prod (rotation)',
    '登録したシングル サインオン プロバイダー（1）: acme-okta',
    '2 要素認証の登録（1）',
  ],
  'es-ES': [
    'Claves de API revocadas (2)',
    'Cuentas de inicio de sesión desvinculadas (1)',
    'Aplicaciones autorizadas cerradas (3)',
    'Aplicaciones OAuth que registraste, desactivadas (2): Desk Assistant, Report Sync',
    'Credenciales SCIM de aprovisionamiento que emitiste, revocadas (1): okta-prod (rotation)',
    'Proveedores de inicio de sesión único que registraste (1): acme-okta',
    'Inscripciones de autenticación en dos pasos (1)',
  ],
};

describe('auth.password_reset_notice is a registered built-in in all four locales', () => {
  it('has exactly one row per supported locale, each a valid EmailTemplateDefinition', () => {
    const rows = BUILTIN_AUTH_TEMPLATES.filter((t) => t.name === PASSWORD_RESET);
    expect(rows.map((t) => t.locale).sort()).toEqual([...SUPPORTED_LOCALES].sort());
    for (const t of rows) {
      const parsed = EmailTemplateDefinitionSchema.safeParse(t);
      expect(parsed.success, `${t.locale}: ${parsed.error?.message}`).toBe(true);
    }
  });

  for (const locale of SUPPORTED_LOCALES) {
    it(`${locale}: subject, what the reset ended and what it kept, in its own language`, async () => {
      const transport = new CaptureTransport();
      const svc = new EmailService({ transport, defaultFrom: { address: 'no-reply@acme.test' }, templateLoader: seededLoader });
      await svc.sendTemplate({ template: PASSWORD_RESET, to: 'ada@acme.test', locale, data: PASSWORD_RESET_DATA });
      const sent = transport.sent[0]!;
      expect(sent.subject).toBe(PASSWORD_RESET_SUBJECT[locale]);
      const prose = [sent.subject, String(sent.html), String(sent.text)].join('\n');
      for (const phrase of PASSWORD_RESET_PHRASES[locale]) expect(prose, phrase).toContain(phrase);
      expect(prose).toContain('ada@acme.test');
      expect(prose, 'a reset the owner did not make is never "safe to ignore"').not.toContain(EXPECTED_FOOTER[locale]);
      expect(prose).not.toContain('{{');
    });
  }

  it('a zh-CN, ja-JP or es-ES send carries none of the en-US text', async () => {
    for (const locale of ['zh-CN', 'ja-JP', 'es-ES'] as const) {
      const transport = new CaptureTransport();
      const svc = new EmailService({ transport, defaultFrom: { address: 'no-reply@acme.test' }, templateLoader: seededLoader });
      await svc.sendTemplate({ template: PASSWORD_RESET, to: 'ada@acme.test', locale, data: PASSWORD_RESET_DATA });
      const sent = transport.sent[0]!;
      const prose = [sent.subject, sent.html, sent.text].join('\n');
      expect(prose, locale).not.toContain(PASSWORD_RESET_SUBJECT['en-US']);
      for (const phrase of PASSWORD_RESET_PHRASES['en-US']) expect(prose, `${locale}: ${phrase}`).not.toContain(phrase);
    }
  });
});
