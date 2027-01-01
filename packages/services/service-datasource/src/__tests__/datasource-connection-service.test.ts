// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  DatasourceConnectionService,
  isDatasourceAddressed,
  type ConnectableDatasource,
  type ConnectionEngineLike,
} from '../datasource-connection-service.js';
import type { IDatasourceDriverFactory } from '../contracts/datasource-driver-factory.js';
import type { IDataDriver } from '@objectstack/spec/contracts';
import type { DatasourceConnectPolicy } from '../contracts/connect-policy.js';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_CONNECT_FAILURE_REMEDY,
  GENERIC_CONNECT_FAILURE_REMEDY,
  UNBUILT_WORKSPACE_REMEDY,
  OPTIONAL_DRIVER_PACKAGES,
  UNBUILT_WORKSPACE_REMEDY,
  isUnbuiltWorkspaceFailure,
  missingDriverClient,
  missingDriverClientRemedy,
  missingOptionalDriverPackage,
  missingOptionalDriverPackageRemedy,
} from '../connect-failure-remedy.js';
import {
  MONGODB_DRIVER_PACKAGE,
  SQLITE_WASM_DRIVER_PACKAGE,
  TURSO_DRIVER_INSTALL_COMMAND,
  TURSO_DRIVER_PACKAGE,
  missingMongodbDriverMessage,
  missingSqliteWasmDriverMessage,
  missingTursoDriverMessage,
} from '../default-datasource-driver-factory.js';
import { MissingDriverPackageError } from '../missing-driver-package-error.js';

// Paid at module load, not inside a clocked case (`scripts/check-test-source-alias.mjs`).
import '@objectstack/driver-sql';

/** One `markDatasourceUnavailable` call, as the engine would receive it. */
type UnavailableCall = { name: string; kind: 'blocked' | 'failed'; publicDetail?: string };

/** A fake engine recording driver registration, schema syncs + availability records. */
function fakeEngine() {
  const drivers = new Map<string, { name?: string }>();
  const defs: Array<{ name: string; schemaMode?: string }> = [];
  const synced: string[] = [];
  const unavailable = new Map<string, UnavailableCall>();
  const cleared: string[] = [];
  const engine: ConnectionEngineLike & {
    drivers: typeof drivers;
    defs: typeof defs;
    synced: string[];
    unavailable: typeof unavailable;
    cleared: string[];
  } = {
    drivers,
    defs,
    synced,
    unavailable,
    cleared,
    registerDriver: (driver: any) => {
      if (drivers.has(driver.name)) return; // mirror engine's skip-if-present
      drivers.set(driver.name, driver);
    },
    registerDatasourceDef: (def) => {
      defs.push(def);
    },
    // [commit 77b91bdb4] The double deliberately stores MINIMAL stand-ins (a bare
    // `{ name }` is how these tests simulate an `onEnable`-registered
    // driver), while the derived seam member answers the contract's
    // `IDataDriver | undefined`. Narrowing on the way out keeps the double
    // loose where it is meant to be loose without re-widening the seam.
    getDriverByName: (name) => drivers.get(name) as IDataDriver | undefined,
    syncObjectSchema: async (name) => {
      synced.push(name);
    },
    markDatasourceUnavailable: (info) => {
      unavailable.set(info.name, info);
    },
    clearDatasourceUnavailable: (name) => {
      unavailable.delete(name);
      cleared.push(name);
    },
    // #13578 — the double implements the eviction door for the same reason it
    // mirrors `registerDriver`'s skip-if-present above: a fake that silently
    // lacks a member the seam declares turns every assertion about that member
    // into a vacuous pass. `ConnectionEngineLike` is `Partial<…>`, so an absent
    // `unregisterDriver` would make the optional call a no-op and the eviction
    // pins below would hold against a service that evicted nothing.
    unregisterDriver: (name) => drivers.delete(name),
  };
  return engine;
}

/** A fake factory that builds a trivial connectable handle. */
function fakeFactory(opts: { supports?: (id: string) => boolean; connectThrows?: boolean } = {}): IDatasourceDriverFactory {
  return {
    supports: opts.supports ?? (() => true),
    create: vi.fn(async () => {
      const driver: any = { name: 'com.fake.driver' };
      return {
        driver,
        connect: opts.connectThrows
          ? async () => {
              throw new Error('connection refused');
            }
          : async () => {
              driver.connected = true;
            },
      };
    }),
  };
}

function svc(over: {
  factory?: IDatasourceDriverFactory | undefined;
  engine?: ConnectionEngineLike | undefined;
  policy?: DatasourceConnectPolicy;
  secrets?: { resolve?: (ref: string) => Promise<string | undefined> };
} = {}) {
  const engine = over.engine === undefined ? fakeEngine() : over.engine;
  const factory = over.factory === undefined ? fakeFactory() : over.factory;
  const warnings: string[] = [];
  const service = new DatasourceConnectionService({
    factory: () => factory ?? undefined,
    engine: () => engine ?? undefined,
    policy: over.policy,
    secrets: over.secrets,
    logger: { warn: (msg: string) => { warnings.push(msg); } },
  });
  return { service, engine: engine as ReturnType<typeof fakeEngine> | undefined, factory, warnings };
}

const externalDs: ConnectableDatasource = {
  name: 'warehouse',
  driver: 'sqlite',
  schemaMode: 'external',
  config: { filename: '/tmp/w.db' },
  external: { allowWrites: false, validation: { onMismatch: 'warn' } },
};

describe('isDatasourceAddressed (ADR-0062 D2 gate)', () => {
  it('connects external datasources (a)', () => {
    expect(isDatasourceAddressed({ name: 'x', schemaMode: 'external' }, { objects: [] })).toBe(true);
    expect(isDatasourceAddressed({ name: 'x', schemaMode: 'validate-only' }, { objects: [] })).toBe(true);
  });

  it('connects when an object explicitly binds via object.datasource (b)', () => {
    expect(
      isDatasourceAddressed({ name: 'reporting', schemaMode: 'managed' }, { objects: [{ name: 'o', datasource: 'reporting' }] }),
    ).toBe(true);
  });

  it('connects when autoConnect:true (c)', () => {
    expect(isDatasourceAddressed({ name: 'x', schemaMode: 'managed', autoConnect: true }, { objects: [] })).toBe(true);
  });

  it('connects when a datasourceMapping rule routes objects to it (d) — #4462', () => {
    // The gate D2 originally excluded, to keep a mapped-but-unconnected
    // datasource falling through to `default`. That fall-through is exactly how
    // an object's rows ended up in a database nobody declared, so routing no
    // longer performs it — and once a mapped object has no fallback, connecting
    // its datasource at boot is the same call gate (b) already makes.
    expect(
      isDatasourceAddressed(
        { name: 'broken', schemaMode: 'managed' },
        { objects: [], mappedObjects: { broken: ['rc1_audit'] } },
      ),
    ).toBe(true);
  });

  it('does NOT connect a managed datasource nothing routes to', () => {
    // No object binding, no mapping rule that matches anything.
    expect(isDatasourceAddressed({ name: 'crm_analytics', schemaMode: 'managed' }, { objects: [] })).toBe(false);
    // An object bound to a DIFFERENT datasource must not flip the gate.
    expect(
      isDatasourceAddressed({ name: 'crm_primary', schemaMode: 'managed' }, { objects: [{ name: 'acct', datasource: 'default' }] }),
    ).toBe(false);
    // Nor may a mapping that routes objects SOMEWHERE ELSE, or one that
    // matches no object at all (an empty list is not a route).
    expect(
      isDatasourceAddressed(
        { name: 'crm_primary', schemaMode: 'managed' },
        { objects: [], mappedObjects: { other_ds: ['task'], crm_primary: [] } },
      ),
    ).toBe(false);
    // A host that supplies no mapping information at all keeps the pre-#4462
    // behavior rather than guessing.
    expect(isDatasourceAddressed({ name: 'crm_primary', schemaMode: 'managed' }, {})).toBe(false);
  });
});

describe('DatasourceConnectionService.connect', () => {
  it('builds, connects, stamps the datasource name, and registers the driver + def', async () => {
    const { service, engine, factory } = svc();
    const result = await service.connect(externalDs, { objects: ['ext_customer'] });
    expect(result.status).toBe('connected');
    expect(factory.create).toHaveBeenCalledOnce();
    // Driver registered under the DATASOURCE name (engine routes by driver.name).
    expect(engine!.drivers.has('warehouse')).toBe(true);
    expect(engine!.drivers.get('warehouse')!.name).toBe('warehouse');
    // Datasource definition recorded for the write gate — and, [#27666], with
    // the driver id the engine keys its plugin-driver floor on: for a
    // runtime-origin datasource this registration is the only one the engine
    // ever sees, so a def without `driver` would serve a plugin driver unfloored.
    expect(engine!.defs).toEqual([
      { name: 'warehouse', driver: 'sqlite', schemaMode: 'external', external: externalDs.external },
    ]);
    // Bound external objects got read metadata synced (DDL-free).
    expect(engine!.synced).toEqual(['ext_customer']);
  });

  it('is idempotent — an already-registered driver is skipped (onEnable escape hatch)', async () => {
    const { service, engine, factory } = svc();
    engine!.drivers.set('warehouse', { name: 'warehouse' }); // pretend onEnable registered it
    const result = await service.connect(externalDs, { objects: ['ext_customer'] });
    expect(result.status).toBe('already-registered');
    expect(factory.create).not.toHaveBeenCalled();
    expect(engine!.synced).toEqual([]); // no double sync
  });

  it('resolves external.credentialsRef via the secret resolver before building', async () => {
    const resolve = vi.fn(async () => 's3cr3t');
    const create = vi.fn(async () => ({ driver: { name: 'd' }, connect: async () => {} }));
    const factory: IDatasourceDriverFactory = { supports: () => true, create };
    const { service } = svc({ factory, secrets: { resolve } });
    await service.connect({ ...externalDs, external: { ...externalDs.external, credentialsRef: 'secret:wh/pw' } });
    expect(resolve).toHaveBeenCalledWith('secret:wh/pw');
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ secret: 's3cr3t' }));
  });

  it('respects a deny policy — left unconnected, metadata-only', async () => {
    const policy: DatasourceConnectPolicy = { canConnect: () => ({ allow: false, reason: 'egress blocked' }) };
    const { service, engine, factory } = svc({ policy });
    const result = await service.connect(externalDs);
    expect(result.status).toBe('skipped-policy');
    expect(result.reason).toBe('egress blocked');
    expect(factory.create).not.toHaveBeenCalled();
    expect(engine!.drivers.size).toBe(0);
  });

  it('treats a throwing policy as a denial (fail-closed)', async () => {
    const policy: DatasourceConnectPolicy = {
      canConnect: () => {
        throw new Error('policy backend down');
      },
    };
    const { service, engine } = svc({ policy });
    const result = await service.connect(externalDs);
    expect(result.status).toBe('skipped-policy');
    expect(engine!.drivers.size).toBe(0);
  });

  it('degrades (no throw) when there is no factory / engine', async () => {
    const noFactory = new DatasourceConnectionService({ factory: () => undefined, engine: () => fakeEngine() });
    expect((await noFactory.connect(externalDs)).status).toBe('skipped-no-infra');
    const noEngine = new DatasourceConnectionService({ factory: () => fakeFactory(), engine: () => undefined });
    expect((await noEngine.connect(externalDs)).status).toBe('skipped-no-infra');
  });

  describe('D5 connect-failure policy', () => {
    const failExternal: ConnectableDatasource = {
      ...externalDs,
      external: { allowWrites: false, validation: { onMismatch: 'fail' } },
    };

    it('fail-fast: a declared-auto external + onMismatch:fail re-throws (bricks boot)', async () => {
      const { service } = svc({ factory: fakeFactory({ connectThrows: true }) });
      await expect(
        service.connect(failExternal, { context: { trigger: 'declared-auto' } }),
      ).rejects.toThrow(/fail-fast/);
    });

    it('degrade: the SAME datasource connected via runtime-admin never bricks the server', async () => {
      const { service } = svc({ factory: fakeFactory({ connectThrows: true }) });
      const result = await service.connect(failExternal, { context: { trigger: 'runtime-admin' } });
      expect(result.status).toBe('failed-degraded');
    });

    it('degrade: external + onMismatch:warn degrades even at boot (nothing binds to it)', async () => {
      const { service } = svc({ factory: fakeFactory({ connectThrows: true }) });
      const result = await service.connect(externalDs, { context: { trigger: 'declared-auto' } });
      expect(result.status).toBe('failed-degraded');
    });
  });

  // framework#3758: a datasource that objects bind to explicitly has NO fallback
  // — `engine.getDriver` throws for them rather than resolving `default` — so a
  // boot-time connect failure used to leave a clean-looking server whose bound
  // objects all 500 at query time with "Datasource 'x' is not registered".
  describe('D5 fail-fast for explicitly-bound datasources (framework#3758)', () => {
    const ENV = 'OS_ALLOW_DRIVER_CONNECT_FAILURE';
    let saved: string | undefined;
    beforeEach(() => { saved = process.env[ENV]; delete process.env[ENV]; });
    afterEach(() => {
      if (saved === undefined) delete process.env[ENV];
      else process.env[ENV] = saved;
    });

    /** A plain managed datasource — no `onMismatch:'fail'` to lean on. */
    const analytics: ConnectableDatasource = {
      name: 'analytics',
      driver: 'sqlite',
      schemaMode: 'managed',
      config: {},
    };

    it('fail-fast: bound objects at boot brick the boot, even for a managed datasource', async () => {
      const { service } = svc({ factory: fakeFactory({ connectThrows: true }) });
      await expect(
        service.connect(analytics, { objects: ['visit', 'session'], context: { trigger: 'declared-auto' } }),
      ).rejects.toThrow(/fail-fast/);
    });

    it('names the bound objects and the real cause — not just the datasource', async () => {
      const { service } = svc({ factory: fakeFactory({ connectThrows: true }) });
      const err = await service
        .connect(analytics, { objects: ['visit', 'session'], context: { trigger: 'declared-auto' } })
        .then(
          () => { throw new Error('connect() resolved but should have thrown'); },
          (e: unknown) => e as Error,
        );
      expect(err.message).toContain("datasource 'analytics'");
      expect(err.message).toContain('connection refused'); // the underlying cause
      expect(err.message).toContain('2 object(s) bind to it explicitly');
      expect(err.message).toContain('visit, session');
      expect(err.message).toContain('OS_ALLOW_DRIVER_CONNECT_FAILURE=1');
    });

    it('truncates a long binding list to 10 names + a count', async () => {
      const { service } = svc({ factory: fakeFactory({ connectThrows: true }) });
      const objects = Array.from({ length: 20 }, (_, i) => `obj_${i}`);
      const err = await service
        .connect(analytics, { objects, context: { trigger: 'declared-auto' } })
        .then(() => undefined, (e: Error) => e);
      expect(err!.message).toContain('20 object(s) bind to it explicitly');
      expect(err!.message).toContain('obj_0, obj_1');
      expect(err!.message).toContain('+10 more');
      expect(err!.message).not.toContain('obj_15');
    });

    it('a credential failure on a bound datasource is fatal too (D3 ∩ D5)', async () => {
      const { service } = svc({ secrets: { resolve: async () => undefined } });
      await expect(
        service.connect(
          { ...analytics, external: { credentialsRef: 'sys_secret:abc' } },
          { objects: ['visit'], context: { trigger: 'declared-auto' } },
        ),
      ).rejects.toThrow(/fail-fast/);
    });

    it('an unsupported driver on a bound datasource is fatal too — the objects are just as dead', async () => {
      const { service } = svc({ factory: fakeFactory({ supports: () => false }) });
      await expect(
        service.connect(analytics, { objects: ['visit'], context: { trigger: 'declared-auto' } }),
      ).rejects.toThrow(/no driver factory supports/);
    });

    it('degrade: autoConnect:true with nothing bound stays lenient ("connect it if you can")', async () => {
      const { service } = svc({ factory: fakeFactory({ connectThrows: true }) });
      const result = await service.connect(
        { ...analytics, autoConnect: true },
        { context: { trigger: 'declared-auto' } },
      );
      expect(result.status).toBe('failed-degraded');
    });

    it('degrade: the SAME bound datasource via runtime-admin never bricks the running server', async () => {
      const { service } = svc({ factory: fakeFactory({ connectThrows: true }) });
      const result = await service.connect(analytics, {
        objects: ['visit', 'session'],
        context: { trigger: 'runtime-admin' },
      });
      expect(result.status).toBe('failed-degraded');
    });

    it('boots degraded when OS_ALLOW_DRIVER_CONNECT_FAILURE opts in, and says so loudly', async () => {
      process.env[ENV] = '1';
      const { service, warnings } = svc({ factory: fakeFactory({ connectThrows: true }) });
      const result = await service.connect(analytics, {
        objects: ['visit'],
        context: { trigger: 'declared-auto' },
      });
      expect(result.status).toBe('failed-degraded');
      const warned = warnings.join('\n');
      expect(warned).toContain('DEGRADED BOOT');
      expect(warned).toContain('visit');
    });

    // The stderr copy survives the operator's LOG LEVEL — `warn` is dropped
    // outright at `error`/`fatal`/`silent` — not `os serve`'s boot-quiet
    // window, which swallowed it at every level until framework#4012 fixed
    // that. Same pin as the engine-side and runtime-side parity tests.
    it('repeats the degraded banner on stderr, which the operator log level cannot filter away', async () => {
      process.env[ENV] = '1';
      const written: string[] = [];
      const realWrite = process.stderr.write;
      (process.stderr as { write: unknown }).write = (chunk: any) => {
        written.push(String(chunk));
        return true;
      };
      try {
        const { service } = svc({ factory: fakeFactory({ connectThrows: true }) });
        await service.connect(analytics, { objects: ['visit'], context: { trigger: 'declared-auto' } });
      } finally {
        (process.stderr as { write: unknown }).write = realWrite;
      }
      expect(written.join('')).toContain('DEGRADED BOOT');
    });

    it('treats a falsy opt-in value as off — still fail-fast', async () => {
      process.env[ENV] = 'false';
      const { service } = svc({ factory: fakeFactory({ connectThrows: true }) });
      await expect(
        service.connect(analytics, { objects: ['visit'], context: { trigger: 'declared-auto' } }),
      ).rejects.toThrow(/fail-fast/);
    });

    it('the shared flag also unblocks the (a) external + onMismatch:fail path', async () => {
      process.env[ENV] = '1';
      const { service } = svc({ factory: fakeFactory({ connectThrows: true }) });
      const result = await service.connect(
        { ...externalDs, external: { validation: { onMismatch: 'fail' } } },
        { context: { trigger: 'declared-auto' } },
      );
      expect(result.status).toBe('failed-degraded');
    });
  });
});

// #5794: the fail-fast throw used to end on ONE sentence for every cause —
// "Fix the datasource configuration, or set OS_ALLOW_DRIVER_CONNECT_FAILURE=1".
// For a driver package whose `dist/` was never built, BOTH halves are harmful:
// the configuration is already correct, and the flag boots a half-built
// workspace that then fails every request. The one fix that works (`pnpm build`)
// was never named. These pin the split — and pin that nothing else moved.
describe('fail-fast remedy is chosen by CAUSE (#5794)', () => {
  const ENV = 'OS_ALLOW_DRIVER_CONNECT_FAILURE';
  let saved: string | undefined;
  beforeEach(() => { saved = process.env[ENV]; delete process.env[ENV]; });
  afterEach(() => {
    if (saved === undefined) delete process.env[ENV];
    else process.env[ENV] = saved;
  });

  /** A bound, managed datasource — the plainest route to a D5 fail-fast verdict. */
  const analytics: ConnectableDatasource = {
    name: 'analytics',
    driver: 'sqlite',
    schemaMode: 'managed',
    config: {},
  };

  /**
   * A factory whose `create()` throws exactly what the real one does when the
   * driver package cannot be resolved. `create()` is the true failure site:
   * every arm of `DefaultDatasourceDriverFactory.create()` reaches its driver
   * through `await import('@objectstack/driver-…')`, so an unbuilt `dist/`
   * rejects there, before any connection is attempted.
   */
  function factoryThrowing(err: unknown): IDatasourceDriverFactory {
    return {
      supports: () => true,
      create: vi.fn(async () => {
        throw err;
      }),
    };
  }

  /** Attach a Node error `code` without widening the declared Error type. */
  function withCode(err: Error, code: string): Error {
    (err as Error & { code?: string }).code = code;
    return err;
  }

  /** Boot `analytics` with one bound object and return the thrown error. */
  async function failFast(factory: IDatasourceDriverFactory): Promise<Error> {
    const { service } = svc({ factory });
    return service
      .connect(analytics, { objects: ['visit'], context: { trigger: 'declared-auto' } })
      .then(
        () => { throw new Error('connect() resolved but should have thrown'); },
        (e: unknown) => e as Error,
      );
  }

  /** The two sentences that must never be said about an unbuilt workspace. */
  function expectNoHarmfulAdvice(message: string): void {
    expect(message).not.toContain('Fix the datasource configuration');
    expect(message).not.toContain('OS_ALLOW_DRIVER_CONNECT_FAILURE');
  }

  describe('the unbuilt-workspace cause is recognised on BOTH criteria', () => {
    // Criterion 1 — the STRUCTURED signal, which is what the classifier reads
    // first. The message here says nothing a substring match could find, so
    // only `err.code` can classify it.
    it('by err.code alone: ERR_MODULE_NOT_FOUND with an unrecognisable message', async () => {
      const err = await failFast(
        factoryThrowing(withCode(new Error('the driver entry point is not on disk'), 'ERR_MODULE_NOT_FOUND')),
      );
      expect(err.message).toContain('pnpm install && pnpm build');
      expectNoHarmfulAdvice(err.message);
    });

    it('by err.code alone: CJS require() reports MODULE_NOT_FOUND', async () => {
      const err = await failFast(
        factoryThrowing(withCode(new Error('the driver entry point is not on disk'), 'MODULE_NOT_FOUND')),
      );
      expect(err.message).toContain('pnpm install && pnpm build');
      expectNoHarmfulAdvice(err.message);
    });

    // Criterion 2 — the MESSAGE text, with no `code` to read. Not a hypothetical
    // fallback on this path: the factory's `sqlite-wasm` and `mongo` arms catch
    // the import failure and re-throw a `new Error(...)` that interpolates the
    // original message and drops its `code`.
    it("by message alone: ESM's `Cannot find package`, no code", async () => {
      const err = await failFast(
        factoryThrowing(new Error("Cannot find package '@objectstack/driver-sql' imported from /w/factory.js")),
      );
      expect(err.message).toContain('pnpm install && pnpm build');
      expectNoHarmfulAdvice(err.message);
    });

    it('by message alone: the factory-wrapped optional-driver form, no code', async () => {
      // Built from the factory's OWN message rather than a copy of its wording
      // (#7385): this fixture used to spell the pre-#7385 sentence by hand, so
      // it would have gone on asserting a shape the factory no longer emits.
      // The property under test is unchanged — the wrapper drops the `code`, so
      // the classifier has only the interpolated `Cannot find module` text to
      // work with — and it is now pinned against the real wrapper.
      const err = await failFast(
        factoryThrowing(
          new Error(
            missingSqliteWasmDriverMessage({
              datasource: 'default',
              cause: new Error(
                "Cannot find module '/w/node_modules/@objectstack/driver-sqlite-wasm/dist/index.mjs'",
              ),
            }),
          ),
        ),
      );
      expect(err.message).toContain('pnpm install && pnpm build');
      expectNoHarmfulAdvice(err.message);
    });

    // The measured shape from an actually-unbuilt worktree: both signals present.
    it('the real unbuilt-worktree shape names the build fix and nothing else', async () => {
      const err = await failFast(
        factoryThrowing(
          withCode(
            new Error(
              "Cannot find module '/w/node_modules/@objectstack/driver-sql/dist/index.mjs' " +
              'imported from /w/packages/services/service-datasource/dist/index.js',
            ),
            'ERR_MODULE_NOT_FOUND',
          ),
        ),
      );
      expect(err.message).toContain('pnpm install && pnpm build');
      expectNoHarmfulAdvice(err.message);
      // ONE fix, stated once — the same discipline check:dev-prereqs pins.
      expect(err.message.match(/pnpm build/g)).toHaveLength(1);
    });
  });

  it('keeps everything ABOVE the remedy — only the closing sentence differs', async () => {
    const err = await failFast(
      factoryThrowing(withCode(new Error("Cannot find package '@objectstack/driver-sql'"), 'ERR_MODULE_NOT_FOUND')),
    );
    expect(err.message).toContain("datasource 'analytics'");
    expect(err.message).toContain('connect failed');
    expect(err.message).toContain("Cannot find package '@objectstack/driver-sql'"); // the underlying cause
    expect(err.message).toContain('1 object(s) bind to it explicitly');
    expect(err.message).toContain('visit');
    expect(err.message).toContain('fail-fast per ADR-0062 D5');
  });

  describe('every OTHER cause keeps its message, verbatim', () => {
    // The exact sentence this error has always ended on. Spelled out here as a
    // literal rather than as `GENERIC_CONNECT_FAILURE_REMEDY` so that renaming
    // or "improving" the constant cannot quietly rewrite the pin with itself.
    const GENERIC =
      'Fix the datasource configuration, or set OS_ALLOW_DRIVER_CONNECT_FAILURE=1 to boot anyway ' +
      'and serve errors until it is reachable.';

    it('the exported constant IS that sentence (no drift between pin and source)', () => {
      expect(GENERIC_CONNECT_FAILURE_REMEDY).toBe(GENERIC);
    });

    it('a genuine connection refusal still ends on it, byte for byte', async () => {
      const err = await failFast(factoryThrowing(new Error('connection refused')));
      expect(err.message.endsWith(GENERIC)).toBe(true);
      expect(err.message).not.toContain('pnpm build');
    });

    it('a driver the factory cannot build still ends on it (no thrown value to read)', async () => {
      const { service } = svc({ factory: fakeFactory({ supports: () => false }) });
      const err = await service
        .connect(analytics, { objects: ['visit'], context: { trigger: 'declared-auto' } })
        .then(() => undefined, (e: Error) => e);
      expect(err!.message).toContain('no driver factory supports');
      expect(err!.message.endsWith(GENERIC)).toBe(true);
    });

    it('an unresolvable credential still ends on it', async () => {
      const { service } = svc({ secrets: { resolve: async () => undefined } });
      const err = await service
        .connect(
          { ...analytics, external: { credentialsRef: 'sys_secret:abc' } },
          { objects: ['visit'], context: { trigger: 'declared-auto' } },
        )
        .then(() => undefined, (e: Error) => e);
      expect(err!.message.endsWith(GENERIC)).toBe(true);
    });

    // #47558: `os start` does not start without its main database, whatever the
    // setting says, so neither text may offer or promise it there.
    describe('the `default` datasource is offered no setting', () => {
      const main: ConnectableDatasource = { name: 'default', driver: 'sqlite', config: {}, bootCritical: true };
      const boot = (factory: IDatasourceDriverFactory) => {
        const { service, warnings } = svc({ factory });
        return service
          .connect(main, { asDefault: true, context: { trigger: 'declared-auto' } })
          .then((result) => ({ result, warned: warnings.join('\n') }), (e: Error) => ({ refused: e.message }));
      };

      it('the refusal says what to check and does not name the setting', async () => {
        const outcome = await boot(factoryThrowing(new Error('connection refused')));
        expect('refused' in outcome && outcome.refused.endsWith(DEFAULT_CONNECT_FAILURE_REMEDY)).toBe(true);
        expect(DEFAULT_CONNECT_FAILURE_REMEDY).not.toContain(ENV);
      });

      it('an unbuilt driver still gets its own remedy', async () => {
        const outcome = await boot(factoryThrowing(withCode(new Error('not on disk'), 'ERR_MODULE_NOT_FOUND')));
        expect('refused' in outcome && outcome.refused.endsWith(UNBUILT_WORKSPACE_REMEDY)).toBe(true);
      });

      it('with the setting, connect() goes on and the banner promises no start', async () => {
        process.env[ENV] = '1';
        const outcome = await boot(factoryThrowing(new Error('connection refused')));
        expect('result' in outcome && outcome.result.status).toBe('failed-degraded');
        const warned = 'warned' in outcome ? outcome.warned : '';
        expect(warned).toContain('DEGRADED BOOT');
        expect(warned).not.toContain('starting anyway');
        expect(warned).toContain(DEFAULT_CONNECT_FAILURE_REMEDY);
      });
    });

    // The driver-level codes a real refused or rejected connection carries:
    // neither is a module-resolution failure, so neither may reach the
    // missing-client branch (#24909) any more than the unbuilt one.
    it.each([
      ['ECONNREFUSED', 'connect ECONNREFUSED 127.0.0.1:5432'],
      ['28P01', 'password authentication failed for user "app"'],
    ])('a driver error with code %s still ends on it, byte for byte', async (code, text) => {
      const err = await failFast(factoryThrowing(withCode(new Error(text), code)));
      expect(err.message.endsWith(GENERIC)).toBe(true);
      // `\b`: "pnpm install" contains "npm install" as a substring.
      expect(err.message).not.toMatch(/\bnpm install\b/);
      expect(err.message).not.toContain('pnpm build');
    });
  });

  // #24909: `@objectstack/driver-sql` reaches PostgreSQL, MySQL and native
  // SQLite through knex, and knex loads a database client the PROJECT
  // installs. A missing one is a missing install, not an unbuilt workspace:
  // `pnpm install && pnpm build` adds no package the project never declared, so
  // a scaffolded app that followed the build advice was refused again.
  describe('a missing database client is answered with ITS install (#24909)', () => {
    /**
     * knex's own wrapper (`Client.initializeDriver`), in the shape measured on
     * the real factory arms: a NEW Error that keeps the text and drops `code`.
     * The genuine article is pinned on the real path in
     * `missing-driver-client-boot-refusal.test.ts`.
     */
    const knexMissingClient = (client: string, dialect: string) =>
      new Error(
        `Knex: run\n$ npm install ${client} --save\nCannot find module '${client}'\n` +
        `Require stack:\n- /app/node_modules/knex/lib/dialects/${dialect}/index.js`,
      );

    it.each([
      ['pg', 'postgres'],
      ['mysql2', 'mysql2'],
      ['better-sqlite3', 'better-sqlite3'],
    ])('%s: the refusal ends on the install of that client and names no build', async (client, dialect) => {
      const err = await failFast(factoryThrowing(knexMissingClient(client, dialect)));
      const remedy = missingDriverClientRemedy(client);
      expect(err.message.endsWith(remedy)).toBe(true);
      // The install of THAT module, named once in the remedy (the earlier
      // `npm install … --save` belongs to knex's interpolated text).
      expect(remedy.split(`npm install ${client}`)).toHaveLength(2);
      expect(err.message).not.toContain('pnpm build');
      expect(err.message).not.toContain(UNBUILT_WORKSPACE_REMEDY);
      expectNoHarmfulAdvice(err.message);
    });

    it("ESM's `Cannot find package 'pg'`, code intact, is the same missing install", async () => {
      const err = await failFast(
        factoryThrowing(withCode(new Error("Cannot find package 'pg' imported from /app/x.js"), 'ERR_MODULE_NOT_FOUND')),
      );
      expect(err.message.endsWith(missingDriverClientRemedy('pg'))).toBe(true);
    });

    it('names no environment variable and no configuration key', () => {
      for (const client of ['pg', 'mysql2', 'better-sqlite3']) {
        const remedy = missingDriverClientRemedy(client);
        expect(remedy).not.toMatch(/\bOS_[A-Z_]+/);
        expect(remedy).not.toContain('--database');
        expect(remedy).not.toContain('pnpm build');
      }
    });

    // The other side of the split: only a BARE specifier on the closed list is
    // a missing client. Each of these is still the unbuilt/broken-install case.
    it.each([
      ['the driver package itself, not installed', "Cannot find package '@objectstack/driver-sql' imported from /w/x.js"],
      ['the driver package, unbuilt', "Cannot find module '/w/node_modules/@objectstack/driver-sql/dist/index.mjs'"],
      ['a file inside an installed client', "Cannot find module '/w/node_modules/pg/lib/index.js'"],
      ['a subpath of an installed client', "Cannot find module 'pg/lib/native'"],
      ['a hard dependency of the driver (a broken install)', "Cannot find module 'knex'"],
    ])('%s keeps the unbuilt-workspace remedy', async (_label, text) => {
      const err = await failFast(factoryThrowing(new Error(text)));
      expect(err.message.endsWith(UNBUILT_WORKSPACE_REMEDY)).toBe(true);
      expect(err.message).not.toMatch(/\bnpm install\b/);
    });
  });

  // #24937: the shared factory's `turso`, `mongodb` and `sqlite-wasm` arms load
  // a package this service declares only as an OPTIONAL peer. When it is
  // absent the arm already names its install, and the refusal used to append
  // "a build precondition … Run `pnpm install && pnpm build`" after it — two
  // fixes that contradict each other. Measured on the published release with a
  // declared `turso` datasource and no `@objectstack/driver-turso`.
  describe("a missing optional driver package defers to the factory's install (#24937)", () => {
    /**
     * Each arm's import failure, wrapped exactly as that arm wraps it: the turso
     * arm raises the typed `MissingDriverPackageError`, the other two a plain
     * `Error`, and all three interpolate the import error at the END of their
     * own message (the factory's real builders, not a copy of their wording).
     */
    const arms: Array<[pkg: string, wrap: (cause: Error) => Error]> = [
      [
        TURSO_DRIVER_PACKAGE,
        (cause) =>
          new MissingDriverPackageError({
            driverType: 'turso',
            packageName: TURSO_DRIVER_PACKAGE,
            installCommand: TURSO_DRIVER_INSTALL_COMMAND,
            message: missingTursoDriverMessage({ datasource: 'analytics', cause }),
          }),
      ],
      [MONGODB_DRIVER_PACKAGE, (cause) => new Error(missingMongodbDriverMessage({ datasource: 'analytics', cause }))],
      [
        SQLITE_WASM_DRIVER_PACKAGE,
        (cause) => new Error(missingSqliteWasmDriverMessage({ datasource: 'analytics', cause })),
      ],
    ];

    /** The two module systems' answers for a package that is not installed, as the published build raises them. */
    const bareImportErrors: Array<[system: string, error: (pkg: string) => Error]> = [
      [
        'ESM',
        (pkg) =>
          withCode(
            new Error(`Cannot find package '${pkg}' imported from /app/node_modules/@objectstack/service-datasource/dist/index.js`),
            'ERR_MODULE_NOT_FOUND',
          ),
      ],
      [
        'CJS',
        (pkg) =>
          withCode(
            new Error(
              `Cannot find module '${pkg}'\nRequire stack:\n- /app/node_modules/@objectstack/service-datasource/dist/index.cjs`,
            ),
            'MODULE_NOT_FOUND',
          ),
      ],
    ];

    const cases = arms.flatMap(([pkg, wrap]) =>
      bareImportErrors.map(([system, error]) => [pkg, system, wrap, error] as const),
    );

    it.each(cases)('%s absent (%s): the refusal ends on one sentence deferring to the install', async (pkg, _system, wrap, error) => {
      const err = await failFast(factoryThrowing(wrap(error(pkg))));
      expect(err.message.endsWith(missingOptionalDriverPackageRemedy(pkg))).toBe(true);
      // ONE fix in the whole refusal: the factory's install command, once. The
      // remedy adds no second spelling and no build.
      expect(err.message.match(/\bnpm install\b/g)).toHaveLength(1);
      expect(err.message).toContain(`npm install ${pkg}`);
      expect(err.message).not.toContain('pnpm build');
      expect(err.message).not.toContain('pnpm install');
      expect(err.message).not.toContain(UNBUILT_WORKSPACE_REMEDY);
      expectNoHarmfulAdvice(err.message);
    });

    it.each(arms)('%s unbuilt — a PATH into the package — keeps the unbuilt-workspace remedy', async (pkg, wrap) => {
      const unbuilt = withCode(
        new Error(`Cannot find module '/w/node_modules/${pkg}/dist/index.mjs' imported from /w/x.js`),
        'ERR_MODULE_NOT_FOUND',
      );
      const err = await failFast(factoryThrowing(wrap(unbuilt)));
      expect(err.message.endsWith(UNBUILT_WORKSPACE_REMEDY)).toBe(true);
    });

    it('a subpath of an optional driver package (the package IS installed) keeps the unbuilt-workspace remedy', async () => {
      const err = await failFast(
        factoryThrowing(new Error(`Cannot find module '${TURSO_DRIVER_PACKAGE}/dist/index.js'`)),
      );
      expect(err.message.endsWith(UNBUILT_WORKSPACE_REMEDY)).toBe(true);
    });

    it('the remedy is one sentence naming no command, environment variable or configuration key', () => {
      for (const pkg of OPTIONAL_DRIVER_PACKAGES) {
        const remedy = missingOptionalDriverPackageRemedy(pkg);
        expect(remedy).toContain(pkg);
        expect(remedy.match(/[.!?](?=\s|$)/g)).toHaveLength(1);
        expect(remedy).not.toMatch(/\bnpm install\b/);
        expect(remedy).not.toMatch(/\b(?:pnpm|yarn) (?:add|install|build)\b/);
        expect(remedy).not.toMatch(/\bOS_[A-Z_]+/);
        expect(remedy).not.toContain('--database');
      }
    });

    it('the escape hatch still boots degraded instead of refusing', async () => {
      process.env[ENV] = '1';
      const { service } = svc({ factory: factoryThrowing(arms[0][1](bareImportErrors[0][1](TURSO_DRIVER_PACKAGE))) });
      const result = await service.connect(analytics, { objects: ['visit'], context: { trigger: 'declared-auto' } });
      expect(result.status).toBe('failed-degraded');
    });
  });

  // "Diagnostic classification, zero behaviour change" is the whole claim of
  // #5794 — so the things that did NOT move are pinned next to the thing that did.
  describe('zero behaviour change', () => {
    const unbuilt = () =>
      factoryThrowing(withCode(new Error("Cannot find package '@objectstack/driver-sql'"), 'ERR_MODULE_NOT_FOUND'));

    it('still fails fast, and still with a plain Error — not a new type', async () => {
      const err = await failFast(unbuilt());
      expect(err).toBeInstanceOf(Error);
      expect(err.name).toBe('Error');
    });

    it('still degrades (no throw) when nothing binds to the datasource', async () => {
      const { service } = svc({ factory: unbuilt() });
      const result = await service.connect(
        { ...analytics, autoConnect: true },
        { context: { trigger: 'declared-auto' } },
      );
      expect(result.status).toBe('failed-degraded');
    });

    it('still degrades for a runtime-admin connect, never bricking a running server', async () => {
      const { service } = svc({ factory: unbuilt() });
      const result = await service.connect(analytics, {
        objects: ['visit'],
        context: { trigger: 'runtime-admin' },
      });
      expect(result.status).toBe('failed-degraded');
    });

    it('still boots degraded under the escape hatch, with the banner unchanged', async () => {
      process.env[ENV] = '1';
      const { service, warnings } = svc({ factory: unbuilt() });
      const result = await service.connect(analytics, {
        objects: ['visit'],
        context: { trigger: 'declared-auto' },
      });
      expect(result.status).toBe('failed-degraded');
      const warned = warnings.join('\n');
      expect(warned).toContain('DEGRADED BOOT');
      expect(warned).toContain('OS_ALLOW_DRIVER_CONNECT_FAILURE is set');
    });

    it('still retains the verdict for the admin surface', async () => {
      const { service, engine } = svc({ factory: unbuilt() });
      await service
        .connect(analytics, { objects: ['visit'], context: { trigger: 'declared-auto' } })
        .catch(() => undefined);
      const state = service.getConnectionState('analytics');
      expect(state?.status).toBe('failed-degraded');
      expect(state?.availability).toBe('failed');
      expect(engine!.unavailable.get('analytics')?.kind).toBe('failed');
    });
  });
});

// The classifier on its own, at the boundary it is responsible for.
describe('isUnbuiltWorkspaceFailure (#5794)', () => {
  it('reads the structured code first, in both module systems', () => {
    const esm = Object.assign(new Error('nothing recognisable here'), { code: 'ERR_MODULE_NOT_FOUND' });
    const cjs = Object.assign(new Error('nothing recognisable here'), { code: 'MODULE_NOT_FOUND' });
    expect(isUnbuiltWorkspaceFailure(esm)).toBe(true);
    expect(isUnbuiltWorkspaceFailure(cjs)).toBe(true);
  });

  it('falls back to the message when the code was dropped by a re-throw', () => {
    expect(isUnbuiltWorkspaceFailure(new Error("Cannot find package '@objectstack/driver-sql'"))).toBe(true);
    expect(isUnbuiltWorkspaceFailure(new Error("Cannot find module '/w/dist/index.mjs'"))).toBe(true);
  });

  it('leaves a real connect failure alone', () => {
    expect(isUnbuiltWorkspaceFailure(new Error('connection refused'))).toBe(false);
    expect(
      isUnbuiltWorkspaceFailure(Object.assign(new Error('password authentication failed'), { code: '28P01' })),
    ).toBe(false);
  });

  it('leaves a native-addon ABI mismatch alone — a rebuild, not an unbuilt workspace', () => {
    const abi = Object.assign(
      new Error('better_sqlite3.node was compiled against a different Node.js version'),
      { code: 'ERR_DLOPEN_FAILED' },
    );
    expect(isUnbuiltWorkspaceFailure(abi)).toBe(false);
  });

  it('classifies nothing when there was no thrown value to read', () => {
    expect(isUnbuiltWorkspaceFailure(undefined)).toBe(false);
  });

  it('leaves a missing database client alone — an install, not an unbuilt workspace (#24909)', () => {
    const knexPg = new Error("Knex: run\n$ npm install pg --save\nCannot find module 'pg'\nRequire stack:\n- /a/knex.js");
    expect(isUnbuiltWorkspaceFailure(knexPg)).toBe(false);
    expect(missingDriverClient(knexPg)).toBe('pg');
  });
});

describe('missingDriverClient (#24909)', () => {
  it('names the client only for a module-resolution failure', () => {
    expect(missingDriverClient(new Error("Cannot find module 'mysql2'"))).toBe('mysql2');
    // The same name in a message that is NOT a module-not-found is not this case.
    expect(missingDriverClient(new Error('mysql2: connect ECONNREFUSED'))).toBeUndefined();
    expect(missingDriverClient(undefined)).toBeUndefined();
  });

  it('reads the FIRST unresolved specifier — the wrapper words come first, the import error after', () => {
    expect(
      missingDriverClient(new Error("Cannot find module 'pg'\nRequire stack:\n- /w/node_modules/knex/lib/x.js")),
    ).toBe('pg');
    expect(
      missingDriverClient(new Error("Cannot find package '@objectstack/driver-sql' (… 'pg' …)")),
    ).toBeUndefined();
  });

  it('a module-not-found carrying only its code names no client', () => {
    expect(missingDriverClient(withCodeOnly('MODULE_NOT_FOUND'))).toBeUndefined();
  });
});

describe('missingOptionalDriverPackage (#24937)', () => {
  it('is exactly the optional peers this package declares', () => {
    // The list promises a remedy that defers to the factory's install, so it
    // must name the packages this service really declares optional — read from
    // its own manifest, not restated here.
    const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
      peerDependencies?: Record<string, string>;
      peerDependenciesMeta?: Record<string, { optional?: boolean }>;
    };
    const declaredOptional = Object.keys(manifest.peerDependencies ?? {}).filter(
      (name) => manifest.peerDependenciesMeta?.[name]?.optional === true,
    );
    expect([...OPTIONAL_DRIVER_PACKAGES].sort()).toEqual(declaredOptional.sort());
  });

  it('names the package only for a module-resolution failure on its bare name', () => {
    expect(missingOptionalDriverPackage(new Error(`Cannot find package '${MONGODB_DRIVER_PACKAGE}'`))).toBe(
      MONGODB_DRIVER_PACKAGE,
    );
    // The same name in a message that is NOT a module-not-found is not this case.
    expect(missingOptionalDriverPackage(new Error(`${MONGODB_DRIVER_PACKAGE}: connect ECONNREFUSED`))).toBeUndefined();
    // A path into the package, or a subpath of it, is not a missing install.
    expect(
      missingOptionalDriverPackage(new Error(`Cannot find module '/w/node_modules/${TURSO_DRIVER_PACKAGE}/dist/index.mjs'`)),
    ).toBeUndefined();
    expect(missingOptionalDriverPackage(new Error(`Cannot find module '${TURSO_DRIVER_PACKAGE}/dist/x.js'`))).toBeUndefined();
    // A required driver package is not on the list: it stays the unbuilt workspace.
    expect(missingOptionalDriverPackage(new Error("Cannot find package '@objectstack/driver-sql'"))).toBeUndefined();
    expect(missingOptionalDriverPackage(withCodeOnly('ERR_MODULE_NOT_FOUND'))).toBeUndefined();
    expect(missingOptionalDriverPackage(undefined)).toBeUndefined();
  });

  it('leaves the unbuilt-workspace classifier off for that case only', () => {
    expect(isUnbuiltWorkspaceFailure(new Error(`Cannot find package '${SQLITE_WASM_DRIVER_PACKAGE}'`))).toBe(false);
    expect(
      isUnbuiltWorkspaceFailure(new Error(`Cannot find module '/w/node_modules/${SQLITE_WASM_DRIVER_PACKAGE}/dist/index.js'`)),
    ).toBe(true);
  });
});

function withCodeOnly(code: string): Error {
  return Object.assign(new Error('the entry point is not on disk'), { code });
}

describe('D3 credential resolution — fail-closed', () => {
  const credExternal: ConnectableDatasource = {
    name: 'warehouse',
    driver: 'sqlite',
    schemaMode: 'external',
    config: {},
    external: { allowWrites: false, credentialsRef: 'sys_secret:abc', validation: { onMismatch: 'warn' } },
  };

  it('fails closed when a credentialsRef is declared but NO secret store is configured', async () => {
    const factory = fakeFactory();
    const { service, engine } = svc({ factory }); // no `secrets`
    const result = await service.connect(credExternal, { context: { trigger: 'runtime-admin' } });
    expect(result.status).toBe('failed-credentials');
    expect(result.reason).toMatch(/no secret store/);
    expect(factory.create).not.toHaveBeenCalled(); // never built without the secret
    expect(engine!.drivers.size).toBe(0);
  });

  it('fails closed when the credentialsRef cannot be resolved/decrypted (undefined)', async () => {
    const factory = fakeFactory();
    const { service } = svc({ factory, secrets: { resolve: async () => undefined } });
    const result = await service.connect(credExternal, { context: { trigger: 'runtime-admin' } });
    expect(result.status).toBe('failed-credentials');
    expect(result.reason).toMatch(/could not be resolved or decrypted/);
    expect(factory.create).not.toHaveBeenCalled();
  });

  // [#28928] A row sealed before the doors refused an empty `secret` decrypts
  // to ''. Still fail-closed, but the reason names an empty credential, not a
  // missing row or a changed key.
  it('fails closed on a credential that decrypts to an empty value, and says it is empty', async () => {
    const factory = fakeFactory();
    const { service } = svc({ factory, secrets: { resolve: async () => '' } });
    const result = await service.connect(credExternal, { context: { trigger: 'runtime-admin' } });
    expect(result.status).toBe('failed-credentials');
    expect(result.reason).toMatch(/credential 'sys_secret:abc' is empty/);
    expect(result.reason).not.toMatch(/could not be resolved|missing sys_secret row|encryption key/);
    expect(factory.create).not.toHaveBeenCalled();
  });

  it('fails closed when the resolver throws', async () => {
    const factory = fakeFactory();
    const { service } = svc({
      factory,
      secrets: {
        resolve: async () => {
          throw new Error('kms unreachable');
        },
      },
    });
    const result = await service.connect(credExternal, { context: { trigger: 'runtime-admin' } });
    expect(result.status).toBe('failed-credentials');
    expect(factory.create).not.toHaveBeenCalled();
  });

  it('fail-fast: a declared-auto external + onMismatch:fail with an unresolvable credential re-throws', async () => {
    const failCred: ConnectableDatasource = {
      ...credExternal,
      external: { allowWrites: false, credentialsRef: 'sys_secret:abc', validation: { onMismatch: 'fail' } },
    };
    const { service } = svc({ secrets: { resolve: async () => undefined } });
    await expect(service.connect(failCred, { context: { trigger: 'declared-auto' } })).rejects.toThrow(/fail-fast/);
  });

  it('connects when the credential resolves to a secret', async () => {
    const create = vi.fn(async () => ({ driver: { name: 'd' }, connect: async () => {} }));
    const factory: IDatasourceDriverFactory = { supports: () => true, create };
    const { service } = svc({ factory, secrets: { resolve: async () => 's3cr3t' } });
    const result = await service.connect(credExternal);
    expect(result.status).toBe('connected');
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ secret: 's3cr3t' }));
  });
});

describe('DatasourceConnectionService.connectDeclared', () => {
  it('connects only the gated datasources and syncs each one’s bound objects', async () => {
    const { service, engine, factory } = svc();
    const datasources: ConnectableDatasource[] = [
      externalDs, // external → connect
      { name: 'crm_primary', driver: 'sqlite', schemaMode: 'managed', config: { filename: ':memory:' } }, // managed+unrouted → skip
      { name: 'reporting', driver: 'sqlite', schemaMode: 'managed', config: {} }, // managed but object-bound → connect
    ];
    const objects = [
      { name: 'ext_customer', datasource: 'warehouse' },
      { name: 'report_row', datasource: 'reporting' },
      { name: 'account', datasource: 'default' }, // routes to default → no effect
    ];
    const results = await service.connectDeclared({ datasources, objects });
    const byName = Object.fromEntries(results.map((r) => [r.name, r.status]));
    expect(byName).toEqual({ warehouse: 'connected', reporting: 'connected' });
    expect(engine!.drivers.has('crm_primary')).toBe(false); // unchanged
    expect(engine!.drivers.has('warehouse')).toBe(true);
    expect(engine!.drivers.has('reporting')).toBe(true);
    expect(engine!.synced.sort()).toEqual(['ext_customer', 'report_row']);
    expect(factory.create).toHaveBeenCalledTimes(2);
  });

  it('skips inactive datasources', async () => {
    const { service, engine } = svc();
    const results = await service.connectDeclared({
      datasources: [{ ...externalDs, active: false }],
      objects: [],
    });
    expect(results).toEqual([]);
    expect(engine!.drivers.size).toBe(0);
  });

  // framework#3758 — the operator should not have to reboot once per broken
  // datasource to discover them, so every gated datasource is attempted before
  // the aggregate throw (same shape as ObjectQL.init()'s DriverConnectError).
  it('attempts every gated datasource, then reports ALL fatal failures in one error', async () => {
    const ENV = 'OS_ALLOW_DRIVER_CONNECT_FAILURE';
    const saved = process.env[ENV];
    delete process.env[ENV];
    try {
      const { service } = svc({ factory: fakeFactory({ connectThrows: true }) });
      const err = await service
        .connectDeclared({
          datasources: [
            { name: 'analytics', driver: 'sqlite', schemaMode: 'managed', config: {} },
            { name: 'billing', driver: 'sqlite', schemaMode: 'managed', config: {} },
          ],
          objects: [
            { name: 'visit', datasource: 'analytics' },
            { name: 'invoice', datasource: 'billing' },
          ],
        })
        .then(
          () => { throw new Error('connectDeclared() resolved but should have thrown'); },
          (e: unknown) => e as Error,
        );
      expect(err.message).toContain('2 declared datasource(s) failed to connect');
      expect(err.message).toContain("datasource 'analytics'");
      expect(err.message).toContain("datasource 'billing'"); // not stopped at the first
      expect(err.message).toContain('visit');
      expect(err.message).toContain('invoice');
    } finally {
      if (saved === undefined) delete process.env[ENV];
      else process.env[ENV] = saved;
    }
  });

  // #4462 — the boot half of the pair. Before this, an object mapped to an
  // unreachable datasource produced NO connect attempt at all: the D2 gate left
  // it metadata-only, so the name never appeared in the log, `/ready` stayed
  // 200, and the write went to the default store with a 201.
  it('a mapping-routed datasource is attempted at boot, and its failure is fatal', async () => {
    const ENV = 'OS_ALLOW_DRIVER_CONNECT_FAILURE';
    const saved = process.env[ENV];
    delete process.env[ENV];
    try {
      const { service } = svc({ factory: fakeFactory({ connectThrows: true }) });
      const err = await service
        .connectDeclared({
          datasources: [{ name: 'broken', driver: 'sqlite', schemaMode: 'managed', config: {} }],
          objects: [{ name: 'rc1_audit' }], // no explicit binding — routed by the rule
          mappedObjects: { broken: ['rc1_audit'] },
        })
        .then(
          () => { throw new Error('connectDeclared() resolved but should have thrown'); },
          (e: unknown) => e as Error,
        );
      expect(err.message).toMatch(/^datasource 'broken': connect failed/);
      expect(err.message).toContain('datasourceMapping rule');
      expect(err.message).toContain('rc1_audit');
      // The sentence an operator has to be able to act on: their data is NOT
      // quietly going somewhere else.
      expect(err.message).toContain('DIFFERENT database');
    } finally {
      if (saved === undefined) delete process.env[ENV];
      else process.env[ENV] = saved;
    }
  });

  it('a single fatal failure propagates as-is (no aggregate wrapper to read past)', async () => {
    const ENV = 'OS_ALLOW_DRIVER_CONNECT_FAILURE';
    const saved = process.env[ENV];
    delete process.env[ENV];
    try {
      const { service } = svc({ factory: fakeFactory({ connectThrows: true }) });
      await expect(
        service.connectDeclared({
          datasources: [{ name: 'analytics', driver: 'sqlite', schemaMode: 'managed', config: {} }],
          objects: [{ name: 'visit', datasource: 'analytics' }],
        }),
      ).rejects.toThrow(/^datasource 'analytics': connect failed/);
    } finally {
      if (saved === undefined) delete process.env[ENV];
      else process.env[ENV] = saved;
    }
  });
});

// framework#3827 / #3828 — every connect already produced a verdict and every
// caller threw it away, so a datasource that died at boot was invisible for the
// rest of the process and a query against it could only say "is not registered".
describe('retained connection state (framework#3827)', () => {
  const analytics: ConnectableDatasource = {
    name: 'analytics',
    driver: 'sqlite',
    schemaMode: 'managed',
    config: {},
  };

  it('records `available` on a successful connect and clears any stale unavailability', async () => {
    const { service, engine } = svc();
    await service.connect(externalDs);
    expect(service.getConnectionState('warehouse')).toMatchObject({
      name: 'warehouse',
      status: 'connected',
      availability: 'available',
    });
    // A previously-failed datasource that later connects must stop explaining
    // itself as broken.
    expect(engine!.cleared).toContain('warehouse');
    expect(engine!.unavailable.has('warehouse')).toBe(false);
  });

  it('records `available` for the onEnable escape hatch (already-registered counts as usable)', async () => {
    const { service, engine } = svc();
    engine!.drivers.set('warehouse', { name: 'warehouse' });
    await service.connect(externalDs);
    expect(service.getConnectionState('warehouse')?.availability).toBe('available');
  });

  it('records `failed` with the cause, and tells the engine — without leaking the cause to it', async () => {
    const { service, engine } = svc({ factory: fakeFactory({ connectThrows: true }) });
    await service.connect(analytics, { context: { trigger: 'runtime-admin' } });

    const state = service.getConnectionState('analytics');
    expect(state).toMatchObject({ status: 'failed-degraded', availability: 'failed' });
    expect(state!.reason).toContain('connection refused'); // operator-facing, retained

    // The engine gets the CLASS, never the raw cause: its copy is what reaches
    // an end user, and a connect error routinely names hosts/ports/DSNs.
    expect(engine!.unavailable.get('analytics')).toEqual({ name: 'analytics', kind: 'failed' });
  });

  it('records `blocked` for a policy denial and passes ONLY the opt-in publicReason on', async () => {
    const policy: DatasourceConnectPolicy = {
      canConnect: () => ({
        allow: false,
        reason: 'tenant plan=free; egress allow-list miss for warehouse.internal:5432',
        publicReason: 'External datasources require the Scale plan.',
      }),
    };
    const { service, engine } = svc({ policy });
    await service.connect(externalDs);

    const state = service.getConnectionState('warehouse');
    expect(state).toMatchObject({ status: 'skipped-policy', availability: 'blocked' });
    // The privileged reason is retained for the admin list…
    expect(state!.reason).toContain('warehouse.internal:5432');
    // …but only the tenant-safe string crosses into the engine.
    expect(engine!.unavailable.get('warehouse')).toEqual({
      name: 'warehouse',
      kind: 'blocked',
      publicDetail: 'External datasources require the Scale plan.',
    });
  });

  it('omits publicDetail entirely when the policy did not opt in', async () => {
    const policy: DatasourceConnectPolicy = {
      canConnect: () => ({ allow: false, reason: 'internal: quota exceeded for org_42' }),
    };
    const { service, engine } = svc({ policy });
    await service.connect(externalDs);
    expect(engine!.unavailable.get('warehouse')).toEqual({ name: 'warehouse', kind: 'blocked' });
  });

  it('does not carry a publicReason from one connect into the next', async () => {
    let first = true;
    const policy: DatasourceConnectPolicy = {
      canConnect: () => {
        const decision = first
          ? { allow: false, reason: 'r1', publicReason: 'Only for the first one.' }
          : { allow: false, reason: 'r2' };
        first = false;
        return decision;
      },
    };
    const { service, engine } = svc({ policy });
    await service.connect({ ...externalDs, name: 'ds_a' });
    await service.connect({ ...externalDs, name: 'ds_b' });
    expect(engine!.unavailable.get('ds_a')?.publicDetail).toBe('Only for the first one.');
    expect(engine!.unavailable.get('ds_b')?.publicDetail).toBeUndefined();
  });

  it('records the verdict even when the D5 fail-fast throws', async () => {
    const ENV = 'OS_ALLOW_DRIVER_CONNECT_FAILURE';
    const saved = process.env[ENV];
    delete process.env[ENV];
    try {
      const { service, engine } = svc({ factory: fakeFactory({ connectThrows: true }) });
      await expect(
        service.connect(analytics, { objects: ['visit'], context: { trigger: 'declared-auto' } }),
      ).rejects.toThrow(/fail-fast/);
      // The boot is aborting, but a host that catches the throw must not be left
      // with a datasource whose state claims it was never attempted.
      expect(service.getConnectionState('analytics')?.availability).toBe('failed');
      expect(engine!.unavailable.get('analytics')?.kind).toBe('failed');
    } finally {
      if (saved === undefined) delete process.env[ENV];
      else process.env[ENV] = saved;
    }
  });

  it('leaves `unattempted` (not "broken") when there is no factory/engine to try with', async () => {
    const service = new DatasourceConnectionService({
      factory: () => undefined,
      engine: () => fakeEngine(),
    });
    await service.connect(externalDs);
    expect(service.getConnectionState('warehouse')).toMatchObject({
      status: 'skipped-no-infra',
      availability: 'unattempted',
    });
  });

  it('drops the verdict on disconnect — a removed pool must not keep explaining itself', async () => {
    const { service, engine } = svc({ factory: fakeFactory({ connectThrows: true }) });
    await service.connect(analytics, { context: { trigger: 'runtime-admin' } });
    expect(service.getConnectionState('analytics')).toBeDefined();

    await service.disconnect('analytics');
    expect(service.getConnectionState('analytics')).toBeUndefined();
    expect(engine!.unavailable.has('analytics')).toBe(false);
  });

  // ── #13578: the registry entries this service is responsible for removing ──

  it('#13578 — disconnect() EVICTS the driver, not merely the verdict', async () => {
    // The reported defect at this seam. `disconnect()` closed the pool and
    // dropped the retained state, but left the driver instance registered, so
    // `checkDriversHealth()` — and through it `GET /api/v1/ready` — kept naming
    // a datasource whose record the admin door had already deleted.
    const { service, engine } = svc({ factory: fakeFactory() });
    await service.connect(analytics, { context: { trigger: 'runtime-admin' } });
    expect(engine!.drivers.has('analytics')).toBe(true);

    await service.disconnect('analytics');

    expect(engine!.drivers.has('analytics')).toBe(false);
  });

  it('#13578 — evicts ONLY the named datasource', async () => {
    // Positive control: an eviction that cleared the registry would pass the
    // pin above and fail this one.
    const { service, engine } = svc({ factory: fakeFactory() });
    await service.connect({ ...analytics, name: 'keep' }, { context: { trigger: 'runtime-admin' } });
    await service.connect({ ...analytics, name: 'drop' }, { context: { trigger: 'runtime-admin' } });

    await service.disconnect('drop');

    expect(engine!.drivers.has('drop')).toBe(false);
    expect(engine!.drivers.has('keep')).toBe(true);
  });

  it('#13578 — a connect that throws AFTER registering rolls the registration back', async () => {
    // The failed-start path the card asked to be walked. Registration happens
    // partway through `attemptConnect`, so a throw after it used to return
    // `failed-degraded` while leaving a live entry behind: a datasource the
    // admin list reports as FAILED whose driver the readiness probe still pings
    // — an orphan no door could reach.
    const engine = fakeEngine();
    engine.registerDatasourceDef = () => {
      throw new Error('boom — a step after registerDriver failed');
    };
    const service = new DatasourceConnectionService({
      factory: () => fakeFactory(),
      engine: () => engine,
    });

    const result = await service.connect(analytics, { context: { trigger: 'runtime-admin' } });

    expect(result.status).toBe('failed-degraded');
    expect(engine.drivers.has('analytics')).toBe(false);
    // The rollback must NOT swallow the diagnosis: eviction deliberately leaves
    // `unavailableDatasources` alone, and the mark is written after it.
    expect(engine.unavailable.get('analytics')?.kind).toBe('failed');
  });

  it('#13578 — the rollback never evicts a driver this attempt did not register', async () => {
    // `registerDriver` keeps the incumbent when a name is already held, so
    // "we called register" is not evidence that "we registered". Rolling back
    // on that basis would let one datasource's failed connect evict another
    // owner's live driver — a worse defect than the leak.
    const engine = fakeEngine();
    engine.drivers.set('analytics', { name: 'analytics' });
    engine.registerDatasourceDef = () => {
      throw new Error('boom');
    };
    const service = new DatasourceConnectionService({
      factory: () => fakeFactory(),
      engine: () => engine,
    });

    // `already-registered` short-circuits before the build, so force the path
    // by asking for the default-driver branch, whose guard tests for A default
    // rather than for THIS name.
    await service.connect(analytics, { context: { trigger: 'runtime-admin' }, asDefault: true });

    expect(engine.drivers.get('analytics')).toEqual({ name: 'analytics' });
  });

  it('lists every retained verdict for the admin surface', async () => {
    const { service } = svc({ factory: fakeFactory({ connectThrows: true }) });
    await service.connect({ ...analytics, name: 'a' }, { context: { trigger: 'runtime-admin' } });
    await service.connect({ ...analytics, name: 'b' }, { context: { trigger: 'runtime-admin' } });
    expect(service.listConnectionStates().map((s) => [s.name, s.availability])).toEqual([
      ['a', 'failed'],
      ['b', 'failed'],
    ]);
  });
});

describe('[#27727] reconnect requires `previous`, the record the live pool was built from', () => {
  const pluginDs: ConnectableDatasource = {
    name: 'tree',
    driver: 'spike_tree',
    schemaMode: 'external',
    external: { allowWrites: true },
  };
  const ctx = { origin: 'runtime', trigger: 'runtime-admin' } as const;

  it('a call without `previous` is refused before anything is evicted or rebuilt', async () => {
    const { service, engine, factory } = svc();
    await service.connect(pluginDs, { context: ctx });
    const live = engine!.drivers.get('tree');
    expect(live).toBeDefined();
    const defsBefore = engine!.defs.length;

    // @ts-expect-error — `previous` is required: without its `driver`, when a pool is live, a failed rebuild would restore it unfloored
    await expect(service.reconnect(pluginDs, { context: ctx })).rejects.toThrow(/reconnect needs `previous`/);
    await expect(
      service.reconnect(pluginDs, { context: ctx, previous: { driver: '' } }),
    ).rejects.toThrow(/with its `driver` id/);

    expect(engine!.drivers.get('tree')).toBe(live);
    expect(engine!.defs).toHaveLength(defsBefore);
    expect(factory!.create).toHaveBeenCalledTimes(1);
  });

  it('with `previous`, a failed rebuild restores the kept pool under the OLD driver id', async () => {
    const engine = fakeEngine();
    let builds = 0;
    const factory: IDatasourceDriverFactory = {
      supports: () => true,
      create: vi.fn(async () => {
        builds += 1;
        const driver: any = { name: 'com.fake.driver' };
        return {
          driver,
          connect: builds === 1
            ? async () => { driver.connected = true; }
            : async () => { throw new Error('connection refused'); },
        };
      }),
    };
    const { service } = svc({ engine, factory });
    await service.connect(pluginDs, { context: ctx });
    const live = engine.drivers.get('tree');

    const next: ConnectableDatasource = { ...pluginDs, driver: 'sqlite', config: { filename: '/tmp/t.db' } };
    await service.reconnect(next, { context: ctx, previous: pluginDs });

    expect(engine.drivers.get('tree')).toBe(live);
    expect(engine.defs[engine.defs.length - 1]).toMatchObject({ name: 'tree', driver: 'spike_tree', schemaMode: 'external' });
  });
});

describe('[#47189] connectDeclared({ syncObjects })', () => {
  const home: ConnectableDatasource = { name: 'home', driver: 'postgres', schemaMode: 'managed', origin: 'code', active: true };
  const input = { datasources: [home], objects: [{ name: 'bound', datasource: 'home' }], mappedObjects: { home: ['mapped'] } };

  it('false connects and registers the datasource, and leaves every table to the caller', async () => {
    const { service, engine } = svc();
    const [result] = await service.connectDeclared({ ...input, syncObjects: false });
    expect(result.status).toBe('connected');
    expect(engine!.drivers.has('home')).toBe(true);
    expect(engine!.synced).toEqual([]);
  });

  it('left out, it syncs the bound and the mapped objects as before', async () => {
    const { service, engine } = svc();
    await service.connectDeclared(input);
    expect(engine!.synced).toEqual(['bound', 'mapped']);
  });
});
