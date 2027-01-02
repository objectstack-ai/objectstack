// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { isFederatedObject, type Plugin, type PluginContext } from '@objectstack/core';
import { isCodeArtifactBody, readLegacyOrganizationRows } from '@objectstack/metadata-core';
import { applyConversionsToStoredItem } from '@objectstack/spec';
import { registerMetadataTypeActions } from '@objectstack/spec/kernel';
import { resolveDriverId } from '@objectstack/spec/data';
import type { IDatasourceDriverFactory } from './contracts/index.js';
import {
  DatasourceAdminService,
  type DatasourceAdminServiceConfig,
  type StoredDatasource,
  type ProbeInput,
  type ProbeResult,
} from './datasource-admin-service.js';
import {
  DatasourceConnectionService,
  DEFAULT_DATASOURCE_NAME,
  TELEMETRY_DATASOURCE_NAME,
  type ConnectableDatasource,
  type ConnectionEngineLike,
} from './datasource-connection-service.js';
import { datasourceConnectivityChanged } from './datasource-connectivity-change.js';
import { objectsPlacedOn, owningManifestOf, type PlacementEngineLike } from './datasource-placed-objects.js';
import { resolveDatasourceSchemaMode } from './datasource-schema-mode.js';
import type { DatasourceConnectPolicy } from './contracts/connect-policy.js';
import type { Logger } from './logger.js';
import { connectionTestFailureOf } from './connection-test-copy.js';
import { resolveTursoUrl } from './turso-driver-config.js';
import type { IDataEngine, IObjectQLEngine } from '@objectstack/spec/contracts';
import { CONNECTOR_CREDENTIAL_SOURCE_SERVICE, declaredUserMessage, type IConnectorCredentialSource } from '@objectstack/types';
import { borrowConnectorCredential, borrowedConnectorOf } from './datasource-connector-credential.js';
import { resolveDatasourceEnvCredentialsSwitch } from './datasource-env-credential.js';
import { datasourceFileSaveGate, type DatasourceSaveGateContext } from './datasource-file-save-gate.js';
import { saveDatasourceRecord, withServedFormAt, type MetadataSaveDoorLike } from './datasource-record-save.js';

/**
 * Minimal metadata-service surface used for datasource persistence + the
 * bound-object count. Kept structural so the plugin doesn't hard-depend on the
 * concrete `MetadataManager`.
 */
interface MetadataServiceLike {
  get: (type: string, name: string) => Promise<unknown>;
  list: (type: string) => Promise<unknown[]>;
  register: (type: string, name: string, data: unknown) => Promise<void>;
  unregister: (type: string, name: string) => Promise<void>;
  listObjects?: () => Promise<unknown[]>;
  /**
   * [#6504] The plural ADR-0110 D3 verdict. Optional on this structural type
   * for the reason it is optional on `IMetadataService` itself: a service that
   * predates it cannot report the distinction, so its absence means the
   * bound-object guard behaves exactly as it did before.
   */
  listDiagnosed?: (type: string) => Promise<{ items: unknown[]; degraded: boolean; errors: string[] }>;
}

/**
 * The sys_metadata CRUD slice of the ENGINE CONTRACT this plugin consumes,
 * DERIVED from {@link IDataEngine} rather than re-declared structurally — the
 * #4251 B3 sweep pattern, extending #11493's ruling one file over. A private
 * structural re-declaration meets no compiler on the producer side, so engine
 * drift lands silently in the consumer; deriving means it lands as a build
 * error here instead.
 *
 * `Partial<…>` is load-bearing, not shorthand. This is a deliberate
 * graceful-degradation seam: a lightweight kernel can register a `'data'`
 * service with no durable CRUD, every member is then absent, and persistence
 * degrades to in-memory (pre-existing behavior). The `engine?.insert` /
 * `engine?.find` probes below are the runtime half of that same contract.
 * Making any member REQUIRED would change what a degraded boot does, so the
 * optionality is preserved exactly as the hand-written type had it.
 *
 * The re-declaration this replaces also carried `registerDriver?`,
 * `registerDatasourceDef?` and `getDriverByName?`. All three were DEAD here —
 * zero call sites in this file, and the type is file-private — the same
 * never-matched-probe shape #11493 deleted. Hot pool (de)registration is
 * actually driven through {@link ConnectionEngineLike}, which declares those
 * members and is the type the connection service is handed below; they are
 * dropped rather than moved so there is one declaration of them, not two.
 */
type DataEngineLike = Partial<
  Pick<IDataEngine, 'find' | 'insert' | 'update' | 'delete' | 'getDriverForObject'>
>;

/**
 * [#21923] The slice of the `/meta` door's post-persistence mutation event
 * (`MetadataMutationEvent` in `@objectstack/metadata-protocol`) the datasource
 * projector reads — the row's address and resulting state, read structurally:
 * this package does not depend on the protocol.
 */
interface MetadataDoorMutation {
  name?: unknown;
  state?: unknown;
}

/**
 * Durable runtime datasource records live in the `sys_metadata` table, the
 * store runtime objects use. `MetadataManager.register()` alone is in-memory
 * unless a writable `datasource:` loader is wired, which standalone `serve`
 * does not do, so the plugin restores the stored rows into the registry on
 * boot before rehydrating pools. [ADR-0070 D1] A record is WRITTEN through the
 * kernel save alone (`datasource-record-save.ts`); the helpers below read the
 * rows, and delete one. Credential cleartext is never stored — only the opaque
 * `external.credentialsRef`.
 */
const DS_META_TYPE = 'datasource';
const SYS_METADATA = 'sys_metadata';

/**
 * [#21913] The execution context every `sys_metadata` read and write below runs
 * under: the explicit system opt-in. These helpers are the platform persisting
 * its own runtime-datasource records — at boot ({@link loadDatasourceRows}), on
 * cluster convergence ({@link loadDatasourceRow}) and behind the datasource
 * admin doors, which authorize the caller before any of them runs. None of them
 * may rely on a missing principal to pass the security middleware's
 * principal-less hand-off, which ADR-0096 D5 closes.
 */
const SYSTEM_CTX = { isSystem: true } as const;

/**
 * [#22835 · ADR-0131 D6] The environment's active `datasource` rows — every
 * one, or one name's. EVERY read below of a stored datasource row goes through
 * here: the boot restore, the by-name read behind convergence and the `/meta`
 * projection, and the existence probes behind this plugin's own writes. A row
 * stored in a legacy organization's layer (its physical `organization_id`,
 * {@link readLegacyOrganizationRows}) is therefore never restored, served,
 * pooled, updated or deleted here; the boot report names it, and it stays at
 * rest. A `find` filtered here, never a `findOne`: a single row picked by the
 * store could be the legacy one while the environment's row exists.
 */
async function findEnvironmentRows(
  engine: DataEngineLike | undefined,
  name?: string,
): Promise<Array<Record<string, unknown>>> {
  if (!engine?.find) return [];
  const where = { type: DS_META_TYPE, ...(name === undefined ? {} : { name }), state: 'active' };
  const rows = await engine.find(SYS_METADATA, { where }, { context: SYSTEM_CTX });
  if (!rows || rows.length === 0) return [];
  // [ADR-0131 D7] The family declares no organization column, so the engine
  // row never carries one: a legacy organization's row is told apart by the
  // physical column, on a database the ceremony has not migrated. A read that
  // cannot answer throws — never "every row is the environment's".
  const legacy = await readLegacyOrganizationRows(engine.getDriverForObject?.(SYS_METADATA));
  return rows.filter((row) => !legacy.has(String(row.id)));
}

async function deleteDatasourceRow(engine: DataEngineLike | undefined, name: string): Promise<void> {
  if (!engine?.find) return;
  const [existing] = await findEnvironmentRows(engine, name);
  if (!existing) return;
  if (engine.delete) await engine.delete(SYS_METADATA, { where: { id: existing.id }, context: SYSTEM_CTX });
  else await engine.update?.(SYS_METADATA, { state: 'inactive' }, { where: { id: existing.id }, context: SYSTEM_CTX });
}

async function loadDatasourceRows(engine: DataEngineLike | undefined): Promise<Array<Record<string, unknown>>> {
  const out: Array<Record<string, unknown>> = [];
  for (const r of await findEnvironmentRows(engine)) {
    const raw = (r as { metadata?: unknown }).metadata;
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : (raw as Record<string, unknown>);
      // This is a stored-row rehydration seam (ADR-0087 D2 addendum, #3903):
      // rows written under a past protocol replay the FULL conversion chain —
      // e.g. a pre-#4410 sqlite record whose config still says `file:` is
      // served with the canonical `filename`, which is the only spelling the
      // driver factory reads since #4456. The direct sys_metadata read here
      // bypasses the metadata service's own converting loaders, so the pass
      // must happen locally.
      const item = applyConversionsToStoredItem(DS_META_TYPE, parsed);
      // The seam answers `undefined` for a row the chain yields no item of.
      if (item !== undefined) out.push(item);
    } catch {
      /* skip corrupt row */
    }
  }
  return out;
}

/**
 * [#13805] The SHARED read behind cluster convergence: one runtime
 * datasource's durable row, by name — the same store {@link loadDatasourceRows}
 * reads at boot, narrowed to the address a peer's signal names. `undefined`
 * when no active environment row exists (deleted, or never persisted).
 *
 * A row that exists but cannot be parsed THROWS rather than answering
 * `undefined`: "gone" is a verdict the caller evicts a live pool on, and a
 * read that did not complete must not be spent as one (the read-seam
 * invention rule). Boot skips such a row silently because it has nothing to
 * evict; convergence does.
 */
async function loadDatasourceRow(
  engine: DataEngineLike | undefined,
  name: string,
): Promise<StoredDatasource | undefined> {
  const [row] = await findEnvironmentRows(engine, name);
  const raw = (row as { metadata?: unknown } | undefined)?.metadata;
  if (raw == null) return undefined;
  let parsed: Record<string, unknown>;
  try {
    parsed = typeof raw === 'string' ? JSON.parse(raw) : (raw as Record<string, unknown>);
  } catch (err) {
    throw new Error(
      `datasource '${name}': the stored record could not be read (${err instanceof Error ? err.message : String(err)})`,
    );
  }
  // The same ADR-0087 rehydration pass `loadDatasourceRows` performs — this
  // read bypasses the metadata service's converting loaders just as that one does.
  return applyConversionsToStoredItem(DS_META_TYPE, parsed) as unknown as StoredDatasource;
}

/**
 * Host-provided secret binding. Encrypts a cleartext credential into the secret
 * store and returns an opaque `credentialsRef`; `unbind` deletes it. Wired by
 * the stack that owns the `ICryptoProvider` + `sys_secret` store. When absent,
 * the plugin fails *closed*: creating/updating a datasource *with* a secret
 * throws rather than risk persisting cleartext.
 */
export interface SecretBinder {
  bind: (input: { value: string; namespace?: string; key?: string }, hint: { name: string }) => Promise<string>;
  unbind?: (credentialsRef: string) => Promise<void>;
  /**
   * Dereference a `credentialsRef` back to cleartext for opening a live
   * connection (boot rehydration + hot pool registration). Optional: when
   * absent, pools for secret-bearing datasources are built without the
   * credential (fine for credential-less drivers like sqlite/memory).
   */
  resolve?: (credentialsRef: string) => Promise<string | undefined>;
}

export interface DatasourceAdminServicePluginOptions {
  /** Secret binding backed by the host's crypto provider + `sys_secret`. */
  secrets?: SecretBinder;
  /** Override the driver factory (defaults to the `'datasource-driver-factory'` service). */
  driverFactory?: IDatasourceDriverFactory;
  /**
   * Host-injectable connect policy consulted before opening any datasource
   * connection (ADR-0062 D5 / epic #2163 seam). Open-core default is permissive
   * (allow); a multi-tenant host binds a stricter, fail-closed policy. Shared by
   * both code-defined auto-connect and runtime-admin pool registration.
   */
  connectPolicy?: DatasourceConnectPolicy;
  /** The platform's data directory (`DatasourceConnectionServiceConfig.dataDirectory`). */
  dataDirectory?: string;
  logger?: Logger;
}

/**
 * DatasourceAdminServicePlugin — registers `IDatasourceAdminService` into the
 * kernel as the `'datasource-admin'` service (ADR-0015 Addendum).
 *
 * Bridges the decoupled {@link DatasourceAdminService} to live infrastructure:
 *  - persistence + bound-object count via the `'metadata'` service
 *    (`register`/`unregister` write through to the runtime DB loader),
 *  - connection probe + hot pool (de)registration via the
 *    `'datasource-driver-factory'` capability and the `'data'` engine,
 *  - secret encryption via a host-provided {@link SecretBinder} (fail-closed).
 *
 * Every dependency degrades gracefully: a missing driver factory turns
 * `testConnection` into a clear `{ ok: false }` and skips hot pool registration
 * (the driver is picked up at next boot); a missing secret binder makes
 * secret-bearing create/update fail loudly instead of leaking cleartext.
 */
export class DatasourceAdminServicePlugin implements Plugin {
  name = 'com.objectstack.service-datasource-admin';
  /**
   * Services init() registers on every path (ADR-0116, #4131) — lets the
   * kernel name this plugin when a consumer requires one before it inits.
   */
  providesServices = ['datasource-connection', 'datasource-admin'];
  version = '1.0.0';
  type = 'standard' as const;
  dependencies: string[] = [];
  /**
   * init() contributes the Setup-app nav entry through the `manifest`
   * service ObjectQLPlugin provides — order-if-present so the contribution
   * is deterministic (ADR-0116, #4471). Soft, not hard: without an engine
   * the plugin degrades on purpose (no nav entry, admin service still up).
   */
  optionalDependencies: string[] = ['com.objectstack.engine.objectql'];

  private service?: DatasourceAdminService;
  /**
   * [ADR-0070 D1] The names this door is saving right now through the kernel
   * save. The save's projector ({@link applyMetadataDoorWrite}) registers
   * their metadata slot and leaves their pool to this door, which opens or
   * rebuilds it around the save as before: a convergence inside the save would
   * open it first, and the door's own open would then read `already-registered`
   * for the pool its write just opened.
   */
  private readonly doorWritesInFlight = new Set<string>();
  private config?: DatasourceAdminServiceConfig;
  /** Shared "definition → live driver" path (ADR-0062 D1); also exposed as the `'datasource-connection'` service. */
  private connection?: DatasourceConnectionService;
  /** [ADR-0015 D7] The connector credential source, resolved per use — see `init()`. */
  private connectorCredentials?: () => IConnectorCredentialSource | undefined;
  /**
   * [#13805] The record each live runtime pool was last built from, by
   * datasource name. Cluster convergence reads it twice: compared against the
   * shared row it tells "unchanged" (a duplicate delivery, a label-only edit —
   * the idempotent register, no churn) from "changed" (the in-place rebuild),
   * and it rides along as `previous` so a failed rebuild restores the def the
   * old pool was serving under — exactly what the serving replica's own
   * update door does with the record it read. Written by the pool seams
   * themselves, so boot rehydration and every admin door keep it current
   * without knowing it exists; only pools THIS plugin built are ever in it.
   */
  private readonly livePoolRecords = new Map<string, StoredDatasource>();
  /**
   * The stored datasources that are switched off (`active: false`). The engine
   * refuses what is placed on one ({@link DatasourceConnectionService.markSwitchedOff});
   * without that, a package that names it as its `defaultDatasource` would be
   * served by the default database.
   */
  private readonly switchedOff = new Set<string>();
  private readonly options: DatasourceAdminServicePluginOptions;
  /** The objects a pool's connect brings to its database, set by `init()`. */
  private objectsToSync: (record: StoredDatasource) => string[] = () => [];

  constructor(options: DatasourceAdminServicePluginOptions = {}) {
    this.options = options;
  }

  async init(ctx: PluginContext): Promise<void> {
    const logger = this.options.logger;

    // Contribute the metadata-admin "Test connection" type-level action,
    // co-located with the route handler that serves it
    // (`POST /api/v1/datasources/:name/test`, see admin-routes.ts). The
    // open-source framework deliberately ships no declarative datasource
    // action, so the button is emitted by `/api/v1/meta` only when this
    // backend plugin is installed — never advertising a route the host
    // can't serve. `${ctx.recordId}` resolves to the datasource's name.
    registerMetadataTypeActions('datasource', [
      {
        name: 'test_connection',
        label: 'Test connection',
        icon: 'plug-zap',
        type: 'api',
        target: '/api/v1/datasources/${ctx.recordId}/test',
        method: 'POST',
        variant: 'secondary',
        refreshAfter: false,
        locations: ['record'],
      },
      // The #8155 migration's operator-initiated door: one datasource, one
      // click, by a human who is looking at the row. Deliberately NOT a
      // boot-time sweep — deciding a stored secret's identity with no operator
      // present and rewriting rows at boot is the destructive shape the
      // standing ruling escalates rather than permits.
      //
      // `refreshAfter: true`, unlike its sibling: this action CHANGES the row
      // (the inline credential leaves `config`, `external.credentialsRef`
      // arrives), so the record the operator is looking at is stale the moment
      // it returns — where "Test connection" only reports and leaves the row
      // untouched. The `/meta` `_diagnostics.valid:false` badge that lists the
      // rows still needing this is recomputed on that refresh, which is what
      // makes the inventory shrink visibly as an operator works through it.
      {
        name: 'migrate_credential',
        label: 'Move credential to the secret store',
        icon: 'key-round',
        type: 'api',
        target: '/api/v1/datasources/${ctx.recordId}/migrate-credential',
        method: 'POST',
        variant: 'secondary',
        refreshAfter: true,
        locations: ['record_page'],
      },
    ] as any);

    // Resolve infra services lazily, per call — `init()` may run before the
    // `data` / `metadata` plugins have registered their services (plugin start
    // order is dependency- not registration-driven), and admin requests only
    // arrive long after the full boot completes.
    const metadataOf = (): MetadataServiceLike | undefined =>
      safeGetService<MetadataServiceLike>(ctx, 'metadata');
    const engineOf = (): DataEngineLike | undefined =>
      safeGetService<DataEngineLike>(ctx, 'data');

    const factory = (): IDatasourceDriverFactory | undefined =>
      this.options.driverFactory ?? safeGetService<IDatasourceDriverFactory>(ctx, 'datasource-driver-factory');

    // [ADR-0015 D7] The automation service's connector credential source, the
    // one lender an `external.connector` datasource borrows from. Resolved
    // per use like the services above: the automation plugin registers it in
    // its own `init()`, and a host without that plugin has none — every door
    // below then refuses such a datasource and names the plugin.
    const connectorCredentials = (): IConnectorCredentialSource | undefined =>
      safeGetService<IConnectorCredentialSource>(ctx, CONNECTOR_CREDENTIAL_SOURCE_SERVICE);
    this.connectorCredentials = connectorCredentials;

    // The single "definition → live driver" path (ADR-0062 D1). Built here so
    // the admin pool registration (runtime origin) and the app-plugin
    // auto-connect (code origin) share one connect + lifecycle + policy path.
    // Registered as a kernel service so `AppPlugin.start()` can resolve it.
    this.connection = new DatasourceConnectionService({
      factory,
      engine: () => engineOf() as ConnectionEngineLike | undefined,
      secrets: { resolve: (ref) => this.options.secrets?.resolve?.(ref) ?? Promise.resolve(undefined) },
      // [#27687] The code author's credential route, read only when the host
      // opted in (`OS_DATASOURCE_ENV_CREDENTIALS=on`; the CLI host stamps that
      // default, every other composition leaves it off). A value other than
      // on/off throws here, so the boot refuses it with the sentence. Whether
      // a name is code-defined is the host's provenance set — the same answer
      // `servedOrigin` serves — read at connect, never at `init()`.
      ...(resolveDatasourceEnvCredentialsSwitch()
        ? {
            envCredentials: {
              isCodeDatasource: (name: string) => codeDatasourceNamesOf(ctx)?.has(name) === true,
              read: (variable: string) => process.env[variable],
            },
          }
        : {}),
      connectorCredentials,
      policy: this.options.connectPolicy,
      dataDirectory: this.options.dataDirectory,
      projectDatasources: () => codeDatasourceNamesOf(ctx)?.projectDatasources?.() ?? [],
      refusalLogger: this.options.logger ?? ctx.logger,
      // The platform's own packages sync their tables themselves.
      packageDefaultObjects: async (record) => {
        const { name } = record;
        const engine = safeGetService<PlacementEngineLike>(ctx, 'objectql');
        // First, which objects of the packages created at runtime it takes; they are in the list below then.
        await packagePlacementOf(engine)?.settle(undefined, { sync: false });
        return this.objectsToSync(record as StoredDatasource).filter((object) => {
          const manifest = owningManifestOf(engine, object);
          return manifest?.defaultDatasource === name && manifest.scope !== 'system';
        });
      },
      logger: this.options.logger,
    });
    ctx.registerService('datasource-connection', this.connection);

    // [ADR-0015 §4.2 · #25277] The objects bound to a datasource, read from
    // the engine's object registry (the `objectql` service's `registry`), the
    // registry the metadata save door writes through to: an object saved
    // through `PUT /api/v1/meta/object/:name` or imported from a remote table
    // is in it the moment it is saved, and boot restores the stored rows into
    // it. ⛔ Not the metadata service's `listObjects()`, which holds a copy of
    // this registry taken once at boot and never sees a runtime save. A host
    // with no engine registry serves no objects, so none can be bound.
    //
    // Resolved where it is used, never at `init()` (AGENTS.md, "Startup
    // registry reads"). Its reader is the judgement of a datasource write
    // (`listObjectsBoundTo`).
    const objectsBoundTo = (datasource: string): Array<{ name: unknown; external: unknown }> => {
      const registry = safeGetService<Partial<Pick<IObjectQLEngine, 'registry'>>>(ctx, 'objectql')?.registry;
      if (typeof registry?.getAllObjects !== 'function') return [];
      return (registry.getAllObjects() as Array<{ name?: unknown; datasource?: unknown; external?: unknown }>)
        .filter((o) => o?.datasource === datasource)
        .map((o) => ({ name: o.name, external: o.external }));
    };

    // [#27701 · #27750] The objects a pool's connect syncs: the ones bound to
    // a MANAGED datasource, so they get their tables on the database the pool
    // opens. ⛔ A datasource whose schema ObjectStack does not own (`external`,
    // `validate-only`) never gets DDL: of the objects bound to it only the
    // federated ones are passed, whose sync writes nothing and tells the new
    // driver which remote table each reads. The engine's own boot pass does that
    // at `kernel:ready` alone, before a pool that opens later exists, and
    // without it every read of them asks for a table named after the object.
    // The mode is read the way the driver factory reads it, so the gate and the
    // driver agree on what it is. One helper for every pool door.
    //
    // The engine says where an object is routed: a mapping rule and a package's
    // `defaultDatasource` bind as `object.datasource` does, and the sync that ran
    // when such an object registered skipped it if this pool was not open yet.
    const objectsToSync = (record: StoredDatasource): string[] => {
      const managed = (resolveDatasourceSchemaMode({ ...record, config: record.config ?? {} }) ?? 'managed') === 'managed';
      const engine = safeGetService<Partial<Pick<IObjectQLEngine, 'registry' | 'resolveEffectiveDatasource'>>>(ctx, 'objectql');
      const objects = (engine?.registry?.getAllObjects?.() ?? []) as Array<{ name?: unknown; datasource?: unknown; external?: unknown }>;
      return objects.flatMap((o) => (
        typeof o?.name === 'string'
        && (o.datasource === record.name || engine?.resolveEffectiveDatasource?.(o.name) === record.name)
        && (managed || isFederatedObject(o))
          ? [o.name]
          : []
      ));
    };
    this.objectsToSync = objectsToSync;

    // The objects a delete of `datasource` would cut off from their rows: the
    // ones the metadata listing binds to it by name, and the ones the engine has
    // there, which a mapping rule or a package's `defaultDatasource` may have
    // placed (`datasource-placed-objects.ts`).
    const boundTo = async (datasource: string): Promise<Array<{ name?: unknown; defaultOf?: string }>> => {
      const metadata = metadataOf();
      const objects = ((await metadata?.listObjects?.()) ??
        (await metadata?.list('object')) ??
        []) as Array<{ name?: unknown; datasource?: string }>;
      const named = objects.filter((o) => o?.datasource === datasource).map(({ name }) => ({ name }));
      const names = new Set(named.map((o) => o.name));
      return [
        ...named,
        ...objectsPlacedOn(safeGetService<PlacementEngineLike>(ctx, 'objectql'), datasource)
          .filter(({ name }) => !names.has(name)),
      ];
    };

    const config: DatasourceAdminServiceConfig = {
      probe: (input) => this.probe(factory(), input),

      fileRefusal: (ds) => this.connection?.fileRefusal(ds),

      // [ADR-0015 D7] The borrow the connect path makes, asked at save: a
      // handle is lent or refused, and a lent one is dropped unused.
      connectorRefusal: async (connector) => {
        const borrow = await borrowConnectorCredential(connectorCredentials(), connector);
        return borrow.ok ? undefined : borrow.reason;
      },

      // [#21923] Every record this door serves carries the origin its
      // PROVENANCE gives — `servedOrigin` — whatever the record says.
      listDatasourceRecords: async () => {
        const rows = ((await metadataOf()?.list('datasource')) ?? []) as StoredDatasource[];
        return rows.map((r) => ({ ...r, origin: servedOrigin(ctx, r.name) }));
      },

      getDatasourceRecord: async (name) => {
        const row = (await metadataOf()?.get('datasource', name)) as StoredDatasource | undefined;
        return row ? { ...row, origin: servedOrigin(ctx, name) } : undefined;
      },

      // [ADR-0070 D1, ruling record 7408558495] One write, through the kernel
      // save (`saveDatasourceRecord`): never a row written here directly. The
      // save runs the datasource mutation projector
      // ({@link applyMetadataDoorWrite}), which registers the stored row; while
      // this write is in flight it leaves the pool to this door
      // (`doorWritesInFlight`), which settles it around the save as before, so
      // the door's own pool verdict is the one recorded (`connected` for a
      // create, pinned in `datasource-create-packageless-39398.test.ts`). The
      // slot is registered here too, as before, for a save that ran no
      // projector.
      putDatasourceRecord: async (record, write) => {
        const metadata = metadataOf();
        if (!metadata?.register) {
          throw new Error('Metadata service is unavailable; cannot persist datasource.');
        }
        this.doorWritesInFlight.add(record.name);
        let saved: Awaited<ReturnType<typeof saveDatasourceRecord>>;
        try {
          saved = await saveDatasourceRecord({
            protocol: safeGetService<Partial<MetadataSaveDoorLike>>(ctx, 'protocol'),
            storedPackageOf: async (name) => {
              const [row] = await findEnvironmentRows(engineOf(), name);
              const packageId = (row as { package_id?: unknown } | undefined)?.package_id;
              return typeof packageId === 'string' && packageId !== '' ? packageId : undefined;
            },
            record,
            write,
          });
        } finally {
          this.doorWritesInFlight.delete(record.name);
        }
        // The slot holds what the row holds. At each position the save
        // dropped (a withheld credential it did not carry forward, which on a
        // driver change is every credential position of the old driver), the
        // value in hand is replaced by the record's served form: no key where
        // the read withholds the slot, the stripped URL where the read rewrites
        // it in place. `withServedFormAt` replaces as well as removes.
        await metadata.register('datasource', record.name, withServedFormAt(record, saved.droppedWithheldKeys));
        this.noteSwitch(record);
        return saved;
      },

      deleteDatasourceRecord: async (name) => {
        const metadata = metadataOf();
        if (!metadata?.unregister) {
          throw new Error('Metadata service is unavailable; cannot remove datasource.');
        }
        await metadata.unregister('datasource', name);
        await deleteDatasourceRow(engineOf(), name);
        this.switchedOff.delete(name);
      },

      writeSecret: async (input, hint) => {
        const binder = this.options.secrets;
        if (!binder?.bind) {
          throw new Error(
            'No secret store configured: refusing to persist a datasource credential in cleartext. ' +
              'Wire a SecretBinder (CryptoProvider + sys_secret) into DatasourceAdminServicePlugin.',
          );
        }
        return binder.bind(input, hint);
      },

      removeSecret: async (ref) => {
        await this.options.secrets?.unbind?.(ref);
      },

      // The secret store's READ side, wired only when the host's binder has one
      // — `migrateCredential` refuses rather than writing a reference it cannot
      // verify (#8155). Same `resolve` the connect path uses, so the read-back
      // proves exactly what the next connect will do.
      ...(this.options.secrets?.resolve
        ? { readSecret: (ref: string) => this.options.secrets!.resolve!(ref) }
        : {}),

      countBoundObjects: async (datasource) => (await boundTo(datasource)).length,

      // [#6504] The same count with the completeness verdict attached — see
      // `DatasourceAdminService.removeDatasource` for why this one guard is
      // worth the extra read while the neighbouring listing above is not.
      //
      // The composition is PR #7721's, deliberately: the items come from the
      // resolver that already answers this question (`listObjects()`, falling
      // back to `list('object')`), and only the verdict — "could that answer be
      // trusted as complete?" — is asked of `listDiagnosed('object')`, the
      // member declared to answer it. Re-resolving the objects THROUGH
      // `listDiagnosed` instead would quietly assume `listObjects()` and
      // `list('object')` are the same read; `IMetadataService` declares no such
      // equivalence, and presuming one at a consumer is the private dialect
      // Prime Directive #12 forbids. On the implementation that ships they are
      // the same read and share one cache entry and one single-flight slot, so
      // the probe costs nothing; on a host where they differ the verdict
      // describes the loader set, which can only WITHHOLD a completeness claim,
      // never manufacture one.
      countBoundObjectsDiagnosed: async (datasource, leaving) => {
        const metadata = metadataOf();
        // [#30444] The names ride on the same filtered listing as the count,
        // so a refusal's message and its `details` describe one read.
        const registry = safeGetService<PlacementEngineLike>(ctx, 'objectql')?.registry;
        const bound = (await boundTo(datasource)).filter(({ name }) =>
          !leaving?.includes(registry?.getObjectOwner?.(String(name))?.packageId ?? ''));
        const count = bound.length;
        const names = bound
          .map((o) => o.name)
          .filter((n): n is string => typeof n === 'string')
          .sort();
        const packages = [...new Set(bound.flatMap((o) => o.defaultOf ?? []))].sort();
        const defaultOf = packages.length > 0 ? { defaultOf: packages } : {};
        if (typeof metadata?.listDiagnosed !== 'function') {
          return { count, degraded: false, errors: [], objects: names, ...defaultOf };
        }
        const diagnosed = await metadata.listDiagnosed('object');
        return {
          count,
          degraded: diagnosed?.degraded === true,
          errors: Array.isArray(diagnosed?.errors) ? diagnosed.errors : [],
          objects: names,
          ...defaultOf,
        };
      },

      // [ADR-0015 §4.2 · #25277] The objects a datasource write is judged
      // against, read from the engine's object registry (`objectsBoundTo`
      // above says why that registry, and why per call).
      listObjectsBoundTo: async (datasource) => objectsBoundTo(datasource),

      // Hot pool (de)registration converges on the shared
      // DatasourceConnectionService (ADR-0062 D1) — one connect path for code-
      // and runtime-origin datasources. `connect()` builds the driver via the
      // factory, dereferences `external.credentialsRef` through the SecretBinder,
      // opens the connection, and registers the live driver + datasource def.
      // Runtime-admin connects always degrade-with-warning on failure (never
      // fail-fast), preserving the pre-ADR-0062 admin behavior.
      //
      // [#27701] The connect carries the objects already bound to a MANAGED
      // datasource, so its sync loop gives them their tables, as boot's
      // `connectDeclared` does for a declared datasource. Boot's schema sync
      // ran before this driver existed and skipped them; without this a code
      // object bound to a Setup-created datasource had no table, on create and
      // after every restart, and every read of it was a 500. The gate is
      // `objectsToSync`'s: never DDL for an unmanaged datasource.
      registerPool: async (record) => {
        this.livePoolRecords.set(record.name, record);
        await this.connection?.connect(record, {
          objects: objectsToSync(record),
          context: { origin: record.origin ?? 'runtime', trigger: 'runtime-admin' },
        });
      },

      unregisterPool: async (name) => {
        this.livePoolRecords.delete(name);
        await this.connection?.disconnect(name, { switchedOff: this.switchedOff.has(name) });
      },

      // [#13804] The update path's in-place rebuild: evict the pool built from
      // the OLD record, rebuild from the NEW one through the same shared
      // connect path, and on failure restore the old pool (never pool-less).
      // `previous` rides along because the engine's eviction door removes the
      // datasource def with the driver, and the keep-old-pool path must put
      // back the def the old pool was serving under.
      //
      // [#27750] The rebuild carries the objects bound to the NEW record, the
      // way `registerPool` does on create: a changed `config` can open a new,
      // empty database, and without them the bound objects had no table there.
      //
      // [#29879] It reports whether the previous pool was kept, which the
      // update door reads to store none of a configuration that never came
      // into force. The reading is the state the rebuild left: the new
      // configuration is not available, yet a driver still answers the name —
      // `reconnect` put the previous pool back, the only driver a failed
      // rebuild leaves registered. The pool record follows the pool, so a
      // later cluster convergence compares the shared row against the
      // configuration actually serving.
      reregisterPool: async (previous, next) => {
        const connection = this.connection;
        if (!connection) return { previousPoolKept: false };
        this.livePoolRecords.set(next.name, next);
        let failure: { error: unknown } | undefined;
        try {
          await connection.reconnect(next, {
            objects: objectsToSync(next),
            previous,
            context: { origin: next.origin ?? 'runtime', trigger: 'runtime-admin' },
          });
        } catch (error) {
          failure = { error };
        }
        const engine = engineOf() as ConnectionEngineLike | undefined;
        const previousPoolKept =
          connection.getConnectionState(next.name)?.availability !== 'available'
          && engine?.getDriverByName?.(next.name) !== undefined;
        if (!previousPoolKept) {
          if (failure) throw failure.error;
          return { previousPoolKept };
        }
        this.livePoolRecords.set(next.name, previous);
        if (failure) logger?.warn(`reregisterPool('${next.name}') failed`, failure.error);
        return { previousPoolKept };
      },

      // [#13805] The receive half of the datasource cluster bridge — see
      // `convergePool` below for the decision table. The engine is resolved
      // per call for the same reason every other seam here resolves lazily.
      convergePool: (name) => this.convergePool(ctx, name, engineOf),
      // The resync's address list: the SHARED store's rows (the read
      // `convergePool` makes), plus the pools this replica built and the
      // datasources it refuses as switched off — one whose row was deleted
      // during an outage has no row left to name it.
      listConvergeNames: async () => {
        const names = new Set<string>([...this.livePoolRecords.keys(), ...this.switchedOff]);
        for (const row of await findEnvironmentRows(engineOf())) {
          const name = (row as { name?: unknown }).name;
          if (typeof name === 'string' && name.length > 0) names.add(name);
        }
        return [...names];
      },

      // The admin list's `status` reads the connection service's retained
      // verdicts (framework#3827). Resolved lazily per call: the service exists
      // by the end of this init(), but the verdicts only appear once boot
      // auto-connect (AppPlugin.start) and any runtime pool writes have run.
      connectionStates: () => this.connection?.listReportedStates() ?? [],

      logger,
    };

    this.config = config;
    this.service = new DatasourceAdminService(config);
    ctx.registerService('datasource-admin', this.service);

    // Setup-app nav (ADR-0029 D7): datasources are a *capability* this plugin
    // owns, so it contributes its own entry into the `group_integrations_dev` slot
    // (core setup-nav must not fill capability-owned slots). datasource is a
    // metadata type, so the entry opens the generic metadata-admin engine route
    // rather than a bespoke page or an object view.
    try {
      const manifest = ctx.getService<{ register(m: any): void }>('manifest');
      if (manifest && typeof manifest.register === 'function') {
        manifest.register({
          id: 'com.objectstack.service-datasource.nav',
          namespace: 'sys',
          version: this.version,
          type: 'plugin',
          scope: 'system',
          name: 'Datasource Navigation',
          description: 'Contributes the Datasources entry to the Setup app Integrations & Developer group.',
          navigationContributions: [
            {
              // [#39058] Named directly (epic #39050 ruling D1; the retired
              // `group_integrations` reaches the group only through
              // `renamedFrom`, which warns). 105: first after platform-objects'
              // API Keys, OAuth Applications and Calendar Subscriptions (100).
              app: 'setup',
              group: 'group_integrations_dev',
              priority: 105,
              items: [
                {
                  id: 'nav_datasources',
                  type: 'url',
                  label: 'Datasources',
                  url: '/apps/setup/metadata/datasource',
                  icon: 'database',
                  requiredPermissions: ['manage_platform_settings'],
                },
              ],
            },
          ],
        });
      }
    } catch (err) {
      this.options.logger?.warn?.('datasource nav contribution skipped', err);
    }
  }

  async start(ctx: PluginContext): Promise<void> {
    // Restore UI-created (runtime) datasources from the durable sys_metadata
    // store back into the in-memory registry, THEN rebuild their live pools.
    // `register()` is in-memory only in standalone serve (no writable
    // `datasource:` loader), so without this a node restart drops every
    // UI-created datasource. Code-defined datasources come from the artifact,
    // and a stored row under one of their names is skipped, never registered
    // over it (#21922, see restoreRuntimeDatasources).
    await this.restoreRuntimeDatasources(ctx);
    await this.rehydratePools(ctx);
    // Once every stored package is back and every connect has begun: the packages
    // created at runtime whose datasource is connected already, or will not be.
    const placement = packagePlacementOf(safeGetService<PlacementEngineLike>(ctx, 'objectql'));
    if (placement) ctx.hook('kernel:ready', () => placement.settle());
    this.judgeMetadataDoorWrites(ctx);
    this.projectMetadataDoorWrites(ctx);
    this.guardPackageUninstall(ctx);
    if (this.service) await ctx.trigger('datasource-admin:ready', this.service);
  }

  /**
   * The file a datasource names, asked of a save through the `/meta` door as
   * this door asks it of its own (`datasource-file-save-gate.ts`). Boot reads
   * no gate: a row already stored is restored and listed whatever it names.
   */
  private judgeMetadataDoorWrites(ctx: PluginContext): void {
    safeGetService<{
      registerAuthoringGate?(type: string, gate: (evt: DatasourceSaveGateContext) => Promise<void>): void;
    }>(ctx, 'protocol')?.registerAuthoringGate?.(DS_META_TYPE, datasourceFileSaveGate({
      fileRefusal: (ds) => this.connection?.fileRefusal(ds),
      storedDatasource: (name) => loadDatasourceRow(safeGetService<DataEngineLike>(ctx, 'data'), name),
    }));
  }

  /**
   * [#21923] Make a datasource the `/meta` door writes reach THIS door in the
   * same boot, as a restart would make it: the door's save, publish, revert,
   * rollback and delete persist to `sys_metadata` (and the SchemaRegistry)
   * but never touch the MetadataService slot this door lists, so a datasource
   * saved there was missing here until the next boot restore registered it.
   *
   * The seam is the protocol's awaited per-type mutation projector (ADR-0094),
   * not its fire-and-forget `onMetadataMutation` listener: the projection runs
   * inside the write, so the `/meta` answer is returned only once this door
   * lists the datasource, and a projection that fails is reported on that
   * answer (`projectionApplied`) as well as logged by the protocol.
   *
   * Resolved at `start()`, once every plugin has inited. No protocol, no
   * metadata door: nothing writes a datasource this plugin does not already
   * see.
   */
  private projectMetadataDoorWrites(ctx: PluginContext): void {
    const protocol = safeGetService<{
      registerMutationProjector?(type: string, projector: (evt: MetadataDoorMutation) => Promise<void>): void;
    }>(ctx, 'protocol');
    if (typeof protocol?.registerMutationProjector !== 'function') return;
    protocol.registerMutationProjector(DS_META_TYPE, (evt) => this.applyMetadataDoorWrite(ctx, evt));
  }

  /**
   * [#48030, #48048] An uninstall removes the datasources its package stored or
   * declares in code, and the objects of other packages on them lose their
   * database. So every uninstall door asks the guard of this plugin's own delete
   * (`removalRefusal`) before it removes anything.
   *
   * Every uninstall is asked, so a read that fails here answers `503
   * SERVICE_UNAVAILABLE` for a package without a datasource too: the answer the
   * uninstall gives when its own read of the store fails. A read that an app
   * hook refused in its own words (`userMessage`) keeps its refusal.
   */
  private guardPackageUninstall(ctx: PluginContext): void {
    const protocol = safeGetService<{
      registerUninstallGuard?(
        name: string,
        guard: (args: { packageId: string; leaving?: readonly string[] }) => Promise<{ code: string; status: number; message: string } | undefined>,
      ): void;
    }>(ctx, 'protocol');
    if (typeof protocol?.registerUninstallGuard !== 'function') return;
    const judge = async ({ packageId, leaving = [packageId] }: { packageId: string; leaving?: readonly string[] }) => {
      const rows = await findEnvironmentRows(safeGetService<DataEngineLike>(ctx, 'data'));
      const declared = ((await safeGetService<MetadataServiceLike>(ctx, 'metadata')?.list('datasource')) ?? []) as
        Array<{ name?: unknown; _packageId?: unknown }>;
      const names = new Set([
        ...rows.filter((row) => row.package_id === packageId),
        ...declared.filter((item) => item._packageId === packageId),
      ].map(({ name }) => name));
      for (const name of names) {
        if (typeof name !== 'string') continue;
        // A stored row that stays still defines the name.
        if (rows.some((row) => row.name === name && !leaving.includes(String(row.package_id)))) continue;
        const refusal = await this.service?.removalRefusal(name, leaving);
        if (!refusal) continue;
        const { objects } = (refusal as { details?: { objects?: string[] } }).details ?? {};
        return {
          code: refusal.code,
          status: refusal.status,
          message: `Package '${packageId}' cannot be uninstalled, because its datasource '${name}' goes with it. ${refusal.message}`
            + (objects?.length ? ` The objects: ${this.ownedNames(ctx, objects)}.` : ''),
        };
      }
      return undefined;
    };
    protocol.registerUninstallGuard('service-datasource.held-datasources', async (args) => {
      try {
        return await judge(args);
      } catch (cause) {
        if (declaredUserMessage(cause) !== undefined) throw cause;
        throw Object.assign(
          new Error(`Package '${args.packageId}' cannot be uninstalled now: it could not be read which datasources go with it and `
            + 'which objects are on them. Nothing was removed. Retry once the metadata database is reachable.'),
          { code: 'SERVICE_UNAVAILABLE', status: 503, cause },
        );
      }
    });
  }

  /** `'account' of package 'com.example.crm'` for each, the first ten. */
  private ownedNames(ctx: PluginContext, objects: readonly string[]): string {
    const registry = safeGetService<PlacementEngineLike>(ctx, 'objectql')?.registry;
    const shown = objects.slice(0, 10).map((object) => {
      const owner = registry?.getObjectOwner?.(object)?.packageId;
      return owner === undefined ? `'${object}'` : `'${object}' of package '${owner}'`;
    });
    return shown.join(', ') + (objects.length > 10 ? ` and ${objects.length - 10} more` : '');
  }

  /**
   * [#21923] One `/meta` door write of a datasource, applied to this door's
   * two derived states — boot's {@link restoreRuntimeDatasources} and
   * {@link rehydratePools}, narrowed to one name and re-run on demand:
   *
   *  - the MetadataService slot follows the durable row: registered from it
   *    when an active row exists, unregistered when none does (a delete);
   *  - the live pool converges on the same row through
   *    {@link convergePool}, so a saved datasource gets the pool an admin
   *    create gets, an edit rebuilds it, and a delete evicts it.
   *
   * Read from `sys_metadata`, the single source of truth, never from the
   * event (a delete carries no body). A `draft` save leaves the active row as
   * it was, so it changes nothing here. ⛔ A name the host defines in code is
   * never registered, unregistered or pooled from a stored row — code wins on
   * a collision, as at the boot restore; the `/meta` door's `DELETE` of such a
   * row is the repair, and must leave the code definition served.
   */
  private async applyMetadataDoorWrite(ctx: PluginContext, evt: MetadataDoorMutation): Promise<void> {
    if (evt?.state === 'draft' || typeof evt?.name !== 'string' || evt.name === '') return;
    const name = evt.name;
    if (servedOrigin(ctx, name) === 'code') return;
    const engineOf = (): DataEngineLike | undefined => safeGetService<DataEngineLike>(ctx, 'data');
    const metadata = safeGetService<MetadataServiceLike>(ctx, 'metadata');
    if (metadata?.register && metadata.unregister) {
      const row = await loadDatasourceRow(engineOf(), name);
      if (row) await metadata.register(DS_META_TYPE, name, row);
      else await metadata.unregister(DS_META_TYPE, name);
    }
    // [ADR-0070 D1] This door's own write: the door settles the pool itself,
    // around the save (an update rebuilds BEFORE it stores, #29879).
    if (this.doorWritesInFlight.has(name)) return;
    await this.convergePool(ctx, name, engineOf);
  }

  /**
   * Reload persisted runtime datasource rows (sys_metadata) into the registry.
   *
   * [#21922] **Code wins on collision** — the invariant this service states in
   * its own header ("A runtime datasource never shadows a code one"). A stored
   * row whose name the host registers from code is NOT registered over the
   * code definition: `register` is last-write-wins on the MetadataService
   * slot, so registering it would make both doors serve the row, let the admin
   * door edit a code-defined datasource (the row's `origin` is whatever its
   * writer said), and hand {@link rehydratePools} a "runtime" record to open a
   * live pool from under the code datasource's name.
   *
   * "Code" is read from the host's code-datasource set — the kernel service
   * {@link CODE_DATASOURCE_NAMES_SERVICE}, which the runtime fills from code in
   * Phase 1, before this `start()` runs. ⛔ Never from the stored row's own
   * `origin` (its writer set it freely) nor from the MetadataService slot
   * (whether a code registration reached it yet depends on composition order).
   *
   * The skipped row is KEPT, and named in a warning: it is the residue an
   * earlier runtime write left, and the `/meta` door's `DELETE` removes it as
   * repair. A host that composes no code-datasource producer registers no set,
   * and then nothing is code — every stored row restores as it always has.
   */
  private async restoreRuntimeDatasources(ctx: PluginContext): Promise<void> {
    const engine = safeGetService<DataEngineLike>(ctx, 'data');
    const metadata = safeGetService<MetadataServiceLike>(ctx, 'metadata');
    if (!engine?.find || !metadata?.register) return;
    let rows: Array<Record<string, unknown>>;
    try {
      rows = await loadDatasourceRows(engine);
    } catch (err) {
      this.options.logger?.warn?.('datasource restore: reading sys_metadata failed', err);
      return;
    }
    const codeNames = codeDatasourceNamesOf(ctx);
    let restored = 0;
    for (const rec of rows) {
      const name = (rec as { name?: string }).name;
      if (!name) continue;
      if (codeNames?.has(name)) {
        // Loud whatever the host passed as `options.logger` — `os serve`
        // passes none, and a collision nobody sees is a shadow nobody repairs.
        (this.options.logger ?? ctx.logger).warn(
          `datasource restore: sys_metadata holds a stored row for '${name}', a datasource this host ` +
            `defines in code. The row was NOT restored over the code definition (code wins on a name ` +
            `collision) and is kept. Remove it with DELETE /api/v1/meta/datasource/${name} once nothing ` +
            `needs it; edit the code definition to change the datasource.`,
        );
        continue;
      }
      try {
        await metadata.register('datasource', name, rec);
        restored += 1;
      } catch (err) {
        this.options.logger?.warn?.(`datasource restore: register '${name}' failed`, err);
      }
    }
    if (restored > 0) this.options.logger?.info?.(`datasource: restored ${restored} runtime record(s) from sys_metadata`);
  }

  /**
   * Boot-time rehydration: list persisted runtime datasources and re-register
   * each one's connection pool (driver build → connect → registerDriver),
   * decrypting its `sys_secret` credential on the way. Code-defined datasources
   * are owned by the host stack's own boot path and skipped here. Entirely
   * best-effort: a missing factory/engine, an unpersisted dev store (nothing
   * to rehydrate), or a single failing pool never blocks boot.
   *
   * Only a datasource that holds the app's own data ({@link appDataDatasources})
   * is awaited here, inside this plugin's start limit. Every other one is an
   * outside database, which must not decide whether the server starts: its
   * connect begins here and nothing waits for it ({@link connectOutside}).
   */
  private async rehydratePools(ctx: PluginContext): Promise<void> {
    const cfg = this.config;
    if (!cfg?.registerPool || !cfg.listDatasourceRecords) return;

    let records: StoredDatasource[];
    try {
      records = await cfg.listDatasourceRecords();
    } catch (err) {
      this.options.logger?.warn?.('datasource rehydrate: listing records failed', err);
      return;
    }

    for (const record of records) if (record.origin === 'runtime') this.noteSwitch(record);
    const runtime = records.filter((r) => r.origin === 'runtime' && (r.active ?? true));
    if (runtime.length === 0) return;

    const appData = appDataDatasources(ctx);
    const own = runtime.filter((r) => appData.has(r.name));
    this.connectOutside(runtime.filter((r) => !appData.has(r.name)));

    let registered = 0;
    for (const record of own) {
      try {
        await cfg.registerPool(record);
        registered++;
      } catch (err) {
        this.options.logger?.warn?.(`datasource rehydrate: pool '${record.name}' failed`, err);
      }
    }
    this.options.logger?.info?.(
      `Rehydrated ${registered}/${own.length} runtime datasource pool(s) on boot; `
        + `${runtime.length - own.length} more connect beside the start`,
    );
  }

  /**
   * Keep {@link switchedOff} on what the stored record says. One that is off and
   * has no pool of ours is marked at the engine here; the pool of one that has
   * is closed next, and that step marks it.
   */
  private noteSwitch(record: StoredDatasource): void {
    if (record.active !== false) {
      this.switchedOff.delete(record.name);
      return;
    }
    this.switchedOff.add(record.name);
    if (!this.livePoolRecords.has(record.name)) this.connection?.markSwitchedOff(record.name);
  }

  /**
   * Begin connecting the outside datasources, never awaited by the boot. One
   * whose database answers is there, as a rule, by `kernel:ready`, for the passes that
   * read every object's rows then; one that does not answer holds up nobody.
   * Until its connect has a verdict it refuses a request as a failed datasource
   * does, and an edit, a delete or a peer's write takes the name over.
   */
  private connectOutside(records: StoredDatasource[]): void {
    const connection = this.connection;
    if (!connection || records.length === 0) return;
    for (const record of records) this.livePoolRecords.set(record.name, record);
    const objectsToSync = this.objectsToSync;
    void connection.connectInBackground(records, (record) => ({
      // Read once the driver is registered: a package that registered meanwhile is in it.
      get objects() { return objectsToSync(record as StoredDatasource); },
      context: { origin: 'runtime', trigger: 'runtime-admin' },
    }));
  }

  /**
   * [#13805] Converge this replica's live pool for `name` from the SHARED
   * record — the receive half of the datasource cluster bridge, run after a
   * PEER's create, update or delete. It is boot's `restoreRuntimeDatasources`
   * + `rehydratePools` reading, narrowed to one address and re-run on demand,
   * against the durable `sys_metadata` row rather than this replica's
   * metadata registry (which, on the host-config boot, is per-replica state
   * with no cluster seam — the read a peer must not converge from):
   *
   *  - **no active runtime row** (deleted, disabled, a name this plugin
   *    never pooled, or — [#21923] — a name the host defines in code, read
   *    from the code-datasource set and never from the row's own `origin`)
   *    → evict the pool THIS plugin built, if any — through `unregisterPool`
   *    → `disconnect`, the #13578 eviction door. A name it never pooled is
   *    left alone, so a stray signal can never reach a code-defined pool the
   *    host stack owns, nor open one from a stored row under a code name.
   *    Every other row is runtime by provenance, and is pooled as one
   *    whatever its body says — a `/meta` save carries no `origin`.
   *  - **a row this replica has no pool for** → build it (the create case, and
   *    re-enabling after `active: false`).
   *  - **a row whose connectivity-bearing fields differ from what the live
   *    pool was built from** → rebuild in place, keeping the old pool on
   *    failure — `reregisterPool`, the same primitive and the same
   *    `datasourceConnectivityChanged` reading the serving replica's
   *    `updateDatasource` applies.
   *  - **a row that matches** → the idempotent register, a no-op while a
   *    driver holds the name (a duplicate delivery, a label-only edit) and a
   *    retry of a pool that failed to build (the serving replica's no-op-edit
   *    behaviour).
   *
   * ⛔ Deliberately does NOT write the metadata service's per-replica
   * registry: which seam keeps `/api/v1/meta/datasource` coherent across
   * replicas is a separate sink and a separate open measurement (#13609).
   * This method converges the DRIVER registry only.
   */
  private async convergePool(
    ctx: PluginContext,
    name: string,
    engineOf: () => DataEngineLike | undefined,
  ): Promise<void> {
    const cfg = this.config;
    if (!cfg?.registerPool || !cfg.unregisterPool) return;

    const stored = servedOrigin(ctx, name) === 'code' ? undefined : await loadDatasourceRow(engineOf(), name);
    const row: StoredDatasource | undefined = stored ? { ...stored, origin: 'runtime' } : undefined;
    const live = this.livePoolRecords.get(name);

    // Gone with no pool of ours, but switched off until now: its mark goes too.
    const unmark = !row && this.switchedOff.delete(name);
    if (row) this.noteSwitch(row);
    if (!row || row.active === false) {
      if (live || unmark) await cfg.unregisterPool(name);
      return;
    }
    if (!live) {
      await cfg.registerPool(row);
      return;
    }
    if (datasourceConnectivityChanged(live, row)) {
      // `reregisterPool` is always wired by this plugin; the fallback is the
      // pre-#13804 idempotent register the admin service itself falls back to.
      if (cfg.reregisterPool) await cfg.reregisterPool(live, row);
      else await cfg.registerPool(row);
      return;
    }
    await cfg.registerPool(row);
  }

  async destroy(): Promise<void> {
    // Kernel teardown (ADR-0062 D5, #3993): close exactly the pools the shared
    // connection service opened — `'connected'` states only. `already-registered`
    // drivers belong to someone else, and host-owned adopted instances are never
    // closed (both filters live in the service). Until this hook, a declared or
    // runtime-created datasource's pool was simply abandoned on graceful shutdown.
    try {
      await this.connection?.disconnectAll();
    } catch {
      // Best-effort: teardown must never mask the shutdown path.
    }
    this.service = undefined;
  }

  // --- internals -----------------------------------------------------------

  /** Probe a connection via the driver factory: build → connect → ping → close. */
  private async probe(
    factory: IDatasourceDriverFactory | undefined,
    input: ProbeInput,
  ): Promise<ProbeResult> {
    if (!factory) {
      return { ok: false, error: 'No driver factory is registered to test connections.' };
    }
    if (!factory.supports(input.driver)) {
      return { ok: false, error: `No driver factory supports driver '${input.driver}'.` };
    }
    // [#27512] A probe persists nothing, so it may create nothing either.
    // Judged before the factory builds anything: every file-backed driver
    // opens its database the way a writing boot does and creates the file.
    const fileRefusal = this.connection?.fileRefusal(input) ?? await absentDatabaseFileRefusal(input);
    if (fileRefusal) return { ok: false, error: fileRefusal };

    // [ADR-0015 D7] A draft that borrows a connector instance's credential is
    // probed with it, exactly as it would connect.
    const connector = borrowedConnectorOf(input.external);
    let credential: Awaited<ReturnType<typeof borrowConnectorCredential>> | undefined;
    if (connector !== undefined) {
      credential = await borrowConnectorCredential(this.connectorCredentials?.(), connector);
      if (!credential.ok) return { ok: false, error: credential.reason };
    }

    let driver: any;
    try {
      driver = await factory.create({
        driver: input.driver,
        config: input.config,
        secret: input.secret,
        external: input.external,
        // [#46606] The server half of the rule above. Whatever the draft says,
        // a probe is a guest: built as `managed`, the SQL driver creates a
        // PostgreSQL or MySQL database that is not there and the test is green.
        schemaMode: 'external',
        // [#28633] The draft's TLS block, as the saved datasource's connect
        // hands it over (`toSpec`): a probe without it tested a plain-text
        // connection to a server the save would reach over TLS.
        ...(input.ssl !== undefined ? { ssl: input.ssl } : {}),
        ...(credential?.ok ? { credential: credential.handle } : {}),
      });
    } catch (err) {
      return { ok: false, error: `Failed to build driver: ${errMsg(err)}` };
    }

    const startedAt = monotonicNow();
    try {
      if (typeof driver?.connect === 'function') await driver.connect();
      // Prefer a cheap ping; fall back to the engine driver's health check, then
      // a schema introspection round-trip — whichever the handle exposes.
      //
      // [#30407] The answer is read, not only awaited: the shared factory's
      // `toHandle` (and `createPrebuiltDriverFactory`) map `ping` to the
      // driver's own `checkHealth()`, which reports an unhealthy connection by
      // answering `false` rather than throwing. A connect that only warns and
      // then reports itself unhealthy answered Test connection `ok: true`.
      // Only a literal `false` refuses: `ping` is `Promise<unknown>` on the
      // contract, and a host-built handle's ping that answers nothing (or any
      // other value) keeps meaning "the round-trip succeeded".
      let health: unknown;
      if (typeof driver?.ping === 'function') health = await driver.ping();
      else if (typeof driver?.checkHealth === 'function') health = await driver.checkHealth();
      else if (typeof driver?.introspectSchema === 'function') await driver.introspectSchema();
      if (health === false) return { ok: false, error: UNHEALTHY_PROBE_REFUSAL };
      const latencyMs = elapsedSince(startedAt);
      let serverVersion: string | undefined;
      try {
        serverVersion = typeof driver?.serverVersion === 'function' ? await driver.serverVersion() : undefined;
      } catch {
        /* version is best-effort */
      }
      return { ok: true, latencyMs, ...(serverVersion ? { serverVersion } : {}) };
    } catch (err) {
      return { ok: false, ...connectionTestFailureOf(err) };
    } finally {
      try {
        if (typeof driver?.disconnect === 'function') await driver.disconnect();
      } catch {
        /* best-effort teardown */
      }
    }
  }
}

/**
 * [#30407] What Test connection answers when the driver connected but its own
 * health check answered `false`. The thrown-error path keeps answering the
 * driver's message; this is the one answer for a health check that reports
 * failure without throwing.
 */
const UNHEALTHY_PROBE_REFUSAL =
  'The driver connected, but its health check reported the database as unhealthy, so this '
  + 'connection is not usable. Check that the database exists and accepts these settings, then test again.';

function safeGetService<T>(ctx: PluginContext, name: string): T | undefined {
  try {
    return ctx.getService<T>(name);
  } catch {
    return undefined;
  }
}

/**
 * [#21922] The kernel service the host's code-datasource set is registered
 * under. Its producer is `@objectstack/runtime` (`code-datasource-names.ts`),
 * which this package does not depend on, so the name is spelled here and the
 * value read structurally — the way `'datasource-connection'` is read in the
 * other direction. Keep the two spellings equal.
 */
const CODE_DATASOURCE_NAMES_SERVICE = 'code-datasource-names';

/** What this package reads of that set. */
interface CodeDatasourceSet {
  has(name: string): boolean;
  /** The datasources the project declares, no installed package's among them. */
  projectDatasources?(): Iterable<ConnectableDatasource>;
}

/** The engine's judge of where the objects of a package created at runtime live (`packages/objectql/src/package-datasource-placement.ts`). */
function packagePlacementOf(
  engine: PlacementEngineLike | undefined,
): { settle(packageId?: string, options?: { sync?: boolean }): Promise<void> } | undefined {
  return (engine as Record<symbol, any> | undefined)?.[Symbol.for('objectstack.objectql.packageDatasourcePlacement')];
}

/** The host's code-datasource set, or `undefined` when no producer registered one. */
function codeDatasourceNamesOf(ctx: PluginContext): CodeDatasourceSet | undefined {
  const names = safeGetService<{ has?: unknown }>(ctx, CODE_DATASOURCE_NAMES_SERVICE);
  return typeof names?.has === 'function' ? (names as CodeDatasourceSet) : undefined;
}

/**
 * The datasources that hold the app's own data: the start waits for these.
 *
 *  - one that an object of a code package is bound to, by name or by a
 *    `datasourceMapping` rule (the engine's own matcher answers that);
 *  - one a package names as its `defaultDatasource`, and the platform's log
 *    datasource. The engine routes to those two only while their driver is
 *    registered and falls back to the default database otherwise, so a server
 *    that started without them would write their rows into the wrong one.
 *
 * An object made in Studio or imported from a remote table is no code object,
 * so a datasource only such objects use is an outside one.
 */
function appDataDatasources(ctx: PluginContext): Set<string> {
  const names = new Set<string>([TELEMETRY_DATASOURCE_NAME]);
  const engine = safeGetService<Partial<Pick<IObjectQLEngine, 'registry'>> & {
    resolveMappedDatasource?(objectName: string): string | null;
  }>(ctx, 'objectql');
  const registry = engine?.registry as (IObjectQLEngine['registry'] & {
    getPackagedObjectOwner?(name: string): unknown;
  }) | undefined;
  for (const entry of registry?.getAllPackages?.() ?? []) {
    const datasource = (entry as { manifest?: { defaultDatasource?: unknown } })?.manifest?.defaultDatasource;
    if (typeof datasource === 'string') names.add(datasource);
  }
  for (const entry of registry?.getAllObjects?.() ?? []) {
    const { name, datasource } = entry as { name?: unknown; datasource?: unknown };
    if (typeof name !== 'string') continue;
    // A tenant's layer over a packaged object leaves it a code object.
    if (!isCodeArtifactBody(entry) && registry?.getPackagedObjectOwner?.(name) === undefined) continue;
    const bound = typeof datasource === 'string' && datasource !== DEFAULT_DATASOURCE_NAME
      ? datasource
      : engine?.resolveMappedDatasource?.(name);
    if (bound) names.add(bound);
  }
  return names;
}

/**
 * [#21923] The origin the admin door serves for a datasource, from its
 * PROVENANCE: `code` when the host registers that name from code (the
 * {@link CODE_DATASOURCE_NAMES_SERVICE} set the runtime fills in Phase 1, the
 * one answer the boot restore and the `/meta` door's refusal read too), and
 * `runtime` for every other name — a row the boot restore registered from
 * `sys_metadata`, one the `/meta` door saved, one this door created.
 *
 * ⛔ Never the record's own `origin`, and never a default for its absence:
 * the MetadataService slot holds whatever was registered last, and a stored
 * row's body says whatever its writer put there — a `/meta` save carries no
 * `origin`, or asserts `origin: 'code'`. Reading the record turned a datasource
 * an operator created at runtime into a read-only "code-defined" one after a
 * restart (`origin ?? 'code'`).
 *
 * A host that composes no code-datasource producer registers no set, and then
 * nothing is code, as for the boot restore.
 */
function servedOrigin(ctx: PluginContext, name: string): 'code' | 'runtime' {
  return codeDatasourceNamesOf(ctx)?.has(name) ? 'code' : 'runtime';
}

/**
 * The database file a draft opens when its driver is file-backed, or
 * `undefined` when it opens none — a server database, a remote libSQL url, an
 * id no file-backed driver answers to. `:memory:` is returned as is; the
 * judgement below leaves every `:`-prefixed name alone.
 *
 * Read as the default driver factory reads the same config: `sqlite` and
 * `sqlite-wasm` open `config.filename` (`SqliteConfigSchema`, absent ⇒
 * `:memory:`), and driver-turso's local engine opens the path of a `file:`
 * url, its scheme matched in any letter case (`TursoDriver.toKnexConfig`).
 */
function probedDatabaseFile(input: ProbeInput): string | undefined {
  const config = (input.config ?? {}) as Record<string, unknown>;
  switch (resolveDriverId(input.driver)) {
    case 'sqlite':
    case 'sqlite-wasm':
      return typeof config.filename === 'string' ? config.filename : ':memory:';
    case 'turso': {
      const url = resolveTursoUrl({ driver: input.driver, config });
      return url.slice(0, 'file:'.length).toLowerCase() === 'file:' ? url.slice('file:'.length) : undefined;
    }
    default:
      return undefined;
  }
}

/**
 * [#27512] Why the draft probe refuses to open a file-backed draft, or
 * `undefined` when it may: the file the draft names does not exist, or can be
 * neither opened nor created. Nothing is written to find out.
 *
 * The judgement is driver-sql's one write-free existence check,
 * `resolveSqliteAbsentFileTarget`: under `'empty-in-memory'` it answers
 * `openedEmptyInMemory` for an absent file and throws its
 * `SqliteDatabaseFileError`, naming the file, for one that can be neither
 * opened nor created — so no second `existsSync` is open-coded here.
 *
 * It lives in the probe, not in the driver factory, so it holds whichever
 * factory the host registered, and a Save, the boot restore and every hot
 * pool still open the file as before and create it.
 */
async function absentDatabaseFileRefusal(input: ProbeInput): Promise<string | undefined> {
  const filename = probedDatabaseFile(input);
  if (filename === undefined) return undefined;
  const { resolveSqliteAbsentFileTarget } = await import('@objectstack/driver-sql');
  try {
    if (!resolveSqliteAbsentFileTarget(filename, 'empty-in-memory').openedEmptyInMemory) return undefined;
  } catch (err) {
    return errMsg(err);
  }
  return (
    `SQLite database file '${filename}' does not exist. Testing a connection never creates it: `
    + 'point the draft at an existing database file, or save the datasource to have it created.'
  );
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Monotonic clock when available (avoids wall-clock skew); falls back to 0. */
function monotonicNow(): number {
  const perf = (globalThis as { performance?: { now?: () => number } }).performance;
  return typeof perf?.now === 'function' ? perf.now() : 0;
}

function elapsedSince(startedAt: number): number {
  return Math.max(0, Math.round(monotonicNow() - startedAt));
}
