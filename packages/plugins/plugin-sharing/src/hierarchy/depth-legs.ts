// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The legs of a record depth, read into the ONE form the resolver answers and
 * caches by.
 *
 * ## The rule
 *
 * A person's posts are the (position, unit) pairs they hold. The depth a post
 * brings applies in the unit that post is anchored to; a post without a unit
 * applies in the person's own units, the ones they are a member of. The
 * platform hands the resolver one leg per depth
 * (`HierarchyScopeContext.depthLegs`, `@objectstack/spec/contracts`):
 *
 *   - `unit`: the people of the named units;
 *   - `unit_and_below`: the people of the named units and of every unit below;
 *   - `own_and_reports`: everyone below the caller on the manager chain. It
 *     names no unit, and no other leg covers or narrows it.
 *
 * The owner set is the caller plus the union of the legs.
 *
 * ## Fail closed
 *
 * A leg this file does not recognise answers nobody: an unknown `scope`, a
 * unit depth whose `units` is neither a list nor `null`, a `depthLegs` that is
 * present and not a list. Only a literal `null` means "the caller's own units".
 * {@link planDepthLegs} tells its caller of each one, for the log.
 *
 * Pure: it names units, it never reads one. Which of them the caller is
 * anchored to now, and which belong to the organization, is `resolver.ts`.
 */

import type { HierarchyDepthLeg } from '@objectstack/spec/contracts';

/** A depth that applies in business units. */
export type UnitDepth = Extract<HierarchyDepthLeg, { units: unknown }>['scope'];

/** What a list of legs asks for, in canonical form: two lists that ask for the same people are deeply equal. */
export interface DepthPlan {
  /** Units named with `unit` only, sorted and unique. */
  readonly unit: readonly string[];
  /** Units named with `unit_and_below`, sorted and unique. A unit is in one list; this one wins. */
  readonly unitAndBelow: readonly string[];
  /** The depth over the caller's own units, the wider one when both are asked; `null` when neither is. */
  readonly ownUnits: UnitDepth | null;
  /** Whether everyone below the caller on the manager chain is asked for. */
  readonly reports: boolean;
}

/**
 * Read `legs` into a {@link DepthPlan}. Takes `unknown`: a producer may be plain
 * JavaScript. `onUnread` hears what could not be read, in words that name no
 * person and no unit; the plan is the same with it and without it.
 */
export function planDepthLegs(legs: unknown, onUnread: (what: string) => void = () => {}): DepthPlan {
  const unit = new Set<string>();
  const unitAndBelow = new Set<string>();
  let ownUnits: UnitDepth | null = null;
  let reports = false;
  if (!Array.isArray(legs)) onUnread('the list of legs');
  for (const leg of Array.isArray(legs) ? (legs as unknown[]) : []) {
    const { scope, units } = (leg ?? {}) as { scope?: unknown; units?: unknown };
    if (scope === 'own_and_reports') {
      reports = true;
      continue;
    }
    if (scope !== 'unit' && scope !== 'unit_and_below') { // unknown: nobody
      onUnread(typeof scope === 'string' ? `the scope ${JSON.stringify(scope.slice(0, 40))}` : 'a scope that is not text');
      continue;
    }
    if (units === null) {
      if (ownUnits !== 'unit_and_below') ownUnits = scope;
      continue;
    }
    if (!Array.isArray(units)) { // names no unit: nobody
      onUnread(`the \`units\` of a \`${scope}\` leg`);
      continue;
    }
    const named = scope === 'unit' ? unit : unitAndBelow;
    for (const id of units as unknown[]) if (id != null && id !== '') named.add(String(id));
  }
  return {
    unit: [...unit].filter((id) => !unitAndBelow.has(id)).sort(),
    unitAndBelow: [...unitAndBelow].sort(),
    ownUnits,
    reports,
  };
}

/**
 * The scope component of the owner-set cache key for `plan`. Equal exactly when
 * the plans are, whatever order the legs and their units arrived in, and never
 * equal to a bare scope name (it opens with `[`).
 */
export function depthPlanKey(plan: DepthPlan): string {
  return JSON.stringify([plan.unit, plan.unitAndBelow, plan.ownUnits, plan.reports]);
}
