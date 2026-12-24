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
import { bootSchemaStack } from '../../utils/schema-migrate.js';
import { OCCUPANCY_HINT, probeMigrationTarget } from '../../utils/migrate-occupancy-gate.js';
import { describeOccupancy, JOURNAL_MODE_SWITCH_NOTE } from '../../utils/sqlite-occupancy.js';
import { describeDriverSqliteFile } from '../../utils/connection-display.js';
import { buildDataMigrationPlugins } from '../../utils/data-migration-plugins.js';
import { refuseUndeclaredObjects } from '../../utils/migrate-object-scope.js';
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
  };

  async run(): Promise<void> {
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

    let stack;
    try {
      // The dry run boots read-only, as `record-currency-codes` does; `--apply`
      // keeps the plain boot, because the tables must exist before it writes.
      stack = await bootSchemaStack({
        jsonOutput: flags.json,
        databaseUrl: flags['database-url'],
        extraPlugins: await buildDataMigrationPlugins({ audit: true }),
        ...(apply ? {} : { deferSchemaDdl: true, readOnlyProbe: true }),
      });
    } catch (error: any) {
      if (flags.json) { await emitJson({ error: error.message, ...errorCodeFields(error) }, 0, { compact: true }); this.exit(1); }
      printError(error.message || String(error));
      this.exit(1);
      return;
    }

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
      if (!loadedObjects.some((name) => !name.startsWith('sys_'))) {
        throw new Error(
          'No app objects are loaded, so the walk would examine nothing. ' +
            'Run "os build" in your project root first (the migration reads dist/objectstack.json), then re-run.',
        );
      }
      refuseUndeclaredObjects([flags.object], loadedObjects);

      const { recomputeBaseQuantities, formatBaseQuantityRecomputeReport } = await import('@objectstack/objectql');

      // In JSON mode keep stdout parseable — route warnings to stderr.
      const logger = flags.json
        ? { info: (m: string) => console.error(m), warn: (m: string) => console.error(m) }
        : { info: (m: string) => printInfo(m), warn: (m: string) => printWarning(m) };

      const report = await recomputeBaseQuantities(engine, logger, {
        object: flags.object,
        field: flags.field,
        organizationId: flags.org,
        apply,
        maxRecords: flags['max-records'],
        source: 'os migrate recompute-base-quantities',
      });
      // Not done while a row is listed and skipped: a total over the base field
      // leaves a blank one out without a word. A walk `--max-records` cut short
      // has not looked at every row, so it is not done either.
      const gap = report.failures.length > 0 || report.skippedTotal > 0 || report.truncated;

      if (flags.json) {
        await emitJson({ database: stack.dbLabel, apply, report, duration: timer.elapsed() });
        if (gap) this.exit(1);
        return;
      }

      printInfo(`Database: ${chalk.white(stack.dbLabel)}`);
      console.log('');
      // The report's dry-run line claims no row or table; on a SQLite file the
      // read-only boot's connect may still have switched the journal mode (its
      // header, no row), so the line is followed by the note naming the switch.
      const journalNote = !report.applied && report.changed > 0
        && describeDriverSqliteFile(stack.driver?.config) !== undefined
        ? ` ${JOURNAL_MODE_SWITCH_NOTE}`
        : '';
      console.log(`${formatBaseQuantityRecomputeReport(report).join('\n')}${journalNote}`);
      console.log('');

      if (report.failures.length > 0) {
        printError(`${report.failures.length} row(s) could not be written — re-run to finish them.`);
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
      } else {
        printSuccess(`Nothing to recompute — every stored base quantity of ${report.object} is current.`);
      }
      console.log(chalk.dim(`  ${timer.display()}`));
      console.log('');
      if (gap) this.exit(1);
    } catch (error: any) {
      if (isExitSignal(error)) throw error;
      if (flags.json) { await emitJson({ error: error.message, ...errorCodeFields(error) }, 0, { compact: true }); this.exit(1); }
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
      await stack.shutdown();
    }
  }
}
