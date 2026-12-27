// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#24131] THE emptiness rule a `required` declaration is judged by — one rule,
 * read by every door that refuses a missing required value.
 *
 * ## Two faces, one rule
 *
 * - `@objectstack/objectql`'s record validator judges an object field's
 *   `required` with it on every insert, and a PATCH that clears a required
 *   field (`required_cleared`).
 * - `@objectstack/rest`'s anonymous public-form submit door judges the FORM's
 *   own `required` (a form-field entry's `required: true`) with it before the
 *   write, so a field the form requires and the object does not is refused in
 *   the same words the object-level refusal uses.
 *
 * `@objectstack/rest` does not depend on the engine at runtime (the
 * `check:undeclared-dep-imports` ledger records why), and a copy each is how
 * one value comes to be "missing" at one door and "present" at the other — the
 * whitespace-only string and the empty list are the two cells a hand-written
 * check drops. So the rule lives here, where both already depend, beside the
 * other value-level rules those two packages share
 * (`multi-value-storage-form.ts`). It moved out of `record-validator.ts`
 * unchanged.
 *
 * ## The rule
 *
 * - {@link isMissing}: `undefined`, `null`, and a string that is empty or only
 *   whitespace. Def-free.
 * - {@link isEmptyForRequired}: everything {@link isMissing} calls missing, and
 *   — only where the DECLARED value is a set (`@objectstack/spec/data`'s
 *   `isMultiValueField`, ADR-0104 D1) — an empty list. The #9447 maintainer
 *   ruling sets that half, and ruling A on #29343 (record 6591577985) keeps it:
 *   `required` on a multi-value field means a NON-EMPTY list, so an explicit
 *   `[]` is an empty value exactly as `null` / `''` are. (An emptied OPTIONAL
 *   multi-value field is stored as `null` by the write door; a row stored
 *   before that rule can still hold `[]`.) A structured-JSON field's `[]` is
 *   a legitimate document, not an emptied set, and is NOT empty here.
 * - {@link isEmptyForRequired} also calls an `address` value empty when no part
 *   of it is filled: `{}`, or an object whose every value {@link isMissing}
 *   calls missing. Every part of the address contract is optional, so such a
 *   value is well formed and says nothing. Any filled part makes the address
 *   present, and so does an undeclared key that holds a value: that key is the
 *   value-shape check's to refuse. Of the structured types only `address` is
 *   read this way; an empty object in a `json` field is a document.
 * - {@link missingRequiredParts}: the parts an `address` field's
 *   `requiredParts` lists that the value leaves missing. It answers only for an
 *   address with a filled part, since one with none is empty and
 *   {@link isEmptyForRequired} decides whether the field may be. So an optional
 *   address may stay empty, and one that is started must be finished.
 *
 * ⛔ What a door does with "missing" is the door's: the engine skips a
 * runtime-owned `autonumber`, the form door judges only the entries the visitor
 * is asked to fill. Neither belongs in this rule, and neither is a reason for a
 * second copy of it.
 */

import { isMultiValueField, type ValueShapeFieldDef } from '@objectstack/spec/data';

/**
 * Whether a value is missing: `undefined`, `null`, or a string that is empty
 * or only whitespace. The def-free half of {@link isEmptyForRequired}.
 */
export function isMissing(v: unknown): boolean {
  return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
}

/**
 * Whether a value leaves a `required` field empty — {@link isMissing}, plus an
 * empty list on a field whose declared value is a set, plus an address with no
 * filled part on an `address` field. Judged against the
 * field's DECLARATION (`type`, `multiple`), never against the value's shape.
 */
export function isEmptyForRequired(def: ValueShapeFieldDef, value: unknown): boolean {
  if (isMissing(value)) return true;
  if (def.type === 'address') return isAddressWithNoFilledPart(value);
  return isMultiValueField(def) && Array.isArray(value) && value.length === 0;
}

/**
 * The parts `def.requiredParts` lists that `value` leaves missing, in the
 * order they are listed. Empty for a field that lists none, for an address with
 * no filled part ({@link isEmptyForRequired}'s question) and for a value that
 * is no address at all (the value-shape check's).
 */
export function missingRequiredParts(
  def: Pick<ValueShapeFieldDef, 'type'> & { requiredParts?: readonly string[] },
  value: unknown,
): string[] {
  if (def.type !== 'address' || !def.requiredParts?.length) return [];
  if (typeof value !== 'object' || value === null || Array.isArray(value) || isAddressWithNoFilledPart(value)) return [];
  return def.requiredParts.filter((part) => isMissing((value as Record<string, unknown>)[part]));
}

function isAddressWithNoFilledPart(value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.values(value).every(isMissing);
}
