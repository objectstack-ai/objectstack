// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { createInterface } from 'node:readline';
import { Command, Flags } from '@oclif/core';
import chalk from 'chalk';
import { STACK_TIER_PRESETS } from '@objectstack/core';
import type { StoredFormApplyResult, StoredFormCensus, StoredFormHold } from '@objectstack/metadata-protocol';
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
import { missingSchemaNote, previewedBoot, sayBeside } from '../../utils/previewed-boot.js';
import { printReportedDatabase, reportedDatabase } from '../../utils/declared-default-database.js';
import { describeUnloadableHostConfig } from '../../utils/schema-migration-plugins.js';
import {
  incompleteAnswer,
  installedPackagesOf,
  printInstalledPackages,
} from '../../utils/installed-packages-reading.js';
import { formsOfUnreadPackages, formsOfUnreadPackagesText } from '../../utils/unread-installed-forms.js';
import { absentTableReads } from '../../utils/absent-table-reads.js';
import { OCCUPANCY_STOP_HINT, probeMigrationTarget } from '../../utils/migrate-occupancy-gate.js';
import { describeOccupancy, JOURNAL_MODE_SWITCH_NOTE } from '../../utils/sqlite-occupancy.js';
import {
  storedFormAddressText,
  storedFormBodyRefusals,
  storedFormBodyRefusalSummary,
  storedFormBodyRefusalText,
  storedFormPlanText,
  storedFormRowText,
  storedFormRunRefusal,
} from './stored-forms.js';

/** The protocol majors this command switches a deployment to. */
const SWITCH_MAJORS = [19] as const;

/** Who the ceremony's metadata writes name as their actor. */
const CEREMONY_ACTOR = 'os migrate protocol';

/** The release line an action on a hold is taken on: the one the deployment runs before it switches. */
const BEFORE_SWITCH = 'the release you are running now, before the upgrade';

/** One hold, in the census's own words (its refusal, then its action). */
export function protocolHoldText(hold: StoredFormHold): string {
  return `${storedFormRowText(hold.row)}${hold.base !== undefined ? ` over '${hold.base}'` : ''} — ${hold.refusal} ${hold.action}`;
}

/**
 * Every hold of a census: the precheck's, then each unreadable body's that the
 * precheck does not already carry (they are the same objects when it does).
 */
export function protocolHolds(census: StoredFormCensus): StoredFormHold[] {
  const out = [...census.precheck.holds];
  for (const hold of census.unreadable) if (!out.includes(hold)) out.push(hold);
  return out;
}

/**
 * Whether a census verifies the switch: the precheck lets it switch, nothing
 * is left to move or remove (a ceremony that committed leaves every moved form
 * a stored `form` row, which the census reads as kept), and no form row it
 * keeps is one the protocol-19 `form` schema refuses (ADR-0159 D2): a switch
 * is never recorded over a form the runtime serves invalid.
 */
export function censusVerifiesSwitch(census: StoredFormCensus): boolean {
  const { canSwitch, counts } = census.precheck;
  return canSwitch && counts.move === 0 && counts.remove === 0 && counts.hold === 0 && storedFormBodyRefusals(census).length === 0;
}

/** The refusal when a form body the protocol-19 `form` schema refuses stands: nothing is written. */
export function protocolBodyRefusalText(to: number, census: StoredFormCensus): string {
  return `The deployment does not switch to protocol ${to}: ${storedFormBodyRefusalSummary(storedFormBodyRefusals(census))} `
    + `Take each action, then run \`os migrate protocol --to ${to}\` again. Nothing was written.`;
}

/**
 * The refusal sentence when the deployment cannot switch, naming where each action is taken.
 *
 * `switched`: the deployment has already recorded the switch (a verified
 * switch marker). A run that switched while an installed app could not be read
 * leaves the rows the switch could not place without it, and the run once the
 * app loads can be refused for a cause the first run could not see. There is no
 * release before the upgrade to go back to then: the deployment stays switched,
 * and the actions are taken on the release it runs now.
 */
export function protocolRefusalText(to: number, holds: readonly StoredFormHold[], switched = false): string {
  if (switched) {
    return `The deployment has already switched to protocol ${to}: its switch is recorded, and it stays switched. `
      + `This run cannot move the rest: ${holds.length} stored row(s) hold it, each listed with the action for its cause. `
      + `Take each action on the release you are running now, which serves the deployment, then run \`os migrate protocol --to ${to} --apply --yes\` `
      + 'again. Nothing was written.';
  }
  return `The deployment cannot switch to protocol ${to}: ${holds.length} stored row(s) hold it, each listed with the `
    + `action for its cause. Take each action on ${BEFORE_SWITCH}, then run \`os migrate protocol --to ${to}\` again. `
    + 'Nothing was written.';
}

/**
 * One installed app a run that switched could not read, as the `--json` member
 * `runAgainOnceLoaded` names it: `package` and `version` by its install record,
 * `null` where the record itself cannot be read.
 */
export interface OwedProtocolRun {
  package: string | null;
  version: string | null;
  /** The install record, in the ledger directory. */
  file: string;
}

/**
 * The installed apps a run that switched owes another run for: each one it
 * could not read. The switch places a stored form by the packages it knows, so
 * what such an app ships is placed by the run after it loads (the text face
 * says "Run this command again once it loads"). Empty when every installed app
 * was read: the switch is then finished.
 */
export function owedProtocolRuns(installed: { notRead: readonly { id: string | null; version: string | null; file: string }[] } | null): OwedProtocolRun[] {
  return (installed?.notRead ?? []).map((pkg) => ({ package: pkg.id, version: pkg.version, file: pkg.file }));
}

/** The `--apply` confirmation on a terminal; a non-interactive run requires `--yes` (#24949's family). */
async function confirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer: string = await new Promise((resolve) => rl.question(question, resolve));
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

/**
 * `os migrate protocol --to 19` — the protocol-19 switch of one deployment
 * (ADR-0159 D7, card ⑤b; the sequencing ruling, record `7142585849` item 2
 * and its addendum: convert first, then switch, all or nothing).
 *
 * ## What it does
 *
 * **By default it previews.** It composes the deployment as `os serve` does,
 * read-only, runs the stored-form census (`listStoredFormsOf`,
 * `@objectstack/metadata-protocol`) and says what the switch would do with
 * every stored row that holds a form in an old shape, and whether it can
 * switch. It writes nothing.
 *
 * **`--apply` runs the switch.** In order:
 *
 *  1. the ceremony (`applyStoredFormsOf`): every stored old-shape form row is
 *     moved, folded or removed as the census plans it, in one transaction —
 *     or, where the precheck holds the switch, nothing is written at all;
 *  2. the census again, over what the ceremony left;
 *  3. only when that re-run census lets the deployment switch with nothing
 *     left to move or remove, the switch marker: a verified `sys_migration`
 *     row, {@link FORM_TYPE_SWITCH_MIGRATION_ID}
 *     (`@objectstack/spec/system`).
 *
 * ⛔ No write precedes the switch verdict: a held precheck writes no form row,
 * no pair and no marker; a database whose driver cannot roll back a
 * transaction is refused before the ceremony is asked.
 *
 * The marker is the switch's record, and the served boot reads it: `os serve`
 * refuses to start on a database without it and names this command
 * (`FormTypeSwitchBootGuardPlugin`, `@objectstack/runtime`). A database a
 * protocol-19 boot created from empty carries it from birth, so a new project
 * never runs this command.
 *
 * ## A database with no `sys_metadata` table
 *
 * It stores no metadata row, so no form in any shape: there is no ceremony to
 * run. Step 1 is skipped, the census of steps 2 and 3 is the empty one, and
 * the marker is recorded verified with `applied_at` left unset, because this
 * run moved nothing. Where the marker's own table is not there either, the
 * run performs the DDL its boot held back before it writes the row: the one
 * DDL this command ever performs, and only after the verdict.
 *
 * ## The refusal
 *
 * A deployment that cannot switch exits 1, in the census's own words: each
 * holding row with its refusal and its action, and the release line the action
 * is taken on (the one running now). `--json` carries the same holds. No new
 * protocol error code: the refusal is the command's. On a deployment that has
 * already recorded the switch (a run that switched while an installed app
 * could not be read, run again once it loads), the refusal says so: it stays
 * switched, and the actions are taken on the release it runs now.
 *
 * ## A run that switched while an installed app could not be read
 *
 * It owes another run once the app loads: the forms the app ships are placed
 * then. `--json` lists each such app under `runAgainOnceLoaded`, empty once
 * every installed app was read, so a script can tell a finished switch from one
 * that owes a run.
 *
 * A form body the protocol-19 `form` schema refuses refuses the switch too,
 * before anything is written (ADR-0159 D2): one the ceremony would write, or a
 * stored `form` row the census keeps, which the runtime serves invalid. Each is
 * listed with the site, the schema's words and the action, whose door names
 * the package the row is saved in (`?package=`). A switch is never recorded
 * over one.
 *
 * `os migrate stored-forms` stays the read-only look and has no `--apply`.
 *
 * Exit status: 0 when the preview finds a deployment that can switch, or when
 * `--apply` switched it; 1 when it cannot switch, when the composition could
 * not be read or booted, or when a write failed.
 */
export default class MigrateProtocol extends Command {
  static override description =
    'Switch this deployment to a protocol major. For --to 19 (ADR-0159): previews by default what the switch does '
    + 'with every stored form in an old shape (a view container\'s form, a formViews entry, a viewKind: \'form\' '
    + 'item) and whether it can switch; --apply moves them all or nothing, checks again, and records the switch.';

  static override examples = [
    '$ os migrate protocol --to 19',
    '$ os migrate protocol --to 19 --apply --yes',
    '$ os migrate protocol --to 19 --json',
  ];

  static override flags = {
    to: Flags.integer({
      description: 'The protocol major to switch to.',
      required: true,
      options: SWITCH_MAJORS.map(String),
    }),
    apply: Flags.boolean({
      description: 'Run the switch: move the stored forms (all or nothing), check again, and record the switch. '
        + 'Without it the command previews and writes nothing.',
    }),
    yes: Flags.boolean({ char: 'y', description: 'Skip the --apply confirmation prompt', default: false }),
    'database-url': Flags.string({
      description: 'Database to switch (defaults to $OS_DATABASE_URL / the project DB)',
      env: 'OS_DATABASE_URL',
    }),
    json: Flags.boolean({ description: 'Output the machine-readable result as JSON.' }),
    preset: Flags.string({
      description: 'Compose as `os serve --preset` does: the tier preset the stack falls back to when it declares '
        + 'no tiers. Pass what the deployment boots with.',
      options: Object.keys(STACK_TIER_PRESETS),
    }),
    dev: Flags.boolean({
      description: 'Compose as `os serve --dev` does: the config\'s devPlugins and the development .env files. '
        + 'Pass it when the deployment boots with --dev (`os dev`).',
    }),
  };

  async run(): Promise<void> {
    const { flags } = await this.parse(MigrateProtocol);
    const timer = createTimer();
    const json = flags.json === true;
    const apply = flags.apply === true;
    const to = flags.to;
    if (!json) printHeader(`Migrate · protocol ${to}`);

    // The occupancy gate, before the stack boots (its own connections are what
    // the probe would find afterwards). `--apply` beside a holder is refused.
    const occupancy = await probeMigrationTarget(flags['database-url'], { dev: flags.dev === true });
    if (occupancy.status === 'busy' && apply) {
      const message = `${describeOccupancy(occupancy)} ${OCCUPANCY_STOP_HINT}`;
      if (json) await emitJson({ error: 'database-busy', message, database: occupancy.filename }, 0, { compact: true });
      else printError(message);
      this.exit(1);
      return;
    }
    if (occupancy.status === 'busy' && !json) {
      printWarning(`${describeOccupancy(occupancy)} The preview writes no row or table, but --apply will refuse until the database is free. ${JOURNAL_MODE_SWITCH_NOTE}`);
    }
    if (occupancy.status === 'unknown' && !json) {
      printWarning(`Could not check whether the database is in use — ${occupancy.detail}`);
    }

    // The confirmation, before the boot: a run that did not give it writes
    // nothing and exits 1 (a terminal's own "no" is a choice, and exits 0).
    if (apply && !flags.yes) {
      if (json || !process.stdin.isTTY) {
        if (json) await emitJson({ error: 'confirmation_required', hint: 'pass --yes' }, 0, { compact: true });
        else printWarning('--apply moves every stored form in an old shape and records the switch. Re-run with --yes to confirm, or run without --apply to preview.');
        this.exit(1);
        return;
      }
      const ok = await confirm(chalk.bold(`\nMove the stored forms and switch this deployment to protocol ${to}? [y/N] `));
      if (!ok) {
        printInfo('Aborted — no changes made.');
        return;
      }
    }
    if (!json) printStep(apply ? 'Composing the deployment…' : 'Composing the deployment (read-only)…');

    let stack;
    try {
      stack = await bootSchemaStack({
        jsonOutput: json,
        ...(flags['database-url'] ? { databaseUrl: flags['database-url'] } : {}),
        composeHostStack: true,
        composeAuthGatedSecurity: true,
        // [#44990] Where the switch places a form is read from the packages, the INSTALLED ones included.
        composeInstalledPackages: true,
        serveFlags: { dev: flags.dev === true, ...(flags.preset ? { preset: flags.preset } : {}) },
        // The boot holds its DDL back: the switch writes metadata rows and one
        // `sys_migration` row. Its only DDL is the flush below, after the
        // verdict, on a database that has no table for that row yet.
        ...previewedBoot(apply),
        deferSchemaDdl: true,
      });
      // [#47324] The one case in which `--apply` changes the schema: see the flush below.
      if (!apply && stack.tableAbsent('sys_migration')) sayBeside(missingSchemaNote(stack, '--apply'), json);
    } catch (error: any) {
      if (json) { await emitJson({ error: error.message, ...errorCodeFields(error) }, 0, { compact: true }); this.exit(1); return; }
      printError(error.message || String(error));
      this.exit(1);
      return;
    }

    let exitCode = 0;
    try {
      exitCode = await this.switchTo(stack, { to, apply, json, timer });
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

  private async switchTo(
    stack: Awaited<ReturnType<typeof bootSchemaStack>>,
    opts: { to: number; apply: boolean; json: boolean; timer: { elapsed: () => number; display: () => string } },
  ): Promise<number> {
    const { to, apply, json, timer } = opts;
    const unloadable = describeUnloadableHostConfig(stack.composition);
    if (unloadable !== null) {
      if (json) await emitJson({ error: 'host_config_unloadable', message: unloadable }, 0, { compact: true });
      else printError(unloadable);
      return 1;
    }
    const protocol = stack.kernel.getService('protocol') as object | undefined;
    if (typeof (protocol as { getMetaItems?: unknown } | undefined)?.getMetaItems !== 'function') {
      throw new Error(
        'No metadata protocol on this stack, so sys_metadata cannot be read. '
        + 'Run this from the project root whose stack registers the ObjectQL engine.',
      );
    }
    const { listStoredFormsOf, applyStoredFormsOf } = await import('@objectstack/metadata-protocol');
    type Protocol = Parameters<typeof listStoredFormsOf>[0];
    const reads = absentTableReads(stack);
    const noMetadataTable = reads.absent('sys_metadata');
    const census = async (): Promise<StoredFormCensus> => noMetadataTable
      ? { forms: [], unreadable: [], drafts: [], sharedSlugs: [], precheck: { canSwitch: true, holds: [], counts: { keep: 0, move: 0, remove: 0, hold: 0, left_in_place: 0 } } }
      : listStoredFormsOf(protocol as Protocol);

    const before = await census();
    // Whether the deployment has already recorded the switch: a refusal then
    // names the step on the release it runs now, not one before the upgrade.
    const switchRecorded = async (): Promise<boolean> => {
      const { isDataMigrationVerified } = await import('@objectstack/platform-objects/system');
      const { FORM_TYPE_SWITCH_MIGRATION_ID } = await import('@objectstack/spec/system');
      return isDataMigrationVerified(stack.kernel.getService('objectql') as Parameters<typeof isDataMigrationVerified>[0], FORM_TYPE_SWITCH_MIGRATION_ID);
    };
    // [#44990] The forms of an installed app that could not be read. The switch waits
    // for them: moved without the app they land, for good, where they do not belong.
    const unreadForms = await formsOfUnreadPackages(stack, before);
    const header = { database: reportedDatabase(stack).database, hostConfig: stack.composition.hostConfigPath, installedPackages: installedPackagesOf(stack.composition), to, apply };

    // ── Preview ────────────────────────────────────────────────────────────
    if (!apply) {
      const holds = protocolHolds(before);
      const runRefused = storedFormRunRefusal(before, (protocol as { engine?: unknown }).engine);
      const bodyRefusals = storedFormBodyRefusals(before);
      const canSwitch = before.precheck.canSwitch && runRefused === undefined && bodyRefusals.length === 0 && unreadForms.length === 0;
      if (json) {
        reads.notice(true);
        await emitJson({
          ...header,
          canSwitch,
          ...(runRefused !== undefined ? { runRefused } : {}),
          counts: before.precheck.counts,
          holds,
          bodyRefusals,
          formsOfUnreadPackages: unreadForms,
          forms: before.forms,
          drafts: before.drafts,
          sharedSlugs: before.sharedSlugs,
          duration: timer.elapsed(),
        });
        return canSwitch ? 0 : 1;
      }
      this.printPreamble(stack, reads);
      this.printCensus(before);
      if (runRefused !== undefined) {
        printWarning(runRefused);
        return 1;
      }
      if (!before.precheck.canSwitch) {
        this.printHolds(holds);
        printWarning(protocolRefusalText(to, holds, await switchRecorded()));
        return 1;
      }
      if (bodyRefusals.length > 0) {
        printWarning(protocolBodyRefusalText(to, before));
        return 1;
      }
      if (unreadForms.length > 0) {
        printWarning(formsOfUnreadPackagesText(to, unreadForms));
        return 1;
      }
      const incomplete = incompleteAnswer(stack.composition, `Nothing that holds the switch to protocol ${to} was found`);
      if (incomplete !== null) {
        printWarning(incomplete);
        return 0;
      }
      printSuccess(`The deployment can switch to protocol ${to}. Run \`os migrate protocol --to ${to} --apply\` to switch ${chalk.dim(`(${timer.display()})`)}`);
      return 0;
    }

    // ── Apply ──────────────────────────────────────────────────────────────
    // ⛔ No write before the verdict: a held precheck and a driver that cannot
    // roll back are refused here, before the ceremony is asked.
    const engine = (protocol as { engine?: unknown }).engine;
    const runRefused = storedFormRunRefusal(before, engine);
    const bodyRefusals = storedFormBodyRefusals(before);
    if (!before.precheck.canSwitch || runRefused !== undefined || bodyRefusals.length > 0 || unreadForms.length > 0) {
      const holds = protocolHolds(before);
      const message = runRefused ?? (!before.precheck.canSwitch
        ? protocolRefusalText(to, holds, await switchRecorded())
        : bodyRefusals.length > 0 ? protocolBodyRefusalText(to, before) : formsOfUnreadPackagesText(to, unreadForms));
      if (json) {
        reads.notice(true);
        await emitJson({ ...header, switched: false, canSwitch: false, refusal: message, counts: before.precheck.counts, holds, bodyRefusals, formsOfUnreadPackages: unreadForms, duration: timer.elapsed() });
        return 1;
      }
      this.printPreamble(stack, reads);
      this.printCensus(before);
      if (runRefused === undefined) this.printHolds(holds);
      printError(message);
      return 1;
    }

    if (!json) {
      // Named before the write, so every end below has said it.
      this.printInstalledPackagesRead(stack);
      printStep('Moving the stored forms (one transaction)…');
    }
    let result: StoredFormApplyResult | undefined;
    if (!noMetadataTable) {
      result = await applyStoredFormsOf(protocol as Protocol, { actor: CEREMONY_ACTOR });
      if (!result.applied) {
        // The ceremony's own precheck held it between the two reads: nothing was written.
        const holds = protocolHolds(result.census);
        const message = protocolRefusalText(to, holds, await switchRecorded());
        if (json) {
          await emitJson({ ...header, switched: false, canSwitch: false, refusal: message, counts: result.census.precheck.counts, holds, duration: timer.elapsed() });
          return 1;
        }
        this.printHolds(holds);
        printError(message);
        return 1;
      }
    }

    if (!json) printStep('Checking again…');
    const after = await census();
    const verified = censusVerifiesSwitch(after);
    if (!verified) {
      // The ceremony committed but the re-run still finds work: no marker.
      // The commit cannot be undone here, so the message says what it left.
      const holds = protocolHolds(after);
      const afterRefusals = storedFormBodyRefusals(after);
      const message = `The stored forms have already moved: the transaction committed, and the rows listed above are form rows now. `
        + `The census run again still finds ${after.precheck.counts.move} to move, ${after.precheck.counts.remove} to remove, `
        + `${holds.length} holding the switch and ${afterRefusals.length} form row(s) the form schema refuses, so the switch was not recorded. Do not start this deployment on the release `
        + 'it was running: that release reads a form only from a view row, so it cannot read a moved form or the switch-off it '
        + `carries. Take each action listed, then run \`os migrate protocol --to ${to} --apply --yes\` again until it records the switch.`;
      if (json) {
        await emitJson({ ...header, switched: false, moved: true, canSwitch: after.precheck.canSwitch, refusal: message, counts: after.precheck.counts, holds, bodyRefusals: afterRefusals, ceremony: ceremonyJson(result), duration: timer.elapsed() });
        return 1;
      }
      this.printCeremony(result);
      this.printHolds(holds);
      this.printBodyRefusals(afterRefusals);
      printError(message);
      return 1;
    }

    const { recordDataMigrationRun } = await import('@objectstack/platform-objects/system');
    const { DATA_MIGRATION_FLAG_OBJECT, FORM_TYPE_SWITCH_MIGRATION_ID } = await import('@objectstack/spec/system');
    // The boot deferred its DDL. Only after the verdict, and only when the
    // marker's table is not there yet: the tables the serving boot would
    // create, created now, so the marker has a table to land in.
    if (reads.absent(DATA_MIGRATION_FLAG_OBJECT)) await stack.flushSchemaDdl();
    const flagEngine = stack.kernel.getService('objectql') as Parameters<typeof recordDataMigrationRun>[0] & { invalidateDataMigrationFlags?: () => void };
    const flag = await recordDataMigrationRun(flagEngine, {
      migrationId: FORM_TYPE_SWITCH_MIGRATION_ID,
      passed: true,
      blocking: 0,
      advisory: 0,
      // `applied_at` says the ceremony ran. With no `sys_metadata` table it
      // was never asked: the row is the census's verdict alone.
      applied: !noMetadataTable,
      details: { protocol: to, counts: after.precheck.counts, ceremony: ceremonyJson(result) },
    });
    if (typeof flagEngine.invalidateDataMigrationFlags === 'function') flagEngine.invalidateDataMigrationFlags();

    if (json) {
      reads.notice(true);
      // A script tells a finished switch (an empty list) from one that owes a run once these apps load.
      await emitJson({ ...header, switched: true, canSwitch: true, counts: after.precheck.counts, ceremony: ceremonyJson(result), flag, runAgainOnceLoaded: owedProtocolRuns(header.installedPackages), duration: timer.elapsed() });
      return 0;
    }
    this.printTarget(stack, reads);
    console.log('');
    // The run that switches is the only place a removed form's body can be
    // read once the commit took its row (ruling record 7142585849, item 3).
    this.printCensus(before);
    this.printCeremony(result);
    printSuccess(`Switched to protocol ${to}: the census run again finds nothing to move, and the switch is recorded ${chalk.dim(`(${timer.display()})`)}`);
    return 0;
  }

  private printPreamble(stack: Awaited<ReturnType<typeof bootSchemaStack>>, reads: ReturnType<typeof absentTableReads>): void {
    this.printTarget(stack, reads);
    this.printInstalledPackagesRead(stack);
    console.log('');
  }

  private printTarget(stack: Awaited<ReturnType<typeof bootSchemaStack>>, reads: ReturnType<typeof absentTableReads>): void {
    printReportedDatabase(stack);
    if (stack.composition.hostConfigPath) printInfo(`Host config: ${chalk.white(stack.composition.hostConfigPath)}`);
    reads.notice(false);
  }

  private printInstalledPackagesRead(stack: Awaited<ReturnType<typeof bootSchemaStack>>): void {
    printInstalledPackages(stack.composition, 'The forms it ships are not known here, and a stored row that customizes one reads as the environment\'s own form. Run this command again once it loads.');
  }

  private printCensus(census: StoredFormCensus): void {
    if (census.forms.length === 0 && census.unreadable.length === 0 && census.drafts.length === 0) {
      printInfo('No stored row holds a form in an old shape: the switch moves nothing.');
      return;
    }
    if (census.forms.length > 0) {
      console.log(chalk.bold(`${census.forms.length} form(s) in stored rows:`));
      for (const plan of census.forms) console.log(`  • '${plan.form}' ${storedFormAddressText(plan.address)}: ${storedFormPlanText(plan)}`);
      console.log('');
    }
    if (census.drafts.length > 0) {
      console.log(chalk.bold(`${census.drafts.length} draft view row(s) with form content in an old shape, neither moved nor deleted. After the switch an old-shape draft cannot be published: publish the ones you want to keep first.`));
      for (const d of census.drafts) console.log(`  • ${d.type} "${d.name}", ${d.packageId !== undefined ? `package '${d.packageId}'` : 'no package'}`);
      console.log('');
    }
    this.printBodyRefusals(storedFormBodyRefusals(census));
    for (const shared of census.sharedSlugs) {
      printInfo(`/forms/${shared.slug} is declared by ${shared.forms.map((f) => `'${f}'`).join(' and ')}.`);
    }
    const c = census.precheck.counts;
    printInfo(`${c.keep} kept, ${c.move} to move, ${c.remove} to remove, ${c.left_in_place} left in place, ${census.precheck.holds.length} holding the switch.`);
  }

  /** Each form body the protocol-19 `form` schema refuses, with its site and the action for it (ADR-0159 D2). */
  private printBodyRefusals(refusals: ReturnType<typeof storedFormBodyRefusals>): void {
    if (refusals.length === 0) return;
    console.log(chalk.bold(`${refusals.length} form body(ies) the protocol-19 form schema refuses:`));
    for (const refusal of refusals) console.log(`  • ${storedFormBodyRefusalText(refusal)}`);
    console.log('');
  }

  /** What the ceremony wrote and removed: each moved row, and each removed form with its body. */
  private printCeremony(result: StoredFormApplyResult | undefined): void {
    const c = ceremonyJson(result);
    for (const w of c.written) {
      console.log(`  • wrote form '${w.form}' as ${w.row.type} "${w.row.name}", ${w.row.packageId !== undefined ? `package '${w.row.packageId}'` : 'no package'}, from ${storedFormRowText(w.from)}${w.switchedOff !== undefined ? `, switched off at /forms/${w.switchedOff}` : ''}`);
    }
    for (const r of c.removed) {
      const layout = r.object !== undefined
        ? `New and Edit of '${r.object}' now follow its field groups, ${r.objectHasFieldGroups ? 'which it declares' : 'and it declares none'}`
        : 'it named no object';
      console.log(`  • removed internal record form '${r.form}' from ${storedFormRowText(r.row)}: ${layout}. Its body was:`);
      console.log(`    ${JSON.stringify(r.body)}`);
    }
    printInfo(`${c.written.length} form row(s) written, ${c.removed.length} internal record form(s) removed, ${c.rowsChanged.length} old-shape row(s) taken away, ${c.pairsEnsured.length} customization package(s) ensured.`);
  }

  private printHolds(holds: readonly StoredFormHold[]): void {
    if (holds.length === 0) return;
    console.log(chalk.bold(`${holds.length} stored row(s) hold the switch:`));
    for (const hold of holds) console.log(`  • ${protocolHoldText(hold)}`);
    console.log('');
  }
}

/**
 * What one ceremony run did, row by row: each `form` row written and the row
 * it came from, each internal record form removed with its body and whether
 * its object declares field groups, each old-shape row taken away, and each
 * customization package ensured. Empty when no metadata table existed. The
 * `--json` output and the switch marker's `details` carry it whole.
 */
function ceremonyJson(result: StoredFormApplyResult | undefined) {
  return {
    written: (result?.written ?? []).map((w) => ({ form: w.form, row: w.row, destination: w.destination, from: w.from, ...(w.switchedOff !== undefined ? { switchedOff: w.switchedOff } : {}) })),
    removed: (result?.removed ?? []).map((r) => ({ form: r.form, row: r.row, ...(r.object !== undefined ? { object: r.object } : {}), objectHasFieldGroups: r.objectHasFieldGroups, body: r.body })),
    rowsChanged: [...(result?.rowsChanged ?? [])],
    pairsEnsured: [...(result?.pairsEnsured ?? [])],
  };
}
