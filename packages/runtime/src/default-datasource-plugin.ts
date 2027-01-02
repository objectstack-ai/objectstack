// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { Plugin, PluginContext } from '@objectstack/core';
import type { IDataEngine, IMetadataService } from '@objectstack/spec/contracts';
import {
  DatasourceConnectionService,
  createDefaultDatasourceDriverFactory,
  resolveDatasourceEnvCredentialsSwitch,
  type ConnectableDatasource,
  type DatasourceConnectionServiceConfig,
  type IDatasourceDriverFactory,
} from '@objectstack/service-datasource';
import type { SqliteAbsentFileMode } from '@objectstack/driver-sql';
import { contributeCodeDatasourceNames } from './code-datasource-names.js';
import { recordOperatorNamedDatabase } from './operator-named-database.js';

/** PostgreSQL and MySQL: the server answers, and has no database of this name. */
const namesNoDatabase = (error: unknown): boolean =>
  ['3D000', 'ER_BAD_DB_ERROR'].includes((error as { code?: string } | undefined)?.code ?? '');

/**
 * DefaultDatasourcePlugin — the `default` datasource as a DECLARATION
 * (ADR-0062 D1, #3826).
 *
 * Before this plugin, the standalone stack pre-built the default driver and
 * smuggled it into the engine as a `driver.*` kernel service (`DriverPlugin`),
 * so its connect — and the "what if it cannot connect" decision — lived in
 * `ObjectQLEngine.init()`, a second implementation of the policy
 * `DatasourceConnectionService` already owns for every declared datasource.
 * #3741 → #3758 showed what two copies of that decision cost: a fix to one
 * missed the other for three months.
 *
 * Now the host hands this plugin a datasource *definition* (URL→config
 * translation and `mkdir` stay host concerns in `standalone-stack`), and the
 * plugin connects it through the SAME `DatasourceConnectionService` code path
 * as declared/runtime datasources: same driver factory, same failure verdict
 * (fail-fast — the definition is `bootCritical`; `OS_ALLOW_DRIVER_CONNECT_FAILURE`
 * to degrade), same retained state.
 *
 * **Ordering — phase, not list position.** The kernel resolves BOTH init and
 * start order from the plugin dependency graph, so registration order proves
 * nothing (a serve boot hoists `ObjectQLPlugin` ahead of anything a service
 * plugin depends on — exactly how the first cut of this plugin ended up
 * starting after boot schema-sync and shipping a server with no tables). The
 * connect therefore happens in **`init()`** — Phase 1 completes before ANY
 * `start()` runs, so the driver exists before `ObjectQLPlugin.start()`'s
 * `ql.init()` + schema sync in every topology — and this plugin declares a
 * hard dependency on ObjectQL so ITS `init()` (which registers the `'data'`
 * engine) runs first. `ObjectQLEngine.init()` then re-connects the already-
 * connected driver: every open-core driver's `connect()` is idempotent, and
 * the re-connect is exactly the boot verification #3741 wants kept.
 *
 * The connect itself always uses a locally-instantiated
 * `DatasourceConnectionService` (the shared `'datasource-connection'` service
 * is registered by the datasource-admin plugin's init, whose order relative to
 * this one is undetermined). `start()` then replays the registration through
 * the SHARED service when present — the `asDefault` idempotency guard turns it
 * into `already-registered` — so the `default` verdict lands in the retained
 * state the admin list reads and Setup → Datasources shows the primary DB's
 * real status (#3827).
 *
 * `DriverPlugin` remains the escape hatch for tests and pre-built/proxy
 * drivers — it is no longer how the standalone default boots.
 */
export interface DefaultDatasourceDefinition {
  /** Driver id the (injected or shared) factory can build (`sqlite`, `sqlite-wasm`, `postgres`, `mysql`, `turso`). */
  driver: string;
  config?: Record<string, unknown>;
  /**
   * The host's own name for its database. Without one the listed datasource
   * carries no label, and the Datasources page words `default` in its reader's
   * language.
   */
  label?: string;
}

export interface DefaultDatasourcePluginOptions {
  /**
   * Arms the shared factory's dev sqlite step-down (#2229): native
   * better-sqlite3 → wasm when the native binding cannot load, refused when
   * wasm cannot load either.
   * That is ALL it arms. The dev schema self-heal does not ride here: it rides
   * in the definition's `config.autoMigrate`, which the host decides with
   * `devAutoMigrateConfig` (`dev-auto-migrate.ts`, #21733) before it builds
   * this plugin — so `dev: true` with a definition that carries no
   * `autoMigrate` boots without the self-heal.
   */
  dev?: boolean;
  /**
   * Forwarded to the shared factory: what a `sqlite` default does when its
   * file does not exist (#6743). `'empty-in-memory'` is for read-only boots
   * (`os migrate plan`); the default `'create'` is every other boot.
   *
   * Ignored when {@link factory} is injected — a host that brings its own
   * factory owns its own open semantics.
   */
  sqliteAbsentFile?: SqliteAbsentFileMode;
  /**
   * Host-injected driver factory. Defaults to the shared open-core factory
   * (`createDefaultDatasourceDriverFactory`). The seam exists for hosts whose
   * `default` needs a driver the open-core factory cannot build — the cloud
   * distribution's `turso`, or an already-pooled instance adopted via
   * `createPrebuiltDriverFactory` — WITHOUT forking the connect + failure
   * -verdict orchestration this plugin owns (the #3741 → #3758 drift). The
   * factory only changes what `create()` returns; the policy-free init
   * connect, `bootCritical` verdict, escape hatch, and start() replay are
   * identical either way.
   *
   * Note the start() replay goes through the SHARED `'datasource-connection'`
   * service, whose factory is the host's admin-plugin one — after a NORMAL
   * boot that replay resolves `already-registered` before any factory is
   * consulted, but a degraded boot's real retry (init failed under
   * `OS_ALLOW_DRIVER_CONNECT_FAILURE`) retries with the shared factory. A
   * host injecting a factory for a kind the shared one cannot build should
   * expect that retry to report `skipped-unsupported` rather than reattempt.
   */
  factory?: IDatasourceDriverFactory;
  /**
   * The code-declared datasource this `default` was resolved from: the target
   * of the project's `datasourceMapping` default rule, as the shared database
   * resolution answered it (`ResolvedProjectDatabaseUrl.credentialDatasource`).
   *
   * Such a `default` IS that datasource, so its connect reads that
   * datasource's credential slot (`OS_DATASOURCE_<NAME>_PASSWORD`) under the
   * slot's own rules: only while the host switch
   * `OS_DATASOURCE_ENV_CREDENTIALS` is `on`, the value handed to the driver as
   * the connection's `secret` and never placed in {@link DefaultDatasourceDefinition.config}.
   * ⛔ Never set for a `default` whose URL an operator named (`OS_DATABASE_URL`,
   * `--database`): that URL brings its own credentials.
   */
  credentialDatasource?: string;
  /**
   * The URL this `default` opens, when an OPERATOR named it (`--database`,
   * `OS_DATABASE_URL`, a host's own `databaseUrl`). It then wins over the
   * default datasource the project declares: `AppPlugin` routes what a
   * `{ default: true }` mapping rule covers here (`operator-named-database.ts`).
   * ⛔ Never set for a URL the project itself resolved to: its declared
   * default, or its default database file. Never printed: it carries its password.
   */
  operatorNamedUrl?: string;
  /**
   * The name of the datasource the project declares, when this `default` is
   * one. Absent, it is an address the operator or the host named. A PostgreSQL
   * connection of a declared one reads nothing of the process environment
   * (`DatasourceConnectionSpec.serverAddress`), and a failed connect names the
   * datasource. {@link credentialDatasource} implies it; that one is absent
   * when the declaration brings a credential of its own. The empty string is a
   * project's own database that no usable name goes with.
   */
  declared?: string;
}

export class DefaultDatasourcePlugin implements Plugin {
  name = 'com.objectstack.runtime.default-datasource';
  version = '1.0.0';
  /**
   * Hard dependency: ObjectQL's init() must register the `'data'` engine
   * before this plugin's init() connects the default driver into it. Any boot
   * composing this plugin composes ObjectQL (the standalone stack always
   * does); the kernel fails loudly on a genuinely missing dependency.
   */
  dependencies = ['com.objectstack.engine.objectql'];

  private readonly def: DefaultDatasourceDefinition;
  private readonly dev?: boolean;
  private readonly sqliteAbsentFile?: SqliteAbsentFileMode;
  private readonly factory?: IDatasourceDriverFactory;
  private readonly credentialDatasource?: string;
  private readonly operatorNamedUrl?: string;
  private readonly declared?: string;
  /** The init()-time local connection service — held for destroy()'s teardown. */
  private connection?: DatasourceConnectionService;

  constructor(def: DefaultDatasourceDefinition, opts: DefaultDatasourcePluginOptions = {}) {
    this.def = def;
    this.dev = opts.dev;
    this.sqliteAbsentFile = opts.sqliteAbsentFile;
    this.factory = opts.factory;
    this.credentialDatasource = opts.credentialDatasource;
    this.operatorNamedUrl = opts.operatorNamedUrl;
    this.declared = opts.declared ?? opts.credentialDatasource;
  }

  /** Whose address this is: a declared datasource's, or the server's own. */
  private provenance(): { declared: string } | { serverAddress: true } {
    return this.declared !== undefined ? { declared: this.declared } : { serverAddress: true };
  }

  private record(): ConnectableDatasource {
    return {
      name: 'default',
      ...(this.def.label === undefined ? {} : { label: this.def.label }),
      driver: this.def.driver,
      config: this.def.config ?? {},
      origin: 'code',
      bootCritical: true,
    };
  }

  /**
   * [#48202] Read the default database before the kernel stands: open it on a
   * connection of its own, hand the driver to `read`, and close it again.
   *
   * `undefined` where there is nothing to read: a SQLite file, which is not
   * opened (what a start reads there is on the disk), and a database that is
   * not there yet, which `init()` creates. Rejects when the database does not
   * open, and prints nothing: `init()` connects, judges and reports as always.
   *
   * It opens as a guest (`schemaMode: 'external'`), and a guest creates nothing
   * on the server.
   */
  readBeforeStart = async <T>(read: (driver: unknown) => Promise<T>): Promise<T | undefined> => {
    if (this.def.driver.startsWith('sqlite')) return undefined;
    let driver: unknown;
    let refused: unknown;
    const own = this.driverFactory();
    const connection = this.connectionService(() => ({
      registerDriver: (opened) => { driver = opened; },
      getDefaultDriverName: () => (driver as { name?: string } | undefined)?.name,
      getDriverByName: () => driver as never,
    }), {
      supports: (id) => own.supports(id),
      create: async (spec) => {
        const handle = await own.create(spec);
        const connect = handle.connect?.bind(handle);
        // The service answers a verdict in words; what the driver threw says which fault it was.
        if (connect) handle.connect = async () => { try { await connect(); } catch (error) { refused = error; throw error; } };
        return handle;
      },
    });
    try {
      const { reason } = await connection.connect(
        { ...this.record(), schemaMode: 'external', bootCritical: false },
        this.connectOptions(),
      );
      if (driver === undefined) {
        if (namesNoDatabase(refused)) return undefined;
        throw refused ?? new Error(reason ?? 'it was not connected');
      }
      return await read(driver);
    } finally {
      await connection.disconnect('default', { asDefault: true }).catch(() => undefined);
    }
  };

  /** The service that connects this `default`, into the engine `engine` answers. */
  private connectionService(
    engine: DatasourceConnectionServiceConfig['engine'],
    factory: IDatasourceDriverFactory,
    logger?: PluginContext['logger'],
  ): DatasourceConnectionService {
    // The credential slot of the datasource this `default` was declared as.
    // Same switch and same derivation as every other code datasource; the
    // provenance answer is this one name, because the resolution read it from
    // the project's own compiled declaration. The switch is read only when
    // there is such a name, so no other boot gains a reason to refuse.
    const credentialDatasource = this.credentialDatasource;
    const readsEnvCredential = credentialDatasource !== undefined && resolveDatasourceEnvCredentialsSwitch();
    return new DatasourceConnectionService({
      factory: () => factory,
      engine,
      // Structural cast: the kernel logger's `warn(msg, meta?)` satisfies the
      // service's minimal Logger shape; the nominal types come from different
      // packages.
      logger: logger as unknown as DatasourceConnectionServiceConfig['logger'],
      ...(readsEnvCredential
        ? {
            envCredentials: {
              isCodeDatasource: (name: string) => name === credentialDatasource,
              read: (variable: string) => process.env[variable],
            },
          }
        : {}),
    });
  }

  private driverFactory(): IDatasourceDriverFactory {
    return this.factory ?? createDefaultDatasourceDriverFactory({
      dev: this.dev,
      ...(this.sqliteAbsentFile ? { sqliteAbsentFile: this.sqliteAbsentFile } : {}),
    });
  }

  private connectOptions(): NonNullable<Parameters<DatasourceConnectionService['connect']>[1]> {
    return {
      asDefault: true,
      ...this.provenance(),
      ...(this.credentialDatasource !== undefined ? { credentialDatasource: this.credentialDatasource } : {}),
      context: { origin: 'code', trigger: 'declared-auto' },
    };
  }

  init = async (ctx: PluginContext) => {
    // [#21944] `default` is a code datasource of this host: it joins the
    // host's code-datasource set here, in Phase 1, before any `start()` — so
    // the datasource-admin plugin's boot restore never registers a stored row
    // over it (or opens a pool from one), and the `/meta` door refuses to edit
    // it as the admin door does. Before the connect, which may throw: whatever
    // the connect's outcome, `start()` still lists `default` as code below.
    contributeCodeDatasourceNames(ctx, ['default']);

    // [#46604] Before the connect as well: a degraded boot must not send the
    // objects to the declared datasource because the named one did not open.
    if (this.operatorNamedUrl !== undefined) recordOperatorNamedDatabase(ctx, this.operatorNamedUrl);

    const connection = this.connectionService(() => {
      try {
        return ctx.getService('data');
      } catch {
        return undefined;
      }
    }, this.driverFactory(), ctx.logger);
    this.connection = connection;

    // Throws on failure (bootCritical ⇒ fail-fast per ADR-0062 D5), aborting
    // bootstrap exactly like the engine-level guard did. The operator's escape
    // hatch is the same too, but the refusal does not offer it for `default`:
    // only a host whose other plugins read nothing from this database finishes
    // its start without it.
    const result = await connection.connect(this.record(), this.connectOptions());
    if (result.status === 'skipped-no-infra') {
      // A kernel with no data engine has nothing to connect a driver INTO —
      // not an error (metadata-only hosts exist), but worth a trace.
      ctx.logger.debug('[DefaultDatasourcePlugin] no engine — default datasource left unconnected');
      return;
    }
    ctx.logger.info('[DefaultDatasourcePlugin] default datasource ready', {
      driver: this.def.driver,
      status: result.status,
    });

    // Keep the `driver.<name>` kernel-service surface DriverPlugin used to
    // provide: `os migrate` locates the SQL driver through it
    // (`schema-migrate.ts` SQL_DRIVER_SERVICES), and serve's storage detection
    // reads it too. ObjectQLPlugin's discovery loop will see this service and
    // call registerDriver again — the engine's skip-if-present guard makes
    // that a no-op for the same driver name.
    try {
      const engine = ctx.getService<IDataEngine>('data');
      const driverName = engine?.getDefaultDriverName?.();
      const driver = driverName ? engine?.getDriverByName?.(driverName) : undefined;
      if (driver) {
        ctx.registerService(`driver.${driverName}`, driver);
      }
    } catch (e) {
      ctx.logger.debug('[DefaultDatasourcePlugin] driver.* service registration skipped', { error: e });
    }
  };

  start = async (ctx: PluginContext) => {
    // Replay through the SHARED connection service (registered by the
    // datasource-admin plugin's init — present by Phase 2 when that plugin is
    // in the stack). The asDefault guard makes this `already-registered` when
    // init() connected, and a REAL retry when the operator booted degraded via
    // OS_ALLOW_DRIVER_CONNECT_FAILURE — either way the verdict lands in the
    // retained state the admin list reads (#3827).
    // Note the default deliberately does NOT go through the host's
    // `DatasourceConnectPolicy`: the init()-time connect uses a policy-free
    // local instance (byte-for-byte with the pre-#3826 boot, where the default
    // never consulted a policy — that gate exists for OPTIONAL, typically
    // external, datasources), and on the replay below the `asDefault`
    // idempotency guard resolves before the policy gate. Only a degraded boot
    // (init failed under OS_ALLOW_DRIVER_CONNECT_FAILURE) reaches the shared
    // policy here — a denial then is worth a loud warning, not a brick: the
    // operator already chose to boot without the primary DB.
    try {
      const shared = ctx.getService<DatasourceConnectionService>('datasource-connection');
      if (typeof shared?.connect === 'function') {
        const result = await shared.connect(this.record(), this.connectOptions());
        if (result.status === 'skipped-policy') {
          ctx.logger.warn(
            `[DefaultDatasourcePlugin] the datasource connect policy denied the degraded-boot retry of the ` +
            `boot-critical 'default' datasource${result.reason ? ` (${result.reason})` : ''} — fix the host's ` +
            `DatasourceConnectPolicy; it should never gate the primary datasource.`,
          );
        }
      }
    } catch {
      // No shared service (lite kernel) — the init()-time connect stands alone.
    }

    // Metadata visibility — now, and AGAIN on `kernel:ready` because the
    // MetadataPlugin's artifact load rebuilds the registry and drops rows
    // registered before it. Idempotent: registerInMemory is last-write-wins.
    await this.registerVisibility(ctx);
    ctx.hook('kernel:ready', async () => {
      await this.registerVisibility(ctx);
    });
  };

  /**
   * `registerInMemory('datasource', …)` feeds the datasource-admin list
   * (`metadata.list('datasource')`), so Setup → Datasources shows the
   * primary DB — and, via the retained connect verdict, its REAL status
   * (#3827). Stamped `origin:'code'` → read-only in the admin UI.
   *
   * A second branch used to probe `metadata.addDatasource(…)` "for legacy
   * `getDatasources()` consumers" — typing this lookup (#4251) showed no
   * metadata service implements either method, in this repo or its history's
   * reach, so the probe never fired and the branch advertised parity it never
   * delivered. registerInMemory IS the datasource-visibility path.
   *
   * [#7561] `config` is stamped EMPTY, and deliberately so. `DatasourceSchema`
   * requires it (`config: z.record(…)`, not optional), and omitting it made
   * `/meta` re-parse this row into `_diagnostics: { valid: false, errors:
   * [{ path: 'config', code: 'invalid_type' }] }` — the second of the two error
   * shapes behind the 94/94-INVALID diagnostics baseline, alongside the
   * `fields.__search` stamp. The fix belongs at this producer, not in the
   * schema: a real datasource document genuinely needs its connection config,
   * so widening the spec would trade one honest verdict for a permanently
   * weaker one.
   *
   * Empty rather than `this.def.config` because this registration is a
   * deliberately NON-SECRET projection. The host's real config carries
   * connection credentials (`user` / `password` for postgres/mysql), and
   * `DatasourceSchema` itself refuses an inlined `password` — publishing it
   * here would put those credentials on `GET /api/v1/meta/datasources` for
   * every metadata reader. `{}` states exactly what this row has always
   * carried: the datasource EXISTS with this driver (and the host's label), and its
   * connection details are not surfaced through metadata. No information is
   * lost versus the omitted key — only the spelling changes, to the one the
   * contract accepts.
   */
  private async registerVisibility(ctx: PluginContext): Promise<void> {
    try {
      const metadata = ctx.getService<IMetadataService>('metadata');
      if (typeof metadata?.registerInMemory === 'function') {
        metadata.registerInMemory('datasource', 'default', {
          name: 'default',
          ...(this.def.label === undefined ? {} : { label: this.def.label }),
          driver: this.def.driver,
          config: {},
          origin: 'code',
        });
      }
    } catch (e) {
      ctx.logger.debug('[DefaultDatasourcePlugin] metadata service unavailable — default not listed', { error: e });
    }
  }

  /**
   * Kernel teardown (ADR-0062 D5, #3993): the default disconnects through the
   * SAME service that connected it — one teardown implementation, mirroring
   * the one connect implementation. The service resolves the driver the way
   * the default was registered (natural name via `asDefault`) and honours
   * ownership: a host-owned ADOPTED instance (`createPrebuiltDriverFactory`,
   * the cloud compositions — pools shared beyond this kernel) is never
   * closed here; only the retained verdict is cleared. Note the kernel's
   * teardown phase is `destroy()` — `stop()` exists nowhere in the Plugin
   * contract and is never called.
   *
   * Every other plugin has stopped by then: the kernel destroys this one last,
   * by its name (`teardown-order.ts` in `@objectstack/core`), so what another
   * plugin still writes in its `destroy()` lands.
   */
  destroy = async () => {
    try {
      await this.connection?.disconnect('default', { asDefault: true });
    } catch {
      // Teardown is best-effort — the kernel is going away either way, and a
      // failed disconnect must not mask the real shutdown path.
    }
  };
}
