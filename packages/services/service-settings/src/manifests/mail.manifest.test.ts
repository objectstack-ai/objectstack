// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.
//
// The mail manifest's own guard rail (#5094).
//
// The cross-package half of the invariant — "every option has a transport, and
// every transport has an option" — is asserted against the real `makeTransport`
// in `packages/plugins/plugin-email/src/mail-manifest-providers.contract.test.ts`.
// What lives HERE is what an editor of this file needs to see fail in this
// file: the option list itself, and the form logic that hangs off it.

import { describe, it, expect } from 'vitest';
import { SettingsManifestSchema } from '@objectstack/spec/system';
import { mailSettingsManifest, mailTestActionHandler } from './mail.manifest.js';
import { evaluateVisibility } from '../visibility-eval.js';

type Spec = Record<string, any>;
const specs = () => mailSettingsManifest.specifiers as unknown as Spec[];
const spec = (key: string) => specs().find((s) => s.key === key)!;
const group = (id: string) => specs().find((s) => s.type === 'group' && s.id === id)!;
const providerValues = () => (spec('provider').options as Array<{ value: string }>).map((o) => o.value);

describe('mailSettingsManifest', () => {
  it('parses against SettingsManifestSchema', () => {
    expect(() => SettingsManifestSchema.parse(mailSettingsManifest)).not.toThrow();
  });

  it('declares namespace=mail, scope=global, version=1', () => {
    const parsed = SettingsManifestSchema.parse(mailSettingsManifest);
    expect(parsed.namespace).toBe('mail');
    expect(parsed.scope).toBe('global');
    expect(parsed.version).toBe(1);
  });

  it('offers exactly the providers @objectstack/plugin-email can deliver through', () => {
    // Changing this list is a CONTRACT change, not a copy edit. Adding a value
    // means adding a `case` to `makeTransport` in @objectstack/plugin-email
    // (and a `BUILD_ARGS` entry in its contract test); without that, the option
    // saves cleanly and then delivers nothing, which is precisely #5087/#5094.
    expect(providerValues()).toEqual(['smtp', 'resend', 'postmark', 'log']);
    expect(spec('provider').default).toBe('smtp');
  });

  it('does not offer sendgrid / ses, and points them at SMTP instead', () => {
    expect(providerValues()).not.toContain('sendgrid');
    expect(providerValues()).not.toContain('ses');
    const description = String(spec('provider').description);
    expect(description).toMatch(/smtp\.sendgrid\.net/);
    expect(description).toMatch(/email-smtp\.<region>\.amazonaws\.com/);
  });

  it('labels the non-delivering option as non-delivering', () => {
    const log = (spec('provider').options as Array<{ value: string; label: string }>)
      .find((o) => o.value === 'log')!;
    // `log` is the one option that does not send. It is allowed on an admin
    // page only because it says so on the tin.
    expect(log.label).toMatch(/no real delivery/i);
  });

  it('shows the SMTP fields for exactly provider=smtp', () => {
    const smtpKeys = ['smtp_host', 'smtp_port', 'smtp_secure', 'smtp_user', 'smtp_password'];
    for (const provider of providerValues()) {
      const shown = provider === 'smtp';
      expect(evaluateVisibility(group('smtp').visible, { provider })).toBe(shown);
      for (const key of smtpKeys) {
        expect(evaluateVisibility(spec(key).visible, { provider }), `${key} @ ${provider}`).toBe(shown);
      }
    }
  });

  it('requires the API key for exactly the providers that have an API', () => {
    // `api_key` is `required`, and SettingsService enforces `required` only
    // where the field is visible — so a visibility expression that is merely
    // "not smtp" makes saving provider=log impossible until an API key nothing
    // will ever read has been typed in.
    expect(spec('api_key').required).toBe(true);
    expect(spec('api_key').encrypted).toBe(true);
    for (const provider of providerValues()) {
      const needsKey = provider === 'resend' || provider === 'postmark';
      expect(evaluateVisibility(spec('api_key').visible, { provider }), `api_key @ ${provider}`)
        .toBe(needsKey);
      expect(evaluateVisibility(group('api_key').visible, { provider }), `api_key group @ ${provider}`)
        .toBe(needsKey);
    }
  });

  it('offers durable queue delivery as an opt-in toggle, visible for every provider', () => {
    // framework#5160. Off by default because turning it on changes what
    // `send()` RETURNS (`queued` instead of `sent`/`failed`) — that is an
    // opt-in, never something a workspace should acquire silently on upgrade.
    const queue = spec('queue_delivery');
    expect(queue.type).toBe('toggle');
    expect(queue.default).toBe(false);
    expect(queue.required).not.toBe(true);
    // Delivery mode is orthogonal to the provider — no `visible` expression,
    // so it does not disappear when the provider changes.
    expect(queue.visible).toBeUndefined();
    expect(group('delivery')).toBeDefined();
  });

  it('tells the operator what the toggle costs and what it needs', () => {
    const description = String(spec('queue_delivery').description);
    // The requirement, so "I turned it on and nothing changed" is answerable.
    expect(description).toMatch(/queue capability/i);
    // The behaviour change the caller sees.
    expect(description).toMatch(/retried/i);
    // And the exception, because the button right below it is the one thing
    // that keeps sending inline (#5087 — it must report the provider's answer).
    expect(description).toMatch(/test email/i);
  });

  it('exposes a test action that POSTs to /api/settings/mail/test', () => {
    const test = specs().find((s) => s.type === 'action_button' && s.id === 'test');
    expect(test).toBeDefined();
    expect(test!.handler).toMatchObject({
      kind: 'http',
      method: 'POST',
      url: '/api/settings/mail/test',
    });
  });
});

describe('mailTestActionHandler (fallback — no email plugin mounted)', () => {
  const base = { from_email: 'ops@example.test' };

  it('never reports success — it cannot send anything', async () => {
    for (const provider of providerValues()) {
      const r = await mailTestActionHandler({
        values: { ...base, provider, smtp_host: 'smtp.example.test', api_key: 'k' },
        namespace: 'mail',
        actionId: 'test',
        ctx: {} as never,
      });
      expect(r.ok, `provider=${provider}`).toBe(false);
    }
  });

  it('requires a from address', async () => {
    const r = await mailTestActionHandler({ values: { provider: 'smtp' }, namespace: 'mail', actionId: 'test', ctx: {} as never });
    expect(r).toMatchObject({ ok: false, severity: 'error' });
    expect(r.message).toMatch(/from address/i);
  });

  it('requires an SMTP host for provider=smtp', async () => {
    const r = await mailTestActionHandler({ values: { ...base, provider: 'smtp' }, namespace: 'mail', actionId: 'test', ctx: {} as never });
    expect(r).toMatchObject({ ok: false, severity: 'error' });
    expect(r.message).toMatch(/SMTP host is required/);
  });

  it.each(['resend', 'postmark'])('requires an API key for provider=%s', async (provider) => {
    const r = await mailTestActionHandler({ values: { ...base, provider }, namespace: 'mail', actionId: 'test', ctx: {} as never });
    expect(r).toMatchObject({ ok: false, severity: 'error' });
    expect(r.message).toMatch(/API key is required/);
  });

  it('does not ask provider=log for an API key', async () => {
    const r = await mailTestActionHandler({ values: { ...base, provider: 'log' }, namespace: 'mail', actionId: 'test', ctx: {} as never });
    expect(r.message).not.toMatch(/API key is required/);
  });

  it.each(['sendgrid', 'ses'])(
    'refuses a stored provider=%s at error level, with the consequence and the fix',
    async (provider) => {
      // The value a workspace saved while the dropdown still offered it. This
      // handler cannot deliver anything anyway, but answering "the form is
      // well-formed" for a provider nothing can send through is the same lie
      // #5087 removed from this file.
      const r = await mailTestActionHandler({
        values: { ...base, provider, api_key: 'legacy-key' },
        namespace: 'mail',
        actionId: 'test',
        ctx: {} as never,
      });
      expect(r.ok).toBe(false);
      expect(r.severity).toBe('error');
      expect(r.message).toMatch(/NO mail is being sent/);
      expect(r.message).toMatch(/smtp\.sendgrid\.net|email-smtp/);
      expect(r.message).not.toMatch(/well-formed/);
    },
  );

  it('refuses an unknown provider value the same way', async () => {
    const r = await mailTestActionHandler({
      values: { ...base, provider: 'mailgun' },
      namespace: 'mail',
      actionId: 'test',
      ctx: {} as never,
    });
    expect(r).toMatchObject({ ok: false, severity: 'error' });
    expect(r.message).toMatch(/smtp \/ resend \/ postmark \/ log/);
  });
});

// An unset From name is not 'ObjectStack': plugin-email names a sender that has
// none with the product name the mail's subject and body read. A manifest
// default would show the page a name the mail never goes out under, and the
// mail plugin takes only a From name somebody SET.
describe('mailSettingsManifest — from_name has no default of its own', () => {
  it('declares no default, stays optional, and tells the administrator what an empty value means', () => {
    expect(spec('from_name').default).toBeUndefined();
    expect(spec('from_name').required).toBe(false);
    expect(String(spec('from_name').description)).toMatch(/Leave empty to use the product name/);
  });
});

describe('mailSettingsManifest — the sender picture for outside recipients', () => {
  it('is an opt-in toggle, off by default, visible for every provider', () => {
    // 「对外默认不显示」: a recipient outside the organization gets the
    // sender's picture only once an administrator turns this on. The key is
    // read by service-messaging's email channel (SENDER_AVATAR_OUTSIDE_SETTING).
    const toggle = spec('sender_avatar_outside_recipients');
    expect(toggle.type).toBe('toggle');
    expect(toggle.default).toBe(false);
    expect(toggle.required).not.toBe(true);
    expect(toggle.visible).toBeUndefined();
    expect(group('notifications')).toBeDefined();
  });
});
