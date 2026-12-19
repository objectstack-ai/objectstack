// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42000] A validation rule predicate that reads `previous` unguarded on a
 * rule that runs on insert.
 *
 * The rule validator (`evaluateValidationRules`, `@objectstack/objectql`)
 * binds `previous` to `null` on an insert (`previousBinding`) for every
 * predicate the rule carries, a `conditional`'s `when` and its nested
 * branches included. Measured there, on a rule whose `events` include
 * `insert` (the default):
 *
 *   - `previous.status == 'x'`, `previous.n > 5` on a `required` column →
 *     `No such key: <f>`, and an `error` rule rejects the write as
 *     unevaluable (`nullPreviousReadDetail` names the read);
 *   - `previous != null && previous.status == 'x'` → evaluates, no fault.
 *
 * `os validate` and the object publish door answered nothing for either
 * (the null guard judges only a column the object leaves nullable), so the
 * author heard it from the first refused create. This is the hook condition
 * rule (`validate-hook-condition-scope.ts`, #33529 / #41996) applied to the
 * rule's predicates: the same guard model (`previous != null`, `has()`,
 * `previous == null` on the false side, through `&&` / `||` / `?:`, an
 * enclosing `when` that proves `previous` a row on the branch taken), the same
 * hand-off to the null guard for an ordering operand it reported, so a read
 * gets one finding. Off the insert path (`events: ['update']`) nothing is
 * judged: there `previous` is the prior row.
 *
 * `validate-expressions.ts` calls this from its one validation-rule body
 * (`judgeValidationRule`), which the build and the object / extension save
 * door both run.
 */

import type { EnclosingWhen } from './validate-null-guards.js';
import { insertFaultingPreviousReads, previousProvenRowOn } from './validate-hook-condition-scope.js';

/** The write contexts a rule runs on: `events`, `['insert', 'update']` when absent (`validation.zod.ts`). */
function ruleEvents(rule: Record<string, unknown>): string[] {
  return Array.isArray(rule.events) ? rule.events.filter((e): e is string => typeof e === 'string') : ['insert', 'update'];
}

const ticked = (names: readonly string[]): string => names.map((n) => `\`${n}\``).join(', ');

/**
 * The finding message for one predicate of `rule` (the top-level rule, whose
 * `events` govern its nested branches too), or `null` when it reads no
 * `previous` column that faults on an insert.
 *
 * @param subject How the site names the predicate, e.g. `validation rule 'r'`.
 * @param source The predicate's CEL source.
 * @param enclosing The `conditional`s' `when`s enclosing it, and the branch taken.
 * @param nullGuardReported The `previous.<f>` operands the null guard reported on it.
 * @param advisory The rule is `warning` / `info`: the runtime skips it rather than rejecting the write.
 */
export function validationRuleInsertPreviousMessage(
  rule: Record<string, unknown>,
  subject: string,
  source: string,
  enclosing: readonly EnclosingWhen[],
  nullGuardReported: readonly string[],
  advisory: boolean,
): string | null {
  const events = ruleEvents(rule);
  if (!events.includes('insert')) return null;
  const presumedRow = enclosing.some((e) => previousProvenRowOn(e.whenSource, e.branch));
  const reads = insertFaultingPreviousReads(source, { nullGuardReported: new Set(nullGuardReported), presumedRow });
  if (reads.length === 0) return null;
  const first = reads[0]!;
  const outcome = advisory
    ? 'the rule is skipped on every insert (it is advisory, so the write proceeds and its advisory never fires there)'
    : 'the insert is rejected as unevaluable';
  const remedy = events.includes('update')
    ? `Guard it so the insert never reads it: \`previous != null && ${first} …\` (false on an insert), ` +
      `\`previous == null || …\` (true on an insert), or read it optionally ` +
      `(\`${first.replace(/^previous\./, 'previous.?')}.orValue(DEFAULT)\`). ` +
      `\`${first} != null\` is not a guard there: it reads through the null too.`
    : 'On `insert` alone `previous` is always null, so the read can never hold: test `record` alone, or run ' +
      "the rule on `events: ['update']`.";
  return (
    `${subject} reads ${ticked(reads)}, but the rule runs on \`insert\`, where \`previous\` is null: the read ` +
    `faults with \`No such key\` and ${outcome}. ${remedy}`
  );
}
