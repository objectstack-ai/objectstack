# SQL performance baseline

A repeatable benchmark of the read paths the SQL-performance epic is about, on a
real SQL database: SQLite (the `better-sqlite3` SqlDriver), PostgreSQL and MySQL. It is
the M0 baseline: it measures, it fixes nothing, and it is not part of the
dogfood test suite (vitest only collects `test/**`).

## Run it

```bash
pnpm --filter '@objectstack/cli...' build      # the closure `os dev` needs; OS_SKIP_DTS=1 is fine
node packages/qa/dogfood/bench/sql-perf/bench.mjs --dialect sqlite --scale 100000
node packages/qa/dogfood/bench/sql-perf/bench.mjs --dialect pg --scale 100000 \
  --pg-url postgres://postgres@127.0.0.1:5432/postgres
node packages/qa/dogfood/bench/sql-perf/bench.mjs --dialect mysql --scale 100000 \
  --mysql-url mysql://root:root@127.0.0.1:3306
```

One run at a time in a checkout: every start compiles `./app` into the same `app/dist/`.

| flag | default | meaning |
|:--|:--|:--|
| `--dialect` | `sqlite` | `sqlite`, `pg` or `mysql` |
| `--scale` | `100000` | line-item rows; parents are `scale/10` opportunities and `scale/100` accounts |
| `--iterations` / `--warmup` | `20` / `3` | timed and untimed requests per scenario |
| `--pg-url` | `$OS_BENCH_PG_URL` | an admin connection; the run drops and recreates `os_sqlperf_<scale>` there |
| `--mysql-url` | `$OS_BENCH_MYSQL_URL` | the same for MySQL 8: an account that may drop and create `os_sqlperf_<scale>` |
| `--work-dir` | `$TMPDIR/os-sql-perf-bench` | the SQLite file, the server logs, `results/` |
| `--only` | all | a comma-separated subset of scenario names |
| `--boot-timeout-ms`, `--request-timeout-ms`, `--seed-timeout-ms` | 240 s (900 s with `--unit-rules`), 120 s, 30 min | every phase has a deadline; an overrun fails the run instead of hanging |
| `--shares` | `0` | R9: seed N `sys_record_share` read grants to the member, on accounts it does not own |
| `--db-latency-ms` | `0` | R8, `pg` only: route the server's database connection through a proxy that adds N ms per round trip |
| `--grants-cache-ttl-ms` | unset | R8: boot the measuring server with `OS_AUTHZ_GRANTS_CACHE_TTL_MS=N` (unset = the shipped default, off) |
| `--sql-log` | off | every statement of one warm request per scenario, the member's included (see below); timings of such a run carry the log's cost |
| `--unit-rules` | off | run the unit-rule leg (see below) in place of the baseline's scenarios |
| `--unit-rows` | off | with `--unit-rules` on MySQL: the leg writes the one grant row for the unit itself, in place of what the product stored |
| `--unit-records` | `1000000` | records of the unit-rule leg; the three members see a thousandth, a hundredth and a tenth of them |
| `--unit-upgrade` | off | run the upgrade leg (see below) over N stored grants in place of the baseline's scenarios |
| `--person-shares` | off | run the person-share leg (see below), with N records shared with one member, in place of the baseline's scenarios |

The run writes `results/<dialect>-<scale>.json` (every sample, plus the SQL text
of each admin scenario) and `results/<dialect>-<scale>.md` (the table). A run
with any of the four legs above suffixes both names (`-shares900`, `-rtt10`,
`-gc60000`, `-sqllog`), so it never overwrites the baseline's files.

## What it does

1. Boots `./app` with `os dev --no-watch` on the chosen database, so schema sync
   creates the tables and indexes exactly as a deployment would.
2. Signs in the dev admin, mints a member through `POST /auth/admin/create-user`,
   and writes one row per object through the API, to learn the system columns
   (organization, owner) the runtime stamps.
3. Stops the server and bulk-loads the tables directly (a million rows through
   the API would take hours), then runs `ANALYZE`.
4. Boots again and times each scenario over HTTP, sequentially, with
   `OS_SERVER_TIMING=true`.

### The data set

`bench_region` (20) <- `bench_account` (scale/100, **private** OWD, lookup region)
<- `bench_opportunity` (scale/10, `controlled_by_parent`, master_detail account)
<- `bench_line_item` (scale, `controlled_by_parent`, master_detail opportunity,
lookup `bench_product` (200)). The member owns every tenth account, so it reads
10% of every level, through the nested controlled-by-parent chain.

### The numbers

- **p50 / p95 ms** — client wall time per request (nearest rank).
- **server p50 ms** — the `total` mark of `Server-Timing`.
- **db ms p50** and **SQL statements** — the `db` mark: the SQL driver counts
  every statement a request runs, identity and permission reads included.
- The admin's SQL text comes from `X-OS-Debug-Timing: json`, which the server
  discloses to an admin only and caps at the 20 slowest statements; the
  member's count is exact, its text is not shown there.
- `--sql-log` gets every statement, for both users: the measuring server runs
  with knex's `DEBUG=knex:query`, and after the warmup the bench sends one more
  request per scenario and keeps the lines the server log gained during it
  (requests run one at a time). Background work that runs during that request
  lands in the same lines; the run prints each scenario whose logged count
  differs from its `Server-Timing` count.

### The legs for R8, R9 and R10

- **R8, per-request identity reads.** `public_list_tiny` reads a public object
  (one page, one count), so every other statement is identity and permission
  work. `--grants-cache-ttl-ms` turns the grants cache on; the run records the
  server's own `[authz-cache]` boot line as the proof. `--db-latency-ms` puts
  an in-process TCP proxy between the server and PostgreSQL that holds every
  chunk half the round trip in each direction; the run measures `select 1`
  directly and through the proxy and records how many chunks it forwarded.
- **R9, sharing read scope.** `--shares N` writes the grants as the sharing
  service stores a manual one, spread over the accounts the member does not
  own. The run checks what the member sees: its account total against owned +
  shared, and the first and the last shared account read by id. Past 5000
  grants those disagree (see the R9 addendum on the epic).
- **R10, roll-up recompute.** Three fixed-size pairs, `bench_roll0..2` (200
  parents, 50 children each), identical but for 0, 1 and 2 `summary` fields on
  the parent. `rollupN_insert_pP` / `rollupN_update_pP` write 50 children through
  `createMany` / `updateMany` over P = 1 or 10 distinct parents;
  `rollupN_insert_one` writes one. Every call writes different values. The
  pair with no summary field is the control: its statement count is what the
  write costs without any recompute.

### The unit-rule leg (`--unit-rules`)

Reading R1 of issue #38414: what a member pays to read a private object that
rule-wide `unit_and_subordinates` sharing rules share with a business unit. It
is a run of its own (`unit-rules.mjs`), with a database of its own
(`os_sqlperf_units`) and one more object in the app.

- **The data.** 1,111 business units on 4 levels, 20,000 people, each in one unit
  of the lowest level, and 1,000,000 `bench_policy` records. Three rules match
  1,000, 10,000 and 100,000 of them, scattered over the table, and each names
  one unit of the lowest level: 20 people, and the leg's own members. A unit one
  level up holds ten times the people, and so ten times the rows wherever a
  grant is stored per person. On PostgreSQL, MySQL 8.0.1 or later and SQLite the
  product stores one row for the unit, whatever its size.
- **The grants are the product's.** The leg loads 100 records the rules match
  and 10 that none does, runs the rules through `POST /sharing/rules/:name/evaluate`,
  and takes the rows that stores as the pattern for every other matching record.
  It then compares those 110 records row for row, all columns but `id` and the
  two timestamps, and a difference fails the run. It reads no meaning into a
  row, so the same command measures a later head that stores another kind.
- **The scenarios**, per member: `unit_list` (first page by creation time, with
  its total, as a list screen asks), `unit_list_nocount`, `unit_count` and
  `unit_record` (one record by id). The variants: a member who is in twenty
  units, and five rules on the object, the two more matching records the member
  does not see. The five rules are a second start, on the same database.
- **What fails the run:** a member that sees more than 5% off the intended
  number of records, read back through the API; an answer other than 200; a
  start that changes the number of grants; a phase past its deadline.

It writes `results/<dialect>-<records>-unitrules.json` and `.md`, with the row
count and size of the grant table, the database's version and the machine. Give
MySQL a buffer pool that holds the data (4 GB at the default size), or the run
times the disk. On PostgreSQL the leg runs `VACUUM` and `CHECKPOINT` after each
load, which needs an admin connection: while the server is still writing the
loaded pages out, reads that touch many grants take about twice as long.

#### The same grants, one row for the unit (`--unit-rows`)

With `--unit-rules --unit-rows` the leg reads the same records on MySQL through
the row ADR-0170 stores: one for each rule and record, which names the unit and
its width. On PostgreSQL, MySQL 8.0.1 or later and SQLite the product stores that
row, and the leg measures it without the flag. With the flag the leg writes the
row itself, from the rows the product stored on the sample. A start could
replace such rows, so the measured server declares no rule, starts on an empty
grant table and is given the rows once it is up. A read never asks for a grant's
rule.

It writes `results/mysql-<records>-unitrules-unitrows.json` and `.md`, and
`-plans.txt`: the statements the server sent for the first page and for the
count, from its general log, each with `EXPLAIN ANALYZE`. That needs an account
that may set global variables. Compare it with a run without the flag, on the
same machine.

### The upgrade leg (`--unit-upgrade N`)

Reading R3 of ADR-0170: what the first start costs that moves N grants an earlier
release stored for each person to one for the unit. Two rules share
`bench_policy` records with one unit of 20 people, half of the grants each: a
declared one, whose pass runs after the server listens, and a stored one, whose
pass runs before. The pattern is again the row the product stores; the leg writes
it for each person, removes the record that the declared rule's pass is done, and
starts the server twice.

For each start it reports the time to `Server is ready` and the time until no
grant names a person. It fails when a member of the unit sees another number of
records at any moment, or when a start leaves another number of grants than one
for each shared record. Compare the first start with a start of the release
before on the same data, which reads every grant of the stored rule each time.

It writes `results/<dialect>-<N>-unitupgrade.json` and `.md`, in a database of its
own (`os_sqlperf_upgrade`).

### The person-share leg (`--person-shares N`)

Issue #45995: what a member pays to list and count an object of which N records
are shared with that member one by one, at 2N records. Two more members hold 10
and 1,000 shares: they are the control. The leg shares one record through the
product's own door and takes the row that stores as the pattern for the others.

On PostgreSQL the answer turns on `work_mem`. While the planner expects the shared
ids to fit in it, each record is looked up in a hash table of them; past that the
whole list of ids is walked for every record, and the count does not come back.
Run it at the default `work_mem` (4 MB) with 500,000: a request past
`--request-timeout-ms` fails the run. The report names the setting, and the leg
never changes it. That the plan hashes is pinned in CI by
`packages/drivers/driver-sql/src/fixed-read-leaf-many-shares-45995.test.ts`.

It writes `results/<dialect>-<N>-personshares.json` and `.md`, in a database of its
own (`os_sqlperf_person`).

### The paged-list total (R12)

Every paged-list scenario (a `GET` with `top=`) runs again as
`<name>_nocount`, the same request with `count=false`. The list door then skips
the `count(*)` it otherwise runs over the full predicate beside the page, so a
pair's difference in time and in statements is what the total costs. The
twin's rows/total cell shows no total: that is the proof the opt-out was
honoured. `--only list_filter_sort,list_filter_sort_nocount` runs one pair.

The machine is shared and the numbers are wall-clock: compare runs on the same
box, read the statement counts as exact and the milliseconds as indicative.

## SQL pairs (`micro.mjs`)

On a database `bench.mjs` has seeded, `micro.mjs` times the statement the engine
runs today beside the one it could run (same flags: `--dialect`, `--scale`,
`--pg-url`, `--work-dir`). Its "today" SQL is hand-copied from the statements
`bench.mjs` captured, so each report carries the commit it was taken at. The
index pairs create a temporary index, drop any left-over copy before the
"before" reading, and print the planner's plan beside the time: a gain that
comes with an unchanged plan is noise, not the index. The default-order pair is
timed twice on the admin page: chained, as the engine emits it today, and with
the vacuous controlled-by-parent chain dropped.

`--only` picks groups: `m0` (I1 to I8, the M0 pairs), `r9` (I9, the share scope:
needs a database `bench.mjs --shares N` seeded) and `r10` (I10, the roll-up
recompute). I9 and I10 compare the answer as well as the time: a faster
statement that answers differently is not a rewrite, and where it differs on
purpose (more than 5000 grants) the row says so.

## Hooks in a savepoint each (`hook-savepoints.mjs`)

What `requireTransaction` on a hook costs the write it rides on, when the hooks
send nothing: one record and a list of 200, with 1 and 5 hooks, with and without
the option, and the statements each sends. An engine over the driver, no server
and no seeded database (`--pg-url`, `--mysql-url`, `--rounds`).

## What a save pays for a business unit field (`unit-field.mjs`)

```bash
node packages/qa/dogfood/bench/sql-perf/unit-field.mjs                                        # SQLite, one save
node packages/qa/dogfood/bench/sql-perf/unit-field.mjs --parts one,lists,batch \
  --db-url postgres://postgres@127.0.0.1:5432/bench                                           # an empty database
```

ADR-0172 D2 has an update that carries a business unit field run in one unit of work, with
the object's lock and one read of the sharing rules, also where no rule names the field. An
update that leaves the field alone pays the read. This leg starts `os dev` on `./unit-field`,
so every write meets the hooks a default stack binds, and times both kinds of update with
none of the three, with the unit, with the lock and with all of them. `--audit` adds the
audit plugin where the stack has none. The header of the script lists the parts.
