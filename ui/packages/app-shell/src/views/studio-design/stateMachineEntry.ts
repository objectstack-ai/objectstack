/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The starting states of a `state_machine` rule (`initialStates`), for the
 * Validations panel: which rule owes them, and the edits the panel keeps back
 * while one does.
 *
 * The publish door refuses an enabled machine that names none and either runs
 * on Create or lets a state be cleared (`state-machine-no-initial-states` in
 * `@objectstack/lint`), and that refusal takes every other change on the
 * object with it. {@link owesStartingStates} is that rule's condition, read on
 * every render, where the lint package is loaded on demand only;
 * `ObjectValidationsPanel.startingStates.test.tsx` holds the two equal.
 */

import * as React from 'react';

interface EntryRule {
  name?: string;
  type?: string;
  active?: boolean;
  events?: unknown;
  transitions?: unknown;
  initialStates?: unknown;
}

/** Whether the publish door would refuse `rule` for naming no starting state. */
export function owesStartingStates(rule: EntryRule): boolean {
  if (rule.type !== 'state_machine' || rule.active === false) return false;
  if (Array.isArray(rule.initialStates) && rule.initialStates.length > 0) return false;
  // An absent `events` is the spec's default, Create and Update.
  if (rule.events === undefined || rule.events === null) return true;
  if (Array.isArray(rule.events) && rule.events.includes('insert')) return true;
  if (!rule.transitions || typeof rule.transitions !== 'object') return false;
  return Object.values(rule.transitions).some((targets) => Array.isArray(targets) && targets.includes(''));
}

/**
 * Edits of rules ALREADY in the draft that would leave one owing a starting
 * state: ticking Create or "May be cleared", enabling it, unticking its last
 * starting state, or making it a State machine. Written, such an edit would
 * have the next publish refused, so it is kept here, keyed by the rule's name,
 * and the draft keeps the rule as it was. A rule that owes one in the draft
 * already is not held: keeping its edits back would protect nothing.
 *
 * `shown` is `rules` with each held edit in its rule's place. An edit whose
 * rule has left the draft is not shown.
 */
export function useHeldRuleEdits<R extends EntryRule>(rules: readonly R[]) {
  const [held, setHeld] = React.useState<ReadonlyMap<string, R>>(() => new Map());
  const shown = React.useMemo(
    () => (held.size === 0 ? rules : rules.map((r) => held.get(r.name ?? '') ?? r)),
    [rules, held],
  );
  const drop = (name: string) => {
    if (!held.has(name)) return;
    setHeld((prev) => {
      const next = new Map(prev);
      next.delete(name);
      return next;
    });
  };
  /** Keep `next`, an edit of `stored`, back when it is one to hold; `false` when it is to be written. */
  const hold = (stored: R, next: R): boolean => {
    if (!owesStartingStates(next) || owesStartingStates(stored)) return false;
    setHeld((prev) => {
      const edits = new Map(prev);
      edits.delete(stored.name ?? '');
      return edits.set(next.name ?? '', next);
    });
    return true;
  };
  return { shown, held, hold, drop };
}
