// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The home's "Recently accessed" rows (objectui#12604): the recent-items
 * store's object, view, dashboard, page and record entries, newest first, at
 * most six, each with the label and the trail the row prints. Read by the
 * no-apps home (`HomePage`), the workbench's sidebar and the workbench home, so
 * all print a row the same way. The workbench home leaves the objects and their
 * list views out (`menuTargets: false`, objectstack#47340).
 *
 * @module
 */

import { useObjectTranslation, useObjectLabel } from '@object-ui/i18n';
import { useMetadata } from '../../providers/MetadataProvider.js';
import { useRecentItems, type RecentItem } from '../../hooks/useRecentItems.js';
import { useRecentItemLabel } from '../../hooks/useRecentItemLabel.js';
import { useObjectRecordNoun } from '../../hooks/useNavTargetLabel.js';
import { readObjectsByName } from '../../hooks/useObjectPresence.js';
import { useServedAppLabel } from '../../hooks/useServedAppLabel.js';
import { matchAppBySegment } from '../../utils/index.js';
import { readRecentObjects, type RecentObjectReading } from './readRecentObjects.js';
import { appSegmentOf } from './appLastOpened.js';
import { recentItemObject, recentItemTypeLabel } from './recentItemTypeLabel.js';
import type { RecentItemContext } from './HomeRail.js';

export interface HomeRecentRows {
  /** The rows to list, newest first, at most six. */
  items: RecentItem[];
  /** A row's title, in the current language (objectui#11678). */
  labelOf: (item: RecentItem) => string;
  /** A row's trail: its context, its app and its icon (objectui#12604). */
  describe: (item: RecentItem) => RecentItemContext;
}

export interface HomeRecentRowsOptions {
  /**
   * Whether the rows an app's menu opens in one click, an object and its list
   * views, are listed (default `true`). `false` leaves them out before the six
   * are taken, so they hold no place (objectstack#47340).
   */
  menuTargets?: boolean;
}

/**
 * @param activeApps The active apps a row's app segment is resolved against —
 *   the full list, not the launcher's: a hidden app still opens, so a label
 *   for it is still true.
 */
export function useHomeRecentRows(
  activeApps: readonly any[],
  { menuTargets = true }: HomeRecentRowsOptions = {},
): HomeRecentRows {
  const { t } = useObjectTranslation();
  const metadata = useMetadata();
  const { recentItems } = useRecentItems();
  // A recent entry stores identity; the rail labels it with this, on the
  // render, in the current language (objectui#11678).
  const recentLabel = useRecentItemLabel();
  // An `unread` recent row's text, before its object is read (objectstack#34692).
  const { objectLabel, objectPluralLabel } = useObjectLabel();
  // A record row's trail names its object by what ONE record of it is called,
  // the singular (objectstack#40629 — an unlabelled navigation entry names the
  // object's list, the plural, and a record is not a list), and the app as its
  // launcher tile does (objectui#12604). objectstack#29121 — by name: the
  // object a row names is read alone (as its icon below is), so Home never
  // loads the whole registry.
  const recordNoun = useObjectRecordNoun();
  const { appLabel } = useServedAppLabel();

  const recentCandidates = recentItems.filter(item =>
    (menuTargets && (item.type === 'object' || item.type === 'view')) ||
    item.type === 'dashboard' ||
    item.type === 'page' ||
    item.type === 'record');
  // objectstack#34692 — a row whose object this environment does not register
  // is left out before the six are taken, so it holds no place
  // (`readRecentObjects`).
  const recentObjectNames = [
    ...new Set(recentCandidates.map(recentItemObject).filter((name): name is string => !!name)),
  ].sort();
  const recentObjectReading = readRecentObjects(metadata, recentObjectNames);
  const readingOf = (item: RecentItem): RecentObjectReading => {
    const objectName = recentItemObject(item);
    return objectName ? recentObjectReading(objectName) : 'read';
  };
  const items = recentCandidates.filter((item) => readingOf(item) !== 'absent').slice(0, 6);

  /**
   * A row whose object is still `unread` is drawn without reading it: what its
   * label is before that read lands, its object's bundle label else its name,
   * and a record's stored title as always.
   */
  const labelRecent = (item: RecentItem): string => {
    if (readingOf(item) !== 'unread') return recentLabel(item);
    if (item.type === 'object' || item.type === 'view') {
      const objectName = item.type === 'view' ? item.object : item.name;
      return objectPluralLabel({ name: objectName, label: '' }) || objectName;
    }
    return recentLabel(item);
  };

  /**
   * What a "Recently accessed" row prints beside its title (objectui#12604):
   * "Account · HotCRM · 10 minutes ago". The context is a record's object
   * label, else the entry's kind; the app is the one the entry was opened in —
   * its address's app segment, resolved as the router resolves it — labelled
   * as its tile is; a record's icon tile draws its object's icon.
   */
  const describeRecent = (item: RecentItem): RecentItemContext => {
    const objectName = recentItemObject(item);
    const segment = appSegmentOf(item.href);
    const app = segment ? matchAppBySegment(activeApps as any[], segment) : undefined;
    // objectstack#34692 — an `unread` object is not asked by name: the row
    // draws its kind's icon and the object's bundle label, else its name.
    if (objectName && readingOf(item) === 'unread') {
      return {
        context:
          item.type === 'record'
            ? objectLabel({ name: objectName, label: '' }) || objectName
            : recentItemTypeLabel(t, item.type),
        app: app ? appLabel(app) : undefined,
        icon: undefined,
      };
    }
    // objectstack#36141 — an object, view or record row draws its object's
    // tile, so all three read the object's icon and colour.
    const objectDef =
      objectName
        ? (readObjectsByName(metadata, [objectName]) as Array<{ name?: unknown; icon?: unknown; color?: unknown } | null | undefined>).find(
            (o) => o?.name === objectName,
          )
        : undefined;
    const objectIcon = objectDef?.icon;
    return {
      context:
        item.type === 'record' && objectName
          ? recordNoun(objectName) ?? objectName
          : recentItemTypeLabel(t, item.type),
      app: app ? appLabel(app) : undefined,
      icon: typeof objectIcon === 'string' && objectIcon !== '' ? objectIcon : undefined,
      color: typeof objectDef?.color === 'string' ? objectDef.color : undefined,
      object: !!objectDef,
    };
  };

  return { items, labelOf: labelRecent, describe: describeRecent };
}
