/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { EXPORT_MAX_ROWS } from '@objectstack/spec/browser-safe';

/** The most rows the export door writes for a view that wishes for `maxRecords` (0 or absent: no wish). */
export function exportRowLimit(maxRecords: number | undefined): number {
  return maxRecords ? Math.min(maxRecords, EXPORT_MAX_ROWS) : EXPORT_MAX_ROWS;
}

/** Whether the export door made no file because it would hold too many bytes. */
export function exportTooLarge(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === 'PAYLOAD_TOO_LARGE';
}

/**
 * What a list says of a file that holds fewer records than match
 * (objectstack#45725): both numbers in one sentence, `''` when nothing is
 * missing. A file cut short looks like a whole one, so whoever sums it is wrong
 * and cannot know.
 *
 * The number that match is asked for now, not taken from the screen: a list may
 * hold no total (a kanban, a grouped list), or an old one. A count that fails
 * says nothing, because the file itself is good.
 *
 * @param held - The most records the file can hold.
 * @param count - Asks the exported query for no record; the answer carries the total.
 */
export async function exportedFewerText(
  held: number,
  count: () => Promise<{ total?: number } | null | undefined>,
  t: (key: string, options: Record<string, string>) => string,
  locale: string | undefined,
): Promise<string> {
  try {
    const total = (await count())?.total;
    if (typeof total !== 'number' || total <= held) return '';
    return t('view.exportFewerRecords', { held: held.toLocaleString(locale), total: total.toLocaleString(locale) });
  } catch (err) {
    console.warn('[ObjectUI] The records that match an export could not be counted:', err);
    return '';
  }
}
