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
import '@objectstack/driver-memory';
import '@objectstack/driver-sqlite-wasm';
import type { DatasourceAdminService } from '../datasource-admin-service.js';
import type { ConnectResult, DatasourceConnectionService } from '../datasource-connection-service.js';
import { DatasourceAdminServicePlugin } from '../datasource-admin-plugin.js';
import { createDefaultDatasourceDriverFactory } from '../default-datasource-driver-factory.js';
import { kernelSaveFixture, TEST_PACKAGE } from './kernel-save.fixture.js';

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

/** A server whose own database is `store`, with `rows` stored in it. */
async function boot(rows: Row[] = [], options: { store?: string; dataDirectory?: string } = {}) {
  const ql = new ObjectQL();
  engines.push(ql);
  ql.registerDriver(
    new SqlDriver({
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
    trigger: async () => {},
    logger: { info() {}, warn: (m: string) => void warnings.push(m), error() {}, debug() {} },
  };
  const plugin = new DatasourceAdminServicePlugin({
    driverFactory: createDefaultDatasourceDriverFactory({}),
    ...(options.dataDirectory ? { dataDirectory: options.dataDirectory } : {}),
  });
  await plugin.init(ctx as never);
  await plugin.start(ctx as never);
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
  const [result] = await connection.connectDeclared({
    datasources: [{ name: 'declared', autoConnect: true, ...ds }],
    ...(by === 'package' ? { installed: ['declared'] } : {}),
  });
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

/** The turso driver is an optional package this one does not install, so its datasource is accepted, then fails to load. */
const opens = (driver: string) => (driver === 'turso' ? expect.stringMatching(/^(connected|failed-degraded)$/) : 'connected');

const KEPT = /names a file the server keeps for itself/;
const OUTSIDE = /by a relative path inside the server's data directory/;

describe.each(KEYS)('%s: the file `%s` names', (driver, key, on) => {
  describe("is never the platform's own database or an environment file", () => {
    const places: Array<[string, () => string]> = [
      ['the default database', () => join(project, DATA, 'objectstack.db')],
      ['the default database, relative', () => join(DATA, 'objectstack.db')],
      ['an earlier default name', () => join(project, DATA, 'dev.db')],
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

    it("the platform's own database is not connected", async () => {
      expect(await declare(on(join(DATA, 'objectstack.db')), 'package'))
        .toMatchObject({ status: 'skipped-policy', reason: expect.stringMatching(KEPT) });
    });

    it('a relative path inside it connects', async () => {
      expect(await declare(on(join(DATA, 'my_app.db')), 'package')).toMatchObject({ status: opens(driver) });
    });
  });

  describe('stays free', () => {
    it("the host project's own declaration, wherever the file is", async () => {
      expect(await declare(on(join(DATA, 'showcase_external.db')), 'host')).toMatchObject({ status: opens(driver) });
      expect(await declare(on(join(elsewhere, 'archive.db')), 'host')).toMatchObject({ status: opens(driver) });
    });

    it('a stored datasource at an ordinary path outside the data directory', async () => {
      const { connection } = await boot([{ name: 'stored', ...on(join(elsewhere, 'archive.db')) }]);
      expect(connection.getConnectionState('stored')).toMatchObject({ status: opens(driver) });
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

  it('opens the file it wrote again, and its own default file', async () => {
    const file = join(elsewhere, 'state.json');
    writeFileSync(file, '{"task": [{"id": "1"}]}');
    const { ql } = await boot([{ name: 'stored', ...on(file) }, { name: 'plain', driver: 'memory', config: {} }]);
    expect(ql.getDriverByName('stored')).toBeDefined();
    expect(ql.getDriverByName('plain')).toBeDefined();
    expect(await declare({ driver: 'memory', config: {} }, 'package')).toMatchObject({ status: 'connected' });
  });
});

describe('turso: every reading of the url is judged', () => {
  it.each<[string, (file: string) => string]>([
    ['with a query', (f) => `file:${f}?mode=rwc`],
    ['with an authority', (f) => `file://${f}`],
    ['with an escape', (f) => `file:${f.replace('.env', '%2eenv')}`],
    ['with the scheme in capitals', (f) => `FILE:${f}`],
  ])('%s', async (_what, url) => {
    const { admin } = await boot();
    expect(await admin.testConnection({ name: 'draft', driver: 'turso', config: { url: url(join(project, '.env')) } }))
      .toMatchObject({ ok: false, error: expect.stringMatching(KEPT) });
  });
});
