// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';
import { strictObject } from '../shared/strict-object';
import { MetadataProtectionFields } from '../kernel/metadata-protection.zod';
import { CODE_DEFINED_CREDENTIAL_ROUTE, urlUserinfoUsername } from './driver/common.zod';
import {
  DATABASE_DRIVER_SELECTION_IDS,
  isFederationOnlyDriver,
  RETIRED_DRIVER_ID_GUIDANCE,
  resolveDriverId,
  validateDriverConfig,
} from './driver/config-registry.zod';

/*
 * ── Unknown-key strictness (#4001 data step, closed out by #4410) ───────────
 *
 * Every AUTHORING shape in this module is `.strict()`. `datasource` is a
 * registered metadata type (BUILTIN_METADATA_TYPE_SCHEMAS), so one shape backs
 * `defineDatasource()`, `defineStack({ datasources })`, the
 * `/api/v1/meta/datasource` endpoint, and the Setup → Datasources form.
 *
 * `config` stays `z.record` HERE, because it is per-driver by construction: a
 * sqlite `filename` and a postgres `host`/`port` share no shape. What it no
 * longer is, is unchecked. Since #4410 the refinement on
 * {@link DatasourceSchema} parses it against the contract for the declared
 * driver (`data/driver/config-registry.zod.ts`), so the openness at this level
 * is a shape this level cannot express — not the absence of one.
 *
 * That openness is exactly why the TOP level had to close first. Before #4001, a
 * connection key written one level too high — `host` next to `driver` instead
 * of inside `config` — was stripped in silence, and the datasource then
 * connected on driver defaults (localhost, default port) rather than failing.
 * A misplaced `password` is the same bug wearing a worse hat, which is why it
 * is prescribed toward `external.credentialsRef` rather than merely relocated.
 *
 * A driver the platform ships no contract for (a plugin's
 * `com.vendor.snowflake`) keeps an unvalidated `config`. That is the honest
 * boundary, not a leftover hole — see the registry's own note on why inventing
 * a verdict against a shape we do not have would be worse than the silence.
 */

const CAPABILITIES_REMOVED_PREFIX =
  '`datasource.capabilities` was removed in @objectstack/spec 17.0.0 (ADR-0049) — '
  + 'all eleven flags were declared, strict-guarded and read by nobody. ';

/**
 * Tombstone for the retired `capabilities` block (#4583).
 *
 * Each flag gets its own prescription rather than one shared line, because the
 * mechanism that actually decides the behaviour differs per flag — and a
 * prescription that names the wrong mechanism is worse than none (#4001 landed
 * four of those before the sweep caught them).
 */
const RETIRED_CAPABILITIES: Record<string, string> = {
  capabilities:
    CAPABILITIES_REMOVED_PREFIX
    + 'Pushdown is decided by the runtime driver\'s own `supports.*` object, not by datasource '
    + 'metadata, so declaring a capability here never changed which engine path ran. Delete the '
    + 'block. If you wrote `readOnly: true`, read its note below — it did NOT make anything '
    + 'read-only. '
    + 'This edit left `os migrate meta` with the protocol-16.x conversions: apply it by hand, or run the tool on a release that still carries the conversion — https://objectstack.ai/docs/protocol-upgrade.',
  readOnly:
    CAPABILITIES_REMOVED_PREFIX
    + '`readOnly` in particular NEVER made a datasource read-only: no write path consulted it, '
    + 'so a datasource labelled a read replica accepted writes exactly like any other. The one '
    + 'enforced datasource-wide write gate is `external.allowWrites: false`, and it applies ONLY '
    + 'to a federated datasource (`schemaMode` other than `managed`) — for a managed datasource '
    + 'there is no read-only gate at all, so delete the key rather than trusting it. This '
    + 'stays so ON PURPOSE: grant the connection SELECT-only at the database '
    + '(`GRANT SELECT`), which no direct connection, migration or DDL can talk past — an '
    + 'application-layer flag holds in the ObjectQL path only, and one that looks like a boundary '
    + 'without being one is worse than none.',
};

/**
 * Tombstones for the three inert blocks retired alongside `capabilities`
 * (#4583 batches B/C/D).
 *
 * Same finding in each case: declared, `.strict()`-guarded, and read by no
 * runtime path. What differs — and what each prescription has to name — is the
 * mechanism that DOES decide the behaviour, because pointing an author at the
 * wrong one is how the `readOnly` defect propagated for three releases.
 */
const RETIRED_DATASOURCE_BLOCKS: Record<string, string> = {
  retryPolicy:
    '`datasource.retryPolicy` was removed in @objectstack/spec 17.0.0 (ADR-0049) — no '
    + 'connect or query path ever retried on it. Connection failure is handled by the boot '
    + 'policy in the datasource connection service (degraded boot, or `bootCritical` fail-fast), '
    + 'which does not retry on a schedule. Delete the block. '
    + 'CAREFUL — do NOT "fix" this by renaming keys: `hook.retryPolicy` and `job.retryPolicy` ARE '
    + 'enforced, but they are a DIFFERENT key on a different type and spell the delay `backoffMs`, '
    + 'not `baseDelayMs`. Moving these values onto a hook or a job only makes sense if you '
    + 'actually want that hook or job retried. '
    + 'This edit left `os migrate meta` with the protocol-16.x conversions: apply it by hand, or run the tool on a release that still carries the conversion — https://objectstack.ai/docs/protocol-upgrade.',
  healthCheck:
    '`datasource.healthCheck` was removed in @objectstack/spec 17.0.0 (ADR-0049) — no '
    + 'health-check loop ever read it, so `enabled: true` scheduled nothing and the two timeouts '
    + 'bounded nothing. Connection liveness is probed ON DEMAND through the driver handle '
    + '(`ping()` / `checkHealth()`), which the datasource admin service calls for "Test '
    + 'connection". The only recurring datasource timer is `external.validation.checkIntervalMs`, '
    + 'which checks SCHEMA DRIFT — a different concern, not a liveness probe. Delete the block. '
    + 'This edit left `os migrate meta` with the protocol-16.x conversions: apply it by hand, or run the tool on a release that still carries the conversion — https://objectstack.ai/docs/protocol-upgrade.',
  externalLabel:
    '`external.label` was removed in @objectstack/spec 17.0.0 (ADR-0049) — nothing read '
    + "the federation block's own label. Use the datasource's TOP-LEVEL `label`, which is what "
    + 'Setup → Datasources actually renders. '
    + 'This edit left `os migrate meta` with the protocol-16.x conversions: apply it by hand, or run the tool on a release that still carries the conversion — https://objectstack.ai/docs/protocol-upgrade.',
  externalRequirePermission:
    '`external.requirePermission` was removed in @objectstack/spec 17.0.0 (ADR-0049) — no '
    + 'authorization check ever consulted it, so a permission named here gated nothing. Access to '
    + "a federated datasource's data is governed by the ordinary object permission sets and RLS, "
    + 'exactly as for a managed datasource. Naming a permission that is never required is the '
    + 'false-compliance shape ADR-0049 exists to remove — grant or withhold the object '
    + 'permissions instead. '
    + 'This edit left `os migrate meta` with the protocol-16.x conversions: apply it by hand, or run the tool on a release that still carries the conversion — https://objectstack.ai/docs/protocol-upgrade.',
};

/**
 * A connection detail written one level too high — it belongs inside `config`.
 *
 * This prescription makes a validation claim again, and #4410 is what made the
 * claim true. Between #4001 and #4410 it did not: the sentence read "the
 * driver's own configSchema validates it there", which was false twice over —
 * {@link DriverDefinitionSchema}'s `configSchema` was a `z.record` both bundled
 * driver specs set to `{}`, and nothing read it. That made this the worst line
 * in the module: it took an author who had made a *recoverable* mistake at a
 * place that catches it, and pointed them — with the platform's authority — at a
 * slot where the same mistake was silent again. `config: { hostname: … }` was
 * stripped in silence and the datasource connected on localhost, which is
 * #4001's original bug verbatim, one level down. A wrong instruction is worse
 * than none, and worst of all for an AI author, whose only check on "did that
 * work?" is whether the parse complained.
 *
 * Note the SECOND thing #4410 had to fix for this line to be safe: the target
 * must be the key the driver contract actually declares. Prescribing
 * `config: { user: … }` when the postgres contract spells it `username` would
 * have swapped a one-step correction for a two-step one — reject at the top,
 * reject again inside — so `canonical` names the landing key, not the one the
 * author happened to type.
 */
const belongsInConfig = (key: string, canonical: string = key) =>
  `\`${key}\` is a driver connection detail — it belongs inside \`config\`, not at the top `
  + `level. Move it to \`config: { ${canonical}: … }\`, which is parsed against your driver's `
  + `config contract (\`PostgresConfigSchema\` / \`MysqlConfigSchema\` / \`SqliteConfigSchema\` / `
  + `\`MongoConfigSchema\` / \`MemoryConfigSchema\`, exported from \`@objectstack/spec/data\`).`;

/**
 * `datasource.readReplicas` — retired (#4468, ADR-0049 enforce-or-remove).
 *
 * The full lifecycle of a declared-only key, in one slot. `readReplicas` was
 * declared, `.strict()`-guarded, and #4410 even taught it to validate each
 * entry against the driver's config contract — so a typo'd replica host was
 * rejected with a precise fix-it error. What none of that established is that
 * anything ever *connects* to a replica: `ConnectableDatasource` and
 * `DatasourceConnectionSpec` have no replicas field, the driver factory never
 * reads the key, and no query path distinguishes a read from a write. The
 * platform has no read/write splitting at all, so there was no seam for this to
 * plug into. #4410 made the validation better without making the feature exist,
 * which is the trap ADR-0049 names: precision applied to an inert slot reads as
 * evidence the slot is live.
 *
 * `replicas` shares this prescription rather than aliasing to the removed key —
 * an author who spelled it the other way deserves the same explanation, not a
 * rename onto a key that is also gone.
 */
const RETIRED_READ_REPLICAS =
  '`datasource.readReplicas` was removed in @objectstack/spec 17.0.0 (ADR-0049) — '
  + 'it described replica connections nothing ever opened: no driver reads the key, and no '
  + 'query path separates reads from writes, so every statement always went to the primary. '
  + 'Delete the key. There is no read-replica routing to migrate to — if your database fronts '
  + 'its replicas behind one endpoint (pgpool, ProxySQL, an RDS reader endpoint), point '
  + '`config` at that endpoint, which is the only read-scaling path that works today. '
  + 'This edit left `os migrate meta` with the protocol-16.x conversions: apply it by hand, or run the tool on a release that still carries the conversion — https://objectstack.ai/docs/protocol-upgrade.';

/**
 * The refusal of one retired driver spelling as a regular expression:
 * `^(?!\s*<spelling>\s*$)` with every letter case-folded, so it reads a value the
 * way `resolveDriverId` does (surrounding whitespace ignored, case-insensitive)
 * — and, unlike a refinement, it survives the JSON Schema projection as a
 * `pattern`. A flag (`/i`) would not: JSON Schema patterns carry none.
 */
function refusingSpelling(spelling: string): RegExp {
  const escaped = spelling.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');
  const folded = escaped.replace(/[a-z]/g, (ch) => `[${ch}${ch.toUpperCase()}]`);
  return new RegExp(`^(?!\\s*${folded}\\s*$)`);
}

/**
 * Driver Identifier
 * Can be a built-in driver or a plugin-contributed driver (e.g., "com.vendor.snowflake").
 *
 * An open namespace, so a `z.string()` — with one closed exception: a spelling
 * the driver vocabulary RETIRED (`mongo`, at 18) is refused by name, with the
 * prescription naming its canonical id (`DriverVocabularyEntry.retiredAliases`,
 * `driver/config-registry.zod.ts`). Data at rest never reaches this refusal:
 * every stored-row rehydration seam replays `datasource-driver-mongo-to-mongodb`
 * before it parses.
 */
export const DriverType = Object.entries(RETIRED_DRIVER_ID_GUIDANCE)
  .reduce((schema, [spelling, guidance]) => schema.regex(refusingSpelling(spelling), guidance), z.string())
  .describe('Underlying driver identifier');
export type DriverType = z.input<typeof DriverType>;

/**
 * Driver Definition Schema
 * Metadata describing a Database Driver.
 * Plugins use this to register new connectivity options.
 */
export const DriverDefinitionSchema = lazySchema(() => strictObject(
  {
    surface: 'this driver definition',
    aliases: {
      name: 'id',
      driver: 'id',
      title: 'label',
      config: 'configSchema',
      schema: 'configSchema',
    },
    guidance: {
      capabilities: RETIRED_CAPABILITIES.capabilities,
      capability: RETIRED_CAPABILITIES.capabilities,
    },
    history: 'Until this shape was closed, these were dropped silently — the driver still registered.',
  },
  {
  id: z.string().describe('Unique driver identifier (e.g. "postgres")'),
  label: z.string().describe('Display label (e.g. "PostgreSQL")'),
  description: z.string().optional(),
  icon: z.string().optional(),
  
  /**
   * Configuration Schema (JSON Schema)
   *
   * The structure of the `config` object this driver needs — rendered by the
   * Studio connection form (`GET /api/v1/datasources/drivers`) and, for the
   * built-in drivers, the JSON-Schema projection of the very zod schema
   * `DatasourceSchema` parses `config` against. Form and gate therefore describe
   * one shape by construction.
   *
   * Both bundled driver specs used to set this to `{}`, one of them with a
   * comment promising it would be "populated at runtime" by code that did not
   * exist; nothing read the field either (#4410). Fill it from a real schema —
   * an empty object here means the connection form has nothing to render and
   * says so, which is the loud version of the same absence.
   */
  configSchema: z.record(z.string(), z.unknown()).describe('JSON Schema for connection configuration'),

}));

/** A driver definition — {@link DriverDefinitionSchema}'s parsed shape. */
export type DriverDefinition = z.input<typeof DriverDefinitionSchema>;

/**
 * Schema Ownership Mode (ADR-0015)
 *
 * Distinguishes "ObjectStack owns this schema" from "this is somebody
 * else's production database — never touch DDL". Gates migrations,
 * boot-time validation, and writes.
 *
 * - `managed`       — ObjectStack owns the schema: DDL + migrations allowed.
 * - `external`      — Mature external DB: DDL forbidden; mismatch fails boot.
 * - `validate-only` — Like `external`, but mismatches warn instead of fail.
 */
export const SchemaModeSchema = z
  .enum(['managed', 'external', 'validate-only'])
  .describe('Schema ownership mode');

export type SchemaMode = z.input<typeof SchemaModeSchema>;

/**
 * [#29762] How many rows the engine reads from a plugin driver for one request
 * when the datasource sets no `external.rowCap`: the engine's correctness floor
 * (`external-driver-floor.ts` in `@objectstack/objectql`) re-applies the whole
 * query over the rows the driver returns, so a read matching more than this is
 * refused (`EXTERNAL_ROW_CAP_EXCEEDED`, 422), never answered from a part.
 */
export const EXTERNAL_ROW_CAP_DEFAULT = 1000;

/**
 * [#29762] The platform maximum on `external.rowCap` (maintainer ruling on
 * #29762: a per-datasource cap bounded by a platform maximum of 10,000).
 * Refused above it at parse, as `LoopConfigSchema.maxIterations` is refused
 * above `LOOP_MAX_ITERATIONS_CEILING`. Measured before it was set: the engine's
 * own decode and re-application of 10,000 twelve-column rows is about 35 ms and
 * 2 MiB per read; the remote's cost (every match, twice per list page: the rows
 * and the total) is the operator's to judge below it.
 */
export const EXTERNAL_ROW_CAP_CEILING = 10_000;

/**
 * External Datasource Settings (ADR-0015)
 *
 * The federation policy for a mature external database: write gating, schema
 * whitelist, boot/drift validation behaviour, credentials reference, and
 * query caps. The federation keys apply only when `schemaMode !== 'managed'`;
 * `credentialsRef` alone is also valid on a managed datasource (#8153) —
 * the Studio wizard's `createDatasource` stores the secret in the secrets
 * store and keeps the reference here, whatever the schema mode.
 *
 * `connector` is the other credential channel (ADR-0015 amendment D7, ruling
 * 6486136301): an API-backed datasource names a declared connector instance
 * and borrows that instance's credential, so one Connect per vendor serves
 * both flows and virtual objects. The credential is whatever the instance's
 * `auth` declares, resolved as ADR-0143 D4 resolves the instance's own: a
 * static kind once at materialization, a grant-bearing kind per dispatch. The two channels are exclusive, and the
 * datasource-level refinement below refuses the pairings that can never work
 * (both channels at once, a built-in database driver, a managed datasource);
 * whether the named instance is declared is judged where the stack's
 * `connectors` are visible ({@link collectDatasourceConnectorErrors} in
 * `stack.zod.ts`).
 */
export const ExternalDatasourceSettingsSchema = strictObject(
  {
    surface: "this datasource's external settings",
    aliases: {
      schemas: 'allowedSchemas',
      allowedschema: 'allowedSchemas',
      writable: 'allowWrites',
      allowwrite: 'allowWrites',
      credentials: 'credentialsRef',
      secretref: 'credentialsRef',
      connectorname: 'connector',
      connectorid: 'connector',
      connectorref: 'connector',
      connectorinstance: 'connector',
      timeoutms: 'queryTimeoutMs',
      querytimeout: 'queryTimeoutMs',
      maxrows: 'rowCap',
      rowlimit: 'rowCap',
      maxrowcount: 'rowCap',
    },
    guidance: {
      label: RETIRED_DATASOURCE_BLOCKS.externalLabel,
      requirePermission: RETIRED_DATASOURCE_BLOCKS.externalRequirePermission,
      permission: RETIRED_DATASOURCE_BLOCKS.externalRequirePermission,
      // The example is the opaque handle the shipped binder mints and resolves
      // (`parseCredentialsRef` in service-datasource): a hand-written path such
      // as `secret:warehouse/password` parses, then never dereferences, so the
      // datasource is left unconnected at boot.
      password:
        '`password` must never be inlined. Bind the secret instead: the Setup → Datasources '
        + "connection form's secret field encrypts it into `sys_secret` and stores the opaque "
        + 'handle here, or set `credentialsRef` to a handle the secret store minted (e.g. '
        + '`credentialsRef: "sys_secret:9f2c"`). The shipped binder resolves only '
        + '`sys_secret:` handles; it never dereferences a hand-written path. '
        + CODE_DEFINED_CREDENTIAL_ROUTE,
      // #4487 corrected the second half of this line. It used to offer
      // `capabilities.readOnly` as the place to "describe the driver" — a key the
      // liveness audit found has NO reader (liveness/datasource.json), so an
      // author who took the advice believed they had marked a datasource
      // non-writable and had not. Same defect as the pre-#4410 `belongsInConfig`
      // line documented above, on a property whose whole point is safety: a
      // prescription must land somewhere enforced, and `allowWrites` is the only
      // write gate there is.
      readOnly:
        '`readOnly` is not an external-settings key. Use `allowWrites: false` here — it is the '
        + 'enforced datasource-wide write gate (checked by the ObjectQL engine before any write '
        + 'to a federated datasource).',
    },
    history: 'Until this shape was closed, these were dropped silently — federation ran on the defaults instead.',
  },
  {
  allowedSchemas: z.array(z.string()).optional()
    .describe('Whitelist of remote schemas/databases that may be exposed.'),
  allowWrites: z.boolean().default(false)
    .describe('Global write gate. Individual objects must also opt in via object.external.writable.'),
  validation: strictObject(
  {
    surface: "this datasource's external validation policy",
    aliases: {
      onmismatch: 'onMismatch',
      mismatch: 'onMismatch',
      checkonboot: 'checkOnBoot',
      validateonboot: 'checkOnBoot',
      interval: 'checkIntervalMs',
      checkinterval: 'checkIntervalMs',
    },
    history:
      'Until this shape was closed, these were dropped silently — drift checking ran on the defaults '
      + '(fail on mismatch, check at boot) regardless of what was written.',
  },
  {
    onMismatch: z.enum(['fail', 'warn', 'ignore']).default('fail')
      .describe('What to do when a federated object diverges from the remote table.'),
    checkOnBoot: z.boolean().default(true)
      .describe('Validate federated objects against the remote schema at boot.'),
    checkIntervalMs: z.number().optional()
      .describe('Optional background drift-check interval in milliseconds.'),
  })
    .default({ onMismatch: 'fail', checkOnBoot: true }).describe('Boot/drift validation policy'),
  credentialsRef: z.string().optional()
    .describe('Reference into the secrets store; never inline credentials. '
      + 'Valid in every schemaMode — the one `external` key a managed datasource may carry.'),
  connector: z.string().regex(/^[a-z_][a-z0-9_]*$/).optional()
    .describe('Name of a declared connector instance (a `connectors` entry with a `provider`) whose '
      + 'credential this API-backed datasource borrows — whichever kind the instance\'s `auth` '
      + 'declares (`bearer`, `api-key` or `basic`; ADR-0143 D2 adds the grant-bearing kinds), resolved '
      + 'the way the connector resolves it. One Connect serves '
      + 'both the connector\'s actions and this datasource\'s records. Exclusive with '
      + '`credentialsRef`; refused on a built-in database driver and on a managed datasource.'),
  queryTimeoutMs: z.number().default(30_000)
    .describe('Hard cap on per-query execution time.'),
  rowCap: z.number().int().min(1).max(EXTERNAL_ROW_CAP_CEILING).optional()
    .describe(`Plugin-driver datasources only (a non-managed datasource whose \`driver\` is not a built-in id): `
      + `the most rows the engine reads from the driver for one request, and so the most rows one read may `
      + `match before it is refused with EXTERNAL_ROW_CAP_EXCEEDED (422). Absent: ${EXTERNAL_ROW_CAP_DEFAULT}. `
      + `At most ${EXTERNAL_ROW_CAP_CEILING}. Each list page reads every match up to this cap from the remote, `
      + 'twice (the rows and the total), so raise it only as far as the widest read needs.'),
})
  .describe('External datasource settings: federation policy (schemaMode != "managed") '
    + 'plus the secrets-store credentials reference (valid in every schemaMode) or the connector '
    + 'instance an API-backed datasource borrows its credential from');

export type ExternalDatasourceSettings = z.input<typeof ExternalDatasourceSettingsSchema>;
/** Post-parse shape of {@link ExternalDatasourceSettings} — defaults applied, transforms run (ADR-0122). */
export type ExternalDatasourceSettingsParsed = z.infer<typeof ExternalDatasourceSettingsSchema>;

/**
 * Refusal for the contradictory pair "`external.credentialsRef` bound + a
 * mongo `config.url` whose userinfo names NO user" (commit d491625c1) — the
 * "absence must be loud" half of commit 90a12fb18's bound-secret injection,
 * refused at the one door that sees both halves at once.
 *
 * Why the pair cannot work as written, all measured (for commit d491625c1 and
 * re-verified against `buildMongoAuth` in service-datasource's driver
 * factory): `MongoClient` credentials need a username as well as a password,
 * and with `url` present the discrete `username` field is ignored
 * (`MongoConfigSchema.url` supersedes it), so the only place the username can
 * come from is the URL's own userinfo. The bound secret is therefore injected
 * only when the URL names a user; on a user-less URL the binding is a silent
 * no-op — the datasource connects anonymously and the operator is told
 * nothing. Injecting anyway is worse, not better: measured on mongodb@7.5.0,
 * a user-less URL carries NO credentials at all, while the same URL with
 * `auth: { username: '', password: BOUND }` carries `credentials{username:''}`
 * — fabricating an empty username converts a datasource that connects today
 * into a guaranteed handshake failure. And refusing at CONNECT would
 * contradict `MongoConfigSchema.url`'s published contract ("bind the secret …
 * and it is injected at connect time") while planting a per-branch asymmetry
 * inside the factory — the defect class commit 90a12fb18 closed for mongo. Hence this door.
 *
 * Scope fences, each deliberate (the triage's, as commit d491625c1 landed them):
 *
 *  - **mongo arm ONLY** (judged through {@link resolveDriverId}, so a stored
 *    legacy `driver: 'mongo'` row is judged identically to `'mongodb'` — the
 *    same alias mechanism commit 24206416a's read-path redaction uses). The postgres
 *    arm injects on a user-less DSN by a different, measured mechanism
 *    (commit 096106522: `pg` sends a password only when the server asks) and is NOT
 *    assumed to share this defect.
 *  - **"names no user" means {@link urlUserinfoUsername} answers
 *    `undefined`** — no userinfo at all. The present-but-empty forms
 *    (`mongodb://@h/db`, `mongodb://:p@h/db` — the accessor answers `''`)
 *    already throw in `MongoClient` itself (`MongoParseError: URI contained
 *    empty userinfo section`, measured), so only the `undefined` case is
 *    silent and only it is refused here.
 *  - **"bound" mirrors the connect path exactly**: `DatasourceConnectionService`
 *    resolves the ref under `if (credentialsRef)` — a truthy check — so an
 *    empty-string ref is not a binding there and is not one here.
 *  - The COMPOSED branch (no `url`) is judged by its own twin refusal since
 *    #9147 — see {@link CREDENTIALS_REF_MONGO_NO_USERNAME_REFUSED}. It is a
 *    separate message because the remedy differs: there the discrete
 *    `username` field is live, so the fix is `config.username`, not the URL's
 *    userinfo. Commit d491625c1 fenced it out; #9147 widened the same refinement into it.
 */
const CREDENTIALS_REF_MONGO_URL_NO_USER_REFUSED =
  'this mongo `config.url` names no user in its userinfo while `external.credentialsRef` binds '
  + 'a secret — a pair that cannot work as written. MongoClient credentials need a '
  + 'username as well as a password, and with `url` present the only place the username can '
  + 'come from is the URL\'s own userinfo (the discrete `username` field is superseded by '
  + '`url`), so the bound secret is injected only when the URL names a user — on this URL the '
  + 'binding is a silent no-op: the datasource connects anonymously and the secret is never '
  + 'used. (Injecting with a fabricated empty username is worse: measured on mongodb@7.5.0, it '
  + 'turns a connection that works anonymously today into a guaranteed handshake failure.) Two '
  + 'authoring fixes are valid, depending on what this datasource is meant to do: add the '
  + 'username to the URL\'s userinfo (`mongodb://user@host/db`) so the bound secret is '
  + 'injected at connect — or, if the datasource is genuinely meant to connect '
  + 'unauthenticated, remove the `external.credentialsRef` binding. Runtime-environment DSNs '
  + '(`OS_DATABASE_URL` and friends) do not pass through this publish door and are unaffected.';

/**
 * The COMPOSED-branch twin of the refusal above (#9147): `external.credentialsRef`
 * bound while the mongo `config` authors no `url` AND names no `username`.
 *
 * Same defect, one branch over, and the branches were measured to agree on this
 * input before either was refused — which is why this inherits commit d491625c1's ruling
 * rather than re-opening it (the standing meta-rule: a sibling spelling of an
 * already-ruled silent discard defaults into the existing refusal set).
 *
 * Why the pair cannot work as written, measured against
 * `default-datasource-driver-factory.ts` on `origin/main` @ `b0fa4fc1a`:
 *
 *  - with no `url`, `buildMongoUrl` COMPOSES the URI from the discrete fields,
 *    and the bound secret has exactly one route into it —
 *    `const auth = user ? \`${user}:${password}@\` : ''`. A falsy `username`
 *    closes that route: the composed URI is `mongodb://host:port/db`, no
 *    userinfo, and `spec.secret` is read into a string nothing uses;
 *  - the other route is shut on this branch by construction —
 *    `buildMongoAuth` opens with `if (!url) return undefined`, because the
 *    composed branch injects through the URI it builds rather than beside it.
 *
 * So the binding is a silent no-op: the datasource connects anonymously and the
 * operator is told nothing. There is nothing to fabricate here either — a
 * MongoDB handshake cannot authenticate from a password alone, which is the
 * same measured asymmetry that made the URL branch's refusal the right answer
 * rather than an unconditional injection.
 *
 * ## Why a SEPARATE message, and not commit d491625c1's
 *
 * The remedy differs, and a refusal naming a remedy that does not apply is
 * worse than no refusal — the failure mode this module's own history section
 * documents at length (the pre-#4410 `belongsInConfig` line, which sent an
 * author who had made a recoverable mistake to a slot where the same mistake
 * was silent again). On the URL branch `MongoConfigSchema.url` supersedes the
 * discrete `username`, so the only fix is the URL's userinfo. Here `url` is
 * absent and `config.username` is the live field, so `config.username` is the
 * fix and userinfo is not even authorable.
 *
 * ## Scope fences
 *
 *  - **mongo arm ONLY**, judged through {@link resolveDriverId} — identical to
 *    commit d491625c1's fence, so a stored legacy `driver: 'mongo'` row is judged the
 *    same. The postgres arm is NOT widened to (commit 096106522 measured `pg` receiving
 *    the bound password regardless of the DSN naming a user), and neither is
 *    any other driver.
 *  - **"names no username" is `undefined` or `''`** — the two spellings that
 *    are falsy at `buildMongoUrl`'s `user ?` test, which is what actually
 *    decides whether the secret is used. `''` is included deliberately and it
 *    is NOT a widening past the measured no-op: `username: ''` composes the
 *    same userinfo-free URI and drops the same secret (measured). Excluding it
 *    would leave this refusal prescribing `config.username` while the platform
 *    still accepted the one spelling of `config.username` that keeps the
 *    binding silent — the prescription must land somewhere enforced. Note the
 *    deliberate asymmetry with commit d491625c1's fence, which DOES exclude its
 *    present-but-empty forms: there `MongoClient` itself throws on them
 *    (`URI contained empty userinfo section`), so only the `undefined` case is
 *    silent. Here nothing throws — `username: ''` connects, anonymously — so
 *    the silent set is the falsy set. Each fence follows the measurement on
 *    its own branch rather than the other branch's shape.
 *  - **A non-string `username` is the config gate's finding, not this one** —
 *    same posture as commit d491625c1 takes toward a non-string `url`.
 *  - **"bound" mirrors the connect path's truthy check**, exactly as above: an
 *    empty-string `credentialsRef` is not a binding.
 */
const CREDENTIALS_REF_MONGO_NO_USERNAME_REFUSED =
  'this mongo `config` authors no `url` and names no `username`, while `external.credentialsRef` '
  + 'binds a secret — a pair that cannot work as written. With no `url` the connection '
  + 'URI is COMPOSED from the discrete fields, and the bound secret has exactly one route into '
  + 'it: the userinfo the composer writes beside a username. With `username` absent (or empty) '
  + 'no userinfo is written at all, so the bound secret is never used — the binding is a silent '
  + 'no-op: the datasource connects anonymously and the operator is told nothing. (There is no '
  + 'username to fabricate: a MongoDB handshake cannot authenticate from a password alone.) Two '
  + 'authoring fixes are valid, depending on what this datasource is meant to do: add `username` '
  + 'to `config` — the discrete field is live on this branch, and the bound secret is '
  + 'interpolated beside it at connect — or, if the datasource is genuinely meant to '
  + 'connect unauthenticated, remove the `external.credentialsRef` binding. (Replacing the '
  + 'discrete fields with a `config.url` that names a user is a third valid shape; it is judged '
  + 'by the URL-branch refusal, not by this one.)';

/**
 * The three pairings `external.connector` can never serve (ADR-0015 amendment
 * D7). Each refuses at the authoring door instead of at the first read, where
 * the runtime would otherwise pick one credential silently or present an HTTP
 * credential to a database.
 *
 *  - **both channels** — `connector` and a bound `credentialsRef` name two
 *    sources for one credential. The ruling made them exclusive rather than
 *    ranking them: a precedence rule would leave the loser written and
 *    ignored, the silent no-op the closed shapes in this module exist to stop.
 *    An empty-string `credentialsRef` is not a binding (the connect path's
 *    test is truthy), so it does not count as the second channel.
 *  - **a built-in driver** — every driver in `DRIVER_VOCABULARY` connects to a
 *    database with a database credential. A connector instance lends an HTTP
 *    credential (a bearer token, an API key, basic auth; ADR-0143 D2's
 *    grant-bearing kinds alike), which only an API-backed, plugin-contributed
 *    driver can present.
 *  - **a managed datasource** — an API-backed datasource's schema lives in the
 *    remote system, so `schemaMode: 'managed'` is the wrong mode, and the
 *    prescription is the mode, not the deletion the generic managed-block
 *    message would give.
 */
const CONNECTOR_WITH_CREDENTIALS_REF_REFUSED =
  'this datasource names two credential channels: `external.connector` borrows the credential of '
  + 'a declared connector instance, and `external.credentialsRef` binds a secret of its own. Exactly '
  + 'one of them supplies the credential. For an API-backed datasource whose vendor a connector '
  + 'instance already authorizes, keep `connector` and remove `credentialsRef`; to give the '
  + 'datasource a secret of its own, remove `connector`.';

function connectorOnBuiltinDriverRefusal(driverId: string): string {
  return `\`external.connector\` lends a connector instance's HTTP credential (a bearer token, an `
    + `API key or basic auth), which only an API-backed driver presents; the `
    + `'${driverId}' driver connects to a database with a database credential. Bind that secret with `
    + '`external.credentialsRef` (the Setup → Datasources connection form mints the handle) and '
    + 'remove `connector`.';
}

const CONNECTOR_ON_MANAGED_REFUSED =
  '`external.connector` belongs to an API-backed datasource, whose schema lives in the remote '
  + "system and is never ObjectStack's to manage: set `schemaMode: 'external'` (or "
  + "`'validate-only'` to warn on drift instead of failing) on this datasource. A managed "
  + "datasource's `external` block may carry only `credentialsRef`.";

/**
 * A federation-only driver (`DriverVocabularyEntry.federationOnly` — `oracle`)
 * declared on a `managed` datasource. `managed` is also the DEFAULT mode, so
 * an author who names the driver and nothing else meets this sentence: the
 * prescription is the mode, and the reason is that the platform would
 * otherwise send `CREATE TABLE` / `ALTER TABLE` to a database whose tables
 * another system owns.
 */
/**
 * The drivers that can hold a managed datasource, as a prose list. Derived from
 * the boot-selection face of the driver table, never hand-listed, so a driver
 * that joins or leaves that face is named here the day it does.
 */
function managedDriverList(): string {
  const ids = [...DATABASE_DRIVER_SELECTION_IDS];
  return ids.length > 1 ? `${ids.slice(0, -1).join(', ')} or ${ids[ids.length - 1]}` : ids.join('');
}

function federationOnlyDriverOnManagedRefusal(driverId: string): string {
  return `the '${driverId}' driver serves federation only: ObjectStack reads the tables an existing `
    + `${driverId} database already holds (and writes them only where \`external.allowWrites\` and the `
    + "object's `external.writable` both allow it), and never creates or alters one there, so it cannot "
    + 'hold a managed datasource. Set `schemaMode: \'external\'` (or `\'validate-only\'` to warn on drift '
    + "instead of failing) and declare the `external` block. To keep the platform's own tables, "
    + `use a driver that can be managed (${managedDriverList()}).`;
}

/**
 * ADR-0015 §4.6 — a datasource-level `ssl` block on an `oracle` datasource.
 * Thin-mode node-oracledb takes TLS from the connect string (`tcps://…`) and
 * verifies the server against the host's trusted certificate authorities, or
 * against a PEM wallet the connect string names (`?wallet_location=DIR`, or
 * `(SECURITY=(MY_WALLET_DIRECTORY=DIR))` in a descriptor). The factory never
 * hands the block's `ca` / `cert` / `key` / `rejectUnauthorized` to the
 * driver, so a declared block would parse and do nothing.
 */
const ORACLE_SSL_BLOCK_REFUSAL =
  "the 'oracle' driver does not read a datasource `ssl` block: TLS to Oracle is chosen by the connect "
  + "string, so write `config.connectString: 'tcps://host:2484/service_name'`, and the server is verified "
  + "against the host's trusted certificate authorities. For a private certificate authority, add "
  + '`?wallet_location=/path/to/wallet` (a directory holding `ewallet.pem`) to that connect string. '
  + 'Remove the `ssl` block (`ssl: { enabled: false }` '
  + 'is accepted and means plain TCP, which is also what a `host`/`port`/`serviceName` config opens).';

/**
 * [#29762] `external.rowCap` on a built-in driver. The cap is read only by the
 * engine's floor over a plugin driver; a built-in driver executes the whole
 * query itself and is never floored, so the key would parse and do nothing.
 * A managed datasource needs no refusal of its own: a non-default `rowCap` is
 * a federation key, which the managed-block refusal already names.
 */
function rowCapOnBuiltinDriverRefusal(driverId: string): string {
  return `\`external.rowCap\` caps the rows the engine reads from a plugin driver, which it holds behind `
    + `its correctness floor; the '${driverId}' driver is built in, runs the whole query itself and is `
    + 'never capped, so the key would do nothing here. Remove `rowCap`.';
}

/**
 * Replay a driver-config parse onto the datasource's own issue list (#4410).
 *
 * A no-op for a driver the platform ships no contract for — `known: false` is
 * the registry saying "nothing to check against", which is deliberately NOT the
 * same answer as "checked and clean".
 */
function reportDriverConfigIssues(
  ctx: z.RefinementCtx,
  driver: unknown,
  config: unknown,
  basePath: (string | number)[],
): void {
  const result = validateDriverConfig(driver, config);
  if (!result.known) return;
  for (const issue of result.issues) {
    ctx.addIssue({
      code: 'custom',
      path: [...basePath, ...issue.path],
      message: issue.message,
    });
  }
}

/**
 * Datasource names the datasource admin API can never serve by name.
 *
 * The admin route family mounts its by-name doors at `/api/v1/datasources/:name`
 * and, beside them, literal single-segment routes under the same root. Where a
 * literal shares a method with a by-name route, it is mounted first and captures
 * the path: `GET /api/v1/datasources/drivers` answers the driver catalog, so a
 * datasource named `drivers` would be stored and listed while its detail read
 * (the load of its edit form) was never reached.
 *
 * ONE list for every half. `DatasourceSchema.name` refuses each entry, so
 * `defineDatasource`, `defineStack`, `os validate`, `os build` and the metadata
 * save door (`PUT /api/v1/meta/datasource/NAME`) all refuse it; the admin
 * registrar in `@objectstack/service-datasource` mounts each shadowing literal
 * from this list, and its create door refuses each name too. A drift pin there
 * holds the list equal to the literals the registrar actually mounts beside a
 * same-method by-name route, in both directions.
 *
 * Not here: `default`, the host's primary datasource. A stack may not declare
 * it (`defineStack` refuses it), but the host's own `default` row is a valid
 * `DatasourceSchema` record, so it is not a refused name.
 */
export const ROUTE_SHADOWED_DATASOURCE_NAMES = Object.freeze(['drivers'] as const);

const quotedRouteShadowedNames = ROUTE_SHADOWED_DATASOURCE_NAMES.map((name) => `'${name}'`).join(', ');

/**
 * The refusal `DatasourceSchema.name` answers for a route-shadowed name: built
 * from the offending input, so it names that one name and its route (never the
 * whole list), in the admin create door's sentence family.
 */
function routeShadowedNameRefusal(issue: { input?: unknown }): string {
  const name = String(issue.input);
  return `Datasource name '${name}' is reserved: the datasource admin API serves its own route at `
    + `/api/v1/datasources/${name}, ahead of the by-name read /api/v1/datasources/:name, so a datasource `
    + 'of that name could never be read by name. Pick another name.';
}

/**
 * A second pattern on `name`, not a refinement: zod emits both patterns into
 * the published JSON Schema (`allOf`), so editors and other JSON-Schema
 * consumers refuse the name too. The entries are snake_case identifiers (the
 * `name` pattern itself, pinned), so none needs escaping.
 */
const NOT_ROUTE_SHADOWED_NAME = new RegExp(`^(?!(?:${ROUTE_SHADOWED_DATASOURCE_NAMES.join('|')})$)`);

/**
 * Datasource Schema
 * Represents a connection to an external data store.
 */
export const DatasourceSchema = lazySchema(() => strictObject(
  {
    surface: 'this datasource',
    aliases: {
      type: 'driver',
      connection: 'config',
      connectionconfig: 'config',
      options: 'config',
      enabled: 'active',
      pooling: 'pool',
      mode: 'schemaMode',
      schema_mode: 'schemaMode',
      federation: 'external',
      tls: 'ssl',
    },
    guidance: {
      host: belongsInConfig('host'),
      port: belongsInConfig('port'),
      database: belongsInConfig('database'),
      user: belongsInConfig('user', 'username'),
      username: belongsInConfig('username'),
      filename: belongsInConfig('filename'),
      url: belongsInConfig('url'),
      connectionString: belongsInConfig('connectionString', 'url'),
      connector:
        '`connector` is not a datasource key — it belongs in the `external` block, where it names '
        + 'the declared connector instance whose credential this API-backed datasource borrows '
        + '(e.g. `external: { connector: "sap_s4" }`).',
      // Not "move it into `config`": every driver contract refuses
      // `config.password` (and a `user:password@` URL), so that prescription
      // led straight into a second refusal. `external.credentialsRef` is valid
      // in every schemaMode (#8153), so it is the one answer for both.
      password:
        '`password` must never be inlined on a datasource, and not in `config` either: the '
        + 'driver contracts refuse `config.password` and a `user:password@` URL. Bind the secret '
        + "instead: the Setup → Datasources connection form's secret field encrypts it into "
        + '`sys_secret` and stores the opaque handle at `external.credentialsRef`, or set that '
        + 'key to a handle the secret store minted (e.g. '
        + '`external: { credentialsRef: "sys_secret:9f2c" }`). `external.credentialsRef` is '
        + 'valid in every `schemaMode`, a managed datasource included. '
        + CODE_DEFINED_CREDENTIAL_ROUTE,
      readReplicas: RETIRED_READ_REPLICAS,
      replicas: RETIRED_READ_REPLICAS,
      capabilities: RETIRED_CAPABILITIES.capabilities,
      readOnly: RETIRED_CAPABILITIES.readOnly,
      retryPolicy: RETIRED_DATASOURCE_BLOCKS.retryPolicy,
      retry: RETIRED_DATASOURCE_BLOCKS.retryPolicy,
      healthCheck: RETIRED_DATASOURCE_BLOCKS.healthCheck,
      healthcheck: RETIRED_DATASOURCE_BLOCKS.healthCheck,
    },
    history:
      'Until this shape was closed, these were dropped silently — a connection key written one level too high '
      + 'left the datasource connecting on driver defaults rather than failing.',
  },
  {
  /**
   * Machine Name. Refuses the route-shadowed names
   * ({@link ROUTE_SHADOWED_DATASOURCE_NAMES}): the admin API could never read
   * a datasource of that name by name.
   */
  name: z.string()
    .regex(/^[a-z_][a-z0-9_]*$/)
    .regex(NOT_ROUTE_SHADOWED_NAME, { error: routeShadowedNameRefusal })
    .describe(
      `Unique datasource identifier (snake_case). Reserved: ${quotedRouteShadowedNames}, a path the `
      + 'datasource admin API serves itself, so a datasource of that name could never be read by name.',
    ),
  
  /** Human Label */
  label: z.string().optional().describe('Display label'),
  
  /** Driver */
  driver: DriverType.describe('Underlying driver type'),
  
  /** 
   * Connection Configuration 
   * Specific to the driver (e.g., host, port, user, database, bucket, etc.)
   * Never carries the credential: the driver contracts refuse an inline
   * password, and the secret is bound through `external.credentialsRef`.
   */
  config: z.record(z.string(), z.unknown()).describe('Driver specific configuration'),
  
  /**
   * Connection Pool Configuration
   * Standard connection pooling settings.
   */
  pool: strictObject(
  {
    surface: "this datasource's pool config",
    aliases: {
      minimum: 'min',
      maximum: 'max',
      minconnections: 'min',
      maxconnections: 'max',
      idletimeout: 'idleTimeoutMillis',
      idletimeoutms: 'idleTimeoutMillis',
      connectiontimeout: 'connectionTimeoutMillis',
      connectiontimeoutms: 'connectionTimeoutMillis',
      acquiretimeoutmillis: 'connectionTimeoutMillis',
    },
    history:
      'Until this shape was closed, these were dropped silently — the pool ran on its defaults (min 0, max 10) '
      + 'no matter what was written. Note both timeouts end in `Millis`, not `Ms`.',
  },
  {
    min: z.number().default(0).describe('Minimum connections'),
    max: z.number().default(10).describe('Maximum connections'),
    idleTimeoutMillis: z.number().default(30000).describe('Idle timeout'),
    connectionTimeoutMillis: z.number().default(3000).describe('Connection establishment timeout'),
  }).optional().describe('Connection pool settings'),

  // `readReplicas` was removed here (#4468) — see RETIRED_READ_REPLICAS. It
  // declared replica connections nothing opened; read/write splitting does not
  // exist in the platform, so there was no consumer for it to reach.

  /**
   * Capability Overrides
   * Manually override what the driver claims to support.
   */
  

  /** SSL/TLS Configuration */
  ssl: strictObject(
  {
    surface: "this datasource's ssl config",
    aliases: {
      active: 'enabled',
      ssl: 'enabled',
      tls: 'enabled',
      rejectunauthorised: 'rejectUnauthorized',
      cacert: 'ca',
      certificate: 'cert',
      clientcert: 'cert',
      privatekey: 'key',
      clientkey: 'key',
    },
    guidance: {
      insecure:
        '`insecure` is not an ssl key. To accept a self-signed certificate set '
        + '`rejectUnauthorized: false` — deliberately, and never against a production database.',
    },
    history:
      'Until this shape was closed, these were dropped silently — which meant a TLS setting that never took '
      + 'effect looked identical to one that did.',
  },
  {
    enabled: z.boolean().default(false).describe('Enable SSL/TLS for database connection'),
    rejectUnauthorized: z.boolean().default(true).describe('Reject connections with invalid/self-signed certificates'),
    ca: z.string().optional().describe('CA certificate, as PEM text (paste the content of the file; a file path is refused)'),
    cert: z.string().optional().describe('Client certificate, as PEM text (paste the content of the file; a file path is refused)'),
    /**
     * The client PRIVATE key: a credential VALUE (`.meta({ credential: 'value' })`),
     * so every metadata read exit withholds it and names `ssl.key` in
     * `redactedKeys` (`kernel/metadata-type-redaction.ts`). `ca` and `cert`
     * are public material and stay served.
     */
    key: z.string().optional().describe('Client private key, as PEM text (paste the content of the file; a file path is refused)').meta({ credential: 'value' }),
  }).optional().describe('SSL/TLS configuration for secure database connections'),

  /** Description */
  description: z.string().optional().describe('Internal description'),
  
  /** Is enabled? */
  active: z.boolean().default(true).describe('Is datasource enabled'),

  /**
   * Auto-connect opt-in (ADR-0062 D2(c)).
   *
   * Forces the runtime to build a live driver for this datasource at boot even
   * when it is `managed` and nothing routes to it. By default a declared
   * datasource only auto-connects when it is `external` or an object explicitly
   * binds to it via `object.datasource` (see ADR-0062 D2). Set this to opt a
   * managed, unrouted datasource into the live-connection lifecycle.
   */
  autoConnect: z.boolean().default(false)
    .describe('Force a live driver connection at boot even when managed + unrouted (ADR-0062 D2).'),

  /**
   * Schema Ownership Mode (ADR-0015)
   * Declares whether ObjectStack owns this schema (`managed`, default) or
   * is a guest in a mature external database (`external` / `validate-only`).
   */
  schemaMode: SchemaModeSchema.default('managed'),

  /**
   * External Federation Settings (ADR-0015)
   * Required when `schemaMode !== 'managed'`. On a managed datasource the
   * block may carry `credentialsRef` — and only it — because the wizard's
   * `createDatasource` writes the secrets-store reference there whatever the
   * schema mode; every federation key is still refused on managed (#8153).
   */
  external: ExternalDatasourceSettingsSchema.optional(),

  /**
   * Provenance (ADR-0015 Addendum)
   *
   * Server-managed, read-only. Distinguishes code-defined datasources
   * (`code` — authored as `*.datasource.ts`, GitOps-owned, read-only in the
   * UI) from runtime datasources (`runtime` — created via the Studio wizard,
   * persisted in the runtime metadata store, environment-scoped, editable).
   *
   * Never accepted from client input: the runtime stamps `code` on artefact
   * load and `runtime` on UI create. Defaults to `code` for artefact-defined
   * datasources that predate this field.
   */
  origin: z.enum(['code', 'runtime']).default('code')
    .describe('Datasource provenance (server-managed, read-only)'),

  // ADR-0010 — runtime protection envelope (internal — set by the loader).
  // MISSING until the registered-type invariant test was written: `datasource`
  // closed strict in the #4001 data step without declaring it, so the
  // `_packageId` / `_provenance` that `MetadataPlugin` stamps on every
  // registered type were REJECTED here. Same live defect as `hook`, and the
  // same one `permission` hit as a 422 on the ADR-0094 overlay path before
  // Tier-A declared them (#4001 findings log, entries 2/8).
  ...MetadataProtectionFields,
}).superRefine((ds, ctx) => {
  // The `config` gate (#4410). `config` is parsed against the contract for the
  // declared driver and every issue is re-pathed under the slot it came from —
  // the author sees `config.hostname`, not a detached message.
  //
  // #4410 ran this over each `readReplicas` entry too. #4468 removed that along
  // with the key: validating entries for connections nothing opens spends the
  // author's trust on a slot that cannot pay it back.
  reportDriverConfigIssues(ctx, ds.driver, ds.config, ['config']);

  // commit d491625c1 (url branch) + #9147 (composed branch) — see
  // CREDENTIALS_REF_MONGO_URL_NO_USER_REFUSED and
  // CREDENTIALS_REF_MONGO_NO_USERNAME_REFUSED. Neither can live in
  // `MongoConfigSchema` (a config-level refinement sees only `config`;
  // `credentialsRef` sits on the datasource), so both run here, where both
  // halves are visible at once. They compose independently with the config
  // gate above: a config also violating #8082/#8336, or the refusal of a
  // credential in mongo's `options` passthrough (commit 24206416a), reports
  // those issues too, each at its own path.
  //
  // The two arms split on the connect path's OWN branch test, not on key
  // presence: `buildMongoUrl` opens `if (explicit) return explicit;`, so a
  // TRUTHY `config.url` is the DSN branch and anything falsy composes from the
  // discrete fields. Splitting any other way misjudges `url: ''` — before
  // #9147 it took the url arm and was refused for "naming no user" even with a
  // live discrete `username`, i.e. a configuration that connects
  // authenticated today was rejected at publish. Each arm now judges exactly
  // the branch that will run.
  if (resolveDriverId(ds.driver) === 'mongodb' && ds.external?.credentialsRef) {
    const url = ds.config?.['url'];
    if (typeof url === 'string' && url !== '') {
      if (urlUserinfoUsername(url) === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['config', 'url'],
          message: CREDENTIALS_REF_MONGO_URL_NO_USER_REFUSED,
        });
      }
    } else if (url === undefined || url === '') {
      // A non-string `url` (`42`, `null`) reaches neither arm: it has no
      // branch to predict and the config gate already reports the type error.
      const username = ds.config?.['username'];
      if (username === undefined || username === '') {
        ctx.addIssue({
          code: 'custom',
          path: ['config', 'username'],
          message: CREDENTIALS_REF_MONGO_NO_USERNAME_REFUSED,
        });
      }
    }
  }

  // ADR-0015 amendment D7 — the pairings `external.connector` can never serve.
  // Whether the named instance is declared needs the stack's `connectors`, so
  // that half runs in `stack.zod.ts` (`collectDatasourceConnectorErrors`).
  if (ds.external?.connector !== undefined) {
    if (ds.external.credentialsRef) {
      ctx.addIssue({
        code: 'custom',
        path: ['external', 'connector'],
        message: CONNECTOR_WITH_CREDENTIALS_REF_REFUSED,
      });
    }
    const builtinDriver = resolveDriverId(ds.driver);
    if (builtinDriver !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['external', 'connector'],
        message: connectorOnBuiltinDriverRefusal(builtinDriver),
      });
    } else if (ds.schemaMode === 'managed') {
      // Skipped on a built-in driver: that refusal already says to drop the
      // key, and this one would prescribe a mode the key still cannot use.
      ctx.addIssue({
        code: 'custom',
        path: ['external', 'connector'],
        message: CONNECTOR_ON_MANAGED_REFUSED,
      });
    }
  }

  // [#29762] `external.rowCap` is read only by the plugin-driver floor.
  if (ds.external?.rowCap !== undefined) {
    const builtinDriver = resolveDriverId(ds.driver);
    if (builtinDriver !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['external', 'rowCap'],
        message: rowCapOnBuiltinDriverRefusal(builtinDriver),
      });
    }
  }

  // ADR-0015 §4.6 — a federation-only dialect is never a managed store.
  if (ds.schemaMode === 'managed' && isFederationOnlyDriver(ds.driver)) {
    ctx.addIssue({
      code: 'custom',
      path: ['schemaMode'],
      message: federationOnlyDriverOnManagedRefusal(resolveDriverId(ds.driver)!),
    });
  }

  // The block's own defaults (`enabled: false`, `rejectUnauthorized: true`)
  // ask for nothing; any key that would ask for TLS or shape it is refused.
  if (
    resolveDriverId(ds.driver) === 'oracle'
    && ds.ssl
    && (ds.ssl.enabled === true || ds.ssl.rejectUnauthorized === false || !!ds.ssl.ca || !!ds.ssl.cert || !!ds.ssl.key)
  ) {
    ctx.addIssue({ code: 'custom', path: ['ssl'], message: ORACLE_SSL_BLOCK_REFUSAL });
  }

  if (ds.schemaMode !== 'managed' && !ds.external) {
    ctx.addIssue({
      code: 'custom',
      path: ['external'],
      message: `schemaMode='${ds.schemaMode}' requires 'external' settings.`,
    });
  }
  if (ds.schemaMode === 'managed' && ds.external) {
    const federationKeys = managedFederationContentKeys(ds.external);
    if (federationKeys.length > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['external'],
        message: `'external' settings only apply when schemaMode != 'managed'. `
          + `A managed datasource may carry 'external.credentialsRef' (and only it) — `
          + `remove: ${federationKeys.join(', ')}.`,
      });
    }
  }
}));

/**
 * Parsed shape of an empty `external` block — every key a default. Lazily
 * computed so the module does not pay a parse at load time.
 */
let parsedEmptyExternal: ExternalDatasourceSettingsParsed | undefined;

/**
 * The federation keys a managed datasource's `external` block effectively
 * carries (#8153) — empty means the block is `credentialsRef` plus inert
 * defaults, which is the exact shape the Studio wizard's `createDatasource`
 * persists on managed rows (the secret goes to the secrets store; the row
 * keeps the reference).
 *
 * The comparison is against the parsed-empty baseline — VALUES, not key
 * presence — deliberately: this refinement runs post-parse, where defaults
 * are already applied, so a re-parsed stored row (or a `PUT /meta` round-trip
 * of served output) legitimately carries every default key. Refusing on key
 * presence would 422 the exact round-trip this allowance exists to keep
 * valid. An explicitly-written default is byte-equal to an applied one and
 * semantically inert either way; any non-default federation value — write
 * gating, schema whitelist, drift validation, query caps — still refuses.
 */
function managedFederationContentKeys(external: ExternalDatasourceSettingsParsed): string[] {
  const baseline = (parsedEmptyExternal ??= ExternalDatasourceSettingsSchema.parse({}));
  return Object.keys(external)
    // `connector` on a managed datasource has its own refusal, which prescribes
    // the schema mode rather than the deletion this list's message gives.
    .filter((key) => key !== 'credentialsRef' && key !== 'connector')
    .filter((key) => !sameParsedValue(
      (external as Record<string, unknown>)[key],
      (baseline as Record<string, unknown>)[key],
    ))
    .sort();
}

/** Structural equality over parsed plain data (objects/arrays/primitives). */
function sameParsedValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length
      && a.every((value, i) => sameParsedValue(value, b[i]));
  }
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  return aKeys.length === bKeys.length
    && aKeys.every((key) => sameParsedValue(
      (a as Record<string, unknown>)[key],
      (b as Record<string, unknown>)[key],
    ));
}

export type Datasource = z.input<typeof DatasourceSchema>;
/** Post-parse shape of {@link Datasource} — defaults applied, transforms run (ADR-0122). */
export type DatasourceParsed = z.infer<typeof DatasourceSchema>;

/**
 * Type-safe factory for an external data connection (datasource). Validates at authoring time via
 * `.parse()` and accepts input-shape config (optional defaults, CEL
 * shorthand) — preferred over a bare `: Datasource` literal.
 */
export function defineDatasource(config: z.input<typeof DatasourceSchema>): DatasourceParsed {
  return DatasourceSchema.parse(config);
}
