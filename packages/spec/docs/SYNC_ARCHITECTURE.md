# Data Synchronization Architecture

ObjectStack has **one** protocol layer for data synchronization and integration: the
Enterprise Connector. This document describes it, and records the two layers that
were removed above it.

> **History note (v17):** this document used to describe a 3-layer architecture. Both
> of the layers above L3 have since been retired under ADR-0049 enforce-or-remove, for
> the same measured reason — **no engine ever executed either of them**:
> **"L1: Simple Sync"** (`DataSyncConfig`, `automation/sync.zod.ts`) in #4738, and
> **"L2: ETL Pipeline"** (`ETLPipeline`, `automation/etl.zod.ts`) in #6414. See
> [Retired: L1 Simple Sync](#retired-l1-simple-sync-v17) and
> [Retired: L2 ETL Pipeline](#retired-l2-etl-pipeline-v17) for what each declared and
> what to use instead. The historical L3 numbering is kept in the level heading so
> older references stay legible.
>
> ⚠️ **This document was itself part of the L2 defect.** When L1 was retired it sent
> L1's authors on to L2 — a layer with no executor either — and it advertised ten ETL
> transformation types in a table concrete enough to copy from. A document that
> recommends a layer nothing runs is how a `declared ≠ enforced` gap propagates
> instead of closing. It is corrected here, in the same change as the retirement,
> which is why the L2 section below tells you what is gone rather than how to author
> it.

## Overview

| Level | Protocol | File | Audience | Use Case | Complexity |
|-------|----------|------|----------|----------|------------|
| **L3: Enterprise Connector** | `Connector` | `integration/connector.zod.ts` | System integrators | Full SAP integration with advanced features | ⭐⭐⭐ Advanced |

---

## Retired: L1 Simple Sync (v17)

**Removed in:** #4738 (dual-source ledger #4535, clusters C13+C15)
**Was:** `DataSyncConfig` + `ConflictResolution` + the `Sync` factory in `packages/spec/src/automation/sync.zod.ts`

The L1 layer was **narrative-only**: no engine ever parsed, scheduled or executed a
`DataSyncConfig` — the schema had zero importers across objectstack, cloud and
objectui, was unreachable from the metadata-type roots (#4650 gate), and existed
solely in this document's 3-layer story. Keeping a documented authoring surface
that nothing enforces is exactly the `declared ≠ enforced` gap Prime Directive #10
forbids, and its `DataSyncConfig` / `ConflictResolution` names collided with the
live declarations in `integration/connector.zod.ts` and `ui/offline.zod.ts` (the
#4411 dual-source trap).

**What to use instead:**

- **Connector-attached sync** — ~~`ConnectorSchema.syncConfig`~~ **also retired**
  (ADR-0049): parsed, never executed. A sync is now defined on its target — see
  [Data sync is defined on the target](#data-sync-is-defined-on-the-target).
- **Transformation pipelines** — ~~`ETLPipeline` (`automation/etl.zod.ts`) for
  multi-source, multi-stage data movement~~ **also retired, at #6414** (ADR-0049), on
  the same reading this section applies to L1: zero execution-side consumers, no
  `liveness/` ledger row, no engine that ever parsed a pipeline. This bullet is the
  reason the L2 retirement had to correct this document rather than only the schema —
  it was actively forwarding displaced L1 authors to a second inert layer. There is
  no third layer to forward to; see
  [Retired: L2 ETL Pipeline](#retired-l2-etl-pipeline-v17).
- **Client offline sync** — ~~`SyncConfigSchema` / `ConflictResolution`
  (`ui/offline.zod.ts`)~~ **also retired, at #4988** (ADR-0049). That vocabulary
  had no carrier key either: no schema in the protocol declared an `offline:`
  slot, so nothing ever parsed it. Offline sync is a platform capability, and
  when it is built its vocabulary arrives on the sync engine that owns the
  queue, the conflict policy and the cache — not as a standalone `ui/` config
  shape. The bare `ConflictResolution` name is consequently published by no def
  at all, and the connector's `ConnectorConflictResolution` left with `syncConfig`.

---

## Retired: L2 ETL Pipeline (v17)

**Removed in:** #6414 (ADR-0049 enforce-or-remove; ADR-0078 no-silently-inert-metadata)
**Was:** `ETLPipeline`, `ETLPipelineRun`, `ETLSource`, `ETLDestination`,
`ETLTransformation`, the `ETLEndpointType` / `ETLTransformationType` / `ETLSyncMode` /
`ETLRunStatus` enums and the `ETL` factory, in
`packages/spec/src/automation/etl.zod.ts`

L2 was **narrative-only**, on exactly the reading that retired L1 one layer up. No
engine ever parsed, scheduled or executed an `ETLPipeline`. Measured on `origin/main`
immediately before the removal:

- the only non-spec references in this repo were two fumadocs-generated documentation
  sources (`apps/docs/.source/*.ts`) — not executors;
- objectui had no reference at all;
- there was no `packages/spec/liveness/etl.json`, so no ADR-0049 gate ever had a
  reading on the surface. The contrast that makes that absence meaningful rather than
  an oversight is in the same file family: import mapping's `transform` **is** applied
  row by row by the REST import path, and it **does** have a ledger
  (`packages/spec/liveness/mapping.json`).

What an author got was ADR-0078's asymmetry in its purest form: write a complete
ten-stage pipeline, get no error, and get no execution.

**What to use instead — layer by layer, and one honest gap:**

- **Scheduled pull from an external system** — the target-side binding
  `mapping.connectorSource`, pulled by a `job` whose `pull: { mapping }` names it, on
  the job's schedule — see
  [Data sync is defined on the target](#data-sync-is-defined-on-the-target).
- **Per-field value conversion on import** — `mapping.fieldMapping[].transform`
  (`data/mapping.zod.ts`): a string enum (`none` / `constant` / `map` / `split` /
  `join` / `lookup`) with its settings in `params`, applied row by row by the REST
  import path and recorded key by key in `packages/spec/liveness/mapping.json`.
- **Recurring execution** — `system/job.zod.ts`.
- **Multi-source aggregation, joins, custom-SQL stages: nothing.** This is the gap,
  stated plainly rather than papered over with a redirect — the mistake this section
  replaces. There is no replacement surface because there was never an implementation;
  the ten transformation types this document used to tabulate (`map`, `filter`,
  `aggregate`, `join`, `script`, `lookup`, `split`, `merge`, `normalize`,
  `deduplicate`) named capabilities no runtime had. If multi-stage movement becomes a
  real requirement it returns through ADR-0049's **enforce** route — the engine first,
  the vocabulary second — not by re-publishing the shape.

**Already authored a pipeline?** Nothing was deployed under it (that is the finding),
so there is no data migration. `tsc` reports TS2724/TS2305 at every import of a
retired name, and the D3 record is the `etl-pipeline-layer-retired` entry in
`packages/spec/src/migrations/registry.ts`, which `os migrate meta` and the generated
upgrade guide project.

---

## Level 3: Enterprise Connector

**File:** `packages/spec/src/integration/connector.zod.ts`
**Audience:** System integrators, enterprise architects
**Complexity:** ⭐⭐⭐ Advanced

### Purpose

Complete, production-grade integration with external systems. Includes authentication, security, retry policies, and full lifecycle management.

### Key Features

- ✅ **Authentication**: OAuth2, JWT, SAML, API Key, Basic Auth
- ✅ **Retry Policies**: Exponential backoff and the rest of `retryConfig` — executed; see below
- ❌ **Sync and field mapping on the connector**: **not provided** — `syncConfig` / `fieldMappings` were retired; see below
- ✅ **Security**: Signature verification, encryption
- ❌ **Health checks and circuit breaking**: **not provided** — the `health` block was retired; see below
- ❌ **Webhooks on the connector**: **not provided** — declare webhooks in the stack's top-level `webhooks:` collection; see below
- ❌ **Outbound rate limiting**: **not provided** — at this or any other level; see below

> **There is no outbound rate limiting.** This list used to carry a ticked
> "**Rate Limiting**: Token bucket, leaky bucket algorithms" line. It named two
> algorithms that never existed. `connector.rateLimitConfig` — and the entire
> `ConnectorRateLimitConfig` / `RateLimitStrategy` shape behind it — was removed
> in `@objectstack/spec` 17.0.0 (#4911, ADR-0049 D2), because **no outbound
> rate-limiting engine ever existed**. The platform's only token bucket
> (runtime `security/rate-limit.ts`) throttles **INBOUND** requests *to* us;
> nothing throttles the calls a connector makes *out*. Do **not** substitute
> `shared`'s `RateLimitConfig` — that is the inbound limiter and would cap the
> wrong direction. **Until an outbound throttle exists, rate-limit at the
> connector provider or upstream gateway.**
>
> **What you MAY reach for is `retryConfig`: ADR-0049 ruled `实现` and the
> platform now executes it.** A connector's declared policy is applied at the
> one place the platform makes an outbound call — `shared/resilientFetch` — via
> the single mapping in `src/integration/connector-fetch-policy.ts`: the backoff
> shape (`strategy`, `initialDelayMs`, `backoffMultiplier`, `maxDelayMs`,
> `jitter`), the attempt count (`maxAttempts`, counting TOTAL calls with the
> first included), what is retried (`retryableStatusCodes`, whose default
> `[408, 429, 500, 502, 503, 504]` includes `429`, and `retryOnNetworkError`),
> and `requestTimeoutMs` as each attempt's deadline. `ConnectorProviderContext`
> (`src/integration/connector-provider.ts`) carries the policy to a provider
> factory, so a custom provider doing its own I/O honours the same thing the
> built-in HTTP providers honour by construction.
>
> ⚠️ **A retry is not a throttle.** Retrying a `429` spaces out calls you have
> already made; it does not cap the rate at which you make them. The rate-limit
> advice above is unchanged: throttle at the connector provider or upstream
> gateway.
>
> **There is no health probe, no circuit breaker, no authored status and no
> connector-owned webhook.** This list used to tick "**Monitoring**: Health
> checks, metrics, logging", "**Webhooks**: Bidirectional event notifications"
> and a circuit breaker beside the retry policy. `connector.health` (the
> `healthCheck` probe and the `circuitBreaker`), `connector.status` and the
> connector-nested `webhooks` were removed in `@objectstack/spec` 17 (ADR-0049
> enforce-or-remove) — sixteen keys that nothing read: no loop ever polled a
> connector endpoint or tripped a breaker, nothing read an authored status, and a
> webhook nested in a connector was never registered, so it was never
> delivered. Put probes and circuit breaking in the connector provider or an
> upstream gateway. Whether a registered connector can be dispatched is the
> computed `state` (`ready` / `degraded`) that `GET /api/v1/automation/connectors`
> reports, and a webhook that is actually delivered is declared in the stack's
> top-level `webhooks:` collection (`src/automation/webhook.zod.ts`). Already
> authored one of them? `os migrate meta --from 17` lists the mechanical edits.
>
> `connectionTimeoutMs` was the second and is **removed** (ADR-0049, the
> narrower second decision it was owed). It was carried to a provider factory
> and echoed back onto the reported def, but never applied as a deadline
> anywhere, and it is not implementable where it was declared: a WHATWG `fetch`
> exposes one `AbortSignal` over the whole operation and never the connection
> phase alone. Use `requestTimeoutMs`, the bound the platform can keep, and put
> a connect-only bound in a provider or gateway on a transport that can separate
> the phases.

### Data sync is defined on the target

> **The connector carries no sync.** `connector.syncConfig` (strategy, direction,
> `conflictResolution`, batching, delete mode, filters) and `connector.fieldMappings`
> were removed in `@objectstack/spec` 17 (ADR-0049): no engine ever ran a
> connector-attached sync or moved a value through a connector field mapping, and
> the `latest_wins` / `soft_delete` defaults resolved and deleted nothing. The
> capability is mainstream, so it moved rather than lapsed — to the TARGET, where
> mainstream platforms bind it: a `mapping` (`data/mapping.zod.ts`)
> already names the object it writes, its field map (with an executed
> `fieldMapping[].transform`), its `mode` and its `upsertKey`, and its
> `connectorSource` adds where the rows come from — a `rest` / `openapi` connector
> instance, the read action and an optional timestamp `watermark`. A `job` sets the
> cadence; no schedule key returns to the connector. Version 1 is a one-way pull,
> full or incremental.
>
> **How a pull runs.** `@objectstack/service-automation`'s connector sync executor
> (`pullConnectorSource`) reads the mapping, resolves `connectorSource.connector` to a
> declared (`connectors[]`) `rest` / `openapi` instance, and calls the read action once
> per page, as `connectorSource.paging` declares (once in all without it). For each page
> it takes the array at `recordsPath`, projects it through `fieldMapping` and writes it
> with the import door's runner — same coercion, same `mode` / `upsertKey` matching, same
> per-row verdicts. A failure of the binding itself (a plugin-registered connector, a
> target not declared `managedBy: 'synced'`, an `update` / `upsert` with no `upsertKey`,
> an unmapped `watermark.field`, a `paging` or a `watermark` on an `insert` mapping, which
> would write every re-read record twice) is refused before anything is read. A page that fails (an `ok: false` answer, a non-array
> at `recordsPath`) stops the pull there: the pages before it stay written, and no read
> position is committed.
> The input the call would send, the watermark parameter included, is judged against
> the read action's declared `inputSchema` first, as a `connector_action` flow node's
> is: a missing required parameter, a wrong type, or a key the action does not declare
> is refused with `VALIDATION_ERROR` naming it, and the action is not called.
>
> - **Watermark — the committed position.** The starting point sent as
>   `query[watermark.param]` is the position the latest committed pull of the mapping
>   stored on its `sys_sync_run` row: the highest value that run wrote to the target
>   field a `fieldMapping` entry copies `watermark.field` onto (transform `none`). Map
>   that field, or the pull is refused. The position is committed once, after the last
>   page, so a refused or stopped pull commits nothing and the next one reads the same
>   records again, which the upsert writes again harmlessly. On a `datetime` or `date`
>   target the position is never past the instant the read began, so a record changed
>   while the pages are read is read by the next pull. Two limits remain, and a re-read
>   stretch (below) covers them only for a record stamped within it. A source whose
>   clock runs behind the server's can lose a change made inside that difference. A number
>   or text watermark has no clock to compare with: whatever the paging style, `cursor`
>   included, a record changed after its page was read is lost to every later incremental
>   pull when the run also read a higher value. Use a last-modified timestamp there, or
>   pull the full set. With no committed position
>   the pull reads from the source's start. A pulled record with no value in
>   `watermark.field` is refused (`source_watermark_missing`): no later pull could be
>   sure to read it. The read action must declare `watermark.param` as a
>   query parameter (for an `openapi` connector, an `in: query` parameter of the
>   operation): once a position is committed, a pull whose action does not declare it
>   is refused, and the first pull, which sends no starting point, logs a warning
>   naming it. Only an action with an `inputSchema` is judged. An `openapi` operation
>   has one once it declares a request body, or a `path`, `query` or `header` parameter
>   the connector does not fill itself; cookie parameters, the `Accept` /
>   `Content-Type` / `Authorization` headers and the parameters its `auth` or an
>   `apiKey` security scheme fills do not count. An unresolved `$ref` parameter leaves
>   every parameter location open, so the watermark passes undeclared there. An
>   operation with none of these is not judged until it gains one.
>   A row the target refused below the committed position is not asked for again, unless it
>   lies in the stretch the mapping reads again: it
>   stays listed on the run that holds the position, by key and reason, and every pull
>   of the mapping that does not fail is `degraded` until a pull writes the row or a
>   full pull ends without refusing it. A full pull with no `paging` declared is not
>   known to be complete, so it removes only the rows it wrote; nor is one whose first
>   answer held no next-page marker (below).
> - **Re-read stretch — for records that show up late.** `watermark.rereadSeconds` (a
>   `datetime` or `date` position; whole days on a date, rounded up) or
>   `watermark.rereadAmount` (a number, in its own units) makes each incremental pull start
>   that far below the committed position, on both source blocks. A record stamped before
>   the position and visible only after the read is then still found, if it shows up within
>   the stretch. The committed position never moves back, and a pull that wrote only rows
>   below it commits none. A record read again is matched by `upsertKey` and updates its one copy,
>   and the target's automation runs for it again, on every pull. A full pull remains the
>   repair for anything older. A stretch no pull could honour is refused, at the build, at a
>   save and at the pull (`reread_unhonourable`): both keys together, either beside
>   `full: true`, the key of the other kind of position, or either on a position that is
>   kept as text.
> - **Paging — every page, then one commit.** `paging.style` says what each call sends as
>   `query[paging.param]`: `page` 1, 2, …; `offset` the count of records read so far;
>   `cursor` the value at `paging.nextPath` in the response before, and nothing on the
>   first call; `none` nothing, because one response is the whole set. A read ends where
>   `nextPath` holds nothing (absent, null, false or empty text) or, for a `page` /
>   `offset` source that declares no `nextPath`, at the first page with no records. A
>   source that never ends is refused, not read for ever: a cursor sent before
>   (`paging_cursor_repeated`), or an earlier page answered again
>   (`paging_not_advancing`, which is what an endpoint that ignores the parameter or
>   repeats its last page does; declare `nextPath` for the latter).
> - ⚠️ **A marker that is not there at all may be a misspelt `nextPath`.** When the first
>   page of a read from the source's start has records and its response has no key at
>   `nextPath`, the rows it read are written, but the pull cannot tell whether the source
>   has more. The run ends `degraded` with a warning naming the path, marks no row deleted
>   for being absent (a full pull under `deletePolicy: 'mark'` records
>   `deletes: unjudged, next page marker not found`) and commits no read position, so
>   nothing is lost once the path is corrected. A key that is there, `null`, `false` or
>   empty text included, ends the read as complete. A source that leaves the key out when
>   everything fits on one page reads as a misspelt path until it has a second page. An
>   incremental pull that starts from a committed position is not judged this way.
> - ⚠️ **Prefer `cursor`.** It is the safe style: a `page` / `offset` list can shift while
>   its pages are read. A record that moves onto a page already read is not read, the
>   position is committed past it, and no later incremental pull asks for it. A full pull
>   can mark that record deleted (`_sync_deleted_at`) although it is live, until the next
>   full pull reads it. For a record **changed** during the read, an incremental pull
>   avoids this when the source sorts newest first by the watermark field, and a full
>   pull when it sorts by a field that never changes, such as the id. No order avoids it
>   for one **removed** at the source: every later record moves up one.
> - ⚠️ **Without `paging`, one response per pull.** A paged endpoint then yields its first
>   page only, and an incremental pull over a newest-first one commits a position past
>   the pages it never read. A pull that read records this way logs a warning. Declare
>   `paging` for every endpoint that pages, and `style: 'none'` for one that does not.
> - **Drift — a field the source dropped refuses the pull.** Every source field
>   `fieldMapping` reads (each name a `join` lists; none for `constant`) is judged before
>   the first write, and one that is gone refuses the whole pull (`source_column_missing`)
>   with nothing written, marked or committed. An `openapi` operation is judged on every
>   pull, before the call, by the response its document declares at `recordsPath`. A
>   document that leaves the record's shape open there (an unresolved `$ref`, `allOf`,
>   `anyOf`, `oneOf`, `additionalProperties`) is judged by its records instead, as a
>   `rest` action is: on **full** pulls only, where a field no record carries is gone.
>   `connector-openapi`'s `scripts/normalize-openapi.mts` writes a dereferenced document.
>   Pages are held unwritten until every mapped field has been seen on a record. An
>   incremental pull is not judged by its records, and its `sys_sync_run` row says
>   `drift: unjudged, incremental pull`. The source field that fills `upsertKey` stays a
>   row error on each record that lacks it.
> - **A `job` drives the pull.** The binding alone moves no rows: a `job` whose
>   `pull: { mapping }` names the mapping pulls it on the job's `schedule` — no code, a
>   run form of its own, refused beside `body` or `handler`. `defineStack` (and so
>   `os validate`) refuses a `pull` naming a mapping the stack does not declare, or one
>   with no `connectorSource`. Each run calls the `automation` service's
>   `pullConnectorSource`; a refused pull records the run `failed` (retried per the
>   job's `retryPolicy`); one whose rows the import runner refused, that leaves
>   rows an earlier pull refused still not written, or that found nothing at
>   `paging.nextPath`, records it `degraded` with the reason, naming the
>   `sys_sync_run` row.
> - **The organization it writes as.** The pull runs as the job's declared
>   `organization` (`{ isSystem: true, tenantId }`). Under the `isolated` and `group`
>   tenancy postures a pull job must declare one: a boot with packaged scheduled work
>   switched on is refused, naming the job, and so is an install of its package. Not
>   required under `single`.
> Already authored the retired keys? `os migrate meta --from 17` lists the mechanical edits.

### Use Cases

1. **Enterprise SAP Integration** - Calling the ERP's actions from flows
2. **Financial System Integration** - PCI-compliant payment processor connector
3. **Identity Provider Integration** - SAML/OIDC integration with Okta/Auth0

### Example

> **The bare `Connector` is the AUTHOR shape.** It is `z.input` of
> `ConnectorSchema`, so every key carrying a `.default()` — `enabled`,
> `requestTimeoutMs`, `authentication` — is optional when you write a
> connector. Annotate the **result** of
> `ConnectorSchema.parse(…)` with **`ConnectorParsed`**, which is `z.infer`:
> there those keys are all present. The same convention held on L2's
> `ETLPipeline` / `ETLPipelineParsed` before that layer was retired (#6414), and
> **[ADR-0122](../../../docs/adr/0122-schema-type-alias-naming-convention.md)
> is why**: the bare name is the author state and `XParsed` is the parsed state,
> repo-wide. Earlier revisions of this note called L2's spelling "the house
> convention" and said connector had not caught up; #5551 measured the corpus and
> that was backwards — connector's spelling was the 1384-alias majority and L2's
> the 8-file minority, with neither recorded anywhere. ADR-0122 is that record.
> Its phase 1 (#5551, additive) gave every schema with two distinct shapes its
> `XParsed` name; phase 2 (#6083, protocol 17) flipped the bare names and retired
> the `XInput` synonyms the flip created — `ConnectorInput` among them, so write
> `Connector` where you used to write `ConnectorInput`, and `ConnectorParsed`
> where you used to write `Connector`. The example below states the defaulted
> keys anyway, because it is a tour of the surface; the Migration Guide's
> sketches omit them, because that is what ordinary authoring looks like.
> To have the literal validated as you write it, prefer `defineConnector(…)`,
> which takes this same input shape and returns the parsed one.

```typescript
import type { Connector } from '@objectstack/spec/integration';

const sapConnector: Connector = {
  name: 'sap_erp_connector',
  label: 'SAP ERP Integration',
  type: 'saas',
  description: 'Enterprise-grade SAP ERP integration',

  // Runtime authentication, supplied by host code: one of the four static
  // kinds. (`type: 'oauth2'` sat here until ADR-0143 D7 retired it — it
  // inlined a client secret and nothing ran its lifecycle. OAuth2 is declared
  // on a provider-bound instance's `auth`, the secret as a `credentialRef`.)
  authentication: {
    type: 'bearer',
    token: process.env.SAP_API_TOKEN!
  },

  // (`syncConfig` and `fieldMappings` sat here until ADR-0049 retired them —
  // no engine ever ran a connector-attached sync. A sync is defined on its
  // target: a `mapping` whose `connectorSource` names this connector.)

  // (`webhooks` sat here until ADR-0049 retired it — a webhook nested in a
  // connector was never registered, so it was never delivered. Declare
  // webhooks in the stack's top-level `webhooks:` collection, which is.)

  // (`rateLimitConfig` sat here until #4911 retired it — no outbound
  // rate-limiting engine ever existed. Throttle at the provider/gateway.)

  // Retry Configuration — EXECUTED (ADR-0049 ruled `实现`). The platform
  // applies this at its one outbound call, `shared/resilientFetch`, through
  // `src/integration/connector-fetch-policy.ts`. `maxAttempts` counts TOTAL
  // calls with the first included, so the 5 below is five calls, not six.
  retryConfig: {
    strategy: 'exponential_backoff',
    maxAttempts: 5,
    initialDelayMs: 1000,
    maxDelayMs: 60000,
    backoffMultiplier: 2,
    retryableStatusCodes: [408, 429, 500, 502, 503, 504],
    retryOnNetworkError: true,
    jitter: true
  },

  // `requestTimeoutMs` is each attempt's deadline and is enforced.
  // ⛔ `connectionTimeoutMs` was here and is REMOVED (ADR-0049): a WHATWG
  // `fetch` exposes one `AbortSignal` over the whole operation and never the
  // connection phase alone, so the platform had nowhere to apply it and never
  // did. Authoring it is now a tsc error and a parse error carrying the
  // prescription; bound the connect phase at a provider or gateway.
  requestTimeoutMs: 60000,
  // (`status: 'active'` sat here until ADR-0049 retired the key — nothing read
  // it. `enabled` is what takes a declarative instance in or out of service.)
  enabled: true
};
```

### Authentication Methods

The runtime `authentication` takes the four static kinds:

| Method | Type | Use Case |
|--------|------|----------|
| `api-key` | API Key | Simple API authentication |
| `basic` | Basic Auth | Legacy systems, simple authentication |
| `bearer` | Bearer Token | Token-based APIs |
| `none` | No Auth | Public APIs |

A token obtained from a token endpoint (OAuth 2.0 `authorization_code` or
`client_credentials`, or a Feishu, DingTalk or WeCom app credential) is declared
on a provider-bound instance's `auth` as `oauth2` or `app-credential`, with the
secret behind a `credentialRef` (ADR-0143). An upstream that authenticates
each request by a signature over the request itself is declared as `signed`,
with a closed `scheme`, the public `keyId` and the signing key behind a
`credentialRef`; the platform signs every attempt (ADR-0143 D2.3). See
[Connectors](../../../content/docs/automation/connectors.mdx).

### Best Practices

- **Security First**: Always use encrypted credentials and secure storage
- **Rate Limiting**: Respect the upstream API's limits — and enforce that at the
  connector provider or upstream gateway, since the connector shape declares no
  outbound throttle (#4911). `retryConfig` does now retry the `429` you get for
  exceeding a limit (and honours a `Retry-After` the upstream sends), but ⛔ a
  retry is not a throttle: it spaces out calls you already made rather than
  capping the rate. The throttling stays the provider's to implement
- **Error Handling**: Implement comprehensive retry logic with exponential backoff
- **Monitoring**: Set up health checks and alerting for connector failures at the
  connector provider or upstream gateway — the connector shape declares no probe
  and no breaker
- **Testing**: Exercise the connector's actions and its static `auth` against the real
  upstream (or a fixture server) before a `mapping` pulls through it — a pull refuses an
  `ok: false` answer rather than writing nothing silently
- **Field mappings live on the target**: a sync's field map is the `mapping`'s
  `fieldMapping`, not the connector's — document it there, beside the `upsertKey`
  that matches a pulled record to a stored one

---

## Choosing the Right Level

### Decision Matrix

With L1 and L2 both retired there is only one level left to choose, so this matrix now
mostly answers "which surface", and — for the two questions that used to route to L2 —
"none, and here is why".

| Question | Answer → Surface |
|----------|------------------|
| Do you need to convert a value per field on import? | **Yes** → the import mapping's `fieldMapping[].transform` (`data/mapping.zod.ts`), applied row by row by the REST import path. **Not** L3: the connector's `fieldMappings` never transformed anything and is retired (ADR-0049) |
| Do you need joins, aggregations or custom-SQL stages? | **No surface provides this.** It was L2's headline claim and L2 had no executor (#6414). Do it in the destination system, or in a `flow` / job you write. Do not author a shape hoping it runs |
| Do you need multi-source aggregation? | **Same answer**, and for the same reason — see [Retired: L2 ETL Pipeline](#retired-l2-etl-pipeline-v17) |
| Do you need real-time webhooks? | **Outbound:** the stack's top-level `webhooks:` collection (`src/automation/webhook.zod.ts`) — **not** L3: a connector's nested `webhooks` was never delivered and is retired (ADR-0049) |
| Do you need advanced authentication (OAuth2, SAML)? | **Yes** → L3 (Connector) |
| Do you need retry policies and circuit breaking? | **Retry: yes, L3.** `retryConfig` is executed at the platform's one outbound call (ADR-0049 ruled `实现`) — backoff shape, attempt count, retryable statuses, network-error retry and a per-attempt `requestTimeoutMs`. **Circuit breaking: no level provides it** — `health.circuitBreaker` was retired (ADR-0049) because no breaker ever opened; implement it in the connector provider or an upstream gateway. Outbound **rate limiting** is not a reason to pick any level either: no level provides it (#4911); throttle at the provider or gateway |
| Is it a simple pull from an external system into a local object? | The target-side binding: a `mapping` with `connectorSource` over a `rest` / `openapi` connector, pulled on a cadence by a `job` whose `pull: { mapping }` names it ([above](#data-sync-is-defined-on-the-target)) |
| Are you building a data warehouse pipeline? | The extraction half is that same pull binding; the warehouse-side transformation is the warehouse's own tooling. There is no ObjectStack pipeline protocol (#6414) |
| Are you integrating with an enterprise system? | **Yes** → L3 (Connector) |
| Do you need client-side offline sync? | Not this layering — and note `ui/offline.zod.ts` was itself retired at #4988 for having no carrier key |

### Common Patterns

#### Pattern 1: Enterprise Integration (L3)
```
ObjectStack ↔ Enterprise Connector ↔ SAP
                    ↓
               Auth, Retry
```
Use **L3 Enterprise Connector** for production-grade integrations — a connector
instance with simple `auth` whose actions flows call.

#### Pattern 2: Ingest, then transform where it runs
```
External API → L3 Connector → ObjectStack → (warehouse's own ELT)
```
The second arrow used to read `ObjectStack → L2 ETL → Data Warehouse`, and that hop
never executed. Land the data through a connector (the target-side pull binding, driven
by a job's `pull`), then transform it with a tool that actually runs — the
warehouse's own ELT, a `flow`, or a scheduled job.

---

## Migration Guide

### From L2 (`ETLPipeline`) to what exists

L2 was retired at #6414. Nothing was ever deployed under it — that is the finding, not
a consolation — so this is a source edit, not a data migration.

**Before** — the retired L2 shape. Shown as plain text, not a `typescript` fence, on
purpose: `ETLPipeline` no longer exists, so this snippet does not compile and must not
be picked up by the documentation compile gate as if it should.

```
import type { ETLPipeline } from '@objectstack/spec/automation';

const pipeline: ETLPipeline = {
  name: 'order_analytics_pipeline',
  source: { type: 'api', connector: 'orders', config: { endpoint: '/orders' } },
  transformations: [
    { type: 'aggregate', config: { groupBy: ['customer_id'] } }
  ],
  destination: { type: 'database', config: { table: 'analytics_order' } }
};
```

**After** — split it by which half has a runtime. The extraction half is the
target-side pull binding, pulled on a cadence by a job whose `pull` names it:

```typescript
import type { Connector } from '@objectstack/spec/integration';
import type { Mapping } from '@objectstack/spec/data';
import type { Job } from '@objectstack/spec/system';

const orders: Connector = {
  name: 'orders',
  label: 'Orders API',
  type: 'api',
  provider: 'rest',
  providerConfig: { baseUrl: 'https://orders.example.com' },
};

const ordersPull: Mapping = {
  name: 'orders_pull',
  targetObject: 'order',
  fieldMapping: [{ source: 'id', target: 'external_id' }, { source: 'total', target: 'amount' }],
  mode: 'upsert',
  upsertKey: ['external_id'],
  connectorSource: {
    connector: 'orders',
    action: 'request',
    input: { method: 'GET', path: '/orders' },
    recordsPath: 'body.items',
    watermark: { field: 'updated_at', param: 'updated_since' },
    // An incremental pull never sees an absent record: it states how it learns of
    // a delete (a soft-delete field it reads, or deletePolicy: 'ignore').
    deletedField: 'is_deleted',
  },
};

// The cadence: a job whose `pull` names the mapping — no code.
const ordersPullHourly: Job = {
  name: 'orders_pull_hourly',
  schedule: { type: 'cron', expression: '0 * * * *', timezone: 'UTC' },
  pull: { mapping: 'orders_pull' },
};
```

The `transformations` half has no runtime, and never did. Aggregations, joins and
custom-SQL stages belong to whatever actually computes: the destination warehouse's
ELT, a `flow`, or a scheduled job you write.

Per-field value conversion on import — a cast, a constant, a lookup — is the import
mapping's `fieldMapping[].transform` (`data/mapping.zod.ts`), which is executed.

### From L3 `syncConfig` / `fieldMappings`

Both keys are retired (ADR-0049) and nothing was ever executed under them, so this
is a source edit, not a data migration: move each sync you still want onto its
target as the `mapping` above, carrying `fieldMappings`' `source` → `target` pairs
into `fieldMapping` (a `defaultValue` becomes a `constant` transform). `direction`,
`conflictResolution` and `deleteMode` have no counterpart — version 1 is a one-way
pull that writes through `mode` / `upsertKey`. There is still no pipeline layer to
move up to (ADR-0049: enforce, then declare).

---

## API Reference

### Level 3: Enterprise Connector
- [Connector Schema](../src/integration/connector.zod.ts)
- [Authentication](../src/auth/config.zod.ts)
- [Webhooks](../src/automation/webhook.zod.ts)

---

## Related Documentation

- [Webhook Protocol](./WEBHOOK_PROTOCOL.md)
- [Authentication Guide](./AUTHENTICATION.md)
- [Best Practices](./BEST_PRACTICES.md)
