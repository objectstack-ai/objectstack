// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { Command, Flags } from '@oclif/core';
import chalk from 'chalk';
import { bindSecurityCatalogReader, createSecurityCatalogReader, STACK_TIER_PRESETS } from '@objectstack/core';
import type { RecordReachChange, RecordReachPerson, RecordReachReport, RecordReachUnit } from '@objectstack/plugin-security';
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
import { describeUnloadableHostConfig } from '../../utils/schema-migration-plugins.js';
import { absentTableReads } from '../../utils/absent-table-reads.js';
import { probeMigrationTarget } from '../../utils/migrate-occupancy-gate.js';
import { describeOccupancy, JOURNAL_MODE_SWITCH_NOTE } from '../../utils/sqlite-occupancy.js';

/** What a deployment composed without the security plugin is told. */
const NO_SECURITY_PLUGIN =
  'This composition carries no security plugin, so the positions and permission sets people hold cannot be read. '
  + '`os serve` composes it when an auth secret is set and the `auth` tier is on, or the host config does: run this with '
  + 'the environment, `--preset` and `--dev` the deployment boots with.';

const unitList = (units: readonly RecordReachUnit[]): string =>
  units.length > 0 ? units.map((unit) => unit.name).join(', ') : 'no unit (their own records)';

/** The lines one change is reported in. */
function changeLines(change: RecordReachChange): string[] {
  return [
    `${change.access} ${change.objects.join(', ')}`,
    `  reach before: ${unitList(change.reachBefore)}`,
    `  reach after:  ${unitList(change.reachAfter)}`,
    ...(change.gained.length > 0 ? [`  ${chalk.yellow('+')} ${unitList(change.gained)}`] : []),
    ...(change.lost.length > 0 ? [`  ${chalk.yellow('-')} ${unitList(change.lost)}`] : []),
    ...change.repairs.map((repair) => `  ${chalk.dim('→')} ${repair.text}`),
  ];
}

/** One person, as the report names them. */
function personLine(person: RecordReachPerson): string {
  const who = person.name ?? person.email ?? person.userId;
  return `${chalk.bold(who)}${person.name && person.email ? ` <${person.email}>` : ''} ${chalk.dim(`(${person.organization})`)}`;
}

/**
 * `os migrate record-depth` — list the people whose record reach changes under
 * the rule that a post's record depth (`readScope` / `writeScope`) applies in
 * the business unit the post is anchored to, and a post without a unit in the
 * person's own units (ADR-0057 D1, ADR-0090 Addendum).
 *
 * Read-only, its only form. Run it against the deployment's database before
 * upgrading. Per person, object and read/write it compares the units reached
 * when one depth covers all of the person's units ("reach before") with the
 * units reached when each depth applies where it is held ("reach after"), and
 * lists every difference in either direction with the units by name and what to
 * do about it: give the assignment its unit, assign the same position in the
 * other unit, or replace a direct grant with a position. The comparison and
 * the limits it states are `buildRecordReachReport`'s
 * (`@objectstack/plugin-security`), whose "after" is the same function the
 * server answers with.
 *
 * The deployment is composed as `os serve` composes it, so the permission sets
 * are the ones the server serves; `--preset` and `--dev` are `serve`'s two
 * flags that move that composition. The boot is the family's read-only one
 * (deferred DDL, no seed, no file brought into existence).
 *
 * Exit status: 0 when the list was made, whether or not it names anyone; 1
 * when it could not be made.
 */
export default class MigrateRecordDepth extends Command {
  static override description =
    'List the people whose record reach changes when each post\'s record depth applies in the post\'s own business '
    + 'unit, with the units and what to do about each. Read-only: writes nothing. Run before upgrading.';

  static override examples = [
    '$ os migrate record-depth',
    '$ os migrate record-depth --json',
    '$ os migrate record-depth --database-url postgres://localhost/app',
  ];

  static override flags = {
    'database-url': Flags.string({
      description: 'Database to examine (defaults to $OS_DATABASE_URL / the project DB)',
      env: 'OS_DATABASE_URL',
    }),
    json: Flags.boolean({ description: 'Output the machine-readable result as JSON.' }),
    preset: Flags.string({
      description: 'Compose as `os serve --preset` does: the tier preset the stack falls back to when it declares '
        + 'no tiers. Pass what the deployment boots with.',
      options: Object.keys(STACK_TIER_PRESETS),
    }),
    dev: Flags.boolean({
      description: 'Compose as `os serve --dev` does: the config\'s devPlugins, the development .env files, and a '
        + 'development boot for the auth secret\'s fallback. Pass it when the deployment boots with --dev (`os dev`).',
    }),
  };

  async run(): Promise<void> {
    const { flags } = await this.parse(MigrateRecordDepth);
    const timer = createTimer();
    const json = flags.json === true;
    if (!json) printHeader('Migrate · record-depth');

    // Probed before the boot, whose own pool the probe would find afterwards.
    const occupancy = await probeMigrationTarget(flags['database-url'], { dev: flags.dev === true });
    if (!json) {
      if (occupancy.status === 'busy') printWarning(`${describeOccupancy(occupancy)} This list writes no row or table. ${JOURNAL_MODE_SWITCH_NOTE}`);
      if (occupancy.status === 'unknown') printWarning(`Could not check whether the database is in use — ${occupancy.detail}`);
      printStep('Composing the deployment (read-only)…');
    }

    let stack;
    try {
      stack = await bootSchemaStack({
        jsonOutput: json,
        ...(flags['database-url'] ? { databaseUrl: flags['database-url'] } : {}),
        composeHostStack: true,
        // The auth family (organizations, members, users) and sharing (business
        // units) beside the security plugin: the list reads all three.
        composeServedPlatform: true,
        composeAuthGatedSecurity: true,
        serveFlags: { dev: flags.dev === true, ...(flags.preset ? { preset: flags.preset } : {}) },
        deferSchemaDdl: true,
        readOnlyProbe: true,
      });
    } catch (error: any) {
      if (json) await emitJson({ error: error.message, ...errorCodeFields(error) }, 0, { compact: true });
      else printError(error.message || String(error));
      this.exit(1);
      return;
    }

    // Collected rather than thrown: `this.exit()` raises an oclif ExitError.
    let exitCode = 0;
    try {
      exitCode = await this.report(stack, json, timer);
    } catch (error: any) {
      if (isExitSignal(error)) throw error;
      exitCode = 1;
      if (json) await emitJson({ error: error.message, ...errorCodeFields(error) }, 0, { compact: true });
      else printError(error.message || String(error));
    } finally {
      await stack.shutdown();
    }
    if (exitCode !== 0) this.exit(exitCode);
  }

  /** Make the list on the booted stack and print it; answers the exit status. */
  private async report(
    stack: Awaited<ReturnType<typeof bootSchemaStack>>,
    json: boolean,
    timer: { elapsed: () => number; display: () => string },
  ): Promise<number> {
    const refuse = async (error: string, message: string): Promise<number> => {
      if (json) await emitJson({ error, message }, 0, { compact: true });
      else printError(message);
      return 1;
    };
    // Either leaves the permission sets incomplete, and an incomplete list reads as "nobody".
    const unloadable = describeUnloadableHostConfig(stack.composition);
    if (unloadable !== null) return refuse('host_config_unloadable', unloadable);
    const engine = stack.kernel.getService('objectql') as Record<string, any>;
    const read = ['sys_user_position', 'sys_business_unit', 'sys_member'];
    if (read.some((object) => engine.registry?.getObject?.(object) === undefined)) return refuse('security_plugin_not_composed', NO_SECURITY_PLUGIN);

    const { buildRecordReachReport, RECORD_REACH_NOT_COVERED } = await import('@objectstack/plugin-security');
    const reads = absentTableReads(stack);
    // The plugin binds its catalog reader when it starts; this boot starts no plugin.
    const metadata = stack.kernel.getService('metadata');
    bindSecurityCatalogReader(engine, createSecurityCatalogReader({ registry: engine.registry, metadata }));
    const report: RecordReachReport = reads.absent('sys_user_position')
      ? { checked: 0, people: [], notCovered: RECORD_REACH_NOT_COVERED }
      : await buildRecordReachReport({ ql: engine, metadata });

    if (json) {
      reads.notice(true);
      await emitJson({
        database: stack.dbLabel,
        hostConfig: stack.composition.hostConfigPath,
        checked: report.checked,
        changed: report.people.length,
        people: report.people,
        notCovered: report.notCovered,
        duration: timer.elapsed(),
      });
      return 0;
    }

    printInfo(`Database: ${chalk.white(stack.dbLabel)}`);
    if (stack.composition.hostConfigPath) printInfo(`Host config: ${chalk.white(stack.composition.hostConfigPath)}`);
    reads.notice(false);
    printInfo('Reach before: one depth over all of a person\'s units. Reach after: each depth in the unit it is held at.');
    console.log('');
    for (const person of report.people) {
      console.log(`• ${personLine(person)}`);
      for (const change of person.changes) for (const line of changeLines(change)) console.log(`    ${line}`);
      console.log('');
    }
    console.log(chalk.bold('Not covered by this list:'));
    for (const line of report.notCovered) console.log(chalk.dim(`  • ${line}`));
    console.log('');
    const checked = `${report.checked} with an assignment that names a unit checked`;
    if (report.people.length === 0) printSuccess(`Nobody's reach changes (${checked}) ${chalk.dim(`(${timer.display()})`)}`);
    else printWarning(`The reach of ${report.people.length} changes (${checked}). Nothing was written ${chalk.dim(`(${timer.display()})`)}`);
    return 0;
  }
}
