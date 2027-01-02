// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { Command, Flags } from '@oclif/core';
import chalk from 'chalk';
import { bindSecurityCatalogReader, createSecurityCatalogReader, STACK_TIER_PRESETS } from '@objectstack/core';
import type { RecordReach, RecordReachChange, RecordReachOwner, RecordReachInput, RecordReachPerson, RecordReachReport, RecordReachUser } from '@objectstack/plugin-security';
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
import { previewedBoot } from '../../utils/previewed-boot.js';
import { printReportedDatabase, reportedDatabase } from '../../utils/declared-default-database.js';
import { describeUnloadableHostConfig } from '../../utils/schema-migration-plugins.js';
import { describeInstalledPackageNotRead, describeInstalledPackagesRead } from '../../utils/installed-packages-reading.js';
import { absentTableReads } from '../../utils/absent-table-reads.js';
import { probeMigrationTarget } from '../../utils/migrate-occupancy-gate.js';
import { describeOccupancy, JOURNAL_MODE_SWITCH_NOTE } from '../../utils/sqlite-occupancy.js';

/** What a deployment composed without the security plugin is told. */
const NO_SECURITY_PLUGIN =
  'This composition carries no security plugin, so the positions and permission sets people hold cannot be read. '
  + '`os serve` composes it when an auth secret is set and the `auth` tier is on, or the host config does: run this with '
  + 'the environment, `--preset` and `--dev` the deployment boots with.';

/** A reach in words: the units by name, the people below the person, or the whole organization. */
function reachText(reach: RecordReach): string {
  if (reach.organizationWide) return 'every record of the organization';
  const parts = [...reach.units.map((unit) => unit.name), ...(reach.reports ? ['everyone below them on the manager chain'] : [])];
  return parts.length > 0 ? parts.join(', ') : 'their own records';
}

/** The lines one change is reported in, on the side of what it gains or of what it loses. */
function changeLines(change: RecordReachChange, side: 'gained' | 'lost'): string[] {
  const moved = change[side];
  if (!moved) return [];
  // The advice for a change of both kinds stands once, beside what is lost.
  const repairs = side === 'lost' || !change.lost ? change.repairs : [];
  return [
    `${change.access} ${change.objects.join(', ')}`,
    `  reach before: ${reachText(change.reachBefore)}`,
    `  reach after:  ${reachText(change.reachAfter)}`,
    `  ${chalk.yellow(side === 'gained' ? '+' : '-')} ${reachText(moved)}`,
    ...repairs.map((repair) => `  ${chalk.dim('→')} ${repair.text}`),
  ];
}

/** One person, as the report names them. */
function personLine(person: RecordReachUser & { readonly organization: string | null }): string {
  const who = person.name ?? person.email ?? person.userId;
  return `${chalk.bold(who)}${person.name && person.email ? ` <${person.email}>` : ''}${person.organization === null ? '' : ` ${chalk.dim(`(${person.organization})`)}`}`;
}

/** The people one side of the list names, each with their changes on that side. */
function printSide(title: string, people: readonly RecordReachPerson[], side: 'gained' | 'lost'): void {
  if (!people.some((person) => person.changes.some((change) => change[side]))) return;
  console.log(chalk.bold(title));
  for (const person of people) {
    const lines = person.changes.flatMap((change) => changeLines(change, side));
    if (lines.length === 0) continue;
    console.log(`• ${personLine(person)}`);
    for (const line of lines) console.log(`    ${line}`);
    console.log('');
  }
}

const dayOf = (iso: string | null): string => (iso === null ? 'open' : `${iso.slice(0, 16).replace('T', ' ')} UTC`);

/** The people who own records and have a membership outside its dates. */
function printOwners(owners: readonly RecordReachOwner[]): void {
  if (owners.length === 0) return;
  console.log(chalk.bold(`People who own records, with a business unit membership outside its dates (${owners.length})`));
  console.log(chalk.dim('  A person\'s records are a unit\'s from the membership\'s Effective From until its Effective To, and only there.'));
  for (const owner of owners) {
    console.log(`• ${personLine(owner)}`);
    console.log(`    ${owner.unit.name}: ${owner.membership === 'ended' ? 'ended' : 'has not begun'}, from ${dayOf(owner.effectiveFrom)} to ${dayOf(owner.effectiveTo)}; in today: ${owner.inUnits.map((unit) => unit.name).join(', ') || 'no unit'}`);
    console.log(`    owns ${owner.records} record(s): ${owner.recordsByObject.map(({ object, records }) => `${object} ${records}`).join(', ')}`);
    if (owner.noLongerReachedBy.length === 0) console.log('    nobody loses reach to them');
    for (const person of owner.noLongerReachedBy) {
      const lost = (['read', 'write'] as const).flatMap((access) => (person[access].length > 0 ? [`${access} ${person[access].join(', ')}`] : []));
      console.log(`    ${chalk.yellow('-')} no longer reached by ${person.name ?? person.email ?? person.userId}: ${lost.join('; ')}`);
    }
    for (const repair of owner.repairs) console.log(`    ${chalk.dim('→')} ${repair.text}`);
    console.log('');
  }
}

/**
 * `os migrate record-depth` — list the people whose record reach changes under
 * the rule that a record depth (`readScope` / `writeScope`) is read post by
 * post: a unit depth applies in the business unit the post is anchored to, a
 * post without a unit in the person's own units, `own_and_reports` stands
 * beside another post's unit depth, and a write depth counts where its own post,
 * a direct grant or the `everyone` baseline grants a write (ADR-0057 D1,
 * ADR-0090 Addendum). A business unit membership counts within its dates, for
 * what it gives the person and for whose records are the unit's, and a unit that
 * is switched off gives its own people nothing.
 *
 * Before these rules a deployment without a hierarchy resolver left every such
 * depth at the person's own records; the resolver now comes with the platform,
 * so a depth that was declared there begins to apply. That is the side "before"
 * is read on unless `--resolver-before` says that a distribution's resolver was
 * running: a forgotten flag then lists too many people, never too few.
 *
 * Read-only, its only form. Run it against the deployment's database before
 * upgrading. Per person, object and read/write it compares what the version
 * without these rules reads for the person ("reach before") with what these rules
 * read ("reach after"), and lists every difference, what is gained first,
 * with the units by name and what to do about it: give the assignment its unit,
 * anchor it at a common parent unit, use a second position, or replace a direct
 * grant with a position, correct the dates of a membership, or switch a unit on.
 * A section of its own names the people who own records and have a membership
 * outside its dates, with the unit, the dates, the number of records on each
 * object and who no longer reaches them. Then it names the assignments without a unit that bring
 * a unit depth to a person who belongs to several units, whether or not that
 * person's reach changes, and, for information, the people whose posts bring
 * different depths in different units.
 * The comparison and the limits it states are `buildRecordReachReport`'s
 * (`@objectstack/plugin-security`), whose "after" is the same function the
 * server answers with.
 *
 * The deployment is composed as `os serve` composes it, so the permission sets
 * are the ones the server serves, those of the packages installed on the
 * deployment included. An installed package that could not be read is named,
 * and the list then says that it is incomplete. `--preset` and `--dev` are
 * `serve`'s two flags that move that composition. The boot is the family's
 * read-only one (deferred DDL, no seed, no file brought into existence).
 *
 * Exit status: 0 when the list was made, whether or not it names anyone; 1
 * when it could not be made.
 */
export default class MigrateRecordDepth extends Command {
  static override description =
    'List the people whose record reach changes when the record depths unit, unit_and_below and own_and_reports begin '
    + 'to apply on a deployment that had no hierarchy resolver, and when a record depth is read post by post, each in the post\'s own '
    + 'business unit, and a business unit membership counts within its dates: who gains, who loses, whose records leave '
    + 'a unit, and what to do about each. Read-only: writes nothing. Run before upgrading.';

  static override examples = [
    '$ os migrate record-depth',
    '$ os migrate record-depth --resolver-before',
    '$ os migrate record-depth --json',
    '$ os migrate record-depth --database-url postgres://localhost/app',
  ];

  static override flags = {
    'database-url': Flags.string({
      description: 'Database to examine (defaults to $OS_DATABASE_URL / the project DB)',
      env: 'OS_DATABASE_URL',
    }),
    'resolver-before': Flags.boolean({
      description: 'The version before the upgrade ran with a hierarchy resolver (a distribution\'s own), so the depths '
        + 'applied already. Without it the list takes every such depth as having left people at their own records.',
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
        // The packages installed on the deployment bring permission sets too.
        composeInstalledPackages: true,
        serveFlags: { dev: flags.dev === true, ...(flags.preset ? { preset: flags.preset } : {}) },
        ...previewedBoot(false),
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
      exitCode = await this.report(stack, json, timer, flags['resolver-before'] === true ? 'depths' : 'own_records');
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
    before: NonNullable<RecordReachInput['before']>,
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

    const { buildRecordReachReport, EMPTY_RECORD_REACH_REPORT } = await import('@objectstack/plugin-security');
    const reads = absentTableReads(stack, (object) => engine.registry?.getObject?.(object));
    // The plugin binds its catalog reader when it starts; this boot starts no plugin.
    const metadata = stack.kernel.getService('metadata');
    bindSecurityCatalogReader(engine, createSecurityCatalogReader({ registry: engine.registry, metadata }));
    const report: RecordReachReport = reads.absent('sys_user_position')
      ? EMPTY_RECORD_REACH_REPORT()
      : await buildRecordReachReport({ ql: engine, metadata, before, tableAbsent: (object) => reads.absent(object) });

    // An installed package this boot could not load is named, never passed over:
    // the list is without the permission sets it brings.
    const installed = stack.composition.installedPackages?.reading ?? null;
    const unread = installed === null ? [] : installed.notRead.map((pkg) => describeInstalledPackageNotRead(pkg, installed.readFrom ?? installed.ledger));
    const notCovered = [...unread.map((line) => `${line} The permission sets it brings are not in this list.`), ...report.notCovered];

    if (json) {
      reads.notice(true);
      await emitJson({
        database: reportedDatabase(stack).database,
        before,
        hostConfig: stack.composition.hostConfigPath,
        installedPackages: installed,
        checked: report.checked,
        changed: report.people.length,
        gaining: report.gaining,
        losing: report.losing,
        people: report.people,
        membershipsOutsideDates: report.membershipsOutsideDates,
        owners: report.owners,
        uncountedObjects: report.uncountedObjects,
        unitlessAssignments: report.unitlessAssignments,
        mixedDepths: report.mixedDepths,
        notCovered,
        duration: timer.elapsed(),
      });
      return 0;
    }

    printReportedDatabase(stack);
    if (stack.composition.hostConfigPath) printInfo(`Host config: ${chalk.white(stack.composition.hostConfigPath)}`);
    if (installed !== null) printInfo(describeInstalledPackagesRead(installed));
    reads.notice(false);
    printInfo(before === 'depths'
      ? 'Reach before: the depths as a version with a hierarchy resolver and without these rules reads them (--resolver-before).'
      : 'Reach before: the person\'s own records for every unit or manager-chain depth, as a version without a hierarchy resolver reads it. '
        + 'If a distribution\'s resolver was running, run this again with --resolver-before.');
    printInfo('Reach after: what these rules read, each post\'s depth in the post\'s unit, a membership within its dates, and nothing from a unit that is switched off for its own people.');
    console.log('');
    printSide(`Reach gained (${report.gaining})`, report.people, 'gained');
    printSide(`Reach lost (${report.losing})`, report.people, 'lost');
    printOwners(report.owners);
    if (report.uncountedObjects.length > 0) {
      printWarning(`The records of ${report.uncountedObjects.length} object(s) could not be counted, so a person who owns records only there is not listed: ${report.uncountedObjects.join(', ')}`);
    }
    if (report.unitlessAssignments.length > 0) {
      console.log(chalk.bold(`Assignments without a unit, held by people in several units (${report.unitlessAssignments.length})`));
      console.log(chalk.dim('  The depth applies in each unit the person belongs to. Give the assignment its unit to hold it to that one.'));
      for (const assignment of report.unitlessAssignments) {
        console.log(`• ${personLine(assignment)}`);
        console.log(`    position ${assignment.position}, member of ${assignment.memberOf.map((unit) => unit.name).join(', ')}`);
        for (const { access, depth, objects } of assignment.depths) console.log(`    ${access} ${objects.join(', ')}: ${depth}`);
        console.log('');
      }
    }
    if (report.mixedDepths.length > 0) {
      console.log(chalk.bold(`For information: people whose posts bring different depths in different units (${report.mixedDepths.length})`));
      for (const person of report.mixedDepths) {
        console.log(`• ${personLine(person)}`);
        for (const { access, objects, posts } of person.depths) {
          console.log(`    ${access} ${objects.join(', ')}: ${posts.map((post) => `${post.position} in ${post.unit.name} ${post.depth}`).join('; ')}`);
        }
      }
      console.log('');
    }
    console.log(chalk.bold('Not covered by this list:'));
    for (const line of notCovered) console.log(chalk.dim(`  • ${line}`));
    console.log('');
    const outside = report.membershipsOutsideDates === 0 ? ''
      : ` ${report.membershipsOutsideDates} business unit membership(s) are outside their dates; the person owns records for ${report.owners.length} of them.`;
    const time = chalk.dim(`(${timer.display()})`);
    if (report.people.length > 0) printWarning(`The reach of ${report.people.length} changes: ${report.gaining} gain, ${report.losing} lose (${report.checked} checked).${outside} Nothing was written ${time}`);
    else if (unread.length > 0) printWarning(`No change found in what could be read (${report.checked} checked).${outside} Nothing was written ${time}`);
    else if (report.owners.length > 0 || report.uncountedObjects.length > 0) printWarning(`Nobody's own units change (${report.checked} checked).${outside} Nothing was written ${time}`);
    else printSuccess(`Nobody's reach changes (${report.checked} checked).${outside} ${time}`);
    if (unread.length > 0) {
      printWarning(`This list is INCOMPLETE: ${unread.length} installed package(s), named above, could not be read, and the permission sets they bring are missing from it. Run it again once they can be read.`);
    }
    return 0;
  }
}
