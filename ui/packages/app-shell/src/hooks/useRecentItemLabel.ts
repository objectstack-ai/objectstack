/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * useRecentItemLabel — what a "recently accessed" entry is called NOW, in the
 * current language (objectui#11678).
 *
 * An object, dashboard, page, report or Studio package entry stores its
 * identity only (`RecentNamedItem`: `type` + `name`), so this hook is where its
 * text comes from — on every render, never stored. A rename, or a switch of
 * language, shows on the next render; nothing is minted from the route.
 *
 * It holds no labelling rule of its own. Each kind asks what the console
 * already asks for that kind:
 *
 *  - an object: what the page the entry opens — the object's LIST — is titled,
 *    the served `pluralLabel`, else the served `label` (objectui#11733). The
 *    server translated both, by its label order for an overridden item, so
 *    they are drawn as given (objectstack#30311); `useObjectLabel`'s
 *    `objectPluralLabel` under the object's name is asked only when the cache
 *    holds neither. The object rung of {@link useNavTargetLabel} answers the
 *    same list name since objectstack#40629 (an unlabelled navigation entry
 *    for an object shows its plural), so a recent object row and the menu
 *    entry that opens the same list read alike;
 *  - a dashboard: {@link useNavTargetLabel} — the text the sidebar shows for an
 *    unlabelled navigation entry that opens the same target (the served
 *    label, an inline locale map read in the active language, drawn as given;
 *    the `useObjectLabel` bundle lookup only when the read carries none);
 *  - a list view (objectui#12604): its page, then the view — "Sessions · All"
 *    (objectstack#47927). "All" or "Recent" alone named no page. The page is
 *    what an object entry is called, above; the view is
 *    {@link useNavTargetLabel} again, the text the sidebar shows for an
 *    unlabelled navigation entry that opens the same view (a served view's
 *    label from its object's `listViews` as given, a view the client derived
 *    through the `viewLabel` bundle lookup). The page's name stands alone for
 *    its default view (the object's primary list, or a view marked
 *    `isDefault`; a list that is only the first one declared is not marked,
 *    and is named), for a view called what its page is called, and for a view
 *    the cache does not hold: one a user saved for themself;
 *  - a page or a report (objectstack#39426): {@link useNavTargetLabel} — the
 *    text the sidebar shows for an unlabelled navigation entry that opens the
 *    same page or report (the served label as given, read by name; the
 *    `pageLabel` / `reportLabel` bundle lookup only when the read carries
 *    none);
 *  - a Studio package (objectui#11863): the `name` its row in `packages` has —
 *    the package list the rendering surface loaded, as the Studio landing does
 *    with `fetchPackages()`. A package has no metadata cache behind it, so the
 *    list is handed in rather than read here. The spec's manifest `name` is a
 *    plain string with no per-language form, so a rename shows on the next
 *    render and a switch of language leaves it as declared.
 *
 * With no label anywhere the entry shows its machine name — the backstop the
 * navigation renderer uses too, including before the type's metadata has
 * loaded. That covers a package missing from `packages`, or a call that passes
 * no list: ⛔ so a surface that has no package list does not draw package
 * entries at all, rather than show their ids (the app sidebar leaves them out
 * for that reason).
 *
 * A record or a Studio metadata item (`RecentTextItem`) carries its own text,
 * which is returned as stored.
 */

import { useMemo } from 'react';
import { resolveViewId } from '@object-ui/core';
import { useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import type { RecentItem } from '../context/RecentItemsProvider.js';
import { useMetadata } from '../providers/MetadataProvider.js';
import { defaultListViewId } from '../utils/viewIdentity.js';
import {
  findByName,
  servedObjectPluralLabel,
  useNavTargetLabel,
  type LabelledRecord,
  type NavTargetLabelOptions,
} from './useNavTargetLabel.js';
import { readObjectsByName } from './useObjectPresence.js';

const BY_NAME: NavTargetLabelOptions = { byName: true };

/** Answers the display text of a recent entry, in the current language. */
export type RecentItemLabelResolver = (item: RecentItem) => string;

/** `''` from a bundle lookup that found nothing and had no metadata to fall back to. */
function nonEmpty(text: string | undefined): string | undefined {
  return typeof text === 'string' && text.trim() !== '' ? text : undefined;
}

/** Between a page's name and its view's: the separator every trail of the console is joined with. */
const PAGE_VIEW_SEPARATOR = ' · ';

/** An object's cached definition, as far as its list and its views are named. */
type ListedObject = LabelledRecord & { list?: unknown };

/**
 * Whether the view an entry names is its page's default: the object's primary
 * list (`defaultListViewId`), or a view marked `isDefault` — what the object's
 * page marks as the default of its switcher. ⛔ Not the first list of an object
 * that marks none: that page opens it too, but nothing calls it the default.
 */
function isDefaultView(def: ListedObject | undefined, objectName: string, viewName: string): boolean {
  const views = (def?.listViews && typeof def.listViews === 'object' ? def.listViews : {}) as Record<string, { isDefault?: unknown } | undefined>;
  const primary = defaultListViewId(objectName, def?.list);
  const id = resolveViewId(viewName, primary ? [primary, ...Object.keys(views)] : Object.keys(views), objectName);
  return id !== undefined && (id === primary || views[id]?.isDefault === true);
}

export function useRecentItemLabel(
  sources: {
    /** The package list the surface loaded, which labels a `package` entry by its row's `name`. */
    packages?: ReadonlyArray<{ id: string; name: string }> | null;
  } = {},
): RecentItemLabelResolver {
  const { packages } = sources;
  // objectstack#29121 — a row names its object by name, never by loading the
  // whole registry: a few recent entries, on Home before anything else asks it.
  const targetLabel = useNavTargetLabel(BY_NAME);
  const metadata = useMetadata();
  const { objectPluralLabel } = useObjectLabel();
  const { language } = useObjectTranslation();

  return useMemo<RecentItemLabelResolver>(
    () => (item: RecentItem) => {
      const objectOf = (objectName: string, views = false): ListedObject | undefined =>
        findByName(readObjectsByName(metadata, [objectName], { views }), objectName);
      /** What an object's list is titled — an `object` entry's label, and the page a view is on. */
      const listTitle = (objectName: string, def = objectOf(objectName)): string => {
        // A served object's labels are already translated (objectstack#30311):
        // drawn as given, as the list page the entry opens titles itself.
        return nonEmpty(servedObjectPluralLabel({ ...def, name: objectName }, language, objectPluralLabel)) ?? objectName;
      };
      switch (item.type) {
        case 'object':
          return listTitle(item.name);
        case 'view': {
          // With its views, as `targetLabel` reads the same object: one read.
          const def = objectOf(item.object, true);
          const page = listTitle(item.object, def);
          if (isDefaultView(def, item.object, item.name)) return page;
          const view = targetLabel({ kind: 'view', objectName: item.object, viewName: item.name });
          return view === undefined || view === page ? page : `${page}${PAGE_VIEW_SEPARATOR}${view}`;
        }
        case 'dashboard':
          return targetLabel({ kind: 'dashboard', dashboardName: item.name }) ?? item.name;
        // objectstack#29235 — a page, report or dashboard row reads its item
        // by name, never its type's whole list: `targetLabel` is `byName`.
        case 'page':
          return targetLabel({ kind: 'page', pageName: item.name }) ?? item.name;
        case 'report':
          return targetLabel({ kind: 'report', reportName: item.name }) ?? item.name;
        case 'package':
          return nonEmpty(packages?.find((p) => p.id === item.name)?.name) ?? item.name;
        default:
          return item.label;
      }
    },
    [targetLabel, metadata, objectPluralLabel, language, packages],
  );
}
