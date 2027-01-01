// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which file on the server a datasource may name (`datasource-file-place.ts`):
 * one judge, asked by Test connection, by Save, and by the connect of a stored
 * datasource and of an installed package's.
 *
 * Composed from the real `DatasourceAdminServicePlugin`, a real `ObjectQL`
 * engine with a real SQLite default driver, and the real driver factory, in a
 * project directory of its own.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import '@objectstack/driver-sqlite-wasm';
import type { DatasourceAdminService } from '../datasource-admin-service.js';
import type { ConnectResult, DatasourceConnectionService } from '../datasource-connection-service.js';
import { DatasourceAdminServicePlugin } from '../datasource-admin-plugin.js';
import { createDefaultDatasourceDriverFactory } from '../default-datasource-driver-factory.js';
import type { IDatasourceDriverFactory } from '../contracts/index.js';
import { kernelSaveFixture, TEST_PACKAGE } from './kernel-save.fixture.js';
import { startAndConnect } from './outside-connects.fixture.js';

type Declared = { driver: string; config: Record<string, unknown> };
type Row = Declared & { name: string };

/** The four keys that name a file, each as `(file) => the datasource that names it`. */
const KEYS: Array<[string, string, (file: string) => Declared]> = [
  ['sqlite', 'config.filename', (file) => ({ driver: 'sqlite', config: { filename: file } })],
  ['sqlite-wasm', 'config.filename', (file) => ({ driver: 'sqlite-wasm', config: { filename: file } })],
  ['turso', 'config.url', (file) => ({ driver: 'turso', config: { url: `file:${file}` } })],
  ['memory', 'config.persistence.path', (file) => ({ driver: 'memory', config: { persistence: { type: 'file', path: file } } })],
];

const DATA = join('.objectstack', 'data');
const startedIn = process.cwd();
let project: string;
let elsewhere: string;
let engines: ObjectQL[] = [];

beforeEach(() => {
  project = realpathSync(mkdtempSync(join(tmpdir(), 'ds-file-project-')));
  elsewhere = realpathSync(mkdtempSync(join(tmpdir(), 'ds-file-elsewhere-')));
  mkdirSync(join(project, DATA), { recursive: true });
  process.chdir(project);
});
afterEach(async () => {
  for (const engine of engines) await engine.close?.();
  engines = [];
  process.chdir(startedIn);
  rmSync(project, { recursive: true, force: true });
  rmSync(elsewhere, { recursive: true, force: true });
});

/**
 * The default factory, with the turso driver's local engine, SQLite on the path
 * after `file:`, in place of the driver: no case needs its native client.
 */
function driverFactory(): IDatasourceDriverFactory {
  const real = createDefaultDatasourceDriverFactory({});
  return {
    ...real,
    supports: (id) => real.supports(id),
    create: (spec) => real.create(spec.driver === 'turso'
      ? { ...spec, driver: 'sqlite', config: { filename: String((spec.config as { url?: string }).url).slice('file:'.length) } }
      : spec),
  };
}

/** A server whose own database is `store`, with `rows` stored in it. */
async function boot(rows: Row[] = [], options: { store?: string; dataDirectory?: string; hostDriver?: unknown } = {}) {
  const ql = new ObjectQL();
  engines.push(ql);
  ql.registerDriver(
    (options.hostDriver as never) ?? new SqlDriver({
      client: 'better-sqlite3',
      connection: { filename: options.store ?? join(project, DATA, 'objectstack.db') },
      useNullAsDefault: true,
    }) as never,
    true,
  );
  const records = new Map<string, unknown>(rows.map((r) => [r.name, { origin: 'runtime', active: true, ...r }]));
  const metadata = {
    get: async (_t: string, n: string) => records.get(n),
    list: async (t: string) => (t === 'datasource' ? [...records.values()] : []),
    register: async (_t: string, n: string, d: unknown) => void records.set(n, d),
    unregister: async (_t: string, n: string) => void records.delete(n),
  };
  const door = new Set(['find', 'findOne', 'insert', 'update', 'delete']);
  const data = new Proxy(ql, {
    get: (target, key, receiver) => (door.has(key as string) ? undefined : Reflect.get(target, key, receiver)),
  });
  const protocol = kernelSaveFixture(data as never);
  for (const [name, row] of records) protocol.memory.set(name, { ...(row as Row) });
  const services = new Map<string, unknown>([['objectql', ql], ['data', data], ['metadata', metadata], ['protocol', protocol]]);
  const warnings: string[] = [];
  const ctx = {
    getService: (n: string) => {
      if (!services.has(n)) throw new Error(`no service: ${n}`);
      return services.get(n);
    },
    registerService: (n: string, s: unknown) => void services.set(n, s),
    hook: () => undefined,
    trigger: async () => {},
    logger: { info() {}, warn: (m: string) => void warnings.push(m), error() {}, debug() {} },
  };
  const plugin = new DatasourceAdminServicePlugin({
    driverFactory: driverFactory(),
    ...(options.dataDirectory ? { dataDirectory: options.dataDirectory } : {}),
  });
  await plugin.init(ctx as never);
  await startAndConnect(plugin, ctx as never);
  return {
    records,
    warnings,
    ql,
    admin: services.get('datasource-admin') as DatasourceAdminService,
    connection: services.get('datasource-connection') as DatasourceConnectionService,
  };
}

/** What `declared` answers when a package that is installed, or the host's project, declares it. */
async function declare(ds: Declared, by: 'package' | 'host', options?: Parameters<typeof boot>[1]): Promise<ConnectResult> {
  const { connection } = await boot([], options);
  const datasources = [{ name: 'declared', autoConnect: true, ...ds }];
  const [result] = await connection.connectDeclared({ datasources, ...(by === 'package' ? { installed: datasources } : {}) });
  await connection.disconnect('declared');
  return result;
}

/** The whole account of a refused save: its message, then its hint. */
async function refusalOf(save: Promise<unknown>): Promise<string> {
  try {
    await save;
  } catch (err) {
    const { message, details } = err as Error & { details?: { hint?: string } };
    return `${message}\n${details?.hint ?? ''}`;
  }
  return 'the save was accepted';
}

const KEPT = /names a file the server keeps for itself/;
const OUTSIDE = /by a relative path inside the server's data directory/;

describe.each(KEYS)('%s: the file `%s` names', (driver, key, on) => {
  describe("is never the platform's own database or an environment file", () => {
    const places: Array<[string, () => string]> = [
      ['the default database', () => join(project, DATA, 'objectstack.db')],
      ['the default database, relative', () => join(DATA, 'objectstack.db')],
      ['an earlier default name', () => join(project, DATA, 'dev.db')],
      ['its telemetry file', () => join(project, DATA, 'objectstack.telemetry.db')],
      ['a file SQLite keeps beside it', () => join(project, DATA, 'objectstack.db-wal')],
      ['an environment file', () => join(project, '.env')],
      ['an environment file of a mode', () => join(project, '.env.production')],
    ];

    it.each(places)('%s: Test connection refuses it', async (_what, file) => {
      const { admin } = await boot();
      const answer = await admin.testConnection({ name: 'draft', ...on(file()) });
      expect(answer).toMatchObject({ ok: false, error: expect.stringMatching(KEPT) });
      expect(answer.error).toContain(key);
    });

    it.each(places)('%s: Save refuses it, on create and on update', async (_what, file) => {
      const { admin, records } = await boot([{ name: 'kept', driver, config: driver === 'turso' ? { url: 'libsql://db.example.com' } : driver === 'memory' ? { persistence: false } : { filename: ':memory:' } }]);
      const draft = on(file());
      expect(await refusalOf(admin.createDatasource({ name: 'draft', ...draft }, undefined, { package: TEST_PACKAGE }))).toMatch(KEPT);
      expect(records.has('draft')).toBe(false);
      const before = structuredClone(records.get('kept'));
      expect(await refusalOf(admin.updateDatasource('kept', { config: draft.config }))).toMatch(KEPT);
      expect(records.get('kept')).toEqual(before);
    });

    it.each(places)('%s: a start leaves a stored datasource that names it unconnected, and goes on', async (_what, file) => {
      const path = file();
      const { admin, ql, warnings } = await boot([{ name: 'stored', ...on(path) }]);
      const [listed] = await admin.listDatasources();
      expect(listed).toMatchObject({ name: 'stored', statusReason: expect.stringMatching(KEPT) });
      expect(listed.statusReason).toContain(key);
      expect(warnings.some((w) => w.includes("'stored'") && KEPT.test(w))).toBe(true);
      expect(ql.getDriverByName('stored')).toBeUndefined();
      expect(existsSync(path)).toBe(false);
    });

    it('the database the server has open, wherever it is', async () => {
      const store = join(elsewhere, 'main.db');
      const { admin } = await boot([], { store });
      expect(await admin.testConnection({ name: 'draft', ...on(store) })).toMatchObject({ ok: false, error: expect.stringMatching(KEPT) });
    });

    it('a database the project declares', async () => {
      const file = join(elsewhere, 'platform.db');
      const { admin, connection } = await boot();
      await connection.connectDeclared({ datasources: [{ name: 'primary', autoConnect: true, ...on(file) }] });
      expect(connection.getConnectionState('primary')).toMatchObject({ status: 'connected' });
      expect(await admin.testConnection({ name: 'draft', ...on(file) })).toMatchObject({ ok: false, error: expect.stringMatching(KEPT) });
      const [installed] = await connection.connectDeclared({
        datasources: [{ name: 'telemetry', autoConnect: true, ...on(join(DATA, 'own.db')) }],
      }).then(() => connection.connectDeclared(((ds) => ({ datasources: [ds], installed: [ds] }))({ name: 'other', autoConnect: true, ...on(join(DATA, 'own.db')) })));
      expect(installed).toMatchObject({ status: 'skipped-policy', reason: expect.stringMatching(KEPT) });
    });

    it('the default database of a data directory the host keeps elsewhere', async () => {
      const { admin } = await boot([], { store: ':memory:', dataDirectory: elsewhere });
      expect(await admin.testConnection({ name: 'draft', ...on(join(elsewhere, 'objectstack.db')) }))
        .toMatchObject({ ok: false, error: expect.stringMatching(KEPT) });
    });

    it('judged where the path leads: through `..`, a symbolic link and a second name', async () => {
      const store = join(project, DATA, 'objectstack.db');
      writeFileSync(store, '');
      symlinkSync(store, join(elsewhere, 'link.db'));
      symlinkSync(join(project, '.env'), join(elsewhere, 'unwritten.db'));
      symlinkSync(join(project, DATA), join(elsewhere, 'folder'));
      linkSync(store, join(elsewhere, 'second.db'));
      const { admin } = await boot();
      for (const file of [
        `${project}/src/../${DATA}/objectstack.db`,
        join(elsewhere, 'link.db'),
        join(elsewhere, 'unwritten.db'),
        join(elsewhere, 'folder', 'objectstack.db'),
        `${elsewhere}/folder/../../.env`,
        join(elsewhere, 'second.db'),
      ]) {
        expect(await admin.testConnection({ name: 'draft', ...on(file) }), file)
          .toMatchObject({ ok: false, error: expect.stringMatching(KEPT) });
      }
    });

    it('the answer is the same whether or not the file exists', async () => {
      const { admin } = await boot();
      const ask = async () => (await admin.testConnection({ name: 'draft', ...on(join(project, '.env')) })).error;
      const absent = await ask();
      writeFileSync(join(project, '.env'), 'A=1\n');
      expect(await ask()).toBe(absent);
      expect(readFileSync(join(project, '.env'), 'utf-8')).toBe('A=1\n');
    });
  });

  describe("of an installed package stays inside the server's data directory", () => {
    it.each<[string, () => string]>([
      ['an absolute path outside it', () => join(elsewhere, 'x.db')],
      ['an absolute path inside it', () => join(project, DATA, 'x.db')],
      ['a relative path beside it', () => 'x.db'],
      ['a relative path that leaves it', () => `${DATA}/../../x.db`],
      ['a name that begins with a dot', () => join(DATA, '.x.db')],
    ])('%s is not connected', async (_what, file) => {
      const result = await declare(on(file()), 'package');
      expect(result).toMatchObject({ name: 'declared', status: 'skipped-policy', reason: expect.stringMatching(OUTSIDE) });
      expect(result.reason).toContain(key);
      expect(existsSync(file())).toBe(false);
    });

    it('a link that leads out of it is not followed', async () => {
      symlinkSync(elsewhere, join(project, DATA, 'out'));
      expect(await declare(on(join(DATA, 'out', 'x.db')), 'package'))
        .toMatchObject({ status: 'skipped-policy', reason: expect.stringMatching(OUTSIDE) });
    });

    it('a data directory that is itself a link is that directory', async () => {
      rmSync(join(project, '.objectstack'), { recursive: true });
      mkdirSync(join(elsewhere, 'data'));
      symlinkSync(elsewhere, join(project, '.objectstack'));
      mkdirSync(join(project, 'other'));
      symlinkSync(join(project, 'other'), join(elsewhere, 'data', 'out'));
      expect(await declare(on(join(DATA, 'my_app.db')), 'package')).toMatchObject({ status: 'connected' });
      expect(await declare(on(join(DATA, 'out', 'x.db')), 'package'))
        .toMatchObject({ status: 'skipped-policy', reason: expect.stringMatching(OUTSIDE) });
      expect(await declare(on(join(DATA, 'objectstack.db')), 'package'))
        .toMatchObject({ status: 'skipped-policy', reason: expect.stringMatching(KEPT) });
    });

    it("the platform's own database is not connected", async () => {
      expect(await declare(on(join(DATA, 'objectstack.db')), 'package'))
        .toMatchObject({ status: 'skipped-policy', reason: expect.stringMatching(KEPT) });
    });

    it('a relative path inside it connects', async () => {
      expect(await declare(on(join(DATA, 'my_app.db')), 'package')).toMatchObject({ status: 'connected' });
    });
  });

  describe('stays free', () => {
    it("the host project's own declaration, wherever the file is", async () => {
      expect(await declare(on(join(DATA, 'showcase_external.db')), 'host')).toMatchObject({ status: 'connected' });
      expect(await declare(on(join(elsewhere, 'archive.db')), 'host')).toMatchObject({ status: 'connected' });
    });

    it('a stored datasource at an ordinary path outside the data directory', async () => {
      const { connection } = await boot([{ name: 'stored', ...on(join(elsewhere, 'archive.db')) }]);
      expect(connection.getConnectionState('stored')).toMatchObject({ status: 'connected' });
    });
  });
});

describe('the in-memory database', () => {
  it.each(['sqlite', 'sqlite-wasm'])('%s: `:memory:` connects for a package and for a stored datasource', async (driver) => {
    expect(await declare({ driver, config: { filename: ':memory:' } }, 'package')).toMatchObject({ status: 'connected' });
    const { ql } = await boot([{ name: 'stored', driver, config: { filename: ':memory:' } }]);
    expect(ql.getDriverByName('stored')).toBeDefined();
  });
});

describe('a memory datasource and a file that exists', () => {
  const on = (path: string) => ({ driver: 'memory', config: { persistence: { type: 'file', path } } });

  it('does not replace a file it did not write', async () => {
    const file = join(elsewhere, 'settings.json');
    for (const text of ['{"port": 3000}', '[]', 'plain text', '']) {
      writeFileSync(file, text);
      const { ql } = await boot([{ name: 'stored', ...on(file) }]);
      expect(ql.getDriverByName('stored')).toBeUndefined();
      expect(readFileSync(file, 'utf-8')).toBe(text);
    }
  });

  it('nor a file it did not write under the name it saves through', async () => {
    const file = join(elsewhere, 'state.json');
    writeFileSync(`${file}.tmp`, 'plain text');
    expect((await boot([{ name: 'stored', ...on(file) }])).ql.getDriverByName('stored')).toBeUndefined();
    expect(readFileSync(`${file}.tmp`, 'utf-8')).toBe('plain text');
    symlinkSync(join(project, '.env'), join(elsewhere, 'other.json.tmp'));
    expect((await boot([{ name: 'stored', ...on(join(elsewhere, 'other.json')) }])).ql.getDriverByName('stored')).toBeUndefined();
    // A save that was cut short is its own.
    writeFileSync(`${file}.tmp`, '{\n  "task": [\n    {\n      "id"');
    expect((await boot([{ name: 'stored', ...on(file) }])).ql.getDriverByName('stored')).toBeDefined();
  });

  it('is judged at Test by the default file its name gives it', async () => {
    const { admin } = await boot();
    const config = { persistence: 'file' };
    mkdirSync(DATA, { recursive: true });
    writeFileSync(join(DATA, 'memory-taken.json'), 'plain text');
    expect(await admin.testConnection({ name: 'taken', driver: 'memory', config })).toMatchObject({ ok: false, error: expect.stringMatching(KEPT) });
    expect(await admin.testConnection({ name: 'free', driver: 'memory', config })).toMatchObject({ ok: true });
  });

  it('opens the file it wrote again, and its own default file', async () => {
    const file = join(elsewhere, 'state.json');
    writeFileSync(file, '{"task": [{"id": "1"}]}');
    const { ql } = await boot([{ name: 'stored', ...on(file) }, { name: 'plain', driver: 'memory', config: {} }]);
    expect(ql.getDriverByName('stored')).toBeDefined();
    expect(ql.getDriverByName('plain')).toBeDefined();
    expect(await declare({ driver: 'memory', config: {} }, 'package')).toMatchObject({ status: 'connected' });
  });
});

describe('every database the project declares is kept, connected or not', () => {
  const at = (name: string, file: string, more = {}) => ({ name, driver: 'sqlite', autoConnect: true, config: { filename: file }, ...more });

  it('from a package listed before it', async () => {
    const { connection } = await boot([], { store: ':memory:' });
    const packaged = at('packaged', join(DATA, 'crm.db'));
    const results = await connection.connectDeclared({ datasources: [packaged, at('crm', join(DATA, 'crm.db'))], installed: [packaged] });
    expect(results).toMatchObject([
      { name: 'packaged', status: 'skipped-policy', reason: expect.stringMatching(KEPT) },
      { name: 'crm', status: 'connected' },
    ]);
  });

  it.each([['switched off', { active: false }], ['not connected by the start', { autoConnect: false }]])('when it is %s', async (_what, more) => {
    const file = join(elsewhere, 'crm.db');
    const { admin, connection } = await boot([], { store: ':memory:' });
    expect(await connection.connectDeclared({ datasources: [at('crm', file, more)] })).toEqual([]);
    expect(await admin.testConnection({ name: 'draft', driver: 'sqlite', config: { filename: file } }))
      .toMatchObject({ ok: false, error: expect.stringMatching(KEPT) });
  });
});

describe('two datasources of one name', () => {
  it('each is judged by who declares it', async () => {
    const { connection } = await boot([], { store: ':memory:' });
    const own = { name: 'shared', driver: 'sqlite', autoConnect: true, config: { filename: join(elsewhere, 'own.db') } };
    const packaged = { ...own, config: { filename: join(elsewhere, 'packaged.db') } };
    const results = await connection.connectDeclared({ datasources: [packaged, own], installed: [packaged] });
    expect(results.map((r) => r.status)).toEqual(['skipped-policy', 'connected']);
    expect(existsSync(join(elsewhere, 'packaged.db'))).toBe(false);
  });
});

describe('a file is named by its path', () => {
  it.each([
    ['sqlite', 'form 1', { filename: 'file:x.db' }],
    ['sqlite', 'form 2', { filename: 'FILE:x.db' }],
    ['sqlite-wasm', 'form 1', { filename: 'file:x.db' }],
    ['turso', 'form 1', { url: 'file:file:x.db' }],
    ['turso', 'form 2', { url: 'file:file%3Ax.db' }],
  ])('%s: a second scheme or a URI is refused, %s', async (driver, _form, config) => {
    const { admin, connection } = await boot([{ name: 'stored', driver, config }]);
    expect(await admin.testConnection({ name: 'draft', driver, config }))
      .toMatchObject({ ok: false, error: expect.stringMatching(/write the path itself/) });
    expect(connection.getConnectionState('stored')).toMatchObject({ status: 'skipped-policy' });
  });

  it('the project writes it as it likes', async () => {
    expect(await declare({ driver: 'sqlite', config: { filename: 'file:x.db' } }, 'host')).toMatchObject({ status: 'connected' });
  });
});

describe('a default database of another engine', () => {
  const draft = (file: string) => ({ name: 'draft', driver: 'sqlite', config: { filename: file } });

  it('in memory with a file to save to: that file is kept', async () => {
    const file = join(elsewhere, 'state.json');
    const first = await boot();
    await first.connection.connectDeclared({ datasources: [{ name: 'primary', driver: 'memory', autoConnect: true, config: { persistence: { type: 'file', path: file } } }] });
    const { admin } = await boot([], { hostDriver: first.ql.getDriverByName('primary') });
    expect(await admin.testConnection(draft(file))).toMatchObject({ ok: false, error: expect.stringMatching(KEPT) });
  });

  it('over a `file:` url: the file it leads to is kept', async () => {
    const file = join(elsewhere, 'main.db');
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    (driver as unknown as { config: { connection: unknown } }).config.connection = { filename: `file:${file}` };
    const { admin } = await boot([], { hostDriver: driver });
    expect(await admin.testConnection(draft(file))).toMatchObject({ ok: false, error: expect.stringMatching(KEPT) });
  });
});

describe('turso: the url is judged by the file it leads to', () => {
  it.each<[string, (file: string) => string]>([
    ['form 1', (f) => `file:${f}?mode=rwc`],
    ['form 2', (f) => `file://${f}`],
    ['form 3', (f) => `file:${f.replace('.env', '%2eenv')}`],
    ['form 4', (f) => `FILE:${f}`],
  ])('%s', async (_what, url) => {
    const { admin } = await boot();
    expect(await admin.testConnection({ name: 'draft', driver: 'turso', config: { url: url(join(project, '.env')) } }))
      .toMatchObject({ ok: false, error: expect.stringMatching(KEPT) });
  });
});
