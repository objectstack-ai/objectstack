// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { MAIL_DELIVERY_COPY } from './live-transport-status.js';
import { MAIL_TEST_COPY, mailTestCopy, mailTestProviderFix, type MailTestCopy } from './mail-test-copy.js';
import { unsupportedProviderFix } from './transports/index.js';

/** Every sentence an entry writes, composed with sample arguments. */
function sentences(copy: MailTestCopy): string[] {
  return [
    copy.noRecipient,
    copy.recipientUnreadable('boom'),
    copy.recipientNoAddress,
    copy.smtpHostRequired,
    copy.providerRequired,
    copy.transportBuildFailed('SMTP', 'boom'),
    copy.providerNotDeliverable('mailgun', mailTestProviderFix(copy, 'mailgun')),
    mailTestProviderFix(copy, 'sendgrid'),
    mailTestProviderFix(copy, 'ses'),
    copy.apiKeyRequired('resend'),
    copy.testMailSubject('Acme CRM'),
    copy.testMailText('Acme CRM'),
  ];
}

describe('MAIL_TEST_COPY — the refusals "Send test email" answers before a send', () => {
  it('covers exactly the languages the post-send answers cover', () => {
    expect(Object.keys(MAIL_TEST_COPY).sort()).toEqual(Object.keys(MAIL_DELIVERY_COPY).sort());
  });

  it.each(Object.keys(MAIL_TEST_COPY))('%s writes every sentence, each its own and never the English one', (locale) => {
    const copy = MAIL_TEST_COPY[locale as keyof typeof MAIL_TEST_COPY];
    const own = sentences(copy);
    for (const text of own) expect(text.trim()).not.toBe('');
    if (locale === 'en') return;
    const english = sentences(MAIL_TEST_COPY.en);
    own.forEach((text, i) => expect(text).not.toBe(english[i]));
  });

  it('the English provider fix is the sentence the transport factory shares', () => {
    for (const provider of ['sendgrid', 'ses', 'mailgun']) {
      expect(mailTestProviderFix(MAIL_TEST_COPY.en, provider)).toBe(unsupportedProviderFix(provider));
    }
  });

  it('a retired provider keeps its SMTP route in every language', () => {
    for (const copy of Object.values(MAIL_TEST_COPY)) {
      expect(mailTestProviderFix(copy, 'sendgrid')).toContain('smtp.sendgrid.net');
      expect(mailTestProviderFix(copy, 'ses')).toContain('email-smtp.<region>.amazonaws.com');
    }
  });

  it('the test mail names the brand it goes out under, never "ObjectStack" (#40302)', () => {
    for (const copy of Object.values(MAIL_TEST_COPY)) {
      for (const text of [copy.testMailSubject('星海 CRM'), copy.testMailText('星海 CRM')]) {
        expect(text).toContain('星海 CRM');
        expect(text).not.toContain('ObjectStack');
      }
    }
  });

  it('a transport\'s own error text is carried verbatim', () => {
    for (const copy of Object.values(MAIL_TEST_COPY)) {
      expect(copy.recipientUnreadable('sys_user is unavailable')).toContain('sys_user is unavailable');
      expect(copy.transportBuildFailed('SMTP', 'ECONNREFUSED')).toContain('ECONNREFUSED');
    }
  });

  it('reads a caller\'s language the way the post-send answers do', () => {
    expect(mailTestCopy('zh-CN')).toBe(MAIL_TEST_COPY['zh-CN']);
    expect(mailTestCopy('zh-TW')).toBe(MAIL_TEST_COPY['zh-Hant']);
    expect(mailTestCopy('ja')).toBe(MAIL_TEST_COPY['ja-JP']);
    expect(mailTestCopy('it')).toBe(MAIL_TEST_COPY.en);
    expect(mailTestCopy(undefined)).toBe(MAIL_TEST_COPY.en);
  });
});
