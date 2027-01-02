# Upgrade scripts of an app package: design

**Status**: design for objectstack#48137, settled on 2027-01-02: the small version is built, in the three pull requests of part 9. What is marked *Later* is not part of it.
**Readings**: taken on `main` `7196689e1`; paths are under `packages/`. **[ran]** = measured on SQLite with a scratch app, **[read]** = read in code only.

**In short.** A package declares `upgradeScripts`. After an upgrade has committed, a new platform service runs each script once per organization, batch by batch, and keeps one row per package, script and organization. Three things do not exist today: a stored mark that a script is new to a deployment, a lock that holds across servers without Redis, and a way to keep outbound webhooks quiet for these writes. The small version comes first (part 9).

## 1. What an author writes

```ts
// src/upgrades/fill-invoice-owner.upgrade.ts
export const fillInvoiceOwner = defineUpgradeScript({
  name: 'fill_invoice_owner',
  version: '7.3.0',
  description: 'Gives an invoice without an owner the owner of its order, contract or account.',
  objects: ['crm_invoice'],
  capabilities: ['api.read', 'api.write'],
  timeoutMs: 20_000,
  handler: async (ctx) => {
    const LIMIT = 200;
    const ownerless = { owner_id: { $null: true } };
    const invoices = ctx.api.object('crm_invoice');
    const rows = await invoices.find({
      where: ctx.cursor ? { ...ownerless, id: { $gt: ctx.cursor } } : ownerless,
      fields: ['id', 'crm_sales_order', 'crm_contract', 'crm_account'],
      orderBy: [{ field: 'id', order: 'asc' }], limit: LIMIT,
    });
    const ownerOf = async (object, id) =>
      id ? (await ctx.api.object(object).findOne({ where: { id }, fields: ['id', 'owner_id'] }))?.owner_id : null;
    const writes = [];
    for (const row of rows) {
      const owner = (await ownerOf('crm_sales_order', row.crm_sales_order))
        ?? (await ownerOf('crm_contract', row.crm_contract)) ?? (await ownerOf('crm_account', row.crm_account));
      if (owner) writes.push({ where: { id: row.id, ...ownerless }, data: { owner_id: owner } });
    }
    if (writes.length) await invoices.updateEach(writes);
    return { cursor: rows.at(-1)?.id ?? ctx.cursor, done: rows.length < LIMIT, skipped: rows.length - writes.length };
  },
});
// objectstack.config.ts:  defineStack({ upgradeScripts: [fillInvoiceOwner], ... })
```

| Key | Words |
|:--|:--|
| `name` | Required. Unique in the package for ever; half of the record's key. Never reuse or rename it. |
| `version` | Required. The release that brings the script. At most the package's own version (build check). |
| `description` | Required. One sentence an administrator reads before confirming. Translatable. |
| `objects` | Required. The objects the script **writes**. Shown before the upgrade and **enforced**: a write to another object fails the batch. Each is an object the package declares or extends, never a platform object. Reads are not limited. |
| `handler` | The function, lowered by `os build` to `body: { language: 'js', source, capabilities }`. |
| `capabilities` | As on a job, a smaller list (part 4). |
| `timeoutMs`, `memoryMb` | As on a job; both bound **one batch**. |

`ctx.cursor` is `null` in the first batch, then what the last batch returned: JSON, at most 2 KB. The return is `{ cursor, done, skipped? }`. An unchanged cursor with `done: false` is a failure, otherwise the run would never end.

**One change to the card's text:** the script does not return `changed`. The platform counts the rows at the API it hands to the body. It must count there anyway for the dry run, and a count written by the author can be wrong exactly when it matters. A returned `changed` is ignored.

| | Hook body | Job body | Upgrade script |
|:--|:--|:--|:--|
| Shape | `handler` lowered to `body` | same | **same** (`spec/src/system/job.zod.ts`) |
| Started by | a record write | a schedule | the platform, after an upgrade |
| Runs as | caller or system | system, in the organization the job names | system, in an organization the **platform** names |
| Value in / out | the record / the record | none (`runtime/src/sandbox/body-runner.ts:1211`, `input: undefined`) | cursor / cursor, done, skipped |
| Limits | 250 ms CPU | 5 s CPU or `timeoutMs`; 30 s wall or `timeoutMs` if longer; 32 MB | as a job, per batch |

It is a key of the package, not a metadata type: nothing to list, overlay or edit in Studio. An older platform must refuse such a package rather than drop the key in silence, so `os build` raises the package's minimum platform release when the key is present.

## 2. When it runs, and what is known of the version before

| Way | Start of the run | Version before, today | |
|:--|:--|:--|:--|
| Install door, package file | `cloud-connection/src/marketplace-install-local-plugin.ts`: after `syncSchemas()` (`:4794`), expression fill and seed, at `announceHotInstall` (`:4906`); in the background, after the answer | **Known inside the call**: `previousEntry` `:4414`. The dry run answered `installedVersion: 1.0.0` for 1.1.0. The ledger file is then replaced: afterwards only `1.1.0` is stored | [ran] |
| Catalog upgrade (Console, `os package install`) | The same door and lines; only the source of the manifest differs | Same | [read]; no catalog was called |
| `os start` with a newer artifact | On `kernel:bootstrapped` (`core/src/kernel.ts:655`), after the schema gate (`cli/src/utils/artifact-boot-migration.ts`) and sync; does not delay readiness | **Not known.** 1.0.0, stop, 1.1.0 on one database: no table and no file holds either version | [ran] |
| Hosted environment, artifact rebuilt | As `os start`; for a marketplace package the kernel's `rehydrate` (`:2585`) | **Not known** in this repository: the container's disk does not outlive a redeploy, the control plane holds the version | [read] |
| `os dev` | As `os start`: a changed config rebuilds and restarts the server | Not known, and the version normally stays the same | [ran] |
| Unmanaged install | **Never.** A copy follows no upgrade, and 1.1.0 over the copy of 1.0.0 answers `409 RESOURCE_CONFLICT` | – | [ran] |

**A premise of the order to correct:** the unmanaged install is not a way of upgrading. Its key table (`spec/src/kernel/unmanaged-install.ts`) must list `upgradeScripts` as "left out, with a note", not as a refusal.

**The version before is not needed to decide what runs.** A run needs to know whether a script is *new to this deployment*, and the table of runs (part 3) can hold that. When a start first meets a script, it writes one **marker row** for it: empty organization key, state `seen`, `created_at`. The reconcile step is the same for every way above and runs after the schema is in step:
1. *No marker yet, and no table of the package existed before this sync:* a fresh install. Write the marker and a `baseline` row for every organization.
2. *No marker yet, and a table existed:* an upgrade, from whatever version. Write the marker and a `pending` row for every organization. On the first platform release with this feature that means every script the package carries; a script only touches rows that still need it, so this costs time and not data.
3. *Marker there, an organization without a row:* it was created later. `created_at` of the organization after that of the marker: `baseline`, since its rows were made by a version that has the script. Otherwise `pending`. Known limit: one created while the app was downgraded gets `baseline` too.

So **an organization created later gets its baseline without a version table.** One created in the moments between the start and the marker gets a run that finds nothing to do. "Did a table exist" is read before the sync, by asking the driver's `listPhysicalColumns` for each object the package declares: no column means no table. It answers on a remote Turso database too, where `introspectSchema` is refused. **When the read fails, or the driver has none, the answer is `pending`**: a `baseline` written by mistake would leave wrong data unseen for good, while a run too many changes only rows that still need it. `engine.wasDatastoreCreatedFromEmpty()` (`objectql/src/engine.ts:3972`) is the precedent, but speaks for the whole database. Two cases run a script where a baseline was due, both without harm: a first start that dies between sync and marker, and a fresh install of a package that only extends objects of others.

**What a version table adds** (*later*): "was 7.1, is 7.3 since 2 January" for support, and the refusal of a too old version on `os start`. The install door can refuse without it, from `previousEntry`. Name: **`sys_installed_version`**, one row per package (`package_id` unique, `version`, `previous_version`, `since`). `sys_package_version`, `sys_package` and `sys_package_installation` are names of the cloud runtime (`spec/src/system/constants/platform-object-names.ts:192-198`); the new name, and `sys_upgrade_script_run`, are not in that list or in this repository. `package-registry.zod.ts:156,182` declares `previousVersion` and `upgradeHistory`, which nothing writes.

**Order.** Packages in dependency order; in a package by version (`comparePackageVersions`), then declared order. A later script waits for an earlier one of its package, per organization. Another package's script waits only for packages it depends on. A script above the running version is not started.

**Organizations.** One run per organization in every tenancy posture, so a script sees the same thing everywhere. A deployment without an organization runs on the marker row. Rows that name no organization, in a deployment that has some, are in no run: an author who needs them is not served by this design.

**Not through the job service.** `scheduleAppArtifactJobs` (`runtime/src/app-artifact-handlers.ts:1993`) sits behind `resolveScheduledWorkPolicy` (`types/src/env.ts:469`), which is the switch the card wants to be free of. The new runner uses the job's sandbox, not its schedule. A timer looks for due rows only while a row is unfinished, so an idle environment does no extra work.

## 3. The record of runs

New table `sys_upgrade_script_run`, declared **without a tenant column** (`systemFields: { tenant: false }`), unique on `(package_id, script, organization_key)`. `organization_key` is a plain text column: the organization's id, or empty for the marker row of part 2, because a unique index does not hold for `null`. An organization-owned table cannot hold the marker: the platform refuses a system write without an organization there, and with exactly one organization hands it that one (`objectql/src/tenancy/system-write-organization.ts`).
**What this costs:** the platform does not keep the rows of one organization from another's administrator. So the table is not served by the general data API, and the endpoint of pull request 3 has to filter by the caller's organization; only who runs the deployment sees all rows and the markers.

| Column | Use |
|:--|:--|
| `version`, `body_digest` | which release brought it, and which text ran |
| `state` | `seen` (marker), `pending`, `running`, `retrying`, `failed`, `done`, `baseline` |
| `cursor`, `batches`, `changed`, `skipped` | saved after each batch |
| `attempts`, `next_attempt_at`, `error` | part 6 |
| `lease_owner`, `lease_until`, `lease_epoch` | below |
| `started_at`, `finished_at` | shown |

**What I read before proposing a table.**
- *Seeds of #47863* (`sys_seed_landed_key`, with the purge mark row): remembers which seed landed. Its index is not unique and it has **no lock**; two purges can write two marks. Good for seeds, where a second write is a no-op. Not enough here.
- *#48201* (`sys_installed_package`, `sys_package_enablement`): one row per installed package. It leaves a local file database on files, and hosted environments unchanged, on purpose, so its row cannot hold the version for every way in part 2, and a version table would be one of its own.
- *`sys_migration`*: flags of the deployment, no organization, no cursor.
- *`sys_job_run`*: a history of executions. A run here is one long-lived row.

**Two servers.** `ILock` (`spec/src/contracts/cluster-service.ts:166`) is per process with the default memory driver, so it protects nothing without Redis. The schema lock (`objectql/src/schema-migration-lock.ts`) blocks every start while held, which is wrong for a run of an hour. The row itself is the lock:
- *Claim:* `update … where id and state in (pending, running, retrying) and (lease_until is null or lease_until < now)`, setting owner, a later `lease_until` and `lease_epoch + 1`. The server that changed one row has it. The state is in the condition because another server may have finished the row since it was read. In a deployment without an organization the marker itself is the run: its state goes from `seen` to `pending` or `baseline`. **[ran]** two claims at the same time answered `1` and `0`.
- *Cursor:* read from the row **after** the claim, never from the earlier look at it, which may be older than another server's last batch.
- *Save:* each batch saves its cursor `where lease_owner and lease_epoch` are still its own. 0 rows changed: another server took over, so stop.
- *Lease length:* the batch's wall limit plus 60 s, renewed per batch. A dead server's script is taken over after that time.
- A server so slow that its lease ran out can overlap **one** batch with its successor. Its cursor save is refused, and the batch is written to be safe twice. This is the limit of a lease, and I state it as such in part 7.
- `lease_until` is compared with the servers' clocks. The 60 s cover normal drift.

## 4. The sandbox

**Measured (a): a job body started by hand.** **[ran]** The body ran through `QuickJSScriptRunner.run` with the origin of a job, no schedule, no job service, as the system in organization A (`appAuthoredSystemContext('job', { tenantId, skipAutomations: true })`), cursor in `ctx.input`, value back:

| Two organizations, 7 invoices each, 2 with an owner | Result |
|:--|:--|
| Rows a system read sees in A | 7 of 14 |
| Real run, batches of 2 | 3 batches, 5 filled, the 2 kept theirs, **B untouched** |
| Second pass | 0 |
| Hook of the app: with / without `skipAutomations` | 0 / 5 starts |
| `updated_at`, `updated_by` | moved, empty |
| 2,000 rows in batches of 200 (simple body) | 11 batches, 2.2 s in all, slowest 0.3 s |

So the runner needs no new sandbox, only a caller that passes a value in and takes one out.

- **One batch:** CPU 5 s by default or `timeoutMs`; wall 30 s, or `timeoutMs` when longer; 32 MB by default, 256 at most; on a worker thread. I add a cap of 5 minutes on `timeoutMs`: a longer batch belongs in two, and the lease follows from it.
- **A long run** is batches until `done`, with a pause between them in which the process serves others. No limit on the whole.
- **Capabilities:** `api.read`, `api.write`, `api.transaction`, `crypto.uuid`, `log`. Refused at build and at install: `email.send` (part 8) and `activity.append` (one line per changed row in every timeline).
- **Refused writes:** who holds a position or permission set, as for a job.
- **The mark of the run:** a new elevation `upgrade_script` beside `hook`, `action`, `job` (`core/src/security/app-automation-elevation.ts:92`), and the actor `svc:upgrade-script:<package>/<name>`, so audit names the script and not "a job".

**Keeping the app quiet: a switch exists, with one gap.** `ExecutionContext.skipAutomations` stops metadata hooks (`objectql/src/engine-hooks-and-functions.ts:441`), record-change flows (`triggers/trigger-record-change`, `record-change-trigger.ts:468`) and agent triggers. Assignment notices are flows of the app, so they stop too. Roll-ups, audit and security hooks are platform code and go on. A roll-up writes the parent under a copy of the script's context, so that write carries the mark below too.
**Outbound webhooks do not stop.** **[read]** `plugins/plugin-webhooks/src/auto-enqueuer.ts` listens to `data.record.*` events, and the engine publishes them whatever the flag says: 50,000 changed rows would mean 50,000 calls to the customer's ERP. So the event gets a mark of its own. The engine sees the elevation `upgrade_script` on the context and sets `upgradeScript: true` on the event (the single and the bulk one), and the webhook plugin passes over such an event. Live lists still refresh.
**Every other caller of `skipAutomations` keeps its webhooks as today:** record imports that leave automations off (`core` `import-runner.ts`, `rest` `data-action-routes.ts`), the seed-owner stamps (`cloud-connection`, `plugin-security`, `organizations`), roll-up and owning-company backfills (`objectql`), and two conversions of `os migrate` (`cli`).

## 5. The dry run (*later*)

The small version lists scripts and objects before the upgrade and counts nothing. This part is the design of the count, for when it is built.

The same body runs in the same sandbox over an API whose reads are real and whose writes are counted and dropped. The cursor moves in memory; nothing is stored, the record included. **[ran]** 3 batches, 5 rows counted, nothing changed, equal to the real run.

- **The count** is the number of *distinct* records a write would have changed. An update or delete by filter counts the rows its filter matches. Each write is checked for declared object and field; a refusal is reported as "this script would fail".
- **When a batch reads what an earlier one wrote:** a script that walks by id and filters on rows still to do counts exactly, because it does not return to a row. One that always reads "the first 200 still to do" never advances in a dry run; the unmoved cursor is reported as "cannot be counted". One that reads rows an earlier batch would have changed may be off. The platform sees this (a read returned a record it has already counted as written) and shows **"about"**.
- **Before the upgrade, the old tables are still in place.** **[ran]** A read of a field the running version does not declare is refused. A script that reads or writes a field or object **new in this version** therefore cannot be counted before the upgrade; the page then shows its description and objects and "cannot be counted before the upgrade". Nor can a second script be exact when it depends on the first. HotCRM's example uses old fields only and is counted.
- **Budget:** 20 s for the whole page. A longer count shows "more than N"; the upgrade is not held.
- **Rejected:** the real run in a transaction that is rolled back. It holds locks on the customer's rows, and remote Turso has no such transaction (ADR-0119).

On `os start` there is no page, so the count comes from `os package upgrade-scripts --dry-run --artifact <file>` beforehand.

## 6. Failure

- **Retry:** a batch that throws, exceeds a limit or does not move its cursor is repeated from the saved cursor, after 10 s, 1 min and 5 min. Then `failed`, with the error, and later scripts of the package wait in that organization. Other organizations go on.
- **No rollback:** the install has answered, the app serves, the version stays.
- **A stop is not a failure:** a row left `running` is taken over when its lease ends and uses no attempt. After 5 takeovers without a new cursor it is `failed`, or a batch that kills the process would kill it for ever.
- **Resume** sets `pending`, attempts 0, the same cursor. A fixed release resumes too: the new text goes on from the old cursor, and the digest is updated.
- **Console** (*later*), installed app page: per script its state, version, description, rows changed and left, last progress, and for a failure the error and **Resume**. An administrator sees the own organization; who runs the deployment sees all. While a script is unfinished, the app's tile says "Updating data". A failure also sends the administrators one notice from the platform.
- **Command line:** `os package upgrade-scripts <package>` lists; `--resume <name>`. *Later:* `--dry-run`, and `--rerun <name>` only under `os dev`, where the version does not move.
- **Log:** one line at start, end and failure, with package, script and organization, and no values of rows.

## 7. "Done when"

| # | Met by |
|:--|:--|
| 1 | Start by the platform, not as scheduled work (2). **This repository proves it for an `isolated` kernel; the Free plan on hosted can only be proved in cloud.** |
| 2 | The example in part 1; the conditional write keeps rows that have an owner (measured in 4) |
| 3 | A settled row is not run again (3) |
| 4 | Order by version (2), as long as 7.3 still carries the script of 7.2 (8.1) |
| 5 | One run per organization with its own `tenantId` (measured in 4). An object that is not owned by an organization is visited once per organization: the same rows, and no change after the first |
| 6 | Cursor per batch, lease takeover, no limit on the whole (3, 4) |
| 7 | Retry, `failed`, resume (6) |
| 8 | **Not met by the small version**, which lists scripts and objects without a count. Later: the counting API (5), and then not in full either: a script that needs a field new in this version cannot be counted before the upgrade, and the page says so. With `os start` there is no confirmation to show it in |
| 9 | `baseline` (2) |
| 10 | Records stay on a downgrade, and on an uninstall that keeps the data. Where an uninstall drops the tables, markers and runs go with them, or an older version installed afresh and then upgraded would be skipped. The downgrade page says that values changed by scripts are not restored |
| 11 | Lease on the row (3), `skipAutomations` (4). **Two limits:** a server stalled beyond its lease can overlap one batch; and webhooks go quiet only through the new mark of part 4, not through `skipAutomations` |

## 8. Settled

The maintainer's answer, word for word: 「先做小版」 ([record](https://github.com/objectstack-ai/objectstack/issues/48137#issuecomment-8300312343), 2027-01-02T05:58Z).
- **Settled by it:** the small version is built; the page and the command line list scripts and objects, no count, no tick, no Resume in the Console (3).
- **Told to the maintainer beside it, no objection:** every plan runs scripts (6); scripts send no webhooks, other writes do (7), and no mail (3).
- **Not put to them one by one; they follow this design:** 1, 2, 4 and 5.

1. **How long a package carries old scripts.** They stay in the package. *Later*, a package may state the oldest version it can be upgraded from, and an older one is refused before anything is written; until then an author does not remove a script. *Why:* a script is a few KB, a missing one leaves wrong data unseen. *The other way* (drop after n releases) makes customers who skip versions upgrade in steps.
2. **A script edited after its release.** A finished script is never run again, whatever its text says now; new work gets a new name. *Why:* a run again on every change would repeat work in every organization for a corrected comment. Refusing the edit belongs to publishing, in cloud, because only it knows what was released. *The other way* is a second run that the author cannot see coming. A **failed** script may be corrected under its name and goes on from its cursor.
3. **Confirmation and mail.** The upgrade page and the command line name the scripts an upgrade brings and the objects they write, and nobody has to tick. A script may not send mail. *Why:* a gate would stop an unattended upgrade on a hosted environment, and a mail sent twice by a repeated batch cannot be taken back. *The cost:* nobody is made to read it, for a change that has no undo.
4. **`updated_at`.** It moves, like any change, and audit names the script. *Why:* exports and syncs that read "changed since" would otherwise miss the new values. *The other way* keeps lists sorted by last change as people left them, but leaves connected systems with old data without a sign.
5. **Reading a column the new version no longer has.** Out of scope; a field stays declared **as long as the package carries a script that names it**, and `os build` refuses otherwise. One release later is not enough: with the script in 7.3 and the field gone in 7.4, a customer going from 7.2 to 7.4 runs the script of 7.3 on a version without the field. Dropping the field and the script together needs the oldest version of point 1, so until then the field stays; a mere rename uses the existing `renamedFrom`. *The other way* is a second kind of script that runs before the upgrade and can block it.
   *The check* needs no earlier release: it compares the fields a script names with the fields **this same package** declares, by parsing the body as the checks of hook and action bodies do (`lint/src/validate-hook-body-writes.ts`, `validate-body-unrunnable-reads.ts`). It counts the columns the platform adds, such as `id` and `owner_id`, as declared. It sees literal object and field names only. It cannot know a computed name, a field of another package's object, or a script the author forgot to write; a missed name fails the run with the field's name, it does not pass in silence. That a script disappeared while the oldest version stayed can only be seen by `os diff` with the earlier release at hand.
6. **The Free plan.** Upgrade scripts run on every plan; they are part of the upgrade and not scheduled work. *Why:* without them a Free customer has the new version with wrong data. *The other way* needs a page telling that customer how to fix the rows by hand, which is today's gap. The cost is computing time, which cloud can slow down but not refuse; the rule is in cloud and I have not read it.
7. **Webhooks** (not on the card). Changes made by a script send no outbound webhooks; every other write keeps them. *Why:* one upgrade could send tens of thousands of calls. *The other way* keeps connected systems exactly in step but can flood them. Whoever syncs by webhook alone has to reload once, and the page says so.

## 9. Pull requests

Sizes are estimates in lines with tests, about 3,000 in all. Each is merged before the next is pushed.

| | Files | Size | Review |
|:--|:--|:--|:--|
| 1. Author key and build. Refused: a name twice, a version above the package's, a capability not allowed, a field the package does not declare. **The install door refuses a package with the key until 2 is on `main`**, and says why | `spec/src/system/upgrade-script.zod.ts`, stack and manifest schema, unmanaged table, `cli` lowering, the field check of 8.5 in `lint`, door, docs | 900 | Contract (author keys) |
| 2. Record, runner, list before the upgrade, quiet webhooks. The list goes into the answer the door's dry run gives already (`answerUpgradeDryRun`) | `runtime/src/upgrade-scripts/*`, `body-runner.ts`, elevation in `core`, `sys_upgrade_script_run` with marker and lease, hooks in door and start, webhook mark in `spec`, `objectql`, `plugin-webhooks`, upgrade page, `os package install` | 1,700 | Contract and security (system writes), with a two-server and a kill test on Postgres |
| 3. List and resume on the command line | an administrator's endpoint, `os package upgrade-scripts` in `cli` | 400 | Contract (endpoint) and security (who may resume) |

### Later

Not built now, most needed first:
1. **The Console gap.** A hosted customer has no command line of the server, so they can neither see nor resume a failed script. State and Resume on the installed app's page close it (about 700 with the count's page).
2. **The count before the upgrade** (part 5), and a tick if it is still wanted; that must then say how an unattended upgrade passes it (800). Until then "Done when" 8 is not met, and of the card's three protections (dry run, confirmation, record of runs) only the record stands whole.
3. **The oldest version a package can be upgraded from** (8.1): a key, its refusal at the door, and `sys_installed_version` (part 2) for the refusal on `os start` (600).

**Left to cloud (own card):** the Free plan's rule; the hosted upgrade page showing the list of scripts from the kernel's upgrade check; keeping a container awake, or waking it, until its scripts are finished; refusing an edited script at publish; a view over all environments. The kernel needs no version from cloud, since its database holds the record.

## 10. Not measured

- Any hosted environment, its rebuild and the Free plan; the upgrade from a real catalog.
- Postgres, MySQL and Turso: the lease was measured on SQLite in one process, not between two servers.
- A kill between two batches, a refused row, and the audit entry (the test harness has no audit table).
- HotCRM's own example as the system: my body has the same form on test objects, with a batch of 200, but without the three lookups per row. Those add up to 600 reads per batch, so `timeoutMs: 20_000` in part 1 is a guess.
- Webhooks during a `skipAutomations` write: read in the code, not run.
