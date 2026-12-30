// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { Command, Flags } from '@oclif/core';
import chalk from 'chalk';
import { createInterface } from 'node:readline';
import { STACK_TIER_PRESETS } from '@objectstack/core';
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
import { StorageNameMapping, SystemFieldName } from '@objectstack/spec/system';
import { sealerStoppedFlag } from '../../utils/audit-seal-lock.js';
import { printSealedRows, sealedRowsFail } from '../../utils/blank-sealed-objects.js';
import { bootSchemaStack, type SchemaStack } from '../../utils/schema-migrate.js';
import { printReportedDatabase, reportedDatabase } from '../../utils/declared-default-database.js';
import { pluginEnvironmentId } from '../../utils/plugin-install.js';
import { OwnBoot, QUIET, SEALED_ROWS_LEFT } from '../../utils/sealed-object-run.js';
import { fillWithSealedRecords, sameReachAs } from '../../utils/sealed-owning-companies.js';
import { describeUnloadableHostConfig } from '../../utils/schema-migration-plugins.js';
import {
  flushBeforeWriting,
  installedPackagesOf,
  printInstalledPackages,
  REWRITE_SKIPPED_SCHEMA_SYNC_NOTE,
  rewritingBoot,
  skippedSchemaSyncField,
  verifiedRunIncomplete,
  verifiedRunRefusal,
  withoutCleanAnswer,
} from '../../utils/installed-packages-reading.js';
import { OCCUPANCY_HINT, probeMigrationTarget } from '../../utils/migrate-occupancy-gate.js';
import { describeOccupancy, JOURNAL_MODE_SWITCH_NOTE } from '../../utils/sqlite-occupancy.js';
import { absentTableReads } from '../../utils/absent-table-reads.js';
import { describeDriverSqliteFile } from '../../utils/connection-display.js';
import { buildDataMigrationPlugins } from '../../utils/data-migration-plugins.js';
// Type-only: the engine package itself is loaded lazily below.
import type { OwningCompanyBackfillEngine } from '@objectstack/objectql';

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

/** The objects a company is read from. Without them every record would read as undecidable. */
const COMPANY_SOURCES = ['sys_organization', 'sys_user', 'sys_business_unit'];
const NO_BUSINESS_UNITS =
  'This composition carries no business units, so the company of a record cannot be read. `os serve` composes them when an '
  + 'auth secret is set and the `auth` tier is on, or the host config does: run this with the environment, `--preset` and '
  + '`--dev` the deployment boots with.';

/** The plugins `os plugin install` installed here, as this run leaves them out: the `installedPlugins` member of its `--json`. */
interface InstalledPluginsLeftOut {
  /** The installations file, which follows `OS_HOME`, the environment and the project directory. */
  readonly file: string;
  /** Those the server loads and this run does not. A disabled one and one that waits for its uninstall it does not load either. */
  readonly leftOut: ReadonlyArray<{ id: string; version: string }>;
  /** Why the file could not be read, or `null`. `leftOut` says nothing then. */
  readonly unread: string | null;
}

/** The `incomplete` of a run that left installed plugins out, or could not read which there are. */
const INSTALLED_PLUGINS_NOT_COMPOSED = 'installed_plugins_not_composed';

/** Read from the installations file alone: no plugin is imported, verified or removed. */
async function readInstalledPluginsLeftOut(): Promise<InstalledPluginsLeftOut> {
  const { installedPluginDisabledIds, loadPluginInstallations, pluginInstallationsFile } = await import('@objectstack/runtime');
  const environmentId = pluginEnvironmentId();
  const file = pluginInstallationsFile(environmentId);
  try {
    const active = loadPluginInstallations(environmentId).filter(({ status }) => status !== 'uninstall-pending');
    const disabled = active.length > 0 ? installedPluginDisabledIds(environmentId) : new Set<string>();
    return { file, leftOut: active.filter(({ id }) => !disabled.has(id)).map(({ id, version }) => ({ id, version })), unread: null };
  } catch (error) {
    return { file, leftOut: [], unread: error instanceof Error ? error.message : String(error) };
  }
}

/** What a person reads of them, the first line first; nothing when none was left out. The warning before a write adds `more`. */
function describeInstalledPluginsLeftOut({ file, leftOut, unread }: InstalledPluginsLeftOut, more = ''): string[] {
  if (unread !== null) {
    return ['Which plugins `os plugin install` installed here could not be read, so the answer of this command is INCOMPLETE. A record '
      + `made from a record of one of them can get its owner's company, for good.${more} The error: ${unread}`];
  }
  if (leftOut.length === 0) return [];
  return [
    `${leftOut.length} plugin(s) installed by \`os plugin install\` (${file}) are left out of this command, so its answer is `
      + 'INCOMPLETE where one of them declares an object: its records are not examined, and a record made from one of them '
      + `can get its owner's company, for good.${more}`,
    ...leftOut.map(({ id, version }) => `${id}@${version}`),
  ];
}

/** Added while there is still time to stop: the dry run counts per object and company what `--apply` writes. */
const DRY_RUN_FIRST = ' A dry run (without --apply) shows what would be written: how many records of each object get which company.';

/**
 * `os migrate owning-companies`: write the company into the records that were
 * there before the platform wrote one (ADR-0117).
 *
 * Only a create marks a record with its company, so after an upgrade every older
 * record is empty. The run decides each as a create would today, from its source
 * document, its master or its present owner. What it does, in which order and
 * what the write leaves alone is described at the engine half,
 * `@objectstack/objectql`'s `owning-company-backfill.ts`.
 *
 * Dry run by default (writes no row at all), `--apply` to write. Run again, it
 * reads only the records that still have no company, so a run that was stopped
 * goes on where it ended.
 *
 * ## No `--object` and no `--max-records`
 *
 * A record takes the company of the record it was made from. A run told to leave
 * that object out, or to stop halfway through it, would find no company there and
 * give the later record its owner's, for good. So a run covers every object.
 *
 * For the same reason `--apply` is refused while an installed app could not be
 * read: what is made from that app's records would get its owner's company. The
 * dry run goes on over what loads, names the app, and never answers "nothing to
 * fill". A host config that cannot be loaded, and a composition without business
 * units, refuse both. No deployment flag is recorded: nothing depends on the run.
 *
 * A plugin `os plugin install` installed is not composed here. The answer names
 * each one and calls itself incomplete; `--apply` also names them before the
 * prompt and the first write, because what it then writes from a plugin's record
 * is for good. It is not refused over them,
 * unlike an app that could not be read: a version of that app can be installed
 * that loads, and no version of a plugin is composed, so a refusal would leave
 * such a deployment without the command.
 *
 * ## A sealed record
 *
 * One of an object that declares `lifecycle.seal` is amended before it is
 * written, or refused (ADR-0154 D7): `../../utils/sealed-owning-companies.ts`.
 * A company that was sealed empty stands in clear, so that record is refused.
 */
export default class MigrateOwningCompanies extends Command {
  static override description =
    'Write the company into records created before the platform recorded one (owning_company_id): from the source ' +
    'document, the master record or the present owner. Dry-run by default; --apply writes.';

  static override examples = [
    '$ os migrate owning-companies',
    '$ os migrate owning-companies --apply',
    '$ os migrate owning-companies --apply --yes --json',
  ];

  static override flags = {
    'database-url': Flags.string({
      description: 'Database URL to migrate (defaults to $OS_DATABASE_URL / the project DB)',
      env: 'OS_DATABASE_URL',
    }),
    apply: Flags.boolean({
      description: 'Write the companies (default is a read-only dry run)',
      default: false,
    }),
    yes: Flags.boolean({ char: 'y', description: 'Skip the --apply confirmation prompt', default: false }),
    force: Flags.boolean({
      description: 'Apply even when another process is using the database (SQLite occupancy check)',
      default: false,
    }),
    dev: Flags.boolean({
      description: 'Compose as `os serve --dev` does: the config\'s devPlugins, the development .env files, and a '
        + 'development boot for the auth secret\'s fallback. Pass it when the deployment boots with --dev (`os dev`).',
    }),
    preset: Flags.string({
      description: 'Compose as `os serve --preset` does: the tier preset the stack falls back to when it declares '
        + 'no tiers. Pass what the deployment boots with.',
      options: Object.keys(STACK_TIER_PRESETS),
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
    const { flags } = await this.parse(MigrateOwningCompanies);
    const timer = createTimer();
    const apply = flags.apply;
    // In JSON mode keep stdout parseable — route warnings to stderr.
    const logger = flags.json
      ? { info: (m: string) => console.error(m), warn: (m: string) => console.error(m) }
      : { info: (m: string) => printInfo(m), warn: (m: string) => printWarning(m) };
    const warnOfPlugins = ([first, ...plugins]: string[]): void => {
      if (first === undefined) return;
      logger.warn(first);
      for (const plugin of plugins) {
        const line = `      • ${plugin}`;
        if (flags.json) console.error(line);
        else console.log(chalk.yellow(line));
      }
    };

    if (!flags.json) printHeader('Migrate · owning-companies');

    // Before the boot (afterwards our own pool is what the probe finds) and before the prompt.
    const occupancy = await probeMigrationTarget(flags['database-url'], { dev: flags.dev === true });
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
        ? `--force: ${describeOccupancy(occupancy)} Filling anyway: a record that process gives a company meanwhile keeps it.`
        : `${describeOccupancy(occupancy)} The dry run below writes no row or table, but its counts may shift while that process is running. ${JOURNAL_MODE_SWITCH_NOTE}`);
    }
    if (occupancy.status === 'unknown' && !flags.json) {
      printWarning(`Could not check whether the database is in use — ${occupancy.detail}`);
    }

    // Before the prompt and before any write. The probe above has loaded the project's .env files, which can name the environment.
    if (apply) warnOfPlugins(describeInstalledPluginsLeftOut(await readInstalledPluginsLeftOut(), DRY_RUN_FIRST));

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
      const ok = await confirm(chalk.bold(
        '\nWrite the company into every record that has none and can be decided, from today\'s owners and source documents, on this database? [y/N] ',
      ));
      if (!ok) {
        printInfo('Aborted — no changes made.');
        return;
      }
    }

    if (!flags.json) {
      printStep(apply ? 'Booting data stack (APPLY mode)…' : 'Booting data stack (dry run)…');
    }

    const serveFlags = { dev: flags.dev === true, ...(flags.preset ? { preset: flags.preset } : {}) };
    let stack: SchemaStack;
    try {
      // The dry run boots read-only; `--apply` holds the schema DDL back and runs
      // it before it writes, so that the column is there. Where the transport cannot
      // hold DDL back, both boot with the schema sync skipped (`rewritingBoot`).
      let refused = null as ReturnType<typeof verifiedRunRefusal>;
      const booted = await this.own.start(async () => {
        const up = await bootSchemaStack({
          jsonOutput: flags.json,
          databaseUrl: flags['database-url'],
          composeHostStack: true,
          // Organizations and people (auth) and business units (sharing): the served platform brings them.
          composeServedPlatform: true,
          serveFlags,
          composeInstalledPackages: true,
          composeDeclaredDatasources: true,
          extraPlugins: await buildDataMigrationPlugins(),
          ...rewritingBoot(apply),
        });
        // Without the host config not even the business units are known, so a dry run has no answer either.
        const unloadable = describeUnloadableHostConfig(up.composition, { noDdlExecuted: true });
        refused = apply || unloadable !== null
          ? verifiedRunRefusal(up.composition, 'a record made from one of theirs would get its owner\'s company instead, for good.',
              unloadable, 'Nothing was written.')
          : null;
        return refused === null ? flushBeforeWriting(up, apply) : up;
      });
      if (refused !== null) {
        await this.own.stop();
        if (flags.json) {
          await emitJson({ ...refused, ...skippedSchemaSyncField(booted), installedPackages: installedPackagesOf(booted.composition) }, 0, { compact: true });
        } else {
          printInstalledPackages(booted.composition, 'Its tables are not walked.');
          printError(refused.message);
        }
        this.exit(1);
        return;
      }
      stack = booted;
    } catch (error: any) {
      if (isExitSignal(error)) throw error;
      if (flags.json) { await emitJson({ error: error.message, ...errorCodeFields(error) }, 0, { compact: true }); this.exit(1); }
      printError(error.message || String(error));
      this.exit(1);
      return;
    }

    // Before any work: a missing column or table is what then ends the walk. The later boots of a run answer the same.
    const skippedSync = skippedSchemaSyncField(stack);
    if (!flags.json && stack.schemaSync === 'skipped') printWarning(REWRITE_SKIPPED_SCHEMA_SYNC_NOTE);

    try {
      const engine: OwningCompanyBackfillEngine = stack.kernel.getService('objectql');
      if (typeof engine?.getConfigs !== 'function') throw new Error('No ObjectQL engine on this stack.');
      if (COMPANY_SOURCES.some((object) => !engine.getObject(object))) {
        if (flags.json) await emitJson({ error: 'business_units_not_composed', message: NO_BUSINESS_UNITS, ...skippedSync }, 0, { compact: true });
        else printError(NO_BUSINESS_UNITS);
        this.exit(1);
        return;
      }
      // A walk over no app object reads like a clean database, so it is refused.
      if (!Object.keys(engine.getConfigs()).some((name) => !name.startsWith('sys_'))) {
        throw new Error(
          'No app objects are loaded, so the walk would examine nothing. ' +
            'Run "os build" in your project root first (the migration reads dist/objectstack.json), then re-run.',
        );
      }

      const { backfillOwningCompanies, formatOwningCompanyBackfillReport } = await import('@objectstack/objectql');

      // The walk is over this boot's objects, as this boot declares them, also where it runs on the sealed objects'
      // boot: that one holds the objects of the host's installed plugins too, whose tables this run brings nowhere.
      const schemas = engine.getConfigs();
      const schemaOf = (object: string): unknown => engine.getObject(object);
      const refuseIfLost = sameReachAs(stack.kernel, Object.keys(schemas));

      const report = await fillWithSealedRecords({
        command: 'os migrate owning-companies',
        own: this.own,
        candidates: Object.keys(schemas),
        apply,
        sealerStopped: flags['sealer-stopped'],
        jsonOutput: flags.json,
        databaseUrl: flags['database-url'],
        serveFlags,
        warn: (line) => logger.warn(line),
        fill: async ({ stack, engine, apply, objects }, handOver) => {
          // The first pass, on the command's own boot, only learns what the run would write.
          const rehearsal = handOver !== undefined && objects === undefined;
          refuseIfLost(stack.kernel);
          // The read-only boot creates no table: one that is not there holds no record.
          // Nor does it add a column: the tables that still lack this one hold empty records only.
          // An --apply added both before it read anything, also where this pass only decides.
          // Where the boot skipped the schema sync nothing is known to be lacking: such a read fails, in both modes.
          const lacking = new Set(flags.apply ? [] : stack.pendingSchemaWork
            .filter(({ kind, columns }) => kind === 'add_columns' && columns.includes(SystemFieldName.OWNING_COMPANY_ID))
            .map(({ table }) => table));
          const lacksColumn = (object: string): boolean =>
            lacking.has(StorageNameMapping.resolveTableName(schemaOf(object) as never));
          const reads = absentTableReads(stack, schemaOf);
          const filled = await backfillOwningCompanies({
            getObject: schemaOf,
            getConfigs: () => schemas,
            find: (object, options) => reads.rows(object, () => engine.find(object, options)),
            updateEach: (object, entries, options) => engine.updateEach(object, entries, options),
          }, rehearsal ? QUIET : logger, {
            apply,
            columnAbsent: lacksColumn,
            handOver,
          });
          if (!rehearsal) reads.notice(flags.json === true);
          return filled;
        },
      });
      stack = this.own.stack;

      // What the walk could not read: an installed app. (A host config that does not load was refused above.)
      const incomplete = verifiedRunIncomplete(stack.composition, 'No record without a company found', null);
      const installedPlugins = await readInstalledPluginsLeftOut();
      const pluginLines = describeInstalledPluginsLeftOut(installedPlugins);
      const covered = incomplete === null && pluginLines.length === 0;

      if (flags.json) {
        await emitJson({
          database: reportedDatabase(stack).database,
          // On a transport that cannot hold DDL back, no table or column was created or looked for.
          ...skippedSync,
          installedPackages: installedPackagesOf(stack.composition),
          // Why the walk does not cover the whole deployment, or `null`.
          incomplete: incomplete?.error ?? (covered ? null : INSTALLED_PLUGINS_NOT_COMPOSED),
          installedPlugins,
          apply,
          report,
          duration: timer.elapsed(),
        });
        if (report.failures.length > 0 || sealedRowsFail(report)) this.exit(1);
        return;
      }

      printReportedDatabase(stack);
      printInstalledPackages(stack.composition, 'Its tables were not walked.');
      warnOfPlugins(pluginLines);
      console.log('');
      // The report ends "no record or table was written"; on a SQLite file the
      // connect may still have switched the journal mode, which is its header.
      const journalNote = !report.applied && report.empty > 0
        && describeDriverSqliteFile(stack.driver?.config) !== undefined
        ? ` ${JOURNAL_MODE_SWITCH_NOTE}`
        : '';
      // While the run is incomplete, its closing answer takes the place of the body's clean line.
      console.log(`${withoutCleanAnswer(formatOwningCompanyBackfillReport(report), covered ? null : {}).join('\n')}${journalNote}`);
      console.log('');

      printSealedRows(report);
      if (report.failures.length > 0) {
        printError(`${report.failures.length} record(s) ${apply ? 'could not be written. Re-run to finish them' : 'would not be written'}.`);
      } else if (sealedRowsFail(report)) {
        printWarning(SEALED_ROWS_LEFT);
      } else if (apply && report.written > 0) {
        printSuccess(`Wrote the company of ${report.written} record(s).`);
      } else if (incomplete !== null) {
        printWarning(report.empty > 0 ? incomplete.refused : `${incomplete.answer} ${incomplete.refused}`);
      } else if (!apply && report.decided > 0) {
        printInfo(`Dry run only: ${report.decided} record(s) would get a company. Re-run with --apply.`);
      } else if (report.duplicates.length > 0) {
        printWarning(`Nothing to write: ${report.duplicates.length} record(s) hold a number their company already uses`
          + `${report.undecided > 0 ? `, and ${report.undecided} have no company that can be decided` : ''}.`);
      } else if (report.undecided > 0) {
        printWarning(`Nothing to write: ${report.undecided} record(s) have no company and none can be decided.`);
      } else if (!covered) {
        printWarning('No record without a company found in what was examined, which leaves out the installed plugins (see above).');
      } else {
        printSuccess('Nothing to fill.');
      }
      console.log(chalk.dim(`  ${timer.display()}`));
      console.log('');
      if (report.failures.length > 0 || sealedRowsFail(report)) this.exit(1);
    } catch (error: any) {
      if (isExitSignal(error)) throw error;
      if (flags.json) { await emitJson({ error: error.message, ...errorCodeFields(error), ...skippedSync }, 0, { compact: true }); this.exit(1); }
      printError(error.message || String(error));
      this.exit(1);
    } finally {
      await this.own.stop();
    }
  }
}
