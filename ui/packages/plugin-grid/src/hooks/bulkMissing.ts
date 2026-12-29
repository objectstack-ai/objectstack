/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { BulkUndoFind } from './bulkUndo';

/** How many records one read names. */
const READ_CHUNK = 200;

/**
 * objectstack#45728 — how many of `ids` the caller can no longer read, asked
 * after an action over a whole selection was refused because a record was not
 * found. The refusal names no record, so the records are read again with the
 * caller's own rights, which is also how the server looked for them.
 *
 * They are read by id, never counted off the list's own re-read: a record that
 * moved to the next page, or left the list's filter, is not gone.
 *
 * `0` when the count is not known (no `find`, or a read that failed or answered
 * no list): the refusal then reads as it was sent.
 */
export async function countMissingRecords(input: {
  find: BulkUndoFind | undefined;
  resource: string;
  ids: readonly string[];
}): Promise<number> {
  const { find, resource } = input;
  if (!find) return 0;
  const ids = [...new Set(input.ids)];
  const held = new Set<string>();
  try {
    for (let i = 0; i < ids.length; i += READ_CHUNK) {
      const chunk = ids.slice(i, i + READ_CHUNK);
      const answer = await find(resource, {
        $select: ['id'],
        $filter: { id: { $in: chunk } },
        $top: chunk.length,
        $count: false,
      });
      const rows = Array.isArray(answer) ? answer : answer?.data;
      if (!Array.isArray(rows)) return 0;
      for (const row of rows) if (row.id != null) held.add(String(row.id));
    }
  } catch {
    return 0;
  }
  return ids.filter((id) => !held.has(id)).length;
}
