// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `ssl.ca`, `ssl.cert` and `ssl.key` take PEM text. A file path was documented,
 * read by no code, and dropped in silence by the client for `ca` (measured on
 * PostgreSQL 16 and MariaDB: with `rejectUnauthorized: false` it connected).
 */

import { describe, expect, it } from 'vitest';
import '@objectstack/driver-sql'; // the factory's first load, paid at collection
import { resolveSslOption } from '../datasource-ssl-option.js';
import { createDefaultDatasourceDriverFactory } from '../default-datasource-driver-factory.js';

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
    ['text after the END marker', `${CERT.trim()} db`],
    ['lone carriage returns', CERT.replace(/\n/g, '\r')],
    ['a broken block before a whole one', `-----BEGIN CERTIFICATE-----\nMIIB\n${CERT}`],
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
    ['another block first', pem('EC PARAMETERS') + CERT],
    ['a chain', CERT + CERT],
  ])('hands on what OpenSSL reads, unchanged: %s', (_what, ca) => {
    expect(resolve({ enabled: true, ca })).toEqual({ ca });
  });

  it.each(['PRIVATE KEY', 'RSA PRIVATE KEY', 'EC PRIVATE KEY', 'ENCRYPTED PRIVATE KEY'])('takes a %s block as PEM text', (label) => {
    const options = { ca: CERT, cert: CERT, key: pem(label) };
    expect(resolve({ enabled: true, ...options })).toEqual(options);
  });

  it('answers at once on many BEGIN lines that nothing closes', () => {
    const ca = '-----BEGIN A-----\n-----BEGIN lower-----\n'.repeat(100_000);
    const started = performance.now();
    expect(refusal(() => resolve({ enabled: true, ca }))).toContain('`ssl.ca`');
    expect(refusal(() => resolve({ enabled: true, ca: ca.replace(/A/g, 'a') }))).toContain('`ssl.ca`');
    // One pass takes milliseconds; the quadratic form took 22 s on a fifth of this.
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  it('names no other datasource when the spec has no name, as on a connection test', () => {
    const message = refusal(() => resolveSslOption({ driver: 'postgres', config: {}, ssl: { enabled: true, ca: 'db-ca.pem' } }));
    expect(message).toMatch(/^this datasource: `ssl\.ca` is not PEM text/);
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

describe('through the driver factory, a certificate is judged where the client is handed it', () => {
  const PATH_BLOCK = { enabled: true, rejectUnauthorized: true, ca: '/etc/ssl/probe.pem' };
  const create = async (spec: Record<string, unknown>): Promise<any> =>
    createDefaultDatasourceDriverFactory({ dev: false }).create({ name: 'wh', ssl: PATH_BLOCK, ...spec } as any);
  const connectionOf = async (spec: Record<string, unknown>) => {
    const handle = await create(spec);
    const { connection } = (handle.driver ?? handle).config;
    try { await handle.disconnect?.(); } catch { /* pool never opened */ }
    return connection;
  };
  const url = 'postgresql://app@db.internal/app';
  const fields = { host: 'db.internal', database: 'app', username: 'app' };

  it.each([
    ['postgres fields', { driver: 'postgres', config: fields }],
    ['a postgres url', { driver: 'postgres', config: { url } }],
    ['a postgres url with another parameter', { driver: 'postgres', config: { url: `${url}?application_name=ssl` } }],
    ["the server's own postgres url", { driver: 'postgres', config: { url }, serverAddress: true }],
    ['mysql fields', { driver: 'mysql', config: fields }],
    // `mysql2` takes the block over the url's own setting.
    ['a mysql url that sets TLS', { driver: 'mysql', config: { url: 'mysql://app@db.internal/app?ssl={}' } }],
    ['mssql', { driver: 'mssql', config: fields, schemaMode: 'external' }],
  ])('refuses a path: %s', async (_what, spec) => {
    await expect(create(spec)).rejects.toThrow('`ssl.ca` is not PEM text');
  });

  it.each([
    ['sslmode=require', {}],
    ['sslmode=no-verify', { rejectUnauthorized: false }],
    ['sslmode=disable', false],
    ['ssl=true', true],
    ['sslnegotiation=direct', expect.anything()],
  ])('leaves a path alone beside a postgres url with ?%s, which replaces the block', async (parameter, ssl) => {
    const connection = await connectionOf({ driver: 'postgres', config: { url: `${url}?${parameter}` } });
    expect(connection.ssl).toEqual(ssl);
    // The server's own address stays a url for `pg` to read, with the block left out.
    const own = await connectionOf({ driver: 'postgres', config: { url: `${url}?${parameter}` }, serverAddress: true });
    expect(own).toEqual({ connectionString: `${url}?${parameter}` });
  });

  it('names the certificate before a missing user, one fault at a time', async () => {
    const noUser = { host: 'db.internal', database: 'app' };
    await expect(create({ driver: 'postgres', config: noUser })).rejects.toThrow('`ssl.ca`');
    await expect(create({ driver: 'postgres', config: noUser, ssl: { ...PATH_BLOCK, ca: CERT } })).rejects.toThrow('names no user');
  });
});
