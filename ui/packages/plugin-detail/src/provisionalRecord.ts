/**
 * objectstack#42428 — a record body drawn from the row a list showed while the
 * record's own read is still out (`RecordContextValue.provisionalData`).
 *
 * The row carries only the list's columns. A field it carries draws its value
 * at once; a field it does not carry is NOT an empty value: it is still
 * loading, so it draws a skeleton in place of its value, and no emptiness
 * reader (the empty-row hiding, the empty-section fold) counts it as empty.
 * Once the record answers, the host drops the row and every field draws from
 * the record as before.
 *
 * The value is the provisional row itself, or `null` when the body draws a
 * loaded record (the default: nothing provisional).
 */
import * as React from 'react';

export const ProvisionalRecordContext = React.createContext<Readonly<Record<string, unknown>> | null>(null);

/**
 * Whether `fieldName` is still loading: the body draws a provisional row and
 * the row does not carry the field.
 */
export function provisionalPending(
  provisional: Readonly<Record<string, unknown>> | null,
  fieldName: string | undefined,
): boolean {
  return provisional != null && !!fieldName && !Object.prototype.hasOwnProperty.call(provisional, fieldName);
}
