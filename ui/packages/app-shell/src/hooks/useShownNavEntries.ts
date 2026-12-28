// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The entries of an app's menu this member is shown, flat, and the objects a
 * record search over them covers. The ⌘K palette and the full search page read
 * this one list, so neither offers an entry the other leaves out
 * (objectstack#46559).
 *
 * @module
 */

import { useMemo } from 'react';
import type { NavigationArea, NavigationItem } from '@object-ui/types';
import { navigationNames } from '../console/appObjectScope.js';
import { areasOnAppAddress, hasAreas, visibleAppAreas } from '../layout/appAreas.js';
import { SIDEBAR_AREA_STATE } from '../layout/sidebarAreaElection.js';
import { flattenNavigationWithGroups, type NavigationLeaf } from '../views/appReportIndex.js';
import { useNavDocTargetCheck } from './useNavDocTargetCheck.js';
import { navEntriesShownToMember, type NavMemberGates } from './useNavMemberGates.js';

/** An entry with the groups above it and, where the menus name areas, the area it is in. */
export interface ShownNavEntry extends NavigationLeaf {
  area?: NavigationArea;
}

export interface ShownNavEntries {
  /** Area after area, each as the app declares it. */
  entries: ShownNavEntry[];
  /** The objects those entries open, each once: what a record search covers. */
  objectNames: string[];
  /**
   * Whether to search records at all. An app that lists no object is searched
   * over every object in hand (`objectNames` is empty then). One that lists
   * some, none of them shown to this member, is not searched: an empty
   * `objectNames` alone would read as the first.
   */
  searchesRecords: boolean;
}

const NONE: ShownNavEntries = { entries: [], objectNames: [], searchesRecords: true };

const objectOf = (item: Record<string, unknown>) => (item.type === 'object' ? item.objectName : undefined);

/**
 * `app`'s entries as the sidebar shows them to this member (objectstack#26892):
 * `navEntriesShownToMember` under the sidebar's gates, then flattened. Filtering
 * the flattened leaves by their own `visible` alone offered an entry the sidebar
 * hides by `requiredPermissions`, by a runtime-capability gate, or by its
 * group's `visible`.
 *
 * objectstack#46479 — of an app that declares areas the sidebar draws one area
 * at a time and never `navigation` beside them, so the entries are those of
 * every area it offers this member, by its own functions (`areasOnAppAddress`,
 * `visibleAppAreas`): *Other*, which holds what `navigation` does, is one of
 * them. An entry carries its area wherever the menus name it (`hasAreas`: one
 * area alone is an ordinary app). An entry two areas hold is here once for each.
 *
 * `gates` is `null` where there is no app to list. `readDocs` is false while
 * the caller shows nothing, so that no `doc` list is read for it; a `doc` entry
 * the member may not read is left out once that is known.
 */
export function useShownNavEntries(
  apps: Parameters<typeof areasOnAppAddress>[0],
  app: Parameters<typeof areasOnAppAddress>[1],
  gates: NavMemberGates | null,
  readDocs = true,
): ShownNavEntries {
  const areas = useMemo(() => areasOnAppAddress(apps, app), [apps, app]);
  const checkDocTarget = useNavDocTargetCheck(
    readDocs && gates ? [app?.navigation, ...areas.map((area) => area.navigation)] : [],
  );
  if (!gates) return NONE;
  // Worked out on each render, never kept: a `visible` may read the clock.
  const shownAreas = visibleAppAreas(areas, { ...gates, checkDocTarget, hasActionHandler: true });
  const leavesOf = (navigation: NavigationItem[] | undefined) =>
    flattenNavigationWithGroups(navEntriesShownToMember(navigation ?? [], gates)).filter(
      ({ item }) => item.type !== 'doc' || !checkDocTarget || checkDocTarget({ book: item.book, doc: item.doc }),
    );
  const entries: ShownNavEntry[] =
    shownAreas.length === 0
      ? leavesOf(app?.navigation)
      : shownAreas.flatMap((area) =>
          leavesOf(area.navigation).map((leaf) =>
            // A copy of the entry: a host may put one entry object in two areas.
            hasAreas(shownAreas) ? { ...leaf, item: { ...leaf.item }, area } : leaf,
          ),
        );
  // Each entry's own object, not those of its `children`: the gates above prune
  // the children of groups alone, so a hidden one may still be among them.
  const objectNames = [...new Set(entries.map(({ item }) => objectOf(item)).filter((name): name is string => typeof name === 'string' && name !== ''))];
  const trees = areas.length > 0 ? areas.map((area) => area.navigation) : [app?.navigation];
  const listsObjects = trees.some((tree) => navigationNames(tree, objectOf).length > 0);
  return { entries, objectNames, searchesRecords: objectNames.length > 0 || !listsObjects };
}

/** What an entry sits in, outermost first: its area, then its groups. */
export function navEntryPath(
  { area, groups }: ShownNavEntry,
  areaLabel: (area: NavigationArea) => string,
  entryLabel: (item: NavigationItem) => string,
): Array<{ label: string; group?: NavigationItem }> {
  return [
    ...(area ? [{ label: areaLabel(area) }] : []),
    ...groups.map((group) => ({ label: entryLabel(group), group })),
  ];
}

/** The entry's id among all areas': an id is only told apart within one menu. */
export function navEntryId({ area, item }: ShownNavEntry): string {
  return area ? `${area.id}/${item.id}` : item.id;
}

/** The router state that tells the sidebar which area the entry was picked in, as pressing that area does. */
export function navEntryAreaState({ area }: ShownNavEntry): object | undefined {
  return area && { [SIDEBAR_AREA_STATE]: area.id };
}
