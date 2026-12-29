// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the home's left menu holds above the apps (objectstack#46560).
 *
 * 首页, 通知 and 审批 are the console's own: first, in that order, whatever an
 * environment's override of the workbench app says. An override replaces the
 * app's whole menu, so an entry that lived there could be missing under one,
 * and nobody may be without a way to their notifications. Everything else the
 * served app carries follows them, in the app's order, and is an
 * administrator's to hide, reorder or add to.
 *
 * @module
 */

import type { NavigationArea, NavigationItem } from '@object-ui/types';
import type { NavEntryTileColors } from '@object-ui/layout';
import { WORKBENCH_APP_NAME, WORKBENCH_APP_PACKAGE_ID } from '../console/workbenchApp.js';
import { WORKBENCH_HOME_COMPONENT_REF, WORKBENCH_HOME_ROUTE } from '../console/workbench/workbenchApp.js';
import { INBOX_PAGE_SEGMENT, inboxPagePath } from '../views/inbox/inboxPageModel.js';

/** The component an Approvals menu entry mounts. */
const APPROVALS_COMPONENT_REF = 'approvals:inbox';

/** The ids the platform's own workbench app gives the two entries, so what a person kept under them (a pin) holds. */
export const HOME_ENTRY_ID = 'nav_workbench_home';
export const APPROVALS_ENTRY_ID = 'nav_workbench_approvals';
export const NOTIFICATIONS_ENTRY_ID = 'nav_workbench_notifications';

/** The id of the workbench app's own 通讯录 entry. */
const PEOPLE_ENTRY_ID = 'nav_workbench_people';

/**
 * The tiles of the home menu's entries that open no object, in the object
 * palette: beside coloured task, note and app tiles a neutral one reads as
 * switched off.
 */
export const HOME_ENTRY_TILE_COLORS: NavEntryTileColors = Object.freeze({
  [HOME_ENTRY_ID]: 'purple',
  [NOTIFICATIONS_ENTRY_ID]: 'pink',
  [APPROVALS_ENTRY_ID]: 'green',
  [PEOPLE_ENTRY_ID]: 'teal',
});

/** The highest number a count shows in the menu. */
const COUNT_CAP = 99;

/** A count as its badge draws it: nothing for zero, `99+` past the cap. */
export function menuCount(count: number): string | undefined {
  if (!Number.isFinite(count) || count <= 0) return undefined;
  return count > COUNT_CAP ? `${COUNT_CAP}+` : String(count);
}

export interface FixedEntriesInput {
  /** The workbench's address segment. */
  segment: string;
  labels: { home: string; notifications: string; approvals: string };
  /** Unread notification topics, the number the bell's Notifications tab shows. */
  unread: number;
  /** Approval requests waiting for this person; `null` where approvals are not served, which draws no entry. */
  approvals: number | null;
}

/**
 * The fixed entries. The renderer sorts by `order`, so they carry the lowest
 * there are.
 */
export function fixedHomeEntries({ segment, labels, unread, approvals }: FixedEntriesInput): NavigationItem[] {
  const first = Number.MIN_SAFE_INTEGER;
  const entries: Array<Record<string, unknown>> = [
    {
      id: HOME_ENTRY_ID,
      type: 'component',
      label: labels.home,
      componentRef: WORKBENCH_HOME_COMPONENT_REF,
      icon: 'home',
      order: first,
    },
    {
      id: NOTIFICATIONS_ENTRY_ID,
      type: 'url',
      label: labels.notifications,
      url: inboxPagePath(segment),
      icon: 'bell',
      order: first + 1,
      badge: menuCount(unread),
      badgeVariant: 'secondary',
    },
  ];
  if (approvals !== null) {
    entries.push({
      id: APPROVALS_ENTRY_ID,
      type: 'component',
      label: labels.approvals,
      componentRef: APPROVALS_COMPONENT_REF,
      icon: 'check-circle',
      order: first + 2,
      badge: menuCount(approvals),
      badgeVariant: 'destructive',
    });
  }
  return entries as NavigationItem[];
}

/** The pages the fixed entries open, as a path under any app: each is mounted for every app. */
const FIXED_PAGES: ReadonlySet<string> = new Set([
  WORKBENCH_HOME_ROUTE,
  INBOX_PAGE_SEGMENT,
  `component/${APPROVALS_COMPONENT_REF.replace(':', '/')}`,
  'system/approvals',
]);
const FIXED_IDS: ReadonlySet<string> = new Set([HOME_ENTRY_ID, NOTIFICATIONS_ENTRY_ID, APPROVALS_ENTRY_ID]);

/**
 * Whether a served entry opens what a fixed entry opens already. Read off what
 * it opens, never its id: an override starts from a copy of the default menu,
 * so an entry pointed somewhere else keeps the id it was copied with. An
 * address with a query or a fragment is a view of its own.
 */
function repeatsFixedEntry(item: NavigationItem): boolean {
  if (item.type === 'component') {
    return item.componentRef === WORKBENCH_HOME_COMPONENT_REF || item.componentRef === APPROVALS_COMPONENT_REF;
  }
  if (item.type !== 'url' || typeof item.url !== 'string') return false;
  const [, segment, page] = /^\/apps\/([^/?#]+)(?:\/([^?#]*?))?\/?$/.exec(item.url) ?? [];
  if (!segment) return false;
  // The workbench's own root opens the home.
  if (!page) return segment === WORKBENCH_APP_PACKAGE_ID || segment === WORKBENCH_APP_NAME;
  return FIXED_PAGES.has(page);
}

/**
 * The served entries less the repeats. One that keeps a fixed entry's id but
 * opens something else gets an id of its own, so the two are told apart.
 */
function withoutFixedEntries(items: readonly NavigationItem[], given = new Map<string, number>()): NavigationItem[] {
  return items.flatMap((item): NavigationItem[] => {
    if (repeatsFixedEntry(item)) return [];
    let own = item;
    if (FIXED_IDS.has(item.id)) {
      const nth = (given.get(item.id) ?? 0) + 1;
      given.set(item.id, nth);
      own = { ...item, id: `${item.id}:own${nth > 1 ? nth : ''}` };
    }
    if (!own.children?.length) return [own];
    const children = withoutFixedEntries(own.children, given);
    if (own.type === 'group' && children.length === 0) return [];
    return [{ ...own, children }];
  });
}

/**
 * The entries the workbench app serves beside the fixed ones. The home draws no
 * app menu that lists areas, so an override with areas shows each as a group.
 */
export function configurableHomeEntries(
  navigation: readonly NavigationItem[],
  areas: readonly NavigationArea[],
): NavigationItem[] {
  if (areas.length === 0) return withoutFixedEntries(navigation);
  return withoutFixedEntries(
    areas.flatMap((area): NavigationItem[] =>
      areas.length === 1
        ? (area.navigation ?? [])
        : [{ id: area.id, type: 'group', label: area.label, children: area.navigation ?? [] } as NavigationItem],
    ),
  );
}
