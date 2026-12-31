// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Takes one entry out of Recent. Renders nothing.
 *
 * A page, dashboard or report is recorded in Recent by its address, before
 * anything knows whether it exists (`useTrackRouteAsRecent`). The view draws
 * this beside its "not found" text (objectstack#47411), where the read has
 * answered, so an address that names nothing leaves Recent again. It is not
 * for a refused or failed read: there the item may well exist.
 *
 * @module
 */
import { useEffect } from 'react';
import { useRecentItems } from '../context/RecentItemsProvider.js';

export function ForgetRecentItem({ id }: { id: string }): null {
  const { recentItems, removeRecentItem } = useRecentItems();
  // Keyed on the entry being there, not on mount: a child's effect runs before
  // the shell's tracking effect, so on arrival the entry is added after this.
  const listed = recentItems.some((item) => item.id === id);
  useEffect(() => {
    if (listed) removeRecentItem(id);
  }, [listed, id, removeRecentItem]);
  return null;
}
