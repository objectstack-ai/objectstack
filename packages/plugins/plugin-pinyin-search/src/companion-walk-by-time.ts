// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The incremental companion walk on PostgreSQL: by time, not by `id` (#46336).
 *
 * ## Why not by `id` there
 *
 * The page `updated_at >= since AND __search IS NULL AND id > x ORDER BY id
 * LIMIT 1000` has no index that serves its filter. PostgreSQL then guesses how
 * many rows match, from statistics that never cover the newest rows: they are
 * taken again only after a tenth of the table changed, and a restored table has
 * none. It guesses "a handful", concludes that walking the primary key would
 * not fill the page, and reads the whole table for EVERY page. 1.1 M
 * `sys_activity` rows, no statistics: about 0.2 s a page and 1,100 pages, where
 * the walk below takes 4.5 s; statistics a tenth behind, the last 100,000 rows:
 * 10.2 s against 0.4 s.
 *
 * SQLite answers the same page by walking the primary key, so its walk is one
 * pass over the table already, and a rotated table has no `created_at` index
 * there. It and every database this was not measured on keep the walk by `id`.
 *
 * ## The two legs
 *
 * 1. **`created`**: rows created since the watermark, in windows of
 *    `created_at`. The SQL driver gives every table it creates an index on
 *    `(created_at, id)`, so a window reads its own rows and nothing else. A
 *    window is closed at both ends, which is what keeps the plan right without
 *    statistics: however wrong the guess, the work is bounded by the window.
 *    It narrows when its first page comes back full and widens when it is
 *    sparse. The windows end where the clock stood when the leg began; the last
 *    one starts there and has no upper end, so a row dated in the future is in
 *    it. That one is never narrowed: no width would leave those rows out.
 * 2. **`updated`**: rows created before the watermark, or with no `created_at`,
 *    and written since. Nothing indexes `updated_at`, so a page reads the table;
 *    it is ordered by `updated_at` because no index offers that order, which
 *    leaves the planner no wrong turn, and its pages are larger. When nothing
 *    old was written it is one page that answers no row.
 *
 * A page of the second leg can hold thousands of rows to fill, so a stop is
 * noticed between two rows. A page cut that way reports no place: the next walk
 * reads it again, and the rows already filled are no longer in it.
 *
 * Together they cover every row the `id` walk asks for: `updated_at` at or
 * after the watermark, `__search` null, whatever its `created_at` says.
 */

import { SEARCH_COMPANION_FIELD } from '@objectstack/objectql';
import { keysetWalk } from '@objectstack/types';
import {
  fillCompanions,
  newCompanionWalk,
  readCompanionPage,
  type CompanionObjectWalk,
  type MinimalEngine,
  type MinimalLogger,
} from './companion-projection.js';

/** Where a walk by time stands: every row before it was looked at. */
export type TimeWalkPlace =
  | { leg: 'created'; from: string }
  | { leg: 'updated'; at?: string; after?: string };

const CREATED = 'created_at';
const UPDATED = 'updated_at';

/** The first window. Quiet stretches double it, so months of history take a few dozen queries. */
const FIRST_WINDOW_MS = 60_000;

/** An `updated` page reads the table whatever its size, so it asks for more rows at a time. */
const UPDATED_PAGE_FACTOR = 10;

export interface TimeWalkOptions {
  batchSize: number;
  /** The watermark: rows written before it were looked at by an earlier walk. */
  since: string;
  /** Go on from here instead of from the watermark. */
  place?: TimeWalkPlace;
  now: () => Date;
  signal?: AbortSignal;
  /** Called with each place reached, never past a row whose update failed. */
  onPlace?: (place: TimeWalkPlace) => Promise<void>;
}

/** Is this object's incremental walk the one by time? Its OWN driver is asked: objects may live on several datasources. */
export function walksByTime(engine: MinimalEngine, schema: any): boolean {
  if (schema?.fields?.[CREATED] === undefined || schema?.fields?.[UPDATED] === undefined) return false;
  try {
    const driver = engine.getDriverForObject?.(schema.name) as { dialectName?: unknown } | undefined;
    return driver?.dialectName === 'postgres';
  } catch {
    // An object bound to a datasource nobody registered: its first read says so itself.
    return false;
  }
}

/** Walk the rows of one object written since `since` that have no companion, and fill the ones that need it. */
export async function walkCompanionByTime(
  engine: MinimalEngine,
  schema: any,
  sources: string[],
  options: TimeWalkOptions,
  logger?: MinimalLogger,
): Promise<CompanionObjectWalk> {
  const out = newCompanionWalk();
  try {
    let updated: TimeWalkPlace & { leg: 'updated' } = { leg: 'updated' };
    if (options.place?.leg === 'updated') updated = options.place;
    else await walkCreated(engine, schema, sources, options, out, logger);
    if (!out.aborted) await walkUpdated(engine, schema, sources, options, updated, out, logger);
  } catch (err: any) {
    out.failed = true;
    logger?.warn?.('[pinyin-search] backfill scan failed', { object: schema.name, error: err?.message });
  }
  return out;
}

async function walkCreated(
  engine: MinimalEngine,
  schema: any,
  sources: string[],
  options: TimeWalkOptions,
  out: CompanionObjectWalk,
  logger?: MinimalLogger,
): Promise<void> {
  const pageSize = options.batchSize;
  let from = Date.parse(options.place?.leg === 'created' ? options.place.from : options.since);
  let width = FIRST_WINDOW_MS;
  // Read once: an end that moved with the clock would never be reached by a
  // window that keeps narrowing.
  const end = options.now().getTime();

  for (;;) {
    const last = from >= end;
    const to = Math.min(from + width, end);
    const range = last ? { $gte: iso(from) } : { $gte: iso(from), $lt: iso(to) };
    const walk = keysetWalk<any>((q) => readCompanionPage(engine, schema, sources, q), {
      pageSize,
      where: { $and: [{ [CREATED]: range }, { [SEARCH_COMPANION_FIELD]: null }] },
    });

    let rows = 0;
    let tooFull = false;
    for await (const page of walk.pages()) {
      out.pages++;
      // More than a page in here, and every page would read the whole window:
      // look again through a narrower one. One millisecond is the narrowest,
      // the grain a filter compares at.
      if (!last && rows === 0 && page.length === pageSize && to - from > 1) {
        tooFull = true;
        break;
      }
      rows += page.length;
      await fillCompanions(engine, schema, sources, page, out, { signal: options.signal }, logger);
      if (options.signal?.aborted) {
        out.aborted = true;
        return;
      }
    }
    if (tooFull) {
      width = Math.max(1, Math.floor((to - from) / 4));
    } else {
      if (last) return;
      from = to;
      if (rows < pageSize / 2) width *= 2;
      if (out.skipped === 0) await options.onPlace?.({ leg: 'created', from: iso(from) });
    }
    if (options.signal?.aborted) {
      out.aborted = true;
      return;
    }
  }
}

async function walkUpdated(
  engine: MinimalEngine,
  schema: any,
  sources: string[],
  options: TimeWalkOptions,
  start: { at?: string; after?: string },
  out: CompanionObjectWalk,
  logger?: MinimalLogger,
): Promise<void> {
  const { since } = options;
  const limit = options.batchSize * UPDATED_PAGE_FACTOR;
  let { at, after } = start;

  for (;;) {
    const seek = at === undefined || after === undefined
      ? []
      : [{ $or: [{ [UPDATED]: { $gt: at } }, { id: { $gt: after } }] }];
    const page = await readCompanionPage(engine, schema, sources, {
      where: {
        $and: [
          { [UPDATED]: { $gte: seek.length > 0 ? at : since } },
          { $or: [{ [CREATED]: { $lt: since } }, { [CREATED]: null }] },
          { [SEARCH_COMPANION_FIELD]: null },
          ...seek,
        ],
      },
      orderBy: [{ field: UPDATED, order: 'asc' }, { field: 'id', order: 'asc' }],
      limit,
    }, [UPDATED]);
    out.pages++;
    await fillCompanions(engine, schema, sources, page, out, { signal: options.signal }, logger);
    if (out.aborted) return;

    const end = page[page.length - 1];
    if (page.length === limit) {
      const next = { at: iso(new Date(end[UPDATED]).getTime()), after: String(end.id) };
      // A reader that did not apply the seek would hand this page back forever.
      if (next.at === at && next.after === after) throw new Error(`the walk by ${UPDATED} does not advance`);
      ({ at, after } = next);
      if (out.skipped === 0) await options.onPlace?.({ leg: 'updated', at, after });
    }
    if (options.signal?.aborted) {
      out.aborted = true;
      return;
    }
    if (page.length < limit) return;
  }
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}
