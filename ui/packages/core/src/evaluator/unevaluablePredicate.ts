/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Is this value a gate the author DECLARED but the client cannot EVALUATE?
 * (objectui#11358) — the definition lives in `@objectstack/formula`
 * (`field-predicate.ts`, with its full three-state rationale), beside the
 * field-rule predicate evaluator that tags its reason, moved there with the
 * field-lock verdict (ruling 「5395 A」 on objectstack-ai/cloud#5395).
 *
 * Read in this package by the normalizer (`toPredicateInput`), the evaluation
 * step (`ExpressionEvaluator.evaluateCondition`) and the dev-mode schema
 * validator. ⛔ Not re-exported from this package's entry: it is the internal
 * definition those readers share, not a console API.
 */
export { isUnevaluablePredicate, UNEVALUABLE_PREDICATE_REASON } from '@objectstack/formula';
