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
// Type-only: the engine package is imported dynamically inside run(), first for the `--since`
// check (before the probe, the prompt and the boot), never at module load, so `os --help` and
// every other command pay nothing for it.
import type { HomeAmountRecomputeEngine } from '@objectstack/objectql';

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
 * `os migrate recompute-home-amounts` — the explicit recompute of the home
 * amounts a `record`-mode amount stores (ADR-0144 D5, D7 parameter 1).
 *
 * A write stores each such amount converted into its organization's home
 * currency, with the rate it used. A rate row corrected (or added) later does
 * not rewrite what was stored; this command does, after a report.
 *
 * The command is the shell; the walk, its refusals, its report and its audit
 * entry are `@objectstack/objectql`'s `recomputeHomeAmounts` — the split
 * `os migrate record-currency-codes` has with `record-currency-backfill.ts`.
 * The numbers are the write's: the run projects each stored row through the
 * write's own projection, and an applied row is written through the engine,
 * which projects it again. The boot carries the settings service (each
 * organization's home currency and timezone) and the audit ledger (one run-level entry
 * per applied run).
 *
 * Dry run by default (writes no row), `--apply` to write. Rows that cannot be
 * converted (no rate in force on the document date, an amount with no
 * currency code, no document date, no home currency) are listed and skipped,
 * and keep the command's exit code at 1 until a re-run converts them
 * (ADR-0144 Open item 8). So do amounts of another object that take their rate
 * from these (`homeAmount.rateFrom`) and still store an older one: this run
 * names that object and does not write it. Idempotent: a re-run with nothing listed is the
 * verification. No `sys_migration` flag is recorded: nothing gates on the run.
 *
 * `--org <id>` limits the run to one organization's rows, the same flag
 * `os migrate record-currency-codes` takes (ruling 6670707546 item 3), handed
 * to `recomputeHomeAmounts` as its organization filter. Without it the run
 * covers every organization, each in its own home currency, and is never
 * refused for it: a recompute writes no value the operator chose.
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
export default class MigrateRecomputeHomeAmounts extends Command {
  static override description =
    'Recompute the home-currency amounts that record-mode currency fields store, at the exchange rates in force ' +
    'now — after a rate is corrected or added. Reports what would change and the rows that cannot be converted ' +
    '(listed and skipped); dry run by default, --apply writes.';

  static override examples = [
    '$ os migrate recompute-home-amounts --object invoice',
    '$ os migrate recompute-home-amounts --object invoice --since 2026-01-01',
    '$ os migrate recompute-home-amounts --object invoice --org org_emea',
    '$ os migrate recompute-home-amounts --object invoice --field amount --apply',
    '$ os migrate recompute-home-amounts --object invoice --apply --yes --json',
  ];

  static override flags = {
    'database-url': Flags.string({
      description: 'Database URL to migrate (defaults to $OS_DATABASE_URL / the project DB)',
      env: 'OS_DATABASE_URL',
    }),
    object: Flags.string({ description: 'The object whose stored home amounts are recomputed', required: true }),
    field: Flags.string({
      description: 'One record-mode amount declaring homeAmount (default: every one the object declares)',
    }),
    since: Flags.string({
      description:
        'Only rows whose DOCUMENT DATE (homeAmount.rateDate, the date that picks the rate) is on or after this ' +
        'date, YYYY-MM-DD. A datetime document date is read as its calendar day in the organization\'s timezone; ' +
        'a row with no document date is outside every --since window',
    }),
    org: Flags.string({
      description:
        'Only this organization\'s rows (its id). Default: every organization, each in its own home currency',
    }),
    apply: Flags.boolean({
      description: 'Write the recomputed home amounts and rates (default is a read-only dry run)',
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
    const { flags } = await this.parse(MigrateRecomputeHomeAmounts);
    const timer = createTimer();
    const apply = flags.apply;

    if (!flags.json) printHeader('Migrate · recompute-home-amounts');

    // `--since` first: before the occupancy probe, the `--apply` prompt and the boot. The check
    // and its envelope are the recompute's own, so the command keeps no copy of either.
    try {
      const { assertHomeAmountRecomputeSince } = await import('@objectstack/objectql');
      assertHomeAmountRecomputeSince(flags.since);
    } catch (error: any) {
      if (flags.json) {
        await emitJson({ error: error.message, ...errorCodeFields(error) }, 0, { compact: true });
        this.exit(1);
        return;
      }
      printError(error.message);
      this.exit(1);
      return;
    }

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
          `\nRewrite the stored home amounts of ${flags.object}${flags.field ? `.${flags.field}` : ''}` +
            `${flags.org !== undefined ? ` in organization ${flags.org}` : ''} at the rates in force now, on this database? [y/N] `,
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
        extraPlugins: await buildDataMigrationPlugins({ settings: true, audit: true }),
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
      const engine: HomeAmountRecomputeEngine & { getConfigs?(): Record<string, unknown> } =
        stack.kernel.getService('objectql');
      if (typeof engine?.getObject !== 'function' || typeof engine?.homeAmountReadsFor !== 'function') {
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

      const { recomputeHomeAmounts, formatHomeAmountRecomputeReport } = await import('@objectstack/objectql');

      // In JSON mode keep stdout parseable — route warnings to stderr.
      const logger = flags.json
        ? { info: (m: string) => console.error(m), warn: (m: string) => console.error(m) }
        : { info: (m: string) => printInfo(m), warn: (m: string) => printWarning(m) };

      const report = await runWithSealedObjects({
        command: 'os migrate recompute-home-amounts',
        own: this.own,
        candidates: [flags.object],
        apply,
        sealerStopped: flags['sealer-stopped'],
        jsonOutput: flags.json,
        databaseUrl: flags['database-url'],
        plugins: { audit: true },
        warn: (line) => logger.warn(line),
        walk: ({ engine, apply, rehearsal }) => recomputeHomeAmounts(engine, rehearsal ? QUIET : logger, {
          object: flags.object,
          field: flags.field,
          since: flags.since,
          organizationId: flags.org,
          apply,
          maxRecords: flags['max-records'],
          source: 'os migrate recompute-home-amounts',
        }),
      });
      stack = this.own.stack;
      // [ADR-0144 Open item 8] A listed-and-skipped row is a gap a total over
      // the home field silently leaves out, so the run is not done while one
      // remains: exit 1, on a dry run as on an apply run. A walk `--max-records`
      // cut short has not looked at every row, so it is not done either.
      // Nor is a run that leaves amounts of another object at the rate these had before it.
      const behind = report.followers.filter((f) => f.behind > 0);
      const gap = report.failures.length > 0 || sealedRowsFail(report) || report.skippedTotal > 0 || report.truncated || behind.length > 0;
      // While an installed app could not be read, or the host config could not be loaded, what that app
      // declares is missing from this answer, so it never says there is nothing to do (`verifiedRunIncomplete`).
      const incomplete = verifiedRunIncomplete(stack.composition, `No stored home amount of ${report.object} to recompute was found`, unloadable);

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
      console.log(`${withoutCleanAnswer(formatHomeAmountRecomputeReport(report), incomplete).join('\n')}${journalNote}`);
      console.log('');

      printSealedRows(report);
      if (report.failures.length > 0) {
        printError(`${report.failures.length} row(s) could not be written — re-run to finish them.`);
      } else if (sealedRowsFail(report)) {
        printWarning(SEALED_ROWS_LEFT);
      } else if (report.skippedTotal > 0) {
        printError(
          `${report.skippedTotal} amount(s) could not be converted and were left as stored — totals over the home ` +
            'field leave them out. Fix each reason listed above, then re-run.',
        );
      } else if (report.truncated) {
        printError(
          `The walk stopped at --max-records (${report.scannedRecords} row(s) read): rows past it were not looked at. ` +
            'Re-run with a higher --max-records to cover every row.',
        );
      } else if (behind.length > 0) {
        printError(
          `Amounts of ${behind.map((f) => f.object).join(', ')} take their rate from ${report.object} and are not brought along by this run. `
            + 'Recompute each as well, with the command listed above.',
        );
      } else if (apply && report.written > 0) {
        printSuccess(`Recomputed ${report.written} row(s). Re-run any time — it only rewrites rows that still differ.`);
      } else if (!apply && report.changed > 0) {
        printInfo(`Dry run only — ${report.changed} amount(s) would be recomputed. Re-run with --apply.`);
      } else if (incomplete !== null) {
        printWarning(incomplete.answer);
      } else {
        printSuccess(`Nothing to recompute — every stored home amount of ${report.object} is current.`);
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
