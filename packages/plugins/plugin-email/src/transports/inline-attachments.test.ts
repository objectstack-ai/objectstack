// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// An inline part (an attachment with a `cid`, referenced by the html as
// `cid:<id>`) keeps its content id on every transport. Each provider spells it
// its own way; a transport that drops it delivers the picture as an ordinary
// attachment beside a broken image.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { NormalizedEmailMessage } from '@objectstack/spec/contracts';
import { ResendTransport } from './resend.js';
import { PostmarkTransport } from './postmark.js';
import { SmtpTransport } from './smtp.js';

const nm = vi.hoisted(() => ({ createTransport: vi.fn(), sendMail: vi.fn() }));
vi.mock('nodemailer', () => ({
  default: { createTransport: nm.createTransport },
  createTransport: nm.createTransport,
}));

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

const MSG: NormalizedEmailMessage = {
  to: ['rcpt@example.test'],
  from: 'ObjectStack <no-reply@example.test>',
  subject: 'Hi',
  html: '<div><img src="cid:sender-avatar" alt=""></div>',
  text: 'hello',
  attachments: [{ filename: 'avatar.png', content: PNG, contentType: 'image/png', cid: 'sender-avatar' }],
};

describe('inline parts keep their content id on every transport', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: 'm1', MessageID: 'm1', ErrorCode: 0 }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    nm.createTransport.mockReset();
    nm.sendMail.mockReset();
    nm.createTransport.mockImplementation(() => ({ sendMail: nm.sendMail, close: vi.fn() }));
    nm.sendMail.mockResolvedValue({ messageId: '<abc@smtp>', response: '250 ok' });
  });
  afterEach(() => vi.unstubAllGlobals());

  const sentBody = (): Record<string, any> => JSON.parse(String((fetchMock.mock.calls[0] as any[])[1].body));

  it('Resend sends the bare id as content_id (no cid: prefix)', async () => {
    await new ResendTransport({ apiKey: 'k', endpoint: 'https://resend.test/emails' }).send(MSG);
    expect(sentBody().attachments).toEqual([
      { filename: 'avatar.png', content: PNG.toString('base64'), content_type: 'image/png', content_id: 'sender-avatar' },
    ]);
  });

  it('Resend sends no content_id for an ordinary attachment', async () => {
    await new ResendTransport({ apiKey: 'k', endpoint: 'https://resend.test/emails' }).send({
      ...MSG,
      attachments: [{ filename: 'a.pdf', content: PNG, contentType: 'application/pdf' }],
    });
    expect(sentBody().attachments[0]).not.toHaveProperty('content_id');
  });

  it('Postmark sends ContentID as cid:<id>', async () => {
    await new PostmarkTransport({ apiKey: 'k', endpoint: 'https://postmark.test/email' }).send(MSG);
    expect(sentBody().Attachments).toEqual([
      { Name: 'avatar.png', Content: PNG.toString('base64'), ContentType: 'image/png', ContentID: 'cid:sender-avatar' },
    ]);
  });

  it('SMTP hands nodemailer the bare cid', async () => {
    await new SmtpTransport({ host: 'smtp.x' }).send(MSG);
    const mail = nm.sendMail.mock.calls[0][0];
    expect(mail.attachments).toEqual([
      { filename: 'avatar.png', content: PNG, contentType: 'image/png', cid: 'sender-avatar' },
    ]);
  });
});
