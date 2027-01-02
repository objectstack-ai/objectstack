// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which params an action asks for, given what was entered: the ONE reading of a
 * param's `visibleWhen` and `requiredWhen` (`@objectstack/spec`
 * `ActionParamSchema`, objectstack#47671).
 *
 * Three callers, one rule: the console's param dialog, its dialog for several
 * selected records, and the server's param check before an action runs
 * (`@objectstack/runtime` `enforceActionParams`), which REST, the console and an
 * AI agent all pass. It lives here for the reason the field-lock verdict does
 * (`field-hand-lock.ts`): a server links this package and no UI package.
 *
 * ## What a condition reads
 *
 * - `record`: the values entered for the action's params, by param name. Every
 *   declared param has a key. One with no value reads as `null`, so a condition
 *   never faults on a missing key, and so does one that is not asked for.
 * - `current_user`: the person running the action, with the members the server
 *   knows ({@link ActionParamConditionUser}). The console's fuller user is cut
 *   to the same members, so the two sides cannot answer differently.
 *
 * ## Order
 *
 * A param that is not asked for reads as `null` in every other condition, so
 * one `visibleWhen` can hide a param that another reads. The verdict is taken
 * again until it no longer changes. Params whose conditions read each other in
 * a circle are refused when the metadata is checked; the pass count is bounded
 * all the same.
 *
 * ## A condition that cannot be evaluated (ADR-0137)
 *
 * `visibleWhen`: the param is asked for, and a static `required` holds.
 * `requiredWhen`: the param is not marked as required, and the reason is in
 * {@link ActionParamConditionVerdict.unjudged}, on which a submit is refused.
 */
import { createEvalUser } from '@objectstack/spec/browser-safe';

import { evalFieldPredicate, type FieldRulePredicate } from './field-predicate';

/** The keys of a declared param this verdict reads. */
export interface ConditionalActionParam {
  name: string;
  required?: boolean;
  visibleWhen?: FieldRulePredicate | null;
  requiredWhen?: FieldRulePredicate | null;
}

/** The person running the action, as the server knows them. */
export interface ActionParamConditionUser {
  id: string;
  positions?: readonly string[] | null;
  organizationId?: string | null;
}

export interface ActionParamConditionVerdict {
  /** The params not asked for: their `visibleWhen` is not true. */
  hidden: ReadonlySet<string>;
  /** The params that must carry a value: asked for, and required by either key. */
  required: ReadonlySet<string>;
  /** The asked-for params whose `requiredWhen` could not be evaluated, with the reason. */
  unjudged: ReadonlyMap<string, string>;
}

/** Whether an entered value counts as a value: not absent, not `null`, not blank text. */
function isEntered(value: unknown): boolean {
  return value !== undefined && value !== null && !(typeof value === 'string' && value.trim() === '');
}

/** The members of the acting user a condition may read, whatever else the caller's user carries. */
function conditionUser(user: unknown): ReturnType<typeof createEvalUser> | undefined {
  const given = user as Partial<ActionParamConditionUser> | null | undefined;
  if (given?.id === undefined || given.id === null || given.id === '') return undefined;
  return createEvalUser({
    id: String(given.id),
    positions: Array.isArray(given.positions) ? given.positions : [],
    organizationId: given.organizationId ?? null,
  });
}

/**
 * Judge every param's `visibleWhen` and `requiredWhen` over the submitted values.
 *
 * @param params    Every declared param, including one the page withholds.
 * @param submitted The values as they would be SUBMITTED: a picked file is its
 *                  id, not the widget's object.
 * @param user      The person running the action; absent for a system call, where
 *                  `current_user` is unbound and a condition that reads it cannot
 *                  be evaluated.
 * @param where     `label` names the action in the one-time warning about a
 *                  condition that cannot be evaluated. `timezone` is the zone
 *                  whose day `today()` names; absent, the UTC day.
 */
export function judgeActionParamConditions(
  params: readonly ConditionalActionParam[],
  submitted: Readonly<Record<string, unknown>>,
  user: unknown,
  where: { label?: string; timezone?: string } = {},
): ActionParamConditionVerdict {
  const subject = conditionUser(user);
  const scope = subject ? { current_user: subject } : undefined;
  const locate = (rule: string, name: string) =>
    `${rule} of param '${name}'${where.label ? ` of action "${where.label}"` : ''}`;

  const recordWithout = (hidden: ReadonlySet<string>): Record<string, unknown> => {
    const record: Record<string, unknown> = {};
    for (const { name } of params) {
      const value = submitted[name];
      record[name] = !hidden.has(name) && isEntered(value) ? value : null;
    }
    return record;
  };

  const conditional = params.filter((p) => p.visibleWhen != null);
  let hidden: ReadonlySet<string> = new Set();
  // One pass more than there are conditions settles any order that has no circle.
  for (let pass = 0; conditional.length > 0 && pass <= conditional.length; pass++) {
    const record = recordWithout(hidden);
    const next = new Set<string>();
    for (const p of conditional) {
      const shown = evalFieldPredicate(p.visibleWhen, record, true, undefined, scope, {
        context: locate('visibleWhen', p.name),
      }, where.timezone);
      if (!shown) next.add(p.name);
    }
    const settled = next.size === hidden.size && [...next].every((name) => hidden.has(name));
    hidden = next;
    if (settled) break;
  }

  const record = recordWithout(hidden);
  const required = new Set<string>();
  const unjudged = new Map<string, string>();
  for (const p of params) {
    if (hidden.has(p.name)) continue;
    if (p.required === true) {
      required.add(p.name);
      continue;
    }
    if (p.requiredWhen == null) continue;
    const needed = evalFieldPredicate(p.requiredWhen, record, false, undefined, scope, {
      context: locate('requiredWhen', p.name),
      onFault: (reason) => unjudged.set(p.name, reason),
    }, where.timezone);
    if (needed) required.add(p.name);
  }
  return { hidden, required, unjudged };
}
