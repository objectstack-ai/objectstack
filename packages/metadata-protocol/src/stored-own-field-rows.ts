// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The own field rows of a STORED permission set that protocol 19 narrows
 * beside its Modify All — the rows the View All Fields review list
 * (`StoredViewAllFieldsReview`) names under the entry they sit beside.
 *
 * A stored set is read with the 19 meaning and never rewritten (ruling of
 * record 7177446075, option A); the operator restores its reads by adding
 * `viewAllFields: true` to the entry through the metadata API. Beside Modify
 * All that does not restore a field the set's own row hides or locks: up to
 * protocol 18 Modify All voted read and edit over the set's own rows, and from
 * 19 an own row beats `viewAllFields`. So each such row is named with its
 * protocol-18 and protocol-19 answer and the choice. The predicate is the
 * spec's ({@link ownFieldRowsBesideModifyAll}), the one `os migrate meta
 * --from 18` reads over a source; this module only selects one entry's rows
 * and renders them.
 */

import { ownFieldRowsBesideModifyAll, type OwnFieldRowBesideModifyAll } from '@objectstack/spec';

/** One own field row beside a listed entry's Modify All that protocol 19 narrows. */
export type StoredOwnFieldRow = Omit<OwnFieldRowBesideModifyAll, 'object'>;

/**
 * The narrowed own field rows of `body` beside its `objects` entry `object`,
 * as the member the review entry carries: absent when there is none, so an
 * entry without one keeps the shape it always had.
 */
export function storedOwnFieldRows(body: unknown, object: string): { ownFieldRows?: StoredOwnFieldRow[] } {
  const rows = ownFieldRowsBesideModifyAll(body)
    .filter((row) => row.object === object)
    .map(({ object: _object, ...row }) => row);
  return rows.length > 0 ? { ownFieldRows: rows } : {};
}

const PROTOCOL_19: Record<StoredOwnFieldRow['protocol19'], string> = {
  hidden: 'hidden, no read and no edit',
  'read-only': 'read only',
  'read-only-where-when-matches': 'read, and locked on the rows its `when` matches',
  'edit-only-where-when-matches': 'read, and this set votes the edit only on the rows its `when` matches',
};

/** The lines naming one review entry's narrowed own field rows, nested under the entry's line. */
export function formatStoredOwnFieldRows(entry: { ownFieldRows?: readonly StoredOwnFieldRow[] }): string[] {
  return (entry.ownFieldRows ?? []).map(
    (row) =>
      `      own field row '${row.field}' beside Modify All: protocol 18 read and edit, protocol 19 `
      + `${PROTOCOL_19[row.protocol19]} (adding \`viewAllFields: true\` does not change it); ${row.choice}`,
  );
}
