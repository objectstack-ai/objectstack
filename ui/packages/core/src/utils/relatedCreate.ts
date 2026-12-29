/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The parent's say in creating a child under it (objectstack#45599).
 *
 * A child object's `userActions.create` predicates evaluate against the record
 * in scope where the create is offered: under a parent, the PARENT record.
 * Every entry that creates a child under a parent asks here, so New, Add and a
 * line table's Add line cannot give one parent two answers.
 *
 * This is the layer ON TOP of `resolveAffordance`: a predicate narrows an
 * affordance the object, its served operations and the caller's grant already
 * allow, and never re-opens one they closed.
 */

import { evalRowPredicate, type RowPredicateOptions } from '../evaluator/listConditional.js';
import type { RowCrudPredicates } from './managedBy.js';

/** The record a create predicate reads, and what it is read with. */
export interface CreatePredicateParent {
  /** The parent record as it stands; absent while it is still being read. */
  record: Record<string, unknown> | null | undefined;
  /** The PARENT object's fields, so a relation binds as its stored key. */
  fields?: unknown;
  /** The host's predicate scope (`features`, `os.user`, …). */
  scope?: Record<string, unknown>;
}

/**
 * Evaluate one create predicate against the parent record: `useRowPredicate`
 * with `fallback: false` and the one-time warning, but without a hook, because
 * a host answers for a variable number of related lists at once.
 *
 * Whether the predicate was DECLARED is the caller's question. An empty one
 * that reaches this function is unevaluable and answers `false`.
 */
export function evalCreatePredicate(
  predicate: unknown,
  label: string,
  { record, fields, scope }: CreatePredicateParent,
): boolean {
  // A boolean is an answer, not an expression: the engine would refuse it.
  if (typeof predicate === 'boolean') return predicate;
  if (predicate == null || predicate === '') return false;
  return evalRowPredicate(predicate as Parameters<typeof evalRowPredicate>[0], record ?? {}, {
    fallback: false,
    scope,
    warnOnError: true,
    label,
    fields: fields as RowPredicateOptions['fields'],
  });
}

/**
 * Does the child's `create.visibleWhen` let a child be created under this
 * parent? Fails closed; a child that declares no condition answers `true`
 * without an evaluation. `predicates` are the `relatedNew` verdict's.
 */
export function relatedCreateVisible(
  predicates: RowCrudPredicates | undefined,
  parent: CreatePredicateParent,
): boolean {
  return evalCreatePredicate(predicates?.visibleWhen ?? true, 'builtin:create:visibleWhen', parent);
}
