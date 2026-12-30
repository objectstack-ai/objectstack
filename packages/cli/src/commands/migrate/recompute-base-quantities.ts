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
import { OCCUPANCY_HINT, probeMigrationTarget } from '../../utils/migrate-occupancy-gate.js';
import { describeOccupancy, JOURNAL_MODE_SWITCH_NOTE } from '../../utils/sqlite-occupancy.js';
import { describeDriverSqliteFile } from '../../utils/connection-display.js';
import { buildDataMigrationPlugins } from '../../utils/data-migration-plugins.js';
import { describeUnloadableHostConfig } from '../../utils/schema-migration-plugins.js';
import {
  flushBeforeWriting,
  installedPackagesOf,
  printInstalledPackages,
  refuseObjectOutOfReach,
  refuseWithoutAppObjects,
  rewritingBoot,
  REWRITE_SKIPPED_SCHEMA_SYNC_NOTE,
  skippedSchemaSyncField,
  verifiedRunIncomplete,
  withoutCleanAnswer,
} from '../../utils/installed-packages-reading.js';
// Type-only: the engine package is imported dynamically inside run(), never at module load, so
// `os --help` and every other command pay nothing for it.
import type { BaseQuantityRecomputeEngine } from '@objectstack/objectql';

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
 * `os migrate recompute-base-quantities` — the explicit recompute of the base
 * quantities a `record`-mode quantity stores (ADR-0158 L1, U7 R2).
 *
 * The command is the shell; the walk, its refusals, its report and its audit
 * entry are `@objectstack/objectql`'s `recomputeBaseQuantities`, as
 * `os migrate recompute-home-amounts` is with `recomputeHomeAmounts`. The boot
 * carries the audit ledger for the run's one entry.
 *
 * Dry run by default (writes no row), `--apply` to write. Rows a write would
 * refuse are listed and skipped, and keep the exit code at 1 until a re-run
 * converts them. No `sys_migration` flag is recorded: nothing gates on the run.
 *
 * The apps installed on the deployment (`os package install`, Setup) are
 * composed as the served boot registers them, so `--object` takes an
 * installed app's object. A name the boot does not declare is refused before
 * any row is read, and while an installed app could not be read, or the host
 * config could not be loaded, the refusal says that the object may be one of
 * theirs; an installed app's object kept in a datasource this boot cannot
 * connect is refused too (`refuseObjectOutOfReach`). While one could not be
 * read the run never answers that there is nothing to do
 * (`verifiedRunIncomplete`); `--json` carries `installedPackages` and
 * `incomplete`.
 */
export default class MigrateRecomputeBaseQuantities extends Command {
  static override description =
    'Recompute the base quantities that record-mode quantities store, by the ratios and factors in force now: after ' +
    'baseQuantity is declared on an object that already holds rows, or after a unit\'s ratio is changed. Reports what ' +
    'would change and the rows that cannot be converted (listed and skipped); dry run by default, --apply writes.';

  static override examples = [
    '$ os migrate recompute-base-quantities --object stock_line',
    '$ os migrate recompute-base-quantities --object stock_line --org org_emea',
    '$ os migrate recompute-base-quantities --object stock_line --field quantity --apply',
    '$ os migrate recompute-base-quantities --object stock_line --apply --yes --json',
  ];

  static override flags = {
    'database-url': Flags.string({
      description: 'Database URL to migrate (defaults to $OS_DATABASE_URL / the project DB)',
      env: 'OS_DATABASE_URL',
    }),
    object: Flags.string({ description: 'The object whose stored base quantities are recomputed', required: true }),
    field: Flags.string({
      description: 'One quantity declaring baseQuantity (default: every one the object declares)',
    }),
    org: Flags.string({
      description: 'Only this organization\'s rows (its id). Default: every organization, each by its own units',
    }),
    apply: Flags.boolean({
      description: 'Write the recomputed base quantities and factors (default is a read-only dry run)',
      default: false,
    }),
    yes: Flags.boolean({ char: 'y', description: 'Skip the --apply confirmation prompt', default: false }),
    force: Flags.boolean({
      description: 'Apply even when another process is using the database (SQLite occupancy check)',
      default: false,
    }),
    'max-records': Flags.integer({
      description: 'Safety bound on rows read — exceeding it truncates the walk',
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
    const { flags } = await this.parse(MigrateRecomputeBaseQuantities);
    const timer = createTimer();
    const apply = flags.apply;

    if (!flags.json) printHeader('Migrate · recompute-base-quantities');

    // Occupancy gate, as `record-currency-codes`: probed before boot and before the prompt.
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
        ? `--force: ${describeOccupancy(occupancy)} Recomputing anyway — the live process may write rows mid-walk.`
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
      const ok = await confirm(
        chalk.bold(
          `\nRewrite the stored base quantities of ${flags.object}${flags.field ? `.${flags.field}` : ''}` +
            `${flags.org !== undefined ? ` in organization ${flags.org}` : ''} by the ratios and factors in force now, on this database? [y/N] `,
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
      // The deployment's composition with the apps installed on it, whose
      // datasources are connected as `os serve` connects them, so `--object`
      // takes an installed app's object. The dry run boots read-only; `--apply`
      // holds its DDL back and runs it before it writes, since the tables must
      // exist then and an installed app's objects are bound to their driver
      // only so (`rewritingBoot`).
      stack = await this.own.start(async () => flushBeforeWriting(await bootSchemaStack({
        jsonOutput: flags.json,
        databaseUrl: flags['database-url'],
        composeHostStack: true,
        composeInstalledPackages: true,
        composeDeclaredDatasources: true,
        extraPlugins: await buildDataMigrationPlugins({ audit: true }),
        ...rewritingBoot(apply),
      }), apply));
    } catch (error: any) {
      if (flags.json) { await emitJson({ error: error.message, ...errorCodeFields(error) }, 0, { compact: true }); this.exit(1); }
      printError(error.message || String(error));
      this.exit(1);
      return;
    }

    // Before any work: the run a skipped sync breaks (a declared column the remote lacks, read by name)
    // fails in its walk, so the note is printed now, not with the answer (`os migrate apply` alike).
    if (!flags.json && stack.schemaSync === 'skipped') printWarning(REWRITE_SKIPPED_SCHEMA_SYNC_NOTE);

    try {
      const engine: BaseQuantityRecomputeEngine & { getConfigs?(): Record<string, unknown> } =
        stack.kernel.getService('objectql');
      if (typeof engine?.getObject !== 'function' || typeof engine?.update !== 'function') {
        throw new Error('No ObjectQL engine on this stack — cannot read the object declaration.');
      }
      // A stack with no app metadata loaded would answer "object not found"
      // for a real object: say what is missing instead.
      const loadedObjects: string[] =
        typeof engine.getConfigs === 'function' ? Object.keys(engine.getConfigs()) : [];
      refuseWithoutAppObjects(stack.composition, loadedObjects, 'walk');
      // What this boot could not read: an installed app, or the host config that says which apps there are.
      const unloadable = describeUnloadableHostConfig(stack.composition);
      // [#21644] A name this boot does not declare, or an installed app's object it cannot reach, is refused
      // before any row is read, with why (an app that could not be read may declare it).
      refuseObjectOutOfReach(stack.kernel, stack.composition, unloadable, flags.object, loadedObjects);

      const { recomputeBaseQuantities, formatBaseQuantityRecomputeReport } = await import('@objectstack/objectql');

      // In JSON mode keep stdout parseable — route warnings to stderr.
      const logger = flags.json
        ? { info: (m: string) => console.error(m), warn: (m: string) => console.error(m) }
        : { info: (m: string) => printInfo(m), warn: (m: string) => printWarning(m) };

      const report = await runWithSealedObjects({
        command: 'os migrate recompute-base-quantities',
        own: this.own,
        candidates: [flags.object],
        apply,
        sealerStopped: flags['sealer-stopped'],
        jsonOutput: flags.json,
        databaseUrl: flags['database-url'],
        plugins: { audit: true },
        warn: (line) => logger.warn(line),
        walk: ({ engine, apply, rehearsal }) => recomputeBaseQuantities(engine, rehearsal ? QUIET : logger, {
          object: flags.object,
          field: flags.field,
          organizationId: flags.org,
          apply,
          maxRecords: flags['max-records'],
          source: 'os migrate recompute-base-quantities',
        }),
      });
      stack = this.own.stack;
      // Not done while a row is listed and skipped: a total over the base field
      // leaves a blank one out without a word. A walk `--max-records` cut short
      // has not looked at every row, so it is not done either.
      const gap = report.failures.length > 0 || sealedRowsFail(report) || report.skippedTotal > 0 || report.truncated;
      // While an installed app could not be read, or the host config could not be loaded, what that app
      // declares is missing from this answer, so it never says there is nothing to do (`verifiedRunIncomplete`).
      const incomplete = verifiedRunIncomplete(stack.composition, `No stored base quantity of ${report.object} to recompute was found`, unloadable);

      if (flags.json) {
        await emitJson({
          database: reportedDatabase(stack).database,
          installedPackages: installedPackagesOf(stack.composition),
          // On a transport that cannot hold DDL back, `--apply` created no table or column.
          ...skippedSchemaSyncField(stack),
          // Why the answer does not cover the whole deployment, or `null`.
          incomplete: incomplete?.error ?? null,
          apply,
          report,
          duration: timer.elapsed(),
        });
        if (gap) this.exit(1);
        return;
      }

      printReportedDatabase(stack);
      printInstalledPackages(stack.composition, 'Its objects were not read.');
      console.log('');
      // The report's dry-run line claims no row or table; on a SQLite file the
      // read-only boot's connect may still have switched the journal mode (its
      // header, no row), so the line is followed by the note naming the switch.
      const journalNote = !report.applied && report.changed > 0
        && describeDriverSqliteFile(stack.driver?.config) !== undefined
        ? ` ${JOURNAL_MODE_SWITCH_NOTE}`
        : '';
      console.log(`${withoutCleanAnswer(formatBaseQuantityRecomputeReport(report), incomplete).join('\n')}${journalNote}`);
      console.log('');

      printSealedRows(report);
      if (report.failures.length > 0) {
        printError(`${report.failures.length} row(s) could not be written — re-run to finish them.`);
      } else if (sealedRowsFail(report)) {
        printWarning(SEALED_ROWS_LEFT);
      } else if (report.skippedTotal > 0) {
        printError(
          `${report.skippedTotal} value(s) could not be converted and were left as stored. Fix each reason listed ` +
            'above, then re-run.',
        );
      } else if (report.truncated) {
        printError(
          `The walk stopped at --max-records (${report.scannedRecords} row(s) read): rows past it were not looked at. ` +
            'Re-run with a higher --max-records to cover every row.',
        );
      } else if (apply && report.written > 0) {
        printSuccess(`Recomputed ${report.written} row(s). Re-run any time — it only rewrites rows that still differ.`);
      } else if (!apply && report.changed > 0) {
        printInfo(`Dry run only — ${report.changed} value(s) would be recomputed. Re-run with --apply.`);
      } else if (incomplete !== null) {
        printWarning(incomplete.answer);
      } else {
        printSuccess(`Nothing to recompute — every stored base quantity of ${report.object} is current.`);
      }
      console.log(chalk.dim(`  ${timer.display()}`));
      console.log('');
      if (gap) this.exit(1);
    } catch (error: any) {
      if (isExitSignal(error)) throw error;
      if (flags.json) { await emitJson({ error: error.message, ...errorCodeFields(error), ...skippedSchemaSyncField(stack) }, 0, { compact: true }); this.exit(1); }
      // `INVALID_FIELD` is the run refusing the object or field before its walk
      // ("Refused before the walk read or wrote any row."). The boot above ran
      // first, so on a SQLite file the note naming a journal-mode switch follows.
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
