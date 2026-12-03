// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta --from N` — the own field rows beside Modify All that the
 * protocol-19 field-axis split narrows although the chain writes
 * `viewAllFields: true` beside the bit (ruling of record 6912661484, step 3).
 *
 * The edit line the chain prints for such an entry is right: the bit keeps the
 * reads Modify All cast on every field the set's own rows leave alone. What it
 * cannot keep is Modify All's vote OVER the set's own rows: from 18.3.0 to
 * 18.6.0 a set with Modify All on `contact` and its own `'contact.salary':
 * { readable: false }` row read and edited `salary`; from 19 that row binds
 * and the field is hidden from the set's holders. Validate and build stay
 * green either way, so without a line naming the row the upgrade takes the
 * field away silently. The predicate is the spec's
 * ({@link ownFieldRowsBesideModifyAll}), shared with the `--stored` review
 * list; this module only walks a source stack for it and prints it.
 *
 * The protocol-18 answer printed is 18.3.0's to 18.6.0's: `--from` names a
 * major, so the list cannot tell a source last run on an earlier 18.x. Its
 * header says which releases it describes, and the step-19 semantic entry,
 * printed in every run that crosses into 19 whether this list is empty or
 * not, carries the note for 18.0.0 to 18.5.0 (see the spec predicate's
 * "Which 18.x the answer describes").
 */

import chalk from 'chalk';
import {
  ALL_CONVERSIONS,
  ownFieldRowsBesideModifyAll,
  type OwnFieldRowBesideModifyAll,
  type OwnFieldRowProtocol18Outcome,
  type OwnFieldRowProtocol19Outcome,
} from '@objectstack/spec';
import { applyMetaMigrations } from '@objectstack/spec/migrations';

/** The conversion whose rewritten entries the list is read beside. */
const CONVERSION_ID = 'permission-view-all-fields-beside-record-bypass';

/** One narrowed own field row of one source permission set. */
export interface OwnFieldRowNarrowingSite extends OwnFieldRowBesideModifyAll {
  /** The permission set's `name`. */
  set: string;
  /** Where the set sits in the stack the chain replays: `permissions[0]`, or `packages[1].manifest.permissions[0]`. */
  at: string;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Every narrowed own field row of the stack's permission sets, read over the
 * stack as it enters the conversion's hop (the chain replayed up to the major
 * below it first, where `--from` is lower), and over each
 * `packages[].manifest` body of an assembled stack the same way. Empty when the
 * run does not cross into the conversion's major.
 */
export function ownFieldRowNarrowingSites(
  stack: Record<string, unknown>,
  fromMajor: number,
  toMajor: number,
): OwnFieldRowNarrowingSite[] {
  const conversion = ALL_CONVERSIONS.find((c) => c.id === CONVERSION_ID);
  if (!conversion) return [];
  const major = conversion.toMajor;
  if (!(fromMajor < major && toMajor >= major)) return [];

  const bodies: Array<{ prefix: string; body: Record<string, unknown> }> = [{ prefix: '', body: stack }];
  if (Array.isArray(stack.packages)) {
    stack.packages.forEach((entry, i) => {
      if (isPlainRecord(entry) && isPlainRecord(entry.manifest)) bodies.push({ prefix: `packages[${i}].manifest.`, body: entry.manifest });
    });
  }

  const sites: OwnFieldRowNarrowingSite[] = [];
  for (const { prefix, body } of bodies) {
    const entering = fromMajor < major - 1 ? applyMetaMigrations(body, fromMajor, major - 1).stack : body;
    const sets = (entering as { permissions?: unknown }).permissions;
    if (!Array.isArray(sets)) continue;
    sets.forEach((set, i) => {
      if (!isPlainRecord(set)) return;
      for (const row of ownFieldRowsBesideModifyAll(set)) {
        sites.push({ set: String(set.name ?? ''), at: `${prefix}permissions[${i}]`, ...row });
      }
    });
  }
  return sites;
}

const PROTOCOL_18: Record<OwnFieldRowProtocol18Outcome, string> = {
  'read-and-edit': 'read and edit on 18.3.0 to 18.6.0 (Modify All voted over the set\'s own row)',
};

const PROTOCOL_19: Record<OwnFieldRowProtocol19Outcome, string> = {
  hidden: 'hidden, no read and no edit (the set\'s own `readable: false` row binds)',
  'read-only': 'read only (the set\'s own row binds, and it grants no edit)',
  'read-only-where-when-matches':
    'read, and locked on the rows the row\'s `when` matches (elsewhere the row votes nothing and the field '
    + 'follows the other sets and the object grant)',
  'edit-only-where-when-matches':
    'read, and this set votes the edit only on the rows the row\'s `when` matches (elsewhere the field follows '
    + 'the other sets and the object grant, and another set\'s lock is no longer out-voted)',
};

/**
 * Group ②c — the narrowed own field rows, after the applied edits and the form
 * move sites, before the semantic notices: each names the set, the entry, the
 * row, the protocol-18 and protocol-19 answer through that set, and the choice.
 */
export function printOwnFieldRowNarrowing(sites: readonly OwnFieldRowNarrowingSite[]): void {
  if (sites.length === 0) return;
  console.log(chalk.bold(chalk.yellow(
    `  ${sites.length} own field row(s) beside Modify All that protocol 19 narrows — `
    + 'the `viewAllFields: true` written beside the bit does not keep them '
    + '(the protocol-18 answer is 18.3.0 to 18.6.0\'s; for a source last run on an earlier 18.x, see the '
    + 'manual change on View All and Modify All below):',
  )));
  for (const site of sites) {
    console.log(
      `    ${chalk.yellow('⚠')} permission set '${site.set}' (${site.at}), objects entry '${site.object}', `
      + `field row '${site.field}'`,
    );
    console.log(chalk.dim(`        protocol 18: ${PROTOCOL_18[site.protocol18]}`));
    console.log(chalk.dim(`        protocol 19: ${PROTOCOL_19[site.protocol19]}`));
    console.log(chalk.dim(`        choice: ${site.choice}`));
  }
  console.log('');
}
