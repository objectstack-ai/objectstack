// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { MessagingService } from '@objectstack/service-messaging';
import {
  approvalEmailBody,
  APPROVAL_EMAIL_CHANNELS,
  APPROVAL_EMAIL_LINK_LINES,
  APPROVAL_EMAIL_TEMPLATES,
  EMAILED_APPROVAL_TOPICS,
} from './approval-email-templates.js';
import { approvalMessages } from './translations/messages.js';

/**
 * [#30509] The approval e-mail's templates: every emailed topic in every
 * language the approval catalog carries, each the notice's own title and
 * body plus one line linking to the request.
 */
describe('approval e-mail templates', () => {
  it('the four lifecycle topics request the inbox and e-mail', () => {
    expect([...EMAILED_APPROVAL_TOPICS].sort()).toEqual(['approval.approved', 'approval.rejected', 'approval.reminder', 'approval.requested']);
    expect(APPROVAL_EMAIL_CHANNELS).toEqual(['inbox', 'email']);
  });

  it('carries a link line in exactly the locales the approval catalog carries', () => {
    expect(Object.keys(APPROVAL_EMAIL_LINK_LINES).sort()).toEqual(Object.keys(approvalMessages).sort());
  });

  it('declares one e-mail template per topic and locale: the title, the body, then the link', () => {
    const keys = APPROVAL_EMAIL_TEMPLATES.map((t) => `${t.topic}|${t.channel}|${t.locale}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toHaveLength(EMAILED_APPROVAL_TOPICS.size * Object.keys(APPROVAL_EMAIL_LINK_LINES).length);
    for (const t of APPROVAL_EMAIL_TEMPLATES) {
      expect(t.channel).toBe('email');
      expect(t.format).toBe('html');
      expect(t.subject).toBe('{{title}}');
      expect(t.body).toBe(approvalEmailBody(APPROVAL_EMAIL_LINK_LINES[t.locale as keyof typeof APPROVAL_EMAIL_LINK_LINES]));
      expect([...t.body!.matchAll(/\{\{\s*([\w.$]+)\s*\}\}/g)].map((m) => m[1])).toEqual(['sender_avatar', 'body', 'approvalUrl']);
    }
  });

  it('[ruling 7473784420, Q3] the html keeps the body\'s line breaks and the link as plain text in element text', () => {
    const body = approvalEmailBody('Open: {{approvalUrl}}');
    expect(body).toContain('<p style="white-space:pre-line">{{body}}</p>');
    expect(body).toContain('<p>Open: {{approvalUrl}}</p>');
    expect(body).not.toMatch(/href=/);
  });

  it('[ruling 7473784420, Q3] every built-in passes the save-time judge an organization\'s copy meets', () => {
    const messaging = new MessagingService({ logger: { info: () => {}, warn: () => {}, error: () => {} } } as any);
    expect(() => messaging.registerBuiltinTemplates(APPROVAL_EMAIL_TEMPLATES)).not.toThrow();
    // Control: the same body with the link as an anchor built from the hole is refused.
    expect(() => new MessagingService({ logger: { info: () => {}, warn: () => {}, error: () => {} } } as any)
      .registerBuiltinTemplates([{ ...APPROVAL_EMAIL_TEMPLATES[0], body: '<a href="{{approvalUrl}}">open</a>' }]))
      .toThrow(TypeError);
  });
});
