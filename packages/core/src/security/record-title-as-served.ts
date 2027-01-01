// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The one rule for which title names a record to one reader, in a text written
 * for that reader: an approval notice and an approval inbox row
 * (`@objectstack/plugin-approvals`), and any other notice sent to a named
 * recipient.
 *
 * The record is read by the sender under the system context, so the title is
 * picked from it AS SERVED to the reader: a field the reader may not read, or
 * is served masked, is never the title, and the next candidate is tried. When
 * no candidate is left there is no title, and the caller decides what its text
 * says then (an approval notice names the record's id).
 *
 * Pure: it reads no record, resolves no envelope and asks no security service.
 * The caller brings the record, its object's schema and the reader's field
 * answer. Here because its callers cannot import each other.
 */

/** The names a record is titled by when its declared title field gives none, in order. */
const COMMON_TITLE_FIELDS = ['name', 'title', 'subject', 'label'] as const;

/**
 * What one reader is served of an object's fields, as a closed three-way
 * answer, so "nothing narrows here" and "no answer could be had" are never the
 * same value:
 *
 *  - `narrowed`: only `fields` (readable, and not masked for this reader);
 *  - `unnarrowed`: no field-visibility service is installed, so every field;
 *  - `withheld`: one is installed and has no answer for this reader, so none.
 */
export type RecordFieldAnswer =
  | { readonly kind: 'narrowed'; readonly fields: readonly string[] }
  | { readonly kind: 'unnarrowed' }
  | { readonly kind: 'withheld' };

/**
 * The field that titles records of an object: its declared title field
 * (ADR-0079 `nameField`, or the deprecated alias `displayNameField`), else the
 * first common title-ish name it has. `undefined` when it has neither; `id` is
 * never a title.
 */
export function recordTitleFieldOf(schema: unknown): string | undefined {
  const object = schema as
    | { fields?: Record<string, unknown>; nameField?: string; displayNameField?: string }
    | null
    | undefined;
  const fields = object?.fields ?? {};
  const declared = object?.nameField ?? object?.displayNameField;
  if (declared && declared !== 'id' && fields[declared]) return declared;
  return COMMON_TITLE_FIELDS.find((name) => fields[name]);
}

/**
 * The fields {@link recordTitleAsServed} names a record by, in order: the title
 * field, then the common title-ish names.
 */
export function recordTitleCandidates(titleField?: string): string[] {
  return titleField ? [titleField, ...COMMON_TITLE_FIELDS] : [...COMMON_TITLE_FIELDS];
}

/**
 * The title of `record` as served to a reader whose field answer is `answer`:
 * the first candidate the reader is served that holds a value, or `undefined`.
 */
export function recordTitleAsServed(
  record: unknown,
  titleField: string | undefined,
  answer: RecordFieldAnswer,
): string | undefined {
  if (answer.kind === 'withheld') return undefined;
  const values = record as Record<string, unknown> | null | undefined;
  for (const field of recordTitleCandidates(titleField)) {
    if (field === 'id') continue;
    if (answer.kind === 'narrowed' && !answer.fields.includes(field)) continue;
    const value = values?.[field];
    if (value != null && String(value).trim()) return String(value);
  }
  return undefined;
}
