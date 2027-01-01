// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { Command, Flags } from '@oclif/core';
import chalk from 'chalk';
import { createInterface } from 'node:readline';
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
  isExitSignal,
  errorCodeFields,
} from '../../utils/format.js';
import { bootSchemaStack } from '../../utils/schema-migrate.js';
import { settleMissingSchema, previewedBoot } from '../../utils/previewed-boot.js';
import { printReportedDatabase, reportedDatabase } from '../../utils/declared-default-database.js';
import { OCCUPANCY_HINT, probeMigrationTarget } from '../../utils/migrate-occupancy-gate.js';
import { describeOccupancy, JOURNAL_MODE_SWITCH_NOTE } from '../../utils/sqlite-occupancy.js';
import { buildDataMigrationPlugins } from '../../utils/data-migration-plugins.js';
import { absentTableReads } from '../../utils/absent-table-reads.js';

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
 * `os migrate comment-participants` — the stored-row backfill of `sys_comment`'s
 * platform-written participant list and thread root.
 *
 * A thread's top-level comment stores who took part in it (its author, every
 * replier at any depth, everyone any of its comments mentions), so "the
 * threads involving me" is one filter, `participants: { $contains: USER }`;
 * and each reply stores the top-level comment it belongs to
 * (`thread_root_id`), so the comment threads read counts a thread's replies
 * with one grouped read. New comments are kept by the platform at write time.
 * Threads written before the upgrade carry no list, and that filter does not
 * find them until this runs; replies written before it carry no root, and the
 * threads read counts them by following `parent_id` for those rows, a read
 * that grows with them, until this runs. Operators run it after upgrading,
 * dry run first.
 *
 * Each record's discussion is brought to the rule by the step the platform's
 * own after-write keeper runs (`@objectstack/plugin-audit`'s
 * `backfillCommentParticipants`), so a backfilled thread and a new one carry
 * the same list. Each rewrite keeps the comment's `updated_at`.
 *
 * Dry run by default (writes no row), `--apply` to write. Idempotent: a list
 * already equal to the rule is not written, so a second run changes nothing —
 * re-running and reading a clean report is the verification. No
 * `sys_migration` flag is recorded: nothing gates irreversible behaviour on
 * it. The flags are `os migrate comment-parent-pair`'s, one for one.
 */
export default class MigrateCommentParticipants extends Command {
  static override description =
    'Write the participant list on the sys_comment threads, and the thread root on the replies, written before ' +
    'they existed: until it runs, a "threads involving me" filter does not find those threads, and the comment ' +
    'threads read counts those replies the slow way. Dry run by default; --apply writes. Run it after upgrading.';

  static override examples = [
    '$ os migrate comment-participants',
    '$ os migrate comment-participants --apply',
    '$ os migrate comment-participants --apply --yes --json',
  ];

  static override flags = {
    'database-url': Flags.string({
      description: 'Database URL to migrate (defaults to $OS_DATABASE_URL / the project DB)',
      env: 'OS_DATABASE_URL',
    }),
    apply: Flags.boolean({
      description: 'Write the participant lists and thread roots (default is a read-only dry run)',
      default: false,
    }),
    yes: Flags.boolean({ char: 'y', description: 'Skip the --apply confirmation prompt', default: false }),
    force: Flags.boolean({
      description: 'Apply even when another process is using the database (SQLite occupancy check)',
      default: false,
    }),
    json: Flags.boolean({ description: 'Output as JSON (implies non-interactive; requires --yes to apply)' }),
  };

  async run(): Promise<void> {
    const { flags } = await this.parse(MigrateCommentParticipants);
    const timer = createTimer();
    const apply = flags.apply;

    if (!flags.json) printHeader('Migrate · comment-participants');

    const occupancy = await probeMigrationTarget(flags['database-url']);
    if (occupancy.status === 'busy' && apply && !flags.force) {
      if (flags.json) {
        await emitJson(
          { error: 'database_busy', database: occupancy.filename, signal: occupancy.signal, detail: occupancy.detail, hint: OCCUPANCY_HINT },
          0,
          { compact: true },
        );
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
        ? `--force: ${describeOccupancy(occupancy)} Writing anyway — the live process may write rows mid-walk.`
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
        printWarning('Apply mode writes sys_comment rows. Re-run with --yes to confirm, or run without --apply to preview.');
        this.exit(1);
        return;
      }
      const ok = await confirm(
        chalk.bold('\nWrite the participant list of every sys_comment thread, and the thread root of every reply, on this database? [y/N] '),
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
      // [#21349] The dry run boots READ-ONLY — the same boot `os migrate plan`
      // takes: `deferSchemaDdl` holds schema DDL back and suppresses the
      // artifact's inline seed loader (whose upserts rewrite every seeded row
      // of the app's tables), and `readOnlyProbe` keeps a missing sqlite file
      // from being created. `--apply` keeps the plain boot, unchanged.
      // A remote libSQL database has a boot of its own: see `previewedBoot`.
      stack = await bootSchemaStack({
        jsonOutput: flags.json,
        databaseUrl: flags['database-url'],
        extraPlugins: await buildDataMigrationPlugins({ audit: true }),
        ...previewedBoot(apply),
      });
      await settleMissingSchema(stack, { write: apply, json: flags.json === true });
    } catch (error: any) {
      if (flags.json) { await emitJson({ error: error.message, ...errorCodeFields(error) }, 0, { compact: true }); this.exit(1); }
      printError(error.message || String(error));
      this.exit(1);
      return;
    }

    try {
      // `SchemaStack.kernel` is untyped, so the slot's contract is stated on the
      // RESULT — the `objectql` slot serves `IObjectQLEngine`, whose `find` /
      // `update` are exactly what the backfill calls.
      const engine = stack.kernel.getService('objectql') as IObjectQLEngine | undefined;
      if (typeof engine?.find !== 'function' || typeof engine?.update !== 'function') {
        throw new Error('No ObjectQL engine on this stack — cannot write comment participants.');
      }

      const { backfillCommentParticipants } = await import('@objectstack/plugin-audit');

      const logger = flags.json
        ? { info: (m: string) => console.error(m), warn: (m: string) => console.error(m) }
        : { info: (m: string) => printInfo(m), warn: (m: string) => printWarning(m) };

      // The dry run boots read-only, so the boot's own measurement of which
      // tables exist is not believed: the table is read, and only the refusal
      // of a table that is not there (a database no process has opened) reads
      // as no rows (`absentTableReads`). ⛔ Any other refused read — a
      // `sys_comment` the upgraded schema sync has not yet given its
      // `participants` or `thread_root_id` column, on a local database, included — is still counted in `failures` and
      // still exits non-zero. `--apply` booted plain; its writes go to the
      // engine itself.
      const reads = absentTableReads(stack, (object) => engine.getObject(object));
      const readView: Pick<IObjectQLEngine, 'find' | 'update'> = {
        find: (object, query, options) => reads.rows(object, () => engine.find(object, query, options)),
        update: (object, data, options) => engine.update(object, data, options),
      };

      const report = await backfillCommentParticipants(readView, logger, { apply });

      if (flags.json) {
        reads.notice(true);
        await emitJson({ database: reportedDatabase(stack).database, apply, report, duration: timer.elapsed() });
        if (report.failures > 0) this.exit(1);
        return;
      }

      printReportedDatabase(stack);
      reads.notice(false);
      console.log('');
      console.log(
        `  ${chalk.white('sys_comment')}: ${report.threads} thread(s) in ${report.discussions} record discussion(s), ` +
          `${report.changed} row(s) ${apply ? 'written' : 'to write'} (${report.roots} reply thread root(s) among them)`,
      );
      console.log('');

      if (report.failures > 0) {
        printError(`${report.failures} read(s) or row(s) failed — re-run to finish them.`);
      } else if (apply && report.changed > 0) {
        printSuccess(
          `Wrote ${report.changed} row(s). Re-run any time — it only writes lists and roots that differ.`,
        );
      } else if (!apply && report.changed > 0) {
        printInfo(`Dry run only — ${report.changed} row(s) would be written. Re-run with --apply.`);
      } else {
        printSuccess('Nothing to write — every sys_comment thread carries its participant list, and every reply its thread root.');
      }
      console.log(chalk.dim(`  ${timer.display()}`));
      console.log('');
      if (report.failures > 0) this.exit(1);
    } catch (error: any) {
      if (isExitSignal(error)) throw error;
      if (flags.json) { await emitJson({ error: error.message, ...errorCodeFields(error) }, 0, { compact: true }); this.exit(1); }
      printError(error.message || String(error));
      this.exit(1);
    } finally {
      await stack.shutdown();
    }
  }
}
