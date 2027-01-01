/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The field rules an inline grid edit is checked against before it is sent
 * (objectstack-ai/objectstack#27520): the ones the record form checks, read
 * through the same `buildValidationRules` — `required`, `min` / `max`,
 * `minLength` / `maxLength` and the email / URL / phone pattern — so a value the form
 * would refuse is refused here too, by the same rule, without a round trip.
 *
 * A row that breaks one is refused in the shape the server refuses it in, a
 * `VALIDATION_FAILED` error carrying one `fields[]` entry per broken rule, so
 * the table marks its cells and says its reasons exactly as it does for a
 * server refusal. The server stays the judge: everything it checks that is not
 * listed above (validation rules, uniqueness, state machines) still reaches it.
 */
import { buildValidationRules, fieldRuleRefusals, type FieldRuleRefusal } from '@object-ui/fields';

/** One rule an edited value breaks: the server's `fields[]` entry shape. */
export type InlineRuleRefusal = FieldRuleRefusal;

type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * The rules `changes` breaks, one entry per broken rule, judged against each
 * changed field's declaration in `fields` (a field with no declaration is not
 * judged). `labelOf` names a field the way the grid's header does.
 */
export function inlineEditRuleRefusals(
  changes: Record<string, unknown>,
  fields: Record<string, unknown> | null | undefined,
  labelOf: (field: string) => string,
  t: Translate,
): InlineRuleRefusal[] {
  const refusals: InlineRuleRefusal[] = [];
  if (!fields) return refusals;
  for (const [field, value] of Object.entries(changes)) {
    const def = fields[field];
    if (!def || typeof def !== 'object') continue;
    // A rule set that cannot be read judges nothing: the server stays the judge.
    const rules = (buildValidationRules(def) ?? {}) as Record<string, unknown>;
    refusals.push(...fieldRuleRefusals(field, value, rules, labelOf(field), t));
  }
  return refusals;
}

/**
 * A row refused before it was sent, in the shape the server's refusal arrives
 * in: `code: 'VALIDATION_FAILED'`, the reasons `; `-joined on `message`, and
 * the entries on `fields`.
 */
export function inlineRuleRefusalError(refusals: InlineRuleRefusal[]): Error {
  return Object.assign(new Error(refusals.map((r) => r.message).join('; ')), {
    code: 'VALIDATION_FAILED',
    fields: refusals,
  });
}
