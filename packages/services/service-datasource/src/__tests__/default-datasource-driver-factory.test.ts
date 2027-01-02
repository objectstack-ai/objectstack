// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #3826: `sqlite-wasm` joined the shared driver factory so the standalone
// stack's declared `default` datasource — whose CI-safe default is the wasm
// driver — builds through the same `create({driver,config})` as every other
// kind. These are the first direct tests of the factory's id → driver mapping.

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createDefaultDatasourceDriverFactory,
  missingTursoDriverMessage,
  TURSO_DRIVER_INSTALL_COMMAND,
  TURSO_DRIVER_PACKAGE,
  missingSqliteWasmDriverMessage,
  SQLITE_WASM_DRIVER_INSTALL_COMMAND,
  SQLITE_WASM_DRIVER_PACKAGE,
} from '../default-datasource-driver-factory.js';
import { isUnbuiltWorkspaceFailure, missingOptionalDriverPackage } from '../connect-failure-remedy.js';
import { MissingDriverPackageError } from '../missing-driver-package-error.js';
import { MOVE_FROM_MONGODB_URL, RetiredDatabaseDriverError, retiredDatasourceDriverMessage } from '../retired-database-driver.js';
// [#23184] The first load of what the drivers stand on is paid HERE, at module
// load, and not inside the first clocked case: clocked windows measure
// behaviour, never loading (AGENTS.md, Build & Test; the clocked-window rule of
// `check-test-source-alias`). The factory reaches every driver through a lazy
// `await import()`, and every driver imports `@objectstack/core`, which this
// package's vitest config aliases to its SOURCE. So the first case to build a
// real driver (the file-backed `sqlite-wasm` round trip) used to pay a cold
// transform of core's whole module graph: 7-9 s of this file's ~9.5 s of
// clocked wall on a 4 vCPU dev container, against about 0.1 s of round trip.
// `driver-sql` (knex, which `driver-sqlite-wasm` builds on) is the next
// 0.5-1.3 s. The module cache hands the drivers these same instances, so
// nothing a case runs is different. One driver is deliberately NOT listed, ⛔
// `driver-turso`, because the turso missing-package case below stages its
// absence WITHOUT `vi.resetModules()`, so the factory's own lazy import must be
// that package's first. The `sqlite-wasm` absence case resets the module
// registry before it mocks, so loading that package here first is the same
// condition the construction suites already created for it.
import '@objectstack/core';
import '@objectstack/driver-sql';
import '@objectstack/driver-sqlite-wasm';

const factory = () => createDefaultDatasourceDriverFactory({ dev: false });

/**
 * The import error an UNBUILT optional driver package raises in this monorepo:
 * `pnpm install` links all three packages (they are optional peers AND, for
 * two of them, `devDependencies` of this service), so a missing build names the
 * PATH of the absent `dist/` entry, never the bare package name. Measured on a
 * fresh worktree after `pnpm install` and before any build, for each of the
 * three packages and both module systems (#24937). The bare name — `Cannot find
 * package '@objectstack/driver-…'` — is what a project WITHOUT the package
 * sees, and that is a missing install, not an unbuilt workspace.
 */
function unbuiltCause(pkg: string): Error {
  return Object.assign(
    new Error(
      `Cannot find module '/w/packages/services/service-datasource/node_modules/${pkg}/dist/index.mjs' `
      + 'imported from /w/packages/services/service-datasource/dist/index.js',
    ),
    { code: 'ERR_MODULE_NOT_FOUND' },
  );
}

describe('createDefaultDatasourceDriverFactory — driver id surface', () => {
  it('supports the sqlite-wasm id and its alias', () => {
    expect(factory().supports('sqlite-wasm')).toBe(true);
    expect(factory().supports('wasm-sqlite')).toBe(true);
    expect(factory().supports('SQLITE-WASM')).toBe(true); // ids are case-insensitive
  });

  it('still rejects unknown ids', () => {
    expect(factory().supports('not-a-real-driver')).toBe(false);
  });
});

describe('createDefaultDatasourceDriverFactory — sqlite-wasm construction (#3826)', () => {
  let dir: string;
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'os-factory-wasm-')); });
  afterAll(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* noop */ } });

  const NOTE = { name: 'note', fields: { id: { type: 'text' }, title: { type: 'text' } } };

  async function roundTrip(config: Record<string, unknown>) {
    const handle: any = await factory().create({ driver: 'sqlite-wasm', config });
    const driver = handle.driver ?? handle;
    expect(driver?.constructor?.name).toMatch(/SqliteWasmDriver$/);
    await driver.connect();
    try {
      await driver.syncSchema('note', NOTE);
      await driver.create('note', { id: 'n1', title: 'wasm-hello' });
      const rows = (await driver.find('note', {})) as Array<{ title?: string }>;
      return rows.map((r) => r.title);
    } finally {
      try { await driver.disconnect(); } catch { /* noop */ }
    }
  }

  it('builds a file-backed SqliteWasmDriver that connects and round-trips', async () => {
    expect(await roundTrip({ filename: join(dir, 'w.db') })).toContain('wasm-hello');
  }, 30_000);

  it('defaults to :memory: when no filename is configured', async () => {
    expect(await roundTrip({})).toContain('wasm-hello');
  }, 30_000);
});

// #3826 (config-load convergence): mysql joined the factory so the CLI's
// serve fallback can DECLARE a mysql default instead of constructing one.
describe('createDefaultDatasourceDriverFactory — mysql construction', () => {
  it('supports the mysql id and its mysql2 alias', () => {
    expect(factory().supports('mysql')).toBe(true);
    expect(factory().supports('mysql2')).toBe(true);
  });

  it('builds a SqlDriver(mysql2) from a DSN without connecting', async () => {
    const handle: any = await factory().create({
      driver: 'mysql',
      config: { url: 'mysql://user:pw@localhost:3306/db' },
    });
    const driver = handle.driver ?? handle;
    expect(driver?.constructor?.name).toMatch(/SqlDriver$/);
    // Construction must not open a socket — no connect() was called.
    expect(typeof handle.connect).toBe('function');
    try { await handle.disconnect?.(); } catch { /* pool never opened */ }
  });
});

// Both ids keep a config contract, so a stored row still reads with its
// credentials withheld, and neither opens a database: `create` is where every
// door that connects ends up. `supports` stays true for them, or a caller that
// asks it first would answer "no driver for this id" and never say what to use.
describe('createDefaultDatasourceDriverFactory — a retired driver is refused by name', () => {
  const SECRET = 'fixture-secret';
  it.each([
    ['mongodb', { url: `mongodb://app:${SECRET}@db.internal:27017/app` }],
    ['mongo', { url: `mongodb://app:${SECRET}@db.internal:27017/app` }],
    ['MongoDB', { host: 'db.internal', database: 'app', password: SECRET }],
    ['memory', {}],
    ['inmemory', {}],
    ['mingo', { persistence: 'file' }],
  ])('%s: the refusal says what to use instead and repeats nothing from the config', async (driver, config) => {
    expect(factory().supports(driver)).toBe(true);
    const raised = await Promise.resolve(factory().create({ name: 'orders', driver, config }))
      .then(() => undefined, (e: unknown) => e);
    expect(raised).toBeInstanceOf(RetiredDatabaseDriverError);
    const { message } = raised as Error;
    expect(message).toBe(retiredDatasourceDriverMessage({ name: 'orders', driver }));
    expect(message).toContain(`Datasource 'orders' (driver: ${driver})`);
    if (/mongo/i.test(driver)) {
      expect(message).toContain('PostgreSQL or MySQL');
      expect(message).toContain(MOVE_FROM_MONGODB_URL);
    } else {
      expect(message).toContain("config: { filename: ':memory:' }");
    }
    expect(message).not.toMatch(/fixture-secret|db\.internal|npm install/);
  });

  it('loads neither driver package on the way', async () => {
    for (const pkg of ['@objectstack/driver-mongodb', '@objectstack/driver-memory']) {
      const raised = await raiseWithPackageAbsent(pkg, { driver: pkg.replace('@objectstack/driver-', ''), name: 'orders' });
      expect((raised as Error).message).toContain('no longer supports');
      expect((raised as Error).message).not.toContain('Cannot find package');
    }
  });
});

// #4410 — the keys that were DECLARED and dropped on the floor. Each of these
// was authorable, strict, documented and read by nothing, so a datasource that
// set it behaved exactly like one that did not. The gate over `datasource.config`
// is only honest if the contract it enforces is one the factory honours, which
// is what these pin.
describe('createDefaultDatasourceDriverFactory — declared keys reach the driver (#4410)', () => {
  /** The knex config a constructed SqlDriver was built from. */
  function knexConfigOf(driver: any): any {
    return driver?.config ?? driver?.knexConfig ?? driver?.options ?? {};
  }

  it('honours the datasource `pool` block instead of the hardcoded min0/max5', async () => {
    const handle: any = await factory().create({
      driver: 'postgres',
      config: { host: 'db.internal', database: 'analytics', username: 'app' },
      pool: { min: 2, max: 20, idleTimeoutMillis: 45_000 },
    });
    const cfg = knexConfigOf(handle.driver ?? handle);
    expect(cfg.pool).toMatchObject({ min: 2, max: 20, idleTimeoutMillis: 45_000 });
    try { await handle.disconnect?.(); } catch { /* pool never opened */ }
  });

  it('keeps the previous defaults when no pool is declared', async () => {
    const handle: any = await factory().create({
      driver: 'postgres',
      config: { host: 'db.internal', database: 'analytics', username: 'app' },
    });
    expect(knexConfigOf(handle.driver ?? handle).pool).toMatchObject({ min: 0, max: 5 });
    try { await handle.disconnect?.(); } catch { /* pool never opened */ }
  });

  it('carries postgres schema / applicationName / statementTimeout onto the connection', async () => {
    const handle: any = await factory().create({
      driver: 'postgres',
      config: {
        host: 'db.internal',
        database: 'analytics',
        username: 'app',
        schema: 'reporting',
        applicationName: 'objectstack',
        statementTimeout: 30_000,
      },
    });
    const cfg = knexConfigOf(handle.driver ?? handle);
    expect(cfg.searchPath).toBe('reporting');
    expect(cfg.connection).toMatchObject({
      application_name: 'objectstack',
      statement_timeout: 30_000,
    });
    try { await handle.disconnect?.(); } catch { /* pool never opened */ }
  });

  it('carries the datasource `ssl` block onto the connection, certificates and all', async () => {
    const handle: any = await factory().create({
      driver: 'postgres',
      config: { host: 'db.internal', database: 'analytics', username: 'app' },
      ssl: { enabled: true, rejectUnauthorized: false, ca: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----' },
    });
    expect(knexConfigOf(handle.driver ?? handle).connection).toMatchObject({
      ssl: { rejectUnauthorized: false, ca: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----' },
    });
    try { await handle.disconnect?.(); } catch { /* pool never opened */ }
  });

  it('reads `ssl: false` on the block as TLS off, not as absent', async () => {
    const handle: any = await factory().create({
      driver: 'postgres',
      config: { host: 'db.internal', database: 'analytics', username: 'app', ssl: true },
      ssl: { enabled: false },
    });
    expect(knexConfigOf(handle.driver ?? handle).connection).toMatchObject({ ssl: false });
    try { await handle.disconnect?.(); } catch { /* pool never opened */ }
  });

  it('falls back to the per-driver boolean shorthand when no block is declared', async () => {
    const handle: any = await factory().create({
      driver: 'postgres',
      config: { host: 'db.internal', database: 'analytics', username: 'app', ssl: true },
    });
    expect(knexConfigOf(handle.driver ?? handle).connection).toMatchObject({ ssl: true });
    try { await handle.disconnect?.(); } catch { /* pool never opened */ }
  });

  it("applies the datasource's own schemaMode, which never reached the driver before", async () => {
    const handle: any = await factory().create({
      driver: 'postgres',
      config: { host: 'db.internal', database: 'analytics', username: 'app' },
      schemaMode: 'external',
    });
    const driver: any = handle.driver ?? handle;
    expect(knexConfigOf(driver).schemaMode ?? driver.schemaMode).toBe('external');
    try { await handle.disconnect?.(); } catch { /* pool never opened */ }
  });
});

// #4456 — the four undeclared read-side `??` fallbacks are DELETED. The factory
// reads exactly the canonical key of each driver's config contract; the legacy
// spellings a pre-#4410 stored record may carry are rewritten to canonical at
// every rehydration seam by the ADR-0087 conversion
// `datasource-config-driver-key-aliases`, so they must never reach this code —
// and when one does anyway, it is ignored rather than quietly honoured.
describe('createDefaultDatasourceDriverFactory — legacy config spellings are no longer read (#4456)', () => {
  function knexConfigOf(driver: any): any {
    return driver?.config ?? driver?.knexConfig ?? driver?.options ?? {};
  }

  async function pgConnection(config: Record<string, unknown>): Promise<any> {
    const handle: any = await factory().create({ driver: 'postgres', config });
    try { return knexConfigOf(handle.driver ?? handle).connection; }
    finally { try { await handle.disconnect?.(); } catch { /* pool never opened */ } }
  }

  it('pg: `connectionString` no longer selects the DSN path — discrete fields are used instead', async () => {
    const conn = await pgConnection({
      connectionString: 'postgresql://legacy@db.internal/analytics',
      host: 'db.internal',
      database: 'analytics',
      username: 'svc',
    });
    expect(conn.connectionString).toBeUndefined();
    expect(conn).toMatchObject({ host: 'db.internal', database: 'analytics' });
  });

  it('pg: `user` no longer reaches the client — only the canonical `username` does', async () => {
    await expect(pgConnection({ host: 'h', database: 'd', user: 'legacy' })).rejects.toThrow(/names no user/);
    const both = await pgConnection({ host: 'h', database: 'd', user: 'legacy', username: 'svc' });
    expect(both.user).toBe('svc');
  });

  it('mysql: `connectionString`/`user` are ignored the same way', async () => {
    const handle: any = await factory().create({
      driver: 'mysql',
      config: { connectionString: 'mysql://legacy@db/orders', host: 'db', database: 'orders', user: 'legacy' },
    });
    const conn = knexConfigOf(handle.driver ?? handle).connection;
    // Not the DSN string passthrough — the discrete-field object, with no user.
    expect(typeof conn).toBe('object');
    expect(conn).toMatchObject({ host: 'db', database: 'orders' });
    expect(conn.user).toBeUndefined();
    try { await handle.disconnect?.(); } catch { /* pool never opened */ }
  });

  it('sqlite-wasm: `file`/`database` no longer name the database — the driver builds `:memory:`', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'os-4456-'));
    try {
      const legacyFile = join(dir, 'legacy.db');
      const handle: any = await factory().create({
        driver: 'sqlite-wasm',
        config: { file: legacyFile, database: legacyFile },
      });
      const driver = handle.driver ?? handle;
      await driver.connect();
      try {
        await driver.syncSchema('note', { name: 'note', fields: { id: { type: 'text' } } });
        await driver.create('note', { id: 'n1' });
      } finally {
        try { await driver.disconnect(); } catch { /* noop */ }
      }
      // An ephemeral `:memory:` database writes nothing at the legacy path.
      expect(existsSync(legacyFile)).toBe(false);
    } finally {
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* noop */ }
    }
  }, 30_000);

});

// #7314 — the OPTIONAL libSQL driver is missing, and until now this arm said so
// and stopped: `turso driver requested but @objectstack/driver-turso is not
// installed (…)`. The HOST loader (`@objectstack/runtime`'s
// `loadTursoDriverFactory`, single owner since commit 68f5eccb1) has answered the same
// missing package with the install command, the consequence and the reason for
// refusing since #5602 — so the SAME fault got two qualities of answer depending
// on whether the datasource happened to be the host's `default` (told how to fix
// it) or one added in Setup / probed by `testConnection` / declared as a
// non-default (told only that it was broken).
//
// Pinned by CONTENT rather than by `toThrow()`: the defect is what the message
// omits, and a throw-only assertion was green throughout the years this arm
// omitted it.
describe('createDefaultDatasourceDriverFactory — the missing libSQL package is answered with a remedy (#7314)', () => {
  const message = (cause: unknown, datasource?: string) =>
    missingTursoDriverMessage({ cause, ...(datasource ? { datasource } : {}) });

  const notInstalled = Object.assign(
    new Error(`Cannot find package '${TURSO_DRIVER_PACKAGE}' imported from /app/node_modules/x.mjs`),
    { code: 'ERR_MODULE_NOT_FOUND' },
  );

  it('states the exact install command, on its own copy-pasteable line', () => {
    expect(TURSO_DRIVER_INSTALL_COMMAND).toBe('npm install @objectstack/driver-turso');
    expect(message(notInstalled)).toContain(`\n\n    ${TURSO_DRIVER_INSTALL_COMMAND}\n\n`);
  });

  it('names the package that is missing', () => {
    expect(TURSO_DRIVER_PACKAGE).toBe('@objectstack/driver-turso');
    expect(message(notInstalled)).toContain(TURSO_DRIVER_PACKAGE);
  });

  it('states the consequence and that the refusal is deliberate', () => {
    const text = message(notInstalled);
    // Not decoration: without it the reader's next move is to look for the
    // fallback, and a libSQL selection quietly served by another engine is the
    // #3276 class — writes accepted into the wrong database.
    expect(text).toContain('refuses rather than falling back');
    expect(text).toContain('wrong database');
  });

  it('names the datasource that failed, and falls back to `default`', () => {
    expect(message(notInstalled, 'warehouse')).toContain("datasource 'warehouse'");
    expect(message(notInstalled)).toContain("datasource 'default'");
  });

  it('keeps the import error verbatim, so the classifier can tell an unbuilt workspace from a missing install', () => {
    // Load-bearing: this arm re-throws a NEW Error and therefore drops the
    // original `code`, so the connect-failure classifier can only read the
    // cause from the `Cannot find module` / `Cannot find package` TEXT the
    // message carries. Drop the interpolation and a half-built worktree silently
    // goes back to being told "Fix the datasource configuration" (#5794).
    const text = message(notInstalled);
    expect(text).toContain(notInstalled.message);
    // A half-built worktree names the PATH of the missing `dist/` entry, and
    // that is still the unbuilt workspace…
    const unbuilt = message(unbuiltCause(TURSO_DRIVER_PACKAGE));
    expect(unbuilt).toContain(unbuiltCause(TURSO_DRIVER_PACKAGE).message);
    expect(isUnbuiltWorkspaceFailure(new Error(unbuilt))).toBe(true);
    // …while the bare package name is the missing install this message already
    // names, so no build advice may follow it (#24937).
    expect(isUnbuiltWorkspaceFailure(new Error(text))).toBe(false);
    expect(missingOptionalDriverPackage(new Error(text))).toBe(TURSO_DRIVER_PACKAGE);
  });

  it('names no escape hatch and no host-boot knob — one fix, stated once', () => {
    const text = message(notInstalled);
    // `OS_ALLOW_DRIVER_CONNECT_FAILURE` would only hide a package that does not
    // exist (#5794), and `OS_DATABASE_URL` / `--database` select the HOST's
    // `default` datasource — neither can affect the datasource that failed here.
    expect(text).not.toContain('OS_ALLOW_DRIVER_CONNECT_FAILURE');
    expect(text).not.toContain('OS_DATABASE_URL');
    expect(text).not.toContain('--database');
    expect(text.match(new RegExp(TURSO_DRIVER_INSTALL_COMMAND.replace(/\//g, '\\/'), 'g'))).toHaveLength(1);
  });

  it('is what the turso arm actually raises when the optional package is absent', async () => {
    // ⭐ STAGED absence since commit 090f2302e — this case used to reach the arm with NO
    // stub, and that is no longer possible. `@objectstack/driver-turso` is now
    // an OPTIONAL PEER of `@objectstack/service-datasource`
    // (`peerDependencies` + `peerDependenciesMeta.optional`): the honest
    // install-time declaration of a relationship this file's subject already
    // had. It installs nothing for a consumer, but pnpm LINKS an optional
    // workspace peer (measured: `pnpm-lock.yaml` gains
    // `link:../../drivers/driver-turso`), so the package resolves from here and
    // the bare form stopped entering the missing-package arm.
    //
    // ⛔ The assertion is NOT deleted. Its old notice said exactly what to do
    // when the package became declared — "the pin above needs a stubbed import
    // instead" — and this is that, done.
    //
    // ⛔ Mocked WITHOUT `vi.resetModules()`, unlike `raiseWithPackageAbsent`
    // below, and the difference is load-bearing rather than stylistic. A reset
    // re-evaluates `missing-driver-package-error.js` along with the factory, so
    // the arm raises a DIFFERENT class object and the `instanceof` at the bottom
    // is false for a perfectly correct error — measured, before this form
    // replaced it: "expected MissingDriverPackageError … to be an instance of
    // MissingDriverPackageError". The siblings need the reset because this
    // file's construction suites import their packages for real first; nothing
    // imports the libSQL package before this point, so the factory's lazy
    // `await import(...)` is the first one and the mock is what it finds. That
    // keeps the identity assertion pointed at the binding `serve.ts` holds,
    // which is the only reason it is worth asserting.
    //
    // Proof the arm is still ENTERED rather than decorated: only `create()`'s
    // turso catch builds a `MissingDriverPackageError` carrying
    // `driverType: 'turso'` and the install command as DATA. A stub that missed
    // the arm leaves `raised` undefined and trips the notice below.
    vi.doMock(TURSO_DRIVER_PACKAGE, () => {
      throw notInstalled;
    });
    let raised: unknown;
    try {
      await factory().create({
        driver: 'turso',
        name: 'warehouse',
        config: { url: 'libsql://my-db.turso.io', authToken: 'tok' },
      });
    } catch (err) {
      raised = err;
    } finally {
      vi.doUnmock(TURSO_DRIVER_PACKAGE);
    }
    if (raised === undefined) {
      throw new Error(
        `staging ${TURSO_DRIVER_PACKAGE} as absent no longer makes the turso arm raise, so this `
        + 'case has stopped exercising the missing-package arm. ⛔ Do not delete it and do not '
        + 'weaken it: find out why the stub stops short of the arm. An arm no test can enter is a '
        + 'decoration, and this one decides whether an operator is told how to fix their boot.',
      );
    }
    expect((raised as Error).message).toContain(TURSO_DRIVER_INSTALL_COMMAND);
    expect((raised as Error).message).toContain(TURSO_DRIVER_PACKAGE);
    expect((raised as Error).message).toContain("datasource 'warehouse'");

    // …and it is the TYPED failure since #7314's second half, not a plain
    // `Error` that happens to carry the same words. The class moved DOWN into
    // this package precisely so this arm could raise it: `serve.ts` decides boot
    // fatality with `e instanceof MissingDriverPackageError`, a predicate no
    // amount of correct wording can satisfy. The install command rides as DATA
    // here, so a host can render the remedy without parsing the sentence.
    expect(raised).toBeInstanceOf(MissingDriverPackageError);
    expect((raised as MissingDriverPackageError).driverType).toBe('turso');
    expect((raised as MissingDriverPackageError).packageName).toBe(TURSO_DRIVER_PACKAGE);
    expect((raised as MissingDriverPackageError).installCommand).toBe(TURSO_DRIVER_INSTALL_COMMAND);
  });
});

// #7385 — the same generalisation over the SIBLING optional arm.
//
// `sqlite-wasm` rides in an optional package exactly like `turso`, and after
// #7314 it still answered an absent one with the fault alone: no install
// command, no consequence, and not even the name of the datasource.
//
// Pinned by CONTENT for the reason #7384 gave: the defect is what the message
// OMITS, so `toThrow()` was green throughout.
//
// Unlike the libSQL package, this one resolves inside this workspace, which is
// how the construction suites above build a real driver. So the arm-level case
// makes the optional import fail on purpose instead.
const notInstalled = (pkg: string) =>
  Object.assign(new Error(`Cannot find package '${pkg}' imported from /app/node_modules/x.mjs`), {
    code: 'ERR_MODULE_NOT_FOUND',
  });

/**
 * Build a datasource whose OPTIONAL driver package is absent, and return what
 * the arm raised. The package is a real dependency here, so absence is staged:
 * the module registry is reset, the specifier is mocked with a factory that
 * throws the resolver's own error, and the factory module is re-imported so its
 * lazy `await import(...)` hits the mock. Both are undone in `finally`, so the
 * construction suites in this file keep seeing the real drivers.
 */
async function raiseWithPackageAbsent(
  pkg: string,
  spec: { driver: string; name?: string; config?: Record<string, unknown> },
): Promise<unknown> {
  vi.resetModules();
  vi.doMock(pkg, () => {
    throw notInstalled(pkg);
  });
  try {
    const mod = await import('../default-datasource-driver-factory.js');
    await mod.createDefaultDatasourceDriverFactory({ dev: false }).create(spec as never);
    return undefined;
  } catch (err) {
    return err;
  } finally {
    vi.doUnmock(pkg);
    vi.resetModules();
  }
}

describe('createDefaultDatasourceDriverFactory — the missing WASM SQLite package is answered with a remedy (#7385)', () => {
  const message = (cause: unknown, datasource?: string) =>
    missingSqliteWasmDriverMessage({ cause, ...(datasource ? { datasource } : {}) });
  const cause = notInstalled(SQLITE_WASM_DRIVER_PACKAGE);

  it('states the exact install command, on its own copy-pasteable line', () => {
    expect(SQLITE_WASM_DRIVER_INSTALL_COMMAND).toBe('npm install @objectstack/driver-sqlite-wasm');
    expect(message(cause)).toContain(`\n\n    ${SQLITE_WASM_DRIVER_INSTALL_COMMAND}\n\n`);
  });

  it('names the package that is missing', () => {
    expect(SQLITE_WASM_DRIVER_PACKAGE).toBe('@objectstack/driver-sqlite-wasm');
    expect(message(cause)).toContain(SQLITE_WASM_DRIVER_PACKAGE);
  });

  it('states a consequence that is TRUE for this engine, not the libSQL one', () => {
    const text = message(cause);
    expect(text).toContain('refuses rather than falling back');
    // What a fallback would actually cost here: durability (an in-memory store
    // accepts writes and drops them at shutdown, #4083), or the native addon
    // this driver id exists to avoid.
    expect(text).toContain('drop it at shutdown');
    expect(text).toContain('better-sqlite3');
    // And what it must NOT claim: `sqlite-wasm` opens a local file, so there is
    // no remote database for a fallback to shadow. #7384's "your libSQL data
    // stays untouched … the wrong database" reads well here and would be a lie.
    expect(text).not.toContain('wrong database');
    expect(text).not.toContain('stays untouched');
  });

  it('names the datasource that failed, and falls back to `default`', () => {
    expect(message(cause, 'wasm-store')).toContain("datasource 'wasm-store'");
    expect(message(cause)).toContain("datasource 'default'");
  });

  it('keeps the import error verbatim, so the classifier can tell an unbuilt workspace from a missing install', () => {
    // Load-bearing exactly as in the turso arm: this re-throw drops the original
    // `code`, so the classifier can only read the cause from the TEXT carried
    // here. The unbuilt case is the COMMON one for this package —
    // `@objectstack/runtime` and the CLI both depend on it outright, so a
    // reader who hits this is usually unbuilt rather than uninstalled, and must
    // not be told to install what they already have. That reader's import
    // error names the PATH of the missing `dist/` entry (measured, #24937)…
    const unbuilt = message(unbuiltCause(SQLITE_WASM_DRIVER_PACKAGE));
    expect(unbuilt).toContain(unbuiltCause(SQLITE_WASM_DRIVER_PACKAGE).message);
    expect(isUnbuiltWorkspaceFailure(new Error(unbuilt))).toBe(true);
    // …and the bare package name is a missing install, which this message
    // already names (#24937).
    const text = message(cause);
    expect(text).toContain(cause.message);
    expect(isUnbuiltWorkspaceFailure(new Error(text))).toBe(false);
    expect(missingOptionalDriverPackage(new Error(text))).toBe(SQLITE_WASM_DRIVER_PACKAGE);
  });

  it('names no escape hatch and no host-boot knob — one fix, stated once', () => {
    const text = message(cause);
    expect(text).not.toContain('OS_ALLOW_DRIVER_CONNECT_FAILURE');
    expect(text).not.toContain('OS_DATABASE_URL');
    expect(text).not.toContain('--database');
    expect(text.match(new RegExp(SQLITE_WASM_DRIVER_INSTALL_COMMAND.replace(/\//g, '\\/'), 'g')))
      .toHaveLength(1);
  });

  it('is what the sqlite-wasm arm actually raises when the optional package is absent', async () => {
    const raised = await raiseWithPackageAbsent(SQLITE_WASM_DRIVER_PACKAGE, {
      driver: 'sqlite-wasm',
      name: 'wasm-store',
      config: { filename: 'data/app.db' },
    });
    expect(raised).toBeInstanceOf(Error);
    expect((raised as Error).message).toContain(SQLITE_WASM_DRIVER_INSTALL_COMMAND);
    expect((raised as Error).message).toContain(SQLITE_WASM_DRIVER_PACKAGE);
    expect((raised as Error).message).toContain("datasource 'wasm-store'");
    expect((raised as Error).message).toContain('refuses rather than falling back');
  });
});

// The point of the card, stated as one assertion: the optional arms now
// give ONE quality of answer. Skeleton parity rather than byte equality —
// `missingTursoDriverMessage` is deliberately left as its own function (it
// merged hours earlier and #7384's tests pin its wording), and this is what
// makes converging it onto the shared builder a provably inert change later.
describe('createDefaultDatasourceDriverFactory — both optional-driver arms answer in the same shape (#7385)', () => {
  const messages = [
    missingTursoDriverMessage({ datasource: 'd', cause: notInstalled(TURSO_DRIVER_PACKAGE) }),
    missingSqliteWasmDriverMessage({ datasource: 'd', cause: notInstalled(SQLITE_WASM_DRIVER_PACKAGE) }),
  ];

  it.each([
    ["datasource 'd'", 'names the datasource'],
    ['is not installed. Install it next to the server that opens this datasource:', 'states the fault + where to install'],
    ['It is an OPTIONAL package,', 'says the package is optional'],
    ['This refuses rather than falling back to another engine:', 'says the refusal is deliberate'],
    ['Import error: ', 'ends on the verbatim import error'],
  ])('every arm carries %j (%s)', (fragment) => {
    for (const text of messages) expect(text).toContain(fragment);
  });

  it('every arm is classified as an unbuilt workspace when that is the real cause', () => {
    // The real cause in a half-built worktree is the PATH of the missing
    // `dist/` entry (#24937), whichever arm raised it.
    const unbuilt = [
      missingTursoDriverMessage({ datasource: 'd', cause: unbuiltCause(TURSO_DRIVER_PACKAGE) }),
      missingSqliteWasmDriverMessage({ datasource: 'd', cause: unbuiltCause(SQLITE_WASM_DRIVER_PACKAGE) }),
    ];
    for (const text of unbuilt) expect(isUnbuiltWorkspaceFailure(new Error(text))).toBe(true);
  });

  it("every arm's bare package name is classified as that package's missing install (#24937)", () => {
    const packages = [TURSO_DRIVER_PACKAGE, SQLITE_WASM_DRIVER_PACKAGE];
    messages.forEach((text, i) => {
      expect(isUnbuiltWorkspaceFailure(new Error(text))).toBe(false);
      expect(missingOptionalDriverPackage(new Error(text))).toBe(packages[i]);
    });
  });
});
