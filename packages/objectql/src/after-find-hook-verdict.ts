// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Would an `afterFind` hook run on THIS read? Asked before the read is made, by
 * the relation semi-join (`relation-semi-join.ts`), which answers a condition on
 * a related object without reading that object's rows. A hook that runs may
 * narrow the rows, so a read it runs on is never answered that way; a hook that
 * does not run on the read takes nothing from it.
 *
 * ## Why it can be known
 *
 * A hook bound from metadata may declare a `condition`, and the binder puts the
 * gate that evaluates it around the handler (`wrapDeclarativeHook`,
 * `hook-wrappers.ts`). On a read event the gate binds the read's request, the
 * hook context's `input`, and no record. That `input` is final once the
 * middleware chain and the `beforeFind` hooks have run, which is where
 * `ObjectQL#find` stops a planned read. So the answer is asked there, of the very
 * context the `afterFind` dispatch would be handed, in the scope the gate uses.
 *
 * Two questions, one per moment:
 *
 *  - {@link afterFindHooksAllDeclareACondition}, before anything is read:
 *    could the answer be "none runs"? Where one registration has no condition,
 *    it cannot, and the read is not planned at all.
 *  - {@link afterFindHookWouldRun}, at the planned read's driver call.
 *
 * ## ⛔ "It would not run" is only ever a condition that evaluated to false
 *
 * Skipping a hook that would have run is a security fault: a read rule may live
 * in it. So everything else counts as running: a hook registered in code (it
 * carries no `meta`, and no gate), a hook with no condition, a condition that
 * does not compile or cannot be evaluated on this request (its gate refuses the
 * read, and that refusal has to reach the caller), and a context whose
 * `previous` or `input.data` something filled, which the gate would bind in the
 * request's place. The dispatch's own two exclusions are read through its own
 * functions: the objects a registration covers, and a switched-off package.
 * `skipAutomations` is not read, as `hasHooksFor` does not read it: such a read
 * keeps the id read, which is slower and never wrong.
 *
 * `meta` is the binder's mark on a registration it made. No member of the
 * public `registerHook` contract sets it, and the dispatch already reads it as
 * "this entry is the declared hook" (`skipAutomations`).
 */

import type { HookContext } from '@objectstack/spec/data';
import { ExpressionEngine } from '@objectstack/formula';
import { hookMatchesObject, type HookEntry } from './engine-top-level.js';
import { isWithheldNow } from './hook-package-switch.js';
import { declaredHookCondition } from './hook-wrappers.js';
import { ruleScope } from './validation/rule-validator.js';

/** The `afterFind` registrations the dispatch would hand a read of `object` to. */
function reachedBy(entries: readonly HookEntry[], object: string): HookEntry[] {
  return entries.filter((entry) => hookMatchesObject(entry, object) && !isWithheldNow(entry));
}

/** The condition the binder's gate evaluates ahead of `entry`'s handler, or `undefined` where there is none. */
function gateOf(entry: HookEntry): ReturnType<typeof declaredHookCondition> {
  return entry.meta ? declaredHookCondition(entry.meta) : undefined;
}

/**
 * Has every `afterFind` registration that reaches a read of `object` a condition,
 * so that none of them may run? True where there is none at all. Registry facts
 * only: no condition is evaluated.
 */
export function afterFindHooksAllDeclareACondition(entries: readonly HookEntry[], object: string): boolean {
  return reachedBy(entries, object).every((entry) => gateOf(entry) !== undefined);
}

/**
 * Would the `afterFind` dispatch run a hook on the read `ctx` is the hook context
 * of? Asked with the context as it stands after `beforeFind`, before the driver
 * call. The conditions are evaluated in dispatch order against one unchanged
 * request: a hook that runs could change it for the next one, and then the answer
 * is already yes.
 */
export function afterFindHookWouldRun(engine: unknown, ctx: HookContext): boolean {
  const entries = (engine as { hooks: ReadonlyMap<string, readonly HookEntry[]> }).hooks.get('afterFind') ?? [];
  const reached = reachedBy(entries, ctx.object);
  if (reached.length === 0) return false;
  const request = ctx.input as Record<string, unknown>;
  // The gate would bind these instead of the request (`pickRecordPayload`, `pickPreviousPayload`).
  if (ctx.previous !== undefined || request.data !== undefined) return true;
  const timezone = (ctx.api as unknown as { executionContext?: { timezone?: string } } | undefined)?.executionContext?.timezone;
  return reached.some((entry) => {
    const condition = gateOf(entry);
    if (condition === undefined) return true;
    const answer = ExpressionEngine.evaluate<boolean>(condition, ruleScope(request, undefined, timezone));
    return !answer.ok || Boolean(answer.value);
  });
}
