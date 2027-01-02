// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { Command, Flags } from '@oclif/core';
import chalk from 'chalk';
import {
  printHeader,
  printSuccess,
  printWarning,
  printError,
  printInfo,
  printStep,
  createTimer,
  emitJson,
  errorCodeFields,
} from '../../utils/format.js';
import {
  bootSchemaStack,
  addRefusedTableLimits,
  collectDriftApplyLimits,
  describeDatabaseSource,
  describeTelemetryDatabase,
  distinctDatabaseDrivers,
  renderPlan,
  renderPendingSchemaWork,
  selfCreatedTables,
  summarize,
  summarizePendingSchemaWork,
  SKIPPED_SCHEMA_SYNC_NOTE,
  reportedDatabase,
} from '../../utils/schema-migrate.js';
import { exitOneShotCommand } from '../../utils/one-shot-exit.js';
import {
  refuseWhenHostConfigUnloadable,
  type SchemaMigrationComposition,
} from '../../utils/schema-migration-plugins.js';
import { keepInstalledAppColumns, printKeptInstalledColumns } from '../../utils/installed-app-columns.js';
import {
  incompleteAnswer,
  installedPackagesOf,
  limitDestructiveWhileUnread,
  printInstalledPackages,
} from '../../utils/installed-packages-reading.js';
import {
  describeUnreadSavedChanges,
  incompleteSavedChanges,
  limitDestructiveWhileChangesUnread,
  savedChangesOf,
  withoutDropCommand,
} from '../../utils/saved-changes-reading.js';
import { keepUnservedFields, printKeptSavedFields } from '../../utils/saved-field-columns.js';
import { nameRetiredKeys } from '../../utils/superseded-unique-keys.js';
import { probeMigrationTarget } from '../../utils/migrate-occupancy-gate.js';
import {
  collectUnmanagedTables,
  renderUnmanagedTables,
  type UnmanagedTablesReport,
} from '../../utils/unmanaged-tables.js';
import {
  collectNullableTenantColumns,
  renderNullableTenantColumns,
  type NullableTenantColumnsReport,
} from '../../utils/nullable-tenant-columns.js';
import {
  collectUndeclaredUniqueIndexes,
  renderUndeclaredUniqueIndexes,
  undeclaredUniqueIndexCount,
  type UndeclaredUniqueIndexesReport,
} from '../../utils/undeclared-unique-indexes.js';
import {
  collectSchemaSyncIndexes,
  describeUnsettledIndexes,
  renderSchemaSyncIndexes,
  schemaSyncIndexesAreWork,
  type SchemaSyncIndexStep,
} from '../../utils/schema-sync-indexes.js';
import { describeOccupancy, JOURNAL_MODE_SWITCH_NOTE } from '../../utils/sqlite-occupancy.js';
import { describeDriverSqliteFile } from '../../utils/connection-display.js';
import {
  DropGateReads,
  describeDriftEntries,
  describeHeldDrops,
  readHeldDrops,
} from '../../utils/apply-drop-gates.js';
import {
  resolveTenancyPosture,
  collectGlobalUniques,
  describeGlobalUniqueFinding,
  postureGatesGlobalUniques,
  GLOBAL_UNIQUE_ISOLATED_PRESCRIPTION,
} from '@objectstack/types';

/**
 * `os migrate plan` — dry-run diff of metadata vs the physical database,
 * categorised safe / needs-confirm / destructive (issue #2186). Never mutates
 * the schema.
 *
 * "Never mutates" is enforced rather than merely documented since #3917: the
 * stack boots with schema DDL deferred and the artifact seed suppressed, so the
 * boot-time create-table / add-column sync that used to run before this command
 * printed a single line is now REPORTED as pending work instead of performed.
 * A database another process is using is reported too — as a warning, not a
 * refusal, since a plan writes no row either way.
 *
 * Since #6743 the dry run also stops short of CREATING the database. The
 * deferral #3917 introduced covered the DDL and the seed but not the open
 * itself, so a `plan` in a never-started project still left a 0-table
 * `.objectstack/data/objectstack.db` behind — a write side effect from a
 * read-only command, and one that made "this project has no database yet"
 * unobservable to whatever ran next. A missing sqlite target is now opened as
 * an empty in-memory database: the plan is unchanged (an empty database is an
 * empty database, and "every table needs creating" is the true answer for a
 * fresh project), and nothing is written to disk.
 *
 * [#23848] A primary whose transport cannot hold DDL back (the Turso REMOTE
 * transport) used to refuse the plan at its boot. It now boots with schema sync
 * skipped: still nothing written, the drift half read from the database, and
 * the additive half reported as not examined in both faces.
 *
 * [#23925] Nor does the plan offer a remedy that database does not have. The
 * driver that reported each entry declares what its apply door cannot perform
 * (`SchemaStack.driftApplyLimit`); such an entry is listed with its finding and
 * that limit instead of `--allow-destructive`, and the footer offers
 * `--allow-destructive` only for a destructive entry the database can apply.
 * Read from the declaration, never from the dialect or the transport name. A
 * driver that declares nothing (every database but a Turso REMOTE one) gets
 * the plan it always got, byte for byte. The `--json` document is the report
 * and is unchanged.
 *
 * [#24925, ADR-0131 D10 item 5] Nor a remedy the apply refuses. On a database
 * the organization-ownership ceremony has not verified (a 17.x one before the
 * ceremony), `os migrate apply --allow-destructive` refuses every run that
 * would drop an `organization_id` column, the whole run, and no flag stands
 * that down (`utils/organization-ownership-drop-gate.ts`). Each such drop is
 * listed and counted as drift with the ceremony as its remedy, and the footer
 * offers `--allow-destructive` for nothing while one is listed: it names the
 * ceremony's two commands instead. Which drops are held, and whether the
 * ceremony verified, are read through the two functions `apply` asks, never a
 * second list. A verified database, or one with no such drop, gets the plan it
 * always got, byte for byte; the `--json` document is unchanged.
 *
 * [#24958] The same holds for every drop `apply` refuses, not only the
 * ceremony's: `sys_account.issuer` while its retirement pre-flight does not
 * pass, and `sys_comment.reactions` while no verified run of
 * `os migrate comment-reactions --apply` is recorded. Each gate's predicate
 * and read live in `utils/apply-drop-gates.ts`, which `apply` asks too; a held
 * drop names what it waits for, and the footer names each gate's command.
 *
 * [ADR-0131 D1; ruling record 6328195425, letter A] Every tenant column the
 * database still holds nullable is listed in its own advisory section, with
 * `os migrate organization-ownership` as the remedy: a database the published
 * 18.0.0 created is certified with them nullable, and the ceremony that
 * tightens them is voluntary there. Each column says whether the ceremony
 * tightens it or leaves it, and why. It is not drift: it proposes no op, adds
 * nothing to the change count, and changes no exit code; under `--json` it is
 * the separate `nullableTenantColumns` field (`utils/nullable-tenant-columns.ts`).
 *
 * [#32460] Nor is the plan silent about an index `apply` builds beside its DDL,
 * when its flush announces the schema-sync pass: the package-less guards of the
 * permission-set grant and the connector connection, since #42938 the keys of
 * `sys_setting`, `sys_notification_preference` and `sys_metadata_activation`, and
 * since #44073 the guard of `sys_user_position`.
 * They are listed in their own section, after the held-back work and before the
 * drift (the order `apply` performs them in), and under `--json` as
 * `schemaSyncIndexes`. An index that already stands is no step, because `apply`
 * leaves it as it is. The last four are work of their own, so a plan with
 * nothing else to apply still lists one that is missing or refused; the two
 * guards it then does not (`utils/schema-sync-indexes.ts` says why).
 *
 * [#43090] Nor about a UNIQUE index no metadata declares, left by a declaration
 * that is gone or made by an operator: it refuses rows either way. Each is listed
 * in its own section with the statement a person may run, and under `--json` as
 * `undeclaredUniqueIndexes`. It is not drift (`utils/undeclared-unique-indexes.ts`
 * says why): the change count and the exit code do not move, but a plan with
 * nothing else to say does not call the schema "in sync" while one is listed.
 */
export default class MigratePlan extends Command {
  static override description =
    'Show how the physical database has drifted from metadata (dry run; no changes applied)';

  static override examples = [
    '$ os migrate plan',
    '$ os migrate plan --json',
    '$ os migrate plan --database-url postgres://localhost/app',
  ];

  static override flags = {
    'database-url': Flags.string({
      description: 'Database URL to inspect (defaults to $OS_DATABASE_URL / the project DB)',
      env: 'OS_DATABASE_URL',
    }),
    json: Flags.boolean({ description: 'Output as JSON' }),
  };

  /**
   * #13027 — the process must end when the plan does.
   *
   * The body is {@link plan}; this wrapper exists so every one of its early
   * `return`s funnels through one deliberate exit. A composed host stack can
   * leave the event loop alive — its `start()` was suppressed, so anything it
   * armed during `init()` has no release path — and this command has measurably
   * outlived its own "Graceful shutdown complete" by 78 minutes.
   *
   * ⛔ The FAILURE paths are deliberately NOT routed here: `this.exit(n)` throws
   * an `ExitError` that oclif's `handle()` turns into a `process.exit` of its
   * own, so they already terminate — and catching them here to exit "tidily"
   * would swallow the report with them.
   */
  async run(): Promise<void> {
    await this.plan();
    // [#12953] A host config that EXISTS but could not be loaded means the plan
    // above covered a fraction of this deployment — UNMEASURED, not "in sync" —
    // and the maintainer ruled that green exit out (2026-08-29, verbatim
    // 「同意」). Applied HERE, after `plan()`, deliberately: every one of its
    // early returns (no SQL driver, in sync, the rendered plan) has already
    // written its report by now, and the report — the human plan, or the JSON
    // document whose `composition.hostConfigLoaded` the ruling kept as the
    // consumer's discriminator — must survive the refusal, not be replaced by
    // it. `this.composition` is `null` on the boot-failure path, which already
    // exits non-zero through oclif.
    if (this.composition) refuseWhenHostConfigUnloadable(this.composition);
    await exitOneShotCommand(typeof process.exitCode === 'number' ? process.exitCode : 0);
  }

  /**
   * What {@link plan} composed, read by {@link run} after it returns (#12953).
   * `null` until the stack has booted, and on every path where it never did.
   */
  private composition: SchemaMigrationComposition | null = null;

  private async plan(): Promise<void> {
    const { flags } = await this.parse(MigratePlan);
    const timer = createTimer();

    if (!flags.json) {
      printHeader('Migrate · plan');
      printStep('Booting schema stack…');
    }

    // Probed before boot so the answer is about somebody else's connections,
    // not our own pool.
    const occupancy = await probeMigrationTarget(flags['database-url']);
    if (occupancy.status === 'busy' && !flags.json) {
      printWarning(`${describeOccupancy(occupancy)} The plan below is still accurate — it writes no row or table — but "os migrate apply" will refuse until it is free (or you pass --force). ${JOURNAL_MODE_SWITCH_NOTE}`);
    }

    let stack;
    try {
      stack = await bootSchemaStack({
        jsonOutput: flags.json,
        databaseUrl: flags['database-url'],
        // Composes the config itself, says when it does not load, and lists the tables an empty database lacks.
        unbuiltProject: 'caller-asks',
        deferSchemaDdl: true,
        // [#23848] …and where the primary's transport cannot defer DDL (the
        // Turso REMOTE transport), boot with schema sync skipped instead of
        // refusing: the drift half of the plan still reads the database, and
        // the additive half is reported as NOT examined (`schemaSync`), never
        // as "nothing to create". `os migrate apply` passes the same posture,
        // so the plan an operator reads is the one that apply confirms.
        deferredDdlUnsupported: 'skip-schema-sync',
        // A plan writes no row — so it must not bring a database file into
        // existence either (#6743). On a never-started project the target is
        // opened as an empty in-memory database: the plan below is unchanged
        // (an empty database is an empty database), and no file, `-wal` or
        // `-shm` is left behind. `os migrate apply` deliberately does NOT set
        // this — it flushes the deferred DDL after confirmation and needs a
        // real file to flush into.
        readOnlyProbe: true,
        // #12938 — diff the object set this deployment actually serves. Without
        // it the plan covers the five-table data stack alone: on a control plane
        // carrying ~80 `sys_*` tables that printed "in sync" while the driver's
        // own boot detector reported ten findings on the same database, and the
        // command those findings name is this one.
        composeHostStack: true,
        // [#22506] …and what `os serve` mounts AROUND the stack — the auth
        // family behind its auth gate, the provider of every capability it
        // resolves — or an app declaring `requires: ['auth']` plans without
        // `sys_account`, and its retired `issuer` column is never a drop.
        composeServedPlatform: true,
        // [#24120] …and the datasources the deployment declares, connected as
        // `os serve` connects them: a `datasourceMapping` rule's objects are
        // planned in the datasource it routes them to, the declared default's
        // included. `os migrate apply` passes the same.
        composeDeclaredDatasources: true,
        // [#44990] …and the packages INSTALLED on the deployment, whose fields
        // on another app's table read as orphaned without them.
        composeInstalledPackages: true,
      });
    } catch (error: any) {
      if (flags.json) { await emitJson({ error: error.message, ...errorCodeFields(error) }, 0, { compact: true }); this.exit(1); }
      printError(error.message || String(error));
      this.exit(1);
      return;
    }
    this.composition = stack.composition;

    try {
      if (!stack.driver) {
        if (flags.json) { await emitJson({ error: 'no_sql_driver', changes: [] }, 0, { compact: true }); return; }
        printWarning('Schema migration is only supported on SQL drivers (SQLite / Postgres). No SQL driver is active.');
        return;
      }

      // [#47139] The database this plan is about: the primary, or the declared
      // default the objects are in when the primary is only the fallback file.
      const reported = reportedDatabase(stack);

      // [#22579] Every datasource this plan covers — the primary, and the
      // `telemetry` sibling the serving boot keeps lifecycle-classed objects in.
      // [#44990] Less the columns of installed apps (`installed-app-columns.ts`),
      // which `apply` keeps: listed on their own, never as a proposed change.
      const { drift: notInstalled, kept } = keepInstalledAppColumns(stack, await stack.detectManagedDrift());
      const pending = stack.pendingSchemaWork;
      // [#47834] …and what people saved in Studio, where a field added there is declared.
      const savedChanges = savedChangesOf(stack.kernel);
      const { drift, kept: keptSaved } = keepUnservedFields(savedChanges, notInstalled);

      // [#13204] What EXISTS that nothing declares. Deliberately computed
      // BEFORE the "in sync" early return below: a stranded table is exactly
      // the finding a drift-free plan is otherwise structurally blind to, and
      // retiring an object is how one gets there.
      //
      // ⛔ Informational only. It proposes no drop and reaches no DDL path —
      // dropping an existing physical table is destructive and hard to
      // reverse, so that decision stays with a human.
      //
      // ⛔ And it is NOT `composition.coverage`: coverage says what this plan
      // EXAMINED of what the deployment declares, this says what exists that
      // no declaration accounts for. Merged, "examined and clean" would be
      // indistinguishable from "never looked at". See `../../utils/unmanaged-tables.ts`.
      const { normalizeRows } = await import('@objectstack/metadata-protocol');
      const unmanagedTables: UnmanagedTablesReport = await collectUnmanagedTables({
        // [#22580] Every database the drift above covers, the sibling included —
        // [#24120] each read once, though a declared default and the primary
        // resolved from it are two connections to one file.
        drivers: distinctDatabaseDrivers(stack.drivers),
        declaredObjects: stack.allObjects(),
        // [#24059] …and the tables the composition declares outside the object
        // set — `sys_packages`, which `os migrate apply` creates.
        nonObjectTables: stack.nonObjectTables,
        composition: stack.composition,
        normalize: normalizeRows,
      });

      // [ADR-0131 D1] The tenant columns still nullable — advisory only, beside
      // the drift and never in it. Computed before the "in sync" return below:
      // an 18.0.0-born database has no drift and every such column.
      const nullableTenantColumns: NullableTenantColumnsReport = await collectNullableTenantColumns({
        databases: distinctDatabaseDrivers(stack.drivers).map((driver) => (
          driver === reported.driver ? { driver } : { driver, database: stack.databaseOf(driver) ?? 'a planned database' }
        )),
        tenantDrivers: stack.drivers,
        mirrored: stack.composition.servedBoot.mirrored,
        normalize: normalizeRows,
      });

      // [#43090] The UNIQUE indexes nothing declares. Beside the drift and never
      // in it, and computed before the "in sync" return below for the same
      // reason: a leftover one is what a drift-free plan is otherwise blind to.
      const { readUndeclaredUniqueIndexes } = await import('@objectstack/driver-sql');
      const undeclaredUniqueIndexes: UndeclaredUniqueIndexesReport = await collectUndeclaredUniqueIndexes({
        drivers: [...stack.drivers].sort((a, b) => Number(b === reported.driver) - Number(a === reported.driver)),
        databaseOf: (driver) => stack.databaseOf(driver),
        composition: stack.composition,
        read: (driver) => readUndeclaredUniqueIndexes(driver as unknown as Parameters<typeof readUndeclaredUniqueIndexes>[0]),
      });

      // [ADR-0120 D5e, advisory form] Installation-wide uniques on app objects
      // are a decision point under the `isolated` posture — organizations there
      // are separate CUSTOMERS. The HARD gate runs at app install; this covers
      // the two populations it cannot reach (installs predating the gate, and
      // environments whose posture changed after install). Never fatal: a plan
      // writes no row or table, and this reports a metadata decision, not drift.
      const uniqueScopeAdvisory = postureGatesGlobalUniques(resolveTenancyPosture())
        ? collectGlobalUniques(stack.allObjects())
        : [];

      // [#23848] The boot skipped schema sync (a transport that cannot defer
      // DDL): `pending` below was not examined, so it cannot read as "none".
      const schemaSyncSkipped = stack.schemaSync === 'skipped';

      // The stack's `objectql` service, asked at most once and only by a read
      // that needs it: the drop gates below, and the runtime-owned indexes.
      const kernel = stack.kernel as { getService?: (n: string) => unknown };
      let engine: { value: unknown } | undefined;
      const objectql = (): unknown => (engine ??= { value: kernel.getService?.call(kernel, 'objectql') }).value;

      // [#32460] The runtime-owned indexes `apply` builds once its DDL is done.
      // Read only, through the builds' own statements; `[]` when each already
      // stands or its table is not there.
      const schemaSyncIndexes: SchemaSyncIndexStep[] = await nameRetiredKeys(await collectSchemaSyncIndexes({
        schemaSync: stack.schemaSync,
        applyPerformsWork: drift.length > 0 || pending.length > 0,
        pending,
        engine: objectql,
      }), objectql);

      if (flags.json) {
        await emitJson({
          database: reported.database,
          // [#22581] Who named it — `--database-url`, this process's
          // environment, a `.env*` file, the config's datasource, or nobody.
          databaseSource: reported.source,
          // [#22579] The sibling lifecycle-classed objects were planned
          // against — present only when the serving boot keeps one, so a
          // document without it planned every object against `database`.
          ...(stack.telemetryDatabase !== null ? { telemetryDatabase: stack.telemetryDatabase } : {}),
          // [#23848] Present only when the boot skipped schema sync: then
          // `pending: []` means NOT EXAMINED, and a consumer must not read it
          // as "every declared table and column exists".
          ...(schemaSyncSkipped ? { schemaSync: 'skipped' as const } : {}),
          managedTables: stack.managedTableCount,
          // [#44990] The installed packages this plan was read with, and the ones it
          // could not read (`notRead`): the plan is incomplete while there is one.
          // `null` where no install record was looked at, which is not "none".
          installedPackages: installedPackagesOf(stack.composition),
          // [#47834] Whether every object and object extension saved in Studio was read, and
          // the rows that were not (`notRead`). While `state` is not `read`, a column in
          // `changes` can be one of theirs, and `apply` refuses each destructive change.
          savedChanges,
          // [#47834] Kept as `keptInstalledColumns` are, for a field that only a saved record not in effect declares.
          keptSavedFields: keptSaved,
          total: drift.length,
          changes: drift,
          // [#44990] Never in `changes` and never counted in `total`: no run of
          // `os migrate apply` drops them. Always present once a SQL driver was found.
          keptInstalledColumns: kept,
          pending,
          // [#32460] What `apply` builds beside the DDL it performs, after
          // `pending` and before `changes`. Always present once a SQL driver
          // was found; never counted in `total`. Each entry's `status` is
          // `build`, `blocked` (the build is refused by colliding rows) or
          // `unreadable` (whether it stands could not be read).
          schemaSyncIndexes,
          // [#13204] Always present once a SQL driver was found, including
          // when the sweep found nothing (`tables: []`) and when it could not
          // run (`status: 'unreadable'`). A consumer must be able to tell
          // "swept, everything is declared" from "never swept" — omitting the
          // key on the clean case would make those two byte-identical, which
          // is the blind spot this section exists to remove.
          unmanagedTables,
          // [ADR-0131 D1] Advisory, not drift: never counted in `total` and
          // never in `changes`. Present whenever a SQL driver was found, so
          // `columns: []` (read, none nullable) is not `unreadable`.
          nullableTenantColumns,
          // [#43090] Not drift either: never counted in `total` and never in
          // `changes`. `indexes: []` (read, none) is not `unreadable`.
          undeclaredUniqueIndexes,
          ...(uniqueScopeAdvisory.length > 0
            ? {
                uniqueScopeAdvisory: {
                  posture: resolveTenancyPosture(),
                  adr: 'ADR-0120 D5e',
                  findings: uniqueScopeAdvisory.map((f) => ({
                    id: f.id,
                    object: f.object,
                    kind: f.kind,
                    ...(f.name ? { name: f.name } : {}),
                    columns: f.columns,
                    spelling: f.spelling,
                  })),
                },
              }
            : {}),
          // [#12938] What the diffed object set was composed from — present
          // only when there WAS a deployment to compose, so a project with
          // neither a config nor a compiled artifact emits the same document it
          // always did. A consumer asserting coverage needs `hostConfigLoaded`
          // and not just `managedTables`: a config that fails to load also
          // raises the count (the platform floor still lands), and a count alone
          // cannot tell that apart from a deployment that is genuinely small.
          ...(stack.composition.notes.length > 0
            ? {
                composition: {
                  hostConfig: stack.composition.hostConfigPath,
                  hostConfigLoaded: stack.composition.hostConfigLoaded,
                  // [#13028] The plan's own boundary, so a consumer gate can
                  // refuse a PARTIAL plan instead of reading `managedTables`
                  // as coverage. `unexaminedObjects > 0` is the discriminator;
                  // `reasons` says which kind of partial it is.
                  ...(stack.composition.coverage ? { coverage: stack.composition.coverage } : {}),
                  notes: stack.composition.notes,
                },
              }
            : {}),
          ...(occupancy.status === 'busy'
            ? { occupancy: { status: 'busy', signal: occupancy.signal, detail: occupancy.detail } }
            : {}),
          duration: timer.elapsed(),
        });
        return;
      }

      if (uniqueScopeAdvisory.length > 0) {
        printWarning(
          `${uniqueScopeAdvisory.length} installation-wide unique constraint(s) on app objects, in an ` +
          "'isolated'-posture environment (ADR-0120 D5e):",
        );
        for (const finding of uniqueScopeAdvisory) {
          console.log(chalk.dim(`      • ${describeGlobalUniqueFinding(finding)}`));
        }
        console.log(chalk.dim(`      → ${GLOBAL_UNIQUE_ISOLATED_PRESCRIPTION}`));
        console.log('');
      }

      // [#23899] Two kinds of line below claim that this plan wrote no row or
      // table: the declaration boot's write-guard note (one of the composition
      // notes, when a plugin's write was refused or a raw command forwarded)
      // and the unmanaged-table section's closing line. The read-only boot's
      // connect may still have switched a SQLite file's journal mode
      // (`SqlDriver.applySqliteJournalMode`, its rule for every connect), which
      // rewrites the file header and no row, so on a SQLite file each line that
      // makes the claim is followed by the note naming the switch. A target
      // that is no SQLite file (PostgreSQL, MySQL) has no header to switch. The
      // `--json` document above carries the same lines and no note.
      const journalNote = describeDriverSqliteFile(stack.driver?.config) !== undefined
        ? ` ${JOURNAL_MODE_SWITCH_NOTE}`
        : '';
      const withJournalNote = (line: string): string =>
        (line.includes('no row or table') ? `${line}${journalNote}` : line);

      printInfo(`Database: ${chalk.white(reported.database)} ${chalk.dim(`(${describeDatabaseSource(reported.source)})`)}`);
      if (reported.localDatabaseNote !== null) printInfo(reported.localDatabaseNote);
      if (stack.telemetryDatabase !== null) printInfo(describeTelemetryDatabase(stack.telemetryDatabase));
      if (schemaSyncSkipped) printWarning(SKIPPED_SCHEMA_SYNC_NOTE);
      printInfo(`Examined ${chalk.white(String(stack.managedTableCount))} managed table(s).`);
      // What the object set was composed from (#12938) — never silent about a
      // host config it could not load, and empty (so this block prints nothing)
      // when there was no deployment to compose.
      for (const note of stack.composition.notes.filter((n) => n !== reported.localDatabaseNote)) console.log(chalk.dim(`      ${withJournalNote(note)}`));
      printInstalledPackages(stack.composition, 'Its own tables are not examined, and a column it adds to another app\'s table is kept only where its install record declares it.');
      const unreadChanges = describeUnreadSavedChanges(savedChanges);
      if (unreadChanges !== null) printWarning(unreadChanges);
      console.log('');
      printKeptInstalledColumns(kept);
      printKeptSavedFields(keptSaved);

      // [#13204] Its own block, above the drift verdict and never folded into
      // the "Examined N managed table(s)" line — it is a statement about a
      // DIFFERENT population (what exists) than every other line here (what is
      // declared). Silent when the sweep ran and found nothing; loud when it
      // could not run, because "did not look" must never read as "found none".
      const unmanagedLines = renderUnmanagedTables(unmanagedTables);
      if (unmanagedLines.length > 0) {
        printInfo(unmanagedLines[0]!);
        for (const line of unmanagedLines.slice(1)) console.log(chalk.dim(`      ${withJournalNote(line)}`));
        console.log('');
      }

      // [ADR-0131 D1] Its own block, above the drift verdict: an advisory about
      // what the voluntary ceremony would tighten, never a change this plan or
      // `os migrate apply` makes. Silent when every tenant column is NOT NULL.
      const nullableLines = renderNullableTenantColumns(nullableTenantColumns);
      if (nullableLines.length > 0) {
        printInfo(nullableLines[0]!);
        for (const line of nullableLines.slice(1)) console.log(chalk.dim(`      ${line}`));
        console.log('');
      }

      // [#43090] Its own block too: what refuses rows here that no metadata asks for.
      const undeclaredLines = renderUndeclaredUniqueIndexes(undeclaredUniqueIndexes);
      if (undeclaredLines.length > 0) {
        printInfo(undeclaredLines[0]!);
        for (const line of undeclaredLines.slice(1)) console.log(chalk.dim(`      ${line}`));
        console.log('');
      }

      if (drift.length === 0 && pending.length === 0 && !schemaSyncIndexesAreWork(schemaSyncIndexes)) {
        for (const line of renderSchemaSyncIndexes(schemaSyncIndexes)) console.log(line);
        // [#13028] "In sync" is a claim about the objects this plan EXAMINED.
        // On a composed host that examined a strict subset — a control plane
        // declaring ~80 tables of which 8 reached the diffed driver — printing
        // the unqualified sentence tells an operator the deployment is
        // migrated when most of it was never looked at. Say which it is.
        const partial = (stack.composition.coverage?.unexaminedObjects ?? 0) > 0;
        if (partial) {
          const c = stack.composition.coverage!;
          printWarning(
            `No drift over the ${c.examinedObjects} object(s) this plan examined — but `
            + `${c.unexaminedObjects} of ${c.registeredObjects} declared object(s) were NOT examined (see above). `
            + 'This is a PARTIAL plan: it is not evidence that the deployment is in sync.',
          );
        } else if (schemaSyncSkipped) {
          // [#23848] Drift was read; the additive half was not (see above).
          printWarning(
            'No drift over the tables this database holds — but its additive schema work was NOT examined (see above). '
            + 'This is a PARTIAL plan: it is not evidence that every declared table and column exists.',
          );
        } else {
          // [#42938] A refused or unread index is listed above: not "in sync".
          const unsettled = describeUnsettledIndexes(schemaSyncIndexes);
          const undeclared = undeclaredUniqueIndexCount(undeclaredUniqueIndexes);
          const incomplete = incompleteAnswer(stack.composition, 'Nothing to migrate')
            ?? incompleteSavedChanges(savedChanges, 'Nothing to migrate');
          if (unsettled) printWarning(unsettled);
          else if (incomplete !== null) printWarning(incomplete);
          // [#43090] Every declaration is met, but the database also holds a rule none of them makes.
          else if (undeclared > 0) {
            printWarning(
              `Nothing to migrate, but ${undeclared} UNIQUE index(es) no metadata declares still refuse rows (see above).`,
            );
          } else if (kept.length > 0) {
            printSuccess(`Nothing to migrate. ${kept.length} column(s) of installed apps are kept (see above).`);
          } else if (keptSaved.length > 0) {
            printSuccess(`Nothing to migrate. ${keptSaved.length} column(s) and index(es) of saved fields are kept (see above).`);
          } else printSuccess('Physical schema is in sync with metadata — nothing to migrate.');
        }
        console.log('');
        return;
      }

      // [#23925] What the driver that reported each entry declares its apply
      // door cannot perform: on the Turso REMOTE transport, every column entry
      // but a drop (it runs no SQLite table rebuild). Empty for a driver that
      // declares nothing, and then everything below reads as it always has.
      const limits = collectDriftApplyLimits(stack, drift);
      // [#30636] …and every entry on a table the sync refuses: apply leaves it as it is.
      await addRefusedTableLimits(limits, drift, pending);
      // [#44990] …and every destructive entry while an installed package is unread.
      limitDestructiveWhileUnread(limits, drift, stack.composition);
      // [#47834] …and while a definition saved in Studio is unread.
      limitDestructiveWhileChangesUnread(limits, drift, savedChanges);
      // [#24925, #24958] The drops `os migrate apply` refuses here, each with
      // the gate that refuses it: an `organization_id` drop until the
      // organization-ownership ceremony has verified, and the
      // `sys_account.issuer` / `sys_comment.reactions` drops until their own
      // preconditions hold. Read through the gates' own predicates and reads,
      // never a second list. Empty when nothing is held, and then everything
      // below reads as it always has.
      const held = await readHeldDrops(new DropGateReads(), objectql, drift);

      await renderPendingSchemaWork(pending, selfCreatedTables(stack));
      // [#32460] Between the two, as `apply` performs them: its flush runs the
      // held-back DDL and then builds these; the drift is applied after.
      for (const line of renderSchemaSyncIndexes(schemaSyncIndexes)) console.log(line);
      // Still listed, still counted: it IS drift. Only the remedy changes,
      // from a command that cannot perform it here to the reason it cannot.
      renderPlan(drift, withoutDropCommand(await describeDriftEntries(limits, held), savedChanges));
      if (pending.length > 0) printInfo(await summarizePendingSchemaWork(pending));
      // Only the indexes: "0 change(s)" under a listed step would contradict it.
      if (drift.length > 0 || pending.length > 0) printInfo(summarize(drift));
      if (limits.size === 0 && held.size === 0) {
        console.log(chalk.dim('  Apply with: ') + chalk.white('os migrate apply') +
          chalk.dim(' (add --allow-destructive for drops / tightenings)'));
      } else {
        // `--allow-destructive` only for a destructive entry this database can
        // apply; no apply line at all when it can apply nothing listed here.
        const appliable = drift.filter((d) => !limits.has(d) && !held.has(d));
        const appliableDestructive = appliable.filter((d) => d.category === 'destructive').length;
        // [#24925, #24958] While a gate holds a drop, `apply` refuses every
        // --allow-destructive run, so it is offered for nothing: what `apply`
        // performs now is the rest, and the destructive changes wait.
        const appliableNow = held.size === 0 ? appliable : appliable.filter((d) => d.category !== 'destructive');
        if (appliableNow.length > 0 || pending.length > 0 || schemaSyncIndexesAreWork(schemaSyncIndexes)) {
          console.log(chalk.dim('  Apply with: ') + chalk.white('os migrate apply') + (held.size === 0 && appliableDestructive > 0
            ? chalk.dim(` (add --allow-destructive for the ${appliableDestructive} destructive change(s) it can apply on this database)`)
            : ''));
        }
        for (const line of describeHeldDrops(held, drift, limits)) printWarning(line);
        const limited = [...limits.keys()].filter((d) => !held.has(d)).length;
        if (limited > 0) {
          printWarning(
            `${limited} change(s) above cannot be applied on this database by "os migrate apply" (each says why), `
            + 'so they remain drift after it runs.',
          );
        }
      }
      console.log(chalk.dim(`  ${timer.display()}`));
      console.log('');
    } catch (error: any) {
      if (flags.json) { await emitJson({ error: error.message, ...errorCodeFields(error) }, 0, { compact: true }); this.exit(1); }
      printError(error.message || String(error));
      this.exit(1);
    } finally {
      await stack.shutdown();
    }
  }
}
