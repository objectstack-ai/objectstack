// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46178] A related list's `recordLink.recordId`, judged on the child object
 * whose rows the list shows: it must be a reference of the child that holds one
 * record. One reading for every surface that declares a list: an object's
 * `relatedLists` entry and an extension's list placement
 * (`validate-related-list-refs`), and the `record:related_list` page block
 * (`validate-page-field-bindings`).
 */

import { REFERENCE_VALUE_TYPES, isMultiValueField, referenceTargetOf } from '@objectstack/spec/data';

type AnyRec = Record<string, unknown>;

const isRec = (value: unknown): value is AnyRec => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The `recordId` a list's `recordLink` names, or `undefined` when it names none the parse would accept. */
export function recordLinkFieldOf(holder: unknown): string | undefined {
  const link = isRec(holder) ? holder.recordLink : undefined;
  const field = isRec(link) ? link.recordId : undefined;
  return typeof field === 'string' && field !== '' && !field.includes('.') ? field : undefined;
}

/**
 * The sentence refusing `field` as the lookup a row of `child` leads by, or
 * `undefined` when it is one. `def` is the child's field of that name
 * (`undefined`: the child has none), `backReference` the relationship the list
 * hangs on, whose record is the page's own.
 */
export function recordLinkRefusal(
  at: string,
  child: string,
  field: string,
  def: unknown,
  backReference?: string,
): string | undefined {
  if (!isRec(def)) {
    return `${at} '${field}' is not a field of '${child}', the child whose rows the list shows, so no row could lead to a record by it.`;
  }
  const type = typeof def.type === 'string' ? def.type : '';
  // A `tree` written without `reference` points at its own object: the parse
  // fills the target in, and a save judges the field before that.
  if (!REFERENCE_VALUE_TYPES.has(type) || (type !== 'tree' && !referenceTargetOf(def as never))) {
    return `${at} '${field}' is a ${type || 'untyped'} field of '${child}', not a reference to a record, so no row could lead to a record by it.`;
  }
  if (isMultiValueField(def as never)) {
    return `${at} '${field}' of '${child}' holds several records (multiple), so a row would not lead to one.`;
  }
  if (field === backReference) {
    return `${at} '${field}' is the relationship this list hangs on, so every row would lead back to the page the reader is on.`;
  }
  return undefined;
}

/** The repair every refusal names. */
export const recordLinkHint = (child: string): string =>
  `Name a lookup field of '${child}' that holds one record, e.g. recordLink: { recordId: '<lookup field>' }, ` +
  'or remove recordLink and each row opens its own record.';
