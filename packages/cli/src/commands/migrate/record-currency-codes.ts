// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { Command, Flags } from '@oclif/core';
import chalk from 'chalk';
import { createInterface } from 'node:readline';
import { isValueDomainMember } from '@objectstack/spec/shared';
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
// Type-only, so the heavy engine package is still loaded lazily below.
import type { RecordCurrencyBackfillEngine } from '@objectstack/objectql';

/** One organization's counts, as the backfill's refusal of an unscoped multi-organization run carries them. */
interface OrganizationCounts {
  organizationId: string | null;
  scannedRecords: number;
  codeless: number;
}

/**
 * The `--code` refusal, judged before the occupancy probe, the `--apply`
 * prompt and the boot: a code the code field's `valueDomain` would refuse
 * fails the same way on every database, so nothing about the database needs
 * opening to say so, and an `--apply` boot may create tables and columns.
 *
 * The predicate is the one `backfillRecordCurrencyCodes` applies, and the
 * error is its envelope (`INVALID_FIELD` / 400, `httpStatus` for the `--json`
 * face) and its wording, so the answer is the one the engine gave when this
 * was judged after the boot. The code field's name is in the object's
 * declaration, which is not loaded yet, so the message names the amount field
 * the code is owed by. The engine keeps its own check for every other caller.
 */
function refuseNonMemberCurrencyCode(object: string, field: string, code: string): void {
  if (isValueDomainMember('iso_4217_currency', code)) return;
  const err = new Error(
    `[record-currency-backfill] '${code}' is not an ISO 4217 currency code, so the currency code field of ` +
      `'${object}.${field}' would refuse it: give the uppercase alphabetic code of the currency these amounts ` +
      'are in (for example USD). Refused before the database was opened or any row was read.',
  ) as Error & { code: string; status: number; httpStatus: number; field: string };
  err.code = 'INVALID_FIELD';
  err.status = 400;
  err.httpStatus = 400;
  err.field = field;
  throw err;
}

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
 * `os migrate record-currency-codes` — the explicit backfill of the currency
 * code owed by rows stored before an existing amount field was switched to
 * `currencyMode: 'record'` (ADR-0144, ruling 6492000994, letter B).
 *
 * Such a row holds an amount beside a blank code: it displays as a plain
 * number, falls into the `null` group of a grouped aggregate and sits outside
 * every currency-paired filter until it holds a code. The metadata save that
 * makes the switch answers 409 `destructive_change` naming this command.
 *
 * The command is the shell; the walk, its refusals and its report are
 * `@objectstack/objectql`'s `backfillRecordCurrencyCodes` — the split
 * `os migrate summary-nulls` has with `summary-backfill.ts`. The code is the
 * operator's `--code`, ⛔ never derived (ADR-0144 D8 rule 4). Dry run by
 * default (writes no row), `--apply` to write; idempotent, so re-running and
 * reading a clean report is the verification. No `sys_migration` flag is
 * recorded: nothing gates on the run.
 *
 * Organizations (ADR-0144 Open item 13, ruling 6670707546 item A): each one
 * has its own home currency, so `--org <id>` fills one organization's rows.
 * On a database whose rows belong to more than one organization, a run with
 * neither `--org` nor `--all-organizations` is refused before any write
 * (exit 1), and the refusal lists each organization's codeless row count;
 * `--all-organizations` is the explicit way to write the one code everywhere.
 * A database whose rows belong to one organization runs as it always did.
 * The scope, the refusal and the counts are the engine function's; this
 * command parses the flags and prints.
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
export default class MigrateRecordCurrencyCodes extends Command {
  static override description =
    'Write a currency code into the rows of a record-mode currency field that hold an amount and no code — the ' +
    'rows stored before the field was switched to currencyMode record. The code is the one you give; nothing is ' +
    'derived. Dry run by default; --apply writes.';

  static override examples = [
    '$ os migrate record-currency-codes --object opportunity --field amount --code USD',
    '$ os migrate record-currency-codes --object opportunity --field amount --code USD --org org_emea --apply',
    '$ os migrate record-currency-codes --object opportunity --field amount --code USD --all-organizations --apply',
    '$ os migrate record-currency-codes --object opportunity --field amount --code USD --apply --yes --json',
  ];

  static override flags = {
    'database-url': Flags.string({
      description: 'Database URL to migrate (defaults to $OS_DATABASE_URL / the project DB)',
      env: 'OS_DATABASE_URL',
    }),
    object: Flags.string({ description: 'The object whose rows are backfilled', required: true }),
    field: Flags.string({
      description: 'The record-mode currency field (currencyConfig.currencyMode record) whose rows owe a code',
      required: true,
    }),
    code: Flags.string({
      description:
        'The ISO 4217 code to write, uppercase (e.g. USD). Written into every row with an amount and a blank code; ' +
        'a row that holds a code is never touched. A code that is not ISO 4217 is refused before the database is opened',
      required: true,
    }),
    org: Flags.string({
      description:
        'Fill only this organization\'s rows (its id). Required when the rows belong to more than one organization, ' +
        'because each organization has its own home currency',
      exclusive: ['all-organizations'],
    }),
    'all-organizations': Flags.boolean({
      description: 'Write the one code into the codeless rows of every organization, explicitly',
      default: false,
      exclusive: ['org'],
    }),
    apply: Flags.boolean({
      description: 'Write the code (default is a read-only dry run)',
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
    const { flags } = await this.parse(MigrateRecordCurrencyCodes);
    const timer = createTimer();
    const apply = flags.apply;

    if (!flags.json) printHeader('Migrate · record-currency-codes');

    // `--code` first: before the occupancy probe, the `--apply` prompt and the boot.
    try {
      refuseNonMemberCurrencyCode(flags.object, flags.field, flags.code);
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

    // Occupancy gate, as `summary-nulls`: probed before boot and before the prompt.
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
      const scope = flags.org !== undefined
        ? ` in organization ${flags.org}`
        : flags['all-organizations'] ? ' in EVERY organization' : '';
      const ok = await confirm(
        chalk.bold(
          `\nWrite ${flags.code} as the currency code of every ${flags.object}.${flags.field} amount stored ` +
            `without one${scope}, on this database? [y/N] `,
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
        extraPlugins: await buildDataMigrationPlugins(),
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
      const engine: RecordCurrencyBackfillEngine & { getConfigs?(): Record<string, unknown> } =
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

      const { backfillRecordCurrencyCodes, formatRecordCurrencyBackfillReport } = await import('@objectstack/objectql');

      // In JSON mode keep stdout parseable — route warnings to stderr.
      const logger = flags.json
        ? { info: (m: string) => console.error(m), warn: (m: string) => console.error(m) }
        : { info: (m: string) => printInfo(m), warn: (m: string) => printWarning(m) };

      const report = await runWithSealedObjects({
        command: 'os migrate record-currency-codes',
        own: this.own,
        candidates: [flags.object],
        apply,
        sealerStopped: flags['sealer-stopped'],
        jsonOutput: flags.json,
        databaseUrl: flags['database-url'],
        warn: (line) => logger.warn(line),
        walk: ({ engine, apply, rehearsal }) => backfillRecordCurrencyCodes(engine, rehearsal ? QUIET : logger, {
          object: flags.object,
          field: flags.field,
          code: flags.code,
          apply,
          organizationId: flags.org,
          ...(flags['all-organizations'] ? { allOrganizations: true } : {}),
          maxRecords: flags['max-records'],
        }),
      });
      stack = this.own.stack;
      // While an installed app could not be read, or the host config could not be loaded, what that app
      // declares is missing from this answer, so it never says there is nothing to do (`verifiedRunIncomplete`).
      const incomplete = verifiedRunIncomplete(stack.composition, `No ${report.object}.${report.field} amount without its currency code was found`, unloadable);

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
        if (report.failures.length > 0 || sealedRowsFail(report)) this.exit(1);
        return;
      }

      printReportedDatabase(stack);
      printInstalledPackages(stack.composition, 'Its objects were not read.');
      console.log('');
      // The report's dry-run line claims no row or table; on a SQLite file the
      // read-only boot's connect may still have switched the journal mode (its
      // header, no row), so the line is followed by the note naming the switch.
      const journalNote = !report.applied && report.codeless > 0
        && describeDriverSqliteFile(stack.driver?.config) !== undefined
        ? ` ${JOURNAL_MODE_SWITCH_NOTE}`
        : '';
      console.log(`${withoutCleanAnswer(formatRecordCurrencyBackfillReport(report), incomplete).join('\n')}${journalNote}`);
      console.log('');

      printSealedRows(report);
      if (report.failures.length > 0) {
        printError(`${report.failures.length} row(s) could not be written — re-run to finish them.`);
      } else if (sealedRowsFail(report)) {
        printWarning(SEALED_ROWS_LEFT);
      } else if (report.truncated) {
        // The cap cut the walk short: neither "done" nor "nothing to do" is known.
        printWarning(
          `Walk incomplete — ${report.scannedRecords} row(s) examined, ${report.codeless} codeless` +
            (apply ? `, ${report.written} written` : '') +
            '. Re-run without --max-records (or with a higher one) to finish.',
        );
      } else if (apply && report.written > 0) {
        printSuccess(
          `Wrote ${report.code} on ${report.written} row(s). ` +
            'Re-run any time — it only ever revisits rows whose code is still blank.',
        );
      } else if (!apply && report.codeless > 0) {
        printInfo(`Dry run only — ${report.codeless} row(s) would get ${report.code}. Re-run with --apply.`);
      } else if (incomplete !== null) {
        printWarning(incomplete.answer);
      } else {
        printSuccess(`Nothing to backfill — every ${report.object}.${report.field} amount has its currency code.`);
      }
      console.log(chalk.dim(`  ${timer.display()}`));
      console.log('');
      if (report.failures.length > 0 || sealedRowsFail(report)) this.exit(1);
    } catch (error: any) {
      if (isExitSignal(error)) throw error;
      // The refusal of an unscoped run over several organizations carries each one's counts.
      const organizations: OrganizationCounts[] | undefined =
        Array.isArray(error?.organizations) ? error.organizations : undefined;
      if (flags.json) {
        await emitJson(
          { error: error.message, ...errorCodeFields(error), ...skippedSchemaSyncField(stack), ...(organizations ? { organizations } : {}) },
          0,
          { compact: true },
        );
        this.exit(1);
      }
      if (organizations) {
        // The refusal follows the boot, so on a SQLite file the journal-mode note follows it too.
        const refusedNote = describeDriverSqliteFile(stack.driver?.config) !== undefined ? ` ${JOURNAL_MODE_SWITCH_NOTE}` : '';
        printError(`${error.message}${refusedNote}`);
        for (const org of organizations) {
          console.log(`  organization ${org.organizationId ?? '(none)'}: ${org.codeless} codeless row(s) of ${org.scannedRecords} scanned`);
        }
        printInfo(
          'Re-run with --org <id> for each organization, with the code its rows are in, ' +
            'or with --all-organizations to write this one code into all of them.',
        );
        this.exit(1);
      }
      // `INVALID_FIELD` is the backfill refusing the field before its walk
      // ("Refused before the walk read or wrote any row."; the code was judged
      // before the boot, so it is refused there only if that judge drifts). The boot
      // above ran first, so on a SQLite file the note naming a journal-mode
      // switch follows, as on `summary-nulls`.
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
