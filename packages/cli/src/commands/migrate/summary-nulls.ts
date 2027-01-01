// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { Command, Flags } from '@oclif/core';
import chalk from 'chalk';
import { createInterface } from 'node:readline';
import {
  printHeader,
  printSuccess,
  printWarning,
  printError,
  printInfo,
  printStep,
  createTimer,
  emitJson,
  isExitSignal,
  errorCodeFields,
} from '../../utils/format.js';
import { sealerStoppedFlag } from '../../utils/audit-seal-lock.js';
import { printSealedRows, sealedRowsFail } from '../../utils/blank-sealed-objects.js';
import { bootSchemaStack, type SchemaStack } from '../../utils/schema-migrate.js';
import { printReportedDatabase, reportedDatabase } from '../../utils/declared-default-database.js';
import { OwnBoot, QUIET, runWithSealedObjects, SEALED_ROWS_LEFT } from '../../utils/sealed-object-run.js';
import { describeUnloadableHostConfig } from '../../utils/schema-migration-plugins.js';
import {
  flushBeforeWriting,
  installedPackagesOf,
  printInstalledPackages,
  refuseWithoutAppObjects,
  REWRITE_SKIPPED_SCHEMA_SYNC_NOTE,
  rewritingBoot,
  skippedSchemaSyncField,
  verifiedRunIncomplete,
  withoutCleanAnswer,
} from '../../utils/installed-packages-reading.js';
import { OCCUPANCY_HINT, probeMigrationTarget } from '../../utils/migrate-occupancy-gate.js';
import { describeOccupancy, JOURNAL_MODE_SWITCH_NOTE } from '../../utils/sqlite-occupancy.js';
import { describeDriverSqliteFile } from '../../utils/connection-display.js';
import { buildDataMigrationPlugins } from '../../utils/data-migration-plugins.js';
import { refuseUndeclaredObjects } from '../../utils/migrate-object-scope.js';
// Type-only, so the heavy engine package is still loaded lazily below: this is
// the surface the migration actually needs, which is wider than the `objectql`
// slot contract by exactly one member (`getOwnedSummaryDescriptors`). Naming it
// here keeps the call site checked instead of erasing the lookup to `any`
// (#4168/#4251).
import type { SummaryBackfillEngine } from '@objectstack/objectql';

async function confirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false; // non-interactive → require --yes
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer: string = await new Promise((resolve) => rl.question(question, resolve));
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

/**
 * `os migrate summary-nulls` — the one-off backfill of roll-up `count`/`sum`
 * columns left `NULL` by inserts predating PR #6013 (#6063, the second half of
 * #5749).
 *
 * PR #6013 fixed the producer: a parent created from that release on starts its
 * `count`/`sum` roll-ups at 0. It cannot reach rows that already exist, and the
 * recompute only ever visits a parent when one of its CHILDREN is written — so
 * a database upgraded IN PLACE keeps pre-upgrade parents at `NULL`, and every
 * `= 0` filter, sort, GROUP BY and formula over the column silently drops them.
 * A freshly seeded database has no such rows; this command is for the other
 * kind, and is needed exactly once per deployment.
 *
 * Dry run by default (writes no row at all), `--apply` to backfill. Each
 * `NULL` row is RECOMPUTED — a pre-upgrade parent that has children is `NULL`
 * too and its correct value is the real aggregate, so writing 0 everywhere
 * would swap a missing value for a wrong one. Idempotent: a second run finds
 * nothing left to do.
 *
 * `min`/`max`/`avg` are never touched — undefined on an empty set, so a `null`
 * there is the correct reading of "no child rows", not a defect — UNLESS the
 * operator names one with `--recompute-undefined-on-empty object.field`
 * (#15064). A summary field declared after its parent rows already existed has
 * never been computed by anything (the insert-time seed is create-time, the
 * recompute runs on a child write, and this run skips the function), and the
 * one who just declared it is the one who knows that; named, the column is
 * walked like a `count` and every `NULL` parent is recomputed through the same
 * aggregate the engine writes. A parent with no child rows keeps `NULL` there —
 * the aggregate's own value. Unnamed, nothing about this command changes.
 *
 * The apps installed on the deployment (`os package install`, Setup) are
 * composed as the served boot registers them, and their tables are walked.
 * While one of them could not be read, or the host config could not be
 * loaded, the run goes on over what loads, names what it could not read, and
 * never answers "nothing to backfill" (`verifiedRunIncomplete`); `--json` carries
 * `installedPackages` and `incomplete`. Nothing is refused: this run records
 * no flag, and a rewrite of the rows it reads loses nothing of an unread app.
 *
 * ## No deployment flag, deliberately
 *
 * Its siblings (`files-to-references`, `value-shapes`) record a `sys_migration`
 * flag because that flag is what later OPENS irreversible behaviour on the
 * deployment. Nothing is gated on this run: it repairs values and changes no
 * posture, and its own idempotence is the verification (re-run; a clean report
 * is the evidence). A flag here would be a fact nothing reads.
 */
export default class MigrateSummaryNulls extends Command {
  static override description =
    'Backfill roll-up count/sum summary columns still stored as NULL on parent rows created before the ' +
    'insert-time seed, which now writes 0 for an empty child set. ' +
    'Dry-run by default; --apply recomputes and writes each affected row.';

  static override examples = [
    '$ os migrate summary-nulls',
    '$ os migrate summary-nulls --apply',
    '$ os migrate summary-nulls --apply --yes --json',
    '$ os migrate summary-nulls --object project',
    '$ os migrate summary-nulls --apply --object customer --recompute-undefined-on-empty customer.last_follow_up_at',
  ];

  static override flags = {
    'database-url': Flags.string({
      description: 'Database URL to migrate (defaults to $OS_DATABASE_URL / the project DB)',
      env: 'OS_DATABASE_URL',
    }),
    apply: Flags.boolean({
      description: 'Write the recomputed values (default is a read-only dry run)',
      default: false,
    }),
    yes: Flags.boolean({ char: 'y', description: 'Skip the --apply confirmation prompt', default: false }),
    force: Flags.boolean({
      description: 'Apply even when another process is using the database (SQLite occupancy check)',
      default: false,
    }),
    object: Flags.string({
      description:
        'Restrict to this object (repeatable; default: every object owning a count/sum roll-up). A name the ' +
        'deployment does not declare is refused',
      multiple: true,
    }),
    'recompute-undefined-on-empty': Flags.string({
      description:
        'Also recompute this min/max/avg roll-up, spelled object.field (repeatable) — for a column you KNOW was never ' +
        'computed, e.g. one declared after its parent rows already existed. Every NULL parent is recomputed through ' +
        'the same aggregate the engine writes; a parent with no child rows keeps NULL. A name that is not a roll-up ' +
        'this run walks is refused before any row is read. Without this flag min/max/avg are never touched.',
      multiple: true,
    }),
    'max-records': Flags.integer({
      description: 'Safety bound on parent rows read per object — exceeding it truncates the walk',
    }),
    json: Flags.boolean({ description: 'Output as JSON (implies non-interactive; requires --yes to apply)' }),
    'sealer-stopped': sealerStoppedFlag,
  };

  /** This command's own boot, and the process exit when a sealed object made it load the host. */
  private readonly own = new OwnBoot();

  async run(): Promise<void> {
    await this.migrate();
    await this.own.leave();
  }

  private async migrate(): Promise<void> {
    const { flags } = await this.parse(MigrateSummaryNulls);
    const timer = createTimer();
    const apply = flags.apply;

    if (!flags.json) printHeader('Migrate · summary-nulls');

    // Occupancy gate, like `files-to-references`: an apply run rewrites ROWS,
    // so a second writer on the same SQLite file is a real hazard. Probed
    // before boot (afterwards our own pool is what the probe finds) and before
    // the prompt, so an operator is never asked to confirm a run we refuse.
    const occupancy = await probeMigrationTarget(flags['database-url']);
    if (occupancy.status === 'busy' && apply && !flags.force) {
      if (flags.json) {
        await emitJson({
          error: 'database_busy',
          database: occupancy.filename,
          signal: occupancy.signal,
          detail: occupancy.detail,
          hint: OCCUPANCY_HINT,
        }, 0, { compact: true });
        this.exit(1);
        return;
      }
      printError(describeOccupancy(occupancy));
      printWarning(OCCUPANCY_HINT);
      this.exit(1);
      return;
    }
    if (occupancy.status === 'busy' && !flags.json) {
      printWarning(apply
        ? `--force: ${describeOccupancy(occupancy)} Backfilling anyway — the live process may write rows mid-walk.`
        : `${describeOccupancy(occupancy)} The dry run below writes no row or table, but its counts may shift while that process is running. ${JOURNAL_MODE_SWITCH_NOTE}`);
    }
    if (occupancy.status === 'unknown' && !flags.json) {
      printWarning(`Could not check whether the database is in use — ${occupancy.detail}`);
    }

    if (apply && !flags.yes) {
      if (flags.json || !process.stdin.isTTY) {
        if (flags.json) {
          await emitJson({ error: 'confirmation_required', hint: 'pass --yes' }, 0, { compact: true });
          this.exit(1);
          return;
        }
        printWarning('Apply mode rewrites record data. Re-run with --yes to confirm, or run without --apply to preview.');
        this.exit(1);
        return;
      }
      const named = flags['recompute-undefined-on-empty'] ?? [];
      const ok = await confirm(
        chalk.bold(
          '\nRecompute and write every NULL count/sum roll-up value' +
            (named.length > 0 ? ` — and every NULL in ${named.join(', ')} —` : '') +
            ' on this database? [y/N] ',
        ),
      );
      if (!ok) {
        printInfo('Aborted — no changes made.');
        return;
      }
    }

    if (!flags.json) {
      printStep(apply ? 'Booting data stack (APPLY mode)…' : 'Booting data stack (dry run)…');
    }

    let stack: SchemaStack;
    try {
      // [#21391] The dry run boots READ-ONLY, the boot `os migrate plan`
      // takes: `deferSchemaDdl` holds schema DDL back on every SQL datasource,
      // and `readOnlyProbe` keeps a missing sqlite file from being created.
      // `--apply` holds its DDL back and runs it before it writes: the tables
      // must exist then (`rewritingBoot`). The deployment's composition with
      // the apps installed on it, whose datasources are connected as `os
      // serve` connects them; without a config or a compiled artifact
      // the installed apps are composed alone.
      stack = await this.own.start(async () => flushBeforeWriting(await bootSchemaStack({
        jsonOutput: flags.json,
        databaseUrl: flags['database-url'],
        composeHostStack: true,
        composeInstalledPackages: true,
        composeDeclaredDatasources: true,
        extraPlugins: await buildDataMigrationPlugins(),
        ...rewritingBoot(apply),
      }), apply));
    } catch (error: any) {
      if (flags.json) { await emitJson({ error: error.message, ...errorCodeFields(error) }, 0, { compact: true }); this.exit(1); }
      printError(error.message || String(error));
      this.exit(1);
      return;
    }

    // Before any work: a declared column or table the database lacks can end the walk, so the note is printed first.
    if (!flags.json && stack.schemaSync === 'skipped') printWarning(REWRITE_SKIPPED_SCHEMA_SYNC_NOTE);

    try {
      const engine: SummaryBackfillEngine = stack.kernel.getService('objectql');
      if (typeof engine?.getOwnedSummaryDescriptors !== 'function') {
        throw new Error('No ObjectQL engine on this stack — cannot read the roll-up index.');
      }
      // An empty walk is indistinguishable from a clean one, and "clean" is the
      // answer an operator will act on — so refuse to run when no app metadata
      // is loaded (missing artifact / wrong directory) rather than report a
      // database the walk never looked at.
      const loadedObjects: string[] =
        typeof engine.getConfigs === 'function' ? Object.keys(engine.getConfigs()) : [];
      refuseWithoutAppObjects(stack.composition, loadedObjects, 'walk');
      // [#21644] The walk keeps only the candidates owning a roll-up, so a name
      // this registry does not declare would be dropped without a word and the
      // run would report "nothing to backfill". Refused before any row is read.
      refuseUndeclaredObjects(flags.object, loadedObjects);

      const { backfillSummaryNulls, formatSummaryBackfillReport } = await import('@objectstack/objectql');

      // In JSON mode keep stdout parseable — route warnings to stderr.
      const logger = flags.json
        ? { info: (m: string) => console.error(m), warn: (m: string) => console.error(m) }
        : { info: (m: string) => printInfo(m), warn: (m: string) => printWarning(m) };

      const report = await runWithSealedObjects({
        command: 'os migrate summary-nulls',
        own: this.own,
        candidates: flags.object ?? loadedObjects,
        apply,
        sealerStopped: flags['sealer-stopped'],
        jsonOutput: flags.json,
        databaseUrl: flags['database-url'],
        warn: (line) => logger.warn(line),
        walk: ({ engine, apply, objects, rehearsal }) => backfillSummaryNulls(engine, rehearsal ? QUIET : logger, {
          apply,
          objects: objects ?? flags.object,
          recomputeUndefinedOnEmpty: flags['recompute-undefined-on-empty']
              // Each half is handed the names of its own objects; the rehearsal before it judged them all.
              ?.filter((name) => objects === undefined || objects.includes(name.split('.')[0])),
          maxRecordsPerObject: flags['max-records'],
        }),
      });
      stack = this.own.stack;

      // What the walk could not read: an installed app, or the host config that says which apps there are.
      const incomplete = verifiedRunIncomplete(stack.composition, 'No NULL count/sum roll-up value found',
        describeUnloadableHostConfig(stack.composition));

      if (flags.json) {
        await emitJson({
          database: reportedDatabase(stack).database,
          installedPackages: installedPackagesOf(stack.composition),
          ...skippedSchemaSyncField(stack),
          // Why the walk does not cover the whole deployment, or `null`.
          incomplete: incomplete?.error ?? null,
          apply,
          report,
          duration: timer.elapsed(),
        });
        if (report.failures.length > 0 || sealedRowsFail(report)) this.exit(1);
        return;
      }

      printReportedDatabase(stack);
      printInstalledPackages(stack.composition, 'Its tables were not walked.');
      console.log('');
      // [#23726] A dry run that found NULL roll-ups ends the report with "Dry
      // run — no row or table was written." (its last line). The read-only
      // boot's connect may still have switched a SQLite file's journal mode
      // (`SqlDriver.applySqliteJournalMode`, its rule for every connect), which
      // rewrites the file header and no row, so on a SQLite file that line is
      // followed by the note naming the switch. A target that is no SQLite file
      // (PostgreSQL, MySQL) has no header to switch. The `--json` document
      // carries no sentence and is unchanged.
      const journalNote = !report.applied && report.nullRows > 0
        && describeDriverSqliteFile(stack.driver?.config) !== undefined
        ? ` ${JOURNAL_MODE_SWITCH_NOTE}`
        : '';
      // While the run is incomplete, its closing answer takes the place of the body's clean line.
      console.log(`${withoutCleanAnswer(formatSummaryBackfillReport(report), incomplete).join('\n')}${journalNote}`);
      console.log('');

      printSealedRows(report);
      if (report.failures.length > 0) {
        printError(`${report.failures.length} row(s) could not be recomputed — re-run to finish them.`);
      } else if (sealedRowsFail(report)) {
        printWarning(SEALED_ROWS_LEFT);
      } else if (apply && report.filled > 0) {
        printSuccess(
          `Backfilled ${report.filled} roll-up value(s) across ${report.fields.length} column(s). ` +
            'Re-run any time — it only ever revisits rows still holding NULL.',
        );
      } else if (apply && incomplete !== null) {
        printWarning(incomplete.answer);
      } else if (apply) {
        printSuccess('Nothing to backfill — every count/sum roll-up already holds a value.');
      } else if (report.nullRows > 0) {
        printInfo(`Dry run only — ${report.nullRows} value(s) would be recomputed. Re-run with --apply.`);
      } else if (incomplete !== null) {
        printWarning(incomplete.answer);
      } else {
        printSuccess('Nothing to backfill — every count/sum roll-up already holds a value.');
      }
      console.log(chalk.dim(`  ${timer.display()}`));
      console.log('');
      if (report.failures.length > 0 || sealedRowsFail(report)) this.exit(1);
    } catch (error: any) {
      if (isExitSignal(error)) throw error;
      if (flags.json) { await emitJson({ error: error.message, ...errorCodeFields(error), ...skippedSchemaSyncField(stack) }, 0, { compact: true }); this.exit(1); }
      // [#23899] `INVALID_FIELD` here is `backfillSummaryNulls` refusing a
      // `--recompute-undefined-on-empty` name it cannot find (its one throw),
      // which ends "Refused before the walk read or wrote any row." The boot
      // above ran first in either mode, and its connect may have switched a
      // SQLite file's journal mode (its header, no row), so on a SQLite file
      // the refusal is followed by the note naming the switch. The `--json`
      // envelope above carries the engine's message as it is.
      const journalNote = error?.code === 'INVALID_FIELD'
        && describeDriverSqliteFile(stack.driver?.config) !== undefined
        ? ` ${JOURNAL_MODE_SWITCH_NOTE}`
        : '';
      printError(`${error.message || String(error)}${journalNote}`);
      this.exit(1);
    } finally {
      await this.own.stop();
    }
  }
}
