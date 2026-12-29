// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `ssl.ca`, `ssl.cert` and `ssl.key` take PEM text. A file path was documented,
 * read by no code, and dropped in silence by the client for `ca` (measured on
 * PostgreSQL 16 and MariaDB: with `rejectUnauthorized: false` it connected).
 */

import { describe, expect, it } from 'vitest';
import { resolveSslOption } from '../datasource-ssl-option.js';

const pem = (label: string) => `-----BEGIN ${label}-----\nMIIB\n-----END ${label}-----\n`;
const CERT = pem('CERTIFICATE');
const KEY = pem('PRIVATE KEY');

const resolve = (ssl?: Record<string, unknown>, config: Record<string, unknown> = {}) =>
  resolveSslOption({ name: 'wh', driver: 'postgres', config, ...(ssl ? { ssl } : {}) });

const refusal = (run: () => unknown): string => {
  try {
    run();
  } catch (err) {
    return (err as Error).message;
  }
  throw new Error('expected a refusal, and the value was accepted');
};

describe('the certificate keys of a datasource take PEM text only', () => {
  it.each(['ca', 'cert', 'key'])('refuses a file path in ssl.%s, by key and without the value', (name) => {
    for (const rejectUnauthorized of [true, false]) {
      const message = refusal(() => resolve({ enabled: true, rejectUnauthorized, [name]: '/etc/ssl/probe.pem' }));
      expect(message).toContain("datasource 'wh'");
      expect(message).toContain(`\`ssl.${name}\``);
      expect(message).not.toContain('/etc/ssl');
    }
  });

  it('names every refused key and only those, and never repeats a private key', () => {
    const material = 'NOT_REAL_KEY_MATERIAL';
    const message = refusal(() => resolve({ enabled: true, ca: 'db-ca.pem', cert: CERT, key: material }));
    expect(message).toContain('`ssl.ca`, `ssl.key`');
    expect(message).not.toContain('`ssl.cert`');
    expect(message).not.toContain(material);
  });

  it.each([
    ['line breaks escaped', CERT.replace(/\n/g, '\\n')],
    ['line breaks lost', CERT.replace(/\n/g, ' ')],
    ['every line indented', CERT.replace(/^/gm, '  ')],
    ['no END line', '-----BEGIN CERTIFICATE-----\nMIIB\n'],
    ['the markers of two labels', '-----BEGIN CERTIFICATE-----\nMIIB\n-----END PRIVATE KEY-----'],
  ])('refuses text no client can read as PEM: %s', (_what, ca) => {
    expect(refusal(() => resolve({ enabled: true, ca }))).toContain('`ssl.ca`');
  });

  it.each([
    ['a plain block', CERT],
    ['no trailing line break', CERT.trim()],
    ['CRLF line breaks', CERT.replace(/\n/g, '\r\n')],
    ['trailing spaces', CERT.replace(/\n/g, '  \n')],
    ['a byte order mark', `\uFEFF${CERT}`],
    ['text before the block', `subject=CN = db\n${CERT}`],
    ['a chain', CERT + CERT],
  ])('hands on what OpenSSL reads, unchanged: %s', (_what, ca) => {
    expect(resolve({ enabled: true, ca })).toEqual({ ca });
  });

  it.each(['PRIVATE KEY', 'RSA PRIVATE KEY', 'EC PRIVATE KEY', 'ENCRYPTED PRIVATE KEY'])('accepts a %s block as the key', (label) => {
    const options = { ca: CERT, cert: CERT, key: pem(label) };
    expect(resolve({ enabled: true, ...options })).toEqual(options);
  });

  it('does not judge a block that is switched off, or an empty key', () => {
    expect(resolve({ enabled: false, ca: '/etc/ssl/probe.pem' })).toBe(false);
    expect(resolve({ enabled: true, ca: '' })).toBe(true);
  });

  it('judges an object stored in config.ssl the same way, and leaves the other values alone', () => {
    expect(refusal(() => resolve(undefined, { ssl: { rejectUnauthorized: false, ca: '/etc/ssl/probe.pem' } }))).toContain('`config.ssl.ca`');
    const stored = { rejectUnauthorized: false, ca: CERT, key: KEY };
    expect(resolve(undefined, { ssl: stored })).toBe(stored);
    for (const ssl of [true, false, 'Amazon RDS']) expect(resolve(undefined, { ssl })).toBe(ssl);
    expect(resolve(undefined, {})).toBeUndefined();
  });
});
