// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** No key and no password outlives the filter, in any form a client writes one in. Every key here is made up. */

import { describe, expect, it } from 'vitest';

import { SecretFilter } from '../../src/runner/secrets.js';

const KEY = 'osk_Ab3-dE_fGh1JkLmN0pQrStUvWxYz0123456789abcd';
const PASSWORD = 'p"ss/w\\rd +é%7';
const filter = () => {
  const f = new SecretFilter();
  f.add(KEY, 'ada');
  f.add(PASSWORD, 'administrator');
  return f;
};
const json = (v: unknown, times: number): string => (times === 0 ? String(v) : json(JSON.stringify(v), times - 1));
const unicode = (s: string) => [...s].map((c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`).join('');

describe('a secret is replaced by its person', () => {
  const FORMS: Array<[string, (s: string) => string]> = [
    ['as it stands', (s) => `the key ${s} here`],
    ['twice', (s) => `${s} and ${s}`],
    ['in JSON', (s) => json({ k: s }, 1)],
    ['in JSON inside JSON', (s) => json({ k: s }, 2)],
    ['in JSON three deep', (s) => json({ k: s }, 3)],
    ['in JSON that escapes every character', (s) => `{"k":"${unicode(s)}"}`],
    ['in JSON that escapes the slash', (s) => JSON.stringify({ k: s }).replace(/\//g, '\\/')],
    ['in a header line', (s) => `> Authorization: Bearer ${s}\r\n> accept: */*`],
    ['in a header as JSON', (s) => JSON.stringify({ headers: { Authorization: `Bearer ${s}` } })],
    ['in a URL', (s) => `http://localhost:1/api/v1/mcp?key=${encodeURIComponent(s)}&x=1`],
    ['in a URL, lower-case escapes', (s) => `http://localhost:1/?key=${encodeURIComponent(s).replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase())}`],
    ['in a form', (s) => new URLSearchParams({ k: s }).toString()],
    ...[0, 1, 2, 3].map((n): [string, (s: string) => string] => [`in the base64 of a Basic header, ${n} characters in`, (s) => `Authorization: Basic ${Buffer.from(`${'u'.repeat(n)}:${s}:x`).toString('base64')}`]),
    ['in base64 for a URL', (s) => Buffer.from(`a:${s}`).toString('base64url')],
  ];

  it.each(FORMS)('%s', (_form, write) => {
    for (const [secret, who] of [[KEY, 'ada'], [PASSWORD, 'administrator']] as const) {
      const written = write(secret);
      const out = filter().text(written);
      expect(out).toContain(`[key of ${who}]`);
      // What is left gives no piece of it away, in its own form or decoded.
      const pieces = (s: string) => new Set([...Array(Math.max(0, s.length - 9)).keys()].map((i) => s.slice(i, i + 10)));
      const left = [out, decodeURIComponent(out.replace(/%(?![0-9a-fA-F]{2})/g, '')), ...(out.match(/[A-Za-z0-9+/_-]{12,}/g) ?? []).map((b) => Buffer.from(b, 'base64').toString('latin1'))].join('\n');
      for (const p of pieces(secret)) expect(left).not.toContain(p);
    }
  });

  it('cut short at either end of a text, as a log’s tail is', () => {
    expect(filter().text(`${KEY.slice(7)} was sent`)).toBe('[key of ada] was sent');
    expect(filter().text(`sent ${KEY.slice(0, 20)}`)).toBe('sent [key of ada]');
  });

  it('with the longer of two secrets first, one inside the other', () => {
    const f = new SecretFilter();
    f.add('lab-secret', 'bo');
    f.add('lab-secret-of-the-administrator', 'administrator');
    expect(f.text('lab-secret-of-the-administrator, lab-secret')).toBe('[key of administrator], [key of bo]');
  });

  it('in every string of a value, the names of its members too', () => {
    const turn = { replyText: KEY, toolCalls: [{ input: { [KEY]: [KEY, 1, null, true] }, output: JSON.stringify({ k: KEY }) }], meta: { process: { stderrTail: `x ${KEY}`, exit: 0 } } };
    const out = filter().deep(turn);
    expect(JSON.stringify(out)).not.toContain('Ab3-dE');
    expect(out.toolCalls[0]!.input).toEqual({ '[key of ada]': ['[key of ada]', 1, null, true] });
    expect(out.meta.process.exit).toBe(0);
  });

  it('in an error, whose stack and cause are dropped', () => {
    const e = filter().error(Object.assign(new TypeError(`fetch failed with ${KEY}`), { cause: new Error(KEY) }));
    expect([e.name, e.message, e.stack, 'cause' in e]).toEqual(['TypeError', 'fetch failed with [key of ada]', undefined, false]);
  });
});

it('a platform key nobody handed over is replaced too', () => {
  expect(new SecretFilter().text(`made ${KEY}, then stopped`)).toBe('made [key], then stopped');
});

it('a text without a secret stays as it was', () => {
  const text = '1,284 samples; osk_ is how a key starts. 50% of a+b \\ "c" /api/v1/mcp 三月份';
  expect(filter().text(text)).toBe(text);
});
