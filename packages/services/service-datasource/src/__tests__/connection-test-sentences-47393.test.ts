// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
// The source loads this on demand; its first load is paid here (`pnpm check:test-source-alias`).
import '@objectstack/driver-sql';
import { PLATFORM_LOCALES } from '@objectstack/spec/system';
import { connectionFailureOf, connectionPlaceOf, connectionPlaceText, withoutConnectionSecrets } from '../connection-failure.js';
import { CONNECTION_TEST_COPY, connectionTestFailureOf, connectionTestSentence } from '../connection-test-copy.js';
import { DatasourceAdminService, type DatasourceAdminServiceConfig } from '../datasource-admin-service.js';
import { ExternalDatasourceService, type ExternalDatasourceServiceConfig } from '../external-datasource-service.js';

/**
 * [#47393] Setup's Test connection answered `timeout expired`. It answers a
 * sentence in the reader's language with the host and port, and no answer
 * carries a password or a connection string's login.
 */

const coded = (message: string, code: string | number, extra: object = {}) => Object.assign(new Error(message), { code, ...extra });

/** Each kind, as a driver reports it. */
const FAILURES = {
  timeout: new Error('timeout expired'),
  refused: coded('connect ECONNREFUSED 192.0.2.10:5432', 'ECONNREFUSED', { address: '192.0.2.10', port: 5432 }),
  host_not_found: coded('getaddrinfo ENOTFOUND db.invalid', 'ENOTFOUND', { hostname: 'db.invalid' }),
  sign_in: coded('password authentication failed for user "app_owner"', '28P01'),
  database_missing: coded('database "crm" does not exist', '3D000'),
} as const;

describe('which failure an error is', () => {
  it.each(Object.entries(FAILURES))('%s', (kind, error) => {
    expect(connectionFailureOf(error)?.kind).toBe(kind);
  });

  it.each([
    ['mysql2 timeout', coded('connect ETIMEDOUT', 'ETIMEDOUT'), 'timeout'],
    ['mysql2 sign-in', coded("Access denied for user 'u'@'h' (using password: YES)", 'ER_ACCESS_DENIED_ERROR'), 'sign_in'],
    ['mysql2 database', coded("Unknown database 'crm'", 'ER_BAD_DB_ERROR'), 'database_missing'],
    ['oracledb sign-in', coded('ORA-01017: invalid credential or not authorized; logon denied', 'ORA-01017'), 'sign_in'],
    ['mongodb sign-in', coded('Authentication failed.', 18, { name: 'MongoServerError' }), 'sign_in'],
    ['a wrapped cause', Object.assign(new Error('could not connect'), { cause: FAILURES.refused }), 'refused'],
    ['both addresses of a name refused', Object.assign(new Error(''), { errors: [FAILURES.refused] }), 'refused'],
  ])('%s', (_how, error, kind) => {
    expect(connectionFailureOf(error)?.kind).toBe(kind);
  });

  it('CONTROL: an error that is none of the five, and a value that is no error, are not recognised', () => {
    expect(connectionFailureOf(coded('self-signed certificate', 'DEPTH_ZERO_SELF_SIGNED_CERT'))).toBeUndefined();
    expect(connectionFailureOf(coded('no', 18))).toBeUndefined();
    expect(connectionFailureOf('timeout expired')).toBeUndefined();
  });
});

describe('the host and port', () => {
  const text = (config: Record<string, unknown>, secret?: string) => connectionPlaceText(connectionPlaceOf(config, secret) ?? {});

  it.each([
    ['fields', { host: 'db.example.com', port: 5432 }, 'db.example.com:5432'],
    ['a port typed as text', { host: 'db.example.com', port: '5432' }, 'db.example.com:5432'],
    ['no port', { host: 'db.example.com' }, 'db.example.com'],
    ['IPv6', { host: '2001:db8::1', port: 5432 }, '[2001:db8::1]:5432'],
    ['a connection string', { url: 'postgres://app:s3cret@db.example.com:6543/crm?x=1', host: 'other' }, 'db.example.com:6543'],
  ])('%s', (_how, config, expected) => {
    expect(text(config)).toBe(expected);
  });

  it('reads a connection string given as the secret', () => {
    expect(text({}, 'mysql://app:s3cret@db.example.com:3306/crm')).toBe('db.example.com:3306');
  });

  it.each([
    ['a password with an unescaped slash', { url: 'postgres://app:12/34@db.example.com/crm' }],
    ['a password with an unescaped hash', { url: 'postgres://app:12#34@db.example.com/crm' }],
    ['a login typed into the host field', { host: 'app:s3cret@db.example.com' }],
    ['a socket path', { host: '/var/run/postgresql' }],
  ])('names no place for %s', (_how, config) => {
    expect(connectionPlaceOf(config)).toEqual({});
  });

  it('tells settings that give no address from settings whose address cannot be read', () => {
    for (const config of [undefined, {}, { url: ' ', host: '' }]) expect(connectionPlaceOf(config, 'a-password')).toBeUndefined();
  });
});

describe('a driver text shown to a person', () => {
  const settings = {
    driver: 'postgres',
    config: { url: 'postgres://app:inl1ne-pw@db.example.com/crm', password: 'field-pw' },
    secret: 'b0und/secret',
  };

  it.each([
    ['the supplied secret', 'bad startup packet b0und/secret'],
    ['the secret, URL-encoded', 'cannot parse b0und%2Fsecret'],
    ['a stored inline password', 'option password was field-pw'],
    ['the configured connection string', 'cannot parse postgres://app:inl1ne-pw@db.example.com/crm'],
    ['a connection string from elsewhere', 'proxy mysql://root:hunter2@10.0.0.1/x refused'],
    ['a password with an @ in it', 'proxy mysql://root:hunter2@pw@10.0.0.1/x refused'],
    ['a key=value connection string', 'dsn "host=h user=root password=hunter2 dbname=x"'],
    ['a quoted value with a space', "dsn host=h password='pw@ hunter2' dbname=x"],
    ['a quoted value with an escaped quote', String.raw`dsn password='pw@\' hunter2' dbname=x`],
    ['a quoted value that never closes', "dsn password='pw@ hunter2"],
    ['spaces around the equals sign', 'dsn host = h password = hunter2'],
    ['a colon and a space', 'options { password: "pw@ hunter2", port: 1 }'],
    ['a JSON key', '{"password":"pw@ hunter2","port":1}'],
  ])('keeps no trace of %s', (_what, text) => {
    const safe = withoutConnectionSecrets(text, settings);
    for (const secret of ['b0und', 'field-pw', 'inl1ne-pw', 'hunter2', 'root:', 'app:', 'pw@']) expect(safe).not.toContain(secret);
    expect(safe).toContain('***');
  });

  it('CONTROL: leaves a text with no secret in it as it is, and a short secret blanks only itself', () => {
    for (const text of ['self-signed certificate', 'write it as mongodb://user@host/db']) expect(withoutConnectionSecrets(text, settings)).toBe(text);
    expect(withoutConnectionSecrets('a bad value a=1', { secret: 'a' })).toBe('*** bad value ***=1');
    expect(withoutConnectionSecrets("password='a b' dbname=x", {})).toBe('password=*** dbname=x');
  });
});

describe('the sentence', () => {
  const settings = { driver: 'postgres', config: { host: '192.0.2.10', port: 5432, username: 'app_owner' }, secret: 's3cret-pw' };

  it('has every kind in every shipped language, each its own words, with the host and port and no login', () => {
    expect(Object.keys(CONNECTION_TEST_COPY).sort()).toEqual(PLATFORM_LOCALES.map((l) => l.tag).sort());
    for (const [kind, error] of Object.entries(FAILURES)) {
      const said = Object.keys(CONNECTION_TEST_COPY).map((tag) => connectionTestSentence(connectionTestFailureOf(error), settings, tag));
      expect(new Set(said).size, kind).toBe(said.length);
      for (const sentence of said) {
        expect(sentence).toContain('192.0.2.10:5432');
        expect(sentence).not.toMatch(/app_owner|s3cret|timeout expired|ECONN|ENOTFOUND/);
      }
    }
  });

  it('reads a regional tag as its language, and an unknown one as English', () => {
    const say = (locale?: string) => connectionTestSentence(connectionTestFailureOf(FAILURES.timeout), settings, locale);
    expect(say('zh-CN')).toBe(say('zh-Hans'));
    expect(say('fr-CA')).toBe(say('fr'));
    expect(say('xx')).toBe(say('en'));
    expect(say(undefined)).toBe(say('en'));
  });

  it('takes the address the error names when the settings name none', () => {
    expect(connectionTestSentence(connectionTestFailureOf(FAILURES.refused), {}, 'en')).toContain('(192.0.2.10:5432)');
    expect(connectionTestSentence(connectionTestFailureOf(FAILURES.timeout), {}, 'en')).not.toContain('(');
  });

  describe.each([
    ['a connection string', { config: { url: 'mysql://app:pa/ss@db.example.com/crm' } }],
    ['a connection string beside a host field', { config: { url: 'mysql://app:pa/ss@db.example.com/crm', host: 'db.example.com' } }],
    ['a connection string given as the secret', { config: { host: 'db.example.com' }, secret: 'mysql://app:pa/ss@db.example.com/crm' }],
    ['a host field', { config: { host: 'app:pass@db.example.com' } }],
    ["Oracle's connect string", { config: { connectString: 'app/pass@db.example.com' } }],
  ])('names no place where the address cannot be read: %s', (_how, unreadable) => {
    it.each([
      ['an error that names a host', coded('getaddrinfo ENOTFOUND app', 'ENOTFOUND', { hostname: 'app' }), 'Host not found. Check'],
      ['an error that names an address and a port', coded('connect ECONNREFUSED 192.0.2.10:3306', 'ECONNREFUSED', { address: '192.0.2.10', port: 3306 }), 'Connection refused. Check'],
    ])('%s', (_what, error, opening) => {
      const sentence = connectionTestSentence(connectionTestFailureOf(error), unreadable, 'en');
      expect(sentence.startsWith(opening), sentence).toBe(true);
      expect(sentence).not.toMatch(/\bapp\b|\bpa(ss)?\b|192\.0|3306/);
    });
  });

  it('CONTROL: a readable address takes its missing port from the error', () => {
    const settings = { config: { host: 'db.example.com' } };
    expect(connectionTestSentence(connectionTestFailureOf(FAILURES.refused), settings, 'en')).toContain('(db.example.com:5432)');
  });

  it('puts any other driver text behind a lead-in, without its secrets', () => {
    const other = connectionTestFailureOf(new Error('protocol error near s3cret-pw'));
    expect(connectionTestSentence(other, settings, 'zh-CN')).toBe('连接测试失败：protocol error near ***');
    expect(connectionTestSentence(connectionTestFailureOf(new Error('')), settings, 'en')).toBe('Connection test failed');
  });
});

describe('the two Test doors', () => {
  const admin = (probe: DatasourceAdminServiceConfig['probe']) =>
    new DatasourceAdminService({ probe, getDatasourceRecord: async () => undefined } as unknown as DatasourceAdminServiceConfig);
  const draft = { name: 'x', driver: 'postgres', config: { host: '192.0.2.10', port: 5432, database: 'crm' } };

  it('a draft: a sentence for a reader, the driver text without one, never the recognised kind as a key', async () => {
    const service = admin(async () => ({ ok: false, ...connectionTestFailureOf(FAILURES.timeout) }));
    const told = await service.testConnection(draft, undefined, { locale: 'zh-CN' });
    expect(Object.keys(told).sort()).toEqual(['error', 'ok']);
    expect(told.error).toContain('连接超时（192.0.2.10:5432）');
    expect(await service.testConnection(draft)).toEqual({ ok: false, error: 'timeout expired' });
  });

  it('a draft whose probe throws is told the same way, and a passing one is untouched', async () => {
    const thrown = await admin(async () => { throw FAILURES.sign_in; }).testConnection(draft, undefined, { locale: 'en' });
    expect(thrown.error).toContain('refused the sign-in (192.0.2.10:5432)');
    expect(await admin(async () => ({ ok: true, latencyMs: 3 })).testConnection(draft, undefined, { locale: 'en' })).toEqual({ ok: true, latencyMs: 3 });
  });

  const saved = (over: Partial<ExternalDatasourceServiceConfig>) =>
    new ExternalDatasourceService({
      getDatasource: async (name) => ({ name, driver: 'postgres', config: draft.config }),
      getObject: async () => undefined,
      listObjects: async () => [],
      introspect: async () => { throw FAILURES.timeout; },
      ...over,
    } as ExternalDatasourceServiceConfig);

  it('a saved datasource: the reader gets the sentence, the admin list keeps the driver text', async () => {
    const recordTest = vi.fn();
    const driver = { checkHealth: async () => true, introspectSchema: async () => ({}) };
    const service = saved({ liveDriver: (() => driver) as never, recordTest });
    const told = await service.testConnection('crm_pg', { locale: 'zh-Hans' });
    expect(told).toEqual({ ok: false, error: expect.stringContaining('连接超时（192.0.2.10:5432）') });
    expect(recordTest).toHaveBeenCalledWith('crm_pg', 'timeout expired');
  });

  it('a saved datasource whose connect failed: the held failure is worded', async () => {
    const service = saved({
      liveDriver: () => undefined,
      connectionState: () => ({ availability: 'failed', reason: 'connect ECONNREFUSED 192.0.2.10:5432', failure: { kind: 'refused' } }),
    });
    expect((await service.testConnection('crm_pg', { locale: 'en' })).error).toContain('Connection refused (192.0.2.10:5432)');
    expect(await service.testConnection('crm_pg')).toEqual({ ok: false, error: 'connect ECONNREFUSED 192.0.2.10:5432' });
  });
});

it('the real PostgreSQL client: a server that never answers is a timeout', async () => {
  // The client the SQL driver loads: this package has none of its own.
  const fromHere = createRequire(import.meta.url);
  const pg = createRequire(fromHere.resolve('@objectstack/driver-sql'))('pg') as {
    Client: new (config: object) => { connect(): Promise<void> };
  };
  const server = createServer(() => {});
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  try {
    const client = new pg.Client({ host: '127.0.0.1', port, connectionTimeoutMillis: 200 });
    const error = await client.connect().then(() => undefined, (err: unknown) => err);
    expect(connectionFailureOf(error)?.kind).toBe('timeout');
  } finally {
    server.close();
  }
});
