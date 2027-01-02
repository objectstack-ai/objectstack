// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * DatasourceAdminService — implements {@link IDatasourceAdminService}
 * (ADR-0015 Addendum) on top of injected persistence + secret + driver probe
 * callbacks.
 *
 * Like its federation sibling `ExternalDatasourceService`, this service is
 * intentionally decoupled from the kernel: every side effect (connection probe,
 * metadata read/write, secret write, bound-object count, hot pool (de)register)
 * is injected via {@link DatasourceAdminServiceConfig}, so the lifecycle rules
 * (origin gating, secret indirection, removal safety) are pure and unit-testable.
 *
 * Invariants enforced here, independent of the wiring:
 *  - Code-defined datasources (`origin: 'code'`) are read-only — update/remove
 *    reject them, and create refuses a name a code datasource already owns.
 *  - A runtime datasource never shadows a code one (code wins on collision).
 *  - Credentials never persist in cleartext: the cleartext {@link SecretInput}
 *    transits create/update/test only; create/update write it to the secret
 *    store and persist only the returned `credentialsRef`.
 *  - The read path never SERVES a credential, whatever a stored row holds
 *    (#8081): `getDatasource` redacts driver `config` through
 *    `datasource-config-redaction.ts`. That invariant is about what leaves this
 *    service, and is separate from the one above — rows written before #8078
 *    can and do hold inline cleartext, which is why it is stated on its own
 *    rather than treated as a consequence.
 *  - A record reaches the store only once `DatasourceSchema` accepts it as it
 *    will be stored, the bound `credentialsRef` included (#21058) — the same
 *    contract the build and meta doors enforce, so this door cannot persist a
 *    row the meta read path then reports `valid: false`. A `label`/`active`-only
 *    edit is the one write not judged.
 *  - Removal is refused while objects are still bound to the datasource — and
 *    (#6504) equally refused when the bound-object count could not be taken
 *    over a COMPLETE object set, since an under-count and "nothing is bound"
 *    are the same zero.
 */

import { DatasourceSchema, externalBindingDatasourceRefusal, resolveDriverId, validateDriverConfig } from '@objectstack/spec/data';
import { MetadataProtectionFields } from '@objectstack/spec/kernel';
import type { IPubSub } from '@objectstack/spec/contracts';
import { unsupportedPoolIssue } from './datasource-pool-support.js';
import {
  DATASOURCE_REFUSAL_MESSAGE_MAX,
  datasourceAdminRefusal,
  datasourceRefusalText,
  listedRefusal,
  refusalLead,
  thrownRefusalText,
  type DatasourceRefusalParts,
} from './datasource-refusal.js';
import { datasourceConnectivityChanged } from './datasource-connectivity-change.js';
import { redactDatasourceConfig, restoreRedactedConfig } from './datasource-config-redaction.js';
import { planCredentialMigration } from './datasource-credential-migration.js';
import { borrowedConnectorOf } from './datasource-connector-credential.js';
import { ROUTE_SHADOWED_DATASOURCE_NAMES } from './datasource-route-reserved-names.js';
import type { ConnectionFailure } from './connection-failure.js';
import { connectionTestFailureOf, connectionTestSentence } from './connection-test-copy.js';
import type { TestConnectionOptions } from './contracts/datasource-admin-service.js';
import { sqliteDatabaseFilenameIssue } from './sqlite-database-filename.js';
import { retiredDatasourceDriverMessage, retiredDriverLine } from './retired-database-driver.js';
import type {
  IDatasourceAdminService,
  DatasourceDraft,
  SecretInput,
  TestConnectionResult,
  DatasourceSummary,
  CredentialMigrationResult,
} from './contracts/index.js';
import type { Logger } from './logger.js';

/**
 * Datasource name rule: the identifier pattern, the first of the two patterns on
 * `DatasourceSchema.name`. The second, the route-shadowed names, is refused by
 * name in `assertValidName` from the spec's `ROUTE_SHADOWED_DATASOURCE_NAMES`.
 */
const NAME_RE = /^[a-z_][a-z0-9_]*$/;

/**
 * Stand-in for the `credentialsRef` a supplied secret WILL be bound under,
 * used only by the record judgement ({@link DatasourceAdminService.recordRefusal}).
 *
 * The real ref does not exist until `writeSecret` runs, and the judgement has
 * to run before anything is written — a refused record must leave no secret
 * behind. Any non-empty string is equivalent here: `DatasourceSchema`'s
 * refinements read a binding through the connect path's own truthy test
 * (`if (credentialsRef)`), never through the ref's content. It never reaches
 * the store: the judged record is a copy.
 */
const PENDING_SECRET_REF = 'pending:secret-binding';

/**
 * Stand-in `name` for the record the test door judges. A probe's subject is
 * the connection, not the datasource's identity: the console's "Test
 * connection" sends `{ driver, config, secret }` and no name at all, and
 * the test door has never judged one. `DatasourceSchema` requires a name, so
 * the judged copy carries this fixed, rule-conforming one.
 */
const PROBE_DRAFT_NAME = 'connection_test_draft';

/**
 * The patch keys whose write leaves the record judgement out (#21058). Exactly
 * the two the existing gates already exempt: renaming a datasource and taking
 * it out of service (`active: false`) must stay possible on a row stored before
 * a gate landed. Every other patched key, and any supplied secret, is a change
 * to what the record binds, and the record is judged whole.
 *
 * That exemption is this door's own judgement. The kernel save every edit is
 * stored through judges the body a read serves (`servedForm`), so the
 * credential material a read withholds never reaches its schema and is carried
 * forward after it (#8154); any OTHER at-rest content that schema refuses is
 * refused there, whatever the patch touches — the narrowing's second arm
 * (ruling record 7416154891, F2 A): the refusal names the key, and the same
 * edit sending the corrected block saves.
 */
const RECORD_JUDGE_EXEMPT_PATCH_KEYS: ReadonlySet<string> = new Set(['label', 'active']);

/**
 * [#28633] The top-level keys `DatasourceSchema` declares that a write door
 * deliberately does NOT take from the request body, each for its reason:
 *
 *  - `origin` — provenance, "server-managed, read-only" and "never accepted
 *    from client input" (the schema's own words): the door stamps `runtime`.
 *  - the ADR-0010 protection envelope (`MetadataProtectionFields`: the `_lock*`
 *    family, `_provenance`, `_packageId`, `_packageVersion`) — set by a code
 *    package's loader, never by an author's write. The metadata save door
 *    refuses an authored lock for that reason (ADR-0010 §3.5); storing one here
 *    would be the way around it.
 *
 * Read off those declarations, so a protection field added later is left out
 * here the day it lands.
 */
const SERVER_STAMPED_KEYS: ReadonlySet<string> = new Set(['origin', ...Object.keys(MetadataProtectionFields)]);

let storedKeysCache: readonly string[] | undefined;

/**
 * [#28633] The top-level keys a create, an edit and a probe take from the
 * body: every key `DatasourceSchema` declares, minus {@link SERVER_STAMPED_KEYS}.
 *
 * Derived from the schema's shape at run time, never listed by hand. The hand
 * list that stood here (`name`, `label`, `driver`, `schemaMode`, `config`,
 * `external`, `pool`, `active`) left out `ssl`, `autoConnect` and
 * `description`: the doors accepted them (the schema declares them, so the
 * undeclared-key refusal lets them through) and then dropped them, and a
 * datasource saved with a TLS block connected without one. A key the schema
 * declares later is stored the day it lands.
 */
function storedDatasourceKeys(): readonly string[] {
  if (!storedKeysCache) {
    const shape = (DatasourceSchema as unknown as { shape: Record<string, unknown> }).shape;
    storedKeysCache = Object.freeze(Object.keys(shape).filter((key) => !SERVER_STAMPED_KEYS.has(key)));
  }
  return storedKeysCache;
}

/** `body`'s members under {@link storedDatasourceKeys} whose value is not `undefined`. */
function storedKeysOf(body: object): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of storedDatasourceKeys()) {
    const value = (body as Record<string, unknown>)[key];
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/**
 * [#28633] The one `ssl` member that is key material: the client private key.
 * `ca` and `cert` are public certificates; `key` is the secret half of the
 * client certificate (the schema: "Client private key").
 */
const SSL_PRIVATE_KEY = 'key';

/**
 * [#28633] Why `body` cannot be taken as it is: its `ssl` block carries a
 * client private key. `undefined` when it carries none.
 *
 * This door keeps credentials out of the stored record: a cleartext `secret`
 * transits the request and only the `credentialsRef` the secret store mints is
 * stored. `ssl.key` has no such channel, so storing it would put key material
 * in the datasource row in cleartext. Refused by name, never by value, before
 * anything is read, written or probed. The rest of the block (`enabled`,
 * `rejectUnauthorized`, `ca`, `cert`) is stored.
 */
function inlineSslKeyRefusal(heading: string, body: object): DatasourceRefusalParts | undefined {
  const ssl = (body as { ssl?: unknown }).ssl;
  if (!ssl || typeof ssl !== 'object') return undefined;
  if ((ssl as Record<string, unknown>)[SSL_PRIVATE_KEY] === undefined) return undefined;
  return {
    reason: 'inline_ssl_key',
    message: `${refusalLead(heading)} \`ssl.key\` (a TLS client private key) is not accepted through this door. Nothing was written or probed.`,
    hint:
      'It would be stored in cleartext in the datasource record, and this door stores no credential there: only '
      + 'a `secret` it seals into the secret store, which takes no TLS key. Leave `ssl.key` out (`enabled`, '
      + '`rejectUnauthorized`, `ca` and `cert` are stored) and send the request again.',
  };
}

/** {@link inlineSslKeyRefusal} for a write door: refuses by throwing (a `400` at the route). */
function assertNoInlineSslKey(heading: string, body: object): void {
  const refusal = inlineSslKeyRefusal(heading, body);
  if (refusal) throw datasourceAdminRefusal(refusal);
}

/**
 * Refuse a datasource about to be written or tested on a driver the platform no
 * longer opens (`retired-database-driver.ts`), naming what replaces it.
 */
function assertDriverNotRetired(ds: { name?: string; driver?: string }): void {
  const message = retiredDatasourceDriverMessage({ ...(ds.name ? { name: ds.name } : {}), driver: ds.driver });
  if (message === undefined) return;
  throw datasourceAdminRefusal({ reason: 'driver_retired', message: retiredDriverLine(ds.driver) ?? message, hint: message });
}

/**
 * [ADR-0015 §3.5] A `pool` block (or a key of one) the driver does not read,
 * refused at a write door. The account is the pool module's own
 * ({@link unsupportedPoolIssue}), kept whole in `details.hint`; the line names
 * the datasource and the driver.
 */
function assertPoolSupported(input: { driver: string; pool?: unknown; name: string }): void {
  const issue = unsupportedPoolIssue(input);
  if (!issue) return;
  throw datasourceAdminRefusal({
    reason: 'pool_unsupported',
    message: `Invalid datasource '${input.name}': its \`pool\` declares what the '${input.driver}' driver does not read.`,
    hint: issue,
  });
}

/** `ssl` as a read may serve it: the private key withheld, every other member as stored. */
function servableSsl(ssl: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!ssl || typeof ssl !== 'object') return ssl;
  if (!(SSL_PRIVATE_KEY in ssl)) return ssl;
  const { [SSL_PRIVATE_KEY]: _withheld, ...rest } = ssl;
  return rest;
}

/** A copy of `record` carrying the binding a supplied secret is about to create. */
function withPendingSecretRef(record: StoredDatasource): StoredDatasource {
  return { ...record, external: { ...(record.external ?? {}), credentialsRef: PENDING_SECRET_REF } };
}

/**
 * [#13805] Cluster channel for datasource record writes — the DRIVER
 * registry's adopter of the cluster-invalidation family `metadata.mutated`
 * (#13331) established (ruled 2026-09-01: the same bridge shape, a symmetric
 * create + delete signal, convergence by re-reading the shared datasource
 * records, no second propagation mechanism).
 *
 * Published by the {@link DatasourceAdminService} that performed a create,
 * update or delete (see {@link DatasourceAdminService.attachDatasourceMutationPubSub})
 * and consumed by every peer replica, which CONVERGES its own live pool for
 * that name from its OWN read of the shared datasource records — it never
 * replays the write. Distinct from `metadata.mutated` on purpose: that channel
 * repairs the ObjectQL OBJECT registry behind `/api/v1/meta/*`, while this one
 * repairs the ObjectQL DRIVER registry behind `/api/v1/datasources/*` — the
 * state `registerPool` / `unregisterPool` mutate on the serving replica only,
 * so that before this channel a `DELETE` recovered `/api/v1/ready` on the one
 * replica that served it and every other replica kept the stuck driver until
 * restart.
 */
export const DATASOURCE_MUTATION_CLUSTER_CHANNEL = 'datasource.mutated';

/**
 * [#13805] Payload for {@link DATASOURCE_MUTATION_CLUSTER_CHANNEL}.
 *
 * ⭐ A SIGNAL, never trusted content — the contract `ClusterMetadataMutationPayload`
 * carries, adopted verbatim: only the record's ADDRESS rides the channel. The
 * receiving replica re-reads the shared record for `name` and converges its
 * pool from that read — builds what the read says should be live, rebuilds
 * what changed, evicts what is gone — so the shared store stays the single
 * source of truth, and a duplicate or re-ordered delivery converges to the
 * same pool state as a single one. Symmetric by construction: create, update
 * and delete all publish this one shape, and a receiver cannot tell which it
 * was without reading, which is the point.
 */
export interface ClusterDatasourceMutationPayload {
  /** Origin nodeId — used for loopback suppression. */
  originNode?: string;
  /** The datasource whose shared record was just written. */
  name: string;
}

/**
 * A persisted datasource record (subset of `Datasource`). `origin` distinguishes
 * code-defined from runtime; `external.credentialsRef` is the opaque secret
 * handle — never a cleartext credential.
 */
export interface StoredDatasource {
  name: string;
  label?: string;
  driver: string;
  schemaMode?: 'managed' | 'external' | 'validate-only';
  config?: Record<string, unknown>;
  external?: (Record<string, unknown> & { credentialsRef?: string }) | undefined;
  pool?: Record<string, unknown>;
  active?: boolean;
  /** Force a live connection at boot even when managed + unrouted (ADR-0062 D2(c)). */
  autoConnect?: boolean;
  /** Datasource-level TLS block (`DatasourceSchema.ssl`), read by the driver factory. */
  ssl?: Record<string, unknown>;
  /** Internal description. */
  description?: string;
  origin?: 'code' | 'runtime';
  /** Package that defines a code-origin datasource, when known. */
  definedIn?: string;
}

/** What a connection probe needs (cleartext secret is transient, never stored). */
export interface ProbeInput {
  driver: string;
  config: Record<string, unknown>;
  /** Cleartext secret used for this probe only (e.g. password / DSN). */
  secret?: string;
  external?: Record<string, unknown>;
  /** [#28633] The draft's TLS block, exactly as a Save would store it. */
  ssl?: Record<string, unknown>;
  timeoutMs?: number;
}

/**
 * [#29879] What a {@link DatasourceAdminServiceConfig.reregisterPool} seam
 * reports about the rebuild it ran. `previousPoolKept: true` = the new
 * configuration failed to come up and the pool built from the previous one is
 * still the one serving, so the update must store none of the new one.
 */
export interface ReregisterPoolOutcome {
  previousPoolKept: boolean;
}

/**
 * [ADR-0070 D1] What a datasource write states beside the record it stores.
 */
export interface DatasourceRecordWrite {
  /**
   * The installed, writable package a CREATE is saved into: the request's
   * `package`. Absent on a create, the kernel save refuses it
   * (`422 WRITABLE_PACKAGE_REQUIRED`). Never stated on an update, which saves
   * the row where it is stored.
   */
  packageId?: string;
  /** True for a create: the save may write only where no row of the name exists. */
  create?: boolean;
  /**
   * [ruling record 7408558495 (A2)] The `external.credentialsRef` this write
   * has just minted by sealing a secret, stated to the kernel save so its
   * own-reference judge lets exactly this reference through.
   */
  mintedCredentialsRef?: string;
  /**
   * Send the kernel save the body a READ serves, not the record at rest: the
   * kernel's credential carry-forward (#8154) restores the withheld material
   * after its gates. Stated by an edit, so a row holding cleartext stored
   * before #8078 is judged on what the author wrote and keeps its credential,
   * and by the credential migration, whose bound reference retires the inline
   * slot at the save instead (ruling record 7416154891).
   */
  servedForm?: boolean;
  /**
   * With {@link servedForm}: the `config` this edit sent, as it was sent. It
   * holds each withheld position as served, or the value the author entered
   * there, and the save tells the two apart.
   */
  sentConfig?: Record<string, unknown>;
}

/**
 * [ruling record 7416154891] What one record save reports back: the withheld
 * positions the kernel save did not carry forward, dotted (`config.password`),
 * sorted; `[]` when it dropped none.
 */
export interface DatasourceRecordSaved {
  droppedWithheldKeys: string[];
}

/**
 * [ADR-0070 D1] Where a create lands: the request's `package`.
 */
export interface DatasourceCreateLanding {
  package?: string;
}

/** What a probe answers: the test's result and, for a failure it recognised, which one (#47393). */
export type ProbeResult = TestConnectionResult & { failure?: ConnectionFailure };

/** What a host counts on a datasource: see {@link DatasourceAdminServiceConfig.countBoundObjectsDiagnosed}. */
export interface BoundObjects {
  count: number;
  degraded: boolean;
  errors: string[];
  objects?: string[];
  defaultOf?: string[];
}

/** A refusal that declares its own envelope. */
type DeclaredRefusal = Error & { code: string; status: number };

/**
 * Injected dependencies. The plugin supplies real implementations backed by the
 * driver registry, `IMetadataService` (runtime store), and the secret store;
 * tests supply fakes.
 */
export interface DatasourceAdminServiceConfig {
  /** Probe a connection live (driver connect + cheap round-trip). */
  probe: (input: ProbeInput) => Promise<ProbeResult>;
  /**
   * Why a datasource created here may not open the file its config names, or
   * `undefined` when it may: the judgement the connect makes
   * (`DatasourceConnectionService.fileRefusal`), asked at Test and at Save.
   */
  fileRefusal?: (ds: { name?: string; driver: string; config?: unknown }) => string | undefined;
  /** Read every datasource record (code + runtime). */
  listDatasourceRecords: () => Promise<StoredDatasource[]>;
  /** Read one datasource record by name. */
  getDatasourceRecord: (name: string) => Promise<StoredDatasource | undefined>;
  /**
   * Persist a runtime datasource record into the runtime metadata store.
   *
   * [ADR-0070 D1, ruling record 7408558495] The plugin's implementation saves
   * through the kernel's metadata save (`saveMetaItem`), so every judge of that
   * save answers this write: a create naming no writable package is refused
   * `422 WRITABLE_PACKAGE_REQUIRED` with nothing stored. `write` carries what
   * the door states beside the record: the package a CREATE lands in, and the
   * credentials reference this very write has just minted.
   */
  putDatasourceRecord: (record: StoredDatasource, write?: DatasourceRecordWrite) => Promise<DatasourceRecordSaved | void>;
  /** Remove a runtime datasource record from the runtime metadata store. */
  deleteDatasourceRecord: (name: string) => Promise<void>;
  /** Encrypt + store a secret, returning an opaque `credentialsRef`. */
  writeSecret: (input: SecretInput, hint: { name: string }) => Promise<string>;
  /** Best-effort delete of a stored secret by ref (cleanup on remove/rewrap). */
  removeSecret?: (credentialsRef: string) => Promise<void>;
  /**
   * Dereference a `credentialsRef` back to its cleartext — the secret store's
   * READ side (`SecretBinder.resolve`).
   *
   * Optional, and its absence is load-bearing rather than cosmetic: the connect
   * path is FAIL-CLOSED on a `credentialsRef` it cannot resolve (ADR-0062 D3),
   * so a host that can write secrets but not read them back would have every
   * ref-bearing datasource refuse to connect. {@link
   * DatasourceAdminService.migrateCredential} therefore refuses to run at all
   * without it — writing a ref it cannot verify is what would turn a working
   * datasource into a broken one (#8155).
   */
  readSecret?: (credentialsRef: string) => Promise<string | undefined>;
  /** Count objects bound to a datasource (removal blocked while > 0). */
  countBoundObjects: (datasource: string) => Promise<number>;
  /**
   * [#6504] The same count, plus whether the object set it was taken over could
   * be read COMPLETELY.
   *
   * {@link countBoundObjects} is derived from the metadata service's object
   * listing, and that listing is short — silently — while a loader is down
   * (ADR-0110 D3). The number is therefore not merely an under-report: it is
   * the input to a guard over a DESTRUCTIVE operation. `0` returned during an
   * outage reads exactly like "nothing is bound", so
   * {@link DatasourceAdminService.removeDatasource} deletes a datasource whose
   * objects were simply unreadable, and unbinds its secret on the way out.
   * This is the card's harm one step past description: a count nobody can
   * check is being spent as a safety verdict.
   *
   * Optional for the reason `IMetadataService.listDiagnosed` itself is: a host
   * whose metadata service predates the verdict cannot report the distinction,
   * so its absence means "unchanged behaviour", never "complete". A host that
   * supplies it gets a removal that refuses rather than guesses.
   *
   * `objects` names the bound objects the count was taken over, from the SAME
   * read, so the refusal's message and its `details` cannot disagree. Optional,
   * so a host that reports only the number keeps working: its refusal then
   * carries the count without the names.
   *
   * `defaultOf` names the packages whose `defaultDatasource` puts objects there,
   * for the sentence of the refusal: such an object names no datasource itself.
   *
   * `leaving` is the packages being uninstalled: their own objects do not count.
   */
  countBoundObjectsDiagnosed?: (
    datasource: string,
    leaving?: readonly string[],
  ) => Promise<BoundObjects>;
  /**
   * [ADR-0015 §4.2 · #25277] The objects that name `datasource` as theirs, each
   * with its `external` binding as declared (absent when it has none) — the
   * input to {@link DatasourceAdminService.boundExternalRefusal}, which judges a
   * datasource this door is about to store as managed against the objects
   * bound to it with `external`.
   *
   * Required, not optional like {@link countBoundObjectsDiagnosed}: that member
   * refines a verdict the door already has, while this one IS the verdict's
   * input. A host that could leave it out would store the pair the metadata
   * save door refuses, which is the defect this seam exists to close.
   *
   * The plugin answers it from the engine's object registry, the registry the
   * metadata save door writes through to, so an object saved or imported at
   * runtime is counted the moment it is saved.
   */
  listObjectsBoundTo: (datasource: string) => Promise<Array<{ name?: unknown; external?: unknown }>>;
  /**
   * [ADR-0015 D7] Why a datasource naming connector instance `connector` in
   * `external.connector` cannot borrow its credential — the instance is not
   * declared, is a catalog descriptor, lends no credential or is disabled, or
   * no connector credential source is registered — or `undefined` when it
   * can. The create / update / test-connection judgement for such a
   * datasource: a runtime-created datasource never passes `defineStack`'s
   * check, so this door asks the one the connect path asks.
   *
   * Optional only for hosts and fakes with no such datasource: absent, a
   * draft that names a connector is refused, since nothing could lend it a
   * credential.
   */
  connectorRefusal?: (connector: string) => Promise<string | undefined>;
  /** Hot-(re)register a runtime datasource's connection pool after write. */
  registerPool?: (record: StoredDatasource) => Promise<void> | void;
  /** Tear down a runtime datasource's pool on remove. */
  unregisterPool?: (name: string) => Promise<void> | void;
  /**
   * Rebuild a runtime datasource's pool after an update that changed its
   * connectivity-bearing fields (#13804): evict the pool built from
   * `previous`, build + register a new one from `next`, and on failure KEEP
   * the previous pool live with a loud degraded verdict (never pool-less).
   *
   * Optional: a host that wired only `registerPool` falls back to it, whose
   * idempotency guard retains the old pool — the pre-#13804 behaviour, and
   * the safe direction for a host that cannot express a swap.
   *
   * [#29879] Answer `{ previousPoolKept: true }` when the rebuild failed and
   * the previous pool is the one still serving: the update then stores
   * nothing of the new configuration and takes back the secret it sealed for
   * it. Answering nothing (a host written before this) keeps the old reading:
   * the new record is stored whatever the rebuild did.
   */
  reregisterPool?: (
    previous: StoredDatasource,
    next: StoredDatasource,
  ) => Promise<ReregisterPoolOutcome | void> | ReregisterPoolOutcome | void;
  /**
   * [#13805] Converge THIS replica's live pool for `name` after a PEER wrote
   * the shared datasource record — the receive half of
   * {@link DatasourceAdminService.attachDatasourceMutationPubSub}.
   *
   * The host owns it because the read it must perform is the SHARED one: the
   * durable row every replica writes (`sys_metadata` in the shipped plugin),
   * not the metadata service's per-replica registry — on the host-config
   * boot that registry has no cluster seam of its own, and is exactly the
   * stale read a peer must not converge from. Contract for the host: re-read
   * that record, then build what is missing, rebuild what changed, evict what
   * is gone — never replay the mutation, and never touch a pool the host did
   * not build itself. Optional: a host without it still PUBLISHES (peers that
   * converge get the signal) and applies nothing it receives, stated once at
   * `debug` when the transport attaches.
   */
  convergePool?: (name: string) => Promise<void> | void;
  /**
   * The names a `cluster.resync` must converge — see
   * {@link DatasourceAdminService.resyncDatasourceMutationPubSub}: every
   * datasource the SHARED store holds (the read `convergePool` performs, never
   * the per-replica metadata registry) and every pool this replica built.
   * Optional: without it a resync converges only the pools the connection
   * service reports.
   */
  listConvergeNames?: () => Promise<readonly string[]>;
  /**
   * Last connect verdict per datasource, from `DatasourceConnectionService`
   * (framework#3827). Absent (a host without the connection service) means the
   * list reports `unvalidated` throughout — the pre-#3827 behavior, and honest:
   * with nothing attempting connects there is genuinely no verdict to report.
   */
  connectionStates?: () => ReadonlyArray<{
    name: string;
    availability: 'available' | 'blocked' | 'failed' | 'unattempted';
    reason?: string;
  }>;
  logger?: Logger;
}

/** Map a connection verdict onto the admin list's `status` field. */
function summaryStatus(
  availability: 'available' | 'blocked' | 'failed' | 'unattempted' | undefined,
): DatasourceSummary['status'] {
  switch (availability) {
    case 'available':
      return 'ok';
    case 'blocked':
      return 'blocked';
    case 'failed':
      return 'error';
    // `unattempted` and "no record at all" are the same answer to the only
    // question this field asks: nobody has tried, so nothing is known.
    default:
      return 'unvalidated';
  }
}

/**
 * A copy of `record` whose driver `config` no longer carries `key`.
 *
 * Pure — the caller's stored record object is never mutated, so a concurrent
 * reader (the connect path holds raw records) is unaffected until the write
 * lands.
 */
function withoutConfigKey(record: StoredDatasource, key: string): StoredDatasource {
  const { [key]: _removed, ...config } = (record.config ?? {}) as Record<string, unknown>;
  return { ...record, config };
}

/** Spread `remaining` onto a result only when there is something to report. */
function withRemaining(remaining: string[]): { remaining?: string[] } {
  return remaining.length > 0 ? { remaining } : {};
}

/**
 * [#6504] A refusal caused by a metadata read that could not be completed —
 * carrying the ADR-0112 envelope so it does not land as a 400 alongside this
 * service's genuine client errors.
 *
 * 503 / `SERVICE_UNAVAILABLE` for the reason `metadataStoreUnavailableError`
 * (#5532) picks them in `metadata-protocol`: nothing about the REQUEST is
 * wrong, the condition is a dependency outage that may clear, and a caller
 * SHOULD retry. `SERVICE_UNAVAILABLE` is the standard catalog's own code for
 * 503 (`HttpStatusErrorCodeMap[503]`), so this registers no new ledger
 * vocabulary for a distinction the routes already know how to render.
 *
 * The loader messages ride on `cause` rather than in `message`: they name
 * internal datasources and tables, and the message is served to an API caller.
 */
/**
 * The refusal every by-name door answers when `name` resolves no stored
 * datasource: here `updateDatasource`, `removeDatasource` and
 * `migrateCredential`; in `ExternalDatasourceService`, `testConnection` and
 * the federation guard every Sync door runs first; and `GET /datasources/:name`
 * answers in its words.
 *
 * It carries the ADR-0112 envelope (`404` / `RESOURCE_NOT_FOUND`) so the admin
 * routes answer it exactly as `GET /datasources/:name` answers the same name.
 * A plain `Error` here was rendered `400 DATASOURCE_ADMIN_ERROR`, which tells an
 * SDK or AI caller its request was malformed rather than that the datasource
 * does not exist — and the read sibling already said the latter.
 *
 * [#27618] ONE helper for the package, so every by-name door names a missing
 * datasource in one spelling. Exported from this module for its siblings only:
 * ⛔ not from the package index, which would widen the public surface.
 */
export function datasourceNotFoundError(name: string): Error {
  // GET's own words, so every by-name door names the missing datasource alike.
  const err = new Error(`Datasource "${name}" does not exist.`) as Error & { code?: string; status?: number };
  err.code = 'RESOURCE_NOT_FOUND';
  err.status = 404;
  return err;
}

/**
 * [#28928] Refuse a `secret` whose value is the empty string, on create and on
 * edit, before anything is read for the secret or written.
 *
 * A create sealed it as the datasource's credential, and an edit took it as a
 * rotation: a new `sys_secret` row holding nothing, `external.credentialsRef`
 * repointed at it, and the working row removed. The live pool kept serving, so
 * the datasource broke only at its next connect, with nothing left to restore.
 * The console never sends one (it leaves `secret` out of an untouched field);
 * a script or an SDK call that clears the field is what reached it.
 *
 * `null` and an absent `secret` are unchanged: they keep the stored
 * credential.
 *
 * [#29879] A whitespace-only value (`"   "`, a tab and a newline) is refused
 * by this same guard: it seals nothing usable, and a rotation to it broke
 * the datasource at its next connect exactly as the empty string did. A
 * value with whitespace around other characters is a value, sealed as sent.
 * Only blank values are judged, so the answer cannot echo a credential.
 */
function assertSecretNotEmpty(heading: string, secret: SecretInput | undefined): void {
  const value = (secret as { value?: unknown } | null | undefined)?.value;
  if (secret == null || typeof value !== 'string' || value.trim() !== '') return;
  throw datasourceAdminRefusal({
    reason: 'empty_secret',
    message: `${refusalLead(heading)} the \`secret\` is empty. Nothing was written.`,
    hint: 'Send the credential to store, or leave `secret` out (or null) to keep the stored one.',
  });
}

/**
 * The refusal {@link DatasourceAdminService.removeDatasource} answers while
 * objects are still bound to the datasource.
 *
 * The answer stays `400` `DATASOURCE_ADMIN_ERROR` with its English sentence;
 * what this adds is `details`, so a client can tell this refusal from every
 * other 400 of the family and name the objects in its own language without
 * re-reading object metadata:
 *
 *     { reason: 'objects_bound', count: 2, objects: ['bin', 'part'] }
 *
 * `reason` is the discriminator, snake_case like the other `details.reason`
 * values of the ADR-0112 envelope. `count` is the number in the message.
 * `objects` is the full list, sorted, present when the host's read names them
 * (`countBoundObjectsDiagnosed` with `objects`); a host that reports only a
 * number gets `count` alone. `packages` names the packages whose default
 * datasource it is, when objects are there for that reason.
 *
 * `code` and `status` are set so the admin routes' `badRequest` can recognise a
 * refusal that declared its own envelope and relay its `details`, the same way
 * it relays the `503` and `404` ones; both are required there.
 */
function boundObjectsError(name: string, count: number, objects?: string[], defaultOf: string[] = []): DeclaredRefusal {
  const packages = defaultOf.map((id) => `'${id}'`).join(', ');
  return datasourceAdminRefusal({
    reason: 'objects_bound',
    message: `Cannot remove datasource '${name}': ${count} object(s) are still bound to it.`
      + (packages ? ` It is the default datasource of package ${packages}.` : ''),
    extra: {
      count,
      ...(objects ? { objects: [...objects].sort() } : {}),
      ...(defaultOf.length > 0 ? { packages: [...defaultOf] } : {}),
    },
  });
}

function metadataIncompleteError(message: string, errors: string[]): DeclaredRefusal {
  const err: DeclaredRefusal & { cause?: unknown } = Object.assign(new Error(message), { code: 'SERVICE_UNAVAILABLE', status: 503 });
  if (errors.length > 0) err.cause = new Error(errors.join('; '));
  return err;
}

export class DatasourceAdminService implements IDatasourceAdminService {
  constructor(private readonly config: DatasourceAdminServiceConfig) {}

  private get logger(): Logger | undefined {
    return this.config.logger;
  }

  // ── [#13805] the cluster half of every record write ────────────────────────
  //
  // Before this seam the driver registry had no cluster propagation in either
  // direction: each replica filled its registry at boot from the shared
  // records and mutated it only for the writes IT served. This seam adopts
  // the family `metadata.mutated` established — the state owner publishes an
  // address, peers converge from their own read — and adopts it SYMMETRICALLY:
  // a delete-only broadcast would have made delete more cluster-aware than
  // create, a new asymmetry in the opposite direction rather than a repair.

  /** The cluster transport, when a bridge attached one. [#13805] */
  private clusterPubSub?: IPubSub;
  /** This node's cluster id — stamps `originNode` for loopback suppression. */
  private clusterNodeId?: string;
  /** Disposer for the cluster subscription, when attached. */
  private clusterUnsubscribe?: () => void;
  /**
   * One in-flight convergence per datasource name. Two signals for one name
   * in quick succession (a create chased by an update) must converge in
   * order: two concurrent builds would both open a pool and the registry
   * would keep one and discard the other — an open connection nothing closes.
   * The publisher's `partitionKey` keeps the order per name on the wire; this
   * keeps it on receipt.
   */
  private readonly convergeChains = new Map<string, Promise<void>>();

  /**
   * [#13805] Attach a cluster pub/sub transport so this replica's datasource
   * writes fan out on {@link DATASOURCE_MUTATION_CLUSTER_CHANNEL} and peer
   * writes converge this replica's live pools. Mirrors
   * `ObjectStackProtocolImplementation.attachMetadataMutationPubSub()` —
   * including its idempotency on the `(pubsub, nodeId)` pair — and is called
   * the same way: by `MetadataClusterBridgePlugin` in
   * `@objectstack/service-cluster`, once per kernel boot at `kernel:ready`,
   * after both services exist. Only `IPubSub` from `@objectstack/spec/contracts`
   * crosses this seam: this package takes no dependency on the cluster
   * service, and `@objectstack/objectql` — the registry's owner — is handed
   * no bus at all (the layering line the card's triage drew).
   *
   * ⭐ Receipt runs CONVERGENCE, not trust: the payload is an address, and the
   * host's `convergePool` re-reads the shared record before touching any
   * pool. Duplicates are harmless (same read, same pool state); loss is
   * bounded the way it always was — by the next boot's full rehydration —
   * because no shipped driver exceeds at-most-once delivery (`IPubSub`'s own
   * contract). This channel narrows "until every replica restarts" to "one
   * network hop"; it does not promise more.
   *
   * @returns a disposer that detaches the bridge.
   */
  attachDatasourceMutationPubSub(pubsub: IPubSub, nodeId: string): () => void {
    if (this.clusterPubSub === pubsub && this.clusterNodeId === nodeId) {
      return () => this.detachDatasourceMutationPubSub();
    }
    this.detachDatasourceMutationPubSub();
    this.clusterPubSub = pubsub;
    this.clusterNodeId = nodeId;
    if (!this.config.convergePool) {
      this.logger?.debug?.(
        `datasource admin: no convergePool seam wired — peer writes on ${DATASOURCE_MUTATION_CLUSTER_CHANNEL} are published from here but not applied here`,
      );
    }
    this.clusterUnsubscribe = pubsub.subscribe<ClusterDatasourceMutationPayload>(
      DATASOURCE_MUTATION_CLUSTER_CHANNEL,
      (msg) => {
        const p = msg.payload;
        // Loopback guard — never re-converge what this node just wrote: the
        // pool seam already ran here, synchronously, at the door that
        // persisted the record.
        if (p?.originNode && p.originNode === this.clusterNodeId) return;
        if (typeof p?.name !== 'string' || p.name.length === 0) return;
        const converge = this.config.convergePool;
        if (!converge) return;
        this.enqueueConvergence(p.name, converge);
      },
    );
    this.logger?.info?.(
      `datasource admin: attached to the ${DATASOURCE_MUTATION_CLUSTER_CHANNEL} cluster channel (node=${nodeId})`,
    );
    return () => this.detachDatasourceMutationPubSub();
  }

  /**
   * The `cluster.resync` answer for this lane: the cluster driver's connection
   * came back after an outage, during which any `datasource.mutated` a peer
   * published was lost (the bus is at-most-once). Called by
   * `MetadataClusterBridgePlugin` in `@objectstack/service-cluster` on the
   * driver's local `cluster.resync` event; a no-op until a transport is
   * attached, or when the host wired no `convergePool`.
   *
   * Converges every name a lost signal could have carried — each record in
   * the SHARED store (created or edited during the outage) and each pool this
   * replica holds (deleted during it), from the host's `listConvergeNames` —
   * through the same per-name convergence a
   * received signal runs, so it re-reads the shared record and builds,
   * rebuilds or evicts exactly as a delivered hint would have. Resolves once
   * every convergence settled; one name failing is logged and does not stop
   * the others.
   */
  async resyncDatasourceMutationPubSub(): Promise<void> {
    const converge = this.config.convergePool;
    if (!this.clusterPubSub || !converge) return;
    const names = new Set<string>();
    for (const name of (await this.config.listConvergeNames?.()) ?? []) {
      if (typeof name === 'string' && name.length > 0) names.add(name);
    }
    for (const state of this.config.connectionStates?.() ?? []) {
      if (typeof state?.name === 'string' && state.name.length > 0) names.add(state.name);
    }
    for (const name of names) this.enqueueConvergence(name, converge);
    await Promise.all([...names].map((name) => this.convergeChains.get(name)));
    this.logger?.info?.(
      `datasource admin: re-converged ${names.size} datasource(s) after a cluster outage (node=${this.clusterNodeId})`,
    );
  }

  /** Tear down the cluster wiring. Safe to call multiple times. [#13805] */
  detachDatasourceMutationPubSub(): void {
    if (this.clusterUnsubscribe) {
      try {
        this.clusterUnsubscribe();
      } catch {
        /* idempotent */
      }
      this.clusterUnsubscribe = undefined;
    }
    this.clusterPubSub = undefined;
    this.clusterNodeId = undefined;
  }

  /** Serialise a peer signal's convergence behind any in flight for the same name. */
  private enqueueConvergence(name: string, converge: NonNullable<DatasourceAdminServiceConfig['convergePool']>): void {
    const previous = this.convergeChains.get(name) ?? Promise.resolve();
    const next = previous
      .then(() => converge(name))
      .catch((err) => {
        this.logger?.warn(`datasource admin: converging '${name}' after a peer write failed`, err);
      });
    this.convergeChains.set(name, next);
    void next.then(() => {
      if (this.convergeChains.get(name) === next) this.convergeChains.delete(name);
    });
  }

  /**
   * [#13805] The cluster half of a record write: publish the datasource's
   * ADDRESS to peers. Best-effort and fire-and-forget — a publish failure must
   * never fail the write it announces (the record is already persisted and
   * this replica's pool already follows it), matching the protocol's
   * `publishMetadataMutation` verbatim. No-op until a bridge attaches a
   * transport.
   *
   * Called from the three doors that move a record: create, update, remove.
   * Deliberately NOT from `migrateCredential`: that write leaves the live pool
   * alone by design (the credential VALUE is unchanged, only where it is read
   * from moves), so a peer has nothing to converge — and a signal would have
   * every peer rebuild a working pool over a `credentialsRef` that
   * dereferences to the same secret.
   */
  private publishDatasourceMutation(name: string): void {
    if (!this.clusterPubSub) return;
    const payload: ClusterDatasourceMutationPayload = { originNode: this.clusterNodeId, name };
    void this.clusterPubSub
      .publish(DATASOURCE_MUTATION_CLUSTER_CHANNEL, payload, { partitionKey: `datasource:${name}` })
      .catch((err) => {
        this.logger?.warn(`datasource admin: publishing '${name}' to peer replicas failed`, err);
      });
  }

  async listDatasources(): Promise<DatasourceSummary[]> {
    const records = await this.config.listDatasourceRecords();

    // Group by name; code wins on collision, and a shadowed runtime row marks
    // the effective (code) entry as conflicting.
    const byName = new Map<string, { code?: StoredDatasource; runtime?: StoredDatasource }>();
    for (const rec of records) {
      const slot = byName.get(rec.name) ?? {};
      if (rec.origin === 'runtime') slot.runtime = rec;
      else slot.code = rec;
      byName.set(rec.name, slot);
    }

    // Last connect verdict per datasource (framework#3827). Without this the
    // `status` below was a constant, so a datasource that died at boot looked
    // exactly like one nobody had tested.
    const states = new Map(
      (this.config.connectionStates?.() ?? []).map((s) => [s.name, s]),
    );

    const summaries: DatasourceSummary[] = [];
    for (const [name, slot] of byName) {
      const effective = slot.code ?? slot.runtime;
      if (!effective) continue;
      const state = states.get(name);
      const status = summaryStatus(state?.availability);
      summaries.push({
        name,
        label: effective.label,
        driver: effective.driver,
        schemaMode: effective.schemaMode ?? 'managed',
        origin: slot.code ? 'code' : 'runtime',
        active: effective.active ?? true,
        status,
        ...(status !== 'ok' && status !== 'unvalidated' && state?.reason
          ? { statusReason: state.reason }
          : {}),
        ...(slot.code?.definedIn ? { definedIn: slot.code.definedIn } : {}),
        ...(slot.code && slot.runtime ? { conflictsWithCode: true } : {}),
      });
    }
    return summaries;
  }

  /**
   * Read one datasource's full detail for editing, with every stored credential
   * redacted out of `config` (#8081).
   *
   * Returns `config`, `origin`, a `hasSecret` flag so the UI can show "leave
   * blank to keep" without ever receiving the `credentialsRef`, and
   * `redactedConfigKeys` naming what was withheld. Returns `undefined` when the
   * name is unknown.
   *
   * ## The claim this comment used to make
   *
   * It said "with the credential stripped", and described `config` as
   * "non-sensitive — credentials live in `sys_secret`, never in config". Both
   * halves were false, and load-bearing: nothing here stripped anything, and
   * `config` was returned verbatim. A datasource row written before #8078
   * carries `config.password` / `config.authToken` in cleartext (that is the
   * whole reason #8078 exists), and this method served it — to every caller of
   * `GET /api/v1/datasources/:name` — under a comment asserting it could not.
   * A safety claim that no code performs is worse than no claim: it is what
   * stops the next reader from looking.
   *
   * What makes the claim true now is {@link redactDatasourceConfig}, which also
   * covers the credential the old sentence could not have described — the one
   * embedded in a `postgresql://user:pass@host` URL, which lives in `config`
   * and is not `config.password`. Refusing such a URL at the WRITE door remains
   * unruled (#7990) and is deliberately untouched here; hiding it on the way
   * out is a separate act and is what this method owes its callers.
   *
   * The stored record is not modified. Cleartext already at rest stays at rest
   * until the migration this card proposes runs — closing the read path is what
   * stops it being SERVED, not what removes it.
   */
  async getDatasource(name: string): Promise<
    | (Pick<
        StoredDatasource,
        'name' | 'label' | 'driver' | 'schemaMode' | 'config' | 'active' | 'definedIn' | 'ssl' | 'autoConnect' | 'description'
      > & {
        origin: 'code' | 'runtime';
        hasSecret: boolean;
        redactedConfigKeys: string[];
        /** What a delete would be refused for now: the objects it holds, and the packages whose default it is. */
        boundObjects?: string[];
        boundPackages?: string[];
      })
    | undefined
  > {
    const rec = await this.config.getDatasourceRecord(name);
    if (!rec) return undefined;
    const hasSecret = Boolean(rec.external?.credentialsRef);
    const { config, redactedKeys } = redactDatasourceConfig(rec.driver, rec.config);
    return {
      name: rec.name,
      label: rec.label,
      driver: rec.driver,
      schemaMode: rec.schemaMode ?? 'managed',
      config,
      active: rec.active ?? true,
      // [#28633] The other keys the doors now store, so an edit form reads back
      // what was saved. `ssl` is served without its private key, whatever the
      // row holds: the key never leaves this service, as a `config` credential
      // does not (#8081).
      ...(rec.ssl !== undefined ? { ssl: servableSsl(rec.ssl) } : {}),
      ...(rec.autoConnect !== undefined ? { autoConnect: rec.autoConnect } : {}),
      ...(rec.description !== undefined ? { description: rec.description } : {}),
      origin: rec.origin === 'runtime' ? 'runtime' : 'code',
      hasSecret,
      redactedConfigKeys: redactedKeys,
      ...(rec.definedIn ? { definedIn: rec.definedIn } : {}),
      ...(rec.origin === 'runtime' ? await this.boundDetail(name) : {}),
    };
  }

  /** {@link boundTo} for the detail read. A count that failed leaves it out: the edit form still opens. */
  private async boundDetail(name: string): Promise<{ boundObjects?: string[]; boundPackages?: string[] }> {
    try {
      const { objects, defaultOf } = await this.boundTo(name);
      return { ...(objects?.length ? { boundObjects: objects } : {}), ...(defaultOf?.length ? { boundPackages: defaultOf } : {}) };
    } catch (err) {
      this.logger?.warn(`reading the objects on datasource '${name}' failed`, err);
      return {};
    }
  }

  async testConnection(
    input: DatasourceDraft,
    secret?: SecretInput,
    options?: TestConnectionOptions,
  ): Promise<TestConnectionResult> {
    const { failure, ...result } = await this.probeDraft(input, secret);
    if (result.ok || !options) return result;
    const settings = { driver: input?.driver, config: input?.config, secret: secret?.value };
    return { ...result, error: connectionTestSentence({ error: result.error ?? '', failure }, settings, options.locale) };
  }

  /** The probe behind {@link testConnection}, its failure in the driver's own words. */
  private async probeDraft(input: DatasourceDraft, secret?: SecretInput): Promise<ProbeResult> {
    // [#28612] First, and as a refusal (a `400` at the route) rather than a
    // failed probe: the probe below is built from the known keys only, so a
    // top-level `password` or any other key the schema refuses would vanish
    // and the answer would be about a different connection than the one
    // described.
    if (input && typeof input === 'object') {
      this.assertNoUndeclaredTopLevelKey('This connection draft is not a valid datasource.', input);
    }
    if (!input?.driver) {
      return { ok: false, error: 'A driver is required to test a connection.' };
    }
    try {
      assertDriverNotRetired(input);
    } catch (err) {
      return { ok: false, error: thrownRefusalText(err) };
    }
    // Checked BEFORE the probe: a misspelled key makes the driver fall back to
    // its own defaults, so the probe would open a connection to localhost and
    // report a green "Connection successful" for a datasource that points
    // somewhere else entirely — the wizard's version of #4410's core bug.
    try {
      await this.assertValidConfig(input.driver, input.config, input.name);
    } catch (err) {
      return { ok: false, error: thrownRefusalText(err) };
    }
    // [#21058] And the whole record, by the same reasoning one level up: a
    // refinement that reads two fields at once is not seen by the config check,
    // so the probe would report green for a pairing `createDatasource` refuses. Judged on the
    // record a Save would persist, as create judges it, minus the identity the
    // probe does not have.
    //
    // [#28633] And probed from that same record: the projection a Save stores
    // is the one the probe reads, so a test opens TLS exactly as the saved
    // datasource will.
    const draft = this.toRecord({ ...input, name: PROBE_DRAFT_NAME });
    const keyRefusal = inlineSslKeyRefusal('This connection draft is not a valid datasource.', draft);
    if (keyRefusal) return { ok: false, error: datasourceRefusalText(keyRefusal) };
    const refusal = this.recordRefusal(
      this.withSecretBinding({ ...draft, origin: 'runtime' }, secret),
      'This connection draft is not a valid datasource.',
    );
    if (refusal) return { ok: false, error: datasourceRefusalText(refusal) };
    const lendRefusal = await this.connectorLendRefusal({ name: PROBE_DRAFT_NAME, external: input.external } as StoredDatasource);
    if (lendRefusal) return { ok: false, error: datasourceRefusalText(lendRefusal) };
    const queryTimeoutMs = (input.external as { queryTimeoutMs?: number } | undefined)?.queryTimeoutMs;
    try {
      return await this.config.probe({
        driver: draft.driver,
        config: draft.config ?? {},
        secret: secret?.value,
        external: draft.external,
        ...(draft.ssl !== undefined ? { ssl: draft.ssl } : {}),
        ...(typeof queryTimeoutMs === 'number' ? { timeoutMs: queryTimeoutMs } : {}),
      });
    } catch (err) {
      return { ok: false, ...connectionTestFailureOf(err) };
    }
  }

  async createDatasource(
    input: DatasourceDraft,
    secret?: SecretInput,
    landing?: DatasourceCreateLanding,
  ): Promise<DatasourceSummary> {
    this.assertValidName(input?.name);
    assertSecretNotEmpty(`Invalid datasource '${input.name}'.`, secret);
    this.assertNoDraftCredentialsRef(input);
    this.assertNoUndeclaredTopLevelKey(`Invalid datasource '${input.name}'.`, input);
    assertNoInlineSslKey(`Invalid datasource '${input.name}'.`, input);
    if (!input.driver) {
      throw datasourceAdminRefusal({ reason: 'driver_required', message: 'A driver is required to create a datasource.' });
    }
    // Before its config is read: no correction of the config would connect it.
    assertDriverNotRetired(input);
    await this.assertValidConfig(input.driver, input.config, input.name);
    // The wizard is a publish door for `pool` too (#5714). Rejected BEFORE the
    // record is persisted: `tryRegisterPool` swallows its failures into a
    // warning, so a datasource saved with an unhonourable pool would sit in the
    // store with the block still in it, exactly as silently as before.
    assertPoolSupported({ driver: input.driver, pool: input.pool, name: input.name });

    const existing = await this.config.getDatasourceRecord(input.name);
    if (existing) {
      if (existing.origin === 'code' || existing.origin === undefined) {
        throw datasourceAdminRefusal({
          reason: 'code_defined',
          message: `Cannot create datasource '${input.name}': a code-defined datasource owns this name (read-only).`,
        });
      }
      throw datasourceAdminRefusal({ reason: 'already_exists', message: `Datasource '${input.name}' already exists.` });
    }

    const record: StoredDatasource = {
      ...this.toRecord(input),
      origin: 'runtime',
    };
    // [#21058] Before the secret write: a refused record must leave nothing
    // behind, the bound secret included.
    this.assertValidRecord(this.withSecretBinding(record, secret));
    // [ADR-0015 §4.2 · #25277] Same position, same reason: objects can name a
    // datasource before it exists (the save door gives no verdict on a
    // binding whose datasource it cannot see), so a create is judged too.
    await this.assertNoExternalBindingConflict(record);
    // [ADR-0015 D7] Same position: a record that names a connector instance no
    // source can lend leaves nothing behind.
    await this.assertConnectorLendable(record);

    let mintedRef: string | undefined;
    if (secret) {
      mintedRef = await this.config.writeSecret(secret, { name: input.name });
      record.external = { ...(record.external ?? {}), credentialsRef: mintedRef };
    }

    // [ADR-0070 D1, ruling record 7408558495] One write through the kernel
    // save, in the package the request names, stating the reference just
    // minted. A save it refuses (no package named, a package that is not
    // writable, a name taken meanwhile) stores nothing, so the secret sealed
    // for it has no referrer and is taken back out rather than orphaned.
    try {
      await this.config.putDatasourceRecord(record, {
        create: true,
        ...(landing?.package !== undefined ? { packageId: landing.package } : {}),
        ...(mintedRef !== undefined ? { mintedCredentialsRef: mintedRef } : {}),
      });
    } catch (err) {
      if (mintedRef !== undefined) await this.tryRemoveSecret(mintedRef);
      throw err;
    }
    // [#13804] A record born `active: false` gets no live pool. Every other
    // lifecycle path already reads the flag this way — `connectDeclared` skips
    // `active === false` at boot, and boot rehydration filters on
    // `active ?? true` — so this door was the one place a deliberately
    // disabled datasource still came up serving.
    if (record.active !== false) await this.tryRegisterPool(record);
    // [#13805] After the pool seam, whatever it decided: peers converge from
    // the shared record, not from what this replica did with its own pool.
    this.publishDatasourceMutation(record.name);
    return this.toSummary(record);
  }

  async updateDatasource(
    name: string,
    patch: Partial<DatasourceDraft>,
    secret?: SecretInput,
  ): Promise<DatasourceSummary> {
    const existing = await this.config.getDatasourceRecord(name);
    if (!existing) throw datasourceNotFoundError(name);
    if (existing.origin !== 'runtime') {
      throw datasourceAdminRefusal({
        reason: 'code_defined',
        message: `Datasource '${name}' is code-defined and cannot be edited at runtime.`,
      });
    }
    // [#28549 · #28612] Whatever else the patch touches, a `label`/`active`-only
    // edit included: that exemption spares a row stored before a gate, and this
    // judges a key the author is writing now.
    this.assertNoUndeclaredTopLevelKey(`Invalid datasource '${existing.name}'.`, patch);
    assertNoInlineSslKey(`Invalid datasource '${existing.name}'.`, patch);
    assertSecretNotEmpty(`Invalid datasource '${existing.name}'.`, secret);
    this.assertNoUneditableChange(existing, patch);

    // Merge patch over the existing record; `name`/`origin` are never patched
    // (a patch that would change either was refused above).
    // [#28633] Every key the create door stores is patchable the same way
    // ({@link storedDatasourceKeys}); `external` keeps its own rule below.
    const { name: _name, external: _external, ...patched } = storedKeysOf(patch);
    const patchedKeys = Object.keys(patched).concat(patch.external !== undefined ? ['external'] : []);
    const merged: StoredDatasource = {
      ...existing,
      ...(patched as Partial<StoredDatasource>),
      name: existing.name,
      origin: 'runtime',
    };
    if (patch.external !== undefined) {
      // Preserve the existing credentialsRef unless a new secret rewraps it.
      merged.external = { ...patch.external, credentialsRef: existing.external?.credentialsRef };
    }
    // Whether this edit keeps the driver, read the way the kernel save reads
    // it ([#39737] its driver-change retirement): one driver under any of its
    // spellings (`resolveDriverId`), an unresolved (plugin) id compared as
    // written. A respelling (`postgres` → `postgresql`) is the same driver to
    // both halves, so the pool keeps the credential the row keeps.
    const driverUnchanged =
      (resolveDriverId(merged.driver) ?? merged.driver) === (resolveDriverId(existing.driver) ?? existing.driver);
    // A row moves OFF a retired driver here, never onto one. One that is on it
    // already stays editable, its config sent back by the form included: it is
    // never connected, and it must stay possible to rename it or switch it off.
    if (!driverUnchanged) assertDriverNotRetired(merged);
    // [#39737 · #40166] A driver change that omits `config` takes the stored
    // config as the read SERVED it under the old driver, exactly as an edit
    // that sends the served config back: the author never saw the old
    // driver's withheld material and one driver's credential is not evidence
    // about another's. The save then drops each withheld position and names
    // it, and the pool, the row and the registry slot agree. Before the gates
    // below, so they judge the body the author is in effect sending.
    if (patch.config === undefined && !driverUnchanged && existing.config) {
      merged.config = redactDatasourceConfig(existing.driver, existing.config).config;
    }

    // Judged on the MERGED record, but only when this write actually touches
    // the pairing: a new `config`, or a new `driver` that reinterprets the
    // stored one. An edit that renames a datasource or flips `active` must not
    // be blocked by a config it is not touching — a record written before
    // #4410 would otherwise become uneditable, including the `active: false`
    // that takes a misconfigured datasource out of service.
    if (patch.config !== undefined || patch.driver !== undefined) {
      await this.assertValidConfig(merged.driver, merged.config, name);
    }
    // Same judgement, same "only when this write touches the pairing" rule
    // (#5714): a new `pool`, or a new `driver` that reinterprets the stored
    // one. An edit that renames a datasource or flips `active` must not be
    // blocked by a pool block it is not touching — otherwise a record written
    // before this gate becomes uneditable, including the `active: false` that
    // takes it out of service.
    if (patch.pool !== undefined || patch.driver !== undefined) {
      assertPoolSupported({ driver: merged.driver, pool: merged.pool, name });
    }
    // [#21058] The whole merged record, with the binding it will carry — the
    // existing `credentialsRef` (preserved above), or the one a supplied secret
    // is about to write. Before `writeSecret`, so a refusal neither mints a new
    // secret nor unbinds the old one. Skipped only for a `label`/`active`-only
    // write, the exemption the two gates above already make.
    //
    // Judged BEFORE the redacted-credential restore below, for the reason that
    // block states: the subject is what the author wrote, not the stored
    // material the read path withheld from them. The cross-field verdicts do
    // not move across the restore — it grafts back credential keys and swaps a
    // url for its stored twin, which names the same user (`redactUrlPassword`
    // keeps the userinfo username).
    if (secret !== undefined || patchedKeys.some((key) => !RECORD_JUDGE_EXEMPT_PATCH_KEYS.has(key))) {
      this.assertValidRecord(this.withSecretBinding(merged, secret));
      // [ADR-0015 §4.2 · #25277] The merged record against the objects bound
      // to it, under the same condition: a `label`/`active`-only write stays
      // possible on a row that already pairs badly, so it can still be taken
      // out of service. The secret does not move the verdict.
      await this.assertNoExternalBindingConflict(merged);
    }
    // [ADR-0015 D7] Only when this write touches `external`, by the same
    // reasoning: an instance removed from the stack must not make the row's
    // `active: false` unreachable.
    if (patch.external !== undefined) await this.assertConnectorLendable(merged);

    // [#29879] The new secret is sealed BEFORE the rebuild (the rebuild
    // dereferences the merged record's `credentialsRef`), but the working one
    // is retired only once the merged record is stored, below: a rebuild that
    // keeps the previous pool stores nothing, and the binding it keeps must
    // still resolve.
    const prevRef = existing.external?.credentialsRef;
    let newRef: string | undefined;
    if (secret) {
      newRef = await this.config.writeSecret(secret, { name });
      merged.external = { ...(merged.external ?? {}), credentialsRef: newRef };
    }

    // Carry forward the credential material `getDatasource()` redacts (#8081)
    // — AFTER the gate above, and only when this patch is round-tripping the
    // same driver's config back.
    //
    // After, because the two judgements have different subjects. The gate
    // judges what the AUTHOR wrote, and #8078's refusal of an inline credential
    // is aimed at exactly that. This restore replaces material the author never
    // saw, was never offered the chance to write, and is not asking to change;
    // running the gate over it would refuse a legacy row for the contents of
    // its own stored config and make `active: false` — the way a misconfigured
    // datasource is taken out of service — unreachable on the rows most likely
    // to need it. Same shape as the `credentialsRef` preserved a few lines up,
    // which is likewise carried across a patch without being re-judged.
    //
    // Only when the driver is unchanged (`driverUnchanged` above, the kernel
    // save's reading of the same question): a patch that re-points a datasource at
    // a different driver is rewiring the connection, and one driver's stored
    // credential is not evidence about another's.
    //
    // This preserves cleartext already at rest; it does not create any. Getting
    // that cleartext OUT of the store is the migration this card proposes
    // (scope item 3) and is deliberately not attempted here — a write path that
    // quietly dropped a credential the operator still depends on would be the
    // destructive sweep that decision is reserved for.
    //
    // The same split holds at the kernel save the record is stored through:
    // it is sent the body a read serves (`servedForm`, below), so its schema
    // judges what the author wrote and its own carry-forward puts the withheld
    // material back after every gate. This restore is what the POOL is built
    // from; the kernel's is what is stored.
    if (patch.config !== undefined && driverUnchanged) {
      merged.config = restoreRedactedConfig(existing.driver, merged.config, existing.config, {
        sent: merged.external,
        stored: existing.external,
      });
    }
    // [#28633] The same carry-forward for the one `ssl` member a read withholds:
    // a patched `ssl` block without a private key (what `getDatasource()`
    // served) keeps the stored one. This door never takes a new one
    // ({@link assertNoInlineSslKey}), so it preserves a key already at rest and
    // creates none.
    const storedKey = existing.ssl?.[SSL_PRIVATE_KEY];
    if (patch.ssl !== undefined && storedKey !== undefined && merged.ssl && !(SSL_PRIVATE_KEY in merged.ssl)) {
      merged.ssl = { ...merged.ssl, [SSL_PRIVATE_KEY]: storedKey };
    }

    // [#13804] What "Save" means for the LIVE pool, decided by what actually
    // changed — never unconditionally. The old tail called `registerPool` on
    // every update, and the connect path's idempotency guard turned that into
    // `already-registered` while a driver held the name: the merged record was
    // persisted, the pool built from the OLD record kept serving, and
    // `toSummary` reported the ORIGINAL connect's retained `connected` — a
    // successful save describing a pool the record no longer declares.
    //
    // Ruled decision tree (triage on the card):
    //  - a connectivity-bearing field changed (`driver` / `config` /
    //    `external` incl. `credentialsRef` / `pool` / `schemaMode` / `active`
    //    — the reading behind the set lives on
    //    `datasourceConnectivityChanged`) → rebuild
    //    in place, keeping the old pool if the rebuild fails;
    //  - `active: false` → tear the pool down: an explicitly disabled
    //    datasource must stop serving (matching boot, where it is never
    //    connected at all);
    //  - nothing connectivity-bearing changed (a label edit) → the plain
    //    idempotent register, exactly as before: no eviction, no rebuild, no
    //    connection churn — and its retry-a-broken-pool side effect (a no-op
    //    edit re-attempting a pool that failed at boot) is preserved.
    //
    // A supplied `secret` counts as a connectivity change the record diff
    // cannot see: a rewrap-in-place keeps the `credentialsRef` string while
    // changing the credential it dereferences to, and the pool reads the
    // credential only at build time.
    //
    // [#29879] The rebuild runs BEFORE the record is stored, and a rebuild
    // that keeps the previous pool stores nothing: not the record, not the
    // new `credentialsRef`, not any other key of this patch. The answer says
    // the new configuration is NOT in force, so the stored record has to be
    // the one still serving, or the next restart connects the configuration
    // that just failed — with the working credential already removed. One
    // write path: the record is stored once, after the pool settles, and the
    // working secret is retired only after that write.
    const rebuildNeeded = secret !== undefined || datasourceConnectivityChanged(existing, merged);
    let rebuilt = false;
    if (merged.active !== false && rebuildNeeded) {
      const { previousPoolKept } = await this.tryReregisterPool(existing, merged);
      if (previousPoolKept) {
        await this.discardUnstoredSecret(name, newRef, prevRef);
        // Nothing was stored, so there is nothing for a peer to converge on.
        return this.toSummary(existing);
      }
      rebuilt = true;
    }

    let dropped: string[] = [];
    try {
      // The body a read serves, so the kernel save judges what the author
      // wrote and carries the withheld credential material forward after its
      // gates (#8154); `merged`, credential included, is what the pool above
      // was built from. [ruling record 7416154891] A body binding a credentials
      // reference has the driver's inline credential slot dropped instead, and
      // the save names it, so this answer does too.
      const saved = await this.config.putDatasourceRecord(merged, {
        servedForm: true,
        ...(patch.config !== undefined ? { sentConfig: patch.config } : {}),
        ...(newRef !== undefined ? { mintedCredentialsRef: newRef } : {}),
      });
      dropped = saved?.droppedWithheldKeys ?? [];
    } catch (err) {
      // [#29879] The stored record is still `existing`, so the pool serves it
      // again: a pool left on the configuration the save refused would serve
      // what no record declares, on a secret removed just below.
      if (rebuilt) await this.convergePoolToStored(existing, merged);
      // The stored record still names the working secret; the one sealed for
      // this write has no referrer, so take it back out rather than orphan it.
      if (newRef && newRef !== prevRef) await this.tryRemoveSecret(newRef);
      throw err;
    }
    if (newRef && prevRef && prevRef !== newRef) await this.tryRemoveSecret(prevRef);

    if (merged.active === false) {
      if (rebuildNeeded) await this.tryUnregisterPool(name);
    } else if (!rebuildNeeded) {
      await this.tryRegisterPool(merged);
    }
    // [#13805] Unconditionally — a label-only edit included. The peer, not the
    // signal, decides whether anything connectivity-bearing changed, by the
    // same `datasourceConnectivityChanged` reading this door just applied.
    this.publishDatasourceMutation(name);
    const summary = this.toSummary(merged);
    return dropped.length > 0 ? { ...summary, droppedWithheldKeys: dropped } : summary;
  }

  /**
   * [#29879] Take back the secret an update sealed for a configuration that
   * never came into force. A binder that mints a fresh reference per write
   * (the shipped `sys_secret` binder) leaves the working row untouched, so
   * removing the new one restores the stored binding exactly. A binder that
   * rewrites in place under the SAME reference has already overwritten the
   * working credential: that row is the binding the stored record still
   * names, so it is never removed, and the loss is said once, at `error`.
   */
  private async discardUnstoredSecret(name: string, newRef: string | undefined, prevRef: string | undefined): Promise<void> {
    if (!newRef) return;
    if (newRef !== prevRef) {
      await this.tryRemoveSecret(newRef);
      return;
    }
    this.logger?.error?.(
      `datasource '${name}': the new secret did not connect and the previous pool was kept, but the `
        + `secret store rewrote credential '${newRef}' in place, so the stored record now names the `
        + 'credential that failed and the datasource will not connect after a restart. Send the working '
        + 'credential again as `secret` to restore it.',
    );
  }

  /**
   * [#6504] Remove a runtime datasource, refusing when the bound-object count
   * behind the safety guard cannot be trusted.
   *
   * ## Why this consumer is GATING as well as mis-describing
   *
   * The card's sweep classifies each `list()`/`listObjects()` consumer by what
   * it does with a possibly-short answer. Most publish a snapshot and are right
   * unchanged. This one takes a **count** — the strongest positive claim a read
   * can make — and spends it as the sole guard over an irreversible operation:
   * the record is deleted and, on a ref-bearing row, the secret is unbound
   * behind it. A loader outage makes `countBoundObjects` under-report, and its
   * worst value is the benign-looking one: `0` is precisely "nothing is bound",
   * so the guard does not merely mis-state, it OPENS.
   *
   * ## The direction of the refusal
   *
   * Withholding the destructive act is the plural analogue of the
   * `objectstack://objects` fix, which withholds the `totalCount` claim while
   * still serving every object it could read. Here there is no data to keep
   * serving — the "answer" IS the deletion — so the honest response is to make
   * none: refuse, name the outage, and let the operator retry once the loaders
   * are back. It is fully reversible in a way the deletion is not, and a
   * transient dependency outage is exactly the condition a 503 exists for.
   *
   * ⛔ Not a blanket "refuse whenever the metadata service is unhappy": a host
   * without {@link DatasourceAdminServiceConfig.countBoundObjectsDiagnosed}
   * behaves exactly as before, because a service that cannot report the
   * distinction reports nothing degraded — the same optionality
   * `IMetadataService.listDiagnosed` itself carries.
   */
  async removeDatasource(name: string): Promise<void> {
    const existing = await this.config.getDatasourceRecord(name);
    if (!existing) throw datasourceNotFoundError(name);
    if (existing.origin !== 'runtime') {
      throw datasourceAdminRefusal({
        reason: 'code_defined',
        message: `Datasource '${name}' is code-defined and cannot be removed at runtime.`,
      });
    }

    const held = await this.boundRefusal(name);
    if (held) throw held;

    await this.config.deleteDatasourceRecord(name);
    if (existing.external?.credentialsRef) await this.tryRemoveSecret(existing.external.credentialsRef);
    await this.tryUnregisterPool(name);
    // [#13805] The propagation half #13578 declared out of scope: the eviction
    // above recovers THIS replica; the signal lets every other replica re-read
    // the (now absent) shared record and evict its own copy of the driver.
    this.publishDatasourceMutation(name);
  }

  /** What the host counts on `name`, in the one shape the guard and the detail read. */
  private async boundTo(name: string, leaving?: readonly string[]): Promise<BoundObjects> {
    return this.config.countBoundObjectsDiagnosed
      ? this.config.countBoundObjectsDiagnosed(name, leaving)
      : { count: await this.config.countBoundObjects(name), degraded: false, errors: [] };
  }

  /** The refusal {@link removeDatasource} owes while objects are on `name`; its docblock says why. */
  private async boundRefusal(name: string, leaving?: readonly string[]): Promise<DeclaredRefusal | undefined> {
    const bound = await this.boundTo(name, leaving);
    if (bound.degraded) {
      return metadataIncompleteError(
        `Cannot remove datasource '${name}': the metadata service could not be fully read, so the `
          + `number of objects bound to it is unknown (${bound.count} counted from the objects that `
          + 'WERE readable — the true number can only be higher). Removing it now could orphan '
          + 'objects that are still bound. Retry once the metadata service is reachable.',
        bound.errors,
      );
    }

    // [#30444] One read: the count in the message and the names in `details`
    // both come from `bound`, so they cannot disagree.
    return bound.count > 0 ? boundObjectsError(name, bound.count, bound.objects, bound.defaultOf) : undefined;
  }

  /**
   * What {@link removeDatasource} would refuse about the objects of `name`, for
   * the metadata door, whose delete removes the same row
   * (`protocol-datasource-removal.ts` in `@objectstack/metadata-protocol`). A
   * name that is not stored here, or that code defines, is that door's own
   * business: removing a stored row under a code name repairs it.
   *
   * `leaving` is the packages an uninstall takes away with the datasource: their
   * own objects go too, so they hold nothing. A datasource one of them declares
   * in code goes as well, so it is judged like a stored one.
   */
  async removalRefusal(name: string, leaving?: readonly string[]): Promise<DeclaredRefusal | undefined> {
    const existing = await this.config.getDatasourceRecord(name);
    if (!existing) return undefined;
    const owner = (existing as { _packageId?: unknown })._packageId;
    const goes = existing.origin === 'runtime' || (typeof owner === 'string' && leaving?.includes(owner));
    return goes ? this.boundRefusal(name, leaving) : undefined;
  }

  /**
   * Re-home one runtime datasource's stored cleartext credential into
   * `sys_secret` (#8155) — the execution half of
   * {@link planCredentialMigration}.
   *
   * ## Ordering: durable secret first, cleartext removed last
   *
   * The card's hard requirement is that a crash must never leave the row
   * credential-less. The sequence here is bind → **read the secret back** →
   * one record write that adds the ref and drops the inline key together:
   *
   *  - Crash before the record write ⇒ the stored row is untouched and keeps
   *    working on its inline credential.
   *  - Crash after it ⇒ the row references a secret this run has already proved
   *    readable.
   *
   * ⛔ It deliberately does NOT write the ref first in a separate step and drop
   * the key in a second, which is the shape "durably written before" first
   * suggests. Measured reason: the connect path is fail-closed on a
   * `credentialsRef` (`failed-credentials` when it cannot resolve, ADR-0062 D3)
   * and never falls back to `config`, so a row carrying an unverified ref
   * ALONGSIDE its cleartext is not a safe intermediate state — it is a broken
   * datasource with a cleartext credential the connect path will not read. The
   * read-back is what makes the single write safe, and it is a stronger
   * durability proof than a write ordering: it is the same decrypt the connect
   * path will perform.
   *
   * ## Idempotency
   *
   * Compare-before-write, the discipline PR #8114's `headersPatch` established
   * after the orphan accumulation measured on #8103: a row that already
   * references a secret is never bound again. Re-running on a migrated row
   * writes nothing and returns `already-bound`; a row that still holds the
   * inline copy beside an existing ref has the copy dropped, reusing that ref.
   * The only window this cannot close is a process crash between the
   * `sys_secret` insert and the record write — the failure paths unbind the
   * secret they just minted, but a hard crash leaves one orphan row, which is
   * #8103's territory and not re-decided here.
   *
   * ## What it does not touch
   *
   * The live pool is left alone. The credential VALUE is unchanged — only where
   * it is read from moves — and `DatasourceConnectionService.connect()` is
   * idempotent for an already-registered driver, so re-registering would churn
   * a working connection to no effect.
   */
  async migrateCredential(name: string): Promise<CredentialMigrationResult> {
    const existing = await this.config.getDatasourceRecord(name);
    if (!existing) throw datasourceNotFoundError(name);

    const plan = planCredentialMigration(existing);
    if (plan.action === 'refuse') {
      return { name, status: 'refused', reason: plan.reason, remedy: plan.remedy };
    }
    if (plan.action === 'none') {
      return { name, status: plan.status, ...withRemaining(plan.remaining) };
    }

    // The secret store's READ side is a precondition, not a nicety — see
    // `readSecret` on the config type.
    if (!this.config.readSecret) {
      return this.refuse(
        name,
        'This host has no readable secret store wired (the secret binder exposes no `resolve`), so a '
          + 'bound credential could not be verified — and the connect path refuses a `credentialsRef` '
          + 'it cannot resolve, which would take this datasource out of service.',
        'Wire a SecretBinder with `resolve` (CryptoProvider + `sys_secret`) into '
          + 'DatasourceAdminServicePlugin, then run this action again.',
      );
    }

    if (plan.action === 'drop-inline') {
      // Never mint a second secret for a row that already references one. The
      // inline copy is the last cleartext copy, so it is dropped only once the
      // existing ref is proved resolvable.
      const resolved = await this.tryReadSecret(plan.credentialsRef);
      // [#29069] An empty credential is told apart from one that is gone, in
      // the connect path's wording (`DatasourceConnectionService.connect`'s
      // `secret === ''` branch): a row sealed empty before the admin doors
      // refused an empty `secret` decrypts to ''. The outcome is the same
      // refusal — dropping the inline copy would leave nothing that works.
      if (resolved === '') {
        return this.refuse(
          name,
          `Datasource '${name}' already references a stored secret, but credential `
            + `'${plan.credentialsRef}' is empty (its sys_secret row holds an empty value). Removing the `
            + 'inline credential would leave this datasource with no working credential at all.',
          'Re-enter the credential in the connection form\'s secret field to set the datasource\'s '
            + 'secret again — that rebinds it and replaces the empty one; the inline copy can then be removed.',
        );
      }
      if (resolved == null) {
        return this.refuse(
          name,
          `Datasource '${name}' already references a stored secret, but it could not be resolved or `
            + 'decrypted (a missing `sys_secret` row, or a changed encryption key). Removing the inline '
            + 'credential would leave this datasource with no working credential at all.',
          'Re-enter the credential in the connection form\'s secret field — that rebinds it and '
            + 'replaces the unresolvable reference; the inline copy can then be removed.',
        );
      }
      // [ruling record 7416154891] The served form: the bound reference
      // retires the inline slot at the kernel save, and every other withheld
      // key (the `remaining` aliases) is carried forward after its gates.
      await this.config.putDatasourceRecord(withoutConfigKey(existing, plan.key), { servedForm: true });
      this.logger?.info?.(
        `datasource '${name}': dropped inline 'config.${plan.key}' — the credential is already bound`,
      );
      return {
        name,
        status: 'migrated',
        migratedKey: plan.key,
        reusedExistingSecret: true,
        ...withRemaining(plan.remaining),
      };
    }

    const credentialsRef = await this.config.writeSecret({ value: plan.value }, { name });
    const readBack = await this.tryReadSecret(credentialsRef);
    if (readBack !== plan.value) {
      // The secret is not durably readable, so the cleartext stays exactly
      // where it is. Take the unusable row back out rather than leaving the
      // orphan #8103 measured.
      await this.tryRemoveSecret(credentialsRef);
      return this.refuse(
        name,
        `The credential for datasource '${name}' was written to the secret store but did not read back `
          + 'identically, so it is not durably recoverable. Nothing was changed: the stored credential is '
          + 'untouched and the datasource keeps working.',
        'Check the secret store (`sys_secret` writability, the crypto provider\'s key material), then '
          + 'run this action again.',
      );
    }

    const migrated: StoredDatasource = {
      ...withoutConfigKey(existing, plan.key),
      external: { ...(existing.external ?? {}), credentialsRef },
    };
    try {
      await this.config.putDatasourceRecord(migrated, { servedForm: true, mintedCredentialsRef: credentialsRef });
    } catch (err) {
      // The record still holds the cleartext and still works; the secret we
      // just minted has no referrer, so remove it rather than orphan it.
      await this.tryRemoveSecret(credentialsRef);
      throw err;
    }
    this.logger?.info?.(
      `datasource '${name}': credential re-homed from 'config.${plan.key}' into the secret store`,
    );
    return {
      name,
      status: 'migrated',
      migratedKey: plan.key,
      reusedExistingSecret: false,
      ...withRemaining(plan.remaining),
    };
  }

  // --- internals -----------------------------------------------------------

  /** A refusal that leaves everything at rest exactly as it was. */
  private refuse(name: string, reason: string, remedy: string): CredentialMigrationResult {
    return { name, status: 'refused', reason, remedy };
  }

  /** Read a secret back, treating any failure as "not readable". */
  private async tryReadSecret(credentialsRef: string): Promise<string | undefined> {
    try {
      return await this.config.readSecret?.(credentialsRef);
    } catch (err) {
      this.logger?.warn?.(`readSecret('${credentialsRef}') failed`, err);
      return undefined;
    }
  }

  /**
   * Reject a `config` that does not satisfy its driver's contract (#4410).
   *
   * The wizard is the OTHER authoring surface for a datasource, and it does not
   * reach `DatasourceSchema`: `createDatasource` writes through
   * `metadata.register`, whose validation is a structural `name`/`label` check,
   * not a zod parse. So a `config` typed into the Setup form was accepted here
   * even after the spec gate landed — the same silent acceptance, one door
   * along. Both doors now consult the same registry.
   *
   * A driver the platform ships no contract for passes untouched, matching the
   * spec gate's boundary rather than inventing a stricter one for the UI.
   *
   * [#30331] A SQLite `config.filename` that is neither `:memory:` nor a
   * usable file path is refused here too, in the same envelope: the contract
   * types it as a string, and this is the one judgement the test, the create
   * and the update doors share (see {@link sqliteDatabaseFilenameIssue}).
   */
  private async assertValidConfig(driver: string, config: unknown, name: string | undefined): Promise<void> {
    const result = validateDriverConfig(driver, config);
    const issues = result.known
      ? result.issues.map((issue) => (issue.path.length ? `config.${issue.path.join('.')}: ${issue.message}` : issue.message))
      : [];
    if (issues.length === 0) {
      // Which file first: the next judgement says what is on the disk.
      const filenameIssue = this.config.fileRefusal?.({ name, driver, config })
        ?? await sqliteDatabaseFilenameIssue(driver, config);
      if (filenameIssue) issues.push(filenameIssue);
    }
    if (issues.length === 0) return;
    throw datasourceAdminRefusal(listedRefusal('invalid_config', `Invalid configuration for driver '${driver}'`, issues));
  }

  /**
   * Judge a record as it will be persisted against `DatasourceSchema` — the
   * contract the build door (`os build`) and the meta door
   * (`PUT /api/v1/meta/datasource/:name`) already enforce (#21058).
   *
   * {@link assertValidConfig} sees `config` alone, so every refinement that
   * reads two fields at once never ran here: a mongo `config.url` naming no
   * user (or a composed config with no `username`) beside a bound
   * `external.credentialsRef` — a pair whose secret the driver factory never
   * reads — and `schemaMode: 'external'` with no `external` block. The admin
   * door accepted both, and the meta read path reported the stored row
   * `valid: false` from then on.
   *
   * The WHOLE schema is parsed, deliberately, not a picked subset of its
   * refinements: zod runs a refinement only once the record has parsed
   * structurally, so a record that fails structurally (no `config`, a pool key
   * the schema does not declare) would otherwise skip the very refinements
   * this judges. ⛔ No refinement is restated here; the spec is the one copy.
   *
   * @returns the refusal message, or `undefined` when the record is valid.
   */
  private recordRefusal(record: StoredDatasource, heading: string): DatasourceRefusalParts | undefined {
    const result = DatasourceSchema.safeParse(record);
    if (result.success) return undefined;
    const detail = result.error.issues
      .map((issue) => (issue.path.length ? `${issue.path.join('.')}: ${issue.message}` : issue.message));
    return listedRefusal('invalid_record', refusalLead(heading).slice(0, -1), detail);
  }

  /** {@link recordRefusal} for a write door: refuses by throwing (a `400` at the route). */
  private assertValidRecord(record: StoredDatasource): void {
    const refusal = this.recordRefusal(record, `Invalid datasource '${record.name}'.`);
    if (refusal) throw datasourceAdminRefusal(refusal);
  }

  /**
   * [ADR-0015 §4.2 · #25277] Why `record` cannot be stored as it is: it is
   * managed (`schemaMode: 'managed'`, or none, the spec default) while objects
   * bind it with `external`. `undefined` when no such object exists.
   *
   * The metadata save door refuses this pair on `PUT /api/v1/meta/datasource`
   * (`externalBindingSaveRefusal` in `@objectstack/metadata-protocol`). This
   * door writes the datasource without entering that one, so it asks the same
   * spec predicate, {@link externalBindingDatasourceRefusal}, the way that
   * door's datasource half asks it: once per object bound with `external`, and
   * only the `managed` verdict counts. A binding on the primary datasource is a
   * fact about the object alone, and this door never writes `default`. ⛔ Never
   * a restatement of the rule: the predicate is its one copy, and its message
   * names the object, the rule and the fix.
   */
  private async boundExternalRefusal(record: StoredDatasource): Promise<DatasourceRefusalParts | undefined> {
    const findings: string[] = [];
    const objects: string[] = [];
    for (const object of await this.config.listObjectsBoundTo(record.name)) {
      const refusal = externalBindingDatasourceRefusal(object.name, object.external, record.name, record);
      if (refusal?.shape === 'managed') {
        findings.push(`schemaMode: ${refusal.message}`);
        objects.push(String(object.name));
      }
    }
    if (findings.length === 0) return undefined;
    return {
      reason: 'external_binding_conflict',
      message:
        `Invalid datasource '${record.name}': it is managed, and ${objects.length} object(s) bind it with \`external\`.`,
      hint: findings.join('\n'),
      extra: { objects: [...objects].sort() },
    };
  }

  /** {@link boundExternalRefusal} for a write door: refuses by throwing (a `400` at the route). */
  private async assertNoExternalBindingConflict(record: StoredDatasource): Promise<void> {
    const refusal = await this.boundExternalRefusal(record);
    if (refusal) throw datasourceAdminRefusal(refusal);
  }

  /**
   * [ADR-0015 D7] Why `record`'s `external.connector` cannot borrow a
   * credential, or `undefined` when it names none or can. The reason is the
   * one the connect path would record ({@link DatasourceAdminServiceConfig.connectorRefusal}).
   */
  private async connectorLendRefusal(record: StoredDatasource): Promise<DatasourceRefusalParts | undefined> {
    const connector = borrowedConnectorOf(record.external);
    if (connector === undefined) return undefined;
    const reason = this.config.connectorRefusal
      ? await this.config.connectorRefusal(connector)
      : `this datasource borrows the credential of connector instance '${connector}' (external.connector), but this `
        + 'host lends no connector credentials.';
    if (reason === undefined) return undefined;
    return {
      reason: 'connector_not_lendable',
      message: `Invalid datasource '${record.name}': connector instance '${connector}' (\`external.connector\`) lends no credential.`,
      hint: `external.connector: ${reason}`,
      extra: { connector },
    };
  }

  /** {@link connectorLendRefusal} for a write door: refuses by throwing (a `400` at the route). */
  private async assertConnectorLendable(record: StoredDatasource): Promise<void> {
    const refusal = await this.connectorLendRefusal(record);
    if (refusal) throw datasourceAdminRefusal(refusal);
  }

  /** `record` as the record judgement must see it: with the binding `secret` will create, when one is supplied. */
  private withSecretBinding(record: StoredDatasource, secret: SecretInput | undefined): StoredDatasource {
    return secret ? withPendingSecretRef(record) : record;
  }

  private assertValidName(name: string | undefined): void {
    if (!name || !NAME_RE.test(name)) {
      throw datasourceAdminRefusal({
        reason: 'invalid_name',
        message: `Invalid datasource name '${name ?? ''}': must match /^[a-z_][a-z0-9_]*$/.`,
      });
    }
    // Host-owned reserved name (#3826): the runtime declares and connects
    // `default` itself (DefaultDatasourcePlugin); a runtime-created pool under
    // that name would shadow the primary datasource's row and confuse routing.
    if (name === 'default') {
      throw datasourceAdminRefusal({
        reason: 'reserved_name',
        message: `Datasource name 'default' is reserved for the host's primary datasource. Pick another name.`,
      });
    }
    // Route-shadowed names (#29164): a literal the admin registrar mounts beside
    // a same-method `/datasources/:name` route captures that path first, so a
    // datasource of that name could never be read through its by-name door
    // (`GET /datasources/drivers` is the driver catalog, not the edit form's
    // detail read). The list is the one the registrar mounts from.
    if (ROUTE_SHADOWED_DATASOURCE_NAMES.includes(name)) {
      throw datasourceAdminRefusal({
        reason: 'reserved_name',
        message: `Datasource name '${name}' is reserved by the datasource admin API. Pick another name.`,
        hint:
          `The datasource admin API serves its own route at '/datasources/${name}', so a datasource of that name `
          + 'could never be read by name.',
      });
    }
  }

  /**
   * [#27722] The #27582 rule at this door: a write may only seal a new value or
   * keep its own record's stored reference. A create has no record of its own,
   * so the only `external.credentialsRef` it stores is the one a supplied
   * `secret` is bound under, and a draft that names one is refused. One answer
   * whatever it names: the message names the key and never its value, and
   * nothing about the reference is looked up. Thrown before anything is
   * written (a `400` at the route).
   *
   * An update has a reference of its own, which a patch may repeat:
   * {@link assertNoUneditableChange} refuses any other.
   */
  private assertNoDraftCredentialsRef(input: DatasourceDraft): void {
    const external = input.external as { credentialsRef?: unknown } | undefined;
    if (external?.credentialsRef === undefined) return;
    throw datasourceAdminRefusal({
      reason: 'credentials_ref_on_create',
      message:
        `Invalid datasource '${input.name}': \`external.credentialsRef\` is not accepted on create. Nothing was written.`,
      hint:
        'It names a credential already stored, and only the reference this door binds a supplied `secret` under can '
        + 'be stored on a new datasource. Send the credential as `secret`, and leave `external.credentialsRef` out.',
    });
  }

  /**
   * [#42847] Refuse an edit that would change what an edit never changes: the
   * record's `name`, its `origin`, or the credential reference it holds. Each
   * used to be dropped, and the door answered `200` over a record that had not
   * moved. A patch that repeats the stored value (a client sending back what it
   * read) asks for no change and stays accepted.
   *
   * One answer whatever reference is named, and never its value, as
   * {@link assertNoDraftCredentialsRef} answers a create.
   */
  private assertNoUneditableChange(existing: StoredDatasource, patch: Partial<DatasourceDraft>): void {
    const sent = patch as { name?: unknown; origin?: unknown; external?: { credentialsRef?: unknown } | null };
    const ref = sent.external?.credentialsRef;
    const refused: Array<readonly [key: string, remedy: string]> = [];
    if (sent.name !== undefined && sent.name !== existing.name) {
      refused.push(['name', 'A datasource is not renamed: create one under the new name, and leave `name` out here.']);
    }
    if (sent.origin !== undefined && sent.origin !== existing.origin) {
      refused.push(['origin', 'The server records where a datasource was defined; leave `origin` out.']);
    }
    if (ref !== undefined && ref !== existing.external?.credentialsRef) {
      refused.push([
        'external.credentialsRef',
        'An edit keeps the credential the datasource holds. To replace it, send the new credential as `secret`, '
        + 'and leave `external.credentialsRef` out.',
      ]);
    }
    if (refused.length === 0) return;
    const keys = refused.map(([key]) => key);
    throw datasourceAdminRefusal({
      reason: 'not_editable',
      message: `Invalid datasource '${existing.name}': an edit cannot change ${keys.map((key) => `\`${key}\``).join(', ')}. Nothing was written.`,
      hint: refused.map(([key, remedy]) => `${key}: ${remedy}`).join('\n'),
      extra: { keys },
    });
  }

  /**
   * [#28549 · #28612] Refuse a body that carries a top-level key
   * `DatasourceSchema` does not declare: a credential (`password`, a
   * `connectionString` with URL userinfo), a connection key one level too high
   * (`url`, `host`, …), an alias (`type`), a retired block, or any unknown key.
   * The record and the probe are built from the known keys only, so such a key
   * would vanish and the door answer success (or probe) over a datasource
   * other than the one described, while the build door refuses it by name.
   *
   * The key set and the prescription are `DatasourceSchema`'s own: the body's
   * key names, each with `null` for its value, are parsed through the strict
   * shape and only its root `unrecognized_keys` refusal is kept, the one
   * `os compile` prints. A key the schema declares passes here even when the
   * projection leaves it out (`origin`, `description`, …). Only key names are
   * judged, never values, so the answer cannot echo a credential. ⛔ No key
   * list or prescription is restated here; the spec is the one copy. Thrown
   * before anything is read, written or probed (a `400` at the route).
   *
   * `secret` never reaches this check: the route splits it off the body
   * (`splitSecret`) before the service sees the draft, and it stays the one
   * credential channel.
   */
  private assertNoUndeclaredTopLevelKey(heading: string, body: object): void {
    const present = Object.keys(body).filter((key) => (body as Record<string, unknown>)[key] !== undefined);
    if (present.length === 0) return;
    const result = DatasourceSchema.safeParse(Object.fromEntries(present.map((key) => [key, null])));
    const refused = result.success
      ? []
      : result.error.issues.filter((issue) => issue.code === 'unrecognized_keys' && issue.path.length === 0);
    if (refused.length === 0) return;
    // Key NAMES only, never values: the line cannot echo a credential.
    const keys = refused.flatMap((issue) => (issue as { keys?: string[] }).keys ?? []);
    const named = `${refusalLead(heading)} unrecognized key(s) ${keys.map((key) => `\`${key}\``).join(', ')}.`;
    throw datasourceAdminRefusal({
      reason: 'undeclared_key',
      message: named.length <= DATASOURCE_REFUSAL_MESSAGE_MAX
        ? named
        : `${refusalLead(heading)} ${keys.length} unrecognized key(s).`,
      hint: refused.map((issue) => issue.message).join('\n'),
      extra: { keys },
    });
  }

  /**
   * The record a create stores and a probe reads: the draft's members under
   * every key `DatasourceSchema` declares, minus the server-stamped ones
   * ({@link storedDatasourceKeys}). `name` and `driver` are always present.
   */
  private toRecord(input: DatasourceDraft): StoredDatasource {
    return { ...storedKeysOf(input), name: input.name, driver: input.driver } as StoredDatasource;
  }

  private toSummary(record: StoredDatasource): DatasourceSummary {
    // Returned from create/update, i.e. right after `tryRegisterPool` — so the
    // connect verdict for this write is already recorded and worth reporting:
    // a "Save" that silently failed to open the pool is exactly the case the
    // wizard must not present as success (framework#3827).
    const state = this.config.connectionStates?.().find((s) => s.name === record.name);
    const status = summaryStatus(state?.availability);
    return {
      name: record.name,
      label: record.label,
      driver: record.driver,
      schemaMode: record.schemaMode ?? 'managed',
      origin: record.origin ?? 'runtime',
      active: record.active ?? true,
      status,
      ...(status !== 'ok' && status !== 'unvalidated' && state?.reason
        ? { statusReason: state.reason }
        : {}),
    };
  }

  private async tryRegisterPool(record: StoredDatasource): Promise<void> {
    try {
      await this.config.registerPool?.(record);
    } catch (err) {
      this.logger?.warn(`registerPool('${record.name}') failed`, err);
    }
  }

  /**
   * Put the live pool back on the stored record after a save refused the one
   * it was just rebuilt from. Through the host's `convergePool`, which reads
   * the stored row (still `stored`) and rebuilds, keeps or evicts by the same
   * decision table a peer's write converges with; a host without that seam
   * gets the same answer from the record in hand. Degrade-not-throw: the
   * refusal is what the caller rethrows.
   */
  private async convergePoolToStored(stored: StoredDatasource, refused: StoredDatasource): Promise<void> {
    try {
      if (this.config.convergePool) await this.config.convergePool(stored.name);
      else if (stored.active === false) await this.tryUnregisterPool(stored.name);
      else await this.tryReregisterPool(refused, stored);
    } catch (err) {
      this.logger?.warn(`convergePool('${stored.name}') after a refused save failed`, err);
    }
  }

  /**
   * [#13804] The in-place rebuild, degrade-not-throw like its siblings. A host
   * without the `reregisterPool` seam falls back to the plain register: its
   * idempotency guard keeps the incumbent pool, which is the pre-#13804
   * behaviour and the safe direction — a fallback that instead tore down and
   * re-registered would honour the rebuild but lose the "keep the old pool on
   * failure" half of the ruling.
   */
  private async tryReregisterPool(
    previous: StoredDatasource,
    next: StoredDatasource,
  ): Promise<{ previousPoolKept: boolean }> {
    if (!this.config.reregisterPool) {
      await this.tryRegisterPool(next);
      return { previousPoolKept: false };
    }
    try {
      const outcome = await this.config.reregisterPool(previous, next);
      return { previousPoolKept: outcome?.previousPoolKept === true };
    } catch (err) {
      this.logger?.warn(`reregisterPool('${next.name}') failed`, err);
      return { previousPoolKept: false };
    }
  }

  private async tryUnregisterPool(name: string): Promise<void> {
    try {
      await this.config.unregisterPool?.(name);
    } catch (err) {
      this.logger?.warn(`unregisterPool('${name}') failed`, err);
    }
  }

  private async tryRemoveSecret(credentialsRef: string): Promise<void> {
    try {
      await this.config.removeSecret?.(credentialsRef);
    } catch (err) {
      this.logger?.warn(`removeSecret('${credentialsRef}') failed`, err);
    }
  }
}
