// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { Command, Flags } from '@oclif/core';
import chalk from 'chalk';
import { createInterface } from 'node:readline';
import {
  runMigrationJournal,
  MigrationJournalRefusal,
  type MigrationPlanProvider,
} from '@objectstack/core';
import {
  createRecordedBySentinelPlan,
  findSentinelHistoryRows,
  METADATA_HISTORY_OBJECT,
  RECORDED_BY_SENTINEL,
  RECORDED_BY_SENTINEL_PLAN_ID,
} from '@objectstack/metadata-protocol';
import type { IObjectQLEngine } from '@objectstack/spec/contracts';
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
  isExitSignal,
} from '../../utils/format.js';
import { bootSchemaStack } from '../../utils/schema-migrate.js';
import { journalRefusal, previewedBoot, sayBeside } from '../../utils/previewed-boot.js';
import { buildDataMigrationPlugins } from '../../utils/data-migration-plugins.js';
import { describeDriverSqliteFile } from '../../utils/connection-display.js';
import { JOURNAL_MODE_SWITCH_NOTE } from '../../utils/sqlite-occupancy.js';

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
 * `os migrate recorded-by` — rewrite the `'system'` sentinel in
 * `sys_metadata_history.recorded_by` to `NULL` (#4556).
 *
 * `recorded_by` is a `lookup('sys_user')` that used to receive the STRING
 * `'system'` on every actor-less metadata write. That string is not any
 * user's id, so the column declared a foreign key and stored something no
 * join could resolve. The runtime no longer writes it (the write path stores
 * `NULL`); this command converts the rows already on disk.
 *
 * The conversion is semantically equivalent, not a reinterpretation: the
 * column has only ever held that one sentinel, written by one expression, and
 * both spellings mean "no actor" — only `NULL` is expressible in the declared
 * type.
 *
 * Dry run by default, like every other `os migrate` subcommand (#2186): a
 * bare invocation reports how many rows still carry the sentinel and writes
 * no row or table. `--apply` runs the conversion through the ADR-0119 D2 migration
 * journal, so each chunk is one transaction and an interrupted run is
 * recoverable via `os migrate resume`.
 *
 * Safe to re-run: the plan selects only rows still holding the sentinel, so a
 * second `--apply` finds none and commits zero chunks.
 */
export default class MigrateRecordedBy extends Command {
  static override description =
    "Rewrite the legacy 'system' sentinel in sys_metadata_history.recorded_by to NULL, the value a " +
    'system-initiated write stores now. ' +
    'Dry-run by default; --apply runs the conversion through the migration journal.';

  static override examples = [
    '$ os migrate recorded-by',
    '$ os migrate recorded-by --json',
    '$ os migrate recorded-by --apply --yes',
  ];

  static override flags = {
    'database-url': Flags.string({
      description: 'Database URL to inspect (defaults to $OS_DATABASE_URL / the project DB)',
      env: 'OS_DATABASE_URL',
    }),
    apply: Flags.boolean({ description: 'Perform the conversion (default is a read-only report)', default: false }),
    yes: Flags.boolean({ char: 'y', description: 'Skip the confirmation prompt', default: false }),
    'chunk-size': Flags.integer({ description: 'Rows per journal chunk', default: 200 }),
    json: Flags.boolean({ description: 'Machine-readable output', default: false }),
  };

  async run(): Promise<void> {
    const { flags } = await this.parse(MigrateRecordedBy);
    const timer = createTimer();

    if (!flags.json) printHeader('Migrate · recorded-by sentinel → NULL');
    if (!flags.json) printStep(flags.apply ? 'Booting data stack…' : 'Booting data stack (read-only)…');

    let stack;
    try {
      // [#21391] The dry run boots READ-ONLY, the boot `os migrate plan`
      // takes: `deferSchemaDdl` holds schema DDL back on every SQL datasource,
      // and `readOnlyProbe` keeps a missing sqlite file from being created.
      // `--apply` keeps the plain boot: the tables must exist before it writes.
      // A remote libSQL database has a boot of its own: see `previewedBoot`.
      stack = await bootSchemaStack({
        jsonOutput: flags.json,
        databaseUrl: flags['database-url'],
        extraPlugins: await buildDataMigrationPlugins(),
        ...previewedBoot(Boolean(flags.apply)),
      });
    } catch (error: any) {
      if (flags.json) { await emitJson({ error: error.message, ...errorCodeFields(error) }, 0, { compact: true }); this.exit(1); }
      printError(error.message || String(error));
      this.exit(1);
      return;
    }

    try {
      // [#23622] Either mode's connect may have switched a SQLite file's
      // journal mode (`SqlDriver.applySqliteJournalMode`, one rule for every
      // connect), which rewrites the file header and no row. So no line below
      // says that nothing changed: the read-only mode claims no row or table
      // (its boot defers DDL), an abort after the plain boot claims no row
      // (that boot may have created a missing table), and on a SQLite file
      // each says what the connect may still have changed. A target that is
      // no SQLite file (PostgreSQL, MySQL) has no header to switch.
      const journalNote = describeDriverSqliteFile(stack.driver?.config) !== undefined
        ? ` ${JOURNAL_MODE_SWITCH_NOTE}`
        : '';
      const engine: IObjectQLEngine = stack.kernel.getService('objectql');
      if (typeof engine?.find !== 'function') {
        throw new Error('No ObjectQL engine on this stack — cannot read sys_metadata_history.');
      }

      const plan = createRecordedBySentinelPlan({ chunkSize: flags['chunk-size'] });

      // Register the plan so an interrupted run is resumable in THIS process
      // too — `os migrate resume` looks plans up by id, and a run whose plan
      // nothing registers is reported unresumable.
      try {
        const plans = stack.kernel.getService('migration-plans') as MigrationPlanProvider;
        plans?.register?.(plan);
      } catch { /* no registry composed — resume reports it, this run still works */ }

      // [#21529] Not asked: the dry run's read-only boot measured whether the
      // history table exists, and a table that does not exist holds no
      // sentinel rows. Reading it anyway answered a fresh project's "nothing to
      // convert" with a query fault and exit 1. Where `--apply` booted plain,
      // its table exists by now and nothing is absent.
      const historyAbsent = (!flags.apply || stack.schemaSync === 'skipped') && stack.tableAbsent(METADATA_HISTORY_OBJECT);
      const pending = historyAbsent ? [] : await findSentinelHistoryRows(engine);

      // [#47324] A remote libSQL database offers the journal no transaction, so
      // `--apply` can convert nothing there. Said by the dry run, and refused
      // before anything is created: on that boot nothing has been yet.
      const refusal = pending.length === 0 ? null : await journalRefusal(stack, engine, '--apply',
        'The conversion is one statement, which your database\'s own SQL shell runs on every row or none: '
        + `UPDATE ${METADATA_HISTORY_OBJECT} SET recorded_by = NULL WHERE recorded_by = '${RECORDED_BY_SENTINEL}';`);

      // ── dry run (default): read-only ─────────────────────────────────
      if (!flags.apply) {
        if (flags.json) {
          sayBeside(refusal, true);
          await emitJson({ planId: RECORDED_BY_SENTINEL_PLAN_ID, sentinel: RECORDED_BY_SENTINEL, pending: pending.length, applied: false, duration: timer.elapsed() });
          return;
        }
        if (pending.length === 0) {
          printSuccess(
            historyAbsent
              ? `No ${METADATA_HISTORY_OBJECT} row holds the '${RECORDED_BY_SENTINEL}' sentinel — this database ` +
                  'has no such table yet, so there is nothing to convert.'
              : `No sys_metadata_history row holds the '${RECORDED_BY_SENTINEL}' sentinel — nothing to convert.`,
          );
          return;
        }
        printWarning(`${pending.length} sys_metadata_history row(s) hold recorded_by = '${RECORDED_BY_SENTINEL}'.`);
        if (refusal) printWarning(`No row or table was changed. ${refusal}`);
        else printInfo(`No row or table was changed. Re-run with --apply to rewrite them to NULL.${journalNote}`);
        return;
      }

      // ── apply ────────────────────────────────────────────────────────
      if (pending.length === 0) {
        const msg = `No sys_metadata_history row holds the '${RECORDED_BY_SENTINEL}' sentinel — nothing to convert.`;
        if (flags.json) { await emitJson({ planId: RECORDED_BY_SENTINEL_PLAN_ID, pending: 0, applied: true, status: 'completed', chunksCommitted: 0, duration: timer.elapsed() }); return; }
        printSuccess(msg);
        return;
      }

      if (refusal) throw new Error(`Nothing was changed. ${refusal}`);

      if (!flags.yes) {
        const summary = `Rewrite recorded_by '${RECORDED_BY_SENTINEL}' → NULL on ${pending.length} row(s)`;
        if (flags.json || !process.stdin.isTTY) {
          if (flags.json) { await emitJson({ error: 'confirmation_required', hint: 'pass --yes', summary, duration: timer.elapsed() }, 0, { compact: true }); this.exit(1); return; }
          printWarning(`Confirmation required: ${summary}. Re-run with --yes.`);
          this.exit(1);
          return;
        }
        const ok = await confirm(chalk.bold(`\n${summary}? [y/N] `));
        if (!ok) { printInfo(`Aborted — no row was changed.${journalNote}`); return; }
      }

      if (!flags.json) printStep('Converting…');
      const result = await runMigrationJournal(engine, plan);

      if (flags.json) {
        await emitJson({ ...result, pending: pending.length, applied: true, error: result.error ? String(result.error) : undefined, duration: timer.elapsed() });
        this.exit(result.status === 'completed' ? 0 : 1);
        return;
      }

      if (result.status === 'completed') {
        printSuccess(
          `Converted ${pending.length} row(s) — run '${result.runId}', ${result.chunksCommitted}/${result.chunksTotal} chunk(s) committed.`,
        );
      } else if (result.status === 'compensated') {
        printWarning(
          `Run '${result.runId}' failed and was unwound — ${result.chunksCompensated} chunk(s) compensated. ` +
            `The sentinel rows are back as they were; nothing is half-converted.`,
        );
        this.exit(1);
      } else {
        printError(
          `Run '${result.runId}' FAILED and its compensation did not finish. ` +
            `Inspect sys_migration_journal for run '${result.runId}' — this needs a decision, not a retry.`,
        );
        this.exit(1);
      }
    } catch (error: any) {
      // [#21434] The `this.exit(…)` calls above throw oclif's exit signal from
      // inside this `try`. Re-reporting it printed a second `--json` document
      // (`{"error":"EEXIT: 0"}`) and turned a completed apply's exit 0 into 1.
      if (isExitSignal(error)) throw error;
      const msg = error instanceof MigrationJournalRefusal
        ? `Refused (${error.code}): ${error.message}`
        : (error?.message || String(error));
      if (flags.json) { await emitJson({ error: msg, duration: timer.elapsed() }, 0, { compact: true }); this.exit(1); return; }
      printError(msg);
      this.exit(1);
    } finally {
      try { await stack.shutdown?.(); } catch { /* best effort */ }
    }
  }
}
