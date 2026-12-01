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
 *  - The count is the list's own reading: one `GET /meta/:type` per type that
 *    takes runtime writes (a type that takes none holds no loose item), the
 *    type's own hide hook applied, `isLooseRow` on each row. No new server
 *    read: the list the link opens counts the same rows.
 *  - objectstack#38776 — it counts only what the admin can move from the list
 *    its link opens. A type whose Studio list draws no "Loose" value is not
 *    read: the datasource, whose every Studio address opens Setup's
 *    Datasources page (ADR-0146 D1; ADR-0084, amended 2026-11-26, decision
 *    12: a connection is environment configuration, managed in Setup alone),
 *    and any type that registers a list page of its own in place of the
 *    default list. So the platform's `default` datasource, served with no
 *    package, is never counted as a loose item.
 *  - A type whose read fails is left out of the count, and the banner says
 *    some types could not be counted, never a smaller number as if it were all.
 */

import * as React from 'react';
import { Link } from 'react-router-dom';
import { Inbox } from 'lucide-react';
import { useCanAuthorMetadata } from '../../hooks/useCanAuthorMetadata.js';
import { useMetadataClient, useMetadataTypes, type RichMetadataTypeEntry } from './useMetadata.js';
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
 * The types whose loose rows are counted: those that take a runtime write and
 * whose list the banner's link opens offers the move.
 */
export function looseCountTypes(entries: readonly RichMetadataTypeEntry[]): RichMetadataTypeEntry[] {
  return entries.filter(
    (e) => e.type !== 'package' && (e.allowRuntimeCreate || e.allowEnvironmentOverlay) && offersLooseList(e.type),
  );
}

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
  /** Types whose list could not be read. */
  unread: string[];
}

export function useLooseItemCounts(enabled: boolean, refreshKey: unknown = 0): LooseCounts | null {
  const client = useMetadataClient();
  const { entries, loading } = useMetadataTypes(client);
  const [counts, setCounts] = React.useState<LooseCounts | null>(null);
  // Read through a ref: the count is keyed on the types it reads, never on the
  // client's identity, which a host may hand out fresh on each render.
  const clientRef = React.useRef(client);
  clientRef.current = client;
  const typesKey = looseCountTypes(entries)
    .map((e) => e.type)
    .join(',');
  React.useEffect(() => {
    if (!enabled || loading) return;
    let cancelled = false;
    const types = looseCountTypes(entries);
    Promise.allSettled(
      types.map(async (entry) => {
        const list = await clientRef.current.list<any>(entry.type);
        const listFilter = resolveResourceConfig(entry.type, entry).listFilter;
        let count = 0;
        for (const raw of list ?? []) {
          const item = (raw && typeof raw === 'object' && 'item' in raw ? raw.item : raw) ?? {};
          if (listFilter && !listFilter(item)) continue;
          if (isLooseRow(item)) count++;
        }
        return count;
      }),
    ).then((results) => {
      if (cancelled) return;
      const byType: LooseCounts['byType'] = [];
      const unread: string[] = [];
      results.forEach((r, i) => {
        if (r.status === 'rejected') unread.push(types[i].type);
        else if (r.value > 0) byType.push({ type: types[i].type, count: r.value });
      });
      setCounts({ byType, total: byType.reduce((sum, b) => sum + b.count, 0), unread });
    });
    return () => {
      cancelled = true;
    };
    // Keyed on the types read, never on `entries`' or the client's identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, loading, typesKey, refreshKey]);
  return enabled ? counts : null;
}

export function LooseItemsBanner({ locale, refreshKey }: { locale: string; refreshKey?: unknown }) {
  const canAuthor = useCanAuthorMetadata();
  const counts = useLooseItemCounts(canAuthor, refreshKey);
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
