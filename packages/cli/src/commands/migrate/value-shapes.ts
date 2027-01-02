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
  errorCodeFields,
  isExitSignal,
} from '../../utils/format.js';
import { bootSchemaStack, compositionBeforeWriting } from '../../utils/schema-migrate.js';
import { printReportedDatabase, reportedDatabase } from '../../utils/declared-default-database.js';
import { describeUnloadableHostConfig } from '../../utils/schema-migration-plugins.js';
import {
  dataInUseUnseen,
  engineWithinReach,
  externalNames,
  installedPackagesOf,
  namedNotRead,
  printInstalledPackages,
  flushBeforeWriting,
  refuseWithoutAppObjects,
  type BootedSchema,
  mayHaveCreatedTables,
  REWRITE_SKIPPED_SCHEMA_SYNC_NOTE,
  rewritingBoot,
  skippedSchemaSyncField,
  unexaminedFields,
  withExternalApart,
  unreachedInProject,
  verifiedRunIncomplete,
  verifiedRunRecordedOver,
  verifiedRunRefusal,
  withUnexaminedNamed,
} from '../../utils/installed-packages-reading.js';
import { buildDataMigrationPlugins } from '../../utils/data-migration-plugins.js';
import { isNarrowedRun, narrowedFlagNote, refuseUndeclaredObjects } from '../../utils/migrate-object-scope.js';
import { formatWithheldColumns, withheldColumns } from '../../utils/migrate-withheld-columns.js';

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
 * `os migrate value-shapes` — the ADR-0104 D1 non-media value-shape gate
 * (#3438), the sibling of `os migrate files-to-references` (#3617).
 *
 * Scans every stored reference (`lookup` / `master_detail` / `user` / `tree`)
 * and structured-JSON (`location` / `address` / `composite` / `repeater` /
 * `record` / `vector`) value against the contract the write path enforces, and
 * — on an `--apply` run finding zero violations — records the deployment-level
 * `adr-0104-value-shapes` flag. That flag, never the platform version, is what
 * turns strict enforcement of those classes on for THIS deployment.
 *
 * [#21644] Only a run over every object records it. A run narrowed by
 * `--object` reads only the named objects, so it records no flag and says so;
 * and a name the deployment does not declare is refused (`OBJECT_NOT_FOUND`)
 * rather than scanned as nothing (`utils/migrate-object-scope.ts`).
 *
 * The apps installed on the deployment (`os package install`, Setup) are
 * composed as the served boot registers them, and their tables are scanned. A
 * full-scope `--apply` is refused, naming the app, while one of them could not
 * be read: the flag would vouch for tables the scan never read. The refusal is
 * given on a boot that writes nothing, before the boot that may create tables.
 * With neither a config nor a compiled artifact the installed apps are scanned
 * alone, and `--apply` is refused while the database holds rows in a table that
 * nothing composed declares: they may be a project's, run from elsewhere. Where
 * an object made in Studio is loaded too, that `--apply` is not refused over such a
 * table, nor over an app this release does not load or whose own datasource cannot
 * be connected: it does the rest, names what it did not examine, records no verified
 * run and exits 1. An install record that cannot be read at all is refused there too.
 *
 * [#46275] With a project, an object whose datasource cannot be connected closes
 * the gate in the same way, where it has a field this scan covers: it is left out,
 * named, and never read elsewhere. [#47951] An object of a datasource declared
 * external is not examined and stops nothing: no `os migrate` boot connects one, and
 * the run names it. A table that holds rows and that nothing declares is named, and the run is
 * recorded: an app since uninstalled may have left it.
 *
 * ## No backfill, deliberately
 *
 * Unlike its sibling this run rewrites nothing. The file migration converts
 * legacy values because the platform narrowed that storage form and therefore
 * owes the conversion; a malformed `location` is application data whose correct
 * value only its author knows. So this reports and prescribes, and the operator
 * fixes and re-runs until it is green.
 *
 * The happy consequence: with nothing to convert, `--apply`'s only write is the
 * flag row, so #3617's invariant is trivially preserved — a dry run changes
 * nothing, and whether a run changed this deployment's posture never depends on
 * what the run found.
 *
 * ## Why it is not gated on the file migration's flag
 *
 * That flag attests that file values were migrated and their ownership
 * reconciled. It says nothing about whether a `lookup` id or a `location`
 * payload is well formed. Reusing it here would be borrowing evidence for a
 * fact it does not cover — see the ADR's 2026-07-27 amendment.
 */
export default class MigrateValueShapes extends Command {
  static override description =
    'Scan stored reference and structured-JSON field values against the ADR-0104 value contract. ' +
    'Read-only; --apply records the deployment-level migration flag when a scan of every object finds zero violations.';

  static override examples = [
    '$ os migrate value-shapes',
    '$ os migrate value-shapes --apply',
    '$ os migrate value-shapes --apply --yes --json',
    '$ os migrate value-shapes --object contact --object account',
  ];

  static override flags = {
    'database-url': Flags.string({
      description: 'Database URL to scan (defaults to $OS_DATABASE_URL / the project DB)',
      env: 'OS_DATABASE_URL',
    }),
    apply: Flags.boolean({
      description:
        'Record the deployment migration flag when the scan passes (the scan itself is always read-only). ' +
        'Only a run without --object records it',
      default: false,
    }),
    yes: Flags.boolean({ char: 'y', description: 'Skip the --apply confirmation prompt', default: false }),
    object: Flags.string({
      description:
        'Restrict to this object (repeatable; default: every object with a covered field). A narrowed run records ' +
        'no deployment flag, and a name the deployment does not declare is refused',
      multiple: true,
    }),
    'max-records': Flags.integer({
      description:
        'Safety bound on records scanned per object — exceeding it truncates the scan and fails the gate',
    }),
    json: Flags.boolean({ description: 'Output as JSON (implies non-interactive; requires --yes to apply)' }),
  };

  async run(): Promise<void> {
    const { flags } = await this.parse(MigrateValueShapes);
    const timer = createTimer();
    const apply = flags.apply;
    const narrowed = isNarrowedRun(flags.object);

    if (!flags.json) printHeader('Migrate · value-shapes');

    // No occupancy gate, unlike the file migration: that command rewrites rows,
    // so a second writer on the same SQLite file is a real hazard. This one only
    // reads. A concurrent writer can still move the counts under us, which the
    // scan reports honestly rather than pretending to have frozen the database.

    if (apply && !flags.yes) {
      if (flags.json || !process.stdin.isTTY) {
        if (flags.json) {
          await emitJson({ error: 'confirmation_required', hint: 'pass --yes' }, 0, { compact: true });
          this.exit(1);
          return;
        }
        printWarning(
          narrowed
            ? 'Apply mode was asked for, but a run narrowed by --object records no deployment flag. ' +
                'Re-run with --yes to confirm, or run without --apply to preview.'
            : 'Apply mode records this deployment\'s migration flag, which turns on strict value-shape ' +
                'enforcement. Re-run with --yes to confirm, or run without --apply to preview.',
        );
        this.exit(1);
        return;
      }
      const ok = await confirm(
        chalk.bold(
          narrowed
            ? '\nScan the named object(s)? A run narrowed by --object records no deployment flag. [y/N] '
            : '\nRecord the value-shape migration flag on this database if the scan passes? [y/N] ',
        ),
      );
      if (!ok) {
        printInfo('Aborted — nothing recorded.');
        return;
      }
    }

    if (!flags.json) {
      printStep(apply ? 'Booting data stack (APPLY mode)…' : 'Booting data stack (scan only)…');
    }

    // The flag vouches for every table, the installed apps' included. Asked
    // twice: before the writing boot, when nothing was written, and after it,
    // when its schema flush may have created missing tables and columns.
    type Composition = Awaited<ReturnType<typeof compositionBeforeWriting>>;
    const refusal = (composition: Composition, beforeWriting: boolean, booted: BootedSchema = {}) =>
      apply && !narrowed
        ? verifiedRunRefusal(composition, 'their tables cannot be scanned, and the flag would vouch for them.',
            describeUnloadableHostConfig(composition, { noDdlExecuted: beforeWriting }),
            beforeWriting
              ? 'Nothing was written.'
              : 'No flag was recorded, and no table was scanned'
                + (mayHaveCreatedTables(booted) ? '; the boot before this check may have created missing tables and columns.' : '.'))
        : null;
    const refuse = async (
      refused: { error: string; message: string },
      composition: Composition,
      booted: BootedSchema = {},
    ): Promise<void> => {
      if (flags.json) {
        await emitJson({ ...refused, ...skippedSchemaSyncField(booted), installedPackages: installedPackagesOf(composition) }, 0, { compact: true });
      } else {
        printInstalledPackages(composition, 'Its tables are not scanned.');
        printError(refused.message);
      }
      this.exit(1);
    };

    let stack;
    try {
      // The deployment's composition with the apps installed on it, whose
      // datasources are connected as `os serve` connects them. Without a config
      // or a compiled artifact the installed apps are composed alone.
      const composed = {
        jsonOutput: flags.json,
        databaseUrl: flags['database-url'],
        composeHostStack: true,
        composeInstalledPackages: true,
        composeDeclaredDatasources: true,
        connectSetupDatasources: true,
      };
      if (apply && !narrowed) {
        const composition = withExternalApart(await compositionBeforeWriting(composed));
        const refused = refusal(composition, true);
        if (refused !== null) { await refuse(refused, composition); return; }
      }
      // [#21391] The scan boots READ-ONLY, the boot `os migrate plan`
      // takes: `deferSchemaDdl` holds schema DDL back on every SQL datasource,
      // and `readOnlyProbe` keeps a missing sqlite file from being created.
      // `--apply` holds its DDL back too and runs it before it reads or writes
      // (`rewritingBoot`, `flushBeforeWriting`): the tables must exist then, and
      // only a boot that holds DDL back binds an installed app's objects to the
      // driver, so their JSON columns read back as JSON, not as the stored text.
      stack = await withUnexaminedNamed(await flushBeforeWriting(await bootSchemaStack({
        ...composed,
        extraPlugins: await buildDataMigrationPlugins(),
        ...rewritingBoot(apply),
      }), apply), async (engine) => {
        // The scan's own choice of objects, asked with no row.
        const { scanValueShapes } = await import('@objectstack/objectql');
        const noRows = { getObject: (name: string) => engine.getObject(name), getConfigs: () => engine.getConfigs(), find: async () => [] };
        return (await scanValueShapes(noRows, { info: () => {}, warn: () => {} })).scannedObjects;
      });
    } catch (error: any) {
      if (isExitSignal(error)) throw error;
      if (flags.json) { await emitJson({ error: error.message, ...errorCodeFields(error) }, 0, { compact: true }); this.exit(1); }
      printError(error.message || String(error));
      this.exit(1);
      return;
    }

    // Before any work: a declared column or table the database lacks can end the walk, so the note is printed first.
    if (!flags.json && stack.schemaSync === 'skipped') printWarning(REWRITE_SKIPPED_SCHEMA_SYNC_NOTE);

    try {
      const engine: any = stack.kernel.getService('objectql');
      if (typeof engine?.getObject !== 'function') {
        throw new Error('No ObjectQL engine on this stack — cannot scan.');
      }
      // An empty scan is indistinguishable from a clean one, and this command's
      // verdict is what authorises strict enforcement — so refuse to run when no
      // app metadata is loaded (missing artifact / wrong directory) rather than
      // "verify" a database the scan never actually looked at.
      const loadedObjects: string[] =
        typeof engine.getConfigs === 'function' ? Object.keys(engine.getConfigs()) : [];
      refuseWithoutAppObjects(stack.composition, loadedObjects, 'scan');
      // [#21644] The scan keeps only the candidates it covers, so a name this
      // registry does not declare would be dropped without a word and the run
      // would read as clean. Refused here, against the set the scan draws from.
      refuseUndeclaredObjects(flags.object, loadedObjects);
      // Asked again of what this boot read: the ledger may have changed since.
      const refused = refusal(stack.composition, false, stack);
      if (refused !== null) { await refuse(refused, stack.composition, stack); return; }

      const { scanValueShapes, valueShapeScanPassed, formatValueShapeScanReport } =
        await import('@objectstack/objectql');

      // In JSON mode keep stdout parseable — route scan warnings to stderr.
      const logger = flags.json
        ? { info: (m: string) => console.error(m), warn: (m: string) => console.error(m) }
        : { info: (m: string) => printInfo(m), warn: (m: string) => printWarning(m) };

      // [#21529] Not asked: the scan's read-only boot measured which tables
      // exist, and a table that does not exist stores no value to check. The
      // scan reads through this view, which answers such a table with its true
      // contents (no rows) without issuing the read. Read anyway, every covered
      // object on a fresh project was "unreadable", the gate closed, and the
      // scan exited 1 over data that does not exist. `--apply` flushed the held-back DDL, so
      // there every table exists and every read is real.
      // ⛔ Only a table the boot measured absent: any other refused read still
      // lands in `unreadableObjects` and still closes the gate.
      const notStored = new Set<string>();
      // Not an object whose datasource could not be connected either: the answer names it.
      const within = engineWithinReach(engine, stack.composition);
      const scanView = {
        getObject: (name: string) => engine.getObject(name),
        ...(typeof engine.getConfigs === 'function' ? { getConfigs: () => within.getConfigs() } : {}),
        find: (object: string, options: Record<string, unknown>) => {
          if (!apply && stack.tableAbsent(object)) {
            notStored.add(object);
            return Promise.resolve([]);
          }
          return within.find(object, options);
        },
      };

      const report = await scanValueShapes(scanView, logger, {
        objects: flags.object,
        maxRecordsPerObject: flags['max-records'],
      });
      // [#46275] Data in use that the scan did not see closes the gate, as an unreadable object does.
      const unseen = (narrowed ? null : dataInUseUnseen(stack.composition)) ?? unreachedInProject(stack.composition, flags.object);
      const clean = valueShapeScanPassed(report);
      const passed = clean && unseen === null;
      // [#30626] The scan reads the served fold, so a field a disabled
      // package's extension adds is not scanned. Every such field is named
      // (the scan's own column rule is the engine's, not exported).
      const withheld = withheldColumns(engine, flags.object);
      const notStoredLine = notStored.size > 0
        ? `${notStored.size} scanned object(s) have no table in this database yet, so nothing is stored in ` +
            `them and they were not read: ${[...notStored].sort().join(', ')}.`
        : null;

      // The flag write is the ONLY write this command makes, and only on an
      // apply run that passed. A failing apply run still records — deliberately:
      // it stamps `blocking` and clears `verified_at`, so a deployment whose data
      // has regressed closes its own gate rather than coasting on an old pass.
      //
      // [#21644] ⛔ Never on a run narrowed by `--object`, passing or failing:
      // the flag attests every object's stored data, and this run read only the
      // named ones. A flag an earlier full-scope run recorded is left as it was.
      let flag: unknown = null;
      const narrowedNote = isNarrowedRun(flags.object)
        ? narrowedFlagNote('value-shapes', flags.object, apply)
        : null;
      if (apply && !narrowed) {
        const { recordDataMigrationRun } = await import('@objectstack/platform-objects/system');
        const { VALUE_SHAPES_MIGRATION_ID } = await import('@objectstack/spec/system');
        flag = await recordDataMigrationRun(engine, {
          migrationId: VALUE_SHAPES_MIGRATION_ID,
          passed,
          blocking: report.blocking,
          advisory: 0,
          applied: true,
          // Passed as an OBJECT — `recordDataMigrationRun` serialises it.
          details: {
            scannedObjects: report.scannedObjects.length,
            scannedRecords: report.scannedRecords,
            fields: report.findings.length,
            truncated: report.truncated,
            unreadableObjects: report.unreadableObjects,
            ...(unseen === null ? {} : { notExamined: unseen }),
            ...(externalNames(stack.composition).length > 0 ? { externalObjects: externalNames(stack.composition) } : {}),
          },
        });
        if (typeof engine.invalidateDataMigrationFlags === 'function') {
          engine.invalidateDataMigrationFlags();
        }
      }

      // A host config that could not be loaded leaves the answer as incomplete as an unread app does.
      const incomplete = verifiedRunIncomplete(stack.composition, 'No violation found',
        describeUnloadableHostConfig(stack.composition));
      const recordedOver = verifiedRunRecordedOver(stack.composition,
        'No violation found in what was scanned: recorded the deployment flag, and reference and structured-JSON value shapes are now enforced on this deployment.');

      if (flags.json) {
        if (notStoredLine) logger.info(notStoredLine);
        if (narrowedNote) logger.info(narrowedNote);
        await emitJson({
          database: reportedDatabase(stack).database,
          installedPackages: installedPackagesOf(stack.composition),
          ...skippedSchemaSyncField(stack),
          // What the scan did not cover, or `null`. A full-scope `--apply` is refused over it
          // (`verifiedRunRefusal`), or ends without a verified run (`dataInUseUnseen`), or names a leftover table.
          incomplete: incomplete?.error ?? null,
          ...unexaminedFields(stack.composition),
          apply,
          // [#21644] Recorded in the document, so a narrowed run cannot be
          // mistaken for a full one (the shape `os migrate duplicates` keeps).
          filter: narrowed ? { objects: flags.object } : null,
          scan: report,
          withheldColumns: withheld,
          gatePassed: passed,
          flag,
          duration: timer.elapsed(),
        });
        if (!passed) this.exit(1);
        return;
      }

      printReportedDatabase(stack);
      printInstalledPackages(stack.composition, 'Its tables were not scanned.');
      console.log('');
      console.log([...formatValueShapeScanReport(report), ...formatWithheldColumns(withheld)].join('\n'));
      console.log('');
      if (notStoredLine) printInfo(notStoredLine);

      if (narrowedNote) {
        const unreached = namedNotRead(stack.composition, flags.object);
        if (passed && unreached !== null) printWarning(`Not scanned: ${unreached}. No violation found in any other object named (${timer.elapsed()}).`);
        else if (passed) printSuccess(`Scan clean over the named object(s) (${timer.elapsed()}).`);
        else if (clean) printError(`Not scanned: ${unseen}. No violation found in any other object named.`);
        else printError('Scan found violations — fix the values named above, then re-run.');
        printInfo(narrowedNote);
        if (!passed) this.exit(1);
      } else if (passed && apply && recordedOver !== null) {
        printWarning(`${recordedOver} (${timer.elapsed()})`);
      } else if (passed && apply) {
        printSuccess(
          `Scan clean — recorded the deployment flag. Reference and structured-JSON value shapes ` +
            `are now enforced on this deployment (${timer.elapsed()}).`,
        );
      } else if (passed && incomplete !== null) {
        printWarning(`${incomplete.answer} ${incomplete.refused} (${timer.elapsed()})`);
      } else if (passed) {
        printSuccess(`Scan clean (${timer.elapsed()}). Re-run with --apply to record the flag and enforce.`);
      } else if (clean) {
        printError(`No violation found in what was scanned, but ${unseen?.replace(/\.$/, '')}.`);
        printInfo(apply ? 'The deployment flag records no verified run, and the gate stays closed.' : incomplete?.refused ?? '');
        this.exit(1);
      } else if (apply) {
        printError('Scan found violations — the flag records the failure and the gate stays closed.');
        printInfo('Fix the values named above and re-run; nothing is converted for you.');
        this.exit(1);
      } else if (incomplete !== null) {
        printError(`Scan found violations — fix them, then re-run. ${incomplete.refused}`);
        this.exit(1);
      } else {
        printError('Scan found violations — fix them, then re-run with --apply.');
        this.exit(1);
      }
    } catch (error: any) {
      // [#21391] `this.exit(1)` above is how a failed gate leaves, and it
      // throws oclif's ExitError: rethrown, never re-reported. Caught here, it
      // printed a second `--json` document (`{"error":"EEXIT: 1"}`) after the
      // scan's own — the shape `summary-nulls` and `files-to-references`
      // already guard against. A scan with unreadable objects fails the gate.
      // (A table the read-only boot measured absent is not one of them since
      // #21529: it is answered from that measurement, above, never read.)
      if (isExitSignal(error)) throw error;
      if (flags.json) { await emitJson({ error: error.message, ...errorCodeFields(error), ...skippedSchemaSyncField(stack) }, 0, { compact: true }); this.exit(1); }
      printError(error.message || String(error));
      this.exit(1);
    } finally {
      await stack.shutdown();
    }
  }
}
