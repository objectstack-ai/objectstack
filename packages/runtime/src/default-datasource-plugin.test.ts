// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// ADR-0062 D1 (#3826): the standalone `default` datasource is a DECLARATION,
// connected at boot by DefaultDatasourcePlugin through the same
// DatasourceConnectionService as every declared/runtime datasource — one
// connect path, one failure verdict, one escape hatch. These boots exercise
// the real kernel (init-all → start-all) with the real driver factory.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
// First loads of the packages the source loads lazily, paid at collection
// (`check:test-source-alias`).
import '@objectstack/metadata';
import type { IDataEngine } from '@objectstack/spec/contracts';
import { Runtime } from './runtime.js';
import { DefaultDatasourcePlugin } from './default-datasource-plugin.js';
import { AppPlugin } from './app-plugin.js';
import { captureExpectedReadRefusals } from './expected-read-refusal-noise.js';

// [#10126] Pay the first transform of these dist-resolved workspace deps at MODULE
// LOAD. Each is reached below through a dynamic `import()` inside an `it()` body or a
// hook -- both of which vitest clocks, while collection is clocked against nothing. See
// `scripts/check-test-source-alias.mjs` (the clocked-window rule) and #10115 / PR #10120,
// where the same shape cost 30 ejected merge-queue builds in one night.
import '@objectstack/driver-sqlite-wasm';
import '@objectstack/objectql';
import '@objectstack/service-datasource';

const BOOT_TIMEOUT = 60_000;
const ENV = 'OS_ALLOW_DRIVER_CONNECT_FAILURE';

/**
 * [commit 13a6cb4ad] Exactly one case in this file writes through the booted engine, and
 * that write runs the engine's single-tenant probe
 * (`ObjectQL.probeInstallOrganizations`) against a `sys_organization` this
 * composition never creates. The probe is fail-soft by construction — it
 * catches `isMissingTableError` and only that — but the driver and the engine
 * each log the fault on the way out. Withheld and asserted in that one case
 * rather than muted; `expected-read-refusal-noise.ts` says why.
 */
// [#21516] The engine now refuses a name its registry does not hold before any driver, so
// this read no longer reaches the driver and nothing above is logged; the pin asserts that.
const ABSENT_TENANCY_TABLE = 'sys_organization';

async function assemble(opts: {
  driver?: string;
  withAdminPlugin?: boolean;
  connectPolicy?: any;
  bundle?: any;
  /** Host-injected driver factory (the cloud/EE seam) — see the last cases. */
  factory?: any;
} = {}) {
  const { ObjectQLPlugin } = await import('@objectstack/objectql');
  const runtime = new Runtime({ cluster: false });
  const kernel = runtime.getKernel();
  // Order matters for START: the default datasource must connect before
  // ObjectQLPlugin.start() runs boot schema-sync.
  await kernel.use(new DefaultDatasourcePlugin(
    { driver: opts.driver ?? 'sqlite', config: { filename: ':memory:' } },
    opts.factory ? { factory: opts.factory } : {},
  ));
  await kernel.use(new ObjectQLPlugin());
  if (opts.bundle) await kernel.use(new AppPlugin(opts.bundle));
  if (opts.withAdminPlugin !== false) {
    const { DatasourceAdminServicePlugin, createDefaultDatasourceDriverFactory } = await import(
      '@objectstack/service-datasource'
    );
    await kernel.use(
      new DatasourceAdminServicePlugin({
        driverFactory: createDefaultDatasourceDriverFactory(),
        connectPolicy: opts.connectPolicy,
      }),
    );
  }
  return kernel;
}

describe('DefaultDatasourcePlugin — the default datasource as a declaration (#3826)', () => {
  let saved: string | undefined;
  beforeEach(() => { saved = process.env[ENV]; delete process.env[ENV]; });
  afterEach(() => {
    if (saved === undefined) delete process.env[ENV];
    else process.env[ENV] = saved;
  });

  it('boots, registers the driver as DEFAULT, and serves reads/writes end to end', async () => {
    const kernel = await assemble({
      bundle: {
        manifest: { id: 'com.test.default-ds', name: 'Default DS', version: '1.0.0' },
        // No organization column: this writes outside any organization.
        objects: [{ name: 'note', label: 'Note', tenancy: { enabled: false }, fields: { title: { type: 'text' } } }],
      },
    });
    try {
      await kernel.bootstrap();
      const engine = kernel.getService<IDataEngine>('data');
      // The driver keeps its NATURAL name (no 'default' stamping) — routing to
      // `default` goes through the engine's default-driver fallback.
      expect(engine.getDriverByName?.('default')).toBeUndefined();
      await engine.insert('note', { title: 'through-the-default' });
      const rows = await engine.find('note');
      expect(rows.map((r: any) => r.title)).toContain('through-the-default');
    } finally {
      try { await (kernel as any)?.stop?.(); } catch { /* noop */ }
    }
  }, BOOT_TIMEOUT);

  it('shows the primary DB in the datasource-admin list with a REAL status (#3827)', async () => {
    const kernel = await assemble({});
    try {
      await kernel.bootstrap();
      const admin = kernel.getService<{ listDatasources(): Promise<any[]> }>('datasource-admin');
      const def = (await admin.listDatasources()).find((d) => d.name === 'default');
      expect(def).toBeDefined();
      expect(def!.status).toBe('ok');
      // The host gave no label, so none is served: a screen words it in its reader's language.
      expect(def!.label).toBeUndefined();
    } finally {
      try { await (kernel as any)?.stop?.(); } catch { /* noop */ }
    }
  }, BOOT_TIMEOUT);

  it('works without the datasource-admin plugin — same class, locally instantiated', async () => {
    const kernel = await assemble({ withAdminPlugin: false });
    try {
      await kernel.bootstrap();
      const engine = kernel.getService<IDataEngine>('data');
      await engine.insert('sys_metadata', undefined as never).catch(() => { /* shape probe only */ });
      // The default driver exists and the engine can answer a trivial query path.
      expect(typeof engine.find).toBe('function');
    } finally {
      try { await (kernel as any)?.stop?.(); } catch { /* noop */ }
    }
  }, BOOT_TIMEOUT);

  it('refuses the boot when the default cannot be built/connected (bootCritical ⇒ fail-fast)', async () => {
    const kernel = await assemble({ driver: 'not-a-real-driver' });
    const err = await kernel.bootstrap().then(
      () => { throw new Error('bootstrap() resolved but should have thrown'); },
      (e: unknown) => e as Error,
    );
    expect(err.message).toMatch(/default/);
    expect(err.message).toMatch(/boot-critical/);
    // Not offered for the main database: `os start` does not start without it (#47558).
    expect(err.message).not.toContain('OS_ALLOW_DRIVER_CONNECT_FAILURE');
    try { await (kernel as any)?.stop?.(); } catch { /* noop */ }
  }, BOOT_TIMEOUT);

  it('the setting still lets a host with no plugin that reads the database start without it', async () => {
    process.env[ENV] = '1';
    const kernel = await assemble({ driver: 'not-a-real-driver' });
    try {
      await expect(kernel.bootstrap()).resolves.not.toThrow();
    } finally {
      try { await (kernel as any)?.stop?.(); } catch { /* noop */ }
    }
  }, BOOT_TIMEOUT);

  it('is NOT gated by the host connect policy — a deny-all policy cannot block the primary DB', async () => {
    // Byte-for-byte with the pre-#3826 boot: the default never consulted a
    // DatasourceConnectPolicy (that gate exists for optional/external
    // datasources). A multi-tenant host's deny-all must not brick every boot.
    const kernel = await assemble({
      connectPolicy: { canConnect: () => ({ allow: false, reason: 'egress blocked' }) },
    });
    try {
      await expect(kernel.bootstrap()).resolves.not.toThrow();
      const engine = kernel.getService<IDataEngine>('data');
      expect(engine.getDefaultDriverName?.()).toBeDefined();
    } finally {
      try { await (kernel as any)?.stop?.(); } catch { /* noop */ }
    }
  }, BOOT_TIMEOUT);

  it('adopts a HOST-BUILT driver instance through an injected factory — same path, host pooling (#3826 seam)', async () => {
    // The cloud composition's shape: the host already holds a constructed
    // (possibly pooled/shared) driver instance the open-core factory cannot
    // rebuild. createPrebuiltDriverFactory wraps it; the plugin's connect
    // orchestration must register THAT instance — never a rebuilt copy.
    const { createPrebuiltDriverFactory } = await import('@objectstack/service-datasource');
    const { SqliteWasmDriver } = await import('@objectstack/driver-sqlite-wasm');
    const hostBuilt = new SqliteWasmDriver({ filename: ':memory:' });
    // [commit 13a6cb4ad] Installed before the driver runs a statement; the engine half
    // is scoped after bootstrap, because the read it covers is the `insert`
    // below rather than anything the boot itself does.
    const noise = captureExpectedReadRefusals([ABSENT_TENANCY_TABLE]);
    noise.captureDriver(hostBuilt);
    const kernel = await assemble({
      driver: 'turso', // a kind the SHARED factory does not support — proves dispatch
      factory: createPrebuiltDriverFactory(hostBuilt, { driverId: 'turso' }),
      bundle: {
        manifest: { id: 'com.test.adopted-ds', name: 'Adopted DS', version: '1.0.0' },
        objects: [{ name: 'note', label: 'Note', fields: { title: { type: 'text' } } }],
      },
    });
    try {
      await kernel.bootstrap();
      noise.captureEngine(kernel.getService<unknown>('objectql'));
      const engine = kernel.getService<IDataEngine>('data');
      const defaultName = engine.getDefaultDriverName?.();
      expect(defaultName).toBeDefined();
      // Identity, not equivalence: the engine's default driver IS the host's instance.
      expect(engine.getDriverByName?.(defaultName!)).toBe(hostBuilt);
      // Written in an organization: a fresh tenant column is NOT NULL (ADR-0131 D1).
      await engine.insert('note', { title: 'through-the-adopted-default' }, { context: { tenantId: 'org_a' } } as never);
      const rows = await engine.find('note');
      expect(rows.map((r: any) => r.title)).toContain('through-the-adopted-default');
      // [commit 13a6cb4ad] The capture is a PIN, not a mute: the probe's two log lines
      // are withheld from the shared shard log and asserted here instead, so
      // a probe that stopped running goes red rather than merely quiet.
      // [#21516] Quiet by construction now: the engine refuses a name its registry does not
      // hold before any driver, so the declared refusal no longer occurs. The capture stays
      // declared (a returning read is still withheld and counted) and this asserts nothing was.
      expect(noise.tablesSeen()).toEqual([]);
    } finally {
      try { await (kernel as any)?.stop?.(); } catch { /* noop */ }
    }
  }, BOOT_TIMEOUT);

  it('an injected factory rides the SAME failure verdict — fail-fast, same escape hatch', async () => {
    // The seam must never fork the verdict: an adopted instance that cannot
    // connect takes the identical bootCritical fail-fast (and the identical
    // OS_ALLOW_DRIVER_CONNECT_FAILURE override) as a factory-built default.
    const { createPrebuiltDriverFactory } = await import('@objectstack/service-datasource');
    const failing = {
      name: 'turso',
      async connect() { throw new Error('connect ECONNREFUSED 127.0.0.1:8080'); },
      async disconnect() {},
    };
    const kernel = await assemble({
      driver: 'turso',
      factory: createPrebuiltDriverFactory(failing, { driverId: 'turso' }),
    });
    const err = await kernel.bootstrap().then(
      () => { throw new Error('bootstrap() resolved but should have thrown'); },
      (e: unknown) => e as Error,
    );
    expect(err.message).toMatch(/boot-critical/);
    // Not offered for the main database: `os start` does not start without it (#47558).
    expect(err.message).not.toContain('OS_ALLOW_DRIVER_CONNECT_FAILURE');
    try { await (kernel as any)?.stop?.(); } catch { /* noop */ }
  }, BOOT_TIMEOUT);

  it('kernel teardown disconnects an OWNED (factory-built) default through the one service (#3993)', async () => {
    const kernel = await assemble({});
    await kernel.bootstrap();
    const engine = kernel.getService<IDataEngine>('data');
    // The real engine carries the driver registry; `!` asserts exactly that,
    // and a missing surface fails the test rather than sliding past it.
    const drv = engine.getDriverByName!(engine.getDefaultDriverName!()!)!;
    let disconnects = 0;
    const orig = drv.disconnect?.bind(drv);
    drv.disconnect = async () => { disconnects += 1; return orig?.(); };
    await (kernel as any).shutdown();
    expect(disconnects).toBeGreaterThan(0);
  }, BOOT_TIMEOUT);

  it('kernel teardown NEVER closes an ADOPTED (host-owned) default — the pool outlives the kernel (#3993)', async () => {
    // The cloud shape: the instance is shared beyond this kernel (proxy base /
    // registry cache). An LRU eviction shutting the kernel down must not pull
    // the pool from under every other consumer.
    const { createPrebuiltDriverFactory } = await import('@objectstack/service-datasource');
    const { SqliteWasmDriver } = await import('@objectstack/driver-sqlite-wasm');
    const hostBuilt = new SqliteWasmDriver({ filename: ':memory:' }) as any;
    let disconnects = 0;
    const orig = hostBuilt.disconnect?.bind(hostBuilt);
    hostBuilt.disconnect = async () => { disconnects += 1; return orig?.(); };
    const kernel = await assemble({
      driver: 'turso',
      factory: createPrebuiltDriverFactory(hostBuilt, { driverId: 'turso' }),
    });
    await kernel.bootstrap();
    await (kernel as any).shutdown();
    expect(disconnects).toBe(0);
  }, BOOT_TIMEOUT);

  it('registers the default driver TWICE with the same instance, and says nothing about it (#4773)', async () => {
    // The round trip this pins: DefaultDatasourcePlugin.init() connects the
    // driver through DatasourceConnectionService (registerDriver, isDefault:
    // true), then republishes THAT instance as the `driver.<name>` kernel
    // service, and ObjectQLPlugin.start()'s `driver.*` discovery loop bridges
    // it straight back in (registerDriver, isDefault: false). Every boot logged
    // `WARN Driver already registered, skipping` for it — a no-anomaly line in
    // the boot diagnostics of every single `pnpm dev`.
    //
    // Both halves are asserted on purpose: the warning count alone would stay
    // green if the second registration simply stopped happening, which is a
    // different change with different consequences (the `driver.*` bridge is
    // what a pre-built DriverPlugin relies on).
    const { ObjectQL } = await import('@objectstack/objectql');
    const registrations: Array<{ name: string; instance: unknown; isDefault: boolean }> = [];
    const originalRegister = ObjectQL.prototype.registerDriver;
    ObjectQL.prototype.registerDriver = function (driver: any, isDefault = false) {
      registrations.push({ name: driver?.name, instance: driver, isDefault });
      return originalRegister.call(this, driver, isDefault);
    };
    // ObjectLogger writes straight to `process.stdout` in Node (console is only
    // its browser fallback), and `serve`'s boot-quiet window intercepts exactly
    // this stream — so this is the same bytes the `⚠ Boot diagnostics` block
    // replays. Capturing `console.warn` instead would see nothing and pass
    // vacuously.
    const stdoutLines: string[] = [];
    const originalWrite = process.stdout.write.bind(process.stdout);
    (process.stdout as any).write = (chunk: any, ...rest: any[]) => {
      stdoutLines.push(String(chunk));
      return (originalWrite as any)(chunk, ...rest);
    };

    const kernel = await assemble({});
    try {
      await kernel.bootstrap();
      const engine = kernel.getService<IDataEngine>('data');
      const defaultName = engine.getDefaultDriverName!()!;

      // (a) it really is registered twice, with ONE object — object identity,
      // not merely an equal configuration.
      const forDefault = registrations.filter((r) => r.name === defaultName);
      expect(forDefault).toHaveLength(2);
      expect(forDefault[0]!.isDefault).toBe(true);
      expect(forDefault[1]!.isDefault).toBe(false);
      expect(forDefault[1]!.instance).toBe(forDefault[0]!.instance);
      // …and the second leg is the `driver.*` service bridge, same instance again.
      expect(kernel.getService(`driver.${defaultName}`)).toBe(engine.getDriverByName!(defaultName));

      // (b) that round trip is silent — no boot-diagnostics warning.
      const driverWarns = stdoutLines.filter(
        (l) => /\bWARN\b/.test(l) && /already registered|Driver name collision/i.test(l),
      );
      expect(driverWarns).toEqual([]);
    } finally {
      (process.stdout as any).write = originalWrite;
      ObjectQL.prototype.registerDriver = originalRegister;
      try { await (kernel as any)?.stop?.(); } catch { /* noop */ }
    }
  }, BOOT_TIMEOUT);

  it("rejects an app bundle that declares a datasource named 'default' (host-reserved name)", async () => {
    const kernel = await assemble({
      bundle: {
        manifest: { id: 'com.test.reserved', name: 'Reserved', version: '1.0.0' },
        objects: [{ name: 'note', label: 'Note', fields: { title: { type: 'text' } } }],
        datasources: [{ name: 'default', driver: 'sqlite', config: { filename: ':memory:' } }],
      },
    });
    const err = await kernel.bootstrap().then(
      () => { throw new Error('bootstrap() resolved but should have thrown'); },
      (e: unknown) => e as Error,
    );
    expect(err.message).toMatch(/reserved for the host's primary datasource/);
    try { await (kernel as any)?.stop?.(); } catch { /* noop */ }
  }, BOOT_TIMEOUT);
});

describe('readBeforeStart: the default database read before the kernel stands (#48202)', () => {
  const over = (connect: () => Promise<void>, driver = 'postgres') => {
    const specs: any[] = [];
    const disconnect = vi.fn(async () => undefined);
    const engineDriver = { name: 'com.example.driver', disconnect };
    const factory = {
      supports: () => true,
      create: vi.fn(async (spec: any) => { specs.push(spec); return { connect, driver: engineDriver }; }),
    };
    const plugin = new DefaultDatasourcePlugin({ driver, config: { database: 'app' } }, { factory: factory as never });
    return { plugin, specs, disconnect, engineDriver, factory };
  };

  it('hands the driver over as a guest, which creates nothing, and closes the connection, also when the read fails', async () => {
    const { plugin, specs, disconnect, engineDriver } = over(async () => undefined);
    expect(await plugin.readBeforeStart(async (driver) => driver === engineDriver)).toBe(true);
    expect(specs[0]).toMatchObject({ driver: 'postgres', schemaMode: 'external', config: { database: 'app' } });
    expect(disconnect).toHaveBeenCalledTimes(1);
    await expect(plugin.readBeforeStart(async () => { throw new Error('the read'); })).rejects.toThrow('the read');
    expect(disconnect).toHaveBeenCalledTimes(2);
  });

  it('rejects with what the driver threw', async () => {
    const read = vi.fn();
    await expect(over(async () => { throw new Error('connect ECONNREFUSED'); }).plugin.readBeforeStart(read)).rejects.toThrow(/^connect ECONNREFUSED$/);
    expect(read).not.toHaveBeenCalled();
  });

  it.each(['3D000', 'ER_BAD_DB_ERROR'])('a database that is not there yet (%s) has nothing to read', async (code) => {
    const { plugin } = over(async () => { throw Object.assign(new Error('no such database'), { code }); });
    expect(await plugin.readBeforeStart(async () => 'read')).toBeUndefined();
  });

  it('does not open a SQLite file', async () => {
    const { plugin, factory } = over(async () => undefined, 'sqlite');
    expect(await plugin.readBeforeStart(async () => 'read')).toBeUndefined();
    expect(factory.create).not.toHaveBeenCalled();
  });
});
