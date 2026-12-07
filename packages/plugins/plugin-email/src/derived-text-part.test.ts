// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// An html-only message gets a text part derived from its html, at
// normalisation, so the sys_email row stores it and a row-based re-delivery
// sends the same text (maintainer ruling 7480619614, Q3 = A). A caller's own
// text passes through untouched.

import { describe, it, expect, vi } from 'vitest';
import type { NormalizedEmailMessage } from '@objectstack/spec/contracts';
import { EmailService, normalizeMessage, rowToNormalized, type EmailPersistence } from './email-service.js';
import { withDerivedTextPart } from './derived-text-part.js';

function makePersistence() {
  const rows = new Map<string, Record<string, any>>();
  const p: EmailPersistence = {
    async insert(row) { rows.set(row.id, { ...row }); return { id: row.id }; },
    async update(id, patch) {
      const cur = rows.get(id);
      if (cur) rows.set(id, { ...cur, ...patch });
    },
  };
  return { p, rows };
}

const HTML = '<div></div><p style="white-space:pre-line">Line one\nLine &amp; two</p><p>Open: https://x.test/a?b=1&amp;c=2</p>';
const DERIVED = 'Line one\nLine & two\nOpen: https://x.test/a?b=1&c=2';

describe('withDerivedTextPart', () => {
  const base: NormalizedEmailMessage = { to: ['a@b.test'], from: 'no@reply.test', subject: 'S' };

  it('derives text from html when there is none', () => {
    expect(withDerivedTextPart({ ...base, html: HTML }).text).toBe(DERIVED);
  });

  it('treats an empty text as none', () => {
    expect(withDerivedTextPart({ ...base, html: HTML, text: '' }).text).toBe(DERIVED);
  });

  it('never replaces the caller\'s own text', () => {
    expect(withDerivedTextPart({ ...base, html: HTML, text: 'mine' }).text).toBe('mine');
  });

  it('adds no text part when the html carries no text', () => {
    expect(withDerivedTextPart({ ...base, html: '<div><img src="cid:x" alt=""></div>' })).not.toHaveProperty('text');
  });

  it('runs inside normalizeMessage', () => {
    expect(normalizeMessage({ to: 'a@b.test', subject: 'S', html: HTML }, 'no@reply.test').text).toBe(DERIVED);
    expect(normalizeMessage({ to: 'a@b.test', subject: 'S', html: HTML, text: 'mine' }, 'no@reply.test').text).toBe('mine');
  });
});

describe('EmailService.send — the derived text reaches the transport and the row', () => {
  it('an html-only send hands the transport a text part and stores it as body_text', async () => {
    const transport = { send: vi.fn(async () => ({ messageId: '<m1@x>' })) };
    const { p, rows } = makePersistence();
    const svc = new EmailService({ transport, defaultFrom: 'no@reply.test', persistence: p });
    await svc.send({ to: 'a@b.test', subject: 'S', html: HTML });

    const sent = (transport.send.mock.calls[0] as unknown as [NormalizedEmailMessage])[0];
    expect(sent.text).toBe(DERIVED);
    expect(sent.html).toBe(HTML);
    const [row] = [...rows.values()];
    expect(row.body_text).toBe(DERIVED);

    // A queued / crash-recovered delivery rebuilds the message from the row:
    // it carries the same text, without deriving again.
    expect(rowToNormalized(row).text).toBe(sent.text);
  });

  it('a caller\'s own text is sent and stored as given', async () => {
    const transport = { send: vi.fn(async () => ({ messageId: '<m1@x>' })) };
    const { p, rows } = makePersistence();
    const svc = new EmailService({ transport, defaultFrom: 'no@reply.test', persistence: p });
    await svc.send({ to: 'a@b.test', subject: 'S', html: HTML, text: 'the caller wrote this' });

    const sent = (transport.send.mock.calls[0] as unknown as [NormalizedEmailMessage])[0];
    expect(sent.text).toBe('the caller wrote this');
    expect([...rows.values()][0].body_text).toBe('the caller wrote this');
  });
});
