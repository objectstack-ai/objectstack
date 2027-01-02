// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import {
  BODY_ACTIVITY_METADATA_LIMIT,
  BODY_MAIL_ADDRESS_LIST_LIMIT,
  BODY_MAIL_RECIPIENT_LIMIT,
  BODY_NOTIFICATION_RECIPIENT_LIMIT,
  BodyActivityAppendInputSchema,
  BodyMailSendInputSchema,
  BodyWorkingDaysInputSchema,
  BodyNotificationSendInputSchema,
} from './hook-body-doors.zod';
import { SYS_ACTIVITY_BUILTIN_TYPES, SYS_ACTIVITY_PLATFORM_TYPES } from './feed.zod';

describe('ctx.email.send input: what the platform says about a message is not an input', () => {
  const message = { to: 'pat@example.test', subject: 'Quote', text: 'Attached.' };

  it('takes a message with recipients, a subject and a body', () => {
    expect(BodyMailSendInputSchema.safeParse(message).success).toBe(true);
    expect(
      BodyMailSendInputSchema.safeParse({
        ...message,
        cc: [{ name: 'Lee', address: 'lee@example.test' }],
        replyTo: 'rep@example.test',
        related: { object: 'crm_contact', id: 'c1' },
      }).success,
    ).toBe(true);
  });

  for (const key of ['from', 'sentBy', 'organizationId', 'identityMail', 'headers', 'attachments']) {
    it(`refuses \`${key}\`: the door stamps it, or does not take it`, () => {
      expect(BodyMailSendInputSchema.safeParse({ ...message, [key]: 'x' }).success).toBe(false);
    });
  }

  it('refuses a message with no body', () => {
    expect(BodyMailSendInputSchema.safeParse({ to: 'pat@example.test', subject: 'Quote' }).success).toBe(false);
  });

  it(`names at most ${BODY_MAIL_RECIPIENT_LIMIT} recipients in one slot`, () => {
    const addresses = (n: number) => Array.from({ length: n }, (_, i) => `t${i}@example.test`);
    expect(BodyMailSendInputSchema.safeParse({ ...message, to: addresses(BODY_MAIL_RECIPIENT_LIMIT) }).success).toBe(true);
    expect(BodyMailSendInputSchema.safeParse({ ...message, bcc: addresses(BODY_MAIL_RECIPIENT_LIMIT + 1) }).success).toBe(false);
  });
});

describe('ctx.notification.send input', () => {
  const notice = { recipients: 'position:support', title: 'New request' };
  const ok = (over: Record<string, unknown> = {}) => BodyNotificationSendInputSchema.safeParse({ ...notice, ...over }).success;

  it('takes one recipient or a list, and a link that is a path or an http(s) address', () => {
    expect(ok()).toBe(true);
    expect(ok({ recipients: ['usr_1', 'team:t1'], message: 'x', severity: 'critical', topic: 'payout.review', related: { object: 'o', id: '1' } })).toBe(true);
    for (const actionUrl of ['/orders/1', 'https://acme.test/x']) expect(ok({ actionUrl }), actionUrl).toBe(true);
    for (const actionUrl of ['//evil.test', 'javascript:alert(1)', 'orders/1']) expect(ok({ actionUrl }), actionUrl).toBe(false);
  });

  it('refuses nobody, a blank recipient, an unknown severity, a key it does not know, and anything over its bound', () => {
    for (const over of [
      { recipients: [] }, { recipients: ' ' }, { recipients: [''] }, { severity: 'high' }, { actorId: 'usr_1' }, { title: '' },
      { recipients: Array(BODY_NOTIFICATION_RECIPIENT_LIMIT + 1).fill('usr_1') }, { recipients: 'r'.repeat(401) },
      { title: 't'.repeat(256) }, { message: 'm'.repeat(10_001) }, { topic: 't'.repeat(101) },
      { actionUrl: `/${'u'.repeat(2000)}` },
    ]) expect(ok(over), JSON.stringify(Object.keys(over))).toBe(false);
  });

  it('refuses `channels`, whatever it names, and says that only the inbox is supported', () => {
    for (const channels of [['inbox'], ['email'], [], 'sms', undefined]) {
      const issues = BodyNotificationSendInputSchema.safeParse({ ...notice, channels }).error?.issues ?? [];
      expect(issues.map((i) => [i.code, i.path]), String(channels)).toEqual([['unrecognized_keys', []]]);
      expect(issues[0].message).toContain('sends to the inbox only');
    }
    const other = BodyNotificationSendInputSchema.safeParse({ ...notice, actorId: 'usr_1' }).error?.issues[0].message;
    expect(other).toContain('actorId');
    expect(other).not.toContain('inbox');
  });
});

describe('every string a door input takes has an upper bound', () => {
  const message = { to: 'pat@example.test', subject: 'Quote', text: 'Attached.' };
  const entry = { object: 'crm_contact', recordId: 'c1', type: 'completed', summary: 'Email: Quote' };

  it('bounds a message\'s subject, addresses, display names, bodies and related record', () => {
    for (const over of [
      { subject: 'x'.repeat(999) },
      { to: `${'a'.repeat(320)}@x.test` },
      { to: { name: 'n'.repeat(201), address: 'pat@example.test' } },
      { replyTo: `${'a'.repeat(320)}@x.test` },
      { text: 'x'.repeat(1_000_001) },
      { html: 'x'.repeat(1_000_001) },
      { related: { object: 'o'.repeat(101), id: 'c1' } },
      { related: { object: 'crm_contact', id: 'i'.repeat(101) } },
    ]) {
      expect(BodyMailSendInputSchema.safeParse({ ...message, ...over }).success, JSON.stringify(Object.keys(over))).toBe(false);
    }
  });

  it('bounds an entry\'s object, record, type and label', () => {
    for (const over of [
      { object: 'o'.repeat(256) },
      { recordId: 'i'.repeat(256) },
      { type: 't'.repeat(101) },
      { recordLabel: 'l'.repeat(256) },
    ]) {
      expect(BodyActivityAppendInputSchema.safeParse({ ...entry, ...over }).success, JSON.stringify(Object.keys(over))).toBe(false);
    }
  });

  it('states the limits it cannot spell as a rule in the published description', () => {
    const mail = BodyMailSendInputSchema.description ?? '';
    expect(mail).toContain(`At most ${BODY_MAIL_RECIPIENT_LIMIT} recipients across to, cc and bcc together`);
    expect(mail).toContain(`at most ${BODY_MAIL_ADDRESS_LIST_LIMIT} characters`);
    expect(BodyActivityAppendInputSchema.description ?? '').toContain(`at most ${BODY_ACTIVITY_METADATA_LIMIT} characters as JSON`);
  });
});

describe('ctx.activity.append input: the actor, organization and origin are not inputs', () => {
  const entry = { object: 'crm_contact', recordId: 'c1', type: 'completed', summary: 'Email: Quote' };

  it('takes an entry with a record, a type and a summary', () => {
    expect(BodyActivityAppendInputSchema.safeParse(entry).success).toBe(true);
    expect(
      BodyActivityAppendInputSchema.safeParse({
        ...entry,
        recordLabel: 'Pat Doe',
        source: { object: 'sys_email', id: 'e1' },
        metadata: { kind: 'email' },
      }).success,
    ).toBe(true);
  });

  for (const key of ['actor_id', 'actorId', 'actor_name', 'organization_id', 'origin', 'timestamp']) {
    it(`refuses \`${key}\`: the door stamps it`, () => {
      expect(BodyActivityAppendInputSchema.safeParse({ ...entry, [key]: 'x' }).success).toBe(false);
    });
  }
});

describe('ctx.workCalendar.workingDays input: the organization is not an input', () => {
  const span = { from: '2027-01-01', through: '2027-12-31' };

  it('takes a span, with or without the code of a calendar', () => {
    for (const calendar of [undefined, null, '', 'cn_mainland']) {
      expect(BodyWorkingDaysInputSchema.safeParse({ ...span, calendar }).success, String(calendar)).toBe(true);
    }
    expect(BodyWorkingDaysInputSchema.safeParse(span).success).toBe(true);
  });

  for (const key of ['organizationId', 'organization_id', 'to', 'hours']) {
    it(`refuses \`${key}\`: the door stamps it, or does not take it`, () => {
      expect(BodyWorkingDaysInputSchema.safeParse({ ...span, [key]: 'x' }).success).toBe(false);
    });
  }

  it('takes days, not instants or dates of another shape', () => {
    for (const from of ['2027-01-01T00:00:00Z', '2027-1-1', '', 20270101, new Date(0)]) {
      expect(BodyWorkingDaysInputSchema.safeParse({ ...span, from }).success, String(from)).toBe(false);
    }
  });
});

describe('the platform-only activity types', () => {
  it('are built-in types, and leave completed and scheduled open to apps', () => {
    for (const type of SYS_ACTIVITY_PLATFORM_TYPES) expect(SYS_ACTIVITY_BUILTIN_TYPES).toContain(type);
    expect(SYS_ACTIVITY_PLATFORM_TYPES).not.toContain('completed');
    expect(SYS_ACTIVITY_PLATFORM_TYPES).not.toContain('scheduled');
  });
});
