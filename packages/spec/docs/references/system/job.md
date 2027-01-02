# Job schema — System Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

> **Source:** `packages/spec/src/system/job.zod.ts`

## TypeScript Usage

```typescript
import { CronScheduleSchema, IntervalScheduleSchema, JobSchema, JobExecutionSchema, JobExecutionStatus, OnceScheduleSchema, RetryPolicySchema, ScheduleSchema } from '@objectstack/spec/system';
import type { CronSchedule, IntervalSchedule, Job, JobExecution, JobExecutionStatus, OnceSchedule, RetryPolicy, Schedule } from '@objectstack/spec/system';

// Validate data
const result = CronScheduleSchema.parse(data);
```

---

## CronSchedule

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `'cron'` | ✅ |  |
| **expression** | `string \| { dialect: 'cron'; source?: string; ast?: any; meta?: object }` | ✅ | Cron expression — cron`0 0 * * *` for daily at midnight. Build emits `{dialect:"cron",source}` envelope. |
| **timezone** | `string` | optional (default: `"UTC"`) | IANA time zone the cron expression is evaluated in (e.g., "America/New_York"). Refused at parse unless it is a member of `iana_time_zone` — the same closed domain and the same `Intl.DateTimeFormat` membership probe `sys_job.timezone` is written against; a UTC offset such as "UTC+8" is not one. Or the reserved value "organization": the cron is then evaluated in the time zone of the one organization the job or flow runs as (its Localization setting, the zone a job body reads as `ctx.timezone`), and a changed setting applies from the next run on, with no restart. |


---

## IntervalSchedule

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `'interval'` | ✅ |  |
| **intervalMs** | `integer` | ✅ | Interval in milliseconds |


---

## Job

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Job name (snake_case) |
| **label** | `string` | optional | Human-readable label |
| **description** | `string` | optional | Job description / purpose |
| **schedule** | `{ type: 'cron'; expression: string \| object; timezone?: string } \| { type: 'interval'; intervalMs: integer } \| { type: 'once'; at: string }` | ✅ | Job schedule configuration |
| **handler** | `string` | optional | The code of the job: a function exported by a file in `logic/`, with `capabilities` beside it; `os build` bundles it with its imports into `body` and fails when it cannot. Or a handler function name (string, must match a key in `defineStack({ functions })`) — DEPRECATED. When a name and `body` are present `body` wins; a function beside `body` is refused, and both are refused beside `pull`. A job must declare one of `body`, `handler` or `pull`. Time-zone date maths moves to `body` too: `Intl.DateTimeFormat` with a `timeZone` option is available in the sandbox (nothing else of `Intl` is). |
| **capabilities** | `Enum<'api.read' \| 'api.write' \| 'api.transaction' \| 'crypto.uuid' \| 'log' \| 'email.send' \| 'activity.append' \| 'calendar.read' \| 'notification.send' \| 'settings.read'>[]` | optional | What the function in `handler` may use, the same tokens as `body.capabilities` (`[]` when it uses nothing). Required beside a function; refused beside `body` or a handler name. The build refuses a capability the code uses and this list does not name. |
| **memoryMb** | `integer` | optional | Memory limit of the function in `handler`, in megabytes (1 to 256; 32 when absent); the build moves it into `body.memoryMb`. Refused without a `handler` function that has `capabilities` beside it: a hand-written `body` states its own. |
| **body** | `{ language: 'js'; source: string; capabilities?: Enum<'api.read' \| 'api.write' \| 'api.transaction' \| 'crypto.uuid' \| 'log' \| …>[]; timeoutMs?: integer; … }` | optional | Job body — a sandboxed JS (L2) body, the same shape hooks and actions use; an expression (L1) body is refused, because a job runs for its effects and an expression has none. What `os build` writes from a `handler` function. Preferred over a handler name: when both are present `body` wins. It runs in the QuickJS sandbox with no module scope (no imports, no helpers or constants from the surrounding file): it reaches data only through `ctx.api` under its declared `capabilities` (`api.read` / `api.write` / `api.transaction`) and logs through `ctx.log` (`log`); the in-process handler context (`ql`, `logger`, `bundle`) does not exist there. Its time limit is the job's `timeoutMs` (see there): long-running work declares a `timeoutMs` that covers it, or splits into bounded runs that each finish within it. Every door that brings an artifact in schedules a job's `body` — the boot, and `os package install` on install and on every restart — while a `handler` is code that travels only in the artifact's runtime module and runs only on a boot that loads it (a config, or `os start --artifact`); `os package install` therefore refuses an enabled job with no `body`. A `pull` is data too, so an enabled `pull` job is judged by its `pull` instead: it installs when the `pull` binds (it names a mapping the package declares, with a `connectorSource`) and is refused when it does not, as is a job whose `body` the declaration refuses. Refused beside `pull`. A job runs as system and follows the same write rules as the app's other code, whichever form it runs: in a `body` and a `pull` for every write, and in a `handler` for every write made with the `executionContext` it is handed (its `ql` is the raw engine, so it passes that as each call's `context`). Its governed writes (insert, update, delete, transfer, restore, purge) to sys_user_position, sys_user_permission_set, sys_invitation and sys_member are refused with PERMISSION_DENIED, and a job whose body names such a write is refused where the job is parsed; have a person make a grant, for example from a flow whose runAs is `user` that an action of type `flow` runs as the invoking user, and change invitations and memberships through the organization endpoints. Its update, transfer, delete, purge or restore of an object declared managedBy: 'append-only' is refused with PERMISSION_DENIED, and so is its insert into one unless the app that owns the job owns the object. |
| **pull** | `{ mapping: string }` | optional | Pull run form: on each run the platform pulls the named mapping's source (a `connectorSource` page by page as its `paging` declares, a `datasourceSource` in windows) and writes the rows through the import runner — no code. A refused pull records the run `failed` (retried per `retryPolicy`); one whose rows the import runner refused, that leaves rows an earlier pull refused still not written, or that read from the start a source that gave no next-page marker, so that it may have more records, records it `degraded`. Data like `body`, so every door schedules it. Refused beside `body` or `handler`. |
| **organization** | `string` | optional | Organization id (sys_organization.id) this job runs as — its `body`'s `ctx.api`, the execution context its `handler` is handed, and its `pull`'s reads and writes alike, as a system run carrying that organization. A scheduled run has no session to inherit one from. Whether it is required depends on the run form and the deployment's tenancy posture. A `pull` job must declare it under the isolated and group postures: where the deployment switched packaged scheduled work on by name the boot is refused, naming the job, and where it only runs by default the job is not scheduled, with one error line; an install of the package is refused in every case. A `body` or `handler` job is judged when it is scheduled, by the rule scheduled flows use: required under isolated (undeclared, it is not scheduled); optional under group (undeclared, the run carries no organization and a tenant-scoped write it makes is refused). Not required under single for any form (the install's one organization is resolved beneath each write). Where declared, it is the organization the run acts as on every posture. |
| **retryPolicy** | `{ maxRetries?: integer; backoffMs?: integer; backoffMultiplier?: number; maxRetryDelayMs?: integer; … }` | optional | Retry policy: failed runs (including timeouts) are retried with exponential backoff (delay = min(backoffMs * backoffMultiplier^(retry-1), maxRetryDelayMs), optionally jittered) up to maxRetries retries after the initial attempt. Omit the block for a single attempt; a block must state `maxRetries` >= 1 — one that omits it or writes 0 is refused, since it would buy no retry. |
| **timeoutMs** | `integer` | optional | Per-attempt time limit in milliseconds; an over-limit run is recorded with execution status "timeout". A `handler` run is abandoned, not forcibly cancelled. For a job with a `body` this is the ONE time limit: one attempt is one sandbox invocation, the runtime bounds that invocation by this value, and the body shape's own `timeoutMs` (capped at 30000 for hooks and actions) is refused on a job — so this key, which has no such cap, is where long-running work states how long it needs. Omit for no per-attempt limit; a `body` run is then still bounded by the sandbox's own default invocation limits. |
| **timeout** | `never` | optional | [REMOVED] `job.timeout` was removed in @objectstack/spec 17 — its unit (milliseconds) lived only in the description while the sibling `retryPolicy.backoffMs` spells its own, so the same number read as two conventions on one surface. Rename the key to `timeoutMs`; the value (milliseconds) is unchanged. Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand. |
| **enabled** | `boolean` | optional (default: `true`) | Whether the job is enabled |
| **_lock** | `Enum<'none' \| 'no-overlay' \| 'no-delete' \| 'full'>` | optional | Item-level lock — controls overlay & delete (ADR-0010). |
| **_lockReason** | `string` | optional | Human-readable reason shown when a write is refused by _lock. |
| **_lockSource** | `Enum<'artifact' \| 'package' \| 'env-forced'>` | optional | Layer that set _lock (artifact \| package \| env-forced). |
| **_provenance** | `Enum<'package' \| 'org' \| 'env-forced' \| 'platform'>` | optional | Origin of the item (package \| org \| env-forced \| platform). |
| **_packageId** | `string` | optional | Owning package machine id. |
| **_packageVersion** | `string` | optional | Owning package version. |
| **_lockDocsUrl** | `string` | optional | Optional documentation link surfaced next to _lockReason. |

### Nested Shape: `Job.schedule[type='cron']`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `'cron'` | ✅ |  |
| **expression** | `string \| { dialect: 'cron'; source?: string; ast?: any; meta?: object }` | ✅ | Cron expression — cron`0 0 * * *` for daily at midnight. Build emits `{dialect:"cron",source}` envelope. |
| **timezone** | `string` | optional (default: `"UTC"`) | IANA time zone the cron expression is evaluated in (e.g., "America/New_York"). Refused at parse unless it is a member of `iana_time_zone` — the same closed domain and the same `Intl.DateTimeFormat` membership probe `sys_job.timezone` is written against; a UTC offset such as "UTC+8" is not one. Or the reserved value "organization": the cron is then evaluated in the time zone of the one organization the job or flow runs as (its Localization setting, the zone a job body reads as `ctx.timezone`), and a changed setting applies from the next run on, with no restart. |

### Nested Shape: `Job.schedule[type='interval']`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `'interval'` | ✅ |  |
| **intervalMs** | `integer` | ✅ | Interval in milliseconds |

### Nested Shape: `Job.schedule[type='once']`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `'once'` | ✅ |  |
| **at** | `string` | ✅ | ISO 8601 datetime when to execute |

### Nested Shape: `Job.body`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **language** | `'js'` | ✅ |  |
| **source** | `string` | ✅ | Function body source |
| **capabilities** | `Enum<'api.read' \| 'api.write' \| 'api.transaction' \| 'crypto.uuid' \| 'log' \| …>[]` | optional (default: `[]`) | Granted capability tokens |
| **timeoutMs** | `integer` | optional | Per-invocation timeout (ms) |
| **memoryMb** | `integer` | optional | Per-invocation memory cap (MB) |

### Nested Shape: `Job.pull`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **mapping** | `string` | ✅ | Name of the `mapping` whose source this job pulls on its schedule — a mapping the same stack declares, with a `connectorSource` or a `datasourceSource` (refused at `defineStack` / `os validate` otherwise). The mapping says where the rows come from, the field map, the write mode and the match key; the job says when. |

### Nested Shape: `Job.retryPolicy`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **maxRetries** | `integer` | optional (default: `0`) | Retry attempts after the initial one. 0 (the default) means no retry — state a count to opt in. |
| **backoffMs** | `integer` | optional (default: `1000`) | Base delay before the first retry (ms); subsequent delays multiply by backoffMultiplier |
| **backoffMultiplier** | `number` | optional (default: `1`) | Exponential backoff multiplier; 1 (the default) keeps the delay flat |
| **maxRetryDelayMs** | `integer` | optional (default: `30000`) | Ceiling for a single backoff delay (ms) |
| **jitter** | `boolean` | optional (default: `false`) | Randomize each delay within [50%, 100%] of its computed value — spreads a thundering herd of simultaneous retries |


---

## JobExecution

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **jobId** | `string` | ✅ | Job identifier |
| **startedAt** | `string` | ✅ | ISO 8601 datetime when execution started |
| **completedAt** | `string` | optional | ISO 8601 datetime when execution completed |
| **status** | `Enum<'running' \| 'success' \| 'failed' \| 'timeout' \| 'degraded'>` | ✅ | Execution status |
| **error** | `string` | optional | Error message if failed |
| **durationMs** | `integer` | optional | Execution duration in milliseconds |


---

## JobExecutionStatus

### Allowed Values

* `running`
* `success`
* `failed`
* `timeout`
* `degraded`


---

## OnceSchedule

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `'once'` | ✅ |  |
| **at** | `string` | ✅ | ISO 8601 datetime when to execute |


---

## RetryPolicy

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **maxRetries** | `integer` | optional (default: `0`) | Retry attempts after the initial one. 0 (the default) means no retry — state a count to opt in. |
| **backoffMs** | `integer` | optional (default: `1000`) | Base delay before the first retry (ms); subsequent delays multiply by backoffMultiplier |
| **backoffMultiplier** | `number` | optional (default: `1`) | Exponential backoff multiplier; 1 (the default) keeps the delay flat |
| **maxRetryDelayMs** | `integer` | optional (default: `30000`) | Ceiling for a single backoff delay (ms) |
| **jitter** | `boolean` | optional (default: `false`) | Randomize each delay within [50%, 100%] of its computed value — spreads a thundering herd of simultaneous retries |


---

## Schedule

### Union Options

This schema accepts one of the following structures:

#### Option 1

**Type:** `cron`

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `'cron'` | ✅ |  |
| **expression** | `string \| { dialect: 'cron'; source?: string; ast?: any; meta?: object }` | ✅ | Cron expression — cron`0 0 * * *` for daily at midnight. Build emits `{dialect:"cron",source}` envelope. |
| **timezone** | `string` | optional (default: `"UTC"`) | IANA time zone the cron expression is evaluated in (e.g., "America/New_York"). Refused at parse unless it is a member of `iana_time_zone` — the same closed domain and the same `Intl.DateTimeFormat` membership probe `sys_job.timezone` is written against; a UTC offset such as "UTC+8" is not one. Or the reserved value "organization": the cron is then evaluated in the time zone of the one organization the job or flow runs as (its Localization setting, the zone a job body reads as `ctx.timezone`), and a changed setting applies from the next run on, with no restart. |

---

#### Option 2

**Type:** `interval`

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `'interval'` | ✅ |  |
| **intervalMs** | `integer` | ✅ | Interval in milliseconds |

---

#### Option 3

**Type:** `once`

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `'once'` | ✅ |  |
| **at** | `string` | ✅ | ISO 8601 datetime when to execute |

---


---

