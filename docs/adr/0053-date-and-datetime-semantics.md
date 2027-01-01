# ADR-0053: `date` is a timezone-naive calendar day; `datetime` is an instant rendered in a reference timezone

**Status**: Accepted (2026-06-16) — Phase 1 + addendum D-A1 implemented (`sql-driver.ts` `toDateOnly` write/read/filter normalization; analytics `coerceTemporalFilterValue`), Phase 2 landing incrementally; D-A2 resolved 2026-07-30: `temporalFilterValue` + `temporalFilterColumnSql` are optional `IDataDriver` contract members with identity semantics, and analytics types its driver seam from the contract. **Partly superseded (2026-07-29, addendum D-B1..D-B4):** Phase 1's "`Field.datetime` stays stored as UTC epoch ms" is replaced by one canonical UTC instant per dialect — `YYYY-MM-DDTHH:MM:SS.sssZ` text on SQLite, `timestamptz` on Postgres, `DATETIME(3)` on MySQL — applied on write and to filter comparands alike (#3912, #3942). **Extended (2026-07-30, addendum D-C1..D-C3):** `Field.time` takes the same construction — canonical `HH:MM:SS[.fff]` wall-clock text, one function on write/filter/read, `TIME(3)` on MySQL, UTC `NOW()` defaults on every dialect (#3994). **Extended (2026-09-07, addendum D-F1..D-F3):** the READ side takes the same canon — every `@objectstack/driver-sql` record read door ~~but `findWithWindowFunctions` (#16609)~~ presents `Field.datetime` values and the builtin `created_at` / `updated_at` audit stamps as the canonical `YYYY-MM-DDTHH:MM:SS.sssZ` text on every dialect, folded at the driver's read boundary with the client parsers untouched; those doors never hand out a JS `Date` for those columns, save an Invalid `Date`, which has no canonical text and passes through unchanged (#13973, maintainer ruling B1 narrow, 2026-09-02). **Corrected 2026-09-08 (#16609 / PR #16716):** that exception is gone — `findWithWindowFunctions` now routes each row through the same `formatOutput` pass, so those two column classes present as the same canonical text there, with the window ALIAS columns carved out (a computed alias wins the key and its value stays raw). D-F1 rules those two classes and no more: the other presentations that pass applies at that door are #16609's contract, not this ADR's. **Amended (2026-09-30, D-D1, #5930):** the bare-day upper bound is applied once, by one shared `FilterCondition → FilterCondition` lowering in `@objectstack/spec/data` (never the package root entry), at the seams that already run the shared comparand doors — after the doors and after filter-token resolution — instead of at each comparison emitter; drivers receive the lowered filter, and each face keeps its own copy only until its deletion card lands. D-A1 and D-E3 are kept, D-E3 now structural (maintainer ruling 「5930 v18 启动」, 2026-09-30, recorded on #5930 as comment 5902355785). **Amended (2026-11-15, Phase 2 D2, #33756 for #33697):** a driver that declares zone-aware bucketing may bucket a non-UTC reference timezone in the database instead of in memory — PostgreSQL, DST-correct; SQLite keeps DST zones in memory; parity with the in-memory buckets is the acceptance rule; the code is #33697 (maintainer ruling 「PG 在库里算，修订 ADR」, 2026-11-15, recorded on #33697; the note under D2). **Amended (2026-12-23, D-D1, #42999):** a bare day that bounds a declared `datetime` under `$gte`/`$gt`/`$lt`/`$lte`/`$between` is the day of the organization's time zone, or of the zone a query names for itself, from its first instant there, at every seam that reads the declared type and after the whole-day rule has run; equality, instants and type-blind seams keep the UTC storage rule, and no zone or `UTC` is byte-identical to before. ~~Decided, not landed: the code is #42999's later PRs, after #43000's fix~~ Decided (ruled on #42999's decision card 「服务端统一按组织时区」, 2026-12-22, recorded on issue #42999 as comment 7957674183; the second note at the end of D-D1), and landed in PR #43902 after #43000's fix, PR #43228 (amended 2026-12-23: the lowering's `dayZone` option, `filter-lowering.ts`, at the engine, row-access and analytics seams, asserted by `TEMPORAL_ZONE_AXIS`; the documentation pages, the Console's filter chip and the acceptance test are not in it and stay open on #42999).
**Deciders**: ObjectStack Protocol Architects
**Builds on**: [ADR-0032](./0032-unified-expression-layer.md) (unified expression layer — CEL dialect, `today()`/`daysFromNow()`), [ADR-0014](./0014-record-form-field-type.md) (field types)
**Consumers**: `@objectstack/spec` (`Field.date`/`Field.datetime`), `@objectstack/driver-sql` (`coerceFilterValue`, `formatInput`/`formatOutput`, `dateFields`/`datetimeFields`), `@objectstack/formula` (`stdlib` time functions, `cel-engine` hydration), `@object-ui/core` (`FormulaFunctions`, the client-evaluated `TODAY()`; addendum D-G1), `@objectstack/objectql` (`applyFormulaPlan`), schedule/cron executors, report/analytics date bucketing, `sys-user-preference.timezone`.
**Surfaced by**: the formula/flow guardrail series (#1928) and the templates time-relative bug family (#1874). Browser testing of `example-crm` and `templates` found that a `Field.date` compared for equality against a time function (`end_date == daysFromNow(60)`, `expires_on: { $in: [daysFromNow(30)] }`) **silently matches nothing** — and that the value is stored as a full timestamp, not a calendar day.

---

## TL;DR

A `Field.date` is meant to be a **calendar day** ("close date", "due date",
"birthday"). Today ObjectStack stores and compares it as a **JS `Date` / full
timestamp** — an *instant*. That is the textbook "date-as-instant" mistake, and
it produces two failures:

1. **Silent equality miss.** The write path stores the full timestamp
   (`formatInput` does not normalize — `packages/drivers/driver-sql/src/sql-driver.ts#formatInput`), but the filter path
   normalizes the query value to `YYYY-MM-DD` (`coerceFilterValue` —
   `packages/drivers/driver-sql/src/sql-driver.ts#coerceFilterValue`). So `date == <date-only>` compares
   `"2026-08-15T17:24Z"` against `"2026-08-15"` → never equal. Range filters
   (`$gte`/`$lt`) only work by accident of lexicographic ISO ordering.
2. **Off-by-one across timezones.** A date stored as UTC-midnight
   (`new Date("2026-06-16")` = `2026-06-16T00:00Z`) renders as **June 15** for a
   user at UTC-8. Every mature platform avoids this by treating a date as a
   timezone-naive string and never converting it to an instant.

A third, related defect: `daysFromNow(n)`/`daysAgo(n)` keep the current
**wall-clock time** (`addDaysUtc` — `packages/formula/src/stdlib.ts#addDaysUtc`), unlike `today()` which
truncates to UTC midnight (`startOfDayUtc` — `packages/formula/src/stdlib.ts#startOfDayUtc`). And `today()`
is computed in **UTC**, not the user/org timezone, even though a
`sys-user-preference.timezone` exists but is never read by the engine.

**Decision.** Adopt the industry-standard split, staged by risk:

- **`date` = a timezone-naive calendar day**, represented as a `YYYY-MM-DD`
  string end-to-end (storage, query, CEL). It is **never** converted to an
  instant and **never** timezone-shifted.
- **`datetime` = an instant**, stored as UTC, **rendered in a reference
  timezone** (org default, optionally overridden per user).
- **Phase 1 (low risk, do first):** make `Field.date` a `YYYY-MM-DD` string at
  the driver write/read boundary, aligning storage with the filter layer's
  *already-existing* date-only contract. This fixes the equality miss with no
  new semantics.
- **Phase 2 (needs review):** introduce a **reference-timezone** model so
  `today()`/`daysFromNow()` and `datetime` rendering are timezone-aware.

---

## Context

### The current three-layer asymmetry (verified)

| Layer | Treatment of `Field.date` | Evidence |
|-------|---------------------------|----------|
| Column | `date` → `table.date()` (SQLite has no real DATE type — TEXT affinity) | `packages/drivers/driver-sql/src/sql-driver.ts` |
| **Write** | **no normalization** — the JS `Date` is stored verbatim, keeping its time | `formatInput`, `packages/drivers/driver-sql/src/sql-driver.ts#formatInput` |
| Read | no normalization — returns the stored string with its time | empirical: `dev.db` holds `"2026-07-15T17:24:56.533Z"` |
| **Filter** | **normalizes the query value to `YYYY-MM-DD`** (date-only string compare) | `coerceFilterValue`, `packages/drivers/driver-sql/src/sql-driver.ts#coerceFilterValue` |
| Formula | the stored string is hydrated to a `Date` (date-only → UTC midnight) and compared against the time-function `Date` | `applyFormulaPlan` (`engine.ts`), `hydrateOverloadStrings` (`cel-engine.ts`) |

The write/filter mismatch is the proximate cause: the filter layer already
*assumes* date-only, but the write layer does not deliver it.

### The time functions disagree with each other

- `today()` → start-of-day **UTC** (`startOfDayUtc`, `packages/formula/src/stdlib.ts#startOfDayUtc`).
- `daysFromNow(n)`/`daysAgo(n)` → `now() ± n*24h`, **keeping wall-clock time**
  (`addDaysUtc`, `packages/formula/src/stdlib.ts#addDaysUtc`). Two calls a minute apart differ.
- CEL's only temporal type is `google.protobuf.Timestamp` (a UTC instant) —
  there is no `PlainDate`. So a date field flowing into CEL is forced into an
  instant, which is exactly what we want to avoid.

### How mature platforms model this (all converge)

| Platform | date type (tz-naive) | datetime type (instant) |
|----------|----------------------|--------------------------|
| PostgreSQL | `DATE` | `timestamptz` (UTC stored, session-TZ rendered) |
| **Salesforce** (closest analog) | **Date** — tz-independent, same for all users | **Date/Time** — UTC stored, rendered in running user's TZ; `TODAY()` is user-TZ |
| java.time | `LocalDate` | `Instant` / `ZonedDateTime` |
| JS Temporal | `Temporal.PlainDate` | `Temporal.Instant` / `ZonedDateTime` |
| Rails / Django | `Date` (naive) | UTC stored + active-zone render |
| Airtable | Date field, "include time" off | "include time" on + timezone setting |

The universal rule: **a calendar date is timezone-naive and is never stored as
an instant; an instant is stored in UTC and rendered in a timezone.** The choice
between them is precisely "does this concept depend on a timezone?"

---

## Decision — staged by risk

### Phase 1 — `Field.date` is a `YYYY-MM-DD` string end-to-end (low risk)

1. **Driver write** (`formatInput`): for every field in `dateFields[table]`,
   normalize the value to `YYYY-MM-DD` before insert/update (reuse the exact
   truncation already in `coerceFilterValue`). A `Date`, a full ISO string, or a
   `YYYY-MM-DD` string all collapse to the calendar day (UTC calendar day for a
   `Date`, matching the existing filter coercion).
2. **Driver read** (`formatOutput`): coerce stored `date` values to
   `YYYY-MM-DD` (slice any time component). This transparently repairs legacy
   rows that already hold a timestamp, so equality works without a data
   migration.
3. **CEL/formula**: a `date` field is a `YYYY-MM-DD` string. Date-only
   comparisons (`==`, `<`, `>=`) operate on the string; ISO-8601 sorts
   lexicographically = chronologically, so range comparisons stay correct.
   `today()`/`daysFromNow()` used against a date field are compared date-only.
4. **No change to `Field.datetime`** — it keeps full-instant semantics
   (`datetimeFields`, stored as UTC ms — `packages/drivers/driver-sql/src/sql-driver.ts#datetimeFields`).

After Phase 1, `date == daysFromNow(n)` works (both sides are the same calendar
day), `$in` of dates works, and the day-window range pattern keeps working. The
#1950 lint becomes a belt-and-suspenders hint rather than the only mitigation.

### Phase 2 — reference-timezone model (needs review; behavior change)

5. **Reference timezone**: an org-level default timezone setting, optionally
   overridden by `sys-user-preference.timezone` (which exists but is currently
   unread). A single resolver computes "the active timezone" for an execution
   context (interactive user vs. scheduled job → org default).
6. **`today()`/`daysFromNow()`/`daysAgo()` become timezone-aware**: "what
   calendar day is it" is computed in the reference timezone, not UTC. (At
   23:00 UTC-8 on the 15th, `today()` must be the 15th, not UTC's 16th.) For a
   genuine sub-day time offset, authors use `now() + duration("Nh")` — the
   documented escape hatch.

   > **Addendum D-G1 (2026-09-28) — a client-evaluated `today()` names the
   > compute-tz reference day** (objectui#10903, maintainer ruling A). A formula
   > evaluated in the client — objectui's expression evaluator, `@object-ui/core`
   > `FormulaFunctions`, where the function is spelled `TODAY()` — resolves
   > `today()` to the same reference day the server resolves for that user on the
   > compute-tz axis (items 5–6), and to the UTC day while no reference timezone
   > reaches the client. One "today" per execution context: a preview and the
   > saved answer agree. Not taken: the viewer's local day, and the UTC day as
   > the permanent rule. Threading the reference timezone to the client is a
   > follow-up once Phase 2 exposes it.

7. **`datetime` rendering** uses the reference timezone at the presentation
   boundary (console, templates, reports). Storage stays UTC.

Phase 2 is gated on an explicit review because it changes the meaning of
`today()`/`daysFromNow()` and touches scheduling, reporting/date-bucketing, and
rendering.

---

## Consequences

- **Phase 1 fixes the silent equality bug at the root** and is shippable on its
  own; it aligns write with the filter contract rather than inventing a
  semantic. Risk is confined to anything that *relied* on a time component
  living inside a `Field.date` — which is already semantically illegitimate and
  should be a `Field.datetime`.
- **Legacy data**: read-side normalization (step 2) repairs old timestamped
  `date` rows on the fly. An optional one-time migration can rewrite them at
  rest. `Field.datetime` data is untouched.
- **Migration audit**: grep for code that reads a `Field.date` expecting a time
  component; convert those fields to `Field.datetime`.
- **Phase 2 blast radius**: cron/schedule day-boundaries, analytics date
  buckets (`dateGranularity`), and any UI that renders datetimes shift from
  implicit-UTC to reference-TZ. Each needs a test pass.
- **Rollback**: Phase 1 is a localized driver change (revertable); Phase 2 is
  feature-flaggable behind "reference timezone unset → UTC" (today's behavior).

---

## Non-goals

- Recurring events / RRULE, business-calendar/working-day arithmetic, and
  holiday calendars — out of scope.
- Per-field timezone overrides (à la Airtable's per-field setting) — the model
  here is org-default + user-override only.
- Changing the CEL substrate to add a native `PlainDate` type — we represent
  dates as strings rather than extending cel-js.

---

## Alternatives considered

1. **Status quo + the #1950 lint only.** Rejected: the lint warns but the root
   cause (date stored as instant, write/filter asymmetry, UTC `today()`)
   remains, and the tz off-by-one is untouched.
2. **Make everything `datetime`.** Rejected: erases the legitimate, useful
   distinction every analog platform keeps; "close date" genuinely is a
   tz-naive calendar day.
3. **Store `date` as a UTC-midnight instant and compare date-only everywhere.**
   Rejected: still tz-shifts on render (the off-by-one), and re-introduces the
   instant we are trying to remove.
4. **Truncate `daysFromNow()`/`daysAgo()` to midnight but leave storage as-is.**
   Rejected as a complete fix: it helps the formula path but not the
   write/filter asymmetry, and it bakes in UTC midnight (Phase 2's tz-aware
   `today()` supersedes it).

---

## Phase 2 — Detailed Design (implementation plan)

> **Status:** Phase 1 landed in `@objectstack/driver-sql` (PR #1968) — `Field.date`
> is now a tz-naive `YYYY-MM-DD` string at the write/read boundary. This section
> details Phase 2 (the reference-timezone model) for review. It is the plan, not
> yet a commitment to ship; each slice below is independently revertable and gated
> behind "reference timezone unset → UTC" (today's behavior).

### Reframe: two axes, two sources, two risk profiles

ADR-0053's "timezone model" is, in the code, **two distinct concerns** that must
be solved separately. Conflating them in one change is the chief risk of Phase 2.

| Axis | Question it answers | Source | Boundary |
|------|--------------------|--------|----------|
| **Compute-tz** | "what calendar day is it / which bucket does this fall in?" — `today()`/`daysFromNow()`, analytics bucketing, cron day-boundaries | the **execution context** (user / org / job) | threaded *into* evaluation |
| **Render-tz** | "show this UTC instant in the viewer's zone" — `datetime` display | the **viewer** | applied at the *presentation* boundary; storage stays UTC |

Everything below is organized along this split.

### The reference-timezone resolver

A single resolver computes the active timezone for an execution context, with this
precedence:

| Layer | Stored where | Read path |
|-------|--------------|-----------|
| User override | `sys-user-preference` (`key='timezone'`) — today a generic k/v store that the engine never reads (`sys-user-preference.object.ts`) | by `(user_id, key)` |
| Org default | a **`tenant`-scoped settings manifest** (new; e.g. `localization`/`timezone`) | `service-settings` — tenant scope is keyed by `ExecutionContext.tenantId` = `activeOrganizationId`, which **is** the org under one-org-per-environment (ADR-0002), so no new scope or schema migration is needed. The settings reactive client (`settings-service.ts` `createClient`) gives a cheap in-memory snapshot. |
| Fallback | — | `'UTC'` (flag-off default; identical to today) |

**Where it resolves — one chokepoint.** Fold the resolution into
`resolveExecutionContext` (`runtime/.../resolve-execution-context.ts`), which already
queries `sys_member` / permission-sets per request; reading one user-pref + one
settings snapshot there is consistent and benefits from any future caching. Add
**`timezone?: string` to `ExecutionContextSchema`** (`spec/.../execution-context.zod.ts`).
The timezone is then resolved **once per request** and rides the existing context
plumbing to every consumer. This is the *only* new data Phase 2 introduces.

**Three execution branches** (the resolver's input differs by entry path):

| Entry path | Identity available today | TZ source |
|------------|--------------------------|-----------|
| Interactive HTTP | `userId` + `tenantId` (resolved from session) | user override → org default → UTC |
| Scheduled job / cron | none — runs `isSystem`, handler gets only `{ jobId, data }` | the **job's own `timezone` field** (`sys_job.timezone`, already wired through croner) |
| Flow / record-change trigger | `userId` only (`AutomationContext` — `automation-service.ts`) | needs a `timezone` added to `AutomationContext`; org default |

> **Amended (2026-12-23, #42999).** The user override in the two tables above is
> not built. If it is built, it must not reach the bare-day bounds of D-D1,
> which are ruled to be in the organization's zone, without a decision of its
> own (the 2026-12-23 note at the end of D-D1, item 14). **Amended 2026-12-23
> (PR #43902):** the `timezone` the flow row plans on `AutomationContext` is
> not built either. Instead the engine gives the organization's zone to the
> context of a flow's reads and writes, so a literal bare day and a day token
> in a flow's filter are read in that zone. ~~A day that a CEL expression in the
> flow names, as `today()` does, is still the UTC calendar's (the same note,
> item 16).~~ — **amended 2026-12-24 (#44135)** — The flow row is built as
> planned: `AutomationContext.timezone` holds the zone the engine's step gives
> the run's organization, and the flow's CEL reads its days there (item 16).
> The scheduled-job row is overtaken for a time-relative sweep
> (`config.timeRelative`): the job's own `timezone` names when the sweep runs,
> and the days its window counts come from the organization's zone, as system
> work's do (item 16).
> **Amended 2026-12-24 (#44419, PR #44651):** the scheduled-job row is
> overtaken for every job, not only a sweep. `sys_job.timezone` holds the
> zone a job's cron expression is read in. The days the job's reads and
> writes name come from its organization's zone, within item 16's limits.
> Phase 2 item 5 gives a scheduled job that source.

### The shared DST-safe primitive

Phase 2 invents **no** new timezone math. The DST-correct pattern already exists and
is proven in `service-messaging`'s `preference-resolver.ts` (`wallClockInTz` /
`minutesOfDayInTz`), which uses `Intl.DateTimeFormat({ timeZone }).formatToParts()`.
Extract it once — `partsInTz(instant, tz) → { y, m, d, … }` and
`calendarDayUtc(instant, tz) → Date` — into a shared util consumed by formula,
analytics, and rendering. Same single-source-of-truth discipline as Phase 1's
`toDateOnly()` helper. **Never** hand-roll offset arithmetic (breaks across DST).

### The three decisions

**D1 — `today()`/`daysFromNow()`/`daysAgo()` return a `Date` at *UTC-midnight of the
reference-tz calendar day*** — `new Date(Date.UTC(y, m, d))` where `(y,m,d)` are the
calendar parts computed in the reference tz. **Not** a date-only string; **not**
"local-midnight-as-instant".

This is forced by how comparison actually works. `record.due_date == today()` never
compares a string to `today()`: when cel-js faults on `string <op> Timestamp`,
`hydrateOverloadStrings` (`cel-engine.ts`) rehydrates the date-only field string via
`Date.parse("2026-06-15")` = **UTC midnight**. So the field side is *always* a
UTC-midnight `Date` at compare time. For `today()` to compare cleanly it must also be
a UTC-midnight `Date` of the same calendar day. The driver filter path agrees
(`coerceFilterValue`/`toDateOnly` does `getUTC*` on a `Date`), and Phase 1 stores the
UTC calendar day. UTC-midnight-of-the-reference-tz-day is the *one* representation
consistent with all three boundaries (CEL hydration, driver filter, Phase-1 storage).

> **The trap:** representing `today()` as the reference-tz *local* midnight as an
> instant (e.g. `2026-06-15T07:00:00Z` for `America/Los_Angeles`) re-introduces the
> exact tz-shifted instant this ADR removes, and it would **not** equal the
> UTC-midnight-hydrated field — the silent-miss bug returns.

Bonus: making `daysFromNow(n)`/`daysAgo(n)` compute `calendarDay ± n → UTC-midnight`
**also fixes the "keeps wall-clock time" defect** (`packages/formula/src/stdlib.ts#addDaysUtc`) for free. The
`now() + duration("Nh")` escape hatch remains for genuine sub-day instants.

**D2 — tz-aware analytics buckets in-memory (JS), uniformly; do not emit
dialect-specific `date_trunc … AT TIME ZONE`.** Keep DB-side bucketing only for the
UTC/no-tz fast path. `date_trunc(… AT TIME ZONE tz)` is Postgres-only; SQLite has no
timezone database and MySQL needs tz tables loaded — splitting behavior by dialect
yields *different bucket boundaries on different drivers for the same data* (a
correctness landmine the sqlite-heavy test matrix wouldn't catch). The two existing
UTC-hardcoded JS bucketers (`service-analytics` `preview-evaluator.ts` `bucketDate`,
`dimension-labels.ts` `formatDateBucket`) swap `getUTC*` for the shared `partsInTz`
util — correct on every dialect, same DST-safe code as D1. The seam is ready:
`dataset-executor.ts` already carries a `timezone` field (hard-coded `'UTC'`).
*Accepted cost:* when tz ≠ UTC the GROUP BY can't be pushed down, so wide
aggregations pull more rows. Mitigate by keeping the DB-side UTC fast path when the
reference tz is unset or `'UTC'`, still pushing the date-range *filter* to the DB and
only bucketing in memory, and revisiting a Postgres-only pushdown later if a real
workload needs it. Ship correct-and-uniform first.

> **Amended (2026-11-15, [#33756](https://github.com/objectstack-ai/objectstack/issues/33756)
> for [#33697](https://github.com/objectstack-ai/objectstack/issues/33697)) — a driver that
> declares zone-aware bucketing buckets a non-UTC reference timezone in the database.**
> Provenance: the maintainer's ruling on the seat decision card of 2026-11-15, recorded on
> #33697, verbatim: 「PG 在库里算，修订 ADR」. The paragraph above is left as written; this
> note replaces its "do not emit `date_trunc … AT TIME ZONE`" rule and the *Accepted cost* for
> a driver that declares the capability below, and keeps both for every driver that does not.
> The revisit the paragraph left open ("if a real workload needs it") is the one the ruling
> takes: most users are not in UTC (Asia/Taipei, for one), so every daily or monthly chart
> of theirs pulled the whole scoped row set into the application, and #33697 measured the
> zone-aware SQL bucket on its 1M-row `analytics_month_tz` bench at PostgreSQL 429 → 40 ms.
> It is also AGENTS.md Prime Directive 5's rule (SQL first; no slower path kept for parity).
>
> - **What decides is a declared driver capability, not the dialect name.** A driver declares
>   that it buckets an instant in a named IANA zone, DST-correct; `engine.aggregate` then
>   pushes a non-UTC date bucket down to it, and it does not for a driver that does not
>   declare it. No such capability exists in `packages/spec` today: `supports.queryDateGranularity`
>   (`DriverCapabilitiesSchema`) declares per-granularity bucketing, which the engine reads as
>   UTC-only, and `packages/objectql/src/engine-delete-and-aggregate.ts` forces the in-memory
>   path whenever `timezone` is set, is not `'UTC'`, and a `groupBy` item carries a
>   `dateGranularity`. Its shape and spelling are #33697's, under the bar
>   `DriverCapabilitiesSchema`'s docblock sets for a new bit (it arrives with the engine reader
>   that dispatches on it, in the same change). A bit is the right carrier here because method
>   presence cannot carry the signal: one `SqlDriver` class serves PostgreSQL and SQLite.
> - **PostgreSQL** declares it. The instant is read in the reference zone before it is
>   truncated and labelled — `date_trunc(unit, (col)::timestamptz AT TIME ZONE tz)`, or,
>   equivalently for the label, today's UTC arm of `buildDateBucketExpr`
>   (`to_char((col)::timestamptz AT TIME ZONE 'UTC', fmt)`) with `tz` in place of `'UTC'` — so
>   a day, week, month, quarter or year starts at the zone's local midnight, on either side of
>   a DST change. The `::timestamptz` cast is part of the rule: on a zone-less `timestamp`,
>   `col AT TIME ZONE tz` converts the other way (it reads the value as wall time in `tz` and
>   answers an instant), so the two spellings are equal only on a `timestamptz`. The labels stay the
>   vocabulary `bucketDateKey` (`@objectstack/core`) writes (`2026`, `2026-Q2`, `2026-06`,
>   `2026-06-15`, `2026-W23`). The zone reaches the statement as a bound value, never spliced
>   into the SQL text: `timezone` is a free string in the query contract.
> - **SQLite** does not declare it for a zone with DST: it has no timezone database, so those
>   buckets stay in the in-memory aggregate. A fixed-offset zone may be bucketed in SQL only
>   if the code PR measures its buckets equal to the in-memory ones (#33697 measured that path
>   at 198 → 71 ms). "Fixed-offset" is the zone's history in the tz database over the instants
>   being bucketed, not its offset today.
> - **Every other driver keeps today's path** until it declares the capability under the same
>   parity rule: memory and MongoDB keep the in-memory aggregate for a non-UTC zone, and MySQL,
>   Oracle and the Turso remote transport declare nothing here.
> - **`Field.date` is untouched.** A timezone-naive calendar day is never zone-shifted (#24618):
>   the native arm keeps its calendar-day expression under every zone, as the in-memory path
>   does. Only an instant column takes the zone.
> - **Only the runtime's resolved IANA zone name is pushed down, never the raw string.**
>   `timezone` is an unvalidated string, and the two sides read other spellings differently,
>   some of them silently (measured on Node 22): a zone `Intl` cannot resolve (`Bogus/Zone`,
>   the POSIX form `UTC+8`) throws there, and the in-memory path then reads UTC
>   (`calendarPartsInTzOrUtc`), where PostgreSQL rejects the name or, for `UTC+8`, reads it as
>   POSIX; an offset string such as `+08:00` is east of UTC in `Intl` and west of it under
>   PostgreSQL's POSIX reading in `AT TIME ZONE`; and an abbreviation resolves in `Intl` to a
>   zone with DST (`CST` to `America/Chicago`, `CET` to `Europe/Brussels`) where PostgreSQL
>   reads it as a fixed offset, an hour apart in summer. The test is therefore: resolve the
>   string through the runtime (the `resolvedOptions().timeZone` of an `Intl.DateTimeFormat`
>   built with it); if that throws, or the resolved name is not an area/location name (it
>   contains no `/`: an offset such as `+08:00`, or an abbreviation such as `CET` or `EST`,
>   which older tz data still resolves to itself), keep the in-memory path, which answers it
>   as it does today; otherwise push down the resolved canonical name. So `CST` goes down as
>   `America/Chicago`, the zone the in-memory path already reads it as: the rule is that the
>   database answers what the in-memory path answers. Membership in
>   `Intl.supportedValuesOf('timeZone')` is not the test: it refuses every link name, such as
>   `US/Eastern`, which resolves to `America/New_York`.
> - **Parity is the acceptance rule.** In-database buckets equal the in-memory buckets
>   (`applyInMemoryAggregation`, the side `checkDateBucketParity` in `@objectstack/verify`
>   reads) for a DST zone across both DST boundaries — Europe/Berlin in March and in October —
>   and for Asia/Taipei. The fixtures also carry a `Field.date` column under a zone WEST of UTC
>   (America/New_York): a calendar day wrongly read as an instant at UTC midnight lands on the
>   previous day only there, so an east-of-UTC zone cannot catch that defect. This turns the
>   risk the paragraph above named (different bucket boundaries per driver for the same data)
>   into a test that fails, instead of a reason not to push down. One residual is recorded
>   here, not closed: the database's tz data and the Node runtime's ICU tz data are two copies,
>   so a zone whose rules changed between their versions can bucket differently near the
>   changed instants, and a name that exists in one copy but not the other shows as a query the
>   database rejects.
> - **Security does not move.** The read scope and the tenant wall stay in the aggregate's
>   `WHERE`: both paths take the AST `composeReadableIdsAtBoundary` returns and the same driver
>   options, and only the bucketing expression changes. The other reasons the engine takes the
>   in-memory path (a granularity the driver does not declare, a per-aggregation `filter`) are
>   unchanged.

**D3 — wire report schedules onto the existing `CronJobAdapter`; do not delete the
fields.** `sys-report-schedule.object.ts` documents `cron_expression` as "reserved
for the next milestone when a cron-capable scheduler adapter is available, it wins
over `interval_minutes`" — that adapter now exists (`service-job` `cron-job-adapter.ts`,
croner + per-job `timezone`, already wired for `sys_job`). `report-service.ts`
`advanceSchedule` still reads only `interval_minutes` and ignores both
`cron_expression` and `timezone`. When `cron_expression` is present, schedule via
croner with the timezone; keep `interval_minutes` as the tz-agnostic fallback. This
flips two author-facing-but-runtime-dead fields to **live** in one move — the
*enforce* resolution the spec-liveness gate wants (record this PR as ledger
evidence). Report schedules run `SYSTEM_CTX`, so their tz source is the schedule's
own `timezone` field (same model as `sys_job`) — self-contained, off the resolver's
critical path.

### Critical blind spot to fix regardless of tz

`applyFormulaPlan` (`objectql` `engine.ts`, called from `find`/`findOne`) evaluates
read-time formula fields with **only `{ record }`** — no `now`, no `execCtx`, no
timezone. Today that means `today()` inside a formula field uses real wall-clock UTC.
`find`/`findOne` already hold `opCtx.context` (the `ExecutionContext`); thread
`{ now: nowSnap, timezone, user, org }` through — mirroring `applyFieldDefaults`,
which already does this correctly. Worth doing on its own (pinned `now` for
determinism + computed fields can reference user/org), independent of timezone.

### Implementation map

| Slice | Touch points (file) | Axis | Risk |
|-------|---------------------|------|------|
| 1. Resolver + `ExecutionContext.timezone` | `resolve-execution-context.ts`, `execution-context.zod.ts`, new settings manifest | plumbing | none (default UTC) |
| 2. `applyFormulaPlan` context threading | `objectql/engine.ts` | compute | low |
| 3. tz-aware `today()`/`daysFromNow()`/`daysAgo()` + shared `partsInTz` util | `formula/stdlib.ts`, `cel-engine.ts`, `formula/types.ts` | compute | behind flag |
| 4. Render-tz in template formatters + email path | `formula/template-engine.ts` (date/datetime formatters already take `locale` → add `timeZone`); `plugin-email` rendering currently bypasses the formatter pipeline and needs routing through it | render | low blast radius (one centralized formatter) + one outlier |
| 5. Analytics bucket tz | `service-analytics` `preview-evaluator.ts`, `dimension-labels.ts`, `dataset-executor.ts` | compute | highest (dialect — see D2) |
| 5. Analytics bucket tz — the in-memory face | `driver-memory`'s `memory-analytics.ts` | compute | follows D2's in-JS rule, so the dialect split cannot arise |
| 6. Report schedule → croner+tz | `plugin-reports/report-service.ts` | compute | low; doubles as liveness cleanup |

Cron day-boundaries (`sys_job`) need **no change** — already tz-wired via croner.

> **Note (2027-01-01, topic [#47610](https://github.com/objectstack-ai/objectstack/issues/47610)).** What this record says of `driver-memory` and MongoDB, in this map and in the later addenda, is history from 19.2 on, which ships
> without either driver (maintainer's decision of 2027-01-01).

Slice 5 has **two** analytics faces, and the second is `driver-memory`'s. `memory-analytics.ts`
labels an `AnalyticsQuery.timeDimensions[].granularity` with
`bucketDateKey(value, granularity, timezone)` from `@objectstack/core`, where `timezone` is
`AnalyticsQuery.timezone` — the **same** reference zone `parseDateRangeString` resolves a
`dateRange` **preset** against. So the window that selects the rows and the key that folds them
agree on where a calendar day starts, and an unset reference timezone is UTC on both. It folds in
JS rather than in the store, for D2's reason one layer down: mingo has no expression that produces
a canonical `2026-Q2`/`2026-W23` key, and building one would be the second statement of the label
rule that hoisting `bucketDateKey` into `@objectstack/core` exists to prevent.

> **Scope of that agreement:** it is the `dateRange` **preset** arm. The explicit `[a, b]` arm is
> discriminated at the call site and keeps its published instant reading (#16179), so it does not
> share the bucket's calendar frame — a window written as one calendar day can answer under the
> bucket labelled the day before. ~~Both halves are separately decided; this row records the seam
> rather than closing it.~~ — **amended 2026-12-23 (#42999)** — the seam is decided, and this face
> does not close it yet. A bare day in an explicit window that bounds a declared `datetime` is the
> day of the query's zone, the frame the buckets use (D-D1, the 2026-12-23 note, items 8 and 14).
> On this face that takes more than the shared lowering: its `where` door passes no type reader
> (`normalizeFilters`) and its explicit window keeps an arm of its own, so until the analytics
> code PR gives it a typed reader, or records it as residue (item 13), the sentence above is
> still what it does. **Amended 2026-12-23 (PR #43902):** that PR gave it no typed reader, and
> the residue is recorded in D-D1's 2026-12-23 note, under "What landed".

### Open prerequisites

- **Confirm cel-js supports `duration()` + Timestamp arithmetic** (the documented
  `now() + duration("Nh")` escape hatch). No `duration` usage exists in the formula
  package today; if unsupported this is a small prerequisite patch.
- **Email rendering is architectural, not a parameter.** `plugin-email` renders via a
  naive `String()` path with no formatter/locale/tz; routing it through the formula
  template engine (or porting the formatters) is the real cost in slice 4.

### Rollback

Every slice is feature-flaggable behind "reference timezone unset → UTC". With no org
reference timezone configured, the resolver returns `'UTC'` and all compute/render
paths are byte-for-byte today's behavior — the safe default and the rollback target.

---

## Addendum (2026-06-18) — the analytics raw-SQL filter path and the temporal-coercion contract

> **Status:** first increment landed (commit `6f4cf856e`, branch
> `fix/analytics-datetime-epoch-filter`). This addendum records a gap ADR-0053 did
> **not** reach and the contract follow-ups it implies. It extends, and does not
> revise, the decision above.

### The gap

ADR-0053 fixed the `date`-as-string-vs-instant family (#1874) on the driver CRUD
path, and Phase 1 explicitly left `Field.datetime` stored as UTC epoch ms
(`packages/drivers/driver-sql/src/sql-driver.ts#datetimeFields`, decision step 4). But analytics has a **second filter
surface that never touches that coercion**: `NativeSQLStrategy` builds raw SQL and
runs it via `engine.execute`, bypassing the driver's dialect-aware
`coerceFilterValue` (`packages/drivers/driver-sql/src/sql-driver.ts#coerceFilterValue`). `buildFilterClause` emits
`${col} <op> $N` and binds the comparand directly
(`packages/services/service-analytics/src/strategies/native-sql-strategy.ts`); the only type recovery was
`coerceFilterValueForSql`, which re-derives a type by **regex on the value's
shape** — no schema type, no date branch (`packages/services/service-analytics/src/strategies/filter-normalizer.ts`).

So a dashboard relative-date token resolved to an ISO string (`"2025-06-18"`),
filtered against a `Field.datetime` column stored as an INTEGER epoch on SQLite,
compiled to `epoch >= 'ISO'` — a TEXT-vs-INTEGER affinity compare that is **always
false → 0 rows / empty chart**. This is the `datetime` analogue of the `date`
equality miss Phase 1 fixed, on the one path 0053 did not address.

### Decisions

**D-A1 — The driver is the single source of dialect truth for filter-value
coercion; every raw-SQL surface routes through it.** Invariant: any surface that
binds a filter comparand into raw SQL (analytics `NativeSQLStrategy` today, and any
future raw-SQL strategy) **must** coerce through the driver's dialect-aware
temporal coercion, never re-derive a type from the value's textual shape. This
closes the `datetime` analogue of Phase 1's `date` fix on the path 0053 did not
reach. The first increment — commit `6f4cf856e` (branch
`fix/analytics-datetime-epoch-filter`) — exposes the driver's coercion to
analytics via a new `StrategyContext.coerceTemporalFilterValue(object, field,
value)` hook delegating to the driver, applied across `gte/lte/gt/lt/equals`,
`in/notIn`, and the `dateRange`/timeDimension path (`packages/services/service-analytics/src/strategies/native-sql-strategy.ts`,
`packages/services/service-analytics/src/strategies/native-sql-strategy.ts`). SQLite `datetime` → epoch ms; `date` text and native-timestamp
dialects (Postgres/MySQL) pass through unchanged. **Record this PR as ledger
evidence** — the same enforce-resolution pattern D3 uses for the dead schedule
fields.

**D-A2 — Formalize `temporalFilterValue` onto the `IDataDriver` contract.** The
hook currently delegates to a **duck-typed** `driver.temporalFilterValue(...)`
that is not on the driver contract. Promote it to a first-class
`IDataDriver`-contract method so every consumer relies on a stable surface, and
**demote the regex-shape `coerceFilterValueForSql` to a last-resort fallback (or
retire it)** once the contract method is universal. (If an in-flight
`IDataDriver`-interface change is open, align this with it; do not block on it.)

> **Resolved (2026-07-30).** Both hooks — `temporalFilterValue` and the D-B
> column-side companion `temporalFilterColumnSql` — are optional members of
> `IDataDriver` (`spec/contracts/data-driver.ts`), documented as a PAIR:
> implementing one without the other reintroduces half of #3912, so the
> contract says implement both or neither, with "absent = identity" semantics
> for drivers whose storage form is the wire form. `SqlDriver implements
> IDataDriver`, so its signatures are compile-checked; analytics derives its
> driver seam by `Pick`-ing the contract instead of a local duck type, keeping
> the runtime `typeof` guards as the (correct) way to consume an optional
> member. `coerceFilterValueForSql` already sits behind the hook as the
> last-resort boolean/number recovery for non-temporal columns — the demotion
> this decision asked for — and is retained for exactly that role.

**D-A3 — Add a temporal conformance matrix as the runtime regression backstop.**
*(Landed 2026-07-30, #4081 — `packages/spec/src/data/temporal-conformance.ts`,
consumed by five backends. Two axes and one measured limit are recorded in
D-A3.1 below.)*
Cover `field-type {date, datetime} × operator {eq, gte/lte/gt/lt, in, dateRange} ×
relative-token {today, N_days_ago, N_months_ago, …} × driver {SQLite, Postgres at
minimum}`, asserting correct **row results** — not just emitted SQL. Analytics has
been refactored repeatedly; this seam must not silently regress. This complements
the #1950 build-time lint ADR-0053 already references: the lint warns at author
time, the matrix proves runtime correctness across drivers.

### Consequences

- The `datetime`-on-raw-SQL filter bug is closed at the driver boundary, mirroring
  Phase 1's "align the consumer with the driver's existing contract rather than
  inventing a semantic" stance. No change to Phase 2's reference-timezone plan.
- ~~Until D-A2 lands, the hook depends on a duck-typed driver method — a known,
  intentionally-temporary seam tracked here.~~ Landed 2026-07-30; see the
  resolution note under D-A2.

---

## Addendum (2026-07-29) — `Field.datetime` has ONE storage form per dialect, always a UTC instant

> **Status:** landed. This addendum **revises** the storage half of Phase 1 (which
> left `Field.datetime` "stored as UTC epoch ms" on SQLite) and **extends**
> D-A1 from the 2026-06-18 addendum to the column side of the comparison.
> Closes #3912; supersedes the epoch-ms convention referenced there.

### What the epoch-ms convention actually was

It was never a convention — it was a description of what better-sqlite3 happened
to do with a bound JS `Date`. Nothing enforced it: `formatInput` deliberately left
`datetime` untouched, so the storage form was decided by whichever writer got
there first.

- A JS `Date` (seed loader, import, server-side code) → INTEGER epoch ms.
- A REST/JSON write → ISO **TEXT**, because JSON has no `Date` type.
- A `defaultValue: 'NOW()'` slot → ISO TEXT.
- The platform's own `created_at` / `updated_at` → ISO TEXT (they are stamped
  with `toISOString()`), on **every** object in the system.

One column therefore held both forms at once, while the read path coerced filter
comparands to epoch ms purely from the DECLARED type. On SQLite's type ordering
(`INTEGER < TEXT`) that made a two-sided window collapse to zero rows and a
one-sided `>=` match every TEXT row regardless of the bound — the reported symptom
in #3912 (a dashboard `last_30_days` reading 0 with 29 rows in range). It also
left `ORDER BY` sorting all INTEGER rows before all TEXT ones (#3928).

### D-B1 — The canonical storage form is `YYYY-MM-DDTHH:MM:SS.sssZ`

`Field.datetime` is stored as fixed-width, zone-explicit UTC text on SQLite, and
written to Postgres/MySQL as that same string. `canonicalUtcDatetime()` is the one
function that produces it, applied on write (`formatInput`) and to every filter
comparand (`coerceFilterValue`) so the two sides of a comparison cannot disagree
about shape.

Chosen over the epoch integer because:

- Lexicographic order **is** chronological order, so range filters and `ORDER BY`
  read the column directly and can use an index. An epoch convention forces an
  expression wrapper on every temporal predicate — it moves the cost rather than
  removing it.
- `strftime`/`julianday` parse it, so the date-bucket expression needs no
  epoch↔text CASE (#3773).
- It is what `formatOutput` already presents, so storage and presentation stop
  disagreeing — the asymmetry Phase 1 removed for `date`, now removed for
  `datetime`.
- It matches the `Field.date` convention, so the platform has one temporal
  storage story instead of one per field type.
- It was already the majority of rows on disk, so the migration is the smaller
  one.

### D-B2 — The comparand rule is dialect-INDEPENDENT, which fixes Postgres too

`coerceFilterValue` previously canonicalised only on SQLite and passed the value
through on native-timestamp dialects. That was not neutral. Measured against
PostgreSQL 16 with `TimeZone = Asia/Shanghai`:

- A zone-**naive** write (`'2026-03-20 12:00:00'`) bound into `timestamptz` was
  resolved against the SERVER's timezone and stored as `2026-03-20T04:00:00Z` —
  8 hours off the instant SQLite records for the same write, in direct violation
  of this ADR's "a naive wall clock is UTC" rule.
- A bare `YYYY-MM-DD` comparand (what a `{30_days_ago}` token expands to) meant
  midnight in the SERVER's timezone, so the identical query over the identical
  instant put a row on a **different calendar day** than it did on SQLite.

Stating the `Z` on both sides removes the server's timezone from the answer.
Postgres storage itself needed no change — knex's `table.timestamp` already
creates `timestamptz` (`useTz` defaults true, verified) — so this is a write- and
comparand-side fix there, not a migration. Regression cover is
`sql-driver-datetime-postgres-timezone.test.ts`, opt-in via `OS_TEST_POSTGRES_URL`
because CI provisions no server; it asserts it is pointed at a non-UTC server so
it cannot pass vacuously.

### D-B3 — Existing rows converge at schema sync; correctness never depends on it

`backfillCanonicalDatetimes` runs inside `initObjects`, rewriting SQLite rows that
are not already canonical (INTEGER/REAL epoch, zone-naive text, offset-bearing
text). It is idempotent, skips freshly-created tables entirely, and preserves
values SQLite cannot parse rather than nulling them.

It is allowed to fail. On error it logs and marks nothing, and the read paths keep
the `sqliteCanonicalDatetimeSql` repair that makes an un-migrated column compare
and bucket correctly — just without an index. A migration must never be able to
take boot down, and query correctness must never be contingent on one having run.
The corollary is that the repair expression stays in the codebase permanently: it
also covers external/unmanaged tables (ADR-0015), which never get a backfill.

`needsLegacyDatetimeRepair` is the single predicate every read path asks, so the
filter, bucket and analytics surfaces cannot drift apart about whether a column
is clean.

### Consequences

- D-A2 (promote `temporalFilterValue` onto the `IDataDriver` contract) now has a
  second method to carry with it: `temporalFilterColumnSql`, the column-side
  companion threaded to analytics as
  `StrategyContext.coerceTemporalFilterColumn`. Coercing the value alone is not
  sufficient on a mixed-form column, so any surface that binds a comparand into
  raw SQL must wrap its column reference too. Both promoted onto the contract
  2026-07-30 — see the resolution note under D-A2.
- D-A3's conformance matrix should gain a **storage-form** axis (canonical,
  legacy-epoch, legacy-naive) and a **server-timezone** axis, since both are now
  known to have produced dialect-divergent row results.
- #3928 (datetime `ORDER BY` mis-sorted on mixed storage) is closed by
  construction rather than by a sort-side fix.
### D-B4 — MySQL stores the same instant, spelled the way MySQL parses it

MySQL was the third dialect, and measurement (MariaDB 10.11, `default_time_zone
= '+08:00'`, process on `America/New_York`) found it the worst off — including
one defect D-B1 *introduced*:

- MySQL accepts neither the `T` separator nor the `Z` suffix in a datetime
  literal, so the canonical form failed the statement outright with *Incorrect
  datetime value*. An ISO comparand or REST/JSON write had **always** failed this
  way; canonicalising the write path extended it to `Date` writes too.
- `table.timestamp` emits MySQL `TIMESTAMP`: a 32-bit epoch that cannot hold an
  instant outside 1970..2038 (a contract end date in 2040 was rejected), carries
  no fractional digits so the canonical form's milliseconds were truncated, and
  converts on read/write using the session timezone.
- mysql2's `connection.timezone` defaults to the HOST's local zone and
  `@@session.time_zone` to the server's, so a zone-naive value landed 12 hours
  off with the two misconfigurations compounding.

The resolution keeps the logical canon and changes only the physical spelling:

1. `Field.datetime` maps to **`DATETIME(3)`** — range 1000..9999, milliseconds
   kept, and no timezone conversion of its own, so the column holds the UTC wall
   clock the driver writes. This is the ServiceNow model. Postgres deliberately
   keeps `timestamptz`: asking for precision 3 there would *reduce* it from
   microseconds. The builtin `created_at`/`updated_at` take the same type — the
   registry declares them `Field.datetime`, and they are what most list views
   sort by.
2. The connection is **pinned to UTC on both layers** — `connection.timezone =
   'Z'` for mysql2 and `SET time_zone = '+00:00'` via `pool.afterCreate` for the
   server. This is what makes the wall clock *be* the instant, and it keeps a
   not-yet-migrated `TIMESTAMP` column correct too. An explicit host choice is
   left alone; an existing `afterCreate` is chained, not replaced.
3. `storageDatetimeValue` respells the canonical instant as a MySQL literal for
   the bind, on the write path and the filter path alike. Deliberately strict:
   only an exactly-canonical string is rewritten, so an unparseable value or a
   year outside 1000..9999 reaches MySQL untouched and fails loudly.

`migrateMysqlDatetimeColumns` widens legacy `TIMESTAMP` columns at schema sync,
under the same failure policy as D-B3 — a `TIMESTAMP` column keeps *working*
(the driver binds the same literal and the session is UTC), it merely keeps the
range and precision limits. Verified on a real server: the ALTER moves no stored
instant, correctly-stored legacy rows round-trip exactly, and it is idempotent.

The same caveat as Postgres applies and is worth stating plainly: the migration
**cannot repair instants the old timezone-ambiguous write path recorded wrongly**
— that information is gone. It preserves what is on disk.

Regression cover is `sql-driver-datetime-mysql-storage.test.ts`, opt-in via
`OS_TEST_MYSQL_URL` (CI provisions no server), asserting a non-UTC server so it
cannot pass vacuously. 10 of its 13 cases fail without this change.

---

## Addendum (2026-07-30) — `Field.time` gets the same storage convention (D-C1..D-C3, #3994)

`Field.time` was the last temporal field type with **no storage convention at
all** — the exact meta-problem #3912 exposed for `Field.datetime`. `formatInput`
never touched it, `coerceFilterValue` returned its comparands unchanged, and the
read paths papered over the drift so well (`toTimeOnly`) that `find()` always
looked right. Measured on real servers (SQLite; PG 16 at `Asia/Shanghai`;
MariaDB 10.11 / MySQL 8.0 at `+08:00`; Node at `America/New_York`), the same
failure family followed: a business-hours window filter silently dropped 4 of 7
rows on SQLite (INTEGER epoch rows fail `>= '09:00'` because `INTEGER < TEXT`;
full-timestamp text fails `<= '18:00'` lexicographically), ORDER BY put 14:30
before 08:00, a full-ISO write failed the statement outright on PG **and**
MySQL, a bound `Date` stored a process-timezone wall clock on pg, MySQL's bare
`TIME` rounded `…00.500` up to `…01`, and a `NOW()` default resolved against
three different clocks on the three dialects.

### D-C1 — The canonical form is `HH:MM:SS`, `.fff` only when non-zero

A `Field.time` is a **timezone-naive wall-clock time-of-day** (#2004), so the
canonical text carries no zone: `HH:MM:SS`, extended to `HH:MM:SS.fff` exactly
when the milliseconds are non-zero. One function (`canonicalTimeOfDay`) produces
it and is applied on write (`formatInput`), to filter comparands
(`coerceFilterValue`/`temporalFilterValue`) and on read (`toTimeOnly`), the
D-B1 construction transplanted.

Why variable-width rather than datetime's fixed `.sss`: `.` sorts below every
digit, so lexicographic order is still chronological order across mixed widths
(`'14:30:00.100' < '14:30:01'`), and the zero-millisecond spelling `HH:MM:SS`
is what every dialect's native TIME emits — the field-zoo `f_time` round-trip
(#2022) keeps holding byte-for-byte. Determinism is what matters for equality
and `distinct()`, and each wall clock has exactly one spelling. A minutes-only
`'14:30'` completes to `'14:30:00'`.

A `Date` / epoch-ms / full-timestamp value folds to its **UTC** time-of-day —
matching the platform's instant semantics, the SQLite read repair's historical
behaviour, and `nowColumnDefault`; never the process or server timezone.
Uninterpretable values (including out-of-range wall clocks like `'25:00'`) pass
through untouched.

### D-C2 — Physical form per dialect

- **SQLite**: canonical TEXT (no native type). Legacy columns converge at
  schema sync via `backfillCanonicalTimes` — one `UPDATE` per column whose SET
  expression IS the read-repair SQL (`sqliteCanonicalTimeSql`), `IS NOT` guard,
  log-and-swallow failure policy, `os migrate plan` row-counted entry
  (`normalize_time_storage`) — D-B3 verbatim. Until it runs, filters wrap the
  column in the repair expression: correct, just unindexed.
- **Postgres**: native `time` (µs precision). The canonical literal binds
  unambiguously; the pre-fix failures were the *input* shapes, not the column.
- **MySQL**: `TIME(3)` — the `DATETIME(3)` precedent applied: bare `TIME` is
  zero-precision and **rounds** fractional literals, changing the stored wall
  clock. Legacy `TIME(0)` columns widen at schema sync
  (`migrateMysqlTimeColumns`, plan kind `widen_time_columns`), restating a
  `NOW()` expression default where declared.

### D-C3 — `NOW()` defaults are the UTC wall clock on every dialect

`knex.fn.now()` compiles to `CURRENT_TIMESTAMP`, which a TIME column resolves
in the **server's** zone on Postgres and the **inserting session's** zone on
MySQL (so the same column's default depended on who inserted). MySQL 8.0
additionally rejects a plain `CURRENT_TIMESTAMP` default on TIME. The defaults
are now expression-spelled per dialect — `strftime('%H:%M:%f','now')` with a
canonical `.000` trim on SQLite, `timezone('utc', now())::time(3)` on Postgres,
`(cast(utc_timestamp(3) as time(3)))` on MySQL (8.0.13+/MariaDB 10.2+ for the
expression-default syntax) — all reading the UTC clock.

The same construction closes the `Field.date` half of the gap (#4022):
`nowColumnDefault('date')` emits `timezone('utc', now())::date` on Postgres and
`(cast(utc_timestamp() as date))` on MySQL. Measured: the bare
`CURRENT_TIMESTAMP` default recorded YESTERDAY's calendar day on a UTC-12
Postgres server, and MySQL 8.0 rejects it on a DATE column outright (the
driver's UTC-pinned session masked the semantic half on MariaDB). Legacy
columns keep their old default — defaults only govern newly created columns,
the standing policy since D-B3.

The D-B3 caveat applies unchanged: the backfill converges *shapes*; a wall
clock the old path never recorded correctly (a pg `Date` bind serialised in the
host's zone) is not recoverable. Regression cover:
`sql-driver-time-canonical-storage.test.ts`, `sql-driver-time-of-day.test.ts`
(SQLite), `sql-driver-time-live-dialects.test.ts` (live PG + MySQL, in the CI
temporal-conformance job's non-UTC matrix).

---

## Addendum (2026-07-30) — a bare-day UPPER bound means the whole day (#3777)

> **Status:** landed. Extends Phase 1's calendar-day semantics with the
> operator-sensitive half the original decision left implicit — and the default
> dashboard configuration hit it: the date-range filter's default field is
> `created_at`, a system-injected `Field.datetime`, and 7 of 13 presets end
> "today", so `{ $lte: <today> }` anchored to midnight silently dropped every
> row created after 00:00 of the final day.

### D-D1 — Operator-sensitive translation lives ~~at the comparison EMITTERS~~ in one shared lowering, run at the seams (amended 2026-09-30)

`YYYY-MM-DD` anchors to midnight UTC (D-B1). That instant is ~~the correct
comparand for `$gte`/`$gt`/`$lt`~~ — **amended 2026-12-23** — the comparand of
`$gte`/`$gt`/`$lt` under the storage rule, and no longer the right one where a
seam reads the column as a declared `datetime` in a time zone other than UTC:
there the bound is the instant the day starts at in that zone (*Amended
2026-12-23*, at the end of this section; ~~decided, not landed~~ landed in
PR #43902) — and the wrong
one for `$lte`, whose author means "through the whole of that day". The
translation is therefore a property
of the *comparison*, not of the value: `temporalFilterValue` stays
operator-blind (form only), and ~~each emitter that owns an operator compiles a
bare-day upper bound half-open:~~ — **amended 2026-09-30** — one shared lowering
rewrites a bare-day upper bound half-open, at the seams, before any emitter sees
the filter (*Amended*, at the end of this section). The emitters below compiled
it themselves when this addendum landed; each keeps its copy only until its
deletion card lands:

- **`SqlDriver` filter compiler** (`calendarDayUpperBoundRewrite` /
  `calendarDayBetweenRewrite`): `$lte`/`<=` → `< next-day-midnight` in storage
  form; `$between [min, max]` with a bare-day max decomposes to
  `>= min AND < next-day(max)`. Applies on both the plain and the
  CASE-normalised (D-B2) column paths, and to the Mongo-style and array
  `where` spellings. `driver-sqlite-wasm` inherits.
- **`NativeSQLStrategy`** windows and `lte` filters bind `< next-day` instead
  of `BETWEEN`/`<=` when the bound is a bare day.
- **`ObjectQLStrategy`** leaves its lowered `{$gte, $lte}` bounds bare — ~~the
  driver rewrite is the single execution-path authority~~ the shared lowering
  is, since 2026-09-30 — and renders `/analytics/sql` half-open so the echoed
  SQL reproduces execution.
- **The dataset preview evaluator** applies the same rule in memory, replacing
  its `'~'`-suffix string hack, so draft numbers match published numbers.

One primitive backs all of them: `nextUtcCalendarDay` (~~`@objectstack/core`~~
`@objectstack/spec/data` since D-D2 below; `@objectstack/core` re-exports it),
which rejects instants, `Date`s and impossible days (`2026-02-30`) rather than
inventing a bound. Half-open — never an inclusive `23:59:59.999`, which
re-opens the gap at whatever precision the dialect stores beyond milliseconds
(Postgres keeps microseconds), and is the same `[gte, lt)` shape the drill
ranges (#1752) already emit. `< next-day` is also order-equivalent to `<= day`
for `Field.date` text, which is what lets the type-blind emitters (raw SQL,
preview) apply it unconditionally; the driver, which knows the column type,
scopes the rewrite to `datetime` so `date`/`time` columns compile byte-identical
to before.

The filter-token resolver (`filter-tokens.ts`) keeps its documented refusal to
widen: a resolver-side fix would change what a token *is*; the ~~emitter-side~~
comparison-side fix (since 2026-09-30, the shared lowering, which runs after the
token has resolved) changes what a comparison *does* with it, per column type —
which is the layer that owns that knowledge.

> **Amended (2026-09-30) — the rule stands; where it is applied moves to one
> shared lowering, run at the seams.** Provenance: maintainer ruling on #5930 —
> 「5930 v18 启动」, 2026-09-30, given to the director seat on batch #248, which
> carried the `domain:engine` seat's decision request (comment 5900897393) on
> the convergence investigation
> ([`docs/design/predicate-compilation-convergence.md`](../design/predicate-compilation-convergence.md));
> recorded on the card as comment 5902355785: the investigation's shape A as the
> end state, built in the order of its first slice (B), starting with this
> amendment. The ruling's D5 amends this section in place and keeps D-A1 and
> D-E3 as they are. Why: the investigation found this rule applied by hand in
> ten face files (41 call sites), missing on one face that binds raw SQL
> (#20733) and applied after the storage-form conversion on another (#20661),
> while a rule enforced once at a shared seam cost one dev round and no face
> file (its §2).
>
> 1. **One lowering, applied once.** A `$lte` whose comparand is a bare
>    `YYYY-MM-DD` becomes `$lt` `nextUtcCalendarDay(day)`; a `$between` becomes
>    two `$and` conjuncts, `$gte` its minimum and `$lte` its maximum, which the
>    same rule then reads; on the last supported day (`UNBOUNDED_ABOVE`) the
>    upper bound is dropped, so a lone `$lte` keeps only `{ $null: false }`. One
>    shared `FilterCondition → FilterCondition` lowering does this (the ruling's
>    D2, T1), in the calendar-string domain. What the bound *means* is
>    unchanged: half-open, never `23:59:59.999`; ~~`$gte`/`$gt`/`$lt` keep their
>    midnight anchor~~ this rule rewrites no `$gte`/`$gt`/`$lt` (amended
>    2026-12-23: where their bare day is anchored is item 11's to say, and it is
>    no longer always midnight UTC); an instant or a `Date` comparand is never
>    widened. The same lowering carries the NULL-polarity guards, which are
>    rulings recorded in code, not in this ADR.
> 2. **Where it runs: the seams that already run the shared comparand doors**
>    (`assertListComparandShapes`, `normalizeFilterComparandTypes`), the seven
>    positions of the investigation's §3.6 — the engine's `where` admission, its
>    `aggregations[i].filter` and its `having` (`@objectstack/objectql`
>    `engine.ts`); the RLS compile seam, `judgeCompiledComparands`
>    (`plugin-security` `rls-compiler.ts`), which serves `using` and `check`
>    alike; the analytics `where` and draft-preview door,
>    `normalizeWhereComparands` (`service-analytics` `filter-normalizer.ts`); the
>    analytics read scope, at the entry of `compileScopedFilterToSql`
>    (`read-scope-sql.ts`, which applies no whole-day bound today, #20733); and
>    `driver-memory`'s cube face, `normalizeFilters` (`memory-analytics.ts`), the
>    one new door, which also installs the two comparand doors that face runs
>    without. A seam added later runs the lowering too, in the order item 3
>    states.
> 3. **At a seam, after the doors and after filter-token resolution.** The
>    lowering reads the comparand the comparison will run with: a date macro
>    (`{today}`, `{current_month_end}`) resolves to the bare day this rule
>    widens. On the engine, the doors run in the first stage of `where`
>    admission (`lowerWhereFilterArray`) and tokens resolve in the second
>    (`resolveWhereTokens` on the read verbs, `withResolvedWhere` on `update` /
>    `delete`; the same order on `aggregations[i].filter` and `having`), so the
>    lowering runs after the second stage, not beside the doors. Run beside
>    them, it would meet `{today}` unresolved and leave it bare — the #3777 loss,
>    back on every token bound once the faces' copies are deleted.
> 4. **It lives in `@objectstack/spec/data`**, beside `calendar-day.ts` and the
>    shared comparand doors — **never the package root entry**
>    (`@objectstack/spec`). The ruling's reason: D-D2 below already put
>    `nextUtcCalendarDay` there, because what a day denotes as a bound is
>    protocol, and `@objectstack/formula` depends on `spec` alone. Every seam's
>    package already depends on `spec`, so no dependency edge is added. The
>    tension with Prime Directive #2 is the one the investigation named (§3.6):
>    the lowering is a pure function of the filter, holding no I/O, no state and
>    no dialect.
> 5. **Drivers receive the lowered filter (the ruling's D4 (b)).** A driver is
>    not a seam: it inherits the rule by receiving already-lowered input, the
>    pattern the comparand-type door set (`filter-comparand-type.ts`, ruling
>    #7872). No face keeps a permanent copy for a caller that reaches it without
>    passing a seam — a direct driver call, or a filter composed onto the query
>    after its seam; once that face's copy is deleted, such a caller gets the
>    comparison it wrote.
> 6. **D-A1 and D-E3 are kept; D-E3 becomes structural.** The lowering emits ~~a
>    calendar string, never a storage form~~ a comparand in wire form, never a
>    storage form (amended 2026-12-23: a calendar string, or the instant of a
>    zone-anchored bound, item 19): `temporalFilterValue` stays
>    operator-blind, and each driver converts the lowered bound as it converts
>    any comparand. And because the lowering runs at the seam, before any face
>    converts a comparand to its storage form, D-E3's order — widen the bare day
>    first, convert the resulting bound second — holds by construction on every
>    seam-fed face; the #20661 class (a face that converted first) cannot recur
>    there.
> 7. **The column-type scope is unchanged.** The rewrite is meant for a
>    `datetime` column. A seam that can read the declared field type rewrites
>    that column only, so a `date`, `time` or non-temporal column lowers
>    byte-identical — the scope `SqlDriver` holds today. A seam that cannot
>    applies the rewrite type-blind, as the type-blind emitters above do today
>    (sound on `Field.date` text, where `< next-day` orders exactly as
>    `<= day`). The RLS compile seam reads nothing but the filter today, and its
>    `using` output reaches typed drivers while its `check` output reaches
>    `matchesFilterCondition`; which reading it applies is measured on the card
>    that wires it. **Amended 2026-12-23:** type-blind is the scope of the
>    whole-day rewrite and of nothing else. The zone anchor is never applied
>    type-blind, because it needs a column the seam reads as a declared
>    `datetime` (item 13).
> 8. **Windows.** An explicit `dateRange` window end takes this rule too; a
>    resolved preset window states its own upper reading and never does
>    (#16322). A window is not a `FilterCondition`, so it reaches the lowering
>    only once its face expresses it as the `{ $gte, $lte }` pair the ObjectQL
>    strategy already hands the engine; until then that face's window arm is one
>    of the interim copies below. **Amended 2026-12-23:** a bare day at either
>    end of an explicit window takes item 11's anchor too, in the query's zone
>    (item 14), wherever the window reaches the lowering with a typed reader. A
>    resolved preset's bounds are already the instants its days start at and are
>    left alone, so the two spellings of one period open and close at the same
>    instants.
> 9. **Interim state.** Until a face's deletion card lands, the face keeps its
>    own copy of the rule: the emitters listed above and the others the
>    investigation counted, 41 call sites in 10 face files at `origin/main`
>    `97005aed04`. A copy is idempotent on lowered input — the lowering turns
>    each bare-day `$lte` it applies to into a `$lt`, leaves no `$between`, and
>    no copy rewrites a `$lt`, so a bound is widened at most once. Each copy is
>    removed by its
>    lane's deletion card, queued as the seam that feeds that face lands (the
>    ruling's order of work, step 4); none is left without one.
> 10. **Open.** Unmeasured, and recorded by the ruling as a confidence gap:
>     whether an in-repo direct driver caller, or a filter composed after a
>     seam, carries a bare-day upper bound that a deleted copy would have
>     widened.

> **Amended (2026-12-23, [#42999](https://github.com/objectstack-ai/objectstack/issues/42999))
> — a bare day that bounds a declared `datetime` is the day of the
> organization's time zone. Decided here; ~~no code has landed~~ the code
> landed in PR #43902 (see "What landed" below).** Provenance: the
> option picked on #42999's decision card at 2026-12-22T13:58:59Z, recorded on
> issue #42999 as comment 7957674183, verbatim: 「服务端统一按组织时区」. Only those
> words are the ruling.
> Items 11 to 20 are the terms of the analysis it ruled on (comment 7952366727,
> option B), checked against the code, and they continue the numbering above so
> that a code comment can cite one. Why: the token resolver names `{today}` on
> the calendar of the context's zone (`proxyDay`) and the storage rule then
> bounds that day at midnight UTC, while a `dateRange` preset is bounded where
> the zone's day starts. So in a zone other than UTC one period has two answers
> on one field, and in Asia/Shanghai a list of records "created today" is empty
> for the first eight hours of the day.
>
> **What exists today.** `lowerFilterCondition` takes no zone
> (`FilterLoweringOptions` has one member, `isDatetimeColumn`), so a bare day
> leaves every seam as a bare day and the storage rule reads it as midnight
> UTC. The code is #42999's, in the PRs that follow this one: the lowering with
> the engine and row-access seams, then the analytics seams and windows, then
> the documentation and the acceptance test. None lands before #43000's fix
> (PR #43228; item 17). The lowering PR is the first to move an answer, so it
> declares the change of meaning: `Metadata-protocol: semantic` in its PR body
> and changeset, and one ADR-0087 semantic entry, a file under
> `packages/spec/src/migrations/entries/semantic/`. For the lowering's new
> options and the function moved into `@objectstack/spec/data` (item 17), the
> expected line beside it is `Clause-②: yes (widening)`. The analytics PR
> extends the entry and the migration note (item 18).
>
> **What landed (amended 2026-12-23, PR #43902).** The paragraph above is the
> state before PR #43902, which is the lowering PR and the analytics PR in
> one, after PR #43228. The lowering takes a zone (item 13); the engine,
> row-access and analytics seams pass it, explicit windows included; and the
> PR carries the declarations asked for above, in one changeset and one
> semantic entry (item 18). It touches no driver, so `driver-memory`'s cube
> face stays item 13's residue. Not in it, and still open on #42999: the
> Console's filter chip, the acceptance test, and the two documentation
> pages that still say midnight UTC (`content/docs/data-modeling/queries.mdx`,
> `content/docs/protocol/objectql/query-syntax.mdx`).
>
> 11. **Operators, and the order.** `$gte`, `$gt`, `$lt`, `$lte` and `$between`.
>     The whole-day rule runs first, unchanged and in the calendar-string domain
>     (item 1). Then each bare day still standing as a bound of those operators
>     becomes the instant that day starts at in the zone (item 17), so `$lte` a
>     day runs to the end of that day in the zone. D-E3's order gains a middle
>     step and keeps its reason: widen, anchor, convert. Anchored first, the
>     bound would reach the whole-day rule as an instant, which that rule
>     refuses to widen.
> 12. **Equality keeps the storage rule.** Under `$eq`, `$ne`, `$in` and `$nin`
>     a bare day is still midnight UTC (D-B1), so a value written as a bare day
>     is found by the same bare day. In a zone other than UTC, `$eq` a day and
>     `$gte` that day therefore no longer share an anchor. Whether equality with
>     a day should mean the whole day is not ruled here.
> 13. **Only a column the seam reads as a declared `datetime`.** The zone is
>     applied column by column, at a seam whose reader answers from the
>     declaration. Everything else keeps the UTC reading, because the storage
>     rule cuts an instant on a `date` column back to its UTC day, which east of
>     UTC is the day before. That residue is named: `driver-memory`'s cube face,
>     whose `where` door passes no reader (`normalizeFilters`); an object with
>     no field map at the engine's seam; a row-access rule compiled without the
>     guard's type set (`rlsLowering`); a column whose type a strategy or the
>     draft preview cannot name; and a filter that reaches a driver without
>     passing a seam (item 5). Today's reader cannot carry this test alone:
>     where a seam reads an unnamed column type-blind, it answers `true` for
>     that column (`declaredPreviewLowering`, a strategy's `'type-blind'`
>     reading, the drill window). The code PR gives the lowering a way to tell
>     "declared `datetime`" from "not named". **Amended 2026-12-23
>     (PR #43902):** it did, with a second reader, which arrives with the zone
>     in one option (`dayZone`) and answers `true` only for a column declared
>     `datetime`.
> 14. **Which zone.** The organization's: its `localization` setting, then the
>     deployment's default, then `UTC` (`resolveLocalizationContext`). The
>     seams pass the lowering the execution context's zone
>     (`ExecutionContext.timezone`), which is that zone only because no
>     per-user layer is read today. The Phase 2 resolver table still designs a
>     user override ahead of the organization's default. Such a layer must not
>     reach these bounds, on a dashboard, in a list or in a row-access rule,
>     without a decision of its own. A query that names its own `timezone` (an
>     analytics query or dataset selection, `engine.aggregate`) is still
>     bounded in that zone, so its window and its buckets share one frame.
> 15. **What keeps its meaning.** An instant written with `Z` or an offset; a
>     `Date`; and a zone-less timestamp, which is still its wall clock read as
>     UTC (D-B2). That last reading was #43017's question, which changed the
>     Console's filters and left the server's reading alone. It is not ruled
>     here.
> 16. **No zone, or `UTC`: byte-identical to before**, which is also the
>     rollback, as for every Phase 2 slice (*Rollback*). A zone the runtime
>     cannot resolve reads as UTC, as the token resolver already reads it
>     (`calendarPartsInTzOrUtc`). ~~Work whose context carries no zone, an
>     anonymous request or a flow today, stays on UTC, where its tokens are
>     already named.~~ —
>     **amended 2026-12-23 (PR #43902), after this note was accepted** — On a
>     host with a settings service, a step of the engine
>     (`completeContextTimezone`) completes a context that carries no zone
>     but names a user or the system, as a flow's does. It gives the context
>     its organization's zone by item 14's cascade, before the engine names a
>     filter's tokens and bounds its days, so a flow's filter reads a literal
>     bare day, and a day token such as `{today}`, as a request in its
>     organization does. Where the context names no organization, the cascade
>     reads no organization's setting and the zone is the deployment's
>     default, not UTC. Under the `single` tenancy posture with exactly one
>     organization in the deployment (ADR-0131 D9), the cascade reads that
>     organization's setting instead, as if the context had named it. An
>     anonymous request, whose context names neither a user nor the system,
>     stays on UTC, where its tokens are already named. A day named before
>     the filter reaches the engine keeps the calendar it was named on: a
>     flow evaluates a filter operand written as a CEL expression in the
>     run's scope (`celScope`)~~, which carries no zone, so `isoDate(today())`
>     names the UTC calendar's day, and the engine then bounds that day in
>     the organization's zone (PR #43902 leaves this as it is; #44135 is the
>     issue for it)~~. **Amended 2026-12-24 (#44135):** that scope carries the
>     run's zone (`AutomationContext.timezone`), so `today()`, `daysFromNow()`
>     and `daysAgo()` name the organization's day in a flow's conditions and
>     CEL value envelopes. The run asks the engine's step for it, at run setup and again on
>     each resumed segment, as the system in the run's organization. So a run
>     that names no user reads the organization's day too, a run an anonymous
>     request started included: the exception above is for a request's own
>     reads. ~~In three expressions `today()` is still the UTC day: a screen
>     field's `visibleWhen`, which the console and the submit check judge with
>     no zone, so that they agree on what the user saw (#44540); an approval
>     step's `expression` approver (#44541); and the condition on an AI
>     agent's record trigger (#44509), which is evaluated outside any run.~~
>     **Amended 2026-12-25 (#45209, PR #45106 and PR #45184):** those three
>     read the organization's day too. An approval step's `expression`
>     approver reads it in the zone of its run, or of the resumed segment that
>     reaches the step. The condition on an AI agent's record trigger is
>     evaluated outside any run, so the trigger asks the engine's step itself,
>     as the system in the save's organization: the question a flow that the
>     save starts asks. The organization is the one the save's context names;
>     one that only the saved record names is not read. So a system save that
>     names none reads the deployment's default, by the cascade above, for a
>     flow and an agent alike. A screen field's `visibleWhen` reads it in the
>     zone the paused screen carries (`ScreenSpec.timezone`), which is the
>     run's at the pause. The console draws the fields in that zone and the
>     submit is judged in it, not in the setting as it stands by then, so the
>     two still agree on what the user saw. A screen that carries no zone is
>     read on the UTC day on both sides.
>     Only the engine's step completes a context, so an analytics seam reads
>     the zone a query names, or the one its context came with.
>     **Amended 2026-12-24 (#44419, PR #44651):** the engine also takes the
>     step at the head of an operation's middleware chain, so a day named by
>     what the operation evaluates is the organization's too. PR #43902 took
>     it there for every operation but the system's. A system operation (a
>     job's, a hook's under a system write, a flow's as the system, host
>     code's), a read of rows included, now takes it where what it evaluates
>     names a day (`withOperationTimezone`): a default, a formula, a dated
>     autonumber, a validation rule or a field or option condition of the
>     object, or the condition of a hook it fires; and on an insert where an
>     assignment rule may route the row. Any other system operation is left
>     as it came at that point, with no setting read. The validation preview
>     takes the step by the same test, and so does the in-memory fold of the
>     roll-ups a write moves, for a parent that names a day. The organization
>     is the one the context names, by the cascade above; one that only the
>     row being written names is not read. A context that carries a zone
>     keeps it, an anonymous request stays on UTC, and a seed written at
>     boot, before the settings service has its database, reads no stored
>     zone (#45050). Two waits on the step itself are closed. Under a system
>     read of `sys_setting`, `sys_platform_setting` or `sys_organization`,
>     which the zone is read from, no zone is resolved, so work a hook starts
>     there keeps its context (`withoutZoneWait`). A caller inside an open
>     transaction joins no zone read in flight, and a zone read of its own
>     runs on the transaction's connection.
> 17. **A day starts at its first instant in the zone, never at "local
>     midnight".** Africa/Cairo, Asia/Beirut, America/Santiago, America/Havana
>     and Atlantic/Azores skip midnight on a spring-forward day, and the
>     platform's one daylight-saving rule resolves a skipped reading to the
>     earlier candidate instant (ADR-0157 D11, `zonedWallClockToUtcMs`), which
>     for a midnight lies on the day before. Where a day starts is
>     `zonedDateStartToUtcMs`'s question, and a preset's bounds already come
>     from it, so both spellings of a period get one answer. It lives in
>     `@objectstack/core`, which `@objectstack/spec` cannot import, so the code
>     PR moves it to `@objectstack/spec/data` beside the lowering and `core`
>     re-exports it, as `nextUtcCalendarDay` moved (D-D2, *The primitive lives
>     in `spec`*). The lowering stays a pure function, with the zone as an
>     argument and the tz database read through `Intl`. ~~Today
>     `zonedDateStartToUtcMs` is the wall-clock rule at midnight, and in the
>     three of those zones west of UTC it answers the day before. #43000's fix
>     makes it the first instant in every zone, which is why the code waits
>     for it.~~ —
>     **amended 2026-12-23 (PR #43902)** — Both steps are done. #43000's fix
>     landed as PR #43228, so `zonedDateStartToUtcMs` answers the first instant
>     in every zone, and PR #43902, which waited for it, made the move above
>     (`packages/spec/src/data/day-start.ts`).
> 18. **Writes and row access move with reads.** `update` and `delete` lower
>     their `where` in the same stage as the read verbs (`withResolvedWhere`),
>     so a bulk change by day covers the rows a list under the same filter
>     shows. A row-access rule's `using` and `check` are lowered by one seam
>     (`judgeCompiledComparands`), whose callers hold the execution context. A
>     literal bare day there moves; a day token does not, because that seam
>     resolves none. The lowering PR ships the migration note, in its
>     changeset and in its semantic entry, and the note says all of it: for
>     an organization whose zone is set and is not UTC, a bare day compared
>     with a date-time field by an ordering operator or a range now means the
>     organization's calendar day, in reads, in `update` and `delete` filters
>     and in row-access rules alike, so each such bound moves by the zone's
>     offset; to keep the UTC day, write the instant, for example
>     `2026-10-01T00:00:00Z`. **Amended 2026-12-23 (PR #43902):** that PR
>     ships the note, in its changeset and its semantic entry, for the
>     analytics positions too.
> 19. **What a driver receives, and what only looks like a conflict.** An
>     anchored bound is an instant in the canonical `…Z` text, the wire form a
>     resolved preset already hands a driver, never a dialect's storage form.
>     So D-A1 is kept: `temporalFilterValue` stays operator-blind and learns no
>     zone, and each driver converts the bound as it converts any comparand.
>     D-B2 is kept: the zone it took out of the answer is the database server's
>     session zone, an accident of deployment, and the bound still states its
>     `Z`. D1's "trap" is kept: it is about the value `today()` and a day token
>     produce for comparison with a `date` field, and that value does not
>     change. A token still resolves to a bare day (the resolver paragraph
>     above stands), a `Date` is not anchored, and neither is a `date` column.
> 20. **Open, for the code PRs to measure.**
>     - *Two seams.* An anchored bound is an instant and the lowering reads only
>       a bare day, so a second seam never anchors it again (a row-access
>       `using` at the analytics read scope; an analytics `where` handed to the
>       engine). Read from the code and not measured: a row-access filter that
>       its own seam left bare, for want of a type set, would be anchored later
>       by the analytics read scope, which reads types, and never by the
>       engine, which composes it after its own seam has run. One rule would
>       then be read in the zone on one face and in UTC on another.
>     - *`using` and `check`.* Both receive the same bound. Whether
>       `matchesFilterCondition` orders an instant against a post-image, which
>       is the raw write payload in any spelling, as a driver orders it against
>       the stored value is not measured. **Amended 2026-12-23 (PR #43902):**
>       measured on SQLite alone, on insert, in Asia/Shanghai and
>       America/New_York: `check` admits a payload written as `…Z` text, as a
>       `Date` or with a `+08:00` offset exactly when `using` shows the row it
>       stores (`organization-day-zone-sqlite.test.ts`). No other dialect is
>       measured.
>     - *The years.* At the top, nothing is anchored past 9999: the whole-day
>       rule has already dropped the last day's upper bound. At the bottom, the
>       temporal-comparand door judges the day as written and runs before the
>       lowering, so `1000-01-01` is admitted and, east of UTC, is anchored in
>       year 999, an instant the same door refuses when it is written out. What
>       each driver does with that bound is not measured. **Amended 2026-12-23
>       (PR #43902):** measured on SQLite alone, in Asia/Shanghai: `$gte` that
>       day returns every seeded row, the oldest of 1969, and `$lt` none (the
>       same test). No other dialect is measured.
>     - *One query, two zones.* The resolver names a token in the context's zone
>       (`filterTokenContextFrom`), and `engine.aggregate` buckets by the
>       query's own `timezone` alone, UTC when it names none. So a query that
>       names a zone other than its context's has a token named in one and
>       bounded in the other, and an aggregate that names none is bounded in
>       the context's zone and bucketed in UTC. Neither is ruled. **Amended
>       2026-12-23 (PR #43902):** both stand at that PR, and the second reaches
>       further: a context the engine completed (item 16) carries its
>       organization's zone, so under it an aggregate that names no zone is
>       now bounded in that zone and still bucketed in UTC, where it had been
>       UTC on both counts. **Amended 2026-12-26 (#45463, PR #45797):** the
>       second is ruled for one door. The ruling is the option picked on a
>       decision card at 2026-12-25T11:17:04Z, verbatim 「都按企业时区算」,
>       recorded on issue #45463 as comment 8064482388. The door is
>       `POST /data/:object/query` (`findData`), which now hands
>       `engine.aggregate` the zone of its caller's context
>       (`ExecutionContext.timezone`), for every caller and not for a chart
>       alone. So where that context carries a zone, an aggregate through the
>       door is bounded and bucketed in it. An anonymous request carries none
>       and stays on UTC on both counts. A request to that door cannot name a
>       zone of its own, so the first does not arise there. Measured through the
>       door on SQLite alone, in Asia/Shanghai: under a filter on the days of
>       December and a bucket by month, a record of 1 December 06:00 there is
>       counted in December (`analytics-timezone.dogfood.test.ts`). The ruling
>       names neither `engine.aggregate` called by server code nor the MCP tool
>       `aggregate_records`, which documents UTC as its default. Each still
>       buckets by the zone its query names, UTC when it names none, so both
>       statements stand for them. The door hands on the zone its context came
>       with and completes none (item 16). So, read from the code and not
>       measured, server code that calls `findData` with a context that names a
>       user or the system and carries no zone is still in the second case.

### D-D2 — Consequences for D-A3

The conformance matrix gains a **bound-semantics** axis (`point`, `whole-day`):
row-result coverage for the `$lte`/`$between` upper-bound cells now lives in
`sql-driver-calendar-day-upper-bound.test.ts` (canonical + legacy-mixed
storage, dialect physical forms, boundary rollovers) and the strategy/preview
suites; the full matrix program (relative-token × live-driver × timezone)
remains open under D-A3.

> **Amended (2026-12-23, #42999) — the matrix owes a reference-zone axis.** It
> covers D-D1's items 11 to 16: the ordering cells on a declared `datetime`
> with no zone, with one zone east of UTC and with one west, and equality and a
> `date` column pinned as unmoved. A driver is not a seam and never sees the
> zone, so the axis is asserted through a seam that reads declared types. ~~It is
> not in `packages/spec/src/data/temporal-conformance.ts` today, whose cases
> run with no zone, and it arrives with the lowering's code PR.~~ —
> **amended 2026-12-23 (PR #43902)** — It is in that file now, as
> `TEMPORAL_ZONE_AXIS`: Asia/Shanghai and America/New_York, asserted through
> the engine and both analytics strategies on SQLite. Its no-zone cells are
> `TEMPORAL_CASES` itself, which those seams answer unchanged with no zone and
> with `UTC`. The shared
> cells stay zone-less: a type-blind backend keeps the UTC reading (item 13),
> so under a zone it differs from a typed seam on every ordering cell, as the
> two already differ on `$gt` (D-A3.1).

---

## Addendum (2026-07-30) — the non-SQL drivers get one storage form too (#4047)

> **Status:** landed. Extends the 2026-07-29 addendum (D-B, `Field.datetime`
> has ONE storage form per SQL dialect) to `driver-memory` and
> `driver-mongodb`, which had the same defect for the same reason and one worse
> symptom.

### D-E1 — Type-bracket comparison makes a mixed column WORSE than it is on SQL

MongoDB compares across BSON types by type bracket, and mingo copies that rule
for JS types: a string comparand never matches a `Date` value, in either
direction, **for every operator** — `$gte` included, not just the upper bound
#3777 was about. SQLite's affinity rules at least left one half reachable; here
a window silently answers with whichever half matches the comparand's type.

And both columns really were mixed. Each driver's own `created_at`/`updated_at`
default writes one form (`new Date()` on mongo, `new Date().toISOString()` in
memory) while REST/JSON writes, relative-date tokens and `initialData` fixtures
supply the other. On MongoDB the dashboard's default window — string bounds
against a BSON-`Date` `created_at` — therefore returned **nothing at all**.

### D-E2 — One canon per driver, chosen by what the store natively has

| Driver | `datetime` | Why |
|---|---|---|
| `driver-mongodb` | BSON `Date` | the dialect's native instant: indexable, range-queryable, timezone-unambiguous. The `timestamptz` of this driver. |
| `driver-memory` | canonical UTC ISO text | no native instant type exists; ISO-8601 UTC sorts chronologically under the plain string comparison mingo performs, and it is the wire form, so it survives JSON persistence unchanged. |

`Field.date` stays timezone-naive `YYYY-MM-DD` text on both, for the Phase 1
reason: an instant would invent a midnight and re-couple the value to a zone.

Both drivers learn their temporal fields from `syncSchema` — the only place a
driver is handed an object definition — into the direct equivalent of
`SqlDriver.datetimeFields`/`dateFields`. An **undeclared** object is left
exactly as written: these drivers are schemaless stores, and guessing a type
from a value would coerce data the platform never claimed to own.

### D-E3 — Existing rows, and how this composes with the bound semantics

`driver-memory` converges the rows already in a table when the schema arrives,
which is what catches `initialData` fixtures and persistence-adapter restores
(both land before any schema is declared). It is the in-memory analogue of
`backfillCanonicalDatetimes` and idempotent like it. MongoDB gets no automatic
backfill — rewriting a real collection is a migration, not a boot step — so a
pre-existing collection keeps whatever it holds until migrated; new and updated
documents converge from the first write.

Ordering is load-bearing where D-D meets D-E: the calendar-day upper-bound
rewrite (#3777/#4042) is a *calendar* operation and runs on the bare-day
STRING first; only the resulting bound is converted to the storage form.
Converting first would hand `nextUtcCalendarDay` a `Date`, which it correctly
refuses to widen — and the whole-day window would silently narrow back to an
instant.

### D-E4 — Consequences for D-A3

The conformance matrix's **driver** axis now has non-SQL cells worth asserting,
and its **storage-form** axis gains `mixed-writer-form` for them. Row-result
cover lives in `mongodb-datetime-storage.test.ts` (against a real MongoDB via
`mongodb-memory-server`) and `memory-datetime-storage.test.ts`. Still open
under D-A3: the relative-token × live-driver × timezone combinations.

~~One evaluator remains unaligned on both the D-D and D-E rules:
`@objectstack/formula`'s `matchesFilterCondition` (the RLS write-side `check`
path), which cannot depend on `@objectstack/core` for the shared primitive.
Deciding its home — a private copy, as `formula` already keeps for `today()`,
or lowering the utility into `spec`/`types` — is the remaining piece.~~
Closed 2026-07-30 — see D-D2 below.

### D-D2 — The primitive lives in `spec`, beside the vocabulary it interprets

`nextUtcCalendarDay` moved from `@objectstack/core` to
`@objectstack/spec/data` (`calendar-day.ts`), next to `date-macros.zod.ts`.
The two are halves of one contract: the macros define which bare days an author
can *name*, D-D defines what such a day *denotes* as a bound. That is protocol,
not business logic — the same species as the pure helpers `spec/data` already
owns (`parseDateMacroParam`, `canonicalAstOperator`, `parseAutonumberFormat`),
so Prime Directive #2 is satisfied.

Chosen over `@objectstack/types` because **it adds no dependency edge**: every
consumer already depends on `spec`, whereas `core` does not depend on `types`
and would have needed a new one. `core` re-exports the symbol, so the published
`@objectstack/core` surface — which the drivers and analytics strategies import
from — is unchanged.

Rejected: a private copy in `formula` (the precedent it would cite, `formula`'s
own `today()`, is debt rather than a pattern). Six backends now share one
definition: the SQL compiler, the memory and mongo drivers, the analytics
raw-SQL strategy, the dataset preview evaluator, and `matchesFilterCondition`.

The write-side gap this closed was not cosmetic. A `check` policy of the shape
`{ signed_on: { $lte: '{today}' } }` evaluated against a `datetime` post-image
**denied every write made after 00:00** — the write-side twin of the read-side
loss #3777 fixed, on the one surface where the failure direction is a rejected
write rather than a missing row.

---

## Addendum (2026-07-30) — D-A3.1: the conformance matrix, and what it found

> **Status:** landed (#4081). Closes D-A3, the last decision in this ADR that
> had never been actioned.

### The shape: a shared table, not per-issue suites

`packages/spec/src/data/temporal-conformance.ts` exports `TEMPORAL_ROWS` (a
fixture whose times of day make a midnight-anchored bound and a whole-day bound
distinguishable) and `TEMPORAL_CASES` (filter + expected row ids + a note naming
the issue each case defends). Five backends consume it and assert **row-id
sets** — the ADR's original requirement — through their own real entry points:
`driver-sql` (typed, and via the live-dialect CI job also real Postgres and
MySQL under a skewed process zone), `driver-memory`, `driver-mongodb` (real
MongoDB), the analytics preview evaluator, and `formula`'s write-side `check`.

> **Coverage correction, 2026-08-05 (#5517 / PR #5538) — the `driver-mongodb`
> cell no longer runs by default.** This corrects a statement of *coverage*,
> not any decision recorded here: the consumer still exists, still drives the
> shared table through the driver's own entry point, and nothing in D-A3 or
> D-A3.1 is reversed.
>
> `driver-mongodb` is the one cell above that needs a real server process, and
> the seven suites in that package which need one became **opt-in** behind
> `OS_TEST_MONGODB_MEMORY_SERVER_ENABLED=1` — among them
> `mongodb-temporal-conformance.test.ts` (both `TEMPORAL_CASES` and
> `TEMPORAL_TIME_CASES`, with no server-free half) and
> `mongodb-datetime-storage.test.ts` (D-E4's row-result cover). Without the
> switch they skip with a named notice and start no download. The reason was
> not the matrix: `mongodb-memory-server` fetches a ~123 MB binary on first
> use, two vitest workers raced that fetch, and the loser's abandoned download
> surfaced as an unhandled rejection that turned all-green runs into `exit 1`
> and ejected unrelated PRs from the merge queue. The maintainer retired the
> download rather than fund single-flight or prewarm infrastructure for a
> driver family whose investment was frozen at the time (#5499);
> `test-mongod.ts` in that package documents the mechanism.
>
> `scripts/check-driver-conformance.mjs` still reports these cells CONSUMED,
> because that gate judges coverage by *import* and the files still import the
> markers. Its ledger comment carries the per-marker state as measured on the
> day of the change — read it before treating the mongo column as executed
> coverage.
>
> ⚠️ Restoring these cells to CI used to hang on two things: the #5499 freeze
> lifting, and a mongod binary being provisioned again. The maintainer dissolved
> the freeze on 2026-08-11; the provisioning half was never funded, and nothing
> re-ran. So only the second half is left, and whoever funds it retires this note.

It is modelled on `filter-logic-conformance.ts`, which exists for the same
reason one layer down (#3774), and lives in `spec` for the D-D2 reason: every
backend already depends on it.

Before this, each of the four fixes left a suite proving *its own* issue with
*its own* fixture. That is coverage without a standard: nothing could fail when
two backends drifted apart, which is precisely how #3650, #3773, #3777 and
#4047 each reached production.

### D-A3.1 — What the matrix found on its first run

Two things, which is the argument for having built it:

1. **A real defect.** The preview evaluator had no `$between` case at all, so it
   fell through to its permissive `default: return true` and matched **every**
   row. A drafted dashboard carrying a range filter charted the whole dataset,
   then changed its numbers at publish — the exact continuity the preview
   exists to provide. Fixed in the same change, sharing the `$lte` bound helper
   so the two cannot drift again.

   **The same defect had a twin one layer over, found the same way when the
   sixth consumer was added (#4081 follow-up).** `NativeSQLStrategy` — the
   surface #3650 was actually about — was listed in the matrix's own backend
   table but had no consumer, because every existing suite for it asserts the
   emitted SQL string, and a *dropped* predicate is invisible to a string
   assertion: the SQL stays valid, just wider. Executing the matrix against a
   real engine showed `$between` returning the **entire table**. The cause was
   one layer below the strategy, in the shared `filter-normalizer`: `$between`
   was absent from `MONGO_TO_CUBE_OP`, and an unmapped operator is `continue`d,
   so the predicate vanished from the WHERE clause. Both raw-SQL and ObjectQL
   strategies read that normalizer, so both were affected. `$between` now
   **lowers to its two bounds** (`gte` + `lte`) rather than gaining an operator
   of its own: each strategy's upper-bound arm already carries the whole-day
   calendar rule (`NativeSQLStrategy` compiles half-open directly, the ObjectQL
   path inherits it from the driver), so a range's max gets that rule by
   construction instead of via a second implementation. A malformed `$between`
   now throws, the anti-silent-widening stance driver-memory took for the same
   shape in #3948.

2. **A measured, irreducible limit.** `$gt` with a bare-day comparand on a
   `datetime` column cannot agree across backends. A typed backend anchors the
   bound to midnight and excludes a value stored at exactly 00:00; a type-blind
   one compares raw strings, where `'2026-07-28T00:00:00.000Z'` sorts after
   `'2026-07-28'`, and keeps it. The trick that makes the *upper* bound
   type-blind — rewriting `<= day` as `< nextDay` — has no lower-bound
   analogue: anchoring to `…T00:00:00.000Z` would fix `datetime` and break
   `date`, since `'2026-07-28' >= '2026-07-28T00:00:00.000Z'` is false.

   So `$gt` is asserted in the shared matrix on the `date` column only, and the
   `datetime` cell stays in the typed drivers' own suites. `$gte` **is** shared:
   both readings include the midnight row — they agree because the boundary is
   inclusive, which is luck rather than design, and is pinned here for exactly
   that reason.

### Consequences

- The matrix is the ratchet the previous four fixes lacked: a backend that
  drifts now fails a named case whose note says which incident it is repeating.
- ~~Coverage still open, and deliberately so: the **relative-token** axis
  (`{today}`, `{30_days_ago}` resolved through `filter-tokens.ts` and run
  end-to-end per driver) is not yet in the table. The cases here take resolved
  comparands, which is the layer where the four incidents actually happened.~~
  Closed in the #4081 follow-up: cases now carry a `tokenFilter` (and, for the
  analytics window path, a `dateRange`) spelling — the same filter written in
  `{today}` / `{90_days_ago}` / period tokens — which every consumer that can
  reach `@objectstack/core` resolves against the pinned `TEMPORAL_NOW` and
  must land on the same row ids as the literal spelling. `formula` alone skips
  the token sweep (its dependencies deliberately stop at `spec`; tokens are
  resolved before a filter reaches it). The same follow-up added the
  `writerForm` seeding hint (D-E4's mixed-writer populations through each
  driver's own `create()`), a pre-epoch row, the `date` equality/`$in` cells
  (#1874's original shape), a `driver-sqlite-wasm` consumer pinning the
  inheritance seam, and a legacy-storage sweep in the `driver-sql` consumer so
  the un-backfilled read-repair path answers the same table.

---

## Addendum — D-A3.2: the `Field.time` axis, and the two backends that had no time convention at all

> **Status:** landed. Extends the D-A3 matrix to the third temporal field type,
> and closes the gap that extension measured.

### The axis

`TEMPORAL_TIME_ROWS` / `TEMPORAL_TIME_CASES` sit beside the existing table. A
wall clock gets its **own** table rather than a third `kind` on the first,
because it shares no comparand vocabulary with the other two: no relative token
resolves to a time (`{today}` is a calendar day), and the bare-day whole-day
rule (D-D) must NOT reach it. That last point is asserted rather than assumed —
`nextUtcCalendarDay` widens only a `YYYY-MM-DD` string, and "the rule leaked
into the wrong field type" is exactly the class of defect this matrix exists to
catch, so an inclusive time upper bound is pinned as EXACT.

The fixture is a business day whose boundaries are the ones #3994 measured:
both window edges, the two rows straddling the millisecond-suffix width change
(`14:30:00` and `14:30:00.500`), midnight, and `23:59:59.999`. Same scope rule
as the parent table — a minutes-only comparand (`'14:30'`) is canonicalised by
a typed backend and compared raw by a type-blind one, so that cell is
schema-aware-only and stays in the typed drivers' own suites, the exact twin of
the `$gt`-on-`datetime` limit above.

### What the axis found: D-C never reached the non-SQL drivers

D-C gave `Field.time` a canonical form on every SQL dialect. `driver-memory`
and `driver-mongodb` were never extended: both declared
`TemporalFieldKind = 'datetime' | 'date'`, so `indexTemporalFields` never
classified a time column and `coerceTemporalValue` never touched one. A `time`
field kept whatever each writer produced — and mingo (memory) and BSON (mongo)
both compare across types by bracket, so a text bound matched no `Date`-written
row in either direction, for every operator.

Measured on `driver-memory`: **8 of the 9 shared time cases** returned only the
text-written half of the fixture. A business-hours window answered
`[d_mid, f_close]` instead of `[c_open, d_mid, e_mid_ms, f_close]`. This is
#4047's failure, one field type over, and it survived #4047 precisely because
that work extended `datetime` and `date` without revisiting `time`.

Worth recording as a documentation failure too: `mongodb-temporal.ts`'s own
canon table has listed `time` as `HH:MM:SS[.fff]` text since #3994. The
document was right and the code never implemented it — a declared-but-unenforced
claim of the kind Prime Directive #10 is about, invisible until something
executed it.

### The resolution

`storageTimeValue` in each driver, mirroring `canonicalTimeOfDay`: `HH:MM:SS`,
`.fff` only when non-zero, a `Date`/epoch/full-timestamp folding to its **UTC**
time-of-day, and totality (an out-of-range wall clock passes through rather
than being rewritten). Text on both, including mongo — a wall clock is not an
instant, so a BSON `Date` would invent a calendar day and a zone the author
never wrote, the same reasoning that keeps `date` as text there.

The variable width is what makes text storage correct rather than merely
convenient: `.` sorts below every digit, so lexicographic order — which is
exactly what mingo performs and what a mongo text range uses — stays
chronological across both widths.

Coverage note: the mongo end-to-end sweep needs a real server
(`mongodb-memory-server`), ~~so it runs in CI and skips where no binary is
available~~ — **corrected 2026-08-05 (#5517 / PR #5538): it does not run in CI
at all any more, and binary reachability stopped being the condition.** The
mongod-backed suites are opt-in behind `OS_TEST_MONGODB_MEMORY_SERVER_ENABLED=1`
(see the coverage correction under D-A3.1 for why), so
`mongodb-temporal-conformance.test.ts` — which carries this axis's
`TEMPORAL_TIME_CASES` and has no server-free half — skips with a named notice
on every default run, whether or not a binary is reachable. It runs when a
human asks for it, and returns to CI only if something provisions a binary
again — the #5499 freeze that used to be the other half of this condition was
dissolved on 2026-08-11. The conversion itself is pinned by
`mongodb-time-storage.test.ts`, which is unaffected: it is pure, needs no
server, and still runs everywhere.

---

## Addendum (2026-09-07) — the read door presents ONE instant shape on every dialect (D-F1..D-F3, #13973)

> **Status:** landed. Extends D-B1's canon from the storage and comparand sides
> to the READ side, and ADR-0074's audit-column read repair from SQLite to every
> dialect. Provenance: maintainer ruling on #13973 — 「同意」 to the director
> seat's analysis recommending B1 (narrow), 2026-09-02, recorded on the card as
> comment 5507803003. The options that ruling declined are listed at the end.

### What the read side actually was

D-B1 gave `Field.datetime` one storage form per dialect and one comparand rule,
and said nothing about what the driver HANDS BACK. That was decided by the
client library. `formatOutput` folded every SQLite storage shape to
`YYYY-MM-DDTHH:MM:SS.sssZ` — inside `if (this.isSqlite)`. On Postgres and MySQL
a `timestamptz` / `DATETIME(3)` left the read door as node-pg's / mysql2's JS
`Date`; on SQLite (and the memory driver) as canonical text. The builtin audit
columns had the same gate around ADR-0074's repair, and the `aggregate()` /
`distinct()` presentation (`readPresentationKind`) had no arm for them on ANY
dialect. One column, two runtime types, through the same `any`-shaped record —
invisible to the type system, and to every test that never ran on a live
dialect.

The #13973 census measured what that cost. 44 packages call a read door; 43 of
them had only ever seen the text side (the one CI job with a live Postgres and
MySQL runs `driver-sql` alone). Eight consumers were wrong on the production
default driver — #13382 in production (the OCC seam compared `String(v)` on
both sides and refused every guarded save), #13993–#13999 by reading (an
idempotency window that never expires; a migration that persisted
`Date.toString()`; a timeline sorted by weekday name; a `z.string()` field
holding a `Date`) — every one in the direction "expected the text, received a
`Date`", none the reverse. The driver comment stating the `Date` side as
deliberate ("`Field.datetime` depends on it") was checked on the tree and did
not hold: nothing on the read path consumed the `Date`.

### D-F1 — Every read door presents the canonical instant text, on every dialect

For the builtin audit columns (`created_at`, `updated_at`) and every declared
`Field.datetime` column, every record read door of `@objectstack/driver-sql`
listed here presents the value as `YYYY-MM-DDTHH:MM:SS.sssZ` text — on SQLite,
Postgres and MySQL alike, exactly as SQLite always did:

- `find()`, `findOne()`, and the rows `create()`, `update()`, `upsert()`,
  `bulkCreate()` and `bulkUpdate()` return (all through `formatOutput`, whose two
  gates are now unconditional and whose audit-column arm folds a `Date`);
- `aggregate()` for `min` / `max` over such a column and for a raw temporal
  group key, and `distinct()` over such a column (`presentReadValue`, whose
  `datetime` arm is now unconditional, and `readPresentationKind`, which now
  routes the two audit columns to the same `presentAuditTimestampOutput`
  `formatOutput` applies — one presenter per column class, shared by every
  door, so a value `find()` passes through as a number — ADR-0074 §3's epoch
  INTEGER, or an author-declared non-temporal `created_at` — is that same
  number here, never ISO text at this door alone).

None of these doors hands out a JS `Date` for these columns, save the one
shape D-F3 names: an Invalid `Date`, which has no canonical text and passes
through unchanged. ~~`findWithWindowFunctions` is not one of these doors (see
Consequences; #16609).~~ — **corrected 2026-09-08 (#16609 / PR #16716): it is
one of them now, for these two column classes.** It routes each row through the
same `formatOutput` pass `find()` runs, minus the window ALIAS columns: a
computed alias wins the key and its value stays raw (`select *` plus an
`... as ok` window projection yields two `ok` columns and the row object keeps
the LAST), so no declared field's presentation rule is ever applied to a
computed value. That pass moves more than this addendum rules — the
`external.columnMap` row-KEY rename, `Field.object`/JSON, numeric strings,
`Field.boolean`, `Field.date` and `Field.time` — and D-F1 governs, at that door
exactly as at the doors listed above, ONLY the two instant classes named here;
the rest of that pass is #16609's contract, pinned by
`sql-driver-window-function-output.test.ts` (door-to-door agreement with
`find()` on SQLite; the Postgres and MySQL cells under `Temporal Conformance
(live PG + MySQL)`). Declared = enforced:
`sql-driver-13973-canonical-iso-read-door.test.ts` asserts it per cell of the
D-A3 driver axis for every door listed — `bulkCreate()` over the rows a
dialect's bulk insert returns (MySQL, with no `RETURNING`, returns none, and
that cell reads the batch back through `find()` instead) — the SQLite cell
everywhere, the Postgres and MySQL cells under `Temporal Conformance (live PG
+ MySQL)`, with the three-way zone skew guard so a `Z` that only survived
because every clock agreed cannot pass — and
`sql-driver-13567-audit-stamp-materialisation.test.ts` re-pins the audit
column at the OCC seam's door. The same file's §D pins, on SQLite, that
`aggregate()` / `distinct()` present the audit columns through the presenter
`find()` uses, on the two shapes where a different one would show (an
author-declared non-temporal `created_at`; a raw-written epoch INTEGER) —
SQLite because its type affinity is what lets a number sit in that column at
all; the `timestamptz` / `DATETIME(3)` the DDL types it as elsewhere cannot.

Why text rather than "everything a `Date`" (the maintainer asked exactly this:
「为什么不能都用日期类型」): every platform with a metadata layer decides the
in-process type from the declared field type at its own read boundary, and
ObjectStack had already declared that type — D-B1's text — everywhere but this
one door. A `Date` is not a value type (`===` compares identity, a `Map` key is
by reference, it is mutable); `Invalid Date` is a `Date` whose `toISOString()`
throws; its local-zone methods answer differently on every host; JSON cannot
carry it; and it holds less precision than `timestamptz`. The canonical text
makes `String(v)`, `===`, a template, a sort and a `Map` key correct by
construction, which is what an author — human or AI — reaches for first. A
`Date` belongs at exactly two places: the client parser (D-F2) and the moment
arithmetic happens (`new Date(text).getTime()`, which every class (a) site in
the census already spells and which accepts both shapes).

### D-F2 — Folded at the driver's read boundary, not at the client parser

The pg and mysql2 type parsers are not touched. A `Date` stays the client-level
materialisation — a raw knex read of the same row still hands one back, and a
host's own `pg` clients keep the stock behaviour — and the driver canonicalises
in `formatOutput` / `presentReadValue`. This is the narrow form of B1: the
`date` parser installed by `withPostgresCalendarDayAsText` stays the one place
a clock is chosen, the instant types keep their stock parser, and nothing
outside the driver's own read doors moves. §C of
`sql-driver-13973-canonical-iso-read-door.test.ts` measures this on every live
cell: the raw read is a `Date`, the read door is text, and the two name the
same instant.

### D-F3 — The one shape the fold cannot canonicalise passes through

An Invalid `Date` — a `Date` whose time value is `NaN`, which #14078 measured
both live dialects to produce from rows already on disk (a MySQL zero
`DATETIME`; any Postgres year in 275760..294276) — has no canonical text. The
fold is total in the sense #14078 ruled for the shared consumer spelling: it
never throws, and it hands the client's Invalid `Date` through unchanged. It is
neither nulled (a stored value silently erased) nor spelled as the text
`Invalid Date` (a wire change: `JSON.stringify` already serialises the shape as
`null`); it leaves as the one `Date` the consumer-side guards #14078 landed
already absorb. `sql-driver-14078-invalid-date-materialisation.test.ts` pins
both halves: the control instant leaves as text, the Invalid `Date` leaves as
itself.

### Consequences

- **Consumer-visible, Postgres and MySQL only** (changeset `minor` for
  `@objectstack/driver-sql`): in-process consumers receive a `string` where
  they received a `Date`. The wire is unchanged — `JSON.stringify` already
  serialised the `Date` as the same ISO text. A consumer that called a `Date`
  method directly on such a field fails loudly with a `TypeError`; the census
  for this addendum (its expressions are recorded on #13973's landing PR)
  found none in non-test sources. A consumer that compared, sorted, keyed or
  formatted the value as text is now correct on every dialect.
- The per-site canonicalisations landed for #13993–#13999 and the five total
  `Date` arms #14078 landed become no-ops on driver rows. They stay correct and
  are not removed here; retiring them is separate, deliberate work.
- ADR-0074's read repair is no longer SQLite-only in effect: its string arm is
  unchanged and now runs on every dialect (a no-op on canonical text), and a
  `Date` arm sits beside it.
- D-A3's matrix gains the read-shape cell. `Temporal Conformance (live PG +
  MySQL)` is the job that proves it; its package set is not widened.
- ~~Not covered: `findWithWindowFunctions`, which applies no read presentation of
  any kind today (booleans, dates and JSON included) — a pre-existing gap of its
  own, recorded rather than folded in.~~ — **corrected 2026-09-08 (#16609 / PR
  #16716): that gap was a card of its own and it landed.** The door now runs
  each row through the same `formatOutput` pass `find()` runs, so it presents
  the two instant classes D-F1 rules exactly as the doors listed above do — and
  also the classes D-F1 does NOT rule (the `external.columnMap` row-KEY rename,
  `Field.object`/JSON, numeric strings, `Field.boolean`, `Field.date`,
  `Field.time`), which are #16609's contract rather than this ADR's. Carved out
  at that door: the window ALIAS columns — a computed alias wins the key and its
  value stays raw.

### Options not taken

- **B1-full** — text at the pg parser. Same effect, one more decision reversed
  (the parser is scoped per pool and would then differ from a host's own `pg`
  clients), marginally better precision. Not taken: the driver's read boundary
  is the layer that owns the declared type.
- **B2** — a union return type the consumer must narrow. Moot once the read
  type is `string`; it only made sense if both shapes were kept.
- **B3** — accept the divergence and add a shared `Date` fixture. It accepts a
  divergence this ADR had already declared away and leaves 43 packages
  untested against the shape. Its fixture folds into the conformance cells
  above.
