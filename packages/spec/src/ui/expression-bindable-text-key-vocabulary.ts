// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The closed expression-bindable text keys, as plain values: the vocabulary,
 * the per-component carriage, and the lookup a SchemaRenderer evaluation memo
 * asks. The ruling that closed the vocabulary, and what each row measured, are
 * the module header of `./expression-bindable-text-keys.zod.ts`, whose
 * `ExpressionBindableTextKeySchema` is built from this list.
 *
 * Zod-free, so the console's first load reads them without the schema graph
 * (`@objectstack/spec/browser-safe`, #40029).
 */

/**
 * The closed key vocabulary, per the 08-17 ruling's terms. Order is the
 * ruling's own listing order; the enum is CLOSED — growing it is a maintainer
 * decision (a new ruling), not a patch.
 */
export const EXPRESSION_BINDABLE_TEXT_KEYS = [
  'title',
  'label',
  'value',
  'description',
] as const;

export type ExpressionBindableTextKey =
  (typeof EXPRESSION_BINDABLE_TEXT_KEYS)[number];

export function isExpressionBindableTextKey(
  key: string
): key is ExpressionBindableTextKey {
  return (EXPRESSION_BINDABLE_TEXT_KEYS as readonly string[]).includes(key);
}

/**
 * Component type → the subset of {@link EXPRESSION_BINDABLE_TEXT_KEYS} its
 * renderer both evaluates and reads back. Runtime-readable on purpose: the
 * objectui memo consumes this map (via {@link expressionBindableTextKeysFor}),
 * it does not keep a twin list. Frozen — the map IS the contract, and a
 * consumer mutating its copy would fork it silently.
 */
export const EXPRESSION_BINDABLE_TEXT_KEYS_BY_COMPONENT = Object.freeze({
  statistic: Object.freeze(['label', 'value', 'description'] as const),
  card: Object.freeze(['title', 'description'] as const),
  button: Object.freeze(['label'] as const),
}) satisfies Readonly<
  Record<string, readonly ExpressionBindableTextKey[]>
>;

const NO_EXPRESSION_BINDABLE_TEXT_KEYS: readonly ExpressionBindableTextKey[] =
  Object.freeze([]);

/**
 * The mechanical per-component answer: which of the closed keys does the
 * evaluation memo evaluate for `componentType`? Unlisted types get the frozen
 * empty set — that IS the contract for them (closed, never inferred), not a
 * tolerant fallback. Guarded with an own-property check so prototype-chain
 * names (`'constructor'`, `'toString'`, …) arriving as author-controlled type
 * strings cannot answer with a function off `Object.prototype`.
 */
export function expressionBindableTextKeysFor(
  componentType: string
): readonly ExpressionBindableTextKey[] {
  if (
    Object.prototype.hasOwnProperty.call(
      EXPRESSION_BINDABLE_TEXT_KEYS_BY_COMPONENT,
      componentType
    )
  ) {
    return EXPRESSION_BINDABLE_TEXT_KEYS_BY_COMPONENT[
      componentType as keyof typeof EXPRESSION_BINDABLE_TEXT_KEYS_BY_COMPONENT
    ];
  }
  return NO_EXPRESSION_BINDABLE_TEXT_KEYS;
}
