// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Takes a page, dashboard or report that does not exist out of Recent. Renders
 * nothing.
 *
 * Each is recorded in Recent by its address, before anything knows whether it
 * exists (`useTrackRouteAsRecent`). The view draws this beside its "not found"
 * text (objectstack#47411), so an address that names nothing leaves Recent
 * again. That text also stands for a list that failed to load or is still on
 * its way, and there the item may well exist: only a list that has loaded
 * takes the entry out.
 *
 * @module
 */
import { useEffect } from 'react';
import { useRecentItems } from '../context/RecentItemsProvider.js';
import { useMetadata } from '../providers/MetadataProvider.js';

export function ForgetRecentItem({
  type,
  name,
}: {
  type: 'page' | 'dashboard' | 'report';
  name: string | undefined;
}): null {
  const { recentItems, removeRecentItem } = useRecentItems();
  const { getTypeStatus } = useMetadata();
  const known = (getTypeStatus?.(type) ?? 'ready') === 'ready';
  const id = `${type}:${name}`;
  // Keyed on the entry being there, not on mount: a child's effect runs before
  // the shell's tracking effect, so on arrival the entry is added after this.
  const listed = known && recentItems.some((item) => item.id === id);
  useEffect(() => {
    if (listed) removeRecentItem(id);
  }, [listed, id, removeRecentItem]);
  return null;
}
