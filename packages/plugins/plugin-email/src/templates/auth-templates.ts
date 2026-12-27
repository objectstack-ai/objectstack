// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { EmailTemplateDefinition as EmailTemplate } from '@objectstack/spec/system';

/**
 * Built-in auth email templates, code-declared as `email_template` items of
 * the email plugin's own package (`EmailServicePlugin.init` registers them
 * through its manifest) and resolved from the registry like any declared
 * template. An app declaring the same `(name, locale)` wins over them, and a
 * Studio save overrides them at environment level.
 *
 * Templates use `{{path.to.value}}` placeholders; `{{{...}}}` for
 * unescaped URLs (see template-engine.ts).
 *
 * Authoring conventions:
 * - Subject: plain, max ~80 chars, no markup.
 * - HTML body: single column, ~600px max width, inline styles only
 *   (most clients strip <head>).
 * - Always include a plain-text fallback (good for spam scoring).
 * - Provide an `{{appName}}` variable everywhere for brand override.
 */

const baseStyles = 'font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;line-height:1.5;color:#1f2937';
const buttonStyles = 'display:inline-block;padding:12px 24px;background:#2563eb;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600';
const footerStyles = 'margin-top:32px;padding-top:16px;border-top:1px solid #e5e7eb;color:#6b7280;font-size:12px';

const DEFAULT_FOOTER = `You received this email because of activity on your {{appName}} account.<br>
If this wasn't you, you can safely ignore this message.`;

/**
 * Localized counterparts of {@link DEFAULT_FOOTER}, one per supported locale.
 *
 * Every non-`en-US` row must pass one of these to {@link wrap}: the default
 * footer is English prose, and a localized body sitting under an English
 * footer is exactly the mixed-language artefact the locale ladder in
 * `email-service.ts` exists to prevent — the fact that the footer is boilerplate
 * does not make it invisible to the reader.
 */
const FOOTER_ZH_CN = `您收到本邮件，是因为您的 {{appName}} 账号上有相关操作。<br>
如果这不是您本人的操作，可以放心忽略本邮件。`;

const FOOTER_JA_JP = `{{appName}} アカウントでの操作にともない、本メールをお送りしています。<br>
心当たりがない場合は、本メールを破棄していただいて問題ありません。`;

const FOOTER_ES_ES = `Recibes este correo por una actividad en tu cuenta de {{appName}}.<br>
Si no has sido tú, puedes ignorar este mensaje con tranquilidad.`;

/**
 * `footerHtml` overrides the default footer. Two templates need that: any
 * non-`en-US` row (the default footer is English prose, and a localized body
 * under an English footer is the mixed-language artefact `email-service.ts`'s
 * locale ladder exists to prevent), and the change-email notice — whose whole
 * point is that ignoring it is NOT safe, so "you can safely ignore this
 * message" would contradict the body it sits under.
 */
function wrap(title: string, bodyHtml: string, footerHtml: string = DEFAULT_FOOTER): string {
  return `<!doctype html><html><body style="${baseStyles};margin:0;padding:24px;background:#f9fafb">
<div style="max-width:560px;margin:0 auto;background:#ffffff;padding:32px;border-radius:8px;border:1px solid #e5e7eb">
<h1 style="margin:0 0 16px 0;font-size:20px;font-weight:600">${title}</h1>
${bodyHtml}
<div style="${footerStyles}">
${footerHtml}
</div>
</div></body></html>`;
}

export const AUTH_PASSWORD_RESET_TEMPLATE: EmailTemplate = {
  name: 'auth.password_reset',
  label: 'Password Reset',
  locale: 'en-US',
  subject: 'Reset your {{appName}} password',
  bodyHtml: wrap('Reset your password', `
<p>Hi {{user.name}},</p>
<p>We received a request to reset the password for the account associated with <strong>{{user.email}}</strong>.</p>
<p>Click the button below to choose a new password. This link expires in {{expiresInMinutes}} minutes.</p>
<p style="margin:24px 0"><a href="{{{resetUrl}}}" style="${buttonStyles}">Reset password</a></p>
<p style="font-size:13px;color:#6b7280">Or copy and paste this URL into your browser:<br><span style="word-break:break-all">{{resetUrl}}</span></p>
<p>If you didn't request this, no action is needed — your password stays the same.</p>
`),
  bodyText: `Hi {{user.name}},

We received a request to reset the password for {{user.email}}.

Reset your password (link expires in {{expiresInMinutes}} minutes):
{{resetUrl}}

If you didn't request this, ignore this email.`,
  variables: [
    { name: 'user.name', type: 'string', required: false, description: 'Recipient display name' },
    { name: 'user.email', type: 'string', required: true, description: 'Recipient email' },
    { name: 'resetUrl', type: 'url', required: true, description: 'Password reset URL' },
    { name: 'expiresInMinutes', type: 'number', required: false, description: 'Link TTL in minutes' },
    { name: 'appName', type: 'string', required: false, description: 'Product/app name (brand override)' },
  ],
  active: true,
  description: 'Sent when a user requests a password reset via better-auth.',
};

export const AUTH_PASSWORD_RESET_TEMPLATE_ZH_CN: EmailTemplate = {
  ...AUTH_PASSWORD_RESET_TEMPLATE,
  locale: 'zh-CN',
  label: '密码重置',
  subject: '重置您的 {{appName}} 密码',
  bodyHtml: wrap('重置密码', `
<p>{{user.name}} 您好：</p>
<p>我们收到了重置 <strong>{{user.email}}</strong> 所关联账号密码的请求。</p>
<p>请点击下方按钮设置新密码。该链接将在 {{expiresInMinutes}} 分钟后失效。</p>
<p style="margin:24px 0"><a href="{{{resetUrl}}}" style="${buttonStyles}">重置密码</a></p>
<p style="font-size:13px;color:#6b7280">或将以下链接复制到浏览器中打开：<br><span style="word-break:break-all">{{resetUrl}}</span></p>
<p>如果这不是您本人的操作，无需进行任何处理——您的密码不会发生变更。</p>
`, FOOTER_ZH_CN),
  bodyText: `{{user.name}} 您好：

我们收到了重置 {{user.email}} 所关联账号密码的请求。

请通过以下链接设置新密码（{{expiresInMinutes}} 分钟内有效）：
{{resetUrl}}

如果这不是您本人的操作，请忽略本邮件。`,
  description: '当用户通过 better-auth 请求重置密码时发送。',
};

export const AUTH_PASSWORD_RESET_TEMPLATE_JA_JP: EmailTemplate = {
  ...AUTH_PASSWORD_RESET_TEMPLATE,
  locale: 'ja-JP',
  label: 'パスワードの再設定',
  subject: '{{appName}} のパスワードを再設定してください',
  bodyHtml: wrap('パスワードの再設定', `
<p>{{user.name}} 様</p>
<p><strong>{{user.email}}</strong> に紐づくアカウントのパスワードを再設定するリクエストを受け付けました。</p>
<p>下のボタンから新しいパスワードを設定してください。このリンクは {{expiresInMinutes}} 分後に無効になります。</p>
<p style="margin:24px 0"><a href="{{{resetUrl}}}" style="${buttonStyles}">パスワードを再設定</a></p>
<p style="font-size:13px;color:#6b7280">または、次の URL をブラウザーに貼り付けてください：<br><span style="word-break:break-all">{{resetUrl}}</span></p>
<p>心当たりがない場合、操作は必要ありません。パスワードは変更されないままです。</p>
`, FOOTER_JA_JP),
  bodyText: `{{user.name}} 様

{{user.email}} に紐づくアカウントのパスワードを再設定するリクエストを受け付けました。

次のリンクから新しいパスワードを設定してください（有効期限 {{expiresInMinutes}} 分）:
{{resetUrl}}

心当たりがない場合は、本メールを破棄してください。`,
  description: 'better-auth 経由でパスワードの再設定が要求されたときに送信されます。',
};

export const AUTH_PASSWORD_RESET_TEMPLATE_ES_ES: EmailTemplate = {
  ...AUTH_PASSWORD_RESET_TEMPLATE,
  locale: 'es-ES',
  label: 'Restablecer contraseña',
  subject: 'Restablece tu contraseña de {{appName}}',
  bodyHtml: wrap('Restablece tu contraseña', `
<p>Hola {{user.name}}:</p>
<p>Hemos recibido una solicitud para restablecer la contraseña de la cuenta asociada a <strong>{{user.email}}</strong>.</p>
<p>Pulsa el botón de abajo para elegir una nueva contraseña. Este enlace caduca en {{expiresInMinutes}} minutos.</p>
<p style="margin:24px 0"><a href="{{{resetUrl}}}" style="${buttonStyles}">Restablecer contraseña</a></p>
<p style="font-size:13px;color:#6b7280">O copia y pega esta URL en tu navegador:<br><span style="word-break:break-all">{{resetUrl}}</span></p>
<p>Si no has solicitado este cambio, no tienes que hacer nada: tu contraseña seguirá siendo la misma.</p>
`, FOOTER_ES_ES),
  bodyText: `Hola {{user.name}}:

Hemos recibido una solicitud para restablecer la contraseña de {{user.email}}.

Restablece tu contraseña con este enlace (caduca en {{expiresInMinutes}} minutos):
{{resetUrl}}

Si no has solicitado este cambio, ignora este correo.`,
  description: 'Se envía cuando una persona solicita restablecer su contraseña mediante better-auth.',
};

/** Every locale row of the password-reset template, in one enumerable list. */
export const AUTH_PASSWORD_RESET_TEMPLATES: EmailTemplate[] = [
  AUTH_PASSWORD_RESET_TEMPLATE,
  AUTH_PASSWORD_RESET_TEMPLATE_ZH_CN,
  AUTH_PASSWORD_RESET_TEMPLATE_JA_JP,
  AUTH_PASSWORD_RESET_TEMPLATE_ES_ES,
];

/** The code box of the verification mail (same look as the sign-in code mail). */
const verifyCodeStyles = 'font-size:32px;font-weight:700;letter-spacing:6px;background:#f3f4f6;padding:16px;text-align:center;border-radius:6px;margin:24px 0';

export const AUTH_VERIFY_EMAIL_TEMPLATE: EmailTemplate = {
  name: 'auth.verify_email',
  label: 'Verify Email Address',
  locale: 'en-US',
  subject: 'Verify your {{appName}} email address',
  bodyHtml: wrap('Verify your email', `
<p>Hi {{user.name}},</p>
<p>Thanks for signing up for {{appName}}! Please confirm <strong>{{user.email}}</strong> belongs to you.</p>
<p style="margin:24px 0"><a href="{{{verificationUrl}}}" style="${buttonStyles}">Verify email</a></p>
<p>Or enter this code on the verification page:</p>
<p style="${verifyCodeStyles}">{{verificationCode}}</p>
<p style="font-size:13px;color:#6b7280">Or copy and paste this URL into your browser:<br><span style="word-break:break-all">{{verificationUrl}}</span></p>
<p style="font-size:13px;color:#6b7280">The link and the code expire in {{expiresInMinutes}} minutes.</p>
`),
  bodyText: `Hi {{user.name}},

Please verify your email ({{user.email}}) by opening this link:
{{verificationUrl}}

Or enter this code on the verification page: {{verificationCode}}
The link and the code expire in {{expiresInMinutes}} minutes.`,
  variables: [
    { name: 'user.name', type: 'string', required: false },
    { name: 'user.email', type: 'string', required: true },
    { name: 'verificationUrl', type: 'url', required: true },
    { name: 'verificationCode', type: 'string', required: true },
    { name: 'expiresInMinutes', type: 'number', required: false },
    { name: 'appName', type: 'string', required: false },
  ],
  active: true,
  description: 'Sent when better-auth needs to verify a newly-registered email address: a link and a 6-digit code, either one verifies.',
};

export const AUTH_VERIFY_EMAIL_TEMPLATE_ZH_CN: EmailTemplate = {
  ...AUTH_VERIFY_EMAIL_TEMPLATE,
  locale: 'zh-CN',
  label: '验证邮箱地址',
  subject: '验证您的 {{appName}} 邮箱地址',
  bodyHtml: wrap('验证您的邮箱', `
<p>{{user.name}} 您好：</p>
<p>感谢您注册 {{appName}}！请确认 <strong>{{user.email}}</strong> 属于您本人。</p>
<p style="margin:24px 0"><a href="{{{verificationUrl}}}" style="${buttonStyles}">验证邮箱</a></p>
<p>或在验证页面输入以下验证码：</p>
<p style="${verifyCodeStyles}">{{verificationCode}}</p>
<p style="font-size:13px;color:#6b7280">或将以下链接复制到浏览器中打开：<br><span style="word-break:break-all">{{verificationUrl}}</span></p>
<p style="font-size:13px;color:#6b7280">链接和验证码将在 {{expiresInMinutes}} 分钟后失效。</p>
`, FOOTER_ZH_CN),
  bodyText: `{{user.name}} 您好：

请打开以下链接，验证您的邮箱地址（{{user.email}}）：
{{verificationUrl}}

或在验证页面输入验证码：{{verificationCode}}
链接和验证码将在 {{expiresInMinutes}} 分钟后失效。`,
  description: '当 better-auth 需要验证新注册的邮箱地址时发送：一个链接和一个 6 位验证码，任选其一即可完成验证。',
};

export const AUTH_VERIFY_EMAIL_TEMPLATE_JA_JP: EmailTemplate = {
  ...AUTH_VERIFY_EMAIL_TEMPLATE,
  locale: 'ja-JP',
  label: 'メールアドレスの確認',
  subject: '{{appName}} のメールアドレスを確認してください',
  bodyHtml: wrap('メールアドレスの確認', `
<p>{{user.name}} 様</p>
<p>{{appName}} にご登録いただきありがとうございます。<strong>{{user.email}}</strong> がご本人のものであることをご確認ください。</p>
<p style="margin:24px 0"><a href="{{{verificationUrl}}}" style="${buttonStyles}">メールアドレスを確認</a></p>
<p>または、確認ページで次のコードを入力してください：</p>
<p style="${verifyCodeStyles}">{{verificationCode}}</p>
<p style="font-size:13px;color:#6b7280">または、次の URL をブラウザーに貼り付けてください：<br><span style="word-break:break-all">{{verificationUrl}}</span></p>
<p style="font-size:13px;color:#6b7280">リンクとコードの有効期限は {{expiresInMinutes}} 分です。</p>
`, FOOTER_JA_JP),
  bodyText: `{{user.name}} 様

次のリンクを開いて、メールアドレス（{{user.email}}）をご確認ください:
{{verificationUrl}}

または、確認ページで次のコードを入力してください: {{verificationCode}}
リンクとコードの有効期限は {{expiresInMinutes}} 分です。`,
  description: 'better-auth が新規登録されたメールアドレスの確認を必要とするときに送信されます。リンクと 6 桁のコードのどちらでも確認できます。',
};

export const AUTH_VERIFY_EMAIL_TEMPLATE_ES_ES: EmailTemplate = {
  ...AUTH_VERIFY_EMAIL_TEMPLATE,
  locale: 'es-ES',
  label: 'Verificar dirección de correo',
  subject: 'Verifica tu dirección de correo de {{appName}}',
  bodyHtml: wrap('Verifica tu correo', `
<p>Hola {{user.name}}:</p>
<p>¡Gracias por registrarte en {{appName}}! Confirma que <strong>{{user.email}}</strong> te pertenece.</p>
<p style="margin:24px 0"><a href="{{{verificationUrl}}}" style="${buttonStyles}">Verificar correo</a></p>
<p>O introduce este código en la página de verificación:</p>
<p style="${verifyCodeStyles}">{{verificationCode}}</p>
<p style="font-size:13px;color:#6b7280">O copia y pega esta URL en tu navegador:<br><span style="word-break:break-all">{{verificationUrl}}</span></p>
<p style="font-size:13px;color:#6b7280">El enlace y el código caducan en {{expiresInMinutes}} minutos.</p>
`, FOOTER_ES_ES),
  bodyText: `Hola {{user.name}}:

Verifica tu dirección de correo ({{user.email}}) abriendo este enlace:
{{verificationUrl}}

O introduce este código en la página de verificación: {{verificationCode}}
El enlace y el código caducan en {{expiresInMinutes}} minutos.`,
  description: 'Se envía cuando better-auth necesita verificar una dirección de correo recién registrada: un enlace y un código de 6 dígitos, cualquiera de los dos verifica.',
};

/** Every locale row of the email-verification template, in one enumerable list. */
export const AUTH_VERIFY_EMAIL_TEMPLATES: EmailTemplate[] = [
  AUTH_VERIFY_EMAIL_TEMPLATE,
  AUTH_VERIFY_EMAIL_TEMPLATE_ZH_CN,
  AUTH_VERIFY_EMAIL_TEMPLATE_JA_JP,
  AUTH_VERIFY_EMAIL_TEMPLATE_ES_ES,
];

/**
 * The confirmation of an email CHANGE, sent to the new address. It carries the
 * link only: the 6-digit code rides on the sign-up verification mail alone, so
 * an email change keeps its one door.
 */
export const AUTH_CONFIRM_EMAIL_CHANGE_TEMPLATE: EmailTemplate = {
  name: 'auth.confirm_email_change',
  label: 'Confirm New Email Address',
  locale: 'en-US',
  subject: 'Confirm your new {{appName}} email address',
  bodyHtml: wrap('Confirm your new email', `
<p>Hi {{user.name}},</p>
<p>Please confirm <strong>{{user.email}}</strong> as the new email address of your {{appName}} account.</p>
<p style="margin:24px 0"><a href="{{{verificationUrl}}}" style="${buttonStyles}">Confirm email</a></p>
<p style="font-size:13px;color:#6b7280">Or copy and paste this URL into your browser:<br><span style="word-break:break-all">{{verificationUrl}}</span></p>
<p style="font-size:13px;color:#6b7280">If you didn't ask to change your email address, ignore this email.</p>
`),
  bodyText: `Hi {{user.name}},

Please confirm {{user.email}} as the new email address of your {{appName}} account by opening this link:
{{verificationUrl}}

If you didn't ask to change your email address, ignore this email.`,
  variables: [
    { name: 'user.name', type: 'string', required: false },
    { name: 'user.email', type: 'string', required: true },
    { name: 'verificationUrl', type: 'url', required: true },
    { name: 'appName', type: 'string', required: false },
  ],
  active: true,
  description: 'Sent to the new address when a person changes their email address.',
};

export const AUTH_CONFIRM_EMAIL_CHANGE_TEMPLATE_ZH_CN: EmailTemplate = {
  ...AUTH_CONFIRM_EMAIL_CHANGE_TEMPLATE,
  locale: 'zh-CN',
  label: '确认新邮箱地址',
  subject: '确认您的 {{appName}} 新邮箱地址',
  bodyHtml: wrap('确认您的新邮箱', `
<p>{{user.name}} 您好：</p>
<p>请确认将 <strong>{{user.email}}</strong> 设为您 {{appName}} 账号的新邮箱地址。</p>
<p style="margin:24px 0"><a href="{{{verificationUrl}}}" style="${buttonStyles}">确认邮箱</a></p>
<p style="font-size:13px;color:#6b7280">或将以下链接复制到浏览器中打开：<br><span style="word-break:break-all">{{verificationUrl}}</span></p>
<p style="font-size:13px;color:#6b7280">如果您没有申请更换邮箱地址，请忽略此邮件。</p>
`, FOOTER_ZH_CN),
  bodyText: `{{user.name}} 您好：

请打开以下链接，确认将 {{user.email}} 设为您 {{appName}} 账号的新邮箱地址：
{{verificationUrl}}

如果您没有申请更换邮箱地址，请忽略此邮件。`,
  description: '当用户更换邮箱地址时，发送到新邮箱。',
};

export const AUTH_CONFIRM_EMAIL_CHANGE_TEMPLATE_JA_JP: EmailTemplate = {
  ...AUTH_CONFIRM_EMAIL_CHANGE_TEMPLATE,
  locale: 'ja-JP',
  label: '新しいメールアドレスの確認',
  subject: '{{appName}} の新しいメールアドレスを確認してください',
  bodyHtml: wrap('新しいメールアドレスの確認', `
<p>{{user.name}} 様</p>
<p><strong>{{user.email}}</strong> を {{appName}} アカウントの新しいメールアドレスとして確認してください。</p>
<p style="margin:24px 0"><a href="{{{verificationUrl}}}" style="${buttonStyles}">メールアドレスを確認</a></p>
<p style="font-size:13px;color:#6b7280">または、次の URL をブラウザーに貼り付けてください：<br><span style="word-break:break-all">{{verificationUrl}}</span></p>
<p style="font-size:13px;color:#6b7280">メールアドレスの変更を依頼していない場合は、このメールを無視してください。</p>
`, FOOTER_JA_JP),
  bodyText: `{{user.name}} 様

次のリンクを開いて、{{user.email}} を {{appName}} アカウントの新しいメールアドレスとして確認してください:
{{verificationUrl}}

メールアドレスの変更を依頼していない場合は、このメールを無視してください。`,
  description: 'メールアドレスを変更したときに、新しいアドレスへ送信されます。',
};

export const AUTH_CONFIRM_EMAIL_CHANGE_TEMPLATE_ES_ES: EmailTemplate = {
  ...AUTH_CONFIRM_EMAIL_CHANGE_TEMPLATE,
  locale: 'es-ES',
  label: 'Confirmar nueva dirección de correo',
  subject: 'Confirma tu nueva dirección de correo de {{appName}}',
  bodyHtml: wrap('Confirma tu nuevo correo', `
<p>Hola {{user.name}}:</p>
<p>Confirma <strong>{{user.email}}</strong> como la nueva dirección de correo de tu cuenta de {{appName}}.</p>
<p style="margin:24px 0"><a href="{{{verificationUrl}}}" style="${buttonStyles}">Confirmar correo</a></p>
<p style="font-size:13px;color:#6b7280">O copia y pega esta URL en tu navegador:<br><span style="word-break:break-all">{{verificationUrl}}</span></p>
<p style="font-size:13px;color:#6b7280">Si no has pedido cambiar tu dirección de correo, ignora este mensaje.</p>
`, FOOTER_ES_ES),
  bodyText: `Hola {{user.name}}:

Confirma {{user.email}} como la nueva dirección de correo de tu cuenta de {{appName}} abriendo este enlace:
{{verificationUrl}}

Si no has pedido cambiar tu dirección de correo, ignora este mensaje.`,
  description: 'Se envía a la nueva dirección cuando una persona cambia su dirección de correo.',
};

/** Every locale row of the email-change confirmation template, in one enumerable list. */
export const AUTH_CONFIRM_EMAIL_CHANGE_TEMPLATES: EmailTemplate[] = [
  AUTH_CONFIRM_EMAIL_CHANGE_TEMPLATE,
  AUTH_CONFIRM_EMAIL_CHANGE_TEMPLATE_ZH_CN,
  AUTH_CONFIRM_EMAIL_CHANGE_TEMPLATE_JA_JP,
  AUTH_CONFIRM_EMAIL_CHANGE_TEMPLATE_ES_ES,
];

export const AUTH_MAGIC_LINK_TEMPLATE: EmailTemplate = {
  name: 'auth.magic_link',
  label: 'Magic Link Sign-In',
  locale: 'en-US',
  subject: 'Your {{appName}} sign-in link',
  bodyHtml: wrap('Sign in to {{appName}}', `
<p>Click the button below to sign in. This link expires in {{expiresInMinutes}} minutes and may only be used once.</p>
<p style="margin:24px 0"><a href="{{{magicLinkUrl}}}" style="${buttonStyles}">Sign in</a></p>
<p style="font-size:13px;color:#6b7280">Or paste:<br><span style="word-break:break-all">{{magicLinkUrl}}</span></p>
`),
  bodyText: `Sign in to {{appName}} (expires in {{expiresInMinutes}} min):
{{magicLinkUrl}}`,
  variables: [
    { name: 'magicLinkUrl', type: 'url', required: true },
    { name: 'expiresInMinutes', type: 'number', required: false },
    { name: 'appName', type: 'string', required: false },
  ],
  active: true,
  description: 'Passwordless sign-in link sent by the magic-link plugin.',
};

export const AUTH_MAGIC_LINK_TEMPLATE_ZH_CN: EmailTemplate = {
  ...AUTH_MAGIC_LINK_TEMPLATE,
  locale: 'zh-CN',
  label: '免密登录链接',
  subject: '您的 {{appName}} 登录链接',
  bodyHtml: wrap('登录 {{appName}}', `
<p>点击下方按钮即可登录。该链接将在 {{expiresInMinutes}} 分钟后失效，且只能使用一次。</p>
<p style="margin:24px 0"><a href="{{{magicLinkUrl}}}" style="${buttonStyles}">登录</a></p>
<p style="font-size:13px;color:#6b7280">或复制以下链接：<br><span style="word-break:break-all">{{magicLinkUrl}}</span></p>
`, FOOTER_ZH_CN),
  bodyText: `登录 {{appName}}（{{expiresInMinutes}} 分钟内有效）：
{{magicLinkUrl}}`,
  description: '由 magic-link 插件发送的免密登录链接。',
};

export const AUTH_MAGIC_LINK_TEMPLATE_JA_JP: EmailTemplate = {
  ...AUTH_MAGIC_LINK_TEMPLATE,
  locale: 'ja-JP',
  label: 'マジックリンクでのサインイン',
  subject: '{{appName}} のサインインリンク',
  bodyHtml: wrap('{{appName}} にサインイン', `
<p>下のボタンからサインインできます。このリンクは {{expiresInMinutes}} 分後に無効になり、一度しか使用できません。</p>
<p style="margin:24px 0"><a href="{{{magicLinkUrl}}}" style="${buttonStyles}">サインイン</a></p>
<p style="font-size:13px;color:#6b7280">または、次のリンクを貼り付けてください：<br><span style="word-break:break-all">{{magicLinkUrl}}</span></p>
`, FOOTER_JA_JP),
  bodyText: `{{appName}} にサインイン（有効期限 {{expiresInMinutes}} 分）:
{{magicLinkUrl}}`,
  description: 'magic-link プラグインが送信するパスワード不要のサインインリンクです。',
};

export const AUTH_MAGIC_LINK_TEMPLATE_ES_ES: EmailTemplate = {
  ...AUTH_MAGIC_LINK_TEMPLATE,
  locale: 'es-ES',
  label: 'Enlace de acceso directo',
  subject: 'Tu enlace de acceso a {{appName}}',
  bodyHtml: wrap('Inicia sesión en {{appName}}', `
<p>Pulsa el botón de abajo para iniciar sesión. Este enlace caduca en {{expiresInMinutes}} minutos y solo puede usarse una vez.</p>
<p style="margin:24px 0"><a href="{{{magicLinkUrl}}}" style="${buttonStyles}">Iniciar sesión</a></p>
<p style="font-size:13px;color:#6b7280">O pega este enlace:<br><span style="word-break:break-all">{{magicLinkUrl}}</span></p>
`, FOOTER_ES_ES),
  bodyText: `Inicia sesión en {{appName}} (caduca en {{expiresInMinutes}} min):
{{magicLinkUrl}}`,
  description: 'Enlace de inicio de sesión sin contraseña enviado por el plugin magic-link.',
};

/** Every locale row of the magic-link template, in one enumerable list. */
export const AUTH_MAGIC_LINK_TEMPLATES: EmailTemplate[] = [
  AUTH_MAGIC_LINK_TEMPLATE,
  AUTH_MAGIC_LINK_TEMPLATE_ZH_CN,
  AUTH_MAGIC_LINK_TEMPLATE_JA_JP,
  AUTH_MAGIC_LINK_TEMPLATE_ES_ES,
];

export const AUTH_INVITATION_TEMPLATE: EmailTemplate = {
  name: 'auth.invitation',
  label: 'Organization Invitation',
  locale: 'en-US',
  subject: '{{inviter.name}} invited you to {{organization.name}}',
  bodyHtml: wrap('You have been invited', `
<p><strong>{{inviter.name}}</strong> ({{inviter.email}}) has invited you to join <strong>{{organization.name}}</strong> on {{appName}} as <em>{{role}}</em>.</p>
<p style="margin:24px 0"><a href="{{{acceptUrl}}}" style="${buttonStyles}">Accept invitation</a></p>
<p style="font-size:13px;color:#6b7280">Or paste:<br><span style="word-break:break-all">{{acceptUrl}}</span></p>
<p style="font-size:13px;color:#6b7280">This invitation expires on {{ expiresAt | datetime:medium }}.</p>
`),
  bodyText: `{{inviter.name}} ({{inviter.email}}) invited you to join {{organization.name}} on {{appName}} as {{role}}.

Accept: {{acceptUrl}}

This invitation expires on {{ expiresAt | datetime:medium }}.`,
  variables: [
    { name: 'inviter.name', type: 'string', required: false },
    { name: 'inviter.email', type: 'string', required: false },
    { name: 'organization.name', type: 'string', required: true },
    // The sender passes the membership role's option LABEL in the mail's own
    // locale (`Member`, `成员`), never the stored value (`member`): every body
    // interpolates this one variable, so no row needs a translation of its own.
    {
      name: 'role',
      type: 'string',
      required: false,
      description: "The invitee's membership role, as its display label in the mail's locale (Member, not the stored value member)",
    },
    { name: 'acceptUrl', type: 'url', required: true },
    { name: 'appName', type: 'string', required: false },
    // The instant the invitation stops being acceptable (better-auth's
    // `invitation.expiresAt`, an ISO-8601 string). Every body renders it
    // through the `datetime:medium` formatter: the day, with its month
    // written so it cannot be read as another day, and the hour, in the row's
    // own locale and the reference timezone the send names. No zone is
    // printed: `datetime:long` adds only the zone's code (`GMT-8`, in the
    // middle of the Chinese date), which is not how a person writes a time.
    // Required: the engine has no conditionals, so every body states the
    // expiry unconditionally, and a send without it would ship a dangling
    // "expires on ." sentence. Declared required, it is refused loudly
    // (`MISSING_VARIABLES`) instead.
    {
      name: 'expiresAt',
      type: 'date',
      required: true,
      description: 'When the invitation expires (ISO-8601 instant), rendered in the mail locale',
    },
  ],
  active: true,
  description: 'Sent by better-auth organization plugin when a user is invited to an org.',
};

export const AUTH_INVITATION_TEMPLATE_ZH_CN: EmailTemplate = {
  ...AUTH_INVITATION_TEMPLATE,
  locale: 'zh-CN',
  label: '组织邀请',
  subject: '{{inviter.name}} 邀请您加入 {{organization.name}}',
  bodyHtml: wrap('您收到一份邀请', `
<p><strong>{{inviter.name}}</strong>（{{inviter.email}}）邀请您以 <em>{{role}}</em> 的身份加入 {{appName}} 上的 <strong>{{organization.name}}</strong>。</p>
<p style="margin:24px 0"><a href="{{{acceptUrl}}}" style="${buttonStyles}">接受邀请</a></p>
<p style="font-size:13px;color:#6b7280">或复制以下链接：<br><span style="word-break:break-all">{{acceptUrl}}</span></p>
<p style="font-size:13px;color:#6b7280">此邀请将于 {{ expiresAt | datetime:medium }} 过期。</p>
`, FOOTER_ZH_CN),
  bodyText: `{{inviter.name}}（{{inviter.email}}）邀请您以 {{role}} 的身份加入 {{appName}} 上的 {{organization.name}}。

接受邀请：{{acceptUrl}}

此邀请将于 {{ expiresAt | datetime:medium }} 过期。`,
  description: '当用户被邀请加入组织时，由 better-auth organization 插件发送。',
};

export const AUTH_INVITATION_TEMPLATE_JA_JP: EmailTemplate = {
  ...AUTH_INVITATION_TEMPLATE,
  locale: 'ja-JP',
  label: '組織への招待',
  subject: '{{inviter.name}} さんが {{organization.name}} に招待しています',
  bodyHtml: wrap('招待が届いています', `
<p><strong>{{inviter.name}}</strong>（{{inviter.email}}）さんが、{{appName}} の <strong>{{organization.name}}</strong> に <em>{{role}}</em> として参加するようあなたを招待しました。</p>
<p style="margin:24px 0"><a href="{{{acceptUrl}}}" style="${buttonStyles}">招待を承認する</a></p>
<p style="font-size:13px;color:#6b7280">または、次のリンクを貼り付けてください：<br><span style="word-break:break-all">{{acceptUrl}}</span></p>
<p style="font-size:13px;color:#6b7280">この招待の有効期限は {{ expiresAt | datetime:medium }} です。</p>
`, FOOTER_JA_JP),
  bodyText: `{{inviter.name}}（{{inviter.email}}）さんが、{{appName}} の {{organization.name}} に {{role}} として参加するようあなたを招待しました。

承認する: {{acceptUrl}}

この招待の有効期限は {{ expiresAt | datetime:medium }} です。`,
  description: 'ユーザーが組織に招待されたときに better-auth organization プラグインが送信します。',
};

export const AUTH_INVITATION_TEMPLATE_ES_ES: EmailTemplate = {
  ...AUTH_INVITATION_TEMPLATE,
  locale: 'es-ES',
  label: 'Invitación a la organización',
  subject: '{{inviter.name}} te ha invitado a {{organization.name}}',
  bodyHtml: wrap('Te han invitado', `
<p><strong>{{inviter.name}}</strong> ({{inviter.email}}) te ha invitado a unirte a <strong>{{organization.name}}</strong> en {{appName}} como <em>{{role}}</em>.</p>
<p style="margin:24px 0"><a href="{{{acceptUrl}}}" style="${buttonStyles}">Aceptar invitación</a></p>
<p style="font-size:13px;color:#6b7280">O pega este enlace:<br><span style="word-break:break-all">{{acceptUrl}}</span></p>
<p style="font-size:13px;color:#6b7280">Esta invitación caduca el {{ expiresAt | datetime:medium }}.</p>
`, FOOTER_ES_ES),
  bodyText: `{{inviter.name}} ({{inviter.email}}) te ha invitado a unirte a {{organization.name}} en {{appName}} como {{role}}.

Aceptar: {{acceptUrl}}

Esta invitación caduca el {{ expiresAt | datetime:medium }}.`,
  description: 'Lo envía el plugin de organización de better-auth cuando se invita a alguien a una organización.',
};

/** Every locale row of the invitation template, in one enumerable list. */
export const AUTH_INVITATION_TEMPLATES: EmailTemplate[] = [
  AUTH_INVITATION_TEMPLATE,
  AUTH_INVITATION_TEMPLATE_ZH_CN,
  AUTH_INVITATION_TEMPLATE_JA_JP,
  AUTH_INVITATION_TEMPLATE_ES_ES,
];

/**
 * An account an administrator created for someone — today the identity
 * import (Setup › Users › Import) — and the link that sets its first password.
 *
 * Not `auth.invitation`: that one invites an EXISTING person into an
 * organization, as a role, through an accept page, and an imported user on an
 * invite-only or walled deployment has no organization and no role to name
 * (the engine has no conditionals to drop the clause). Not
 * `auth.password_reset` either: nobody asked for a reset, so "if you didn't
 * request this, ignore this email" is exactly wrong here.
 *
 * Its variables are what the import really holds. The link is a better-auth
 * reset token, so it expires — 60 minutes by default — and the copy says so.
 * The footer is the template's own: "if this wasn't you" fits no invitation.
 */
const ACCOUNT_INVITATION_VARIABLES: EmailTemplate['variables'] = [
  { name: 'user.name', type: 'string', required: false, description: 'Recipient display name' },
  { name: 'user.email', type: 'string', required: true, description: 'The new account\'s email address' },
  { name: 'inviter.name', type: 'string', required: true, description: 'The administrator who created the account' },
  { name: 'inviter.email', type: 'string', required: true, description: 'That administrator\'s email address' },
  { name: 'setPasswordUrl', type: 'url', required: true, description: 'Link that sets the account\'s first password' },
  { name: 'expiresInMinutes', type: 'number', required: true, description: 'Link TTL in minutes' },
  { name: 'appName', type: 'string', required: false, description: 'Product/app name (brand override)' },
];

export const AUTH_ACCOUNT_INVITATION_TEMPLATE: EmailTemplate = {
  name: 'auth.account_invitation',
  label: 'Account Invitation',
  locale: 'en-US',
  subject: '{{inviter.name}} invited you to {{appName}}',
  bodyHtml: wrap('Set your password', `
<p>Hi {{user.name}},</p>
<p><strong>{{inviter.name}}</strong> ({{inviter.email}}) has created an account for you on {{appName}}, with the email address <strong>{{user.email}}</strong>.</p>
<p>Set your password to start using it. This link expires in {{expiresInMinutes}} minutes.</p>
<p style="margin:24px 0"><a href="{{{setPasswordUrl}}}" style="${buttonStyles}">Set your password</a></p>
<p style="font-size:13px;color:#6b7280">Or copy and paste this URL into your browser:<br><span style="word-break:break-all">{{setPasswordUrl}}</span></p>
<p>If the link has expired, get a new one from the sign-in page: choose "Forgot password?" and enter {{user.email}}. If that does not work, contact {{inviter.name}}.</p>
`, 'You received this email because {{inviter.name}} created an account on {{appName}} for this address.'),
  bodyText: `Hi {{user.name}},

{{inviter.name}} ({{inviter.email}}) has created an account for you on {{appName}}, with the email address {{user.email}}.

Set your password (link expires in {{expiresInMinutes}} minutes):
{{setPasswordUrl}}

If the link has expired, get a new one from the sign-in page: choose "Forgot password?" and enter {{user.email}}. If that does not work, contact {{inviter.name}}.`,
  variables: ACCOUNT_INVITATION_VARIABLES,
  active: true,
  description: 'Sent when an administrator creates an account for someone (the identity import), with the link that sets its first password.',
};

export const AUTH_ACCOUNT_INVITATION_TEMPLATE_ZH_CN: EmailTemplate = {
  ...AUTH_ACCOUNT_INVITATION_TEMPLATE,
  locale: 'zh-CN',
  label: '账号邀请',
  subject: '{{inviter.name}} 邀请您使用 {{appName}}',
  bodyHtml: wrap('设置您的密码', `
<p>{{user.name}} 您好：</p>
<p><strong>{{inviter.name}}</strong>（{{inviter.email}}）已为您创建了 {{appName}} 账号，账号邮箱为 <strong>{{user.email}}</strong>。</p>
<p>请设置密码后开始使用。该链接将在 {{expiresInMinutes}} 分钟后失效。</p>
<p style="margin:24px 0"><a href="{{{setPasswordUrl}}}" style="${buttonStyles}">设置密码</a></p>
<p style="font-size:13px;color:#6b7280">或将以下链接复制到浏览器中打开：<br><span style="word-break:break-all">{{setPasswordUrl}}</span></p>
<p>如果链接已失效，请在登录页点击「忘记密码？」并输入 {{user.email}}，获取新的链接；如仍无法设置，请联系 {{inviter.name}}。</p>
`, '您收到本邮件，是因为 {{inviter.name}} 为此邮箱地址创建了 {{appName}} 账号。'),
  bodyText: `{{user.name}} 您好：

{{inviter.name}}（{{inviter.email}}）已为您创建了 {{appName}} 账号，账号邮箱为 {{user.email}}。

请通过以下链接设置密码（{{expiresInMinutes}} 分钟内有效）：
{{setPasswordUrl}}

如果链接已失效，请在登录页点击「忘记密码？」并输入 {{user.email}}，获取新的链接；如仍无法设置，请联系 {{inviter.name}}。`,
  description: '当管理员为他人创建账号（身份导入）时发送，附带设置初始密码的链接。',
};

export const AUTH_ACCOUNT_INVITATION_TEMPLATE_JA_JP: EmailTemplate = {
  ...AUTH_ACCOUNT_INVITATION_TEMPLATE,
  locale: 'ja-JP',
  label: 'アカウントへの招待',
  subject: '{{inviter.name}} さんから {{appName}} への招待が届いています',
  bodyHtml: wrap('パスワードを設定してください', `
<p>{{user.name}} 様</p>
<p><strong>{{inviter.name}}</strong>（{{inviter.email}}）さんが、メールアドレス <strong>{{user.email}}</strong> で {{appName}} のアカウントを作成しました。</p>
<p>パスワードを設定して、ご利用を開始してください。このリンクは {{expiresInMinutes}} 分後に無効になります。</p>
<p style="margin:24px 0"><a href="{{{setPasswordUrl}}}" style="${buttonStyles}">パスワードを設定</a></p>
<p style="font-size:13px;color:#6b7280">または、次の URL をブラウザーに貼り付けてください：<br><span style="word-break:break-all">{{setPasswordUrl}}</span></p>
<p>リンクの有効期限が切れた場合は、サインイン画面の「パスワードをお忘れですか？」から {{user.email}} を入力して、新しいリンクを受け取ってください。それでも設定できない場合は、{{inviter.name}} さんにお問い合わせください。</p>
`, '{{inviter.name}} さんがこのメールアドレスで {{appName}} のアカウントを作成したため、本メールをお送りしています。'),
  bodyText: `{{user.name}} 様

{{inviter.name}}（{{inviter.email}}）さんが、メールアドレス {{user.email}} で {{appName}} のアカウントを作成しました。

次のリンクからパスワードを設定してください（有効期限 {{expiresInMinutes}} 分）:
{{setPasswordUrl}}

リンクの有効期限が切れた場合は、サインイン画面の「パスワードをお忘れですか？」から {{user.email}} を入力して、新しいリンクを受け取ってください。それでも設定できない場合は、{{inviter.name}} さんにお問い合わせください。`,
  description: '管理者が他のユーザーのアカウントを作成したとき（ID インポート）に、初回パスワードを設定するリンクとともに送信されます。',
};

export const AUTH_ACCOUNT_INVITATION_TEMPLATE_ES_ES: EmailTemplate = {
  ...AUTH_ACCOUNT_INVITATION_TEMPLATE,
  locale: 'es-ES',
  label: 'Invitación a tu cuenta',
  subject: '{{inviter.name}} te ha invitado a {{appName}}',
  bodyHtml: wrap('Establece tu contraseña', `
<p>Hola {{user.name}}:</p>
<p><strong>{{inviter.name}}</strong> ({{inviter.email}}) ha creado una cuenta de {{appName}} para ti, con la dirección de correo <strong>{{user.email}}</strong>.</p>
<p>Establece tu contraseña para empezar a usarla. Este enlace caduca en {{expiresInMinutes}} minutos.</p>
<p style="margin:24px 0"><a href="{{{setPasswordUrl}}}" style="${buttonStyles}">Establecer contraseña</a></p>
<p style="font-size:13px;color:#6b7280">O copia y pega esta URL en tu navegador:<br><span style="word-break:break-all">{{setPasswordUrl}}</span></p>
<p>Si el enlace ha caducado, solicita uno nuevo desde la página de inicio de sesión: elige «¿Olvidaste tu contraseña?» e introduce {{user.email}}. Si así no puedes, ponte en contacto con {{inviter.name}}.</p>
`, 'Recibes este correo porque {{inviter.name}} ha creado una cuenta de {{appName}} para esta dirección.'),
  bodyText: `Hola {{user.name}}:

{{inviter.name}} ({{inviter.email}}) ha creado una cuenta de {{appName}} para ti, con la dirección de correo {{user.email}}.

Establece tu contraseña con este enlace (caduca en {{expiresInMinutes}} minutos):
{{setPasswordUrl}}

Si el enlace ha caducado, solicita uno nuevo desde la página de inicio de sesión: elige «¿Olvidaste tu contraseña?» e introduce {{user.email}}. Si así no puedes, ponte en contacto con {{inviter.name}}.`,
  description: 'Se envía cuando un administrador crea una cuenta para otra persona (la importación de identidades), con el enlace para establecer su primera contraseña.',
};

/** Every locale row of the account-invitation template, in one enumerable list. */
export const AUTH_ACCOUNT_INVITATION_TEMPLATES: EmailTemplate[] = [
  AUTH_ACCOUNT_INVITATION_TEMPLATE,
  AUTH_ACCOUNT_INVITATION_TEMPLATE_ZH_CN,
  AUTH_ACCOUNT_INVITATION_TEMPLATE_JA_JP,
  AUTH_ACCOUNT_INVITATION_TEMPLATE_ES_ES,
];

export const AUTH_TWO_FACTOR_OTP_TEMPLATE: EmailTemplate = {
  name: 'auth.two_factor_otp',
  label: 'Two-Factor Verification Code',
  locale: 'en-US',
  subject: 'Your {{appName}} verification code',
  bodyHtml: wrap('Your verification code', `
<p>Use this code to complete sign-in:</p>
<p style="font-size:32px;font-weight:700;letter-spacing:6px;background:#f3f4f6;padding:16px;text-align:center;border-radius:6px;margin:24px 0">{{otp}}</p>
<p style="color:#6b7280;font-size:13px">This code expires in {{expiresInMinutes}} minutes. If you didn't try to sign in, change your password — your account may be at risk.</p>
`),
  bodyText: `Your {{appName}} verification code: {{otp}}
(expires in {{expiresInMinutes}} minutes)`,
  variables: [
    { name: 'otp', type: 'string', required: true },
    { name: 'expiresInMinutes', type: 'number', required: false },
    { name: 'appName', type: 'string', required: false },
  ],
  active: true,
  description: 'Time-based OTP delivered for two-factor / email-OTP login.',
};

const otpCodeStyles = 'font-size:32px;font-weight:700;letter-spacing:6px;background:#f3f4f6;padding:16px;text-align:center;border-radius:6px;margin:24px 0';

export const AUTH_TWO_FACTOR_OTP_TEMPLATE_ZH_CN: EmailTemplate = {
  ...AUTH_TWO_FACTOR_OTP_TEMPLATE,
  locale: 'zh-CN',
  label: '两步验证码',
  subject: '您的 {{appName}} 验证码',
  bodyHtml: wrap('您的验证码', `
<p>请使用以下验证码完成登录：</p>
<p style="${otpCodeStyles}">{{otp}}</p>
<p style="color:#6b7280;font-size:13px">该验证码将在 {{expiresInMinutes}} 分钟后失效。如果这不是您本人的登录尝试，请立即修改密码——您的账号可能存在风险。</p>
`, FOOTER_ZH_CN),
  bodyText: `您的 {{appName}} 验证码：{{otp}}
（{{expiresInMinutes}} 分钟内有效）`,
  description: '用于两步验证 / 邮箱验证码登录的时效性验证码。',
};

export const AUTH_TWO_FACTOR_OTP_TEMPLATE_JA_JP: EmailTemplate = {
  ...AUTH_TWO_FACTOR_OTP_TEMPLATE,
  locale: 'ja-JP',
  label: '二要素認証コード',
  subject: '{{appName}} の確認コード',
  bodyHtml: wrap('確認コード', `
<p>次のコードを入力してサインインを完了してください：</p>
<p style="${otpCodeStyles}">{{otp}}</p>
<p style="color:#6b7280;font-size:13px">このコードは {{expiresInMinutes}} 分後に無効になります。サインインを試みた覚えがない場合は、アカウントが危険にさらされている可能性があります。パスワードを変更してください。</p>
`, FOOTER_JA_JP),
  bodyText: `{{appName}} の確認コード: {{otp}}
（有効期限 {{expiresInMinutes}} 分）`,
  description: '二要素認証・メール OTP ログインで配信される時限式のワンタイムコードです。',
};

export const AUTH_TWO_FACTOR_OTP_TEMPLATE_ES_ES: EmailTemplate = {
  ...AUTH_TWO_FACTOR_OTP_TEMPLATE,
  locale: 'es-ES',
  label: 'Código de verificación en dos pasos',
  subject: 'Tu código de verificación de {{appName}}',
  bodyHtml: wrap('Tu código de verificación', `
<p>Usa este código para completar el inicio de sesión:</p>
<p style="${otpCodeStyles}">{{otp}}</p>
<p style="color:#6b7280;font-size:13px">Este código caduca en {{expiresInMinutes}} minutos. Si no has intentado iniciar sesión, cambia tu contraseña: tu cuenta podría estar en peligro.</p>
`, FOOTER_ES_ES),
  bodyText: `Tu código de verificación de {{appName}}: {{otp}}
(caduca en {{expiresInMinutes}} minutos)`,
  description: 'Código de un solo uso con caducidad para el inicio de sesión en dos pasos o con OTP por correo.',
};

/** Every locale row of the two-factor OTP template, in one enumerable list. */
export const AUTH_TWO_FACTOR_OTP_TEMPLATES: EmailTemplate[] = [
  AUTH_TWO_FACTOR_OTP_TEMPLATE,
  AUTH_TWO_FACTOR_OTP_TEMPLATE_ZH_CN,
  AUTH_TWO_FACTOR_OTP_TEMPLATE_JA_JP,
  AUTH_TWO_FACTOR_OTP_TEMPLATE_ES_ES,
];

// ───────────────────────────────────────────────────────────────────────────
// auth.email_change_notice — the OLD address's notice (#8019)
// ───────────────────────────────────────────────────────────────────────────
/**
 * Sent to the address an account is being moved AWAY from, the moment
 * `POST /change-email` is accepted. Maintainer ruling 2026-08-12: **notify the
 * old address, do not gate on it** — the change still completes on the NEW
 * address's verification alone, so this mail is a notification and never a
 * step in the flow.
 *
 * Three constraints the wording is bound by, all from that ruling:
 *
 *  - ⛔ **No undo / rollback link.** A one-click revert is a new flow and a new
 *    decision; the notice states the change and hands the reader a support
 *    path, nothing more. The support path is deliberately a *person*
 *    ("contact your administrator"), not a `{{supportUrl}}` hole: no
 *    platform-level support URL exists to fill it, and the template engine has
 *    no conditionals (`template-engine.ts` — no loops, no conditionals, no
 *    partials), so an unfilled optional URL would render as a dangling empty
 *    line in every deployment that never configured one.
 *  - It describes the change as **requested and pending**, because that is
 *    when this mail is sent. The only non-gating seam better-auth 1.7.0-rc.2
 *    offers is request time (see the `changeEmail` config site in
 *    `auth-manager.ts` for the measurement); wording it "your email WAS
 *    changed" would be false for every request nobody ever confirms.
 *  - The footer is overridden: the default one ends "you can safely ignore
 *    this message", which is the opposite of true here.
 *
 * `{{user.email}}` is the RECIPIENT — the old address, still the account's
 * email at send time — and `{{newEmail}}` the address it would move to.
 */
const EMAIL_CHANGE_NOTICE_VARIABLES: EmailTemplate['variables'] = [
  { name: 'user.name', type: 'string', required: false, description: 'Recipient display name' },
  { name: 'user.email', type: 'string', required: true, description: 'The CURRENT (old) account email — the recipient' },
  { name: 'newEmail', type: 'string', required: true, description: 'The address the account would move to' },
  { name: 'appName', type: 'string', required: false, description: 'Product/app name (brand override)' },
];

export const AUTH_EMAIL_CHANGE_NOTICE_TEMPLATE: EmailTemplate = {
  name: 'auth.email_change_notice',
  label: 'Email Change Notice (previous address)',
  locale: 'en-US',
  subject: 'Security notice: the email address on your {{appName}} account is being changed',
  bodyHtml: wrap(
    'Your account email is being changed',
    `
<p>Hi {{user.name}},</p>
<p>A signed-in session on your {{appName}} account requested to change the account email address from <strong>{{user.email}}</strong> to <strong>{{newEmail}}</strong>.</p>
<p>The change takes effect once <strong>{{newEmail}}</strong> is verified. You do not need to do anything to allow it — this message is a notification, not an approval request.</p>
<p style="margin:24px 0;padding:16px;background:#fef2f2;border-left:4px solid #dc2626;border-radius:4px"><strong>If you did not request this, your account may be compromised.</strong> Contact your {{appName}} administrator or support team immediately, and change your password to end other sessions.</p>
`,
    'You received this email because the address on your {{appName}} account is being changed.<br>This notice was sent to the previous address on the account.',
  ),
  bodyText: `Hi {{user.name}},

A signed-in session on your {{appName}} account requested to change the account
email address from {{user.email}} to {{newEmail}}.

The change takes effect once {{newEmail}} is verified. You do not need to do
anything to allow it — this message is a notification, not an approval request.

If you did not request this, your account may be compromised. Contact your
{{appName}} administrator or support team immediately, and change your password
to end other sessions.`,
  variables: EMAIL_CHANGE_NOTICE_VARIABLES,
  active: true,
  description: 'Sent to the PREVIOUS address when a change-email request is accepted, so a hijacked session cannot move the account identity unannounced. Notification only — never gates the change.',
};

export const AUTH_EMAIL_CHANGE_NOTICE_TEMPLATE_ZH_CN: EmailTemplate = {
  ...AUTH_EMAIL_CHANGE_NOTICE_TEMPLATE,
  locale: 'zh-CN',
  label: '邮箱变更通知（原地址）',
  subject: '安全通知：您的 {{appName}} 账号邮箱正在被变更',
  bodyHtml: wrap(
    '您的账号邮箱正在被变更',
    `
<p>{{user.name}} 您好：</p>
<p>您的 {{appName}} 账号上有一个已登录会话请求将账号邮箱从 <strong>{{user.email}}</strong> 变更为 <strong>{{newEmail}}</strong>。</p>
<p>该变更将在 <strong>{{newEmail}}</strong> 完成验证后生效。您无需做任何操作即可放行——本邮件仅为通知，不是审批请求。</p>
<p style="margin:24px 0;padding:16px;background:#fef2f2;border-left:4px solid #dc2626;border-radius:4px"><strong>如果这不是您本人的操作，您的账号可能已被入侵。</strong>请立即联系您的 {{appName}} 管理员或支持团队，并修改密码以结束其他会话。</p>
`,
    '您收到本邮件，是因为您的 {{appName}} 账号邮箱正在被变更。<br>本通知已发送至账号变更前的邮箱地址。',
  ),
  bodyText: `{{user.name}} 您好：

您的 {{appName}} 账号上有一个已登录会话请求将账号邮箱从 {{user.email}}
变更为 {{newEmail}}。

该变更将在 {{newEmail}} 完成验证后生效。您无需做任何操作即可放行——本邮件仅为
通知，不是审批请求。

如果这不是您本人的操作，您的账号可能已被入侵。请立即联系您的 {{appName}} 管理员
或支持团队，并修改密码以结束其他会话。`,
  description: '在接受变更邮箱请求时发送至原邮箱地址，使被劫持的会话无法在原邮箱不知情的情况下转移账号身份。仅为通知，绝不阻断变更流程。',
};

export const AUTH_EMAIL_CHANGE_NOTICE_TEMPLATE_JA_JP: EmailTemplate = {
  ...AUTH_EMAIL_CHANGE_NOTICE_TEMPLATE,
  locale: 'ja-JP',
  label: 'メールアドレス変更のお知らせ（変更前のアドレス）',
  subject: 'セキュリティ通知: {{appName}} アカウントのメールアドレスが変更されようとしています',
  bodyHtml: wrap(
    'アカウントのメールアドレスが変更されようとしています',
    `
<p>{{user.name}} 様</p>
<p>{{appName}} アカウントにログイン中のセッションから、アカウントのメールアドレスを <strong>{{user.email}}</strong> から <strong>{{newEmail}}</strong> へ変更する要求がありました。</p>
<p>この変更は <strong>{{newEmail}}</strong> の確認が完了した時点で有効になります。許可するために必要な操作はありません。本メールは通知であり、承認の依頼ではありません。</p>
<p style="margin:24px 0;padding:16px;background:#fef2f2;border-left:4px solid #dc2626;border-radius:4px"><strong>心当たりがない場合、アカウントが不正利用されている可能性があります。</strong>直ちに {{appName}} の管理者またはサポートへご連絡のうえ、パスワードを変更して他のセッションを終了してください。</p>
`,
    '{{appName}} アカウントのメールアドレスが変更されようとしているため、本メールをお送りしています。<br>この通知は変更前のアドレス宛に送信されました。',
  ),
  bodyText: `{{user.name}} 様

{{appName}} アカウントにログイン中のセッションから、アカウントのメールアドレスを
{{user.email}} から {{newEmail}} へ変更する要求がありました。

この変更は {{newEmail}} の確認が完了した時点で有効になります。許可するために必要な
操作はありません。本メールは通知であり、承認の依頼ではありません。

心当たりがない場合、アカウントが不正利用されている可能性があります。直ちに
{{appName}} の管理者またはサポートへご連絡のうえ、パスワードを変更して他の
セッションを終了してください。`,
  description: '変更メールの要求が受理された際に変更前のアドレスへ送信され、乗っ取られたセッションが元のアドレスに知られないままアカウントの識別情報を移せないようにします。通知のみで、変更を妨げることはありません。',
};

export const AUTH_EMAIL_CHANGE_NOTICE_TEMPLATE_ES_ES: EmailTemplate = {
  ...AUTH_EMAIL_CHANGE_NOTICE_TEMPLATE,
  locale: 'es-ES',
  label: 'Aviso de cambio de correo (dirección anterior)',
  subject: 'Aviso de seguridad: se está cambiando el correo de tu cuenta de {{appName}}',
  bodyHtml: wrap(
    'Se está cambiando el correo de tu cuenta',
    `
<p>Hola {{user.name}}:</p>
<p>Una sesión iniciada en tu cuenta de {{appName}} ha solicitado cambiar la dirección de correo de la cuenta de <strong>{{user.email}}</strong> a <strong>{{newEmail}}</strong>.</p>
<p>El cambio se aplicará cuando se verifique <strong>{{newEmail}}</strong>. No necesitas hacer nada para permitirlo: este mensaje es una notificación, no una solicitud de aprobación.</p>
<p style="margin:24px 0;padding:16px;background:#fef2f2;border-left:4px solid #dc2626;border-radius:4px"><strong>Si no has solicitado este cambio, tu cuenta podría estar comprometida.</strong> Ponte en contacto de inmediato con el administrador o el equipo de soporte de {{appName}} y cambia tu contraseña para cerrar las demás sesiones.</p>
`,
    'Recibes este correo porque se está cambiando la dirección de tu cuenta de {{appName}}.<br>Este aviso se ha enviado a la dirección anterior de la cuenta.',
  ),
  bodyText: `Hola {{user.name}}:

Una sesión iniciada en tu cuenta de {{appName}} ha solicitado cambiar la
dirección de correo de la cuenta de {{user.email}} a {{newEmail}}.

El cambio se aplicará cuando se verifique {{newEmail}}. No necesitas hacer nada
para permitirlo: este mensaje es una notificación, no una solicitud de
aprobación.

Si no has solicitado este cambio, tu cuenta podría estar comprometida. Ponte en
contacto de inmediato con el administrador o el equipo de soporte de {{appName}}
y cambia tu contraseña para cerrar las demás sesiones.`,
  description: 'Se envía a la dirección ANTERIOR cuando se acepta una solicitud de cambio de correo, para que una sesión secuestrada no pueda trasladar la identidad de la cuenta sin aviso. Solo notificación; nunca bloquea el cambio.',
};

/**
 * Every locale row of the change-email notice, in one list so the
 * `(name, locale)` set is enumerable rather than re-derived per call site.
 */
export const AUTH_EMAIL_CHANGE_NOTICE_TEMPLATES: EmailTemplate[] = [
  AUTH_EMAIL_CHANGE_NOTICE_TEMPLATE,
  AUTH_EMAIL_CHANGE_NOTICE_TEMPLATE_ZH_CN,
  AUTH_EMAIL_CHANGE_NOTICE_TEMPLATE_JA_JP,
  AUTH_EMAIL_CHANGE_NOTICE_TEMPLATE_ES_ES,
];

// ───────────────────────────────────────────────────────────────────────────
// auth.existing_account_sign_up — a sign-up for an address that has an account
// ───────────────────────────────────────────────────────────────────────────
/**
 * Sent to an address that already has an account when someone signs up with
 * it, under the `open` and `email_domain` audience postures (ruling 1B on
 * #25040). The sign-up answers exactly as a new one would, so it does not tell
 * the caller the address is registered; this mail tells the address's holder
 * instead, and points them to sign-in or password reset. `@objectstack/plugin-auth`
 * sends it only while the mail transport really delivers — otherwise the
 * sign-up keeps its explicit refusal.
 *
 * What the wording is bound by:
 *
 *  - **It reports an attempt, nothing more.** No account was created and
 *    nothing on the existing one changed, and the body says both, because the
 *    reader who did not sign up needs to know their account is untouched.
 *  - ⛔ **No token, no one-click reset.** `{{resetPasswordUrl}}` is the
 *    Console's forgot-password PAGE, where the holder asks for a reset
 *    themselves: a reset credential mailed because a stranger typed this
 *    address would be a reset nobody asked for.
 *  - The default footer stands ("if this wasn't you, you can safely ignore
 *    this message") because it is true here: ignoring it changes nothing.
 *
 * `{{user.email}}` is the RECIPIENT — the existing account's address.
 */
const EXISTING_ACCOUNT_SIGN_UP_VARIABLES: EmailTemplate['variables'] = [
  { name: 'user.name', type: 'string', required: false, description: 'Recipient display name' },
  { name: 'user.email', type: 'string', required: true, description: 'The existing account\'s email address — the recipient' },
  { name: 'signInUrl', type: 'url', required: true, description: 'The sign-in page' },
  { name: 'resetPasswordUrl', type: 'url', required: true, description: 'The forgot-password page (no token)' },
  { name: 'appName', type: 'string', required: false, description: 'Product/app name (brand override)' },
];

const linkStyles = 'color:#2563eb';

export const AUTH_EXISTING_ACCOUNT_SIGN_UP_TEMPLATE: EmailTemplate = {
  name: 'auth.existing_account_sign_up',
  label: 'Sign-up Attempt for an Existing Account',
  locale: 'en-US',
  subject: 'You already have an account on {{appName}}',
  bodyHtml: wrap('You already have an account', `
<p>Hi {{user.name}},</p>
<p>Someone just tried to create a new {{appName}} account with <strong>{{user.email}}</strong>. This address already has an account, so no new account was created and nothing on your account has changed.</p>
<p>If it was you, sign in with your existing account:</p>
<p style="margin:24px 0"><a href="{{{signInUrl}}}" style="${buttonStyles}">Sign in</a></p>
<p>Forgotten your password? <a href="{{{resetPasswordUrl}}}" style="${linkStyles}">Reset it here</a>.</p>
<p style="font-size:13px;color:#6b7280">Or copy and paste these URLs into your browser:<br>Sign in: <span style="word-break:break-all">{{signInUrl}}</span><br>Reset your password: <span style="word-break:break-all">{{resetPasswordUrl}}</span></p>
`),
  bodyText: `Hi {{user.name}},

Someone just tried to create a new {{appName}} account with {{user.email}}.
This address already has an account, so no new account was created and nothing
on your account has changed.

If it was you, sign in with your existing account:
{{signInUrl}}

Forgotten your password? Reset it here:
{{resetPasswordUrl}}

If this wasn't you, you can safely ignore this message.`,
  variables: EXISTING_ACCOUNT_SIGN_UP_VARIABLES,
  active: true,
  description: 'Sent to an address that already has an account when someone signs up with it (audience postures open and email_domain, while mail is delivered), so the sign-up answer does not reveal the account and its holder learns of the attempt.',
};

export const AUTH_EXISTING_ACCOUNT_SIGN_UP_TEMPLATE_ZH_CN: EmailTemplate = {
  ...AUTH_EXISTING_ACCOUNT_SIGN_UP_TEMPLATE,
  locale: 'zh-CN',
  label: '已有账号的注册尝试',
  subject: '您已拥有 {{appName}} 账号',
  bodyHtml: wrap('您已拥有账号', `
<p>{{user.name}} 您好：</p>
<p>刚刚有人尝试使用 <strong>{{user.email}}</strong> 注册新的 {{appName}} 账号。该邮箱地址已有账号，因此没有创建新账号，您的账号也没有任何变化。</p>
<p>如果这是您本人的操作，请使用现有账号登录：</p>
<p style="margin:24px 0"><a href="{{{signInUrl}}}" style="${buttonStyles}">登录</a></p>
<p>忘记密码？<a href="{{{resetPasswordUrl}}}" style="${linkStyles}">点此重置密码</a>。</p>
<p style="font-size:13px;color:#6b7280">或将以下链接复制到浏览器中打开：<br>登录：<span style="word-break:break-all">{{signInUrl}}</span><br>重置密码：<span style="word-break:break-all">{{resetPasswordUrl}}</span></p>
`, FOOTER_ZH_CN),
  bodyText: `{{user.name}} 您好：

刚刚有人尝试使用 {{user.email}} 注册新的 {{appName}} 账号。该邮箱地址已有账号，
因此没有创建新账号，您的账号也没有任何变化。

如果这是您本人的操作，请使用现有账号登录：
{{signInUrl}}

忘记密码？请在此重置密码：
{{resetPasswordUrl}}

如果这不是您本人的操作，可以放心忽略本邮件。`,
  description: '当有人使用已有账号的邮箱地址注册时发送至该地址（open 与 email_domain 准入模式，且邮件确实可投递时），使注册应答不透露该账号的存在，并让账号持有人得知这次尝试。',
};

export const AUTH_EXISTING_ACCOUNT_SIGN_UP_TEMPLATE_JA_JP: EmailTemplate = {
  ...AUTH_EXISTING_ACCOUNT_SIGN_UP_TEMPLATE,
  locale: 'ja-JP',
  label: '既存アカウントのアドレスでの登録の試み',
  subject: '{{appName}} のアカウントはすでにお持ちです',
  bodyHtml: wrap('アカウントはすでにお持ちです', `
<p>{{user.name}} 様</p>
<p>先ほど、<strong>{{user.email}}</strong> で {{appName}} の新しいアカウントを作成しようとする操作がありました。このアドレスにはすでにアカウントがあるため、新しいアカウントは作成されておらず、お客様のアカウントにも変更はありません。</p>
<p>ご本人による操作の場合は、既存のアカウントでサインインしてください。</p>
<p style="margin:24px 0"><a href="{{{signInUrl}}}" style="${buttonStyles}">サインイン</a></p>
<p>パスワードをお忘れの場合は、<a href="{{{resetPasswordUrl}}}" style="${linkStyles}">こちらから再設定</a>してください。</p>
<p style="font-size:13px;color:#6b7280">または、次の URL をブラウザーに貼り付けてください：<br>サインイン: <span style="word-break:break-all">{{signInUrl}}</span><br>パスワードの再設定: <span style="word-break:break-all">{{resetPasswordUrl}}</span></p>
`, FOOTER_JA_JP),
  bodyText: `{{user.name}} 様

先ほど、{{user.email}} で {{appName}} の新しいアカウントを作成しようとする操作が
ありました。このアドレスにはすでにアカウントがあるため、新しいアカウントは作成
されておらず、お客様のアカウントにも変更はありません。

ご本人による操作の場合は、既存のアカウントでサインインしてください:
{{signInUrl}}

パスワードをお忘れの場合は、こちらから再設定してください:
{{resetPasswordUrl}}

心当たりがない場合は、本メールを破棄していただいて問題ありません。`,
  description: '既存アカウントのメールアドレスで登録が試みられたときに、そのアドレス宛に送信されます（オーディエンスのポスチャーが open または email_domain で、メールが実際に配信される場合）。登録の応答からアカウントの存在が分からないようにしつつ、アカウントの所有者に試みを知らせます。',
};

export const AUTH_EXISTING_ACCOUNT_SIGN_UP_TEMPLATE_ES_ES: EmailTemplate = {
  ...AUTH_EXISTING_ACCOUNT_SIGN_UP_TEMPLATE,
  locale: 'es-ES',
  label: 'Intento de registro con una cuenta existente',
  subject: 'Ya tienes una cuenta de {{appName}}',
  bodyHtml: wrap('Ya tienes una cuenta', `
<p>Hola {{user.name}}:</p>
<p>Alguien acaba de intentar crear una cuenta nueva de {{appName}} con <strong>{{user.email}}</strong>. Esta dirección ya tiene una cuenta, así que no se ha creado ninguna cuenta nueva y no ha cambiado nada en tu cuenta.</p>
<p>Si has sido tú, inicia sesión con tu cuenta actual:</p>
<p style="margin:24px 0"><a href="{{{signInUrl}}}" style="${buttonStyles}">Iniciar sesión</a></p>
<p>¿Has olvidado tu contraseña? <a href="{{{resetPasswordUrl}}}" style="${linkStyles}">Restablécela aquí</a>.</p>
<p style="font-size:13px;color:#6b7280">O copia y pega estas URL en tu navegador:<br>Iniciar sesión: <span style="word-break:break-all">{{signInUrl}}</span><br>Restablecer la contraseña: <span style="word-break:break-all">{{resetPasswordUrl}}</span></p>
`, FOOTER_ES_ES),
  bodyText: `Hola {{user.name}}:

Alguien acaba de intentar crear una cuenta nueva de {{appName}} con
{{user.email}}. Esta dirección ya tiene una cuenta, así que no se ha creado
ninguna cuenta nueva y no ha cambiado nada en tu cuenta.

Si has sido tú, inicia sesión con tu cuenta actual:
{{signInUrl}}

¿Has olvidado tu contraseña? Restablécela aquí:
{{resetPasswordUrl}}

Si no has sido tú, puedes ignorar este mensaje con tranquilidad.`,
  description: 'Se envía a una dirección que ya tiene una cuenta cuando alguien se registra con ella (posturas de audiencia open y email_domain, mientras el correo se entrega de verdad), para que la respuesta del registro no revele la cuenta y su titular sepa del intento.',
};

/**
 * Every locale row of the existing-account sign-up notice, in one list so the
 * `(name, locale)` set is enumerable rather than re-derived per call site.
 */
export const AUTH_EXISTING_ACCOUNT_SIGN_UP_TEMPLATES: EmailTemplate[] = [
  AUTH_EXISTING_ACCOUNT_SIGN_UP_TEMPLATE,
  AUTH_EXISTING_ACCOUNT_SIGN_UP_TEMPLATE_ZH_CN,
  AUTH_EXISTING_ACCOUNT_SIGN_UP_TEMPLATE_JA_JP,
  AUTH_EXISTING_ACCOUNT_SIGN_UP_TEMPLATE_ES_ES,
];

// ───────────────────────────────────────────────────────────────────────────
// auth.password_changed_notice — what a password change leaves active
// ───────────────────────────────────────────────────────────────────────────
/**
 * Sent to the account's own address when its password was CHANGED
 * (`POST /change-password`, which proves the current password) and the
 * account still holds an API key, a linked sign-in account, an authorized
 * app, an enabled OAuth application it registered or an active SCIM
 * credential it minted. A password reset ends them; a change ends none, so
 * the owner is reminded what stayed active, and told that a reset is the way
 * to end it all.
 *
 * The template engine has no loops or conditionals, so each list arrives as
 * one prepared string (names joined with commas, or a dash when empty) beside
 * its count. The footer is overridden: "you can safely ignore this message"
 * is not true of a change the owner did not make.
 */
const PASSWORD_CHANGED_NOTICE_VARIABLES: EmailTemplate['variables'] = [
  { name: 'user.name', type: 'string', required: false, description: 'Recipient display name' },
  { name: 'user.email', type: 'string', required: true, description: 'The account email — the recipient' },
  { name: 'apiKeyCount', type: 'number', required: true, description: 'How many API keys of the account are still active' },
  { name: 'apiKeys', type: 'string', required: true, description: 'Their names, comma-separated, or a dash when there are none' },
  { name: 'signInAccountCount', type: 'number', required: true, description: 'How many sign-in accounts other than the password are still linked' },
  { name: 'signInAccounts', type: 'string', required: true, description: 'Their providers, comma-separated, or a dash when there are none' },
  { name: 'authorizedAppCount', type: 'number', required: true, description: 'How many apps the account authorized are still authorized' },
  { name: 'authorizedApps', type: 'string', required: true, description: 'Their names, comma-separated, or a dash when there are none' },
  { name: 'ownedAppCount', type: 'number', required: true, description: 'How many OAuth applications the account registered are still enabled' },
  { name: 'ownedApps', type: 'string', required: true, description: 'Their names, comma-separated, or a dash when there are none' },
  { name: 'scimCredentialCount', type: 'number', required: true, description: 'How many SCIM provisioning credentials the account minted are still active' },
  { name: 'scimCredentials', type: 'string', required: true, description: 'Their connections, comma-separated, or a dash when there are none' },
  { name: 'appName', type: 'string', required: false, description: 'Product/app name (brand override)' },
];

export const AUTH_PASSWORD_CHANGED_NOTICE_TEMPLATE: EmailTemplate = {
  name: 'auth.password_changed_notice',
  label: 'Password Changed Notice (what stays active)',
  locale: 'en-US',
  subject: 'Your {{appName}} password was changed: your API keys, linked sign-ins and authorized apps stay active',
  bodyHtml: wrap(
    'Your password was changed',
    `
<p>Hi {{user.name}},</p>
<p>The password of your {{appName}} account (<strong>{{user.email}}</strong>) was changed. A password change does not end the other ways into your account. These stay active:</p>
<ul>
<li>API keys ({{apiKeyCount}}): {{apiKeys}}</li>
<li>Linked sign-in accounts ({{signInAccountCount}}): {{signInAccounts}}</li>
<li>Authorized apps ({{authorizedAppCount}}): {{authorizedApps}}</li>
<li>OAuth applications you registered ({{ownedAppCount}}): {{ownedApps}}</li>
<li>SCIM provisioning credentials you minted ({{scimCredentialCount}}): {{scimCredentials}}</li>
</ul>
<p>Revoke any API key you do not use from the API Keys list, unlink any sign-in account you do not recognise, withdraw any app you no longer use, delete any OAuth application you registered and no longer use, and revoke any SCIM credential you no longer need.</p>
<p style="margin:24px 0;padding:16px;background:#fef2f2;border-left:4px solid #dc2626;border-radius:4px"><strong>If you did not change your password, reset it.</strong> A password reset ends every API key, every linked sign-in account and every authorized app of the account, as well as its sessions, disables the OAuth applications it registered and revokes the SCIM credentials it minted. Then contact your {{appName}} administrator.</p>
`,
    'You received this email because the password of your {{appName}} account was changed.',
  ),
  bodyText: `Hi {{user.name}},

The password of your {{appName}} account ({{user.email}}) was changed. A
password change does not end the other ways into your account. These stay
active:

- API keys ({{apiKeyCount}}): {{apiKeys}}
- Linked sign-in accounts ({{signInAccountCount}}): {{signInAccounts}}
- Authorized apps ({{authorizedAppCount}}): {{authorizedApps}}
- OAuth applications you registered ({{ownedAppCount}}): {{ownedApps}}
- SCIM provisioning credentials you minted ({{scimCredentialCount}}): {{scimCredentials}}

Revoke any API key you do not use from the API Keys list, unlink any sign-in
account you do not recognise, withdraw any app you no longer use, delete any
OAuth application you registered and no longer use, and revoke any SCIM
credential you no longer need.

If you did not change your password, reset it. A password reset ends every API
key, every linked sign-in account and every authorized app of the account, as
well as its sessions, disables the OAuth applications it registered and
revokes the SCIM credentials it minted. Then contact your {{appName}}
administrator.`,
  variables: PASSWORD_CHANGED_NOTICE_VARIABLES,
  active: true,
  description: 'Sent to the account when its password was changed and it still holds API keys, linked sign-in accounts, authorized apps, OAuth applications it registered or SCIM credentials it minted, which a change, unlike a reset, does not end. Notification only.',
};

export const AUTH_PASSWORD_CHANGED_NOTICE_TEMPLATE_ZH_CN: EmailTemplate = {
  ...AUTH_PASSWORD_CHANGED_NOTICE_TEMPLATE,
  locale: 'zh-CN',
  label: '密码修改通知（仍然有效的访问）',
  subject: '您的 {{appName}} 密码已修改：API 密钥、已关联的登录方式与已授权的应用仍然有效',
  bodyHtml: wrap(
    '您的密码已修改',
    `
<p>{{user.name}} 您好：</p>
<p>您的 {{appName}} 账号（<strong>{{user.email}}</strong>）的密码已修改。修改密码不会结束进入账号的其他方式，以下仍然有效：</p>
<ul>
<li>API 密钥（{{apiKeyCount}}）：{{apiKeys}}</li>
<li>已关联的登录账号（{{signInAccountCount}}）：{{signInAccounts}}</li>
<li>已授权的应用（{{authorizedAppCount}}）：{{authorizedApps}}</li>
<li>您注册的 OAuth 应用（{{ownedAppCount}}）：{{ownedApps}}</li>
<li>您生成的 SCIM 同步凭据（{{scimCredentialCount}}）：{{scimCredentials}}</li>
</ul>
<p>请在 API 密钥列表中撤销不再使用的密钥，解除您不认识的登录账号的关联，撤回不再使用的应用的授权，删除不再使用的、您注册的 OAuth 应用，并吊销不再需要的 SCIM 凭据。</p>
<p style="margin:24px 0;padding:16px;background:#fef2f2;border-left:4px solid #dc2626;border-radius:4px"><strong>如果不是您本人修改了密码，请重置密码。</strong>重置密码会结束账号的全部 API 密钥、全部已关联的登录账号、全部已授权的应用以及全部会话，停用账号注册的 OAuth 应用，并吊销账号生成的 SCIM 凭据。随后请联系您的 {{appName}} 管理员。</p>
`,
    '您收到本邮件，是因为您的 {{appName}} 账号密码已修改。',
  ),
  bodyText: `{{user.name}} 您好：

您的 {{appName}} 账号（{{user.email}}）的密码已修改。修改密码不会结束进入账号的
其他方式，以下仍然有效：

- API 密钥（{{apiKeyCount}}）：{{apiKeys}}
- 已关联的登录账号（{{signInAccountCount}}）：{{signInAccounts}}
- 已授权的应用（{{authorizedAppCount}}）：{{authorizedApps}}
- 您注册的 OAuth 应用（{{ownedAppCount}}）：{{ownedApps}}
- 您生成的 SCIM 同步凭据（{{scimCredentialCount}}）：{{scimCredentials}}

请在 API 密钥列表中撤销不再使用的密钥，解除您不认识的登录账号的关联，撤回不再
使用的应用的授权，删除不再使用的、您注册的 OAuth 应用，并吊销不再需要的 SCIM
凭据。

如果不是您本人修改了密码，请重置密码。重置密码会结束账号的全部 API 密钥、全部
已关联的登录账号、全部已授权的应用以及全部会话，停用账号注册的 OAuth 应用，并
吊销账号生成的 SCIM 凭据。随后请联系您的 {{appName}} 管理员。`,
  description: '账号密码被修改且账号仍持有 API 密钥、已关联的登录账号、已授权的应用、其注册的 OAuth 应用或其生成的 SCIM 凭据时发送：与重置不同，修改密码不会结束它们。仅为通知。',
};

export const AUTH_PASSWORD_CHANGED_NOTICE_TEMPLATE_JA_JP: EmailTemplate = {
  ...AUTH_PASSWORD_CHANGED_NOTICE_TEMPLATE,
  locale: 'ja-JP',
  label: 'パスワード変更のお知らせ（引き続き有効なアクセス）',
  subject: '{{appName}} のパスワードが変更されました: API キー、連携済みのサインイン、承認済みのアプリは引き続き有効です',
  bodyHtml: wrap(
    'パスワードが変更されました',
    `
<p>{{user.name}} 様</p>
<p>{{appName}} アカウント（<strong>{{user.email}}</strong>）のパスワードが変更されました。パスワードの変更では、アカウントへのその他のアクセス手段は終了しません。次のものは引き続き有効です。</p>
<ul>
<li>API キー（{{apiKeyCount}}）: {{apiKeys}}</li>
<li>連携済みのサインイン アカウント（{{signInAccountCount}}）: {{signInAccounts}}</li>
<li>承認済みのアプリ（{{authorizedAppCount}}）: {{authorizedApps}}</li>
<li>登録した OAuth アプリケーション（{{ownedAppCount}}）: {{ownedApps}}</li>
<li>発行した SCIM プロビジョニング資格情報（{{scimCredentialCount}}）: {{scimCredentials}}</li>
</ul>
<p>使用していない API キーは API キー一覧から失効させ、心当たりのないサインイン アカウントは連携を解除し、使用していないアプリは承認を取り消し、使用していない登録済み OAuth アプリケーションは削除し、不要になった SCIM 資格情報は失効させてください。</p>
<p style="margin:24px 0;padding:16px;background:#fef2f2;border-left:4px solid #dc2626;border-radius:4px"><strong>パスワードを変更した覚えがない場合は、パスワードをリセットしてください。</strong>パスワードのリセットでは、アカウントのすべての API キー、すべての連携済みサインイン アカウント、すべての承認済みアプリ、およびすべてのセッションが終了し、アカウントが登録した OAuth アプリケーションは無効化され、発行した SCIM 資格情報は失効します。そのうえで {{appName}} の管理者へご連絡ください。</p>
`,
    '{{appName}} アカウントのパスワードが変更されたため、本メールをお送りしています。',
  ),
  bodyText: `{{user.name}} 様

{{appName}} アカウント（{{user.email}}）のパスワードが変更されました。パスワードの
変更では、アカウントへのその他のアクセス手段は終了しません。次のものは引き続き
有効です。

- API キー（{{apiKeyCount}}）: {{apiKeys}}
- 連携済みのサインイン アカウント（{{signInAccountCount}}）: {{signInAccounts}}
- 承認済みのアプリ（{{authorizedAppCount}}）: {{authorizedApps}}
- 登録した OAuth アプリケーション（{{ownedAppCount}}）: {{ownedApps}}
- 発行した SCIM プロビジョニング資格情報（{{scimCredentialCount}}）: {{scimCredentials}}

使用していない API キーは API キー一覧から失効させ、心当たりのないサインイン
アカウントは連携を解除し、使用していないアプリは承認を取り消し、使用していない
登録済み OAuth アプリケーションは削除し、不要になった SCIM 資格情報は失効させて
ください。

パスワードを変更した覚えがない場合は、パスワードをリセットしてください。パスワードの
リセットでは、アカウントのすべての API キー、すべての連携済みサインイン アカウント、
すべての承認済みアプリ、およびすべてのセッションが終了し、アカウントが登録した
OAuth アプリケーションは無効化され、発行した SCIM 資格情報は失効します。そのうえで
{{appName}} の管理者へご連絡ください。`,
  description: 'パスワードが変更され、アカウントが API キー、連携済みのサインイン アカウント、承認済みのアプリ、登録した OAuth アプリケーション、または発行した SCIM 資格情報を保持しているときに送信されます。リセットと異なり、変更ではこれらは終了しません。通知のみです。',
};

export const AUTH_PASSWORD_CHANGED_NOTICE_TEMPLATE_ES_ES: EmailTemplate = {
  ...AUTH_PASSWORD_CHANGED_NOTICE_TEMPLATE,
  locale: 'es-ES',
  label: 'Aviso de cambio de contraseña (lo que sigue activo)',
  subject: 'Se ha cambiado tu contraseña de {{appName}}: tus claves de API, inicios de sesión vinculados y aplicaciones autorizadas siguen activos',
  bodyHtml: wrap(
    'Se ha cambiado tu contraseña',
    `
<p>Hola {{user.name}}:</p>
<p>Se ha cambiado la contraseña de tu cuenta de {{appName}} (<strong>{{user.email}}</strong>). Un cambio de contraseña no cierra las demás formas de entrar en tu cuenta. Estas siguen activas:</p>
<ul>
<li>Claves de API ({{apiKeyCount}}): {{apiKeys}}</li>
<li>Cuentas de inicio de sesión vinculadas ({{signInAccountCount}}): {{signInAccounts}}</li>
<li>Aplicaciones autorizadas ({{authorizedAppCount}}): {{authorizedApps}}</li>
<li>Aplicaciones OAuth que registraste ({{ownedAppCount}}): {{ownedApps}}</li>
<li>Credenciales SCIM de aprovisionamiento que emitiste ({{scimCredentialCount}}): {{scimCredentials}}</li>
</ul>
<p>Revoca desde la lista de claves de API las que no uses, desvincula las cuentas de inicio de sesión que no reconozcas, retira la autorización a las aplicaciones que ya no uses, elimina las aplicaciones OAuth que registraste y ya no uses, y revoca las credenciales SCIM que ya no necesites.</p>
<p style="margin:24px 0;padding:16px;background:#fef2f2;border-left:4px solid #dc2626;border-radius:4px"><strong>Si no has cambiado tu contraseña, restablécela.</strong> Al restablecer la contraseña se cierran todas las claves de API, todas las cuentas de inicio de sesión vinculadas y todas las aplicaciones autorizadas de la cuenta, además de sus sesiones, se desactivan las aplicaciones OAuth que registró y se revocan las credenciales SCIM que emitió. Después, ponte en contacto con el administrador de {{appName}}.</p>
`,
    'Recibes este correo porque se ha cambiado la contraseña de tu cuenta de {{appName}}.',
  ),
  bodyText: `Hola {{user.name}}:

Se ha cambiado la contraseña de tu cuenta de {{appName}} ({{user.email}}). Un
cambio de contraseña no cierra las demás formas de entrar en tu cuenta. Estas
siguen activas:

- Claves de API ({{apiKeyCount}}): {{apiKeys}}
- Cuentas de inicio de sesión vinculadas ({{signInAccountCount}}): {{signInAccounts}}
- Aplicaciones autorizadas ({{authorizedAppCount}}): {{authorizedApps}}
- Aplicaciones OAuth que registraste ({{ownedAppCount}}): {{ownedApps}}
- Credenciales SCIM de aprovisionamiento que emitiste ({{scimCredentialCount}}): {{scimCredentials}}

Revoca desde la lista de claves de API las que no uses, desvincula las cuentas
de inicio de sesión que no reconozcas, retira la autorización a las
aplicaciones que ya no uses, elimina las aplicaciones OAuth que registraste y
ya no uses, y revoca las credenciales SCIM que ya no necesites.

Si no has cambiado tu contraseña, restablécela. Al restablecer la contraseña se
cierran todas las claves de API, todas las cuentas de inicio de sesión
vinculadas y todas las aplicaciones autorizadas de la cuenta, además de sus
sesiones, se desactivan las aplicaciones OAuth que registró y se revocan las
credenciales SCIM que emitió. Después, ponte en contacto con el administrador
de {{appName}}.`,
  description: 'Se envía a la cuenta cuando se cambia su contraseña y aún tiene claves de API, cuentas de inicio de sesión vinculadas, aplicaciones autorizadas, aplicaciones OAuth que registró o credenciales SCIM que emitió, que un cambio, a diferencia de un restablecimiento, no cierra. Solo notificación.',
};

/**
 * Every locale row of the password-changed notice, in one list so the
 * `(name, locale)` set is enumerable rather than re-derived per call site.
 */
export const AUTH_PASSWORD_CHANGED_NOTICE_TEMPLATES: EmailTemplate[] = [
  AUTH_PASSWORD_CHANGED_NOTICE_TEMPLATE,
  AUTH_PASSWORD_CHANGED_NOTICE_TEMPLATE_ZH_CN,
  AUTH_PASSWORD_CHANGED_NOTICE_TEMPLATE_JA_JP,
  AUTH_PASSWORD_CHANGED_NOTICE_TEMPLATE_ES_ES,
];

// ───────────────────────────────────────────────────────────────────────────
// auth.password_reset_notice — what a password reset ended, and what it kept
// ───────────────────────────────────────────────────────────────────────────
/**
 * Sent to the account's own address once a self-service password reset
 * (`POST /reset-password`, `POST /phone-number/reset-password`) completed and
 * ended what the account held before it. It counts the API keys, linked
 * sign-in accounts and authorized apps the reset ended, names each OAuth
 * application it disabled and each SCIM credential it revoked, and names what
 * it KEPT — the single sign-on providers the account registered and its
 * second factor — so the owner can check them.
 *
 * As in the change notice, the template engine has no loops or conditionals:
 * each list arrives as one prepared string (comma-joined, or a dash when
 * empty) beside its count. The footer is overridden: a reset the owner did not
 * make is not safe to ignore.
 */
const PASSWORD_RESET_NOTICE_VARIABLES: EmailTemplate['variables'] = [
  { name: 'user.name', type: 'string', required: false, description: 'Recipient display name' },
  { name: 'user.email', type: 'string', required: true, description: 'The account email — the recipient' },
  { name: 'apiKeyCount', type: 'number', required: true, description: 'How many API keys of the account the reset revoked' },
  { name: 'signInAccountCount', type: 'number', required: true, description: 'How many linked sign-in accounts the reset unlinked' },
  { name: 'authorizedAppCount', type: 'number', required: true, description: 'How many authorized apps the reset ended' },
  { name: 'ownedAppCount', type: 'number', required: true, description: 'How many OAuth applications the account registered the reset disabled' },
  { name: 'ownedApps', type: 'string', required: true, description: 'Their names, comma-separated, or a dash when there are none' },
  { name: 'scimCredentialCount', type: 'number', required: true, description: 'How many SCIM provisioning credentials the account minted the reset revoked' },
  { name: 'scimCredentials', type: 'string', required: true, description: 'Their connections, comma-separated, or a dash when there are none' },
  { name: 'calendarLinkCount', type: 'number', required: false, description: 'How many calendar subscription links of the account the reset deleted' },
  { name: 'ssoProviderCount', type: 'number', required: true, description: 'How many single sign-on providers the account registered, which the reset kept' },
  { name: 'ssoProviders', type: 'string', required: true, description: 'Their provider ids, comma-separated, or a dash when there are none' },
  { name: 'twoFactorCount', type: 'number', required: true, description: 'The account\'s second-factor enrolments, which the reset kept: 1 when it is enrolled, else 0' },
  { name: 'appName', type: 'string', required: false, description: 'Product/app name (brand override)' },
];

const RESET_ALERT_STYLE = 'margin:24px 0;padding:16px;background:#fef2f2;border-left:4px solid #dc2626;border-radius:4px';

export const AUTH_PASSWORD_RESET_NOTICE_TEMPLATE: EmailTemplate = {
  name: 'auth.password_reset_notice',
  label: 'Password Reset Notice (what the reset ended and kept)',
  locale: 'en-US',
  subject: 'Your {{appName}} password was reset',
  bodyHtml: wrap(
    'Your password was reset',
    `
<p>Hi {{user.name}},</p>
<p>The password of your {{appName}} account (<strong>{{user.email}}</strong>) was reset, and every session of the account was signed out. A password reset also ends the other ways into the account it held before the reset:</p>
<ul>
<li>API keys revoked ({{apiKeyCount}})</li>
<li>Linked sign-in accounts unlinked ({{signInAccountCount}})</li>
<li>Authorized apps ended ({{authorizedAppCount}})</li>
<li>OAuth applications you registered, disabled ({{ownedAppCount}}): {{ownedApps}}</li>
<li>SCIM provisioning credentials you minted, revoked ({{scimCredentialCount}}): {{scimCredentials}}</li>
<li>Calendar subscription links, deleted ({{calendarLinkCount}})</li>
</ul>
<p>Mint a new API key, link a sign-in account again and authorize an app again where you still need one. A platform administrator can enable a disabled OAuth application again. A revoked SCIM credential cannot be restored: provisioning through its connection waits until a platform administrator mints a new credential and gives it to the identity provider.</p>
<p>The reset kept these. Check that you recognise each one:</p>
<ul>
<li>Single sign-on providers you registered ({{ssoProviderCount}}): {{ssoProviders}}</li>
<li>Two-factor authentication enrolments ({{twoFactorCount}})</li>
</ul>
<p style="${RESET_ALERT_STYLE}"><strong>If you did not reset your password, contact your {{appName}} administrator at once</strong>, and reset it again.</p>
`,
    'You received this email because the password of your {{appName}} account was reset.',
  ),
  bodyText: `Hi {{user.name}},

The password of your {{appName}} account ({{user.email}}) was reset, and every
session of the account was signed out. A password reset also ends the other
ways into the account it held before the reset:

- API keys revoked ({{apiKeyCount}})
- Linked sign-in accounts unlinked ({{signInAccountCount}})
- Authorized apps ended ({{authorizedAppCount}})
- OAuth applications you registered, disabled ({{ownedAppCount}}): {{ownedApps}}
- SCIM provisioning credentials you minted, revoked ({{scimCredentialCount}}): {{scimCredentials}}
- Calendar subscription links, deleted ({{calendarLinkCount}})

Mint a new API key, link a sign-in account again and authorize an app again
where you still need one. A platform administrator can enable a disabled OAuth
application again. A revoked SCIM credential cannot be restored: provisioning
through its connection waits until a platform administrator mints a new
credential and gives it to the identity provider.

The reset kept these. Check that you recognise each one:

- Single sign-on providers you registered ({{ssoProviderCount}}): {{ssoProviders}}
- Two-factor authentication enrolments ({{twoFactorCount}})

If you did not reset your password, contact your {{appName}} administrator at
once, and reset it again.`,
  variables: PASSWORD_RESET_NOTICE_VARIABLES,
  active: true,
  description: 'Sent to the account when a self-service password reset completed: what the reset ended (API keys, linked sign-in accounts, authorized apps, the OAuth applications the account registered, the SCIM credentials it minted) and what it kept (single sign-on providers, second factor). Notification only.',
};

export const AUTH_PASSWORD_RESET_NOTICE_TEMPLATE_ZH_CN: EmailTemplate = {
  ...AUTH_PASSWORD_RESET_NOTICE_TEMPLATE,
  locale: 'zh-CN',
  label: '密码重置通知（重置结束与保留的内容）',
  subject: '您的 {{appName}} 密码已重置',
  bodyHtml: wrap(
    '您的密码已重置',
    `
<p>{{user.name}} 您好：</p>
<p>您的 {{appName}} 账号（<strong>{{user.email}}</strong>）的密码已重置，账号的全部会话均已退出。重置密码还会结束账号在重置前持有的其他访问方式：</p>
<ul>
<li>已吊销的 API 密钥（{{apiKeyCount}}）</li>
<li>已解除关联的登录账号（{{signInAccountCount}}）</li>
<li>已结束授权的应用（{{authorizedAppCount}}）</li>
<li>已停用的、您注册的 OAuth 应用（{{ownedAppCount}}）：{{ownedApps}}</li>
<li>已吊销的、您生成的 SCIM 同步凭据（{{scimCredentialCount}}）：{{scimCredentials}}</li>
<li>已删除的日历订阅链接（{{calendarLinkCount}}）</li>
</ul>
<p>如仍需要，请重新生成 API 密钥、重新关联登录账号并重新授权应用。平台管理员可以重新启用已停用的 OAuth 应用。已吊销的 SCIM 凭据无法恢复：在平台管理员生成新凭据并交给身份提供方之前，通过该连接的同步会暂停。</p>
<p>以下内容在重置后保留，请确认每一项都是您认识的：</p>
<ul>
<li>您注册的单点登录提供方（{{ssoProviderCount}}）：{{ssoProviders}}</li>
<li>双重验证登记（{{twoFactorCount}}）</li>
</ul>
<p style="${RESET_ALERT_STYLE}"><strong>如果不是您本人重置了密码，请立即联系您的 {{appName}} 管理员</strong>，并再次重置密码。</p>
`,
    '您收到本邮件，是因为您的 {{appName}} 账号密码已重置。',
  ),
  bodyText: `{{user.name}} 您好：

您的 {{appName}} 账号（{{user.email}}）的密码已重置，账号的全部会话均已退出。
重置密码还会结束账号在重置前持有的其他访问方式：

- 已吊销的 API 密钥（{{apiKeyCount}}）
- 已解除关联的登录账号（{{signInAccountCount}}）
- 已结束授权的应用（{{authorizedAppCount}}）
- 已停用的、您注册的 OAuth 应用（{{ownedAppCount}}）：{{ownedApps}}
- 已吊销的、您生成的 SCIM 同步凭据（{{scimCredentialCount}}）：{{scimCredentials}}
- 已删除的日历订阅链接（{{calendarLinkCount}}）

如仍需要，请重新生成 API 密钥、重新关联登录账号并重新授权应用。平台管理员可以
重新启用已停用的 OAuth 应用。已吊销的 SCIM 凭据无法恢复：在平台管理员生成新凭据
并交给身份提供方之前，通过该连接的同步会暂停。

以下内容在重置后保留，请确认每一项都是您认识的：

- 您注册的单点登录提供方（{{ssoProviderCount}}）：{{ssoProviders}}
- 双重验证登记（{{twoFactorCount}}）

如果不是您本人重置了密码，请立即联系您的 {{appName}} 管理员，并再次重置密码。`,
  description: '自助重置密码完成后发送：重置结束了什么（API 密钥、已关联的登录账号、已授权的应用、账号注册的 OAuth 应用、账号生成的 SCIM 凭据）以及保留了什么（单点登录提供方、双重验证）。仅为通知。',
};

export const AUTH_PASSWORD_RESET_NOTICE_TEMPLATE_JA_JP: EmailTemplate = {
  ...AUTH_PASSWORD_RESET_NOTICE_TEMPLATE,
  locale: 'ja-JP',
  label: 'パスワード リセットのお知らせ（終了したものと保持されたもの）',
  subject: '{{appName}} のパスワードがリセットされました',
  bodyHtml: wrap(
    'パスワードがリセットされました',
    `
<p>{{user.name}} 様</p>
<p>{{appName}} アカウント（<strong>{{user.email}}</strong>）のパスワードがリセットされ、アカウントのすべてのセッションがサインアウトされました。パスワードのリセットでは、リセット前にアカウントが保持していたその他のアクセス手段も終了します。</p>
<ul>
<li>失効した API キー（{{apiKeyCount}}）</li>
<li>連携を解除したサインイン アカウント（{{signInAccountCount}}）</li>
<li>承認を終了したアプリ（{{authorizedAppCount}}）</li>
<li>無効化した、登録済みの OAuth アプリケーション（{{ownedAppCount}}）: {{ownedApps}}</li>
<li>失効した、発行済みの SCIM プロビジョニング資格情報（{{scimCredentialCount}}）: {{scimCredentials}}</li>
<li>削除したカレンダー購読リンク（{{calendarLinkCount}}）</li>
</ul>
<p>引き続き必要な場合は、API キーを新たに発行し、サインイン アカウントを再度連携し、アプリを再度承認してください。無効化された OAuth アプリケーションは、プラットフォーム管理者が再度有効にできます。失効した SCIM 資格情報は元に戻せません。プラットフォーム管理者が新しい資格情報を発行して ID プロバイダーに設定するまで、その接続によるプロビジョニングは停止します。</p>
<p>次のものはリセット後も保持されています。いずれも心当たりがあることを確認してください。</p>
<ul>
<li>登録したシングル サインオン プロバイダー（{{ssoProviderCount}}）: {{ssoProviders}}</li>
<li>2 要素認証の登録（{{twoFactorCount}}）</li>
</ul>
<p style="${RESET_ALERT_STYLE}"><strong>パスワードをリセットした覚えがない場合は、直ちに {{appName}} の管理者へご連絡ください。</strong>そのうえでパスワードを再度リセットしてください。</p>
`,
    '{{appName}} アカウントのパスワードがリセットされたため、本メールをお送りしています。',
  ),
  bodyText: `{{user.name}} 様

{{appName}} アカウント（{{user.email}}）のパスワードがリセットされ、アカウントの
すべてのセッションがサインアウトされました。パスワードのリセットでは、リセット前に
アカウントが保持していたその他のアクセス手段も終了します。

- 失効した API キー（{{apiKeyCount}}）
- 連携を解除したサインイン アカウント（{{signInAccountCount}}）
- 承認を終了したアプリ（{{authorizedAppCount}}）
- 無効化した、登録済みの OAuth アプリケーション（{{ownedAppCount}}）: {{ownedApps}}
- 失効した、発行済みの SCIM プロビジョニング資格情報（{{scimCredentialCount}}）: {{scimCredentials}}
- 削除したカレンダー購読リンク（{{calendarLinkCount}}）

引き続き必要な場合は、API キーを新たに発行し、サインイン アカウントを再度連携し、
アプリを再度承認してください。無効化された OAuth アプリケーションは、プラットフォーム
管理者が再度有効にできます。失効した SCIM 資格情報は元に戻せません。プラットフォーム
管理者が新しい資格情報を発行して ID プロバイダーに設定するまで、その接続による
プロビジョニングは停止します。

次のものはリセット後も保持されています。いずれも心当たりがあることを確認してください。

- 登録したシングル サインオン プロバイダー（{{ssoProviderCount}}）: {{ssoProviders}}
- 2 要素認証の登録（{{twoFactorCount}}）

パスワードをリセットした覚えがない場合は、直ちに {{appName}} の管理者へご連絡
ください。そのうえでパスワードを再度リセットしてください。`,
  description: 'セルフサービスのパスワード リセットが完了したときに送信されます。リセットで終了したもの（API キー、連携済みのサインイン アカウント、承認済みのアプリ、アカウントが登録した OAuth アプリケーション、発行した SCIM 資格情報）と保持されたもの（シングル サインオン プロバイダー、2 要素認証）を伝えます。通知のみです。',
};

export const AUTH_PASSWORD_RESET_NOTICE_TEMPLATE_ES_ES: EmailTemplate = {
  ...AUTH_PASSWORD_RESET_NOTICE_TEMPLATE,
  locale: 'es-ES',
  label: 'Aviso de restablecimiento de contraseña (lo que se cerró y lo que se conservó)',
  subject: 'Se ha restablecido tu contraseña de {{appName}}',
  bodyHtml: wrap(
    'Se ha restablecido tu contraseña',
    `
<p>Hola {{user.name}}:</p>
<p>Se ha restablecido la contraseña de tu cuenta de {{appName}} (<strong>{{user.email}}</strong>) y se han cerrado todas las sesiones de la cuenta. Un restablecimiento de contraseña también cierra las demás formas de entrar en la cuenta que esta tenía antes del restablecimiento:</p>
<ul>
<li>Claves de API revocadas ({{apiKeyCount}})</li>
<li>Cuentas de inicio de sesión desvinculadas ({{signInAccountCount}})</li>
<li>Aplicaciones autorizadas cerradas ({{authorizedAppCount}})</li>
<li>Aplicaciones OAuth que registraste, desactivadas ({{ownedAppCount}}): {{ownedApps}}</li>
<li>Credenciales SCIM de aprovisionamiento que emitiste, revocadas ({{scimCredentialCount}}): {{scimCredentials}}</li>
<li>Enlaces de suscripción de calendario, eliminados ({{calendarLinkCount}})</li>
</ul>
<p>Si todavía las necesitas, crea una nueva clave de API, vuelve a vincular la cuenta de inicio de sesión y vuelve a autorizar la aplicación. Un administrador de la plataforma puede volver a activar una aplicación OAuth desactivada. Una credencial SCIM revocada no se puede restaurar: el aprovisionamiento por su conexión queda en pausa hasta que un administrador de la plataforma emita una credencial nueva y se la entregue al proveedor de identidad.</p>
<p>El restablecimiento conservó lo siguiente. Comprueba que reconoces cada elemento:</p>
<ul>
<li>Proveedores de inicio de sesión único que registraste ({{ssoProviderCount}}): {{ssoProviders}}</li>
<li>Inscripciones de autenticación en dos pasos ({{twoFactorCount}})</li>
</ul>
<p style="${RESET_ALERT_STYLE}"><strong>Si no has restablecido tu contraseña, ponte en contacto de inmediato con el administrador de {{appName}}</strong> y vuelve a restablecerla.</p>
`,
    'Recibes este correo porque se ha restablecido la contraseña de tu cuenta de {{appName}}.',
  ),
  bodyText: `Hola {{user.name}}:

Se ha restablecido la contraseña de tu cuenta de {{appName}} ({{user.email}}) y
se han cerrado todas las sesiones de la cuenta. Un restablecimiento de
contraseña también cierra las demás formas de entrar en la cuenta que esta
tenía antes del restablecimiento:

- Claves de API revocadas ({{apiKeyCount}})
- Cuentas de inicio de sesión desvinculadas ({{signInAccountCount}})
- Aplicaciones autorizadas cerradas ({{authorizedAppCount}})
- Aplicaciones OAuth que registraste, desactivadas ({{ownedAppCount}}): {{ownedApps}}
- Credenciales SCIM de aprovisionamiento que emitiste, revocadas ({{scimCredentialCount}}): {{scimCredentials}}
- Enlaces de suscripción de calendario, eliminados ({{calendarLinkCount}})

Si todavía las necesitas, crea una nueva clave de API, vuelve a vincular la
cuenta de inicio de sesión y vuelve a autorizar la aplicación. Un administrador
de la plataforma puede volver a activar una aplicación OAuth desactivada. Una
credencial SCIM revocada no se puede restaurar: el aprovisionamiento por su
conexión queda en pausa hasta que un administrador de la plataforma emita una
credencial nueva y se la entregue al proveedor de identidad.

El restablecimiento conservó lo siguiente. Comprueba que reconoces cada
elemento:

- Proveedores de inicio de sesión único que registraste ({{ssoProviderCount}}): {{ssoProviders}}
- Inscripciones de autenticación en dos pasos ({{twoFactorCount}})

Si no has restablecido tu contraseña, ponte en contacto de inmediato con el
administrador de {{appName}} y vuelve a restablecerla.`,
  description: 'Se envía a la cuenta cuando se completa un restablecimiento de contraseña de autoservicio: lo que el restablecimiento cerró (claves de API, cuentas de inicio de sesión vinculadas, aplicaciones autorizadas, las aplicaciones OAuth que la cuenta registró, las credenciales SCIM que emitió) y lo que conservó (proveedores de inicio de sesión único, segundo factor). Solo notificación.',
};

/**
 * Every locale row of the password-reset notice, in one list so the
 * `(name, locale)` set is enumerable rather than re-derived per call site.
 */
export const AUTH_PASSWORD_RESET_NOTICE_TEMPLATES: EmailTemplate[] = [
  AUTH_PASSWORD_RESET_NOTICE_TEMPLATE,
  AUTH_PASSWORD_RESET_NOTICE_TEMPLATE_ZH_CN,
  AUTH_PASSWORD_RESET_NOTICE_TEMPLATE_JA_JP,
  AUTH_PASSWORD_RESET_NOTICE_TEMPLATE_ES_ES,
];

/**
 * Every built-in auth template, in every supported locale (#8195).
 *
 * ⚠️ Registration is what makes a member *selectable*: `EmailService.sendTemplate`
 * resolves `(name, locale)` out of the registry, and only this list is
 * registered, so a locale member that is exported but missing from it
 * resolves to nothing and the ladder silently falls back to the `en-US` body.
 * Adding a locale member means adding it here in the same edit.
 */
export const BUILTIN_AUTH_TEMPLATES: EmailTemplate[] = [
  ...AUTH_PASSWORD_RESET_TEMPLATES,
  ...AUTH_VERIFY_EMAIL_TEMPLATES,
  ...AUTH_CONFIRM_EMAIL_CHANGE_TEMPLATES,
  ...AUTH_MAGIC_LINK_TEMPLATES,
  ...AUTH_INVITATION_TEMPLATES,
  ...AUTH_ACCOUNT_INVITATION_TEMPLATES,
  ...AUTH_TWO_FACTOR_OTP_TEMPLATES,
  ...AUTH_EMAIL_CHANGE_NOTICE_TEMPLATES,
  ...AUTH_EXISTING_ACCOUNT_SIGN_UP_TEMPLATES,
  ...AUTH_PASSWORD_CHANGED_NOTICE_TEMPLATES,
  ...AUTH_PASSWORD_RESET_NOTICE_TEMPLATES,
];
