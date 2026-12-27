# ADR-0015: External Datasource Federation

**Status**: Accepted — backend/REST/CLI implemented; Studio UI + extra dialect drivers pending (proposed 2026-05-29 · calibrated 2026-06-12)
**Deciders**: ObjectStack Protocol Architects
**Builds on**: [ADR-0005](./0005-metadata-customization-overlay.md) (one Zod source of truth per metadata type)
**Consumers**: `@objectstack/spec`, `@objectstack/runtime`, `@objectstack/objectql`, `@objectstack/plugins/driver-sql`, `@objectstack/services/service-ai`, `@objectstack/cli`, `../objectui`
**Amended by**: [ADR-0143](./0143-outbound-connector-auth-is-open-tier.md) (2026-10-27), attribution only — see the note below. D7 (2026-10-29, ruling 6486136301 on #27298) — an API-backed datasource may borrow a declared connector instance's credential through `external.connector`; see the D7 note below. #27688 (2026-10-30), example only — §8's `credentialsRef` is a `sys_secret:` handle, the only form the shipped secret binder resolves; see the note under §8. #27917 (2026-10-30), dialect list only — §4.6 names the `odata` vocabulary the matrix gained with #27745. #28208 (2026-10-31, ruling 6525963988 on #27687) — a datasource defined in code reads its credential at connect from `OS_DATASOURCE_<NAME>_PASSWORD`, behind the host switch `OS_DATASOURCE_ENV_CREDENTIALS`; see the note under §10 and the correction in the D7 note. 2026-11-03 (maintainer ruling in the security channel, D1 = B, D2 = (c2)+(a)) — under a walled tenancy posture every external object states its organization scope, or the boot is refused by name; see the note under §10 and the sentence added to the D7 note. #31328 (2026-11-08) — §4.6 names the `oracle` vocabulary, with how `NUMBER(p,s)` and `RAW(16)` are read, and its federation-only scope; §5.1 gains the federation-only arm of the DDL gate. #31327 (2026-11-08) — a second federation-only driver, SQL Server (`mssql`): §4.6 names the `mssql` vocabulary and its one dialect-only lossy rule, and the two dialects' lossy moves share one table; §5.1's federation-only arm names both drivers. #31592 (2026-11-09) — §4.6: with the `HEXTORAW` bind of #31390 on `main`, an Oracle `RAW(16)` column backs a `lookup`, `master_detail` or `user` field exactly again; only its `text` pairing stays `'lossy'`. 2026-11-10 ([ADR-0153](./0153-one-way-sync-in-beside-federation.md), Proposed; #31780), pointer only — §2.2's two `DataSync` non-goals point mirrors at one-way sync-in; see the amendment note under §2.2. #41907 (2026-12-22, PR #42854; ruling 7934197174 on #41907) — a `default` the host resolved from a datasource the project declares in code reads that datasource's `OS_DATASOURCE_<NAME>_PASSWORD`, and every other `default` still reads none; see the 2026-12-22 note under §10. #45518 (2026-12-27), text only — §4.6: with #43516 on `main`, a `mysql` `binary(16)` column is `uuid`, so `mysql` is beside `oracle` a dialect whose type parameters change the answer, and `DIALECT_LOSSY_RULES` has a `mysql` row for that column: its `text` pairing is `'lossy'`, and so are `file`, `image` and `signature`.

> **Amendment note D7 (2026-10-29, ruling 6486136301, letter A) — a second credential channel.**
> §10 says credentials reach a datasource only through `credentialsRef`. That stays true for a
> database *(amended 2026-10-31, #28208: a database datasource defined in code has a third route,
> the environment variable derived from its name — see the note under §10)*. An **API-backed**
> datasource (a plugin-contributed driver over a vendor API, such as
> OData) may instead name a declared connector instance in `external.connector` and borrow that
> instance's credential — whichever kind its `auth` declares (`ConnectorInstanceAuthSchema`:
> `bearer`, `api-key` and `basic` today; ADR-0143 D2 adds the grant-bearing `oauth2`,
> `app-credential` and `signed`), resolved as ADR-0143 D4 resolves the instance's own: a static kind
> once at materialization, a grant-bearing kind per dispatch. The datasource connection service hands
> it to the driver (the runtime half, #27746). One Connect per vendor then serves both the connector's
> actions (flows) and the datasource's records (virtual objects), and one reconnect restores both.
> The contract (`packages/spec/src/data/datasource.zod.ts#ExternalDatasourceSettingsSchema`):
>
> - `connector` and `credentialsRef` are exclusive; a datasource carrying both is refused, rather
>   than one silently winning.
> - `connector` is refused on a built-in database driver (it lends an HTTP credential) and on a
>   managed datasource (an API-backed datasource's schema is the remote system's).
> - The named instance must be declared in the same stack: a `connectors` entry with a
>   `provider` and an `auth` other than `none`. Anything else is refused at build
>   (`packages/spec/src/stack.zod.ts#collectDatasourceConnectorErrors`).
>
> Execution identity is not reopened: ADR-0143 Q1 = A (organization-shared) applies to the
> virtual-object read as to the flow dispatch, and object permissions and RLS stay the only gate
> on what a user sees. A datasource stays environment-scoped (§10). The connection it borrows is
> selected per dispatch by the request's organization, and a read that carries no organization
> (a boot-time drift check, a schedule) uses the instance's connection only when exactly one exists
> (ADR-0143 D4). Under the ruled single-organization posture (#27230 S1: one environment, one
> organization), that is always exactly one, so the environment-level datasource and the
> `(organization, connector instance)` connection record meet without a new rule. A shared
> environment hosting several organizations is outside S1: there a no-organization read is
> refused, never answered from an arbitrary organization's grant. Not taken: a second auth block
> on the datasource (two grants per vendor that drift), and a static key for OAuth sources.
> *(Amended 2026-11-03, see the note under §10: in such an environment, whose rows an external
> object serves — one organization's or every organization's — is the object's own declaration,
> and an object that makes none is refused at boot rather than read as shared.)*

> **Amendment note (2026-10-27, ADR-0143) — attribution only, no decision changes.** ADR-0018,
> ADR-0022, ADR-0023, ADR-0024 and ADR-0097 put OAuth2 refresh and per-tenant connection lifecycle
> in the enterprise tier "per ADR-0015", and the code repeats it (`connector-auth.zod.ts`,
> `credential-resolver.ts`). This record draws no such line. It names neither OAuth nor an
> enterprise tier; its §10 says only that credentials are a `credentialsRef` into a secrets service.
> ADR-0143 moves outbound connector auth into the open tier. Nothing here changes; cite ADR-0143,
> not this record, for where connector auth sits.

> **Path note (2026-09), paths only — no decision changes.** Five paths this record cites are
> historical and deliberately unlinked: `packages/spec/src/data/external-lookup.zod.ts` (retired
> under ADR-0049 enforce-or-remove, `29488ccae`, 2026-08-12), `packages/spec/src/automation/sync.zod.ts`
> (the L1 "Simple Sync" layer was retired whole, `891d345a7`, 2026-08-03), and
> `packages/services/service-ai/src/tools/query-data.tool.ts` +
> `packages/services/service-ai/src/schema-retriever.ts` (`service-ai` removed under ADR-0025 S2,
> `21d4f8901`, 2026-06-25). `packages/spec/src/shared/error-map.ts` is a **proposed** path — no file
> has ever existed there. Each is kept as written because it records this decision's surface at the
> time it was taken.

---

## 0. Context

ObjectStack today owns its own database: the `default` datasource is a
managed Postgres/SQLite where the framework freely runs DDL
(`createTable`, `alterTable`, migrations from `ISchemaDiffService`).
The protocol already includes:

- `Datasource` (`packages/spec/src/data/datasource.zod.ts`) — connection
  + driver + capabilities (transactions, queryFilters, readOnly, …).
- `Object.datasource` (`packages/spec/src/data/object.zod.ts#datasource`) — per-object
  routing key, defaulting to `'default'`.
- `ISchemaDiffService` (`packages/spec/src/contracts/schema-diff-service.ts`) —
  introspect → diff → migration plan.
- `ExternalLookup` (`packages/spec/src/data/external-lookup.zod.ts`) —
  per-field REST/OData/GraphQL live lookup with caching, retry, JSONPath
  extraction. **Not** a table-level federation primitive.
- `DataSync` (`packages/spec/src/automation/sync.zod.ts`) — batch/incremental
  replication between systems via connector instances.
- AI surface: `IDataEngine`-backed `query_data` tool, `SchemaRetriever`,
  `data-chat-agent`, `metadata-assistant-agent` — all consume objects
  uniformly through `IMetadataService` + ObjectQL.

What is **missing** for the "plug ObjectStack into a mature warehouse and
let the AI chat with it" use case:

1. **Ownership semantics.** Nothing in `Datasource` distinguishes
   "ObjectStack owns this schema" from "this is somebody else's
   production database — never touch DDL." The `capabilities.readOnly`
   flag only hints at query pushdown; it does not gate migrations.
2. **Boot-time validation.** No mechanism verifies that an externally
   bound object matches the remote table; declaring a wrong column type
   silently produces runtime errors at query time.
3. **Reverse introspection workflow.** `IDataEngine` drivers can
   `introspectSchema()`, but there is no CLI / UI / service that turns
   that into an ObjectStack `Object` draft.
4. **Catalog persistence.** Repeated introspection is expensive; we have
   no metadata type to cache the remote schema snapshot and surface
   drift.
5. **Write safety.** Writes through external datasources are neither
   blocked nor explicitly opted into.
6. **AI prompt awareness.** `SchemaRetriever` does not tell the LLM that
   a given object is external/read-only, so the model may attempt
   schema-mutating tool calls or generate unsafe writes.

This ADR proposes a single, layered solution that closes all six gaps
**without introducing a new metadata type for federated objects** —
keeping ADR-0005's "one Zod source per type" invariant intact.

---

## 1. Decision

Add **External Datasource Federation** as a first-class capability of
the existing `Datasource` and `Object` protocols, governed by three
runtime gates and supported by one new metadata type (`external_catalog`)
plus one new service contract (`IExternalDatasourceService`).

A federated object is still an `Object`. Its remote-ness is expressed by:

- the **datasource it points to** (`schemaMode !== 'managed'`), and
- an optional **`object.external`** sub-record describing the remote
  binding (table name, schema, column map, writability).

All downstream consumers (views, ObjectQL, REST, AI tools, permissions,
audit) continue to see a normal `Object`. Differences in behaviour are
enforced inside the runtime gates and the driver layer.

---

## 2. Goals and Non-Goals

### 2.1 Goals

- Configure mature external databases (Postgres, MySQL, Snowflake,
  BigQuery, MongoDB, …) through CLI **and** Studio UI.
- Register existing remote tables as ObjectStack objects **without
  touching the remote schema**.
- **Fail-fast** at registration / boot time when an object definition
  diverges from the remote table; emit an actionable diff.
- Make all existing capabilities work transparently for federated
  objects: ObjectQL pushdown, REST/GraphQL auto-routes, Views,
  Dashboards, Reports, AI Data Chat, AI report agents, RBAC, audit,
  realtime (where the driver supports it).
- Default to read-only; require **two explicit opt-ins** (datasource
  level + object level) to enable writes.
- Coexist with `ExternalLookup` (per-field HTTP) and `DataSync`
  (batch replication) without overlap or ambiguity.

### 2.2 Non-Goals (v1)

- Cross-datasource distributed transactions.
- Reverse DDL push (ObjectStack will never alter the remote schema).
- Replacing dedicated ETL — heavy batch ingestion remains the job of
  `DataSync` + connector plugins.
- Multi-statement stored-procedure invocation through ObjectQL.
- Cross-datasource joins (documented as a future workstream; users
  should mirror dimension tables via `DataSync` for now).

> **Amendment note (2026-11-10, #31780 — [ADR-0153](./0153-one-way-sync-in-beside-federation.md), Proposed) —
> where a mirror goes.** Two non-goals above send ingestion and mirrored dimension tables to `DataSync`, a layer
> retired whole in protocol 17 and not revived (the path note at the top; ruling `6731568115` on #31763). A mirror of
> remote rows into a local object is ADR-0153's one-way sync-in: a `mapping` whose source is a connector or a
> federated object (a warehouse table included), pulled by a `job`, into an object marked `managedBy: 'synced'`.
> Transforms stay out of the platform: they are the warehouse's or the ETL vendor's. The non-goals themselves are
> unchanged.

---

## 3. Conceptual Model

```
┌──────────────────────────────────────────────────────────────────────┐
│                        ObjectStack Environment                       │
│                                                                      │
│   ┌─────────────┐      ┌──────────────────┐      ┌───────────────┐   │
│   │ Datasource  │◀────▶│ ExternalCatalog  │◀────▶│ Federated     │   │
│   │ schemaMode= │      │ (remote schema   │      │ Object        │   │
│   │ 'external'  │      │  snapshot+drift) │      │ external: {…} │   │
│   └─────────────┘      └──────────────────┘      └───────────────┘   │
│         │                                                │           │
│         │ routed via Object.datasource                   │           │
│         ▼                                                ▼           │
│   ┌──────────────────────┐                  ┌──────────────────────┐ │
│   │ Mature External DB   │  ◀── ObjectQL ──│ AI / Views / REST    │ │
│   │ (Postgres, Snowflake │      pushdown    │ unchanged consumers  │ │
│   │  MySQL, BigQuery…)   │                  │                      │ │
│   └──────────────────────┘                  └──────────────────────┘ │
└──────────────────────────────────────────────────────────────────────┘
```

Three new protocol artefacts:

| Artefact                  | Kind                    | Purpose                                                                          |
|:--------------------------|:------------------------|:---------------------------------------------------------------------------------|
| `Datasource.schemaMode`   | new field on existing   | Declare ownership (`managed` / `external` / `validate-only`).                    |
| `Object.external`         | new field on existing   | Per-object remote binding (table name, schema, writability, column overrides).   |
| `ExternalCatalog`         | **new metadata type**   | Cached remote schema snapshot + last validation diff, surfaced in Studio.        |

One new service contract: `IExternalDatasourceService` (introspect,
generate draft, refresh catalog, validate).

### 3.1 Why no `external_object` metadata type?

Introducing a parallel `external_object` Zod schema would force every
downstream consumer (views, ObjectQL planner, permissions, AI tools,
REST generator) to special-case two object shapes — violating
ADR-0005's "one Zod source per metadata type" invariant and roughly
doubling the protocol surface.

Instead, externality is a **property of the binding**, not a new
metadata kind. A federated object is still an `object` in
`DEFAULT_METADATA_TYPE_REGISTRY`; the difference is encoded by the
`datasource` it points to and an optional `external` sub-record.

---

## 4. Spec Layer Changes

All schemas live in `packages/spec/src/`. Each change is additive and
backward-compatible (defaults preserve current behaviour).

### 4.1 `data/datasource.zod.ts`

```ts
export const SchemaModeSchema = z.enum([
  'managed',        // ObjectStack owns this schema: DDL + migrations allowed.
  'external',       // Mature external DB: DDL forbidden; mismatch fails boot.
  'validate-only',  // Like external, but mismatches warn instead of fail.
]).describe('Schema ownership mode');

export const ExternalDatasourceSettingsSchema = z.object({
  label: z.string().optional()
    .describe('Display label, e.g. "Snowflake — ANALYTICS / PROD"'),
  allowedSchemas: z.array(z.string()).optional()
    .describe('Whitelist of remote schemas/databases that may be exposed.'),
  allowWrites: z.boolean().default(false)
    .describe('Global write gate. Individual objects must also opt in.'),
  validation: z.object({
    onMismatch: z.enum(['fail', 'warn', 'ignore']).default('fail'),
    checkOnBoot: z.boolean().default(true),
    checkIntervalMs: z.number().optional()
      .describe('Optional background drift-check interval.'),
  }).default({}),
  credentialsRef: z.string().optional()
    .describe('Reference into the secrets store; never inline credentials.'),
  queryTimeoutMs: z.number().default(30_000)
    .describe('Hard cap on per-query execution time.'),
});

export const DatasourceSchema = lazySchema(() => z.object({
  // …existing fields…
  schemaMode: SchemaModeSchema.default('managed'),
  external: ExternalDatasourceSettingsSchema.optional(),
}).superRefine((ds, ctx) => {
  if (ds.schemaMode !== 'managed' && !ds.external) {
    ctx.addIssue({
      code: 'custom',
      path: ['external'],
      message: `schemaMode='${ds.schemaMode}' requires 'external' settings.`,
    });
  }
  if (ds.schemaMode === 'managed' && ds.external) {
    ctx.addIssue({
      code: 'custom',
      path: ['external'],
      message: `'external' settings only apply when schemaMode != 'managed'.`,
    });
  }
}));
```

### 4.2 `data/object.zod.ts`

```ts
export const ObjectExternalBindingSchema = z.object({
  remoteName: z.string().optional()
    .describe('Remote table/view name. Defaults to object.name.'),
  remoteSchema: z.string().optional()
    .describe('Remote schema/database qualifier.'),
  writable: z.boolean().default(false)
    .describe('Per-object write opt-in (also requires datasource.external.allowWrites).'),
  columnMap: z.record(z.string(), z.string()).optional()
    .describe('Remote column name → local field name.'),
  introspectedAt: z.string().datetime().optional()
    .describe('Set by `os datasource introspect`; informational.'),
  ignoreColumns: z.array(z.string()).optional()
    .describe('Remote columns to skip during validation (dev convenience).'),
});

export const ObjectSchema = lazySchema(() => z.object({
  // …existing fields, including:
  // datasource: z.string().optional().default('default'),
  external: ObjectExternalBindingSchema.optional(),
}));
```

The cross-field invariant ("`object.external` only when its datasource
has `schemaMode !== 'managed'`") is enforced at metadata-load time,
not in the Zod schema, because the datasource may live in another
artefact.

### 4.3 `data/external-catalog.zod.ts` (new)

```ts
export const ExternalColumnSchema = z.object({
  name: z.string(),
  sqlType: z.string(),
  nullable: z.boolean(),
  primaryKey: z.boolean().default(false),
  suggestedFieldType: z.string().optional(),
});

export const ExternalTableSchema = z.object({
  remoteSchema: z.string().optional(),
  remoteName: z.string(),
  columns: z.array(ExternalColumnSchema),
  indexes: z.array(z.object({
    name: z.string(),
    columns: z.array(z.string()),
    unique: z.boolean(),
  })).optional(),
  rowCountEstimate: z.number().optional(),
});

export const ExternalCatalogSchema = lazySchema(() => z.object({
  name: z.string().regex(/^[a-z_][a-z0-9_]*$/)
    .describe('Catalog id, conventionally `<datasource>_catalog`.'),
  datasource: z.string()
    .describe('Datasource.name this catalog snapshots.'),
  snapshotAt: z.string().datetime(),
  tables: z.array(ExternalTableSchema),
}));
```

Register in `DEFAULT_METADATA_TYPE_REGISTRY` with:

```ts
{ name: 'external_catalog', allowOrgOverride: false, schema: ExternalCatalogSchema }
```

### 4.4 `shared/external-errors.ts` (new)

```ts
export type SchemaDiffEntryKind =
  | 'missing_table' | 'missing_column' | 'type_mismatch'
  | 'nullability_mismatch' | 'unmapped_column' | 'pk_mismatch';

export interface SchemaDiffEntry {
  kind: SchemaDiffEntryKind;
  remoteSchema?: string;
  remoteName?: string;
  column?: string;
  expected?: string;
  actual?: string;
  severity: 'error' | 'warning';
}

export class ExternalSchemaMismatchError extends Error {
  readonly code = 'EXTERNAL_SCHEMA_MISMATCH';
  constructor(
    readonly datasource: string,
    readonly object: string,
    readonly diffs: SchemaDiffEntry[],
  ) { super(renderDiffMessage(datasource, object, diffs)); }
}

export class ExternalWriteForbiddenError extends Error {
  readonly code = 'EXTERNAL_WRITE_FORBIDDEN';
}

export class ExternalSchemaModeViolationError extends Error {
  readonly code = 'EXTERNAL_SCHEMA_MODE_VIOLATION';
}
```

### 4.5 `contracts/external-datasource-service.ts` (new)

```ts
export interface RemoteTable {
  schema?: string;
  name: string;
  columnCount: number;
  rowCountEstimate?: number;
}

export interface GenerateDraftOpts {
  remoteSchema?: string;
  rename?: Record<string, string>;   // remote col → field name
  primaryKey?: string[];             // override PK detection
  includeColumns?: string[];
  excludeColumns?: string[];
}

export interface SchemaValidationResult {
  ok: boolean;
  datasource: string;
  object: string;
  diffs: SchemaDiffEntry[];
}

export interface SchemaValidationReport {
  ok: boolean;
  results: SchemaValidationResult[];
}

export interface IExternalDatasourceService {
  listRemoteTables(datasource: string, opts?: { schema?: string }): Promise<RemoteTable[]>;
  generateObjectDraft(datasource: string, remoteName: string, opts?: GenerateDraftOpts): Promise<unknown>;
  refreshCatalog(datasource: string): Promise<ExternalCatalog>;
  validateObject(objectName: string): Promise<SchemaValidationResult>;
  validateAll(): Promise<SchemaValidationReport>;
}
```

### 4.6 Type compatibility matrix

A pure module `packages/spec/src/data/type-compat.ts` maps SQL types
(`text`, `varchar`, `numeric(10,2)`, `timestamptz`, `jsonb`, …) to
ObjectStack field types, and exposes `isCompatible(remoteSqlType,
fieldType): boolean | 'lossy'`. The matrix is dialect-aware
(`postgres`, `mysql`, `sqlite`, `snowflake`, `bigquery`, `mongo`, `odata`,
`oracle`, `mssql`). New dialects extend the matrix; the matrix is unit-tested
independently. `mongo` and `odata` are the two vocabularies that are not SQL:
`DIALECT_ALIASES.mongo` maps BSON type names, and `DIALECT_ALIASES.odata` maps
the EDM primitive types an OData service's `$metadata` declares, except
`Edm.Duration` and the `Edm.Geography*` / `Edm.Geometry*` families, which it
leaves unmapped so a draft flags them for review.

`oracle` and `mysql` are the dialects whose type PARAMETERS change the answer, so they are
read before the matrix strips them (SQL Server's `(max)` length does not: an
`nvarchar(max)` is text like any `nvarchar`). On `mysql` it is the width of a `BINARY`
column: `binary(16)` is `uuid`, any other width is `binary`, and so is `VARBINARY(16)`
(#43516). On `oracle`, a `NUMBER` with scale > 0 is `decimal`; an
integral `NUMBER(p)` / `NUMBER(p,0)` (a negative scale counts its `p − s`
digits) is `integer` up to nine digits and `bigint` beyond, `NUMBER(*,0)` —
Oracle's `INTEGER` — included; a bare `NUMBER` is `decimal`. `RAW(16)` is
`uuid`, any other `RAW` `binary`. The driver reads it as a UUID string and binds
that string back through `HEXTORAW` for a comparison, a write and a by-id key
(#31390), so a `lookup`, `master_detail` or `user` field over it is exact; a
`text` field over it stays `'lossy'` on `oracle`, because its pattern operators
match the column's hex text, not the string it reads. `DATE` carries a time of day, so it is
`datetime`. A pre-23ai flag column (`NUMBER(1)` / `CHAR(1)`) is judged as the
integer or text it is, never coerced to `boolean`. The `oracle` and `mssql` driver ids
serve federation only: a datasource naming either with `schemaMode: 'managed'`
is refused at authoring, because the SQL driver models those databases for reads
and the double-opt-in write path only and emits no DDL for them, so a managed
sync would have nothing to send.

`mssql` is SQL Server: `DIALECT_ALIASES.mssql` reads `INFORMATION_SCHEMA` type
names, and maps `timestamp` to binary, because on SQL Server it is the
`rowversion` counter and not a date-time. A dialect moves a pairing to
`'lossy'` in one table, `DIALECT_LOSSY_RULES`, and only ever toward `'lossy'`:
`oracle` demotes the exact `text` pairing of `uuid` (above), and `mssql` adds one, a
text column backing a `json`, `tags` or `multiselect` field, because SQL Server
keeps JSON in `nvarchar(max)` and the SQL driver stores those fields there as
JSON text (#31327). `mysql` does both, for a `BINARY(16)` column only (#43516). It
demotes the exact `text` pairing of `uuid`, because the pattern operators match the
stored bytes, not the string the column reads as. It adds `file`, `image` and
`signature`: an import before #43516 drafted the column as `file`, and answered
`false` that field would stop the server at start under `onMismatch: 'fail'`.
MariaDB's own `UUID` type is not under this rule, so its `text` pairing stays exact.

---

## 5. Runtime Gates

Three gates enforce the ownership semantics. Each gate is a single
choke-point so the rules are auditable and cannot be bypassed by
accident.

### 5.1 Gate 1 — DDL gate (driver layer)

**Where**: every driver method that mutates schema
(`createTable`, `alterTable`, `dropTable`, plus the
`ISchemaDiffService.applyMigrations` implementation).

**Behaviour**:

```ts
if (datasource.schemaMode !== 'managed') {
  throw new ExternalSchemaModeViolationError(
    `DDL is forbidden on datasource '${datasource.name}' (schemaMode=${datasource.schemaMode}).`,
  );
}
```

**Concretely** — `packages/drivers/driver-sql/src/sql-driver.ts`
and `packages/drivers/driver-sql/src/sql-driver.ts` (current `createTable` / `alterTable` call sites) gain a
guard at the top. The `applyMigrations` implementation (forthcoming
in `service-migration` per ADR-0008) also calls this guard.

**Federation-only dialects** (#31328) — a second arm, after the
`schemaMode` check. A driver row §4.6 marks federation-only (`oracle`, `mssql`) has no
schema-emission path at all, so a DDL operation that passes the check above
(the driver runs `managed`) is still refused on that knex client, with
`UnsupportedDialectEmissionError`, reason `'federation-only'` (code
`SQL_DIALECT_EMISSION_UNSUPPORTED`, HTTP 501). Authoring already refuses a
`managed` datasource on such a driver (§4.6); this arm is the driver-layer
floor for a `SqlDriver` that reaches DDL without passing that check (one
constructed directly, say), and it names the supported clients and the `schemaMode: 'external'`
fix. A non-managed datasource on either driver meets the first arm, as every
other driver does, so DDL on a federation-only driver is refused in every mode.
No boot host offers such a driver as the platform database either: the
selection tables are built without its row (#31327).

### 5.2 Gate 2 — Boot validation (runtime layer)

**Where**: a new `external-validation-plugin` registered in
`@objectstack/runtime`, subscribed to `kernel:ready`.

**Behaviour**:

```ts
const report = await externalDatasourceService.validateAll();
for (const r of report.results.filter(r => !r.ok)) {
  const ds = datasources.get(r.datasource)!;
  const mode = ds.external?.validation.onMismatch ?? 'fail';
  if (mode === 'fail') throw new ExternalSchemaMismatchError(r.datasource, r.object, r.diffs);
  if (mode === 'warn') logger.warn({ diffs: r.diffs }, 'external schema drift');
}
```

The validator walks every object whose datasource has
`schemaMode !== 'managed'`, runs `IExternalDatasourceService.validateObject`,
and aggregates the report. Catalog snapshots are reused across
validations within a boot to avoid duplicate introspection.

Background drift checks: if `checkIntervalMs` is set, the plugin also
schedules a periodic re-validation that emits `external.schema.drift`
events on the kernel event bus (consumed by `audit` and `notification`
services).

### 5.3 Gate 3 — Write gate (data engine layer)

**Where**: `IDataEngine.insert/update/delete` (in
`packages/objectql/src/engine.ts`).

**Behaviour**:

```ts
if (datasource.schemaMode !== 'managed') {
  const dsAllows = datasource.external?.allowWrites ?? false;
  const objAllows = object.external?.writable ?? false;
  if (!(dsAllows && objAllows)) {
    throw new ExternalWriteForbiddenError(
      `Writes blocked: datasource.external.allowWrites=${dsAllows}, object.external.writable=${objAllows}.`,
    );
  }
}
```

The double opt-in (datasource **and** object) is intentional: an
administrator enabling writes on the warehouse must still annotate
each writable object explicitly.

### 5.4 Failure surface

| Gate              | Error                                | Where surfaced                                                      |
|:------------------|:-------------------------------------|:--------------------------------------------------------------------|
| DDL               | `ExternalSchemaModeViolationError`   | Migration runner, dev `pnpm dev` startup, CI `os migrate plan`.     |
| Boot validation   | `ExternalSchemaMismatchError`        | `kernel:ready` → process exits (mode=fail) or logs (mode=warn).     |
| Write             | `ExternalWriteForbiddenError`        | REST 403, ObjectQL mutation, AI tool error, returned to caller.     |

All three error classes carry a stable `code` field and are mapped to
the shared error envelope in `packages/spec/src/shared/error-map.ts`.

---

## 6. Service Layer

### 6.1 New service: `@objectstack/services/service-external-datasource`

Implements `IExternalDatasourceService` on top of the existing driver
`introspectSchema()` contract:

- `listRemoteTables(ds)` → `driver.introspectSchema()` filtered by
  `datasource.external.allowedSchemas`.
- `generateObjectDraft(ds, table, opts)` → renders a TypeScript
  `defineObject({ … })` source using the type-compat matrix; the draft
  carries an `// REVIEW:` comment on every column whose mapping is
  `'lossy'`.
- `refreshCatalog(ds)` → builds an `ExternalCatalog` record and writes
  it through `IMetadataService.upsert('external_catalog', …)`.
- `validateObject(name)` → loads the latest catalog (or refreshes if
  stale) and diffs against the object's field list using the
  type-compat matrix.
- `validateAll()` → fans out across all federated objects, parallelised
  per datasource.

The service is registered as a kernel service so plugins, the CLI, the
runtime plugin, and the REST layer can all consume it through DI.

### 6.2 REST routes

Added under `/api/v1/datasources/:name/external/...`:

```
GET    /tables                       → listRemoteTables
POST   /tables/:remote/draft         → generateObjectDraft (returns TS source)
POST   /refresh-catalog              → refreshCatalog
POST   /validate                     → validateAll for this datasource
GET    /catalog                      → latest ExternalCatalog
```

All routes require the `metadata:write` permission; reads require
`metadata:read`. The Studio UI consumes these.

### 6.3 CLI commands (`packages/cli`)

```
os datasource add        --name --driver --schema-mode --url [--credentials-ref]
os datasource list       [--mode external]
os datasource list-tables <name> [--schema]
os datasource introspect <name> --table <remote> [--out path] [--rename a=b ...]
os datasource refresh    <name>
os datasource validate   [<name> | --all]
os datasource remove     <name>
```

`os datasource introspect` is the canonical onboarding flow: it prints
the generated `*.object.ts` to stdout (or `--out`), already populated
with `datasource:` and `external: { remoteSchema, remoteName }`.

### 6.4 Studio UI (`../objectui`)

A new "External Data Sources" surface, served by the routes above:

1. **Connection wizard** — driver picker, credential entry (writes to
   secrets store, never to git), live "Test connection" button.
2. **Schema browser** — tree of catalog → schema → table → column with
   row-count estimates; "Import as Object" action per table.
3. **Mapping editor** — side-by-side remote columns vs. object fields
   with rename / type-override controls; preview pane shows the
   resulting `*.object.ts`.
4. **Validation panel** — green/yellow/red status per object with the
   diff list; "Refresh catalog" and "Re-validate" buttons.
5. **Drift inbox** — surfaces `external.schema.drift` events from the
   background checker.

The UI lives in the sibling `../objectui` repo per AGENTS.md; the
backend serves only the data plane.

---

## 7. AI Integration (the "free lunch")

The decisive design choice — keeping a federated object as a normal
`Object` — means the entire AI surface works **with one line of
prompt-side awareness** and zero changes to tools, agents, or
conversation services.

### 7.1 What just works

| Capability                                                | Why no changes needed                                                  |
|:----------------------------------------------------------|:-----------------------------------------------------------------------|
| `query_data` AI tool                                      | Resolves the object via `IMetadataService` and runs ObjectQL through `IDataEngine`; the engine routes by `object.datasource`. |
| `SchemaRetriever` schema injection                        | Iterates over all registered objects regardless of datasource.         |
| `data-chat-agent` / `metadata-assistant-agent`            | Consume `IDataEngine` + `IMetadataService` only.                       |
| Reports, dashboards, charts                               | Defined against objects, not against tables.                           |
| ObjectQL filter / sort / aggregation pushdown             | Driver capabilities already drive pushdown decisions.                  |
| REST `/api/v1/data/<object>` auto-routes                  | Generated from the object registry.                                    |
| RBAC / row-level security                                 | `plugin-security` applies the same policy graph; predicates are pushed into `WHERE`. |

### 7.2 The one prompt-side change

`SchemaRetriever.renderSnippet()` annotates each object with its
ownership and writability so the LLM does not propose unsafe actions:

```
### wh_order — Warehouse Order  [external, read-only, datasource=warehouse]
  - order_id: text (pk)
  - customer_id: text
  - amount: number
  - ordered_at: datetime
```

`data-chat-agent` and `metadata-assistant-agent` system prompts gain a
short rule:

> Objects marked `[external, read-only]` come from a customer's
> production database. You must not propose schema changes, writes, or
> destructive operations on them. Always include sensible `limit` and
> time-range filters when querying them.

### 7.3 Query safety nets for AI-generated workloads

To prevent a chatty LLM from melting a production warehouse:

- **Default LIMIT injection.** `query_data` wraps every AI-generated
  ObjectQL query with a `limit: 1000` unless the user explicitly asks
  for more.
- **Per-datasource timeout.** `Datasource.external.queryTimeoutMs`
  (default 30 s) is enforced inside the driver; the AI tool returns a
  truncated-with-hint result on timeout.
- **Read replica convention.** Documentation strongly recommends
  pointing the datasource at a read replica; this is policy, not code.
- **Audit trail.** Every ObjectQL execution against an external
  datasource emits an `external.query.executed` event (object, SQL,
  rows, ms, actor) consumed by `audit`.

---

## 8. End-to-End Example

```ts
// datasources/warehouse.datasource.ts
export default defineDatasource({
  name: 'warehouse',
  driver: 'postgres',
  schemaMode: 'external',
  config: { connectionString: process.env.WAREHOUSE_URL },
  external: {
    label: 'Analytics Warehouse (read replica)',
    allowedSchemas: ['public', 'mart'],
    allowWrites: false,
    validation: { onMismatch: 'fail', checkOnBoot: true },
    queryTimeoutMs: 15_000,
    // The opaque handle the secret store minted (Setup → Datasources binds
    // the password and writes it here); the shipped binder resolves only
    // `sys_secret:` handles.
    credentialsRef: 'sys_secret:9f2c…',
  },
});
```

> **Amendment note (2026-10-30, #27688) — the example's credential handle; no decision changes.**
> The `credentialsRef` above is the amended one; the original read
> `credentialsRef: 'secret:warehouse/readonly'`. That form parses, but nothing shipped resolves it.
> The datasource secret binder dereferences only a `sys_secret:<id>` handle, `<id>` being the
> `sys_secret` row the secret store minted when the credential was bound
> (`packages/services/service-datasource/src/datasource-secret-binder.ts#parseCredentialsRef`).
> A hand-written path resolves to nothing, and the connection service leaves the datasource
> unconnected (`failed-credentials`). The Setup → Datasources connection form's secret field
> encrypts the password into `sys_secret` and writes the handle here; the datasource schema's
> refusals and `content/docs/data-modeling/drivers.mdx` teach the same form (PR #27656). §10's
> `service-secrets` names no shipped package: this binder is the component that resolves the
> reference, and what it yields is the password, injected beside a credential-free `config` at
> connect. The rest of the example is kept as written, as the surface this record was taken on.
> Today's parse refuses two of its keys by name, each with its fix: `external.label` (removed in
> `@objectstack/spec` 17.0.0 under ADR-0049; the label is the datasource's top-level one) and
> `config.connectionString` (spelled `url`).

```bash
os datasource list-tables warehouse --schema mart
#  mart.fact_orders         (14 cols, ~12.4M rows)
#  mart.dim_customer        ( 9 cols, ~  280k rows)
#  mart.dim_product         (11 cols, ~   42k rows)

os datasource introspect warehouse --table fact_orders --out objects/wh_order.object.ts
```

```ts
// objects/wh_order.object.ts (generated, then human-reviewed)
export default defineObject({
  name: 'wh_order',
  label: 'Warehouse Order',
  datasource: 'warehouse',
  external: { remoteSchema: 'mart', remoteName: 'fact_orders' },
  fields: [
    { name: 'order_id',    type: 'text',     primaryKey: true },
    { name: 'customer_id', type: 'text' },
    { name: 'amount',      type: 'number' },
    { name: 'ordered_at',  type: 'datetime' },
    // REVIEW: remote column 'metadata jsonb' mapped lossy to 'json'
    { name: 'metadata',    type: 'json' },
  ],
});
```

```bash
os datasource validate warehouse
# ✓ wh_order matches warehouse.mart.fact_orders (5/14 mapped, 9 unmapped — ok)

pnpm dev:crm -- --fresh -p 38421
# [info] external-validation: 1 datasource, 1 object, 0 mismatches
```

User in Studio's Data Chat: *"哪些客户过去 7 天下单金额最高？前 10。"*

The data-chat-agent generates ObjectQL:

```ts
{
  object: 'wh_order',
  select: ['customer_id', { agg: 'sum', field: 'amount', as: 'total' }],
  where: { ordered_at: { $gte: '7d ago' } },
  groupBy: ['customer_id'],
  orderBy: [{ field: 'total', dir: 'desc' }],
  limit: 10,
}
```

`IDataEngine` routes to the `warehouse` driver, which pushes the entire
query down as a single `SELECT … GROUP BY … ORDER BY … LIMIT 10` into
Postgres. The LLM summarises the result; the audit log records the
SQL, the actor, and the 412 ms execution time.

---

## 9. Coexistence Matrix

The three "external data" primitives serve different needs and may all
appear in the same environment without conflict:

| Need                                              | Use                                          |
|:--------------------------------------------------|:---------------------------------------------|
| Live federation of remote tables, AI/ad-hoc query | **This ADR** — `Datasource(schemaMode=external)` + `Object`. |
| Per-field live HTTP/OData/GraphQL lookup          | `ExternalLookup` on a field.                 |
| Batch / incremental replication into a local table| `DataSync` + connector instance.             |

Example: a single environment can federate a Snowflake warehouse for
analytics, use `ExternalLookup` to enrich CRM records from a SaaS HTTP
API, and `DataSync`-mirror a slowly-changing dimension into the
managed Postgres for low-latency joins.

---

## 10. Security, Operations, Multitenancy

- **Credentials** never appear in metadata artefacts. `credentialsRef`
  points at `service-secrets`; the secrets service is the only
  component that resolves the actual connection string. *(Amended by
  D7, see the note at the top: an API-backed datasource may instead
  borrow a declared connector instance's credential through
  `external.connector`.)* *(Amended 2026-10-31, #28208, see the note below: a datasource
  defined in code, which has no handle to point at, reads its credential at connect from the
  environment variable derived from its name.)*
- **Connection pools** default conservatively for external mode
  (`max: 5`) to protect the remote system; `pool` may be overridden.
- **Timeouts** are enforced at the driver. AI tool calls additionally
  wrap a `Promise.race(timeout)` and report a graceful error to the
  LLM.
- **Audit**: `driver-sql` already emits `query.executed`;
  `service-audit` filters by `datasource.schemaMode === 'external'` to
  produce a dedicated external-access log.
- **Tenant scope**: a `Datasource` is environment-scoped (per ADR-0006
  v4). It is not organisation-overlay-customisable; admins of one
  environment cannot see another environment's external datasources.
  *(Amended 2026-11-03, see the note below: the datasource's scope is the
  environment; each external OBJECT's organization scope is its own
  declaration, owed under a walled tenancy posture.)*
- **Permissions**: ACLs apply unchanged. A new optional convenience —
  `Datasource.external.requirePermission?: string` — lets admins gate
  the entire datasource behind a single role without writing per-object
  ACLs.
- **Realtime**: where the underlying driver supports CDC (e.g.
  Postgres logical decoding), the `realtime` service may opt-in;
  otherwise federated objects fall back to poll-based change feeds.
  This is out of scope for v1.

> **Amendment note (2026-11-03 — maintainer ruling in the security channel, D1 = B, D2 = (c2)+(a);
> `plugin-security/src/external-organization-scope.ts`) — under a walled tenancy posture every
> external object states its organization scope.** The platform provisions no storage for an
> external object, so the `organization_id` the registry injects into its schema is a column the
> remote may not carry, and whose rows the object serves — one organization's or every
> organization's — is a fact only its author knows. Under the `isolated` and `group` postures
> (ADR-0105 D1) the object therefore states it, in one of three ways:
>
> - its own `organization_id` field — the remote rows carry the organization column and the driver
>   returns it; a remote column of another name is mapped onto it with
>   `external.columnMap: { <remote column>: 'organization_id' }`. The Layer 0 wall (ADR-0095 D1)
>   keys on it, and the engine's floor (`external-driver-floor.ts`) re-applies the predicate to
>   whatever the driver answered, so a driver that ignores `where` stays walled and a row without
>   the column reads to no one;
> - `tenancy: { enabled: false }` — the object is shared by every organization;
> - `systemFields: { tenant: false }` — the same opt-out, spelled on the system fields. These two
>   are the wall's own opt-out clauses and the only ones; the whole-block `systemFields: false` is in
>   neither (the registry's recorded reading) and states nothing.
>
> An external object registered by the time the boot completes that states none is refused BY
> NAME from `SecurityPlugin`'s `kernel:ready` handler, beside the ADR-0131 D5 refusal, naming the
> three ways out. One registered after the boot (Studio, a runtime datasource) that states none is
> DENIED by the Layer 0 verdict (`computeTenantLayer0Verdict` answers `deny`: zero rows on every
> read, every write refused) and the plugin says so once — the shape the owner anchor takes when no
> owner is provable. Neither door reads an unstated scope as "shared": an unstated scope is a
> configuration defect and fails toward isolation. `tenancy.tenantField` naming a column other
> than `organization_id` is closed the same way on an external object — the wall keys on
> `organization_id` alone, and a declared tenant field is read only by storage the platform
> provisions — so it is refused at boot and denied after it, with `external.columnMap` onto
> `organization_id` or `tenancy: { enabled: false }` as the remedy. The `single` posture enforces no
> wall, owes no declaration and is unchanged. Not taken: reading an unstated scope as shared under
> a wall (the state this note replaces: the wall stood down on an external object whose anchor
> was the registry's, so its rows answered to every organization), and enforcing a declared
> `tenantField` on an external object (a second wall column would need the verdict schema and the
> deny sentinel to carry it; `columnMap` already reaches the one column the wall reads). The
> reference test is `packages/runtime/src/plugin-driver-external-object.spike.test.ts`, block (h);
> the upgrade entry is the ADR-0087 D3 semantic `external-object-organization-scope-declared`.

> **Amendment note (2026-10-31, #28208 — ruling 6525963988 on #27687, option 5; the failure text and
> the collision claim as PR #28325 left them) — a third credential route, for a datasource defined
> in code.** A datasource declared in code (`defineDatasource`, a package's `*.datasource.ts`) has
> no `sys_secret:` handle to point `credentialsRef` at: the Setup → Datasources form refuses a
> code-origin datasource, and nothing else mints one. Its route is the runtime environment. At
> connect, `DatasourceConnectionService` reads `OS_DATASOURCE_<NAME>_PASSWORD`, `<NAME>` being the
> datasource name upper-cased with every character outside `[A-Z0-9]` replaced by `_` (`warehouse`
> → `OS_DATASOURCE_WAREHOUSE_PASSWORD`;
> `packages/services/service-datasource/src/datasource-env-credential.ts#datasourceEnvCredentialVar`),
> and hands a non-empty value to the driver factory as the connection's `secret` — the password for
> `postgres`, `mysql` and `mongodb`, the `authToken` for `turso`. The value is never logged, stored
> or answered; every message names the variable only. The guards, each a ruled condition:
>
> - **A host switch, off unless the host opts in.** The slot is read only while
>   `OS_DATASOURCE_ENV_CREDENTIALS` reads `on` (`resolveDatasourceEnvCredentialsSwitch`, same file:
>   unset or empty is off; `on` / `off` in any letter case; any other value throws, and the
>   datasource-admin plugin reads it at `init()`, so the boot is refused). `os serve` stamps `on`
>   into its own environment when the operator left it unset or empty, just before it builds the
>   admin plugin (`packages/cli/src/commands/serve.ts`, the `adminMod` block, through
>   `packages/cli/src/utils/datasource-env-credentials-default.ts`); `os start` and `os dev` run
>   `serve`, so they get it too. Every other composition — a host that builds its own kernel, a cloud
>   runtime — never runs that line and stays off.
> - **Code origin only, by provenance.** The slot serves a name in the host's code-datasource set
>   (the `code-datasource-names` service, filled by `@objectstack/runtime` from the boot artifact,
>   from `default`, and from a package installed into the running kernel) on the boot's
>   `declared-auto` connect — never a record's `origin`. A datasource created through Setup or the
>   API under the same name connects through `registerPool` and never reads it; `default` keeps
>   `OS_DATABASE_URL` (an `asDefault` connect never reads the slot).
> - **A declared channel wins and stays fail-closed.** The slot sits in `connect()` after the
>   `credentialsRef` resolution (ADR-0062 D3) and the D7 connector borrow, and before the driver
>   factory; it is consulted only when neither is declared, so a declared reference that does not
>   resolve never falls back to the environment.
> - **An unset variable changes nothing about the connect.** The driver is built without a secret;
>   when the database refuses, the verdict is the driver's own (`failed-degraded`) and its reason is
>   the driver's error followed by `(note: datasource 'NAME' is defined in code and reads its
>   credential from OS_DATASOURCE_NAME_PASSWORD at connect, which is not set on this host)`. A bound
>   datasource still fails the boot (ADR-0062 D5), and the thrown message carries that note.
> - **Two live datasources that derive one variable are refused.** Valid names
>   (`^[a-z_][a-z0-9_]*$`) cannot collide, so the guard covers names a host hands `connect()`
>   directly: the second connect is refused `failed-credentials`, naming both datasources and the
>   variable, and its variable is never read. A connect that failed releases its claim, so it never
>   counts as the owner.
> - **A plugin driver that resolves its credential per request** (the OData driver resolves
>   `credentialsRef` that way) does not read the slot: the slot feeds only the `secret` a driver
>   receives when its connection is built.
>
> **The trust consequence, stated for operators.** The derived name is the only key, so any code
> datasource the host registers under that name reads it. Under `os serve` the code set includes
> every package installed into the environment, so an installed package can declare a datasource of
> any free name and so read the matching `OS_DATASOURCE_<NAME>_PASSWORD`. Install only packages you
> trust with the credentials in that process's environment. On a host where several tenants'
> artifacts share one process, a process-wide variable would be readable by every tenant artifact
> that declares the name — which is why the switch is off outside the CLI host. The spec's five
> credential refusals, the refused-key description and its two `password` guidance entries end
> with one shared sentence
> (`packages/spec/src/data/driver/common.zod.ts#CODE_DEFINED_CREDENTIAL_ROUTE`) that names this
> route. Not taken: a variable named in metadata (authored metadata could then point the runtime at
> an arbitrary host variable); an environment fallback behind a declared `credentialsRef`; a
> per-driver table of authentication error codes to decide when the note applies.

> **Amendment note (2026-12-22, PR #42854 — ruling 7934197174 on #41907, which narrows how ruling
> 6525963988 on #27687 was first recorded) — a `default` the project declares in code reads its
> declared datasource's variable.** The "Code origin only" bullet above says "`default` keeps
> `OS_DATABASE_URL` (an `asDefault` connect never reads the slot)". That sentence is left as
> written and is read with this note. A `default` the
> host resolved from a datasource the project declares in code (the compiled artifact's
> `datasourceMapping` default rule names a declared datasource) is that code-defined datasource, so
> its `asDefault` connect reads the variable derived from the declared name (`crm_primary` →
> `OS_DATASOURCE_CRM_PRIMARY_PASSWORD`). The name `default` itself still derives no variable. A
> `default` whose URL an operator named (`OS_DATABASE_URL`, `--database`) never reads the slot,
> even when it is the same URL: that URL brings its own credentials. Under `os serve` a `default`
> named by the project's own `standalone.databaseUrl` reads none either: only a `default` resolved
> from a declared datasource reads the slot. Ruling 6525963988's sentence is about "a code-defined
> datasource"; its record names `default` once, as the pattern the derived variable follows, and
> no guard in it excludes a code-defined datasource that is also the primary. Excluding every
> `asDefault` connect was the first build's condition (PR #28208). The maintainer narrowed it on
> 2026-12-22 (ruling 7934197174 on #41907). Asked
> 「确认项目自己声明的默认数据源也按名字读密码环境变量吗？」, he answered 「同意，声明的默认库也读」.
> That ruling covers the narrowing alone. The bullets below describe how PR #42854 builds it, and
> that ruling does not decide them.
>
> - **The guards stand, each still a condition.** The derived name, never a variable named in
>   metadata; code origin by provenance on a `declared-auto` connect, never a record's `origin`;
>   the host switch; the value handed to the driver factory as `secret` and to nothing else, every
>   message naming the variable only. A declared credential still wins: a declared default that
>   carries `external.credentialsRef`, `external.connector` or a password in its URL hands on no
>   name, so its connect never reads the variable, and an explicit libSQL token keeps precedence.
>   Within one connection service a variable has one owner, by declared name: the declared default
>   and the same datasource under its own name are one owner, and two different names deriving one
>   variable are still refused. The service the `default` plugin builds for its boot connect and
>   the shared service keep separate records of owners, so the refusal does not reach across them;
>   valid names cannot derive one variable in either.
> - **Provenance for this connect.** Where the `default` plugin connects through a connection
>   service of its own (`packages/runtime/src/default-datasource-plugin.ts`), the provenance answer
>   is the one name the plugin was handed: the name the shared database resolution read from the
>   project's compiled declaration. Under `os dev` and `os start` the parent command makes that
>   resolution and hands its `serve` child the name with the URL it belongs to; the child believes
>   the name only while `OS_DATABASE_URL` is still that URL. `os serve` sets the stack's key for
>   the name itself, so a value authored in the config cannot choose the variable. A host that
>   composes the stack itself supplies the name itself, and nothing on that path checks it against
>   a compiled declaration; the switch is off there unless the operator sets it. This differs from
>   the set ruling 6525963988 names (`code-datasource-names`), which the shared service still asks.
> - **Where `os serve` stamps the switch.** The "A host switch" bullet above says `os serve` stamps
>   `on` just before it builds the admin plugin, in the `adminMod` block. That sentence is left as
>   written and is read with this note. With PR #42854 the stamp comes before `os serve` registers
>   the installed plugins: that step's read of the trusted plugin keys opens the project's
>   database, and the `default` plugin (when it carries a declared name) and the admin plugin read
>   the switch at their own `init()`. The value stamped and an operator's explicit setting winning
>   (`off` included) are unchanged; `os start` and `os dev` still get it by running `serve`.
> - **One-shot commands do not opt in.** A one-shot command that opens the project's database
>   (`os migrate plan`, `os migrate apply`) does not stamp the switch. It reads the variable only
>   when the operator sets `OS_DATASOURCE_ENV_CREDENTIALS=on`; with the switch off, a declared
>   default's refused login carries a note that names the variable and the switch. Ruling
>   6525963988 names `os start` and `os serve` as the hosts that opt in, and this note adds none.
> - **For operators.** The variable a declared default reads holds the primary database's
>   password, and the caution above applies to it unchanged: any code datasource the host registers
>   under that name reads it.

---

## 11. Rollout Plan

Each phase is independently shippable and testable.

| Phase | Scope                                                                                              | Estimate |
|:-----:|:---------------------------------------------------------------------------------------------------|:--------:|
| **P1** | Spec changes (`schemaMode`, `object.external`, error classes) + DDL gate in `driver-sql` + tests. | 1–2 d    |
| **P2** | `IExternalDatasourceService` implementation + type-compat matrix + CLI `introspect` / `validate`. | 2–3 d    |
| **P3** | Boot validation plugin in `@objectstack/runtime` + `external_catalog` metadata type + caching.    | 1 d      |
| **P4** | `SchemaRetriever` annotation + agent prompt update + AI safety nets (LIMIT injection, timeout).   | 0.5 d    |
| **P5** | Studio UI in `../objectui` (wizard, schema browser, mapping editor, validation panel).            | ~1 w     |
| **P6** | Write gate + `allowWrites/writable` double opt-in + tests.                                        | 1 d      |
| **P7** | Additional drivers (Snowflake / BigQuery / MySQL adapters) — sized per driver.                    | 2–4 d ea |

**MVP = P1–P4**: after MVP, a user can connect a read-only Postgres
replica, register a few tables, and let the AI Data Chat query them
safely. P5 makes it a product; P6 unlocks writes; P7 expands the
driver matrix.

---

## 12. Risks & Mitigations

| Risk                                                              | Mitigation                                                                                              |
|:------------------------------------------------------------------|:--------------------------------------------------------------------------------------------------------|
| Remote schema evolves, breaking federated objects                 | `checkIntervalMs` background validator; `external.schema.drift` events into audit + notification.        |
| AI generates a runaway query against production                   | Default `limit: 1000`, per-datasource `queryTimeoutMs`, recommend read replica, audit every query.      |
| Type mapping is imperfect across dialects                         | Type-compat matrix is an explicit, unit-tested module; generated drafts carry `// REVIEW:` markers.     |
| Introspection of huge schemas is slow                             | Snapshot persisted as `external_catalog`; refresh is explicit (`os datasource refresh`) or scheduled.    |
| User expects cross-datasource joins                               | Documented limit; recommend `DataSync` to mirror dimension tables locally; revisit federation in vNext. |
| Misconfigured `schemaMode='managed'` against a real warehouse     | Connection wizard defaults to `external` for any non-`default` datasource; UI surfaces a red banner.    |
| Plugin author bypasses the DDL gate by calling knex directly      | `sql-driver` wraps knex; direct knex access is a documented private API. Lint rule in P1 enforces it.    |

---

## 13. Alternatives Considered

### 13.1 New `external_object` metadata type

**Rejected.** Doubles the protocol surface; every downstream consumer
would need to handle two object shapes; violates ADR-0005. The
`object.external` sub-record gives identical expressiveness with
strictly less surface.

### 13.2 Reuse `ExternalLookup` for tables

**Rejected.** `ExternalLookup` is field-scoped and HTTP-shaped. Table
federation needs driver-level connection pooling, query pushdown,
typed schema, and ObjectQL planner integration — all things
`ExternalLookup` deliberately omits.

### 13.3 Always materialise via `DataSync`

**Rejected as the only option.** Materialisation defeats the "live
analytics on a mature warehouse" use case and costs storage we do not
own. `DataSync` remains the right tool for *some* tables (small
dimensions, offline analysis); federation is the right tool for
*others* (huge fact tables, real-time freshness). They coexist.

### 13.4 Boolean `readOnly` on `Datasource`

**Rejected.** Conflates two orthogonal concerns: query-side pushdown
hints (already covered by `capabilities.readOnly`) and ownership /
DDL gating (introduced here). The enum `schemaMode` leaves room for a
future `'replica'` mode without re-shaping the schema.

### 13.5 Validate lazily (on first query) instead of at boot

**Rejected.** Late failures surface deep inside the AI tool call, far
from the misconfigured artefact, and only when the schema in question
is exercised. Boot-time fail-fast matches the rest of the framework's
ergonomics (manifest validation, plugin registration, settings
validation).

---

## 14. Open Questions

- **Cross-environment sharing.** Can two environments register the
  same physical datasource? (Tentative answer: yes, each environment
  has its own `Datasource` artefact; the secrets/credentials may
  coincidentally point to the same DB. Out of scope to enforce
  exclusivity.)
- **Schema-evolution autofix.** Should `os datasource validate
  --autofix` rewrite the local `*.object.ts` to match remote drift?
  (Tentative: yes, behind explicit flag, for dev only.)
- **Granular write policy.** Beyond per-object `writable: true`, do we
  need per-field write masks? Defer until a user need surfaces.
- **Realtime / CDC integration.** Out of scope for v1; tracked as a
  follow-up ADR.

---

## 15. Consequences

**Positive**

- Customers can point ObjectStack at an existing warehouse in minutes
  and immediately get AI-powered query, charting, and reporting on it.
- The protocol gains a clear, enforceable boundary between "we own
  this database" and "we are a guest in this database."
- Zero-touch reuse of every existing AI capability (`query_data`,
  agents, retrievers).
- One new metadata type, three new fields, three runtime gates — the
  blast radius is small.

**Negative**

- New service (`service-external-datasource`) and new CLI surface to
  maintain.
- Per-driver introspection quality varies; some dialects need
  significant matrix work.
- Studio UI surface grows non-trivially in `../objectui`.

**Neutral**

- `ExternalLookup` and `DataSync` are unchanged but gain a sibling;
  documentation must clarify which to use when.

---

## 16. Acceptance Criteria

The ADR is considered "delivered" when:

1. `pnpm test` passes with new unit tests for: Zod refinements on
   `schemaMode`, the DDL gate, the boot validator, the write gate, and
   the type-compat matrix.
2. `os datasource introspect` produces a `*.object.ts` for a real
   Postgres schema and `os datasource validate` reports `ok: true`.
3. Mutating any column type in the object file and re-running
   `pnpm dev:crm` fails with an `ExternalSchemaMismatchError` printing
   the diff.
4. With a federated object loaded, the data-chat-agent answers a
   natural-language question and the audit log records the
   pushed-down SQL, the actor, and the execution time.
5. Studio shows the datasource, its catalog, and validation status
   (P5 milestone).

---

## 17. References

- ADR-0003 — Package as first-class citizen.
- ADR-0005 — Metadata customization overlay (one Zod source per type).
- ADR-0006 v4 — Project / environment split (environment scoping).
- ADR-0008 — Metadata repository and change log.
- `packages/spec/src/data/datasource.zod.ts`
- `packages/spec/src/data/object.zod.ts`
- `packages/spec/src/data/external-lookup.zod.ts`
- `packages/spec/src/automation/sync.zod.ts`
- `packages/spec/src/contracts/schema-diff-service.ts`
- `packages/drivers/driver-sql/src/sql-driver.ts` (introspectSchema, createTable, alterTable)
- `packages/services/service-ai/src/tools/query-data.tool.ts`
- `packages/services/service-ai/src/schema-retriever.ts`

---

## 18. Addendum (2026-06): Federation read path honours `remoteName` / `remoteSchema`

**Status:** accepted — implements §3.1 / §8 of this ADR that shipped only partially.

### Problem

The spec, introspection (`os datasource introspect`), boot validation (§5.2), and
the write gate (§5.3) all honoured an object's `external.remoteName` /
`external.remoteSchema`. **The query-execution path did not.** Reads resolved the
physical table from the *object name* alone, ignoring the binding — so the
canonical example in §8 (object `wh_order` → `external: { remoteSchema: 'mart',
remoteName: 'fact_orders' }`) could not actually be queried.

Reproduced with the real engine + a real better-sqlite3 driver: an object
`ext_customer` bound to remote table `remote_customers` via `remoteName` failed
with `no such table: ext_customer`; only naming the object `remote_customers`
returned rows. This is a correctness gap, not a feature request — the declared
contract validated green and then queried the wrong (non-existent) table.

### Root cause

- `SqlDriver.getBuilder(object)` did `this.knex(object)` — the object name *was*
  the physical table.
- Per-object read-coercion metadata (`json`/`boolean`/`numeric`/`date`/`datetime`)
  is populated only inside `initObjects()`, whose first statement is
  `assertSchemaMutable()` (the DDL gate, §5.1) → it throws for any
  `schemaMode !== 'managed'` driver. The boot schema-sync swallowed that throw
  per-object, leaving external objects with **zero** coercion metadata and no
  table-name mapping.

### Fix

- **`SqlDriver.registerExternalObject(schema)`** — a DDL-free counterpart to
  `initObjects()`. It records the physical remote table
  (`physicalTableByObject` / `physicalSchemaByObject`) and populates the same
  coercion maps, keyed by **object name** (matching `formatInput`/`formatOutput`/
  `coerceFilterValue`), without running any DDL.
- **`getBuilder()`** now resolves `physicalTableByObject[object] ?? object`, and
  applies `.withSchema()` when a remote schema is recorded. Managed objects miss
  both maps, so the path is unchanged (one `undefined` lookup).
- **Coercion re-keying** — `applyFilters`/`applyFilterCondition` map the builder's
  physical table back to the object name (`coercionKey`) so date/datetime filter
  coercion still resolves after the table switch.
- **Engine/plugin routing** — `ObjectQLPlugin.syncRegisteredSchemas` (boot) and
  `ObjectQL.syncObjectSchema` (on-demand) route objects with `external != null`
  to `driver.registerExternalObject()` instead of the DDL `syncSchema`. The
  on-demand path lets an app register a *late* external driver (one added via an
  `onEnable` hook) and then make its objects queryable.
- **Driver contract** — `IDataDriver.registerExternalObject?()` is declared
  optional, so non-SQL drivers degrade gracefully (the engine skips external
  objects they can't serve).

### Scope

- `remoteName` is honoured on **all** dialects.
- `remoteSchema` is applied via `knex.withSchema()` on Postgres / MySQL; on
  **SQLite it is a no-op** (no schema namespace) and logs a one-time warning.
- External reads use **best-effort coercion**: with no DDL/`columnInfo`, coercion
  is driven purely by the declared field types. Keep external object fields to
  well-understood scalar types.

### `external.columnMap` (added in a follow-up)

`external.columnMap` ({ remoteColumn → localField }) is now honored on the read +
write paths. `registerExternalObject` inverts it to localField → remoteColumn;
`SqlDriver` translates WHERE + ORDER BY to the physical remote column (coercion
stays keyed by the local field), `formatOutput` renames remote-column keys back to
local field names, and write payloads are key-remapped after `formatInput`.
Managed objects and external objects without a columnMap are unchanged (the
resolver falls back to the existing per-site behavior). `field.columnName`
reconciliation (its inverse) is left untouched — `columnMap` is the
external-binding mechanism.

### Explicitly out of scope (separate follow-ups)

1. **Native-analytics SQL over external objects** — the analytics service compiles
   its own `FROM "<table>"` outside the driver and needs the same remote-table
   awareness.
3. **Auto-connecting declared datasources** as queryable ObjectQL drivers in the
   standalone runtime. Today a declared non-default datasource appears in the
   metadata registry (Setup → Datasources) but is only made queryable by
   registering a live driver under its name (e.g. via an app `onEnable` hook).

### Tests

`packages/drivers/driver-sql/src/sql-driver-external-remote-name.test.ts` (read /
filter / coercion against a differently-named remote table, no DDL leakage) and an
added case in `sql-driver-ddl-gate.test.ts` (`registerExternalObject` is DDL-free).
File-based better-sqlite3 tests require Node ≥ 25 (ABI 141) in this repo.
