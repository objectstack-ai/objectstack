// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38150 — the Packages page's "N loose items" banner (ADR-0084's
 * amendment of 2026-11-26; decision 12's placement, kept for the move door):
 * how many items of this environment belong to no package, counted per type,
 * each count a link to that type's "Loose" list on Studio's cross-package leg,
 * where they are selected and moved into a package.
 *
 *  - Drawn only for a person who may author metadata, and only while the count
 *    is above zero.
 *  - objectstack#42690 — the numbers are the server's: one
 *    `GET /meta/_loose-counts`, asked once the page's own list has settled. A
 *    type's count there is the number of loose rows its own list serves this
 *    reader (`isLooseRow`, the one reading both sides share), so the list the
 *    link opens holds the same rows. It used to be one whole list per writable
 *    type, 33 reads for a banner that is usually not drawn.
 *  - Only the hide rule of a type (`listFilter`, `view`'s today) is the
 *    console's alone. A type that has one and a count above zero is read as a
 *    list, and its shown loose rows are counted here.
 *  - objectstack#38776 — it counts only what the admin can move from the list
 *    its link opens. A type whose Studio list draws no "Loose" value is not
 *    read: the datasource, whose every Studio address opens Setup's
 *    Datasources page (ADR-0146 D1; ADR-0084, amended 2026-11-26, decision
 *    12: a connection is environment configuration, managed in Setup alone),
 *    and any type that registers a list page of its own in place of the
 *    default list. So the platform's `default` datasource, served with no
 *    package, is never counted as a loose item.
 *  - A type the server could not count, or whose list read fails, is left out of
 *    the count, and the banner says some types could not be counted, never a
 *    smaller number as if it were all.
 */

import * as React from 'react';
import { Link } from 'react-router-dom';
import { Inbox } from 'lucide-react';
import { useCanAuthorMetadata } from '../../hooks/useCanAuthorMetadata.js';
import type { GetLooseItemCountsResponse } from '@objectstack/spec/api';
import type { MetadataClient } from '@object-ui/data-objectstack';
import { packagesApiJson } from './packageActions.js';
import { useMetadataClient } from './useMetadata.js';
import { getMetadataResource, resolveResourceConfig } from './registry.js';
import { t, tFormat, translateMetadataType } from './i18n.js';
import { isLooseRow } from './looseMove.js';
import { LIST_LOOSE_SOURCE, LIST_SOURCE_PARAM } from './metadataListState.js';
import { STUDIO_ALL_PACKAGES_SEGMENT, studioMetadataAreaAddress } from '../studio-design/studioAddress.js';
import { SETUP_KEPT_METADATA_TYPE } from '../studio-design/setupMetadataRedirect.js';

/**
 * Whether a type's Studio list offers the "Loose" value, and with it the move
 * (objectstack#38776): not the type the area sends to Setup, and not a type
 * whose own list page replaces the default list, which draws that value.
 */
function offersLooseList(type: string): boolean {
  return type !== SETUP_KEPT_METADATA_TYPE && !getMetadataResource(type)?.ListPage;
}

/**
 * Whether the banner draws a type's count. The server names every type that
 * takes a runtime write; this drops the ones whose link would open no list that
 * offers the move.
 */
function drawsLooseCount(type: string): boolean {
  return type !== 'package' && offersLooseList(type);
}

/** The server's loose-item counts, one read for every type. */
export const LOOSE_COUNTS_API = '/api/v1/meta/_loose-counts';

/** A type's "Loose" list on Studio's cross-package leg. */
export function looseListPath(type: string): string {
  return studioMetadataAreaAddress(STUDIO_ALL_PACKAGES_SEGMENT, encodeURIComponent(type), {
    query: `${LIST_SOURCE_PARAM}=${LIST_LOOSE_SOURCE}`,
  });
}

export interface LooseCounts {
  /** Loose rows per type, types with none left out. */
  byType: Array<{ type: string; count: number }>;
  total: number;
  /** Types the server could not count, or whose list could not be read. */
  unread: string[];
}

/** The loose rows a type's own list shows: read and hidden as that list does. */
async function countShownLooseRows(
  client: MetadataClient,
  type: string,
  listFilter: (item: any) => boolean,
): Promise<number> {
  const list = await client.list<any>(type);
  let count = 0;
  for (const raw of list ?? []) {
    const item = (raw && typeof raw === 'object' && 'item' in raw ? raw.item : raw) ?? {};
    if (listFilter(item) && isLooseRow(item)) count++;
  }
  return count;
}

async function readLooseCounts(client: MetadataClient): Promise<LooseCounts> {
  const answer = await packagesApiJson<GetLooseItemCountsResponse>(LOOSE_COUNTS_API);
  const unread = answer.uncounted.filter(drawsLooseCount);
  const loose = answer.counts.filter(({ type, count }) => count > 0 && drawsLooseCount(type));
  const shown = await Promise.allSettled(
    loose.map(async ({ type, count }) => {
      const { listFilter } = resolveResourceConfig(type);
      return listFilter ? countShownLooseRows(client, type, listFilter) : count;
    }),
  );
  const byType: LooseCounts['byType'] = [];
  shown.forEach((r, i) => {
    if (r.status === 'rejected') unread.push(loose[i].type);
    else if (r.value > 0) byType.push({ type: loose[i].type, count: r.value });
  });
  return { byType, total: byType.reduce((sum, b) => sum + b.count, 0), unread };
}

export function useLooseItemCounts(enabled: boolean, refreshKey: unknown = 0): LooseCounts | null {
  const client = useMetadataClient();
  const [counts, setCounts] = React.useState<LooseCounts | null>(null);
  // Read through a ref, so a client re-minted by a render is no new read.
  const clientRef = React.useRef(client);
  clientRef.current = client;
  React.useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    readLooseCounts(clientRef.current).then(
      (next) => {
        if (!cancelled) setCounts(next);
      },
      () => {
        // No number was read, so none is drawn, not even an earlier one.
        if (!cancelled) setCounts(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [enabled, refreshKey]);
  return enabled ? counts : null;
}

/** `ready`: the page's own list has settled, so the count never competes with it. */
export function LooseItemsBanner({ locale, ready, refreshKey }: { locale: string; ready: boolean; refreshKey?: unknown }) {
  const canAuthor = useCanAuthorMetadata();
  const counts = useLooseItemCounts(canAuthor && ready, refreshKey);
  if (!counts || counts.total === 0) return null;
  return (
    <div
      className="mb-4 flex items-start gap-2 rounded-md border border-amber-300/70 bg-amber-50/70 px-3 py-2.5 text-sm dark:border-amber-700/40 dark:bg-amber-950/20"
      data-testid="loose-items-banner"
    >
      <Inbox className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
      <div className="min-w-0 space-y-1">
        <p className="font-medium">
          {counts.total === 1
            ? t('engine.looseItems.bannerOne', locale)
            : tFormat('engine.looseItems.banner', locale, { count: counts.total })}
        </p>
        <p className="text-xs text-muted-foreground">{t('engine.looseItems.bannerHint', locale)}</p>
        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs" data-testid="loose-items-banner-types">
          {counts.byType.map(({ type, count }) => (
            <li key={type}>
              <Link
                to={looseListPath(type)}
                className="text-primary hover:underline"
                data-testid={`loose-items-banner-${type}`}
              >
                {tFormat('engine.looseItems.typeCount', locale, { type: translateMetadataType(type, locale), count })}
              </Link>
            </li>
          ))}
        </ul>
        {counts.unread.length > 0 && (
          <p className="text-xs text-muted-foreground" data-testid="loose-items-banner-unread">
            {tFormat('engine.looseItems.unread', locale, { types: counts.unread.join(', ') })}
          </p>
        )}
      </div>
    </div>
  );
}
