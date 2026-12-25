// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { Command, Flags } from '@oclif/core';
import chalk from 'chalk';
import { STACK_TIER_PRESETS, engineCanRollBack } from '@objectstack/core';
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
import type {
  StoredFormAddress,
  StoredFormAddressPlan,
  StoredFormCensus,
  StoredFormHold,
  StoredFormRowRef,
} from '@objectstack/metadata-protocol';
import { bootSchemaStack } from '../../utils/schema-migrate.js';
import { describeUnloadableHostConfig } from '../../utils/schema-migration-plugins.js';
import {
  incompleteAnswer,
  installedPackagesOf,
  printInstalledPackages,
} from '../../utils/installed-packages-reading.js';
import { formsOfUnreadPackages, formsOfUnreadPackagesText } from '../../utils/unread-installed-forms.js';
import { absentTableReads } from '../../utils/absent-table-reads.js';
import { probeMigrationTarget } from '../../utils/migrate-occupancy-gate.js';
import { describeOccupancy, JOURNAL_MODE_SWITCH_NOTE } from '../../utils/sqlite-occupancy.js';


const EMPTY: StoredFormCensus = {
  forms: [],
  unreadable: [],
  drafts: [],
  sharedSlugs: [],
  precheck: { canSwitch: true, holds: [], counts: { keep: 0, move: 0, remove: 0, hold: 0, left_in_place: 0 } },
};

/**
 * [ADR-0159 D7] The sentence the report adds where the upgrade's run will be
 * refused: it writes only on a database that can roll a transaction back, and
 * this census plans a write or a removal. `undefined` otherwise.
 */
export function storedFormRunRefusal(census: StoredFormCensus, engine: unknown): string | undefined {
  if (!census.precheck.canSwitch) return undefined;
  const writes = census.forms.some((plan) => plan.outcome === 'move' || plan.outcome === 'remove'
    || (plan.outcome === 'keep' && (plan.carries !== undefined || plan.behind.length > 0)));
  if (!writes || engineCanRollBack(engine)) return undefined;
  const driver = (engine as { getDefaultDriverName?: () => string | undefined } | null | undefined)?.getDefaultDriverName?.();
  return `The upgrade's run will be refused on this database: the default driver${driver !== undefined ? ` '${driver}'` : ''} cannot roll back a transaction, and the upgrade moves stored forms all or nothing. `
    + 'Run the upgrade against a database whose driver supports transactions, or stay on the release you are running.';
}

/** A body the protocol-19 `form` schema refuses, as the census reports it (ADR-0159 D2). */
export type StoredFormBodyRefusal = NonNullable<StoredFormCensus['bodyRefusals']>[number];

/** The census's verdict on the bodies it plans to write or keeps: every one the `form` schema refuses. */
export function storedFormBodyRefusals(census: StoredFormCensus): readonly StoredFormBodyRefusal[] {
  return census.bodyRefusals ?? [];
}

/** One refused body: the row, the site the schema names, its words, and the action (which names the package's door). */
export function storedFormBodyRefusalText(refusal: StoredFormBodyRefusal): string {
  const verb = refusal.outcome === 'move' ? 'would be written as a form row the protocol-19 form schema refuses' : 'is a form row the protocol-19 form schema refuses, so it is served invalid';
  return `${storedFormRowText(refusal.row)}: '${refusal.form}' ${verb}, at ${refusal.path || '(root)'}: ${refusal.message} ${refusal.action}`;
}

/** The sentence beneath the refused bodies: the upgrade does not run, or is not clean, while one stands. */
export function storedFormBodyRefusalSummary(refusals: readonly StoredFormBodyRefusal[]): string {
  const writes = refusals.filter((r) => r.writes).length;
  const served = refusals.length - writes;
  return [
    writes > 0 ? `${writes} form(s) the upgrade would write are refused by the protocol-19 form schema, so the upgrade's run writes nothing while they stand.` : '',
    served > 0 ? `${served} stored form row(s) are served invalid today.` : '',
    'Each is listed above with the action for it.',
  ].filter((part) => part !== '').join(' ');
}

/** One row as the report names it. */
export function storedFormRowText(row: StoredFormRowRef): string {
  const where = row.packageId !== undefined ? `package '${row.packageId}'` : 'no package';
  const member = row.name !== row.form ? ` (member '${row.form}')` : '';
  return `${row.type} "${row.name}"${member}, ${where}`;
}

/** An address as the report names it. */
export function storedFormAddressText(address: StoredFormAddress): string {
  switch (address.kind) {
    case 'base': return `at read-only package '${address.packageId}'`;
    case 'package': return `at package '${address.packageId}'`;
    case 'environment': return 'in the environment (no package ships it)';
  }
}

/** What the ceremony does at one address, in one sentence. */
export function storedFormPlanText(plan: StoredFormAddressPlan): string {
  return storedFormPlanSentence(plan)
    + (plan.untouched.length > 0 ? `; ${plan.untouched.length} row(s) behind it that hold no form at the name stay as stored` : '')
    + plan.alsoReadAt.map((e) => `; ${storedFormRowText(e.row)} is also read ${storedFormAddressText(e.address)}, where it ${e.served ? 'is served and ' : 'stands behind, and the address '}${OUTCOME_WORD[e.outcome]}`).join('');
}

const OUTCOME_WORD: Record<StoredFormAddressPlan['outcome'], string> = {
  keep: 'is kept',
  move: 'moves',
  remove: 'is removed',
  hold: 'holds the upgrade',
  left_in_place: 'is left in place',
};

/** A held row is folded into no other row (ADR-0159 D7): the report names it apart. */
function heldApartText(rows: readonly StoredFormRowRef[] | undefined): string {
  return rows !== undefined && rows.length > 0
    ? `; not folded into it while it holds the upgrade where it is served, and this line stands only while that hold does: ${rows.map(storedFormRowText).join('; ')}`
    : '';
}

function storedFormPlanSentence(plan: StoredFormAddressPlan): string {
  const folded = plan.behind.length > 0 ? `; ${plan.behind.length} form row(s) behind it fold into it` : '';
  switch (plan.outcome) {
    case 'keep':
      return `kept: ${storedFormRowText(plan.served)} is already the form row${folded}${heldApartText(plan.heldApart)}`
        + (plan.carries ? `; it takes the withdrawal of ${storedFormRowText(plan.carries.from)}` : '')
        + (plan.newlyClosed ? ` — NEWLY CLOSED: /forms/${plan.carries?.slug} is open today and answers 404 after the upgrade; switch it on again in Setup if it should stay open` : '');
    case 'move': {
      const to = plan.destination.kind === 'pair_override'
        ? `the declared override in '${plan.destination.pair}' (overrides '${plan.destination.base}', basedOn ${plan.destination.basedOn})`
        : plan.destination.kind === 'pair_form'
          ? `a form of '${plan.destination.pair}' of its own, declaring no override ('${plan.destination.base}' ships no form of the name)`
          : plan.destination.kind === 'package_form'
            ? `a form row of package '${plan.destination.packageId}'`
            : 'a form row of the environment';
      return `moves: ${storedFormRowText(plan.served)} → ${to}, its body as written${folded}${heldApartText(plan.heldApart)}`
        + (plan.carries ? `; it takes the withdrawal of ${storedFormRowText(plan.carries.from)}` : '')
        + (plan.draftsLeftBehind && plan.draftsLeftBehind.length > 0 ? `; its draft is left behind as stored, and cannot be published after the upgrade` : '')
        + (plan.newlyClosed ? ` — NEWLY CLOSED: /forms/${plan.carries?.slug} is open today and answers 404 after the upgrade; switch it on again in Setup if it should stay open` : '');
    }
    case 'remove':
      return `will be removed: ${storedFormRowText(plan.served)} is an internal record form (no public link, no action opens it)`
        + (plan.behind.length > 0 ? `, with the ${plan.behind.length} form row(s) behind it` : '')
        // A row behind that another address serves is not part of the removal (ADR-0159 D7-e).
        + (plan.servedElsewhere !== undefined && plan.servedElsewhere.length > 0
          ? `; not removed with it, because another address serves it: ${plan.servedElsewhere.map(storedFormRowText).join('; ')}`
          : '')
        + (plan.object !== undefined
          ? `. New and Edit of '${plan.object}' follow its field groups, ${plan.objectHasFieldGroups ? 'which it declares' : 'and it declares none'}`
          : '');
    case 'hold':
      return `HOLDS THE UPGRADE: ${storedFormRowText(plan.served)} — ${plan.refusal} ${plan.action}`
        // A row kept as stored at another address under ruling 7249158572 is listed apart, whatever this plan holds for.
        + (plan.heldApart !== undefined && plan.heldApart.length > 0
          ? ` Listed apart, kept as stored at another address under ruling 7249158572: ${plan.heldApart.map(storedFormRowText).join('; ')}.`
          : '');
    case 'left_in_place':
      switch (plan.reason) {
        case 'served_no_form':
          return `left in place: ${storedFormRowText(plan.served)} carries no form at the name and is the row served for it, so nothing is served for the name today and no row of it moves`
            + (plan.behind.length > 0 ? ` (${plan.behind.map(storedFormRowText).join('; ')})` : '');
        case 'internal_ahead_of_linked_row':
          return `left in place: ${storedFormRowText(plan.served)} is an internal record form, and it is not removed because ${plan.behind.filter((r) => r.link !== undefined).map(storedFormRowText).join('; ')}, which declares a public link, stands behind it; both rows stay as stored, and the address keeps answering 404`;
        case 'served_unreadable':
          return `waits: ${storedFormRowText(plan.served)} cannot be read (listed below)`;
        case 'served_by_no_door':
          return `left in place: ${storedFormRowText(plan.served)} is a form no door serves today, so the upgrade leaves it as stored and no row of it moves`;
      }
  }
}

function holdText(hold: StoredFormHold): string {
  return `${storedFormRowText(hold.row)}${hold.base !== undefined ? ` over '${hold.base}'` : ''} — ${hold.refusal} ${hold.action}`;
}

/**
 * `os migrate stored-forms` — the read-only run of the stored-form ceremony
 * (ADR-0159 D7, card ⑤a): what the upgrade to protocol 19 does with
 * every stored row that holds a form in an old shape (a `view` container's
 * `form`, a `formViews` entry, a `viewKind: 'form'` item), and the precheck —
 * whether that upgrade may switch.
 *
 * ## Why read-only
 *
 * The ceremony moves rows between two types, so it is all or nothing with the
 * switch to the major: its write is reached only from the major's upgrade
 * command, which runs the ceremony and then the precheck, and switches only
 * when no row holds it (ruling `7142585849` 2, addendum `7142658348`). This
 * command is the administrator's look before upgrading. ⛔ It has no
 * `--apply`.
 *
 * ## What it says
 *
 * Per form name and package address (the census of `listStoredFormsOf`,
 * `@objectstack/metadata-protocol`, whose module header holds the rules):
 * kept, moved (and where), removed (an internal record form), left in place,
 * or holding the upgrade — a row whose base's pair cannot be ensured, a body
 * the projection cannot read, a slot of a pair more than one plan claims, or
 * a row several addresses serve that would not all move it or all remove it,
 * each with its cause and the action for it. The rows behind the served one
 * fold into it, except a row that holds the upgrade, which the report lists
 * apart; a withdrawal a folded row
 * carries that no layer reads today closes a form that is open today, and the
 * report names it newly closed.
 *
 * The deployment is composed as `os serve` composes it — the host config's
 * plugins and the application or the compiled artifact — so the packages that
 * ship a form are the ones the server serves. `--preset` and `--dev` are
 * `serve`'s two flags that move that composition, with its meaning. The boot
 * is read-only (deferred DDL, no seed, no file brought into existence).
 *
 * A form body the protocol-19 `form` schema refuses is listed with its site,
 * the schema's words and the action (`bodyRefusals`): one the upgrade would
 * write refuses the upgrade's run, and a stored `form` row the census keeps is
 * served invalid today. The report is never green over one (ADR-0159 D2).
 *
 * Exit status: 0 when the census ran, whatever it found (`canSwitch` in
 * `--json` says whether the upgrade would switch, a refused body included); 1
 * when the composition could not be read or booted.
 */
export default class MigrateStoredForms extends Command {
  static override description =
    'List what the upgrade to protocol 19 does with the stored rows that hold a form in an old shape '
    + '(a view container\'s form, a formViews entry, a viewKind: \'form\' item), and whether it can switch: the rows '
    + 'it moves, folds and removes, and the rows that hold it, with the action for each (ADR-0159 D7). Read-only.';

  static override examples = [
    '$ os migrate stored-forms',
    '$ os migrate stored-forms --json',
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
      description: 'Compose as `os serve --dev` does: the config\'s devPlugins and the development .env files. '
        + 'Pass it when the deployment boots with --dev (`os dev`).',
    }),
  };

  async run(): Promise<void> {
    const { flags } = await this.parse(MigrateStoredForms);
    const timer = createTimer();
    if (!flags.json) printHeader('Migrate · stored-forms');

    const occupancy = await probeMigrationTarget(flags['database-url'], { dev: flags.dev === true });
    if (occupancy.status === 'busy' && !flags.json) {
      printWarning(`${describeOccupancy(occupancy)} The census below writes no row or table. ${JOURNAL_MODE_SWITCH_NOTE}`);
    }
    if (occupancy.status === 'unknown' && !flags.json) {
      printWarning(`Could not check whether the database is in use — ${occupancy.detail}`);
    }
    if (!flags.json) printStep('Composing the deployment (read-only)…');

    let stack;
    try {
      stack = await bootSchemaStack({
        jsonOutput: flags.json,
        ...(flags['database-url'] ? { databaseUrl: flags['database-url'] } : {}),
        composeHostStack: true,
        composeAuthGatedSecurity: true,
        // [#44990] Whose form a stored row holds is read from the packages, the INSTALLED ones included.
        composeInstalledPackages: true,
        serveFlags: { dev: flags.dev === true, ...(flags.preset ? { preset: flags.preset } : {}) },
        deferSchemaDdl: true,
        readOnlyProbe: true,
      });
    } catch (error: any) {
      if (flags.json) { await emitJson({ error: error.message, ...errorCodeFields(error) }, 0, { compact: true }); this.exit(1); return; }
      printError(error.message || String(error));
      this.exit(1);
      return;
    }

    let exitCode = 0;
    try {
      exitCode = await this.report(stack, flags.json === true, timer);
    } catch (error: any) {
      if (isExitSignal(error)) throw error;
      exitCode = 1;
      if (flags.json) await emitJson({ error: error.message, ...errorCodeFields(error) }, 0, { compact: true });
      else printError(error.message || String(error));
    } finally {
      await stack.shutdown();
    }
    if (exitCode !== 0) this.exit(exitCode);
  }

  private async report(
    stack: Awaited<ReturnType<typeof bootSchemaStack>>,
    json: boolean,
    timer: { elapsed: () => number; display: () => string },
  ): Promise<number> {
    const unloadable = describeUnloadableHostConfig(stack.composition);
    if (unloadable !== null) {
      if (json) await emitJson({ error: 'host_config_unloadable', message: unloadable }, 0, { compact: true });
      else printError(unloadable);
      return 1;
    }
    const protocol = stack.kernel.getService('protocol') as object | undefined;
    // The census reads the protocol instance through its host (`listStoredFormsOf`,
    // `@objectstack/metadata-protocol`): a function beside the facade, not a method on it.
    const { listStoredFormsOf } = await import('@objectstack/metadata-protocol');
    if (typeof (protocol as { getMetaItems?: unknown } | undefined)?.getMetaItems !== 'function') {
      throw new Error(
        'No metadata protocol on this stack, so sys_metadata cannot be read. '
        + 'Run this from the project root whose stack registers the ObjectQL engine.',
      );
    }
    const reads = absentTableReads(stack);
    const census = reads.absent('sys_metadata') ? EMPTY : await listStoredFormsOf(protocol as Parameters<typeof listStoredFormsOf>[0]);
    const { precheck } = census;
    const runRefused = storedFormRunRefusal(census, (protocol as { engine?: unknown }).engine);
    const bodyRefusals = storedFormBodyRefusals(census);
    // [#44990] The forms of an installed app that could not be read: the switch waits for them.
    const unreadForms = formsOfUnreadPackages(stack.composition, census);

    if (json) {
      reads.notice(true);
      await emitJson({
        database: stack.dbLabel,
        hostConfig: stack.composition.hostConfigPath,
        installedPackages: installedPackagesOf(stack.composition),
        canSwitch: precheck.canSwitch && bodyRefusals.length === 0 && unreadForms.length === 0,
        ...(runRefused !== undefined ? { runRefused } : {}),
        counts: precheck.counts,
        holds: precheck.holds,
        bodyRefusals,
        formsOfUnreadPackages: unreadForms,
        forms: census.forms,
        unreadable: census.unreadable,
        drafts: census.drafts,
        sharedSlugs: census.sharedSlugs,
        duration: timer.elapsed(),
      });
      return 0;
    }

    printInfo(`Database: ${chalk.white(stack.dbLabel)}`);
    if (stack.composition.hostConfigPath) printInfo(`Host config: ${chalk.white(stack.composition.hostConfigPath)}`);
    reads.notice(false);
    printInstalledPackages(stack.composition, 'The forms it ships are not known here, and a stored row that customizes one reads as the environment\'s own form.');
    console.log('');
    const incomplete = incompleteAnswer(stack.composition, 'No stored row that holds the upgrade was found');
    if (census.forms.length === 0 && census.unreadable.length === 0 && census.drafts.length === 0) {
      if (incomplete !== null) {
        printWarning(incomplete);
        return 0;
      }
      printSuccess(`No stored row holds a form in an old shape — nothing for the upgrade to move ${chalk.dim(`(${timer.display()})`)}`);
      return 0;
    }
    if (census.forms.length > 0) {
      console.log(chalk.bold(`${census.forms.length} form(s) in stored rows:`));
      for (const plan of census.forms) console.log(`  • '${plan.form}' ${storedFormAddressText(plan.address)}: ${storedFormPlanText(plan)}`);
      console.log('');
    }
    if (census.unreadable.length > 0) {
      console.log(chalk.bold(`${census.unreadable.length} stored view(s) whose form content cannot be read (each holds the upgrade):`));
      for (const hold of census.unreadable) console.log(`  • ${holdText(hold)}`);
      console.log('');
    }
    if (census.drafts.length > 0) {
      console.log(chalk.bold(`${census.drafts.length} draft view row(s) with form content in an old shape, neither moved nor deleted. After the upgrade an old-shape draft cannot be published: publish the ones you want to keep first.`));
      for (const d of census.drafts) console.log(`  • ${d.type} "${d.name}", ${d.packageId !== undefined ? `package '${d.packageId}'` : 'no package'}`);
      console.log('');
    }
    if (bodyRefusals.length > 0) {
      console.log(chalk.bold(`${bodyRefusals.length} form body(ies) the protocol-19 form schema refuses:`));
      for (const refusal of bodyRefusals) console.log(`  • ${storedFormBodyRefusalText(refusal)}`);
      console.log('');
    }
    for (const shared of census.sharedSlugs) {
      printInfo(`/forms/${shared.slug} is declared by ${shared.forms.map((f) => `'${f}'`).join(' and ')}.`);
    }
    const c = precheck.counts;
    printInfo(`${c.keep} kept, ${c.move} to move, ${c.remove} to remove, ${c.left_in_place} left in place, ${precheck.holds.length} holding the upgrade.`);
    if (runRefused !== undefined) {
      printWarning(runRefused);
    } else if (bodyRefusals.length > 0) {
      // Never green over a body the runtime would serve invalid (ADR-0159 D2).
      printWarning(storedFormBodyRefusalSummary(bodyRefusals));
    } else if (precheck.canSwitch && unreadForms.length > 0) {
      printWarning(formsOfUnreadPackagesText(19, unreadForms));
    } else if (precheck.canSwitch && incomplete !== null) {
      printWarning(incomplete);
    } else if (precheck.canSwitch) {
      printSuccess(`The upgrade can switch: no stored row holds it ${chalk.dim(`(${timer.display()})`)}`);
    } else {
      // Each hold prints the action for its own cause; not every cause can be removed on this release (ADR-0159 D7-c).
      printWarning(`The upgrade would not switch: ${precheck.holds.length} row(s) hold it. Each is listed above with the action for its cause.`);
    }
    return 0;
  }
}
