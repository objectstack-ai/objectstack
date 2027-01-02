# @objectstack/trigger-schedule

Auto-launch ObjectStack flows on a schedule (cron / interval / once).

The automation engine ships the `FlowTrigger` extension point and the wiring
that turns a flow's `start` node into a normalized trigger binding — but the
*concrete* schedule trigger lives here, as a plugin. It delegates timing to the
platform `IJobService` (the `'job'` service), so it stays adapter-agnostic: the
job service selects a cron-capable adapter (e.g. the durable `DbJobAdapter` or
`CronJobAdapter`) for cron schedules and the interval adapter for the rest.

This is the sibling of `@objectstack/trigger-record-change` — same
engine baseline, a different event source.

## What it does

A flow whose `start` node declares a schedule **and the organization it runs
as**:

```ts
{
  type: 'start',
  config: {
    schedule: { type: 'cron', expression: '0 1 * * *', timezone: 'UTC' },
    organization: '<sys_organization.id>', // REQUIRED — see below
    condition: "...", // optional start-condition gate
  },
}
// or simply: a flow with `type: 'schedule'` and a start-node schedule descriptor
```

auto-launches on that schedule — no manual `engine.execute()`. When it fires,
the flow runs with `event: 'schedule'`, `tenantId` set to the declared
organization, and `params: { jobId, flowName, schedule }` in its context.

### The acting organization is required

A scheduled run has no session to inherit a tenant from, so it carries no
organization unless the flow declares one. Without it every tenant-scoped write
beneath the run — the inbox rows a `notify` node emits, the
`sys_automation_run` history row — is refused on any install holding more than
one `sys_organization`, while the tick still reports itself healthy.

So `config.organization` is **required on every `schedule` and `timeRelative`
flow**, and a flow that omits it is **refused at bind**: the trigger logs the
reason at `error` naming the flow, and throws, so the engine records the flow as
NOT bound — it appears in `getTriggerBindingAudit()` and in the CLI's startup
summary, and `getFlowRuntimeStates()` reports `bound: false`. There is
deliberately no fallback: no platform organization, no "the install's only one".
A sweep wanted in several organizations is declared once per organization; a
single flow is never fanned out across them.

⚠️ The start node's `config` is an open record, so a near-miss spelling
(`organizationId`, `org_id`, `tenantId`, …) parses and is then ignored. The
refusal names the spelling you wrote.

### Schedule shapes

`normalizeSchedule` accepts the canonical `JobSchedule` plus shorthands:

| Input                                          | Normalized                               |
| ---------------------------------------------- | ---------------------------------------- |
| `{ type: 'cron', expression, timezone? }`      | cron                                     |
| `'0 1 * * *'` (bare string)                    | `{ type: 'cron', expression: '0 1 * * *' }` |
| `{ cron }` / `{ expression }`                  | cron                                     |
| `{ type: 'interval', intervalMs }` / `{ every }` | interval                               |
| `{ type: 'once', at }` / `{ at }`              | once                                     |

A cron with no `timezone` runs in UTC, and `os validate` warns on it
(`flow-schedule-timezone-missing`). Author the first row with its `timezone`
(`'UTC'` when UTC is meant); the bare string cannot carry one.

## Usage

```ts
import { AutomationServicePlugin } from '@objectstack/service-automation';
import { JobServicePlugin } from '@objectstack/service-job';
import { ScheduleTriggerPlugin } from '@objectstack/trigger-schedule';

kernel
  .use(new AutomationServicePlugin())  // engine + flows
  .use(new JobServicePlugin())         // the 'job' service (cron/interval/db)
  .use(new ScheduleTriggerPlugin());   // ← makes schedule flows live
```

Depends on the job service plugin (`com.objectstack.service.job`) so its
`kernel:ready` adapter upgrade runs first; the job service is nonetheless
resolved lazily per bind, so adapter upgrades are always picked up. If the
automation or job service is unavailable, the plugin logs a warning and no-ops
rather than failing startup.

### A per-kernel scheduled-work policy

Time-triggered flows arm by default. `OS_AUTOMATION_SCHEDULED_WORK_ENABLED=false`
switches them off, one reading for the whole process. While the boot's seed data
is still loading, a flow counts as bound and its clock starts once the seed has
settled. A host that runs
several kernels in one process can give each kernel its own policy: pass the
same `scheduledWorkPolicy` (a `ScheduledWorkPolicy` value or a resolver) to
`AutomationServicePlugin`, `ScheduleTriggerPlugin` and
`TimeRelativeTriggerPlugin`. Without it, the deployment switch decides, as
before. A flow the policy leaves unarmed is reported the way a
deployment-disabled one is, never as a binding failure. The reason is the
policy's `hostDisabledReason` when the host sets one, so a host that turns one
kernel off for its own reason (a plan, say) can say so. Without it, the reason
is the deployment's sentence, which names `OS_AUTOMATION_SCHEDULED_WORK_ENABLED`.
Setting it also stops the pull jobs a person starts by hand on that kernel
(`POST /api/v1/automation/_sync-run`); the deployment switch does not.

## Failed runs

A scheduled run that fails is a failed job run: the job handler rejects with the
run's error, and the job service records the run `failed`, counts it and goes on
to the next tick. For a flow with a `schedule`, the failed window can be run
again with a plain `replay()`, or by an administrator with **Run Again** on the
job run in Setup, until the next tick begins a new one. It starts from the
beginning. A run that completes is a successful job run, and nothing is retried
by itself.

## Runs that pause

A run that pauses (for an approval, a screen, a `wait`) leaves a successful job
run too, and its job is over by the time it ends. Until then its claim in
`sys_flow_dispatch` says `waiting`, for a flow with a `schedule` and for a
time-relative one:

- No second run is started beside it. A later tick, sweep or `trigger()` passes
  it without a word. A replay runs nothing, with `force` too: its job run is
  `degraded` and says that the run still waits.
- The automation service writes the result when the run ends, whoever or
  whatever ended it, on any server, also after a restart. A run that somebody
  cancelled, or that its flow ended as refused, counts as done.
- When the run fails, the next job run of the flow says so, once: it is
  `degraded`, or it failed itself and says both, and it names the run. That is
  the next one of any window, so a failure is named although its own window has
  passed. The job's count of failures in a row stays as it was.
- From then on it is a failed run like any other. A plain `replay()` runs it
  again while its window lasts.

Limits:

- A flow with a `once` schedule has no next job run. Look in the runs of the flow.
- A result that could not be written is made up for when the claim is next read.
  The job runs of these flows also look through all waiting claims, once an hour.
- A claim stops waiting, and then has no result, when nothing knew its run at two
  looks a minute or more apart.
- Several servers on one database need a
  [shared cluster driver](https://objectstack.ai/docs/automation/jobs#several-servers).
  Without one, a server sees a waiting run, but not that another server is going on
  with it. If it looks twice, a minute or more apart, and finds nothing both times,
  it takes the run for gone, and a replay can start a second one. The same holds for
  a pause that its server could keep only in memory.
- Two job runs of a flow at the same moment (a tick beside a `replay()`, or servers
  without a shared cluster driver) can both name the same failure.
- When a replay starts a second run while the first is still going, and the second
  one pauses, the end of the first also ends what the claim says of the second. Its
  later failure is not named.
- A claim is kept for 30 days. When a flow runs less often (each month or year) and
  its run waits longer than that, a replay finds no claim and starts a second run. A
  failure of the first is still named.
- Where two packages hold a flow of one name, a failure from before the claims
  named the package is named on a job run of either flow: the claim does not say
  whose it is. The note names the run.
- A server of a release that does not know `waiting` starts no second run by a
  timer. A plain `replay()` of a cron flow there does, as it does beside any run
  that is still going. Update every server before you replay a run that waits.

## Time-relative trigger (`TimeRelativeTriggerPlugin`)

The **declarative** answer to "act on records whose date field is coming up (or
overdue)" (#1874) — without the fragile date-equality-on-record-change pattern
(which only fires if a record happens to be edited on the threshold day) or a
hand-rolled cron + range query per flow.

A flow whose `start` node declares a `timeRelative` descriptor is swept on a
schedule and launched **once per matching record**:

```ts
{
  type: 'start',
  config: {
    timeRelative: {
      object: 'contracts',
      dateField: 'end_date',
      offsetDays: [60, 30, 7],       // T-minus reminders — fires on each threshold day
      // — or — withinDays: 30       // "expiring soon" range (negative = overdue lookback)
      filter: { status: 'active' },  // optional, ANDed with the date window
      maxRecords: 1000,              // optional per-sweep cap (default 1000)
    },
    organization: '<sys_organization.id>', // REQUIRED — same refusal as above
    schedule: { type: 'cron', expression: '0 8 * * *', timezone: 'UTC' }, // optional; defaults to daily 08:00 UTC
    condition: '...',                // optional per-record start-condition gate
  },
}
```

The sweep owes the acting organization for a **stronger** reason than a plain
schedule flow does, and it is the value that BOUNDS THE QUERY. The sweep runs
elevated on purpose (`context: { isSystem: true }` — a background sweep must see
every row, not the RLS-scoped subset an absent user would see), so nothing else
keeps its selection inside one organization: the declared id is passed as
`context.tenantId` on the same query, the engine turns that into
`DriverOptions.tenantId`, and the driver scopes the read. Selection and
identity are then the same organization. A `timeRelative` flow that declares
none takes the same bind-time refusal.

⚠️ Elevation and tenancy are **independent axes** — `isSystem` decides what the
sweep is allowed to see, `tenantId` decides whose rows they are. A sweep that
passed only the first was a cross-organization scheduled task even with a
declaration on the flow: it matched rows in every tenant and launched runs
stamped with one, so `update_record` matched nothing, `notify` posted into the
declared organization's inbox about another organization's record, and the
history row landed under the record's organization rather than the run's.

Two consequences worth knowing before you declare one:

- **A store that cannot scope refuses the sweep rather than answering it.**
  `@objectstack/driver-memory` implements no row-level tenant isolation and
  refuses any call handed a tenant scope (`MEMORY_MULTI_TENANT_UNSUPPORTED`), so
  a scoped sweep there fails loudly every tick instead of quietly selecting
  every organization's rows. Multi-organization deployments use
  `@objectstack/driver-sql`.
- **On a platform-global or federated object the declaration cannot narrow
  anything.** The engine drops the tenant scope for an object declaring
  `tenancy: { enabled: false }` (ADR-0066) or carrying `external` (ADR-0015), so
  such a sweep still selects across every organization while its runs act as the
  declared one. The trigger says so at bind time, at `warn`, naming the object —
  ⛔ it does not pretend the flow is contained.

The matched record rides on the automation context (`event: 'time_relative'`,
`record`, `params`), so the start-node `condition` gate and `{record.<field>}`
interpolation work exactly as for a record-change flow. Because the window is
evaluated **every day**, a threshold is never missed regardless of when the
record last changed.

Today is the calendar day in the acting organization's time zone (its own
setting, else the deployment's default), whatever zone `schedule` names.

| Mode                | Semantics (day-granular, always includes today)                       |
| ------------------- | --------------------------------------------------------------------- |
| `withinDays: N`     | `dateField ∈ [today, today + N]` (upcoming). `N < 0` = overdue lookback. |
| `offsetDays: [a,b]` | one single-day match per offset (`today + a`, `today + b`, …).         |

It needs both the job service (sweep cadence) **and** the ObjectQL engine (the
date-window query); register it alongside the schedule trigger:

```ts
import { ScheduleTriggerPlugin, TimeRelativeTriggerPlugin } from '@objectstack/trigger-schedule';

kernel
  .use(new ScheduleTriggerPlugin())      // plain schedule flows
  .use(new TimeRelativeTriggerPlugin());  // ← time-relative sweeps (needs the ObjectQL engine)
```

The discovery query runs as a system operation (RLS-bypassing — a background
sweep sees all rows), is capped at `maxRecords` per tick (logged when it
clamps), and isolates per-record failures so one bad row never aborts the sweep.
A sweep in which a record failed is a failed job run whose error says how many
records failed and why the first one did.

Each record is run once in a window, and the claim that keeps it so records how
the run ended. What happens to a record that already has a claim:

| The record's run in this window | Later sweep, or `trigger()` | `replay()` | `replay()` with `force` |
|:---|:---|:---|:---|
| waiting ([paused](#runs-that-pause)) | skipped | skipped, and named | skipped, and named |
| succeeded | skipped | skipped | skipped |
| failed | skipped, and named | **runs again** | runs again |
| no result on record | skipped, and named | skipped, and named | **runs again** |

"Skipped, and named" is a `degraded` job run whose error names the records, up
to five of them. It leaves the job's count of failures in a row as it was. A
replay that found nothing to run is `degraded` too, and says so.

- A claim has no result while its run is still going, when the process stopped
  during the run, when the database did not take the result, or when it was
  written by a version that recorded no results for these flows. Its record may be running on another server or have been
  handled already. Look first, and use `force` only while no sweep of the job is
  running: it runs the record once more.
- `replay()` needs a job service that announces it to the trigger
  (`setReplayGuard`), as `DbJobAdapter` does. With any other, a replay is a plain
  sweep.
- A replay sweeps the window of the moment you call it. It reaches today's
  failed records today, not yesterday's. An `offsetDays` record that failed
  yesterday is no longer in a window; handle it yourself.
- Two processes that call `replay()` for one job at the same moment can both run
  a failed record. **Run Again** in Setup (`IJobService.runAgain`) is a plain
  replay under the job's lock, so two presses, or a press beside the sweep, run
  it once. Across processes that needs a shared cluster driver: the in-memory
  lock covers one process.
- When the database does not take the result of a repaired record, the record
  still counts as failed, and a further replay runs it again. The job run is then
  `degraded` and names it. After a first run the record has no result instead,
  and only `force` runs it again.
- The claims are rows of `sys_flow_dispatch`, kept for 30 days: the row's id
  names the flow, the day and the record, and a row that waits names its run. The flow's own run history keeps its
  newest 100 runs, which a large sweep can fill in one go.
