// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An authored postgres datasource answers for every connection value itself:
 * what it leaves out is the documented default, "none", or a refusal by name,
 * and never a value of the process environment. The server's own database
 * address is the one exception, declared by its caller.
 *
 * Runs the real `pg` client through the real factory. The servers here only
 * ask for a password; no database is needed.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@objectstack/driver-sql';
import type { DatasourceConnectionSpec } from '../contracts/datasource-driver-factory.js';
import { DatasourceConnectionService } from '../datasource-connection-service.js';
import { DatasourceAdminServicePlugin } from '../datasource-admin-plugin.js';
import { createDefaultDatasourceDriverFactory } from '../default-datasource-driver-factory.js';

const FROM_ENV = 'value-of-the-process';
const FROM_FILE = 'value-of-the-password-file';

const spec = (over: Partial<DatasourceConnectionSpec>): DatasourceConnectionSpec =>
  ({ name: 'reporting', driver: 'postgres', config: {}, ...over });

async function build(over: Partial<DatasourceConnectionSpec>): Promise<any> {
  const handle: any = await createDefaultDatasourceDriverFactory({ dev: false }).create(spec(over));
  return handle.driver ?? handle;
}

/** Everything the `pg` client resolved, the hidden password included. */
async function resolved(over: Partial<DatasourceConnectionSpec>): Promise<Record<string, unknown>> {
  const driver = await build(over);
  const { client } = driver.knex;
  const { connectionParameters } = new client.driver.Client(client.connectionSettings);
  await driver.disconnect();
  return { ...connectionParameters, password: connectionParameters.password };
}

const FIELDS = { database: 'app', username: 'app' };
const URL_WITHOUT_REST = 'postgresql://app@/';

describe('the environment names the installed `pg` reads', () => {
  const POISON: Record<string, string> = {
    PGPORT: '1', PGSSLMODE: 'require', PGSSLNEGOTIATION: 'direct', PGCONNECT_TIMEOUT: '7',
  };

  /** Resolve as `run` does while noting every `PG*` name read. */
  async function namesRead(run: () => Promise<unknown>): Promise<Set<string>> {
    const env = process.env;
    const names = new Set<string>();
    process.env = new Proxy(env, {
      get: (target, key) => {
        if (typeof key === 'string' && key.startsWith('PG')) names.add(key);
        return Reflect.get(target, key);
      },
    });
    try { await run(); } finally { process.env = env; }
    return names;
  }

  afterEach(() => { vi.unstubAllEnvs(); });

  it.each<[string, Partial<DatasourceConnectionSpec>]>([
    ['discrete fields', { config: FIELDS }],
    ['a url', { config: { url: URL_WITHOUT_REST } }],
    ['a url whose parameters are empty', { config: { url: `${URL_WITHOUT_REST}?options=&application_name=&client_encoding=` } }],
    ['discrete fields and a bound secret', { config: FIELDS, secret: 'bound' }],
    ['a url and a bound secret', { config: { url: URL_WITHOUT_REST }, secret: 'bound' }],
  ])('%s: none of them changes the connection', async (_what, over) => {
    const names = await namesRead(() => resolved({ config: { url: URL_WITHOUT_REST }, serverAddress: true }));
    // The pin: a `pg` that reads a further name adds it here, and it is then set below.
    expect([...names].sort()).toEqual([
      'PGAPPNAME', 'PGBINARY', 'PGCLIENT_ENCODING', 'PGDATABASE', 'PGHOST', 'PGOPTIONS',
      'PGPASSWORD', 'PGPORT', 'PGREPLICATION', 'PGSSLMODE', 'PGSSLNEGOTIATION',
    ]);
    // Not read above, because the url names a user and the driver sets a timeout.
    names.add('PGUSER').add('PGCONNECT_TIMEOUT');

    for (const name of names) vi.stubEnv(name, undefined);
    const plain = await resolved(over);
    for (const name of names) vi.stubEnv(name, POISON[name] ?? FROM_ENV);
    const set = await resolved(over);

    const comparable = ({ password, ...rest }: Record<string, unknown>) => ({ ...rest, password: typeof password === 'function' ? 'none' : password });
    expect(comparable(set)).toEqual(comparable(plain));
    expect(JSON.stringify(comparable(set))).not.toContain(FROM_ENV);
    expect(set).toMatchObject({ host: 'localhost', port: 5432, user: 'app', database: 'app', ssl: false });
  });

  it('a datasource without a user is refused by name, with what to write', async () => {
    vi.stubEnv('PGUSER', FROM_ENV);
    for (const config of [{ database: 'app' }, { url: 'postgresql://db.internal/app' }]) {
      await expect(build({ config })).rejects.toThrow(/datasource 'reporting' names no user\. Set `config\.username`/);
    }
  });

  it('what the author wrote is kept', async () => {
    const url = 'postgresql://app:own@db.internal:6000/sales?application_name=from-url&options=-c%20geqo%3Doff';
    expect(await resolved({ config: { url } })).toMatchObject({
      host: 'db.internal', port: 6000, user: 'app', database: 'sales', password: 'own',
      application_name: 'from-url', options: '-c geqo=off',
    });
  });

  it("CONTROL: the server's own address reads them as before", async () => {
    vi.stubEnv('PGHOST', 'pg.internal');
    vi.stubEnv('PGPASSWORD', FROM_ENV);
    vi.stubEnv('PGAPPNAME', FROM_ENV);
    expect(await resolved({ config: { url: URL_WITHOUT_REST }, serverAddress: true }))
      .toMatchObject({ host: 'pg.internal', password: FROM_ENV, application_name: FROM_ENV });
  });
});

describe('a server that asks for a password', () => {
  const ASKS: Array<[string, number[]]> = [
    ['cleartext', [0x52, 0, 0, 0, 8, 0, 0, 0, 3]],
    ['md5', [0x52, 0, 0, 0, 12, 0, 0, 0, 5, 1, 2, 3, 4]],
    ['SCRAM', [0x52, 0, 0, 0, 23, 0, 0, 0, 10, ...Buffer.from('SCRAM-SHA-256\0\0')]],
  ];
  const TO_DO = /asked for a password, and the postgres datasource 'reporting' has none\. Bind a secret/;

  let dir: string;
  let server: net.Server;
  let sockets: net.Socket[];
  let ask: number[];
  let absent: boolean;
  let startups: string[];
  let answers: string[];
  let at: { host: string; port: number; database: string; username: string };

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'os-pg-answers-'));
    writeFileSync(join(dir, 'pgpass'), `*:*:*:*:${FROM_FILE}\n`, { mode: 0o600 });
    vi.stubEnv('PGPASSFILE', join(dir, 'pgpass'));
    vi.stubEnv('PGPASSWORD', undefined);
    ask = ASKS[0][1];
    absent = false;
    startups = [];
    answers = [];
    sockets = [];
    server = net.createServer((socket) => {
      sockets.push(socket);
      socket.on('error', () => {});
      socket.once('data', (startup) => {
        const text = startup.toString('latin1').slice(8).split('\0').join(' ');
        startups.push(text);
        if (absent && !text.includes('database postgres')) {
          const body = Buffer.from('SFATAL\0C3D000\0Mno such database\0\0');
          const head = Buffer.from([0x45, 0, 0, 0, body.length + 4]);
          socket.end(Buffer.concat([head, body]));
          return;
        }
        socket.write(Buffer.from(ask));
        socket.once('data', (answer) => { answers.push(answer.toString('latin1')); socket.destroy(); });
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    at = { host: '127.0.0.1', port: (server.address() as net.AddressInfo).port, database: 'app', username: 'app' };
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  });

  const failureOf = async (over: Partial<DatasourceConnectionSpec>): Promise<Error | undefined> => {
    const driver = await build(over);
    try {
      return await driver.connect().then(() => undefined, (error: Error) => error);
    } finally {
      await driver.disconnect();
    }
  };

  for (const [method, request] of ASKS) {
    it.each(['PGPASSWORD', 'PGPASSFILE'])(`${method}: %s answers nothing, and the failure says to bind a secret`, async (source) => {
      ask = request;
      if (source === 'PGPASSWORD') vi.stubEnv('PGPASSWORD', FROM_ENV);
      const url = `postgresql://app@127.0.0.1:${at.port}/app`;
      for (const config of [at, { url }, { ...at, password: '' }]) {
        expect((await failureOf({ config }))?.message).toMatch(TO_DO);
      }
      expect(startups).toHaveLength(3);
      expect(answers).toEqual([]);
    });
  }

  it('the same holds where the driver creates a missing database', async () => {
    vi.stubEnv('PGPASSWORD', FROM_ENV);
    absent = true;
    expect((await failureOf({ config: at }))?.message).toMatch(TO_DO);
    expect(startups[startups.length - 1]).toContain('database postgres');
    expect(answers).toEqual([]);
  });

  it('a bound secret is what the server receives', async () => {
    vi.stubEnv('PGPASSWORD', FROM_ENV);
    await failureOf({ config: at, secret: 'bound' });
    expect(answers).toEqual([expect.stringContaining('bound')]);
  });

  it("CONTROL: the server's own address answers from the environment as before", async () => {
    vi.stubEnv('PGPASSWORD', FROM_ENV);
    await failureOf({ config: at, serverAddress: true });
    expect(answers).toEqual([expect.stringContaining(FROM_ENV)]);
  });

  describe('`serverAddress` is the caller\'s to say', () => {
    const engine = () => ({ registerDriver() {}, getDriverByName: () => undefined, getDefaultDriverName: () => undefined });
    const service = () => new DatasourceConnectionService({
      factory: () => createDefaultDatasourceDriverFactory({ dev: false }),
      engine: () => engine() as never,
    });

    beforeEach(() => { vi.stubEnv('PGPASSWORD', FROM_ENV); });

    it('a stored or declared datasource that carries the key is an authored one', async () => {
      const record = { name: 'reporting', driver: 'postgres', serverAddress: true, config: { ...at, serverAddress: true } };
      for (const origin of ['code', 'runtime'] as const) {
        const result = await service().connect({ ...record, origin } as never, { context: { origin, trigger: 'declared-auto' } });
        expect(result.reason).toMatch(TO_DO);
      }
      expect(answers).toEqual([]);
    });

    it('a connection test whose body carries the key is refused, and one without it tests an authored one', async () => {
      const services = new Map<string, unknown>();
      const ctx = {
        getService: (name: string) => {
          if (!services.has(name)) throw new Error(`no service: ${name}`);
          return services.get(name);
        },
        registerService: (name: string, value: unknown) => void services.set(name, value),
        trigger: async () => {},
        logger: { info() {}, warn() {}, error() {}, debug() {} },
      };
      const plugin = new DatasourceAdminServicePlugin({ driverFactory: createDefaultDatasourceDriverFactory({ dev: false }) });
      await plugin.init(ctx as never);
      const admin = services.get('datasource-admin') as { testConnection(input: unknown): Promise<{ ok: boolean; error?: string }> };
      const draft = { name: 'reporting', driver: 'postgres', config: at };
      for (const body of [{ ...draft, serverAddress: true }, { ...draft, config: { ...at, serverAddress: true } }]) {
        await expect(admin.testConnection(body).then((r) => { throw new Error(r.error); })).rejects.toThrow(/serverAddress/);
      }
      expect(startups).toEqual([]);
      const answer = await admin.testConnection(draft);
      expect(answer.ok).toBe(false);
      expect(answer.error).toMatch(/asked for a password/);
      expect(answers).toEqual([]);
    });

    it('a start on the declared default names the datasource and what to set', async () => {
      const connect = (opts: Record<string, unknown>) => service().connect(
        { name: 'default', driver: 'postgres', config: at },
        { asDefault: true, context: { origin: 'code', trigger: 'declared-auto' }, ...opts },
      );
      const { reason } = await connect({ declared: 'crm_primary' });
      expect(reason).toMatch(/datasource 'crm_primary' the project declares/);
      expect(reason).toContain('OS_DATASOURCE_CRM_PRIMARY_PASSWORD with OS_DATASOURCE_ENV_CREDENTIALS=on');
      expect(answers).toEqual([]);

      expect((await connect({ serverAddress: true })).reason).not.toMatch(/the project declares/);
      expect(answers).toEqual([expect.stringContaining(FROM_ENV)]);
    });

    it('the note is for a start without a credential: not when one was there and the host is down', async () => {
      const start = (config: Record<string, unknown>, opts: Record<string, unknown> = {}, read?: string, driver = 'postgres') => new DatasourceConnectionService({
        factory: () => ({ supports: () => true, create: async () => { throw new Error('connect ECONNREFUSED'); } }),
        engine: () => engine() as never,
        ...(read ? { envCredentials: { isCodeDatasource: () => true, read: () => read } } : {}),
      }).connect(
        { name: 'default', driver, config },
        { asDefault: true, declared: 'crm_primary', context: { origin: 'code', trigger: 'declared-auto' }, ...opts },
      );
      const url = 'postgresql://app@db.internal/app';
      expect((await start({ url })).reason).toMatch(/the project declares/);
      for (const { reason } of [
        await start({ url: 'postgresql://app:own@db.internal/app' }),
        await start({ url }, { credentialDatasource: 'crm_primary' }, 'bound'),
        await start({ url }, { declared: '' }),
        await start({ filename: '/data/app.db' }, {}, undefined, 'sqlite'),
        await start({ url: 'libsql://app.turso.io', authToken: 'own' }, {}, undefined, 'turso'),
      ]) {
        expect(reason).toContain('connect ECONNREFUSED');
        expect(reason).not.toMatch(/note:/);
      }
    });
  });
});
