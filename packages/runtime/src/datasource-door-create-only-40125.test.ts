// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40125] The Setup datasource door's create is a CREATE, and its save says
 * so (`createOnly`), on the REAL kernel save.
 *
 * The create carried only the first-write pin (`parentVersion: null`), which
 * asks for no PUBLISHED row of the name. The door's own "already exists" check
 * reads the registered datasources, which a pending draft is not among. So a
 * pending DRAFT of the name in the landing package passed both, and the
 * datasource was published beside it, where the draft's later publish would
 * replace it. With `createOnly` that draft refuses the create; the door answers
 * its own already-exists refusal, which names the datasource once, and stores
 * nothing.
 *
 * Composition, as `datasource-door-driver-change-carry-forward-39737.test.ts`:
 * `DatasourceAdminServicePlugin` with the real `ObjectStackProtocolImplementation`
 * as its `protocol` service, over one stub engine holding `sys_metadata`. The
 * landing package is a writable package the engine's registry lists. The draft
 * is seeded through the real save in draft mode.
 */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  assertEngineDeleteDispatch,
  assertEngineFindOnePredicate,
  assertEngineUpdateDispatch,
} from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { DatasourceAdminServicePlugin } from '@objectstack/service-datasource';
// Pays these dist-resolved deps' first load at collection, never inside a clocked case.
import '@objectstack/lint';

type Row = Record<string, any>;

const whereValueMatches = (actual: unknown, want: unknown): boolean =>
  want !== null && typeof want === 'object' && Array.isArray((want as { $in?: unknown }).$in)
    ? (want as { $in: unknown[] }).$in.includes(actual)
    : actual === want;

const matches = (r: Row, where: Row = {}): boolean =>
  Object.entries(where).every(([k, v]) => {
    if (k.startsWith('$')) throw new Error(`engine double: no '${k}' combinator`);
    return v === undefined || whereValueMatches(r[k], v);
  });

/** One stub engine over `sys_metadata`, serving both the kernel save and the door. */
function makeEngine() {
  const rows: Row[] = [];
  let nextId = 0;
  const drivers = new Map<string, unknown>();
  const engine: any = {
    rows,
    async findOne(table: string, opts: { where: Row }) {
      assertEngineFindOnePredicate(table, opts);
      return rows.find((r) => matches(r, opts.where)) ?? null;
    },
    async find(_table: string, opts: { where?: Row; limit?: number }) {
      const hits = rows.filter((r) => matches(r, opts?.where));
      return typeof opts?.limit === 'number' ? hits.slice(0, opts.limit) : hits;
    },
    async insert(table: string, data: Row) {
      if (table !== 'sys_metadata') return { id: 'side_table' };
      const row = { id: `r_${++nextId}`, ...data };
      rows.push(row);
      return { id: row.id };
    },
    async update(table: string, data: Row, opts: { where: Row }) {
      assertEngineUpdateDispatch(data, opts);
      if (table !== 'sys_metadata') return { id: null };
      const row = rows.find((r) => matches(r, opts.where));
      if (!row) return { id: null };
      Object.assign(row, data);
      return { id: row.id };
    },
    async delete(_table: string, opts: { where: Row }) {
      assertEngineDeleteDispatch(opts);
      const i = rows.findIndex((r) => matches(r, opts.where));
      if (i >= 0) rows.splice(i, 1);
      return true;
    },
    async transaction<T>(cb: (ctx: any, info: { owned: boolean }) => Promise<T>): Promise<T> {
      return cb(undefined, { owned: true });
    },
    async syncObjectSchema() { /* no DDL in this stub */ },
    registerDriver: (driver: { name: string }) => void drivers.set(driver.name, driver),
    unregisterDriver: (name: string) => drivers.delete(name),
    getDriverByName: (name: string) => drivers.get(name),
    registerDatasourceDef() {},
    markDatasourceUnavailable() {},
    clearDatasourceUnavailable() {},
    registry: {
      listItems: () => [],
      isPackageDisabled: () => false,
      getItem: () => undefined,
      registerItem: () => {},
      registerObject: () => {},
    },
  };
  return engine;
}

const LANDING = 'com.acme.ops';
const SQLITE = { driver: 'sqlite', config: { filename: ':memory:' } };

async function boot() {
  const engine = makeEngine();
  const packages = new Map<string, unknown>([[LANDING, { manifest: { id: LANDING, version: '1.0.0', type: 'app', namespace: 'ops' } }]]);
  engine.registry.getPackage = (id: string) => packages.get(id);
  engine.registry.getAllPackages = () => [...packages.values()];
  const registry = new Map<string, unknown>();
  const metadata = {
    get: async (_t: string, n: string) => registry.get(n),
    list: async () => [...registry.values()],
    register: async (_t: string, n: string, d: unknown) => void registry.set(n, d),
    unregister: async (_t: string, n: string) => void registry.delete(n),
  };
  const driverFactory = {
    supports: (_id: string) => true,
    create: async (spec: { name: string }) => ({ driver: { name: spec.name } as never, connect: async () => {}, disconnect: async () => {} }),
  };
  const protocol = new ObjectStackProtocolImplementation(engine);
  const services: Record<string, unknown> = { metadata, data: engine, protocol };
  const ctx: any = {
    getService: (name: string) => {
      if (name in services) return services[name];
      throw new Error(`no service ${name}`);
    },
    registerService: (name: string, svc: unknown) => void (services[name] = svc),
    trigger: async () => {},
    logger: { warn() {}, info() {}, error() {}, debug() {} },
  };
  const plugin = new DatasourceAdminServicePlugin({ driverFactory: driverFactory as never });
  await plugin.init(ctx);
  const door = services['datasource-admin'] as {
    createDatasource(input: Row, secret?: unknown, landing?: { package?: string }): Promise<Row>;
  };
  const rows = (name: string) => engine.rows
    .filter((r: Row) => r.type === 'datasource' && r.name === name)
    .map((r: Row) => ({ package_id: r.package_id ?? null, state: r.state, metadata: r.metadata }));
  return { door, protocol, rows, registry, engine, start: () => plugin.start(ctx) };
}

describe('[#40125] the Setup datasource create over the real kernel save: a pending draft of the name takes it', () => {
  it('refuses the create with the door\'s own already-exists refusal, and stores nothing beside the draft', async () => {
    const b = await boot();
    await b.protocol.saveMetaItem({
      type: 'datasource', name: 'wh', item: { name: 'wh', label: 'Held draft', ...SQLITE }, mode: 'draft', packageId: LANDING,
    } as any);
    const before = b.rows('wh');
    expect(before.map((r: Row) => [r.package_id, r.state])).toEqual([[LANDING, 'draft']]);

    const err: any = await b.door.createDatasource({ name: 'wh', label: 'Warehouse', ...SQLITE }, undefined, { package: LANDING })
      .then(() => null, (e: unknown) => e);

    expect(err, 'the create was taken').not.toBeNull();
    expect({ code: err.code, status: err.status, reason: err.details?.reason })
      .toEqual({ code: 'DATASOURCE_ADMIN_ERROR', status: 400, reason: 'already_exists' });
    expect(String(err.message).split('wh').length - 1, 'the sentence names the datasource once').toBe(1);
    expect(b.rows('wh')).toEqual(before);
    expect(b.registry.has('wh')).toBe(false);
  });

  it('CONTROL — a name the landing package holds no row of is created and published there', async () => {
    const b = await boot();
    await b.protocol.saveMetaItem({
      type: 'datasource', name: 'other', item: { name: 'other', label: 'Other draft', ...SQLITE }, mode: 'draft', packageId: LANDING,
    } as any);

    await b.door.createDatasource({ name: 'wh', label: 'Warehouse', ...SQLITE }, undefined, { package: LANDING });

    expect(b.rows('wh').map((r: Row) => [r.package_id, r.state])).toEqual([[LANDING, 'active']]);
  });
});

const save = (b: Awaited<ReturnType<typeof boot>>, item: Row, over: Row = {}) => b.protocol.saveMetaItem({
  type: 'datasource', name: item.name, item, packageId: LANDING, ...over,
} as any);
const thrown = (p: Promise<unknown>): Promise<any> => p.then(() => null, (e: unknown) => e);
/** A row stored before this refusal: laid into the store, past every door. */
const lay = (b: Awaited<ReturnType<typeof boot>>, item: Row, state = 'active') => b.engine.rows.push({
  id: `laid_${state}_${item.name}`, type: 'datasource', name: item.name, state, package_id: LANDING, version: 1, metadata: JSON.stringify(item),
});

describe('the metadata door refuses a file the admin door refuses, over the real kernel save', () => {
  const OLD = { name: 'old', label: 'Old', driver: 'sqlite', config: { filename: 'file:data/x.db' } };

  it.each([
    ['sqlite, a `file:` url', { driver: 'sqlite', config: { filename: 'file:data/x.db' } }, 'config.filename'],
    ['sqlite-wasm, a `file:` url', { driver: 'sqlite-wasm', config: { filename: 'file:data/x.db' } }, 'config.filename'],
    ['sqlite, an environment file', { driver: 'sqlite', config: { filename: '.env' } }, 'config.filename'],
    ['turso, `file:` twice', { driver: 'turso', config: { url: 'file:file:data/x.db' } }, 'config.url'],
  ])('%s: the same answer from both doors, for a draft too, and nothing stored', async (_case, declared, key) => {
    const b = await boot();
    await b.start();
    const item = { name: 'wh', label: 'Warehouse', ...declared };
    const admin = await thrown(b.door.createDatasource(item, undefined, { package: LANDING }));
    for (const mode of ['publish', 'draft']) {
      const err = await thrown(save(b, structuredClone(item), { mode }));
      expect(err, `the ${mode} save was taken`).not.toBeNull();
      expect({ code: err.code, status: err.status }).toEqual({ code: 'DATASOURCE_ADMIN_ERROR', status: 400 });
      expect({ message: err.message, details: err.details }).toEqual({ message: admin.message, details: admin.details });
      expect(err.issues).toEqual([{ path: key, message: expect.any(String), code: 'custom' }]);
    }
    expect(b.rows('wh')).toEqual([]);
  });

  it('a plain path, `:memory:` and a driver with no file are saved as before', async () => {
    const b = await boot();
    await b.start();
    await save(b, { name: 'plain', label: 'Plain', driver: 'sqlite', config: { filename: 'data/x.db' } });
    await save(b, { name: 'mem', label: 'Mem', ...SQLITE });
    await save(b, { name: 'pg', label: 'Pg', driver: 'postgres', config: { host: 'db', database: 'x', username: 'u' } });
    for (const name of ['plain', 'mem', 'pg']) expect(b.rows(name).map((r: Row) => r.state)).toEqual(['active']);
  });

  it('a row stored with such a path is restored at a start, can be edited where it stands, and can be repaired', async () => {
    const b = await boot();
    lay(b, OLD);
    await b.start();
    expect(b.registry.get('old')).toMatchObject({ label: 'Old' });

    await save(b, { ...OLD, label: 'Switched off', active: false });
    expect(JSON.parse(b.rows('old')[0].metadata)).toMatchObject({ label: 'Switched off', active: false });
    expect(await thrown(save(b, { ...OLD, config: { filename: 'file:data/y.db' } }))).toMatchObject({ code: 'DATASOURCE_ADMIN_ERROR', status: 400 });
    await save(b, { ...OLD, config: { filename: 'data/x.db' } });
    expect(JSON.parse(b.rows('old')[0].metadata).config).toEqual({ filename: 'data/x.db' });
  });
});

describe('the metadata door refuses a SQLite path the disk refuses, as the admin door does, over the real kernel save', () => {
  const UNUSABLE = 'the server cannot open or create the file this setting names';
  let dir: string;
  /** A path under a regular file: nothing can open or create it. */
  let refused: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'ds-disk-refuses-'));
    writeFileSync(join(dir, 'plain-file'), '');
    refused = join(dir, 'plain-file', 'x.db');
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const sqlite = (name: string, filename: string, over: Row = {}) => ({ name, label: name, driver: 'sqlite', config: { filename }, ...over });

  it.each(['sqlite', 'sqlite3', 'sqlite-wasm'])('%s: the same answer from both doors, for a draft too, and nothing stored', async (driver) => {
    const b = await boot();
    await b.start();
    const item = sqlite('wh', refused, { driver });
    const admin = await thrown(b.door.createDatasource(item, undefined, { package: LANDING }));
    expect({ code: admin?.code, status: admin?.status }).toEqual({ code: 'DATASOURCE_ADMIN_ERROR', status: 400 });
    for (const mode of ['publish', 'draft']) {
      const err = await thrown(save(b, structuredClone(item), { mode }));
      expect(err, `the ${mode} save was taken`).not.toBeNull();
      expect({ code: err.code, status: err.status, message: err.message, details: err.details })
        .toEqual({ code: admin.code, status: admin.status, message: admin.message, details: admin.details });
      expect(err.issues).toEqual([{ path: 'config.filename', message: UNUSABLE, code: 'custom' }]);
    }
    expect(b.rows('wh')).toEqual([]);
  });

  it('every cause gets the one sentence from both doors, and the cause goes to the server log', async () => {
    const b = await boot();
    await b.start();
    symlinkSync(join(dir, 'gone', 'target.db'), join(dir, 'dangling.db'));
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      for (const [filename, cause] of [
        [refused, 'ENOTDIR'],
        [relative(process.cwd(), refused), 'ENOTDIR'],
        [join(dir, 'dangling.db'), 'does not exist'],
        [join(dir, `${'n'.repeat(300)}.db`), 'ENAMETOOLONG'],
      ]) {
        const item = sqlite('wh', filename);
        for (const door of [() => b.door.createDatasource(item, undefined, { package: LANDING }), () => save(b, structuredClone(item))]) {
          log.mockClear();
          const err = await thrown(door());
          expect(err?.message).toBe(`Invalid configuration for driver 'sqlite': config.filename: ${UNUSABLE}`);
          expect(JSON.stringify({ ...err })).not.toMatch(new RegExp(`${cause}|plain-file|dangling|${dir}`));
          expect(log.mock.calls.flat().join('\n')).toContain(cause);
        }
      }
    } finally {
      log.mockRestore();
    }
    expect(b.rows('wh')).toEqual([]);
  });

  it('a file that is there, and one that can still be created, are saved, and the save creates nothing', async () => {
    const b = await boot();
    await b.start();
    writeFileSync(join(dir, 'there.db'), '');
    await save(b, sqlite('there', join(dir, 'there.db')));
    await save(b, sqlite('later', join(dir, 'new', 'later.db')));
    for (const name of ['there', 'later']) expect(b.rows(name).map((r: Row) => r.state)).toEqual(['active']);
    // `mkdir` of a directory that is there would throw.
    mkdirSync(join(dir, 'new'));
  });

  it('a stored datasource whose file cannot be opened any more is renamed, switched off and repaired, and never moved to another such file', async () => {
    const b = await boot();
    lay(b, sqlite('old', refused));
    await b.start();
    const stored = () => JSON.parse(b.rows('old')[0].metadata);

    await save(b, sqlite('old', refused, { label: 'Renamed' }));
    expect(stored()).toMatchObject({ label: 'Renamed', config: { filename: refused } });
    await save(b, sqlite('old', refused, { label: 'Renamed', active: false }));
    expect(stored()).toMatchObject({ active: false });
    expect(await thrown(save(b, sqlite('old', join(dir, 'plain-file', 'y.db'))))).toMatchObject({ code: 'DATASOURCE_ADMIN_ERROR', status: 400 });
    expect(stored()).toMatchObject({ active: false, config: { filename: refused } });
    await save(b, sqlite('old', join(dir, 'repaired.db')));
    expect(stored()).toMatchObject({ config: { filename: join(dir, 'repaired.db') } });
  });
});
