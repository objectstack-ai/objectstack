// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta` — the two lines group ④ adds beside its count of the
 * notices proven absent (ADR-0087 D3; the count itself is printed by
 * `printAbsentNotices` in `commands/migrate/meta.ts`).
 *
 * - The count is printed even when it is zero, whenever the run crossed an
 *   entry that carries a relevance question: an author reading a full list
 *   can tell "nothing was proven absent" from "nothing was asked".
 * - The entries whose question the chain could not answer
 *   (`MigrationChainResult.unanswered`) are counted, with what it could not
 *   read: a stack that lists a plugin proves nothing absent, and says so
 *   instead of handing every notice over without a reason.
 *
 * Both lines only explain. Neither moves a notice off ③'s list, and neither
 * reads prose: the count comes from `absentTodos`, the explanation from
 * `unanswered`, both the chain's.
 */

import chalk from 'chalk';
import type { MigrationChainResult } from '@objectstack/spec/migrations';

/**
 * The `unread` paths that are carriers of metadata the stack does not show —
 * `MigrationChainResult.unanswered` documents them — and whose presence the
 * second explanatory line is about.
 */
const PLUGIN_CARRIERS: ReadonlySet<string> = new Set(['plugins', 'devPlugins', 'tiers']);

/** The line counting the notices proven absent when there are none, printed only if a question was asked. */
export const NONE_PROVEN_ABSENT_LINE =
  '  0 more manual change(s) not listed: no surface they ask about was proven absent from this stack.';

/**
 * Says why the questions the chain could not answer left their notices on
 * the list above: how many, and what the evaluation could not read. Prints
 * nothing when every question was answered.
 */
export function printUnansweredRelevance(result: MigrationChainResult): void {
  const open = result.unanswered;
  if (!open || open.todos.length === 0) return;
  // The chain names at least one path for every open question; should it name
  // none, the line says so rather than printing an empty list.
  const unread = open.unread.length > 0
    ? open.unread.map((path) => `\`${path}\``).join(', ')
    : 'a value it was not told about';
  console.log(
    chalk.dim(
      `    ${open.todos.length} of the manual change(s) listed above ask whether this stack declares their `
      + `surface, and this run could not prove it absent: it cannot read ${unread}.`,
    ),
  );
  if (open.unread.some((path) => PLUGIN_CARRIERS.has(path))) {
    console.log(
      chalk.dim(
        '    A plugin, or a platform plugin a `tiers` preset loads, can register metadata at boot that the '
        + 'stack does not show, so no surface is proven absent while one is listed.',
      ),
    );
  }
}

/**
 * Group ④ when the chain proved nothing absent: the zero count, when the run
 * crossed an entry that carries a relevance question, then why the questions
 * it could not answer stayed open. Prints nothing when no entry crossed asks.
 */
export function printNoneProvenAbsent(result: MigrationChainResult): void {
  if (!result.todos.some((t) => t.relevantWhen)) return;
  console.log(chalk.dim(NONE_PROVEN_ABSENT_LINE));
  printUnansweredRelevance(result);
  console.log('');
}
