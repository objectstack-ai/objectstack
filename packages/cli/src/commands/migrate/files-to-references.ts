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
  type ErrorCodeFields,
} from '../../utils/format.js';
import { StandardErrorCode } from '@objectstack/spec/api';
import { sealerStoppedFlag } from '../../utils/audit-seal-lock.js';
import { printSealedRows, sealedRowsFail } from '../../utils/blank-sealed-objects.js';
import { bootSchemaStack, compositionBeforeWriting, type SchemaStack, type SqlDriverLike } from '../../utils/schema-migrate.js';
import { engineOf, OwnBoot, QUIET, runWithSealedObjects, SEALED_ROWS_LEFT, type SealedRunPass } from '../../utils/sealed-object-run.js';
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
  verifiedRunIncomplete,
  verifiedRunRecordedOver,
  verifiedRunRefusal,
  withUnexaminedNamed,
} from '../../utils/installed-packages-reading.js';
import { OCCUPANCY_HINT, probeMigrationTarget } from '../../utils/migrate-occupancy-gate.js';
import { describeOccupancy, JOURNAL_MODE_SWITCH_NOTE } from '../../utils/sqlite-occupancy.js';
import { buildDataMigrationPlugins } from '../../utils/data-migration-plugins.js';
import { isNarrowedRun, narrowedFlagNote, refuseUndeclaredObjects } from '../../utils/migrate-object-scope.js';
import {
  describeFileColumnMoveRefusal,
  runFileColumnMove,
  type FileColumnMoveResult,
  type RawExec,
} from '../../utils/file-column-move.js';
import type { IObjectQLEngine, IStorageService } from '@objectstack/spec/contracts';
import { printReportedDatabase, reportedDatabase } from '../../utils/declared-default-database.js';
import type { MediaColumnMovePlan, MediaColumnMoveScan, SqlDialectName } from '@objectstack/driver-sql';

/**
 * What {@link MigrateFilesToReferences.runColumnStep} did, or declined to do.
 *
 * `skipped` and `failed` are deliberately separate: every skip is a stated,
 * non-failing reason (this command's subject is the backfill), and only a
 * column step that ran and could not finish fails the command — because that
 * is the one outcome that leaves storage an operator has to be told about.
 */
interface ColumnStepOutcome {
  skipped:
    | 'gate_not_passed'
    | 'narrowed_run'
    | 'no_sql_driver'
    | 'no_sql_seam'
    | 'driver_cannot_plan'
    | 'nothing_to_move'
    | null;
  failed: boolean;
  /** `sys_migration.columns_moved_at` as written, or `null` if it was not written. */
  stampedAt: string | null;
  /** Set when the columns moved and RECORDING that failed — a durability failure. */
  stampError?: string;
  /**
   * Set with `skipped: 'driver_cannot_plan'`: the driver's own refusal, in this
   * command's error-envelope shape (`{ error, code }`), so a `--json` consumer
   * reads it with the parser it already has for the command's failures.
   */
  planRefusal?: { error: string } & ErrorCodeFields;
  report: {
    /** The dialect of the columns' database; of each, joined, where they are in databases of more than one. */
    dialect: string;
    apply: boolean;
    blocking: number;
    outcomes: FileColumnMoveResult['outcomes'];
    refusals: MediaColumnMoveScan['refusals'];
    executedStatements: string[];
    recordable: boolean;
    /** Carried from the driver, because the renderer cannot `await import`. */
    rollbackNotes: readonly string[];
  } | null;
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

/** The file store of a pass that only learns what the run would write. */
const STORES_NOTHING = { upload: async (): Promise<void> => {} } as unknown as IStorageService;

/**
 * `os migrate files-to-references` — the ADR-0104 D3 data migration, with its
 * self-check gate (#3617).
 *
 * Converts legacy file-field values (inline metadata blobs, resolver URLs,
 * `data:` URIs) to owned `sys_file` references, reconciles the ownership
 * ledger against what records actually hold, and — on an `--apply` run whose
 * reconciliation reports zero blocking discrepancies — records the
 * deployment-level `adr-0104-file-references` flag. That flag (never the
 * platform version) is what later opens released-file collection (#3459) and
 * strict media value-shape enforcement (#3438) on this deployment.
 *
 * Dry run by default, and a dry run writes NO ROW — not conversions, not the
 * flag. Not run / not passed → files keep being retained forever: storage
 * cost, zero data loss.
 *
 * [#21644] Only a run over every object records the flag or moves the
 * columns. A run narrowed by `--object` converts the named objects' values and
 * stops there: the producer records no flag for it, and the column step, which
 * retypes every media column in the database on the strength of the gate,
 * does not run. A name the deployment does not declare is refused
 * (`OBJECT_NOT_FOUND`) rather than scanned as nothing.
 *
 * The apps installed on the deployment (`os package install`, Setup) are
 * composed as the served boot registers them, and their records are converted
 * and checked with the rest. A full-scope `--apply` is refused, naming the app,
 * while one of them could not be read: the flag would vouch for its records,
 * and the column step would retype its columns. The refusal is given on a boot
 * that writes nothing, before the boot that writes. With neither a config nor a
 * compiled artifact the installed apps are converted and checked alone, and
 * `--apply` is refused while the database holds rows in a table that nothing
 * composed declares: they may be a project's, run from elsewhere. Where an
 * object made in Studio is loaded too, that `--apply` is not refused over such a
 * table, nor over an app this release does not load or whose own datasource cannot
 * be connected: it does the rest, names what it did not examine, records no verified
 * run and exits 1. An install record that cannot be read at all is refused there too.
 *
 * [#46275] With a project, an object whose datasource cannot be connected closes
 * the gate in the same way, where it has a file field: it is left out, named, and
 * never read elsewhere. [#47951] An object of a datasource declared external is
 * not examined and stops nothing: no `os migrate` boot connects one, and the run
 * names it. A table that holds rows and that nothing declares is named, and the run is
 * recorded: an app since uninstalled may have left it.
 */
export default class MigrateFilesToReferences extends Command {
  static override description =
    'Migrate legacy file-field values to sys_file references and verify the ownership ledger (ADR-0104). ' +
    'Dry-run by default; --apply also records the deployment-level migration flag when the self-check of every ' +
    'object passes.';

  static override examples = [
    '$ os migrate files-to-references',
    '$ os migrate files-to-references --apply',
    '$ os migrate files-to-references --apply --yes --json',
    '$ os migrate files-to-references --object product --object article',
    '$ os migrate files-to-references --apply --force',
  ];

  static override flags = {
    'database-url': Flags.string({
      description: 'Database URL to migrate (defaults to $OS_DATABASE_URL / the project DB)',
      env: 'OS_DATABASE_URL',
    }),
    apply: Flags.boolean({
      description:
        'Write the conversions and record the deployment migration flag (default is a read-only dry run). ' +
        'Only a run without --object records the flag',
      default: false,
    }),
    yes: Flags.boolean({ char: 'y', description: 'Skip the --apply confirmation prompt', default: false }),
    force: Flags.boolean({
      description: 'Apply even when another process is using the database (SQLite occupancy check)',
      default: false,
    }),
    object: Flags.string({
      description:
        'Restrict to this object (repeatable; default: every object with a file field). A narrowed run converts ' +
        'but records no deployment flag and moves no column, and a name the deployment does not declare is refused',
      multiple: true,
    }),
    'max-records': Flags.integer({
      description:
        'Safety bound on records scanned per object — exceeding it truncates the scan and fails the gate',
    }),
    'include-unreferenced': Flags.boolean({
      description: 'Also sweep for committed files nothing references (advisory; extra full sys_file read)',
      default: false,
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
    const { flags } = await this.parse(MigrateFilesToReferences);
    const timer = createTimer();
    const apply = flags.apply;
    const narrowed = isNarrowedRun(flags.object);

    if (!flags.json) {
      printHeader('Migrate · files-to-references');
    }

    // Occupancy gate (#3917 follow-up) — this command rewrites ROWS, so a live
    // writer on the same SQLite file is at least as dangerous here as it is for
    // `os migrate apply`: both processes would be mutating the same records
    // with no coordination. Probed before boot (afterwards our own pool is what
    // the probe finds) and before the confirmation prompt, so an operator is
    // never asked to confirm something we are about to refuse.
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
      // A dry run writes no row, so it only ever warns — but it warns, because
      // the numbers it reports are a moving target while another process writes.
      printWarning(apply
        ? `--force: ${describeOccupancy(occupancy)} Converting anyway — the live process may write records mid-scan.`
        : `${describeOccupancy(occupancy)} The dry run below writes no row or table, but its counts may shift while that process is running. ${JOURNAL_MODE_SWITCH_NOTE}`);
    }
    if (occupancy.status === 'unknown' && !flags.json) {
      printWarning(`Could not check whether the database is in use — ${occupancy.detail}`);
    }

    // Confirmation gate — before boot, since an apply run starts writing as
    // it scans. The documented workflow is: dry-run first, then --apply.
    if (apply && !flags.yes) {
      if (flags.json || !process.stdin.isTTY) {
        if (flags.json) {
          await emitJson({ error: 'confirmation_required', hint: 'pass --yes' }, 0, { compact: true });
          this.exit(1);
        }
        printWarning('Apply mode rewrites record data. Re-run with --yes to confirm, or run without --apply to preview.');
        this.exit(1);
        return;
      }
      const ok = await confirm(
        chalk.bold(
          narrowed
            ? '\nConvert legacy file values of the named object(s) on this database? ' +
                'A run narrowed by --object records no deployment flag. [y/N] '
            : '\nConvert legacy file values and record the migration flag on this database? [y/N] ',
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

    // The flag and the column step vouch for every table, the installed apps'
    // included. Asked twice: before the writing boot, when nothing was written,
    // and after it, when its schema flush may have created missing tables and columns.
    type Composition = Awaited<ReturnType<typeof compositionBeforeWriting>>;
    const refusal = (composition: Composition, beforeWriting: boolean, booted: BootedSchema = {}) =>
      apply && !narrowed
        ? verifiedRunRefusal(composition, 'their records cannot be checked, and the flag and the column step would vouch for them.',
            describeUnloadableHostConfig(composition, { noDdlExecuted: beforeWriting }),
            beforeWriting
              ? 'Nothing was written.'
              : 'No value was converted, no column was moved and no flag was recorded'
                + (mayHaveCreatedTables(booted) ? '; the boot before this check may have created missing tables and columns.' : '.'))
        : null;
    const refuse = async (refused: { error: string; message: string }, composition: Composition, booted: BootedSchema = {}): Promise<void> => {
      if (flags.json) {
        await emitJson({ ...refused, ...skippedSchemaSyncField(booted), installedPackages: installedPackagesOf(composition) }, 0, { compact: true });
      } else {
        printInstalledPackages(composition, 'Its records are not converted or checked.');
        printError(refused.message);
      }
      this.exit(1);
    };

    let stack: SchemaStack;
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
      // [#21391] The dry run boots READ-ONLY, the boot `os migrate plan`
      // takes: `deferSchemaDdl` holds schema DDL back on every SQL datasource,
      // and `readOnlyProbe` keeps a missing sqlite file from being created.
      // `--apply` holds its DDL back too and runs it before it reads or writes
      // (`rewritingBoot`, `flushBeforeWriting`): the tables must exist then, and
      // only a boot that holds DDL back binds an installed app's objects to the
      // driver, so their JSON columns read back as JSON, not as the stored text.
      stack = await this.own.start(async () => withUnexaminedNamed(await flushBeforeWriting(await bootSchemaStack({
        ...composed,
        extraPlugins: await buildDataMigrationPlugins({ storage: true }),
        ...rewritingBoot(apply),
      }), apply), async (engine) => {
        // The check's own choice of objects, asked with no row.
        const { verifyFileReferences } = await import('@objectstack/service-storage');
        return (await verifyFileReferences({ getObject: (name: string) => engine.getObject(name), getConfigs: () => engine.getConfigs(), find: async () => [] })).scannedObjects;
      }, { fileFields: true }));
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
      let engine: any = stack.kernel.getService('objectql');
      if (typeof engine?.getObject !== 'function' || !engine.getObject('sys_file')) {
        throw new Error(
          'sys_file is not registered on this stack — the storage service objects are required. ' +
            'Ensure @objectstack/service-storage is installed, then re-run.',
        );
      }
      // An empty scan is indistinguishable from a clean one, and this command's
      // verdict is what later authorises irreversible behaviour — so refuse to
      // run when no app metadata is loaded (missing artifact / wrong directory)
      // rather than "verify" a database the scan never actually looked at.
      const loadedObjects: string[] =
        typeof engine.getConfigs === 'function' ? Object.keys(engine.getConfigs()) : [];
      refuseWithoutAppObjects(stack.composition, loadedObjects, 'scan');
      // [#21644] Before anything is converted: the scan keeps only the
      // candidates it covers, so a name this registry does not declare would
      // be dropped without a word, and the run would read as clean.
      refuseUndeclaredObjects(flags.object, loadedObjects);
      // Asked again of what this boot read, before the first conversion: the ledger may have changed since.
      const refused = refusal(stack.composition, false, stack);
      if (refused !== null) { await refuse(refused, stack.composition, stack); return; }
      const narrowedNote = isNarrowedRun(flags.object)
        ? narrowedFlagNote('files-to-references', flags.object, apply)
        : null;
      const storageOf = (walked: SchemaStack) => () => {
        try {
          // Canonical slot since #9683 (service-storage also registers the
          // deprecated `file-storage` alias with the same instance in v17).
          return walked.kernel.getService('storage');
        } catch {
          return null;
        }
      };

      const {
        runFilesToReferencesMigration,
        formatBackfillReport,
        formatFileReferenceReport,
      } = await import('@objectstack/service-storage');

      // In JSON mode keep stdout parseable — route migration warnings to stderr.
      const logger = flags.json
        ? { info: (m: string) => console.error(m), warn: (m: string) => console.error(m) }
        : { info: (m: string) => printInfo(m), warn: (m: string) => printWarning(m) };

      // An object whose datasource could not be connected is left out, and the answer names it.
      const migrate = (pass: SealedRunPass, leaveRecords: SealedRunPass['refused'] = []) =>
        runFilesToReferencesMigration(engineWithinReach(pass.engine, pass.stack.composition), storageOf(pass.stack), logger, {
          apply,
          objects: flags.object,
          maxRecordsPerObject: flags['max-records'],
          includeUnreferenced: flags['include-unreferenced'],
          leaveRecords,
          // [#46275] Data in use that the run did not see closes the gate. A narrowed run records nothing as it is.
          ...(narrowed ? {} : {
            notExamined: dataInUseUnseen(pass.stack.composition),
            externalObjects: externalNames(pass.stack.composition),
          }),
        });
      const result = await runWithSealedObjects({
        command: 'os migrate files-to-references',
        own: this.own,
        candidates: flags.object ?? loadedObjects,
        apply,
        sealerStopped: flags['sealer-stopped'],
        jsonOutput: flags.json,
        databaseUrl: flags['database-url'],
        plugins: { storage: true },
        warn: (line) => logger.warn(line),
        walk: (pass) => migrate(pass),
        // The conversion alone: the check, the flag and the column step are the whole deployment's.
        walkSealed: async ({ engine: sealing, stack: walked, apply: writes, objects, rehearsal, refused }) => {
          const { backfillFileReferences } = await import('@objectstack/service-storage');
          return backfillFileReferences(
            engineWithinReach(sealing, walked.composition),
            rehearsal && storageOf(walked)() ? () => STORES_NOTHING : storageOf(walked),
            rehearsal ? QUIET : logger,
            { apply: writes, objects: objects ?? flags.object, maxRecordsPerObject: flags['max-records'], leaveRecords: refused },
          );
        },
        // The bytes of a row that is then refused must not be uploaded.
        decideFirst: true,
        finish: async (pass, sealedRows, refused) => {
          const whole = await migrate(pass, refused);
          if (!apply) return whole;
          // The sealed rows' values are references by now, so this run read them as such.
          const actions = sealedRows.actions.filter((a) => a.kind === 'resolved_local_url' || a.kind === 'uploaded_inline_data');
          const { backfill } = whole;
          return {
            ...whole,
            backfill: {
              ...backfill,
              converted: backfill.converted + actions.length,
              alreadyReferences: Math.max(0, backfill.alreadyReferences - actions.length),
              actions: [...actions, ...backfill.actions],
            },
          };
        },
      });
      stack = this.own.stack;
      engine = engineOf(stack);

      // ── The COLUMN step (#15989, sequencing step 2 of ADR-0104's 2026-09-05 addendum) ──
      //
      // Runs only after the backfill and its self-check reported zero blocking
      // rows — the ruling's own "abort otherwise", and the reason it lives
      // here rather than in a command of its own: the gate's verdict is what
      // authorises it, and this is the only place that verdict exists.
      //
      // ⛔ The move and the arm flip are ONE act. Measured on SQLite: after
      // the columns are converted a JSON-arm driver still READS the migrated
      // column correctly but its next WRITE re-quotes. So `columns_moved_at`
      // is stamped in the same block that moved the columns, and only when
      // every one of them moved.
      const columnMove = await this.runColumnStep({
        stack,
        engine,
        apply,
        gatePassed: result.gatePassed,
        narrowed,
        json: flags.json,
      });

      // A host config that could not be loaded leaves the answer as incomplete as an unread app does.
      const incomplete = verifiedRunIncomplete(stack.composition, 'The self-check passed',
        describeUnloadableHostConfig(stack.composition));
      const recordedOver = verifiedRunRecordedOver(stack.composition,
        'Self-check passed over what was examined: deployment flag recorded (adr-0104-file-references), and media value shapes are now ENFORCED on this deployment.');

      if (flags.json) {
        if (narrowedNote) logger.info(narrowedNote);
        await emitJson({
          database: reportedDatabase(stack).database,
          installedPackages: installedPackagesOf(stack.composition),
          ...skippedSchemaSyncField(stack),
          // What the check did not cover, or `null`. A full-scope `--apply` is refused over it
          // (`verifiedRunRefusal`), or ends without a verified run (`dataInUseUnseen`), or names a leftover table.
          incomplete: incomplete?.error ?? null,
          ...unexaminedFields(stack.composition),
          apply,
          // [#21644] Recorded in the document, so a narrowed run cannot be
          // mistaken for a full one (the shape `os migrate duplicates` keeps).
          filter: narrowed ? { objects: flags.object } : null,
          backfill: {
            scannedObjects: result.backfill.scannedObjects,
            scannedRecords: result.backfill.scannedRecords,
            converted: result.backfill.converted,
            alreadyReferences: result.backfill.alreadyReferences,
            externalUrls: result.backfill.externalUrls,
            unresolvable: result.backfill.unresolvable,
            truncated: result.backfill.truncated,
            // already_id rows are the bulk and carry no action — report the rest
            actions: result.backfill.actions.filter((a) => a.kind !== 'already_id'),
          },
          verify: {
            scannedObjects: result.verify.scannedObjects,
            scannedRecords: result.verify.scannedRecords,
            heldReferences: result.verify.heldReferences,
            ownedFiles: result.verify.ownedFiles,
            counts: result.verify.counts,
            blocking: result.verify.blocking,
            ok: result.verify.ok,
            truncated: result.verify.truncated,
            issues: result.verify.issues,
          },
          gatePassed: result.gatePassed,
          gateFailures: result.gateFailures,
          // The rows of sealed objects that hold a legacy value, when there are any.
          ...(result.sealed ? { sealed: result.sealed } : {}),
          flag: result.flag,
          columnMove: columnMove.report,
          columnsMovedAt: columnMove.stampedAt,
          columnMoveRefused: columnMove.planRefusal ?? null,
          duration: timer.elapsed(),
        });
        if (!result.gatePassed || columnMove.failed || sealedRowsFail(result)) this.exit(1);
        return;
      }

      printReportedDatabase(stack);
      printInstalledPackages(stack.composition, 'Its records were not converted or checked.');
      console.log('');
      console.log(formatBackfillReport(result.backfill));
      console.log('');
      console.log(formatFileReferenceReport(result.verify));
      console.log('');
      printSealedRows({ applied: apply, sealed: result.sealed });
      if (sealedRowsFail(result)) printWarning(SEALED_ROWS_LEFT);

      if (narrowedNote) {
        // [#21644] Every sentence below would promise the flag or the
        // enforcement it turns on, and a narrowed run records neither.
        const unreached = namedNotRead(stack.composition, flags.object);
        if (!result.gatePassed) {
          for (const failure of result.gateFailures) printError(`Gate not passed: ${failure}`);
          printWarning('Fix the records listed above, then re-run.');
        } else if (unreached !== null) {
          printWarning(`Not converted or checked: ${unreached}. The self-check passed over any other object named.`);
        } else if (apply) {
          printSuccess('Self-check passed over the named object(s); their conversions are written.');
        } else if (result.backfill.converted > 0) {
          printInfo(
            `Dry run only — ${result.backfill.converted} value(s) would be converted. Re-run with --apply to convert.`,
          );
        } else {
          printInfo('Data in the named object(s) is already in reference form.');
        }
        printInfo(narrowedNote);
      } else if (result.gatePassed) {
        if (apply && recordedOver !== null) {
          printWarning(recordedOver);
        } else if (apply) {
          printSuccess(
            'Self-check passed — deployment flag recorded (adr-0104-file-references). ' +
              'Media value shapes are now ENFORCED on this deployment: a malformed ' +
              'file/image value is rejected rather than warned about. ' +
              '(Set OS_ALLOW_LAX_MEDIA_VALUES=1 to re-open leniency while diagnosing.)',
          );
        } else if (incomplete !== null) {
          printWarning(`${incomplete.answer} ${incomplete.refused}`);
        } else if (result.backfill.converted > 0) {
          printInfo(
            `Dry run only — ${result.backfill.converted} value(s) would be converted. ` +
              'Re-run with --apply to convert and record the deployment flag.',
          );
        } else {
          printInfo(
            'Data is already in reference form. Re-run with --apply to record the deployment flag.',
          );
        }
      } else {
        for (const failure of result.gateFailures) {
          printError(`Gate not passed: ${failure}`);
        }
        printWarning(
          apply
            ? 'The migration flag was recorded as NOT verified — collection and strict enforcement stay closed. Settle what is listed above and re-run.'
            : incomplete !== null
              ? `Settle what is listed above, then re-run. ${incomplete.refused}`
              : 'Fix the records listed above, then re-run (and finally with --apply).',
        );
      }
      this.renderColumnStep(columnMove, incomplete?.refused ?? null);

      console.log(chalk.dim(`  ${timer.display()}`));
      console.log('');
      if (!result.gatePassed || columnMove.failed || sealedRowsFail(result)) this.exit(1);
    } catch (error: any) {
      if (isExitSignal(error)) throw error;
      if (flags.json) { await emitJson({ error: error.message, ...errorCodeFields(error), ...skippedSchemaSyncField(stack) }, 0, { compact: true }); this.exit(1); }
      printError(error.message || String(error));
      this.exit(1);
    } finally {
      await this.own.stop();
    }
  }

  /**
   * The column step — plan, pre-check, move, stamp (#15989).
   *
   * Every early return is a NON-failure with a stated reason: this command's
   * subject is the backfill, and a deployment whose driver cannot plan a
   * column move is not a deployment whose backfill failed. The one thing that
   * fails the command is a column step that was asked to run, ran, and could
   * not finish — because that leaves storage the operator must be told about.
   */
  private async runColumnStep(args: {
    stack: Pick<SchemaStack, 'drivers'>;
    engine: unknown;
    apply: boolean;
    gatePassed: boolean;
    narrowed: boolean;
    json: boolean;
  }): Promise<ColumnStepOutcome> {
    const { stack, apply, gatePassed, narrowed, json } = args;

    if (!gatePassed) {
      // ⛔ The ruling's "abort unless backfill + verify report zero blocking".
      // Not an error of this step's own — the gate already reported why.
      return { skipped: 'gate_not_passed', failed: false, stampedAt: null, report: null };
    }
    if (narrowed) {
      // [#21644] ⛔ The move retypes EVERY single-value media column in the
      // database, and a narrowed gate vouched for the named objects only. Its
      // stamp also requires the verified flag a narrowed run does not record,
      // so running it here would move columns it then could not record.
      return { skipped: 'narrowed_run', failed: false, stampedAt: null, report: null };
    }
    // [#47191] Every database the objects are in, not the primary alone: the
    // stamp below speaks for the whole deployment, and every SQL driver of the
    // next boot takes its encoding from it.
    const planners = stack.drivers.filter((d) => typeof d.planMediaColumnMove === 'function');
    if (planners.length === 0) {
      return { skipped: 'no_sql_driver', failed: false, stampedAt: null, report: null };
    }

    const scan: Pick<MediaColumnMoveScan, 'plans' | 'refusals'> = { plans: [], refusals: [] };
    const homes = new Map<MediaColumnMovePlan, SqlDriverLike>();
    const dialects = new Set<SqlDialectName>();
    try {
      for (const driver of planners) {
        const own = await driver.planMediaColumnMove!();
        if (own.plans.length > 0 || own.refusals.length > 0) dialects.add(own.dialect);
        for (const plan of own.plans) homes.set(plan, driver);
        scan.plans.push(...own.plans);
        scan.refusals.push(...own.refusals);
      }
    } catch (error: any) {
      // [#19894] A driver that answers NOT_IMPLEMENTED cannot plan the move on
      // this datastore (the Turso remote face is the measured case). That is a
      // stated skip, and ⛔ never "nothing to move" nor a failed run: the
      // backfill and its self-check have already reported, and an `--apply`
      // run has already recorded the deployment flag, so letting the refusal
      // reach the outer `catch` would replace that whole report with a bare
      // error. Asked by the error's CODE, so any other throw is still a failure
      // and still takes the outer `catch`.
      if (error?.code !== StandardErrorCode.enum.NOT_IMPLEMENTED) throw error;
      return {
        skipped: 'driver_cannot_plan',
        failed: false,
        stampedAt: null,
        report: null,
        planRefusal: { error: error.message || String(error), ...errorCodeFields(error) },
      };
    }
    if (scan.plans.length === 0 && scan.refusals.length === 0) {
      return { skipped: 'nothing_to_move', failed: false, stampedAt: null, report: null };
    }

    // Lazily, at the point of use — ⛔ never a static value import of a driver
    // package in a command module (#5726).
    const { MEDIA_COLUMN_MOVE_ROLLBACK_NOTES } = await import('@objectstack/driver-sql');
    const { resolveSeedTenancyExec, normalizeRows } = await import('@objectstack/metadata-protocol');
    // Loud absence, never a silent success. A driver can expose an `execute`
    // that accepts every statement and performs none (#10677) — and "moved 3
    // columns" from a seam that ran nothing, followed by a `columns_moved_at`
    // stamp, is the worst report this command could produce: the driver would
    // then write bare ids into columns that never moved.
    // Asked of every database with a column to move, before the first statement.
    const seams = new Map<SqlDriverLike, RawExec>();
    for (const driver of new Set(homes.values())) {
      const exec = resolveSeedTenancyExec({ driver });
      const answers = exec
        ? await exec('select 1 as os_seam_probe')
            .then((r) => normalizeRows(r).length > 0)
            .catch(() => false)
        : false;
      if (!exec || !answers) {
        return { skipped: 'no_sql_seam', failed: false, stampedAt: null, report: null };
      }
      seams.set(driver, exec);
    }

    const run = await runFileColumnMove({
      scan,
      execOf: (plan) => seams.get(homes.get(plan)!)!,
      rows: normalizeRows,
      apply,
      onStatement: json ? undefined : (statement: string) => printStep(chalk.dim(statement)),
    });

    let stampedAt: string | null = null;
    let stampError: string | undefined;
    if (run.recordable) {
      try {
        const { recordFileColumnMove } = await import('@objectstack/platform-objects/system');
        const { FILE_REFERENCES_MIGRATION_ID } = await import('@objectstack/spec/system');
        stampedAt = await recordFileColumnMove(args.engine as any, FILE_REFERENCES_MIGRATION_ID);
      } catch (error: any) {
        // The columns MOVED and the ledger does not say so. That is a
        // durability degradation in the sense AGENTS.md names: the next boot
        // stays on the JSON arm and re-quotes its writes into a column that
        // has already been converted. It must fail the command.
        stampError = error?.message ?? String(error);
      }
    }

    const failed =
      run.outcomes.some((o) => o.status === 'failed') || stampError !== undefined;

    return {
      skipped: null,
      failed,
      stampedAt,
      stampError,
      report: {
        dialect: [...dialects].join(', '),
        rollbackNotes: MEDIA_COLUMN_MOVE_ROLLBACK_NOTES,
        apply: run.apply,
        blocking: run.blocking,
        outcomes: run.outcomes,
        refusals: run.refusals,
        executedStatements: run.executedStatements,
        recordable: run.recordable,
      },
    };
  }

  /**
   * The human-mode half of {@link runColumnStep}. JSON mode reports the same facts.
   * `applyRefused` says what a full-scope `--apply` waits for, when it would be refused.
   */
  private renderColumnStep(outcome: ColumnStepOutcome, applyRefused: string | null): void {
    if (outcome.skipped === 'gate_not_passed' || outcome.report === null) {
      if (outcome.skipped === 'narrowed_run') {
        printInfo(
          'Column step: not run — it moves every media column in the database, so only a run without ' +
            '--object authorises it.',
        );
      } else if (outcome.skipped === 'no_sql_driver') {
        printInfo(
          'Column step: not applicable — the ADR-0104 file-family column move is a SQL-driver step ' +
            'and no SQL driver is active here.',
        );
      } else if (outcome.skipped === 'no_sql_seam') {
        printWarning(
          'Column step: SKIPPED — the active driver exposes no usable raw SQL seam, so the media ' +
            'columns were neither inspected nor moved. The deployment stays on the JSON encoding.',
        );
      } else if (outcome.skipped === 'driver_cannot_plan') {
        printWarning(
          `Column step: NOT JUDGED — the active driver cannot plan the media column move here ` +
            `(${outcome.planRefusal?.code}), so the media columns were neither inspected nor moved ` +
            'and no column move was recorded. The deployment stays on the JSON encoding. ' +
            `The driver says: ${outcome.planRefusal?.error}`,
        );
      } else if (outcome.skipped === 'nothing_to_move') {
        printInfo('Column step: nothing to move — this datastore declares no single-value media column.');
      }
      return;
    }

    const report = outcome.report;
    console.log('');
    console.log(chalk.bold(`Column step · ${report.dialect}`));
    for (const o of report.outcomes) {
      const mark =
        o.status === 'moved' ? chalk.green('✓')
        : o.status === 'blocked' || o.status === 'failed' ? chalk.red('✗')
        : chalk.yellow('•');
      console.log(`${mark} ${chalk.bold(`${o.table}.${o.column}`)}  ${chalk.dim(`(${o.kind})`)}`);
      console.log(`    ${chalk.cyan(o.statement)}`);
      if (o.error) console.log(`    ${chalk.red(o.error)}`);
    }
    for (const refusal of report.refusals) {
      printWarning(`${refusal.table}.${refusal.column}: ${refusal.detail}`);
    }

    const refusal = describeFileColumnMoveRefusal({
      apply: report.apply,
      outcomes: report.outcomes,
      refusals: report.refusals,
      executedStatements: report.executedStatements,
      blocking: report.blocking,
      recordable: report.recordable,
    });
    console.log('');
    if (refusal) {
      printError(refusal);
    } else if (!report.apply) {
      printInfo(
        `Dry run — every abort pre-check passed and nothing was executed. ${report.outcomes.length} ` +
          `column(s) would move. ${applyRefused ?? 'Take a backup, then re-run with --apply.'}`,
      );
    } else if (outcome.stampError) {
      printError(
        `The columns MOVED but recording it failed (${outcome.stampError}). This deployment's ` +
          'driver will stay on the JSON encoding and re-quote its next write into a column that ' +
          'has already been converted — re-run this command to record it.',
      );
    } else if (outcome.stampedAt) {
      printSuccess(
        `Column step complete — ${report.outcomes.length} media column(s) moved to the bare-id ` +
          `encoding and recorded (sys_migration.columns_moved_at = ${outcome.stampedAt}). The SQL ` +
          'driver writes bare ids from its next boot, and keeps reading the legacy encoding.',
      );
    }

    if (refusal || report.outcomes.some((o) => o.status === 'failed')) {
      console.log('');
      console.log(chalk.bold('If it goes wrong:'));
      for (const note of report.rollbackNotes) console.log(`  ${chalk.dim('·')} ${note}`);
    }
  }
}
