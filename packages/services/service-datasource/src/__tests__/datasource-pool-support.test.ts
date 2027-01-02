// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #5714 — `datasource.pool` was honoured by the `postgres` / `mysql`
// arms and DROPPED IN SILENCE by `sqlite` / `sqlite-wasm`, which take no pool
// option at all. Measured on `origin/main` before this change:
//
//   sqlite   + pool{min:3,max:9}  knex.client.config.pool {"createTimeoutMillis":15000}  live {min:1,max:1}
//   postgres + pool{min:3,max:9}  knex config.pool {"min":3,"max":9}                     live {min:3,max:9}
//
// The maintainer ruling (2026-08-06, option B) is that a declaration either
// takes effect or is rejected out loud — never dropped. These tests pin the
// rejection at each door it can come in through, and pin that the arms which
// DO honour the block still do.
//
// #5931 — the SISTER ARM. `memory` dropped `pool` exactly as silently
// (`buildMemoryConfig` reads `spec.config` only, and `InMemoryDriver` has no
// pool concept whatsoever), but it was left out of the rejected set because
// #5714's ruling was scoped to the two sqlite arms. Measured the same way:
//
//   memory + pool{min:3,max:9}   driver config {"persistence":false}   pool undefined
//
// The maintainer ruling of 2026-08-07 folds it in, with its own explanation
// rather than SQLite's, and sets the default for the next sister arm (#6140).
// The pin that used to hold `memory` OUT of the set is flipped below, not
// deleted — it is the same fact, re-judged.

// #7243 — THE REMAINDER. `turso` never read `spec.pool` either. Maintainer
// ruling 2026-08-11: it joins the set WHOLE-ARM (no fork by url mode). The same
// ruling rejected the two timeout keys the MongoDB arm did not read; that arm,
// and with it the per-key half of this gate, left with the driver. `memory`
// stays in the set: a declared datasource on it is judged before it connects.
//
// ⚠️ Every case below asserts the message's CONTENT, never merely that
// something threw. On the turso arm a bare `.toThrow()` is green before the fix
// too: `@objectstack/driver-turso` is not installed in this package, so the
// unfixed arm throws the missing-package error a few lines further down.

import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { DatasourceSchema } from '@objectstack/spec/data';
import {
  POOL_UNSUPPORTED_DRIVER_IDS,
  driverReadsDeclaredPool,
  unsupportedPoolIssue,
  unsupportedPoolMessage,
  assertDatasourcePoolSupported,
} from '../datasource-pool-support.js';
import { createDefaultDatasourceDriverFactory } from '../default-datasource-driver-factory.js';
import {
  DatasourceConnectionService,
  type ConnectableDatasource,
  type ConnectionEngineLike,
} from '../datasource-connection-service.js';
import { DatasourceAdminService, type StoredDatasource } from '../datasource-admin-service.js';
import type { IDatasourceDriverFactory } from '../contracts/datasource-driver-factory.js';
import type { IDataDriver } from '@objectstack/spec/contracts';
// [#23184] The first load of what the drivers stand on is paid HERE, at module
// load, and not inside the first clocked case: clocked windows measure
// behaviour, never loading (AGENTS.md, Build & Test; the clocked-window rule of
// `check-test-source-alias`). The factory reaches every driver through a lazy
// `await import()`, and every driver imports `@objectstack/core`, which this
// package's vitest config aliases to its SOURCE. So the first `create()` to get
// past the pool gate used to pay a cold transform of
// core's whole module graph: 7-9 s of this file's ~9 s of clocked wall on a
// 4 vCPU dev container, against milliseconds of construction. `driver-sql`
// (knex; the `sqlite`, `postgres` and `mysql` arms) is the next 0.5-1.3 s.
// The module cache hands the drivers these same instances, so nothing a case
// runs is different.
import '@objectstack/core';
import '@objectstack/driver-sql';
import '@objectstack/driver-sqlite-wasm';
import { refusalAccount } from './refusal-account.js';
import { thrownRefusalText } from '../datasource-refusal.js';

describe('#5714 — which driver arms read a declared `pool`', () => {
  it('names the two sqlite arms, `memory` and `turso` as unable to honour it (#5931 / #7243)', () => {
    expect([...POOL_UNSUPPORTED_DRIVER_IDS]).toEqual(['memory', 'sqlite', 'sqlite-wasm', 'turso']);
  });

  it('rejects every spelling of the sqlite arms, case-insensitively', () => {
    for (const id of ['sqlite', 'sqlite3', 'better-sqlite3', 'SQLite', 'sqlite-wasm', 'wasm-sqlite']) {
      expect(driverReadsDeclaredPool(id), id).toBe(false);
    }
  });

  it('leaves the pooled built-ins alone', () => {
    for (const id of ['postgres', 'pg', 'postgresql', 'mysql', 'mysql2', 'mariadb']) {
      expect(driverReadsDeclaredPool(id), id).toBe(true);
    }
  });

  // The same boundary the `datasource.config` gate draws (#4410): we judge what
  // we can construct. A plugin driver may well pool, and rejecting a key
  // against a contract we do not ship would be worse than the silence.
  it('does not judge a driver id the platform ships no contract for', () => {
    expect(driverReadsDeclaredPool('com.vendor.snowflake')).toBe(true);
    expect(unsupportedPoolIssue({ driver: 'com.vendor.snowflake', pool: { min: 3, max: 9 } })).toBeUndefined();
  });

  // THE FLIPPED PIN (#5931). This case used to assert the opposite — `memory`
  // deliberately OUT of the rejected set, pending a ruling — and #5954 left it
  // green on purpose so the hole would read as drawn rather than overlooked.
  // The ruling of 2026-08-07 folded the arm in, so the same fact now has the
  // opposite verdict. Every spelling, because `mingo` and `in-memory` build the
  // very same driver.
  it('rejects `memory` and every spelling of it (#5931 — the flipped pin)', () => {
    for (const id of ['memory', 'inmemory', 'in-memory', 'mingo', 'Memory', '  MEMORY  ']) {
      expect(driverReadsDeclaredPool(id), id).toBe(false);
    }
  });

  it('treats an absent or empty block as no declaration', () => {
    for (const driver of ['sqlite', 'memory']) {
      expect(unsupportedPoolIssue({ driver }), driver).toBeUndefined();
      expect(unsupportedPoolIssue({ driver, pool: {} }), driver).toBeUndefined();
      expect(unsupportedPoolIssue({ driver, pool: undefined }), driver).toBeUndefined();
    }
  });

  it('names the datasource and the one edit that fixes it', () => {
    const msg = unsupportedPoolIssue({ driver: 'sqlite', pool: { min: 1, max: 5 }, name: 'crm_primary' });
    expect(msg).toContain(`Datasource 'crm_primary'`);
    expect(msg).toMatch(/Remove `pool` from this datasource declaration/);
    expect(msg).toMatch(/postgres \/ mysql\)/);
  });

  // #5794's lesson: a fix instruction, never an escape-hatch instruction. An
  // authoring mistake has a correction; suggesting an env var that boots past
  // it (or a different driver) sends the author away from the fix.
  it('offers no escape hatch and no "use another driver" advice', () => {
    for (const driver of ['sqlite-wasm', 'memory']) {
      const msg = unsupportedPoolIssue({ driver, pool: { max: 9 }, name: 'ds' }) ?? '';
      expect(msg, driver).not.toMatch(/OS_ALLOW_DRIVER_CONNECT_FAILURE/);
      expect(msg, driver).not.toMatch(/OS_[A-Z_]*=1/);
      expect(msg, driver).not.toMatch(/switch|instead use|change the driver/i);
    }
  });

  // #5931 — the memory arm gets its OWN explanation. The ruling was explicit
  // that SQLite's sentence must not be reused, and the reason is not style:
  // "the driver owns the connection strategy" would send the author looking for
  // a strategy knob, when the truth is that there is no connection to pool.
  it('explains `memory` in its own terms, never SQLite\'s (#5931)', () => {
    const msg = unsupportedPoolIssue({ driver: 'memory', pool: { min: 3, max: 9 }, name: 'scratch' }) ?? '';
    expect(msg).toContain(`Datasource 'scratch'`);
    expect(msg).toContain(`the 'memory' driver does not read it`);
    expect(msg).toMatch(/no pool to size, and no connection to pool/);
    expect(msg).toMatch(/plain data structure inside this process/);
    // …and not one part of SQLite's reasoning, which is about a DIFFERENT
    // failure (one datasource split across several stores).
    expect(msg).not.toMatch(/SQLite/);
    expect(msg).not.toMatch(/connection strategy is owned by the driver/);
    expect(msg).not.toMatch(/SEPARATE, empty database/);
    expect(msg).not.toMatch(/split one datasource's data/);
    // The shared frame survives: the one edit that fixes it, and where the key
    // stays meaningful.
    expect(msg).toMatch(/Remove `pool` from this datasource declaration/);
    expect(msg).toMatch(/postgres \/ mysql\)/);
  });

  it('quotes the spelling the author actually wrote, with the memory reason behind it', () => {
    const msg = unsupportedPoolIssue({ driver: 'mingo', pool: { max: 2 }, name: 'scratch' }) ?? '';
    expect(msg).toContain(`the 'mingo' driver does not read it`);
    expect(msg).toMatch(/no pool to size, and no connection to pool/);
  });

  // The two sqlite arms' text is UNCHANGED by #5931 — pinned whole, against the
  // literal as it stood on `origin/main` before this change, because "we only
  // added an arm" is a claim about bytes.
  // Byte-for-byte as #5714 wrote it, except the closing clause: it names the
  // pooled drivers, and MongoDB is not one a datasource can use any more.
  it('leaves the sqlite arms\' message byte-for-byte as #5714 wrote it', () => {
    const expected =
      "Datasource 'crm_primary' declares a `pool` block, but the 'sqlite' driver does not read " +
      'it: a SQLite connection strategy is owned by the driver, not by the datasource — one ' +
      'connection per database, because a second connection to `:memory:` opens a SEPARATE, ' +
      "empty database. Sizing it here would therefore split one datasource's data across " +
      'several stores, so the block is rejected instead of dropped. Remove `pool` from this ' +
      'datasource declaration; it stays meaningful on the pooled drivers ' +
      '(postgres / mysql).';
    expect(unsupportedPoolMessage('sqlite', 'crm_primary')).toBe(expected);
    expect(unsupportedPoolMessage('sqlite-wasm', 'crm_primary'))
      .toBe(expected.replace("the 'sqlite' driver", "the 'sqlite-wasm' driver"));
  });

  // Unreachable through `unsupportedPoolIssue` (nothing produces a message for a
  // driver that reads the block), but the helper is exported and takes a plain
  // string. The honest answer there is the part true of every rejected arm —
  // never another arm's specific reasoning.
  it('borrows no arm\'s reasoning for a driver that is not in the set', () => {
    const msg = unsupportedPoolMessage('postgres');
    expect(msg).toMatch(/nothing in the block reaches a connection/);
    expect(msg).not.toMatch(/SQLite/);
    expect(msg).not.toMatch(/plain data structure inside this process/);
  });

  it('assert throws exactly when the issue is reported', () => {
    expect(() => assertDatasourcePoolSupported({ driver: 'sqlite', pool: { max: 5 } })).toThrow(/does not read it/);
    expect(() => assertDatasourcePoolSupported({ driver: 'memory', pool: { max: 5 } })).toThrow(/does not read it/);
    expect(() => assertDatasourcePoolSupported({ driver: 'postgres', pool: { max: 5 } })).not.toThrow();
  });
});

// ── Door 1: the driver factory — the site that dropped it ────────────────────
describe('#5714 — the driver factory rejects a pool it cannot honour', () => {
  const factory = () => createDefaultDatasourceDriverFactory({ dev: false });

  function knexConfigOf(driver: any): any {
    return driver?.config ?? driver?.knexConfig ?? driver?.options ?? {};
  }

  it('sqlite + pool is rejected instead of built with the block dropped', async () => {
    expect(await refusalAccount(
      factory().create({
        name: 'crm_primary',
        driver: 'sqlite',
        config: { filename: ':memory:' },
        pool: { min: 3, max: 9 },
      }),
    )).toMatch(/Datasource 'crm_primary' declares a `pool` block/);
  });

  it('sqlite-wasm + pool is rejected the same way', async () => {
    expect(await refusalAccount(
      factory().create({
        name: 'wasm_ds',
        driver: 'sqlite-wasm',
        config: { filename: ':memory:' },
        pool: { max: 9 },
      }),
    )).toMatch(/does not read it/);
  });

  it('sqlite WITHOUT a pool still builds exactly as before', async () => {
    const handle: any = await factory().create({
      name: 'crm_primary',
      driver: 'sqlite',
      config: { filename: ':memory:' },
    });
    const driver = handle.driver ?? handle;
    expect(driver?.constructor?.name).toMatch(/SqlDriver$/);
    try { await handle.disconnect?.(); } catch { /* pool never opened */ }
  });

  // The regression nails for the arms that DO honour it — the half of the
  // contract this change must not disturb.
  it('postgres still receives the declared pool', async () => {
    const handle: any = await factory().create({
      driver: 'postgres',
      config: { host: 'db.internal', database: 'analytics', username: 'app' },
      pool: { min: 3, max: 9, idleTimeoutMillis: 45_000 },
    });
    expect(knexConfigOf(handle.driver ?? handle).pool).toMatchObject({ min: 3, max: 9, idleTimeoutMillis: 45_000 });
    try { await handle.disconnect?.(); } catch { /* pool never opened */ }
  });

  it('mysql still receives the declared pool', async () => {
    const handle: any = await factory().create({
      driver: 'mysql',
      config: { url: 'mysql://user:pw@localhost:3306/db' },
      pool: { min: 3, max: 9 },
    });
    expect(knexConfigOf(handle.driver ?? handle).pool).toMatchObject({ min: 3, max: 9 });
    try { await handle.disconnect?.(); } catch { /* pool never opened */ }
  });
});

// ── Door 2: boot-time auto-connect ───────────────────────────────────────────
function fakeEngine() {
  const drivers = new Map<string, { name?: string }>();
  const engine: ConnectionEngineLike & { drivers: typeof drivers } = {
    drivers,
    registerDriver: (driver: any) => { drivers.set(driver.name, driver); },
    registerDatasourceDef: () => {},
    // [commit 77b91bdb4] The double deliberately stores MINIMAL stand-ins (a bare
    // `{ name }` is how these tests simulate an `onEnable`-registered
    // driver), while the derived seam member answers the contract's
    // `IDataDriver | undefined`. Narrowing on the way out keeps the double
    // loose where it is meant to be loose without re-widening the seam.
    getDriverByName: (name) => drivers.get(name) as IDataDriver | undefined,
  };
  return engine;
}

function fakeFactory(): IDatasourceDriverFactory {
  return {
    supports: () => true,
    create: vi.fn(async () => {
      const driver: any = { name: 'com.fake.driver' };
      return { driver, connect: async () => { driver.connected = true; } };
    }),
  };
}

function svc() {
  const engine = fakeEngine();
  const factory = fakeFactory();
  const warnings: string[] = [];
  const service = new DatasourceConnectionService({
    factory: () => factory,
    engine: () => engine,
    logger: { warn: (msg: string) => { warnings.push(msg); } },
  });
  return { service, engine, factory, warnings };
}

const sqliteWithPool: ConnectableDatasource = {
  name: 'crm_primary',
  driver: 'sqlite',
  config: { filename: ':memory:' },
  pool: { min: 1, max: 5 },
};

describe('#5714 — boot refuses a declared pool the driver cannot honour', () => {
  it('throws before anything is connected, even for a datasource the D2 gate would skip', async () => {
    const { service, factory, engine } = svc();
    // Managed + nothing bound: `isDatasourceAddressed` is false, so this
    // datasource never reaches a connect. Its `pool` block is exactly as
    // dropped as a connected one's — which is the app-crm specimen's shape.
    await expect(service.connectDeclared({ datasources: [sqliteWithPool], objects: [] }))
      .rejects.toThrow(/Datasource 'crm_primary' declares a `pool` block/);
    expect((factory.create as any).mock.calls.length).toBe(0);
    expect(engine.drivers.size).toBe(0);
  });

  // The verdict is about the metadata, not about the world, so the D5
  // degradation policy must not be able to swallow it.
  it('is an authoring verdict, not a connect failure: no degradation escape hatch', async () => {
    const { service } = svc();
    const err = await service
      .connectDeclared({ datasources: [sqliteWithPool], objects: [] })
      .then(() => undefined, (e: Error) => e);
    expect(err?.message).not.toMatch(/OS_ALLOW_DRIVER_CONNECT_FAILURE/);
    expect(err?.message).not.toMatch(/connect failed/);
  });

  it('names every offender in one throw', async () => {
    const { service } = svc();
    const err = await service
      .connectDeclared({
        datasources: [sqliteWithPool, { name: 'wasm_ds', driver: 'sqlite-wasm', pool: { max: 4 } }],
        objects: [],
      })
      .then(() => undefined, (e: Error) => e);
    expect(err?.message).toMatch(/2 declared datasource\(s\)/);
    expect(err?.message).toContain(`Datasource 'crm_primary'`);
    expect(err?.message).toContain(`Datasource 'wasm_ds'`);
  });

  // `active: false` is the operator's way to take a misconfigured datasource
  // out of service. A boot that refuses to start over one already switched off
  // would break the remedy itself.
  it('skips a datasource that is switched off', async () => {
    const { service } = svc();
    await expect(
      service.connectDeclared({ datasources: [{ ...sqliteWithPool, active: false }], objects: [] }),
    ).resolves.toEqual([]);
  });

  // #5931 — the same door, the sister arm. A memory datasource carrying a pool
  // used to boot silently and run on a store no pool setting ever touched.
  it('refuses a memory datasource carrying a pool, before anything is connected (#5931)', async () => {
    const { service, factory, engine } = svc();
    expect(await refusalAccount(
      service.connectDeclared({
        datasources: [{ name: 'scratch', driver: 'memory', config: {}, pool: { min: 3, max: 9 } }],
        objects: [],
      }),
    )).toMatch(/Datasource 'scratch' declares a `pool` block/);
    expect((factory.create as any).mock.calls.length).toBe(0);
    expect(engine.drivers.size).toBe(0);
  });

  it('names a memory offender alongside a sqlite one in the same throw', async () => {
    const { service } = svc();
    const err = await service
      .connectDeclared({
        datasources: [sqliteWithPool, { name: 'scratch', driver: 'memory', pool: { max: 4 } }],
        objects: [],
      })
      .then(() => undefined, (e: Error) => e);
    expect(err?.message).toMatch(/2 declared datasource\(s\)/);
    expect(err?.message).toContain(`Datasource 'crm_primary'`);
    expect(err?.message).toContain(`Datasource 'scratch'`);
    // Each offender keeps its own explanation in the aggregate.
    expect(err?.message).toMatch(/a SQLite connection strategy is owned by the driver/);
    expect(err?.message).toMatch(/no pool to size, and no connection to pool/);
  });

  it('leaves a sqlite datasource with no pool block connecting as before', async () => {
    const { service, engine } = svc();
    const results = await service.connectDeclared({
      datasources: [{ name: 'crm_primary', driver: 'sqlite', config: { filename: ':memory:' }, autoConnect: true }],
      objects: [],
    });
    expect(results.map((r) => r.status)).toEqual(['connected']);
    expect(engine.drivers.has('crm_primary')).toBe(true);
  });

  it('leaves a postgres datasource WITH a pool block connecting as before', async () => {
    const { service, engine } = svc();
    const results = await service.connectDeclared({
      datasources: [{
        name: 'reporting',
        driver: 'postgres',
        config: { host: 'db.internal', database: 'analytics' },
        pool: { min: 3, max: 9 },
        autoConnect: true,
      }],
      objects: [],
    });
    expect(results.map((r) => r.status)).toEqual(['connected']);
    expect(engine.drivers.has('reporting')).toBe(true);
  });

  // The runtime-admin path (`registerPool`) calls `connect()` directly rather
  // than through the boot pre-pass, so it carries its own guard.
  it('rejects on the direct connect() path too, without registering anything', async () => {
    const { service, engine, factory } = svc();
    expect(await refusalAccount(
      service.connect(sqliteWithPool, { context: { origin: 'runtime', trigger: 'runtime-admin' } }),
    )).toMatch(/declares a `pool` block/);
    expect((factory.create as any).mock.calls.length).toBe(0);
    expect(engine.drivers.size).toBe(0);
  });
});

// ── Door 3: the Setup wizard (runtime authoring) ─────────────────────────────
function adminHarness(seed: StoredDatasource[] = []) {
  const records: StoredDatasource[] = seed.map((r) => ({ ...r }));
  const registered: string[] = [];
  const service = new DatasourceAdminService({
    probe: async () => ({ ok: true }),
    listDatasourceRecords: async () => records.map((r) => ({ ...r })),
    getDatasourceRecord: async (n) => {
      const r = records.find((x) => x.name === n);
      return r ? { ...r } : undefined;
    },
    putDatasourceRecord: async (record) => {
      const idx = records.findIndex((r) => r.name === record.name && r.origin === 'runtime');
      if (idx >= 0) records[idx] = { ...record };
      else records.push({ ...record });
    },
    deleteDatasourceRecord: async () => {},
    writeSecret: async () => 'sys_secret://x#1',
    countBoundObjects: async () => 0,
    listObjectsBoundTo: async () => [],
    registerPool: (record) => { registered.push(record.name); },
  });
  return { service, records, registered };
}

describe('#5714 — the Setup wizard rejects it before the record is stored', () => {
  it('create: a sqlite draft carrying a pool never reaches the store', async () => {
    const { service, records, registered } = adminHarness();
    expect(await refusalAccount(
      service.createDatasource({
        name: 'local_cache',
        driver: 'sqlite',
        config: { filename: ':memory:' },
        pool: { min: 1, max: 5 },
      }),
    )).toMatch(/declares a `pool` block/);
    expect(records).toHaveLength(0);
    expect(registered).toHaveLength(0);
  });

  it('create: a postgres draft carrying a pool is stored as before', async () => {
    const { service, records } = adminHarness();
    await service.createDatasource({
      name: 'reporting',
      driver: 'postgres',
      config: { database: 'analytics' },
      pool: { min: 3, max: 9 },
    });
    expect(records[0]?.pool).toEqual({ min: 3, max: 9 });
  });

  it('update: patching a pool onto a stored sqlite datasource is rejected', async () => {
    const { service } = adminHarness([
      { name: 'local_cache', driver: 'sqlite', config: { filename: ':memory:' }, origin: 'runtime' },
    ]);
    expect(await refusalAccount(
      service.updateDatasource('local_cache', { pool: { min: 1, max: 5 } }),
    )).toMatch(/declares a `pool` block/);
  });

  it('update: switching a pooled datasource TO sqlite is rejected on the merged record', async () => {
    const { service } = adminHarness([
      { name: 'reporting', driver: 'postgres', config: {}, pool: { min: 3, max: 9 }, origin: 'runtime' },
    ]);
    expect(await refusalAccount(
      service.updateDatasource('reporting', { driver: 'sqlite', config: { filename: ':memory:' } }),
    )).toMatch(/declares a `pool` block/);
  });

  // A record written before this gate must stay editable — including the
  // `active: false` that takes it out of service. Same carve-out the #4410
  // config gate makes, for the same reason.
  it('update: a write that touches neither pool nor driver is not re-judged', async () => {
    const { service } = adminHarness([
      {
        name: 'local_cache',
        driver: 'sqlite',
        config: { filename: ':memory:' },
        pool: { min: 1, max: 5 },
        origin: 'runtime',
      },
    ]);
    const summary = await service.updateDatasource('local_cache', { active: false });
    expect(summary.active).toBe(false);
  });
});

// A rejection that RESOLVED is the failure this card is about — silently
// accepting a declaration nothing reads — so it must not surface as a confusing
// `undefined.message`. Reverse-verified: with the fix reverted, every caller of
// this helper fails with "…built it instead of rejecting", naming the cell.
// `IDatasourceDriverFactory.create` may answer synchronously, so this takes an
// `unknown` outcome rather than a `Promise` — a sync THROW still escapes to the
// call site, which fails the case with the real message either way.
async function rejectionOf(outcomeOrPromise: unknown): Promise<Error> {
  const outcome = await Promise.resolve(outcomeOrPromise).then(
    (value) => ({ value }),
    (error: Error) => ({ error }),
  );
  if ('error' in outcome) return outcome.error;
  throw new Error(
    `expected the declaration to be rejected, but it built it instead of rejecting: `
    + `${JSON.stringify(outcome.value)?.slice(0, 200)}`,
  );
}

// ── #7243: `turso` joins the rejected set, whole-arm ───────────────
describe('#7243 — a declared `pool` on a turso datasource is rejected, not dropped', () => {
  it('answers `false` for every spelling of the arm, case-insensitively', () => {
    for (const id of ['turso', 'libsql', 'Turso', 'LibSQL', '  TURSO  ']) {
      expect(driverReadsDeclaredPool(id), id).toBe(false);
    }
  });

  it('explains turso in its own terms — both transports, neither pooled', () => {
    const msg = unsupportedPoolIssue({ driver: 'turso', pool: { min: 3, max: 9 }, name: 'edge' }) ?? '';
    expect(msg).toContain(`Datasource 'edge'`);
    expect(msg).toContain(`the 'turso' driver does not read it`);
    // The local mode's reason and the remote mode's reason are BOTH named: the
    // ruling was whole-arm precisely because the two differ, and an author on
    // `libsql://` told only about `:memory:` would think the message was about
    // somebody else's datasource.
    expect(msg).toMatch(/`file:` \/ `:memory:` url runs the local engine/);
    expect(msg).toMatch(/better-sqlite3/);
    expect(msg).toMatch(/`libsql:\/\/` url is a remote request transport/);
    expect(msg).toMatch(/capped by `config\.concurrency`/);
    expect(msg).toMatch(/`TursoDriverConfig` has no `min` \/ `max`/);
    // The shared frame survives.
    expect(msg).toMatch(/rejected instead of dropped/);
    expect(msg).toMatch(/Remove `pool` from this datasource declaration/);
  });

  it('quotes the `libsql` spelling the author wrote, with the turso reason behind it', () => {
    const msg = unsupportedPoolIssue({ driver: 'libsql', pool: { max: 9 }, name: 'edge' }) ?? '';
    expect(msg).toContain(`the 'libsql' driver does not read it`);
    expect(msg).toMatch(/neither libSQL transport has a connection pool to size/);
  });

  it('does not paraphrase SQLite\'s reasoning, though it names the shared engine', () => {
    const msg = unsupportedPoolMessage('turso', 'edge');
    expect(msg).not.toMatch(/opens a SEPARATE, empty database/);
    expect(msg).not.toMatch(/split one datasource's data/);
    expect(msg).not.toMatch(/connection strategy is owned by the driver/);
  });

  it('offers no escape hatch and no "use another driver" advice', () => {
    const msg = unsupportedPoolIssue({ driver: 'turso', pool: { max: 9 }, name: 'edge' }) ?? '';
    expect(msg).not.toMatch(/OS_[A-Z_]*=1/);
    expect(msg).not.toMatch(/switch|instead use|change the driver/i);
  });

  it('treats an absent or empty block as no declaration, as on every other arm', () => {
    expect(unsupportedPoolIssue({ driver: 'turso' })).toBeUndefined();
    expect(unsupportedPoolIssue({ driver: 'turso', pool: {} })).toBeUndefined();
    expect(unsupportedPoolIssue({ driver: 'libsql', pool: undefined })).toBeUndefined();
  });

  // The arm's `pool`-blindness is the premise of the whole-arm verdict, so it is
  // pinned against the source rather than remembered. If someone ever wires
  // `spec.pool` into `TursoDriver`, this fails and the verdict gets re-judged
  // instead of quietly contradicting the code.
  it('pins that the turso arm reads no `spec.pool` key at all', () => {
    const src = readFileSync(new URL('../default-datasource-driver-factory.ts', import.meta.url), 'utf8');
    const arm = src.slice(src.indexOf(`if (kind === 'turso')`), src.indexOf(`return assertEveryBuiltinDriverHasAnArm(kind)`));
    expect(arm.length).toBeGreaterThan(500);
    expect(arm).toContain('new TursoDriver(');
    // Only comment lines may mention it — the constructor call must not.
    const ctor = arm.slice(arm.indexOf('new TursoDriver('));
    expect(ctor).not.toMatch(/spec\.pool|pool\./);
  });
});

// ── #7243 at all three doors ─────────────────────────────────────────────────
describe('#7243 — the factory rejects a turso pool before it builds anything', () => {
  const factory = () => createDefaultDatasourceDriverFactory({ dev: false });

  // ⚠️ The assertion here is the MESSAGE, not the throw. `@objectstack/driver-turso`
  // is not installed in this package, so before the fix this same call threw the
  // missing-package error — a bare `.rejects.toThrow()` could not tell them apart.
  it('turso + pool is rejected by the pool gate, not by the missing-package arm', async () => {
    const err = await rejectionOf(
      factory().create({
        name: 'edge',
        driver: 'turso',
        config: { url: 'file::memory:' },
        pool: { min: 3, max: 9 },
      }),
    );
    expect(err.message).toContain(`Datasource 'edge' declares a \`pool\` block`);
    expect(err.message).toMatch(/neither libSQL transport has a connection pool to size/);
    // The gate runs BEFORE the dynamic import, so the author is told about their
    // declaration rather than about an optional package they may not need.
    expect(err.message).not.toMatch(/is not installed/);
    expect(err.message).not.toMatch(/npm install @objectstack\/driver-turso/);
  });

  it('a remote-mode turso datasource is rejected the same way', async () => {
    const err = await rejectionOf(
      factory().create({
        name: 'edge',
        driver: 'libsql',
        config: { url: 'libsql://my-db.turso.io', authToken: 'jwt' },
        pool: { max: 9 },
      }),
    );
    expect(err.message).toContain(`Datasource 'edge' declares a \`pool\` block`);
    expect(err.message).not.toMatch(/is not installed/);
  });

  it('postgres keeps receiving both timeouts', async () => {
    const handle: any = await factory().create({
      driver: 'postgres',
      config: { host: 'db.internal', database: 'analytics', username: 'app' },
      pool: { min: 3, max: 9, idleTimeoutMillis: 45_000, connectionTimeoutMillis: 3000 },
    });
    const cfg = (handle.driver ?? handle)?.config ?? {};
    expect(cfg.pool).toMatchObject({ min: 3, max: 9, idleTimeoutMillis: 45_000, acquireTimeoutMillis: 3000 });
    try { await handle.disconnect?.(); } catch { /* pool never opened */ }
  });
});

describe('#7243 — boot and the Setup wizard refuse it too', () => {
  it('boot: a turso datasource carrying a pool never reaches a connect', async () => {
    const { service, factory, engine } = svc();
    const err = await rejectionOf(
      service.connectDeclared({
        datasources: [{ name: 'edge', driver: 'turso', config: { url: 'libsql://x.turso.io' }, pool: { max: 9 } }],
        objects: [],
      }),
    );
    expect(err.message).toContain(`Datasource 'edge' declares a \`pool\` block`);
    expect(err.message).toMatch(/neither libSQL transport has a connection pool to size/);
    expect((factory.create as any).mock.calls.length).toBe(0);
    expect(engine.drivers.size).toBe(0);
  });

  it('wizard: a turso draft carrying a pool never reaches the store', async () => {
    const { service, records, registered } = adminHarness();
    const err = await rejectionOf(
      service.createDatasource({
        name: 'edge', driver: 'turso', config: { url: 'libsql://x.turso.io' }, pool: { max: 9 },
      }),
    );
    expect(thrownRefusalText(err)).toMatch(/neither libSQL transport has a connection pool to size/);
    expect(records).toHaveLength(0);
    expect(registered).toHaveLength(0);
  });

  it('wizard: switching a pooled datasource TO turso is rejected on the merged record', async () => {
    const { service } = adminHarness([
      { name: 'reporting', driver: 'postgres', config: {}, pool: { min: 3, max: 9 }, origin: 'runtime' },
    ]);
    expect(await refusalAccount(
      service.updateDatasource('reporting', { driver: 'turso', config: { url: 'libsql://x.turso.io' } }),
    )).toMatch(/neither libSQL transport has a connection pool to size/);
  });
});

// `check:pm-dispatch-gates` reads this list to know which change to the block
// owes this package's tests, so a new `pool` key is judged on every arm.
describe('the pool block', () => {
  it('declares exactly these keys', () => {
    const declared = Object.keys((DatasourceSchema.shape.pool as any).unwrap().shape);
    expect(declared).toEqual(['min', 'max', 'idleTimeoutMillis', 'connectionTimeoutMillis']);
  });
});
