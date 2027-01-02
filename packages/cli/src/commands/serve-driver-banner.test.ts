// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// framework#3793 — the startup banner's `Driver:` row.
//
// The banner exists so a developer sees at a glance which database they are
// talking to. When the driver was wired by an app preset or by
// `EnvironmentKernelFactory` rather than by serve's own `OS_DATABASE_URL`
// fallback, that row comes from probing the registered driver — and for a
// datasource declared with a DSN it read `SqlDriver(pg)  → (unknown)`: the
// right driver, no address, at exactly the moment (an unreachable database)
// when the address is what you need.

// What `serve.ts` imports inside its functions, loaded here so no case pays for it
// (`check:test-source-alias`).
import '@objectstack/cloud-connection';
import '@objectstack/driver-sql';
import '@objectstack/driver-turso';
import '@objectstack/metadata';
import '@objectstack/metadata-protocol';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-hono-server';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/service-datasource';
import '@objectstack/service-settings';
import '@objectstack/spec/migrations';
import { describe, it, expect } from 'vitest';
import { describeRegisteredDriver } from './serve.js';
// `serve.ts` loads these inside function bodies. Loading them here pays the
// transform during collection, not inside a case's clocked window.
import '@objectstack/metadata-protocol';
import '@objectstack/metadata';
import '@objectstack/plugin-hono-server';
import '@objectstack/service-datasource';
import '@objectstack/rest';
import '@objectstack/service-settings';
import '@objectstack/cloud-connection';
import '@objectstack/driver-turso';
import '@objectstack/driver-sql';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-security';
import '@objectstack/spec/migrations';

/** A kernel whose `getService` throws for anything not registered, like the real one. */
function fakeKernel(services: Record<string, unknown>) {
  return {
    getService(name: string) {
      if (!(name in services)) throw new Error(`Service '${name}' not found`);
      return services[name];
    },
  };
}

describe('describeRegisteredDriver', () => {
  it('reads a DSN-declared pg datasource — the #3793 (unknown)', () => {
    // Exactly what `defaultDatasourceDriverFactory` hands `new SqlDriver(...)`
    // for a datasource whose config is `{ url }` / `{ connectionString }`.
    const kernel = fakeKernel({
      'driver.com.objectstack.driver.sql': {
        config: {
          client: 'pg',
          connection: { connectionString: 'postgres://u:p@127.0.0.1:59437/nope' },
          pool: { min: 0, max: 5 },
        },
      },
    });
    expect(describeRegisteredDriver(kernel)).toEqual({
      label: 'SqlDriver(pg)',
      url: 'postgres://127.0.0.1:59437/nope',
    });
  });

  it('keeps reading the shapes it already knew', () => {
    expect(describeRegisteredDriver(fakeKernel({
      'driver.sql': { config: { client: 'pg', connection: 'postgres://u:p@host:5432/app' } },
    }))).toEqual({ label: 'SqlDriver(pg)', url: 'postgres://host:5432/app' });

    expect(describeRegisteredDriver(fakeKernel({
      'driver.sql': { config: { client: 'better-sqlite3', connection: { filename: './data.db' } } },
    }))).toEqual({ label: 'SqlDriver(better-sqlite3)', url: './data.db', sqliteFile: './data.db' });

    expect(describeRegisteredDriver(fakeKernel({
      'driver.sql': { config: { client: 'pg', connection: { host: 'db.example.com', port: 5432, database: 'app' } } },
    }))).toEqual({ label: 'SqlDriver(pg)', url: 'db.example.com:5432/app' });
  });

  it('never puts credentials in the banner', () => {
    for (const connection of [
      'postgres://admin:hunter2@db.example.com:5432/app',
      { connectionString: 'postgres://admin:hunter2@db.example.com:5432/app' },
      { host: 'db.example.com', port: 5432, database: 'app', user: 'admin', password: 'hunter2' },
    ]) {
      const probe = describeRegisteredDriver(fakeKernel({
        'driver.sql': { config: { client: 'pg', connection } },
      }));
      expect(probe?.url).not.toContain('hunter2');
    }
  });

  it('reads the top-level url a remote TursoDriver keeps on its config', () => {
    // Every driver has a `config` property (a remote TursoDriver's holds a
    // `url`, InMemoryDriver's is `{}`), so the old "has a config → it's a
    // SqlDriver" early return meant such a boot banner read `(unknown)`.
    const kernel = fakeKernel({
      'driver.com.objectstack.driver.turso': {
        constructor: { name: 'TursoDriver' },
        name: 'com.objectstack.driver.turso',
        config: { client: 'better-sqlite3', url: 'libsql://app-org.turso.io?authToken=secret-jwt' },
      },
    });
    // The label is the knex client's, which a remote TursoDriver names too.
    expect(describeRegisteredDriver(kernel)).toEqual({
      label: 'SqlDriver(better-sqlite3)',
      url: 'libsql://app-org.turso.io',
    });
  });

  it('redacts the URL a driver exposes on the instance instead', () => {
    const kernel = fakeKernel({
      'driver.com.objectstack.driver.turso': {
        constructor: { name: 'TursoDriver' },
        url: 'libsql://app-org.turso.io?authToken=secret-jwt',
      },
    });
    expect(describeRegisteredDriver(kernel)).toEqual({
      label: 'TursoDriver',
      url: 'libsql://app-org.turso.io',
    });
  });

  it('names the Turso driver for a remote libSQL database, whose inherited SQL config says better-sqlite3', () => {
    const kernel = fakeKernel({
      // What `new TursoDriver({ url: 'libsql://…' })` holds: it extends SqlDriver.
      'driver.com.objectstack.driver.turso': {
        constructor: { name: '_TursoDriver' },
        name: 'com.objectstack.driver.turso',
        config: { client: 'better-sqlite3', useNullAsDefault: true, url: 'libsql://app-org.turso.io' },
      },
    });
    expect(describeRegisteredDriver(kernel)).toEqual({ label: 'TursoDriver(libsql)', url: 'libsql://app-org.turso.io' });
  });

  it('still says (unknown) when the config genuinely carries no address', () => {
    const kernel = fakeKernel({
      // knex lets the host build a connection per pool checkout; there is
      // nothing to read until it is called.
      'driver.sql': { config: { client: 'pg', connection: () => ({ host: 'h' }) } },
    });
    expect(describeRegisteredDriver(kernel)).toEqual({ label: 'SqlDriver(pg)', url: '(unknown)' });
  });

  it('labels an in-memory driver "(in-memory)", not "(unknown)"', () => {
    const kernel = fakeKernel({
      // InMemoryDriver always has a `config` — `{}` when none was passed.
      'driver.memory': {
        constructor: { name: 'InMemoryDriver' },
        name: 'com.objectstack.driver.memory',
        config: {},
      },
    });
    expect(describeRegisteredDriver(kernel)).toEqual({ label: 'InMemoryDriver', url: '(in-memory)' });
  });

  it('does not paste a Client class into the label (SqliteWasmDriver)', () => {
    // SqliteWasmDriver passes knex a dialect *class* as `client`; interpolating
    // it would put the class source in the banner.
    class Client_WasmSqlite {}
    const kernel = fakeKernel({
      'driver.sql': {
        constructor: { name: 'SqliteWasmDriver' },
        config: { client: Client_WasmSqlite, connection: { filename: './app.wasm.db' } },
      },
    });
    expect(describeRegisteredDriver(kernel)).toEqual({
      label: 'SqliteWasmDriver',
      url: './app.wasm.db',
      sqliteFile: './app.wasm.db',
    });
  });

  it('returns null when no known driver is registered', () => {
    expect(describeRegisteredDriver(fakeKernel({}))).toBeNull();
  });

  // `sqliteFile` is the SAME probe read a second time asking a different
  // question: not "what do I print" but "which file on this filesystem", so
  // the boot can `stat` it and notice later that the file it opened is no
  // longer the file at that path. It is the plumbing between the driver and
  // that watch, and nothing else pins it — a probe that stopped answering it
  // would leave the watch silently un-armed on every boot, which is
  // byte-identical to a deployment where nothing ever went wrong.
  describe('sqliteFile — the on-disk file the boot is serving', () => {
    it('answers the sqlite connection filename', () => {
      expect(describeRegisteredDriver(fakeKernel({
        'driver.com.objectstack.driver.sql': {
          config: { client: 'better-sqlite3', connection: { filename: '/app/.objectstack/data/objectstack.db' } },
        },
      }))?.sqliteFile).toBe('/app/.objectstack/data/objectstack.db');
    });

    it('is absent for every driver that serves no file on disk', () => {
      expect(describeRegisteredDriver(fakeKernel({
        'driver.sql': { config: { client: 'better-sqlite3', connection: { filename: ':memory:' } } },
      }))?.sqliteFile).toBeUndefined();

      expect(describeRegisteredDriver(fakeKernel({
        'driver.sql': { config: { client: 'pg', connection: { host: 'db.example.com', port: 5432, database: 'app' } } },
      }))?.sqliteFile).toBeUndefined();

      expect(describeRegisteredDriver(fakeKernel({
        'driver.memory': { constructor: { name: 'InMemoryDriver' }, config: {} },
      }))?.sqliteFile).toBeUndefined();
    });
  });
});
