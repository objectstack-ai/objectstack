// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Delete every row a condition matches, in parts of a bounded size.
 *
 * One home for the set-based deletes of this package whose row count nothing
 * bounds: how many rows a rule, a record or a person has is a property of the
 * data. A part is of a bounded size, so the size of a withdrawal does not
 * decide whether it can run.
 *
 *  1. The ids of the matching rows are read a page at a time in `id` order, and
 *     a full page is deleted by id, {@link ROWS_PER_PART} rows a statement. The
 *     condition is stated again beside the ids, so a row that stopped matching
 *     after the read is kept.
 *  2. Once a page is not full, one delete under the condition itself takes what
 *     is left.
 *
 * ## Which read decides that it is complete
 *
 * The last one: the engine's own read of the rows the condition matches, in the
 * delete of step 2. The pages only keep that delete small. Another writer may
 * add a row between two parts, and its id may sort before the ids already read,
 * or a read hook may leave a row out of a page: the last delete takes both. A
 * row added after it is that writer's, as it is after a single statement. Every
 * delete here states the condition, so a row the condition does not name is
 * never taken, whenever it is written.
 *
 * ## One unit of work, or none
 *
 * It runs where it is called: inside the caller's transaction when one is open.
 * It opens none itself, so outside a transaction a part that fails leaves the
 * parts before it removed. The failure is the caller's, never swallowed here.
 *
 * ## What the condition should name
 *
 * Every page reads under the condition, so on a large table it should name the
 * leading columns of an index: a condition no index serves is searched for
 * again on every page.
 */

import { keysetWalk } from '@objectstack/types';

/** System-elevated context for the plugin's own reads and deletes. */
const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/** Ids read at once. */
export const IDS_PER_PAGE = 1000;

/** Ids named by one delete, for portability across drivers. */
export const ROWS_PER_PART = 200;

/** The slice of the engine this needs. */
export interface DeleteInPartsEngine {
  find(object: string, options?: any): Promise<any[]>;
  delete(object: string, options?: any): Promise<any>;
}

/** Delete every row of `object` that `where` matches. Rejects with the first read or delete that fails. */
export async function deleteInParts(
  engine: DeleteInPartsEngine,
  object: string,
  where: Record<string, unknown>,
): Promise<void> {
  const remove = (condition: Record<string, unknown>) =>
    engine.delete(object, { where: condition, multi: true, context: SYSTEM_CTX });
  // A walk that ends early leaves the rest to the last delete, which decides.
  const walk = keysetWalk<Record<string, unknown>>(
    (page) => engine.find(object, { ...page, fields: ['id'], context: SYSTEM_CTX }),
    { where, pageSize: IDS_PER_PAGE },
  );
  for await (const page of walk.pages()) {
    if (page.length < IDS_PER_PAGE) break;
    const ids = page.map((row) => String(row.id));
    for (let i = 0; i < ids.length; i += ROWS_PER_PART) {
      await remove({ $and: [where, { id: { $in: ids.slice(i, i + ROWS_PER_PART) } }] });
    }
  }
  await remove(where);
}
