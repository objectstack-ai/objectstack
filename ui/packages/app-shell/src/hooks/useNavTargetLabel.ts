/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * useNavTargetLabel — the console's answer to "what is this navigation target
 * called NOW?", for navigation entries that carry no `label` (objectui#9868).
 *
 * `@objectstack/spec` 17.5.0 made a navigation entry's `label` optional (on the
 * nav-item base every `NavigationItemSchema` entry arm shares) with a declared
 * semantic (the cloud#2021 letter-A ruling, widened to report and page by
 * objectstack#39426's ruling): an ABSENT label means the entry shows, at
 * render time, the CURRENT label of what it opens — the view's label when it
 * names a labelled view, else the object's PLURAL label (its `pluralLabel`,
 * else its `label`; objectstack#40629, the maintainer's 「同意方案 A」) /
 * the dashboard's / report's / page's label.
 * `@object-ui/layout`'s `resolveNavItemLabel` walks that ladder; this hook is
 * the metadata it asks, as a {@link NavTargetLabelResolver}.
 *
 * ## What it reads — the metadata the shell already holds, no fetch of its own
 *
 * `useMetadata()` — `MetadataProvider`'s per-type cache, read lazily per
 * target kind:
 *
 *  - an object's `pluralLabel`, else its `label`, from `objects` (the object
 *    schema — what a rename in the object designer changes). An object entry
 *    opens the object's LIST, so it is named as that list page is titled
 *    (`servedObjectPluralLabel`, objectstack#40629): the sidebar, `nav:menu`
 *    and the command palette's navigation rows all say "Companies" where the
 *    list page says "Companies". ⛔ A record-scoped surface (a record row's
 *    object noun) does not ask this rung: it reads `servedObjectLabel`, the
 *    singular. The sidebar already reads `objects` for its runtime-capability
 *    gate, so the type is loaded either way;
 *  - a view's `label` from that object's `listViews`, which `MetadataProvider`
 *    merges in from the eagerly-loaded `view` type. The nav entry's `viewName`
 *    is matched against the view ids by `resolveViewId` — the one matcher the
 *    object page itself uses — so an entry names the same view it opens;
 *  - a dashboard's `label` from `dashboards`, read ONLY when a dashboard target
 *    is asked about. One list request for the whole type (the cache's), never
 *    one per nav entry;
 *  - a page's `label` (objectstack#39426) the way a dashboard's is read: the
 *    app bundle first (it holds every page an app's navigation names), else
 *    `pages`; a report's from `reports`, which the bundle does not carry. With
 *    `byName` both are read by name, never as the type's whole list, but for a
 *    page whose by-name answer is not the open app's own (objectstack#43695):
 *    another package may ship a page of that name. This is
 *    the composition `useRecentItemLabel` used for its page and report rows,
 *    which now ask this resolver, so a recent row and a menu entry that open
 *    the same page or report are named by one rule.
 *
 * Nothing is written back and nothing is memoised across metadata versions, so
 * a renamed target shows its new name on the next render (the ruling accepts a
 * reload). A metadata label that is an inline locale map resolves through the
 * spec's own `resolveI18nLabel` in the active language. A served label is
 * already translated by the server, by its label order for an overridden item,
 * and is drawn as given: an object's (every object in the cache is a served
 * document), a served view's (`isServedView`, the question the object page's
 * view tabs ask), a dashboard's, a page's and a report's (objectstack#30244,
 * objectstack#30311). The
 * convention-based bundle lookup (`useObjectLabel`) is asked only for text no
 * server translated: a view the client derived, a pending draft's label, or a
 * target with no served label. Running the bundle over a served label was a
 * second translation pass in which the base package's string won a rename
 * back.
 *
 * A target with no label answers `undefined` — the renderer then falls through
 * the spec's ladder and, at the bottom, to the target's machine name.
 *
 * ## One resolver answers as of the render that made it (objectstack#38835)
 *
 * The sidebar's rows are memoised (`@object-ui/layout`'s `sameRowAnswers`,
 * objectstack#37575) and compare a new resolver with the previous one by what
 * each answers for the row, asked when the comparison runs. The reads above
 * are live: the provider's object scopes are refs, so the previous resolver,
 * asked after a by-name read landed, answered the label that read just brought
 * — the same as the new resolver. The comparison then found nothing changed,
 * and a row first drawn while the read was on the wire kept the object's
 * machine name until something else re-rendered it. Deep links into an app's
 * object page met it most of the time.
 *
 * So each resolver keeps the first answer it gives for a target and gives it
 * again: the previous resolver answers what its render drew, and a landing
 * (which bumps the metadata value, and with it makes a new resolver) is a
 * change the comparison sees. Nothing outlives the resolver, so nothing is
 * kept across metadata versions.
 *
 * The app's report index (`reportIndex`, a `report` entry with no
 * `reportName`, objectstack#27525) is named by no metadata record: it answers
 * the console's own wording for that page, `sidebar.allReports`, the text the
 * console's injected index row showed before navigation declared it.
 *
 * ## A designer's pending drafts — the last rung (objectui#11862)
 *
 * A draft-only object, dashboard, page or report is in no published list, so the metadata
 * above cannot name it, and a label-less entry that opens one read as its
 * machine name in the Studio's nav editor. Where a designer holds its
 * package's pending drafts, it hands them to {@link DraftTargetLabels}, and the
 * label a draft's `_drafts` row carries (objectstack-ai/objectstack#22200) is
 * asked last: only when the metadata has no label for the target, so a
 * published label still wins. Nothing is fetched for it — the rows are the
 * ones the designer already read. Without a provider the list is empty and
 * this hook answers exactly as before, which is the console's case.
 */

import { createContext, useContext, useMemo } from 'react';
import { canonicalMetaUrlType } from '@objectstack/spec/browser-safe';
import { resolveViewId, servedPackageId } from '@object-ui/core';
import { useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import type { NavLabelTarget, NavTargetLabelResolver } from '@object-ui/layout';
import { useExpressionContext } from '../providers/ExpressionProvider.js';
import { useMetadata } from '../providers/MetadataProvider.js';
import { bundledFirst, useBundledReads } from '../providers/bundledReads.js';
import { preferLocal } from '../utils/preferLocal.js';
import { readItemPreferLocal, readObjectsByName, useReadItemsByName } from './useObjectPresence.js';
import { isServedView } from './useServedViewItems.js';
import { metadataText, servedObjectLabel, servedObjectPluralLabel } from './servedObjectLabel.js';

export {
  metadataText,
  servedObjectLabel,
  servedObjectPluralLabel,
  type ObjectLabelLookup,
  type ObjectPluralLabelLookup,
} from './servedObjectLabel.js';

/** `''` from a bundle lookup that found nothing and had no metadata to fall back to. */
function nonEmpty(text: string | undefined): string | undefined {
  return typeof text === 'string' && text.trim() !== '' ? text : undefined;
}

/** The members this hook reads off a cached metadata record. */
export interface LabelledRecord {
  name?: unknown;
  label?: unknown;
  /** An object's list name (objectstack#40629); a plain string in the spec. */
  pluralLabel?: unknown;
  listViews?: unknown;
}

/** The cached metadata record named `name`, or `undefined`. Shared with `useRecentItemLabel`. */
export function findByName(items: readonly unknown[] | undefined, name: string): LabelledRecord | undefined {
  return (items ?? []).find(
    (item): item is LabelledRecord =>
      !!item && typeof item === 'object' && (item as LabelledRecord).name === name,
  );
}

/**
 * A pending draft as a designer holds it: the type its row is stored under,
 * its name, and the label its `_drafts` row carries (absent or `null` when the
 * draft body declares none).
 */
export interface DraftTargetLabel {
  type: string;
  name: string;
  label?: unknown;
}

/**
 * The pending drafts a designer holds, for the last rung above. Internal to
 * app-shell: the Studio surface provides the `_drafts` rows it reads for its
 * Changes count; nothing else does.
 */
export const DraftTargetLabels = createContext<ReadonlyArray<DraftTargetLabel>>([]);

/** The label of the pending draft of `type` named `name`, as display text, or `undefined`. */
function draftText(
  drafts: ReadonlyArray<DraftTargetLabel>,
  type: string,
  name: string,
  language: string | undefined,
): string | undefined {
  // A stored type spelling is folded as every `/meta` reader folds it.
  const draft = drafts.find((d) => d.name === name && canonicalMetaUrlType(d.type) === type);
  return draft ? metadataText(draft.label, language) : undefined;
}

/** An object's merged `listViews` map (`<object>.<key>` → view), or `{}` when it has none. */
function listViewsOf(def: LabelledRecord | undefined): Record<string, LabelledRecord | undefined> {
  const views = def?.listViews;
  return views && typeof views === 'object' ? (views as Record<string, LabelledRecord | undefined>) : {};
}

/** One identity for an absent read. */
const NO_ITEMS: readonly unknown[] = Object.freeze([]);

/**
 * What a `view` target reads (objectstack#30311): its object, with the views
 * merged in, and the two served reads `isServedView` asks of it — the
 * `/meta/view` documents and the object documents as served, before the merge.
 * By name, all three come from the one names-only scope read
 * `readObjectsByName` makes; otherwise from the whole lists, as
 * `useServedViewItems` reads them outside an app scope.
 */
function readViewTarget(
  metadata: ReturnType<typeof useMetadata>,
  byName: boolean,
  objectName: string,
): { objects: readonly unknown[]; served: { views: readonly unknown[]; objects: readonly unknown[] } } {
  const { readObjectScope, getTypeStatus } = metadata;
  if (byName && readObjectScope && getTypeStatus?.('object') === 'idle' && objectName) {
    // `views` rides beside the published shape for this package's own readers.
    const scope = readObjectScope({ names: [objectName] }) as { objects: unknown[]; served?: unknown; views?: unknown };
    return {
      objects: scope.objects,
      served: {
        views: Array.isArray(scope.views) ? scope.views : NO_ITEMS,
        objects: Array.isArray(scope.served) ? scope.served : NO_ITEMS,
      },
    };
  }
  const objects = byName ? readObjectsByName(metadata, [objectName], { views: true }) : metadata.objects;
  return {
    objects: objects ?? NO_ITEMS,
    served: { views: metadata.getItemsByType?.('view') ?? NO_ITEMS, objects: metadata.getItemsByType?.('object') ?? NO_ITEMS },
  };
}

/**
 * How the resolver reads an object (objectstack#29121). By default from the
 * whole `objects` list, as the Studio's and the search page's callers do. With
 * `byName`, an `object` or `view` target reads its object by name
 * (`readObjectsByName`) while nothing has loaded the whole list, so a surface
 * that names a few objects (Home's recent rows, the app sidebar) never loads
 * the registry for their labels; a `view` target's object is read with its
 * views, which its label is. A `dashboard` target the app bundle does not hold
 * is read by name the same way (`useReadItemsByName`, objectstack#29235),
 * never through the whole `/meta/dashboard` list; a `page` or `report` target
 * the same way (objectstack#39426).
 */
export interface NavTargetLabelOptions {
  byName?: boolean;
}

export function useNavTargetLabel(options?: NavTargetLabelOptions): NavTargetLabelResolver {
  const metadata = useMetadata();
  const byName = options?.byName === true;
  const readItemsByName = useReadItemsByName(metadata);
  const bundledReads = useBundledReads();
  const { objectPluralLabel, viewLabel, dashboardLabel, pageLabel, reportLabel } = useObjectLabel();
  const { language, t } = useObjectTranslation();
  const drafts = useContext(DraftTargetLabels);
  // The package of the app this frame shows; none on Home or in the Studio.
  const appPackageId = servedPackageId(useExpressionContext().app);

  return useMemo<NavTargetLabelResolver>(() => {
    // The item an entry of the open app opens: its package's own, else the
    // first of that name, as the routes pick it (`preferLocal`).
    const ownPackageFirst = (
      type: string,
      name: string,
      list: Parameters<typeof readItemsByName>[2],
    ): ReturnType<typeof readItemsByName> => {
      if (!byName) return [preferLocal(list() as readonly { name?: unknown }[] | undefined, name, appPackageId)];
      if (!appPackageId) return readItemsByName(type, [name], list);
      return [readItemPreferLocal(readItemsByName, type, name, appPackageId, list, metadata.getTypeStatus?.(type)).item];
    };
    return answeringOnce(targetKey, (target: NavLabelTarget): string | undefined => {
      switch (target.kind) {
        case 'object': {
          const objects = byName ? readObjectsByName(metadata, [target.objectName]) : metadata.objects;
          const def = findByName(objects, target.objectName);
          // objectstack#40629 — an object entry opens the object's LIST, so it
          // is named as the list page is titled: the plural, else the label.
          // A served object's labels are already translated (objectstack#30311):
          // drawn as given. Only when the cache holds neither does the bundle's
          // `objectPluralLabel` answer, with a pending draft's label (which no
          // server translated) as its last resort.
          return nonEmpty(servedObjectPluralLabel(
            { name: target.objectName, label: def?.label, pluralLabel: def?.pluralLabel },
            language,
            objectPluralLabel,
            draftText(drafts, 'object', target.objectName, language) ?? '',
          ));
        }
        case 'view': {
          const { objects, served } = readViewTarget(metadata, byName, target.objectName);
          const views = listViewsOf(findByName(objects, target.objectName));
          const id = resolveViewId(target.viewName, Object.keys(views), target.objectName);
          const text = metadataText(id ? views[id]?.label : undefined, language);
          // A served view's label is already translated (objectstack#30311),
          // as its tab on the object page draws it; a view the client derived
          // still goes through the bundle.
          if (text !== undefined && isServedView(served, target.objectName, id)) return text;
          return nonEmpty(viewLabel(target.objectName, target.viewName, text ?? ''));
        }
        case 'dashboard': {
          // objectstack#28645 — the app bundle holds every dashboard its
          // navigation names; the list is read only for one it does not hold.
          // objectstack#44110 — two packages may hold a dashboard of one name;
          // the entry opens the open app's own (`DashboardView`), so it is
          // named by that one.
          const def = bundledFirst(bundledReads, 'dashboard', target.dashboardName, () =>
            ownPackageFirst('dashboard', target.dashboardName, () => metadata.dashboards));
          // A served dashboard's label is already translated
          // (objectstack#30244): drawn as given. A pending draft's label,
          // which no server translated, still goes through the bundle.
          return metadataText(def?.label, language)
            ?? nonEmpty(dashboardLabel({
              name: target.dashboardName,
              label: draftText(drafts, 'dashboard', target.dashboardName, language) ?? '',
            }));
        }
        case 'page': {
          // objectstack#39426 — the app bundle holds every page its navigation
          // names (as it does dashboards); the list is read only for one it
          // does not hold.
          // objectstack#43695 — two packages may ship a page of one name, and
          // the entry opens the open app's own (`readItemPreferLocal`, as the
          // page route and the header read it), so it is named by that one.
          const def = bundledFirst(bundledReads, 'page', target.pageName, () =>
            ownPackageFirst('page', target.pageName, () => metadata.pages));
          // A served page's label is already translated (objectstack#30244):
          // drawn as given; the bundle lookup only for text no server translated.
          return metadataText(def?.label, language)
            ?? nonEmpty(pageLabel({
              name: target.pageName,
              label: draftText(drafts, 'page', target.pageName, language) ?? '',
            }));
        }
        case 'report': {
          // objectstack#39426 — the app bundle carries no reports: read by
          // name when the caller asks so, never the whole `/meta/report` list.
          // objectstack#44110 — named by the open app's own report, which is
          // the one the entry opens (`ReportView`).
          const reports = ownPackageFirst('report', target.reportName, () => metadata.reports);
          return metadataText(findByName(reports, target.reportName)?.label, language)
            ?? nonEmpty(reportLabel({
              name: target.reportName,
              label: draftText(drafts, 'report', target.reportName, language) ?? '',
            }));
        }
        case 'reportIndex':
          return nonEmpty(t('sidebar.allReports', { defaultValue: 'All reports' }));
        default:
          return undefined;
      }
    });
  }, [metadata, byName, readItemsByName, bundledReads, objectPluralLabel, viewLabel, dashboardLabel, pageLabel, reportLabel, language, t, drafts, appPackageId]);
}

/**
 * What ONE record of an object is called — the singular sibling of the object
 * rung above (objectstack#40629), for the record-scoped surfaces that used to
 * ask that rung for an object's noun: a recent record row's trail on Home
 * ("Contact · Starter · 10 minutes ago"), the command palette's recent record
 * rows and a record favourite's kind. Since the object rung answers the LIST
 * name (the plural), those surfaces read this instead, so a record is never
 * called "Contacts".
 *
 * The served `label` is drawn as given, since the server translated it
 * (`servedObjectLabel`, objectstack#30390); the bundle's `objectLabel` under
 * the object's name only when the definition carries none; `undefined` when
 * nothing names it. The object is read by name (`readObjectsByName`,
 * objectstack#29121), as those surfaces read it before. Like every target
 * resolver, one answers as of the render that made it (`answeringOnce`).
 */
export function useObjectRecordNoun(): (objectName: string) => string | undefined {
  const metadata = useMetadata();
  const { objectLabel } = useObjectLabel();
  const { language } = useObjectTranslation();
  return useMemo(() => answeringOnce(
    (objectName: string) => objectName,
    (objectName: string): string | undefined => {
      const def = findByName(readObjectsByName(metadata, [objectName]), objectName);
      return nonEmpty(servedObjectLabel({ name: objectName, label: def?.label }, language, objectLabel));
    },
  ), [metadata, objectLabel, language]);
}

/**
 * `answer`, keeping the first answer it gives for each target (keyed by `key`)
 * and giving it again (objectstack#38835): see the module comment. The
 * contract every nav target resolver keeps (`NavTargetLabelResolver` in
 * `@object-ui/layout`); `useNavTargetIcon` / `useNavTargetColor` use it too.
 */
export function answeringOnce<T>(
  key: (target: T) => string,
  answer: (target: T) => string | undefined,
): (target: T) => string | undefined {
  const answered = new Map<string, string | undefined>();
  return (target) => {
    const k = key(target);
    if (answered.has(k)) return answered.get(k);
    const text = answer(target);
    answered.set(k, text);
    return text;
  };
}

/** One key per target a resolver is asked about. */
function targetKey(target: NavLabelTarget): string {
  switch (target.kind) {
    case 'object':
      return `object/${target.objectName}`;
    case 'view':
      return `view/${target.objectName}/${target.viewName}`;
    case 'dashboard':
      return `dashboard/${target.dashboardName}`;
    // objectstack#39426 — by name: keyed on the kind alone, every report (or
    // page) one resolver is asked about would be given the first one's answer.
    case 'report':
      return `report/${target.reportName}`;
    case 'page':
      return `page/${target.pageName}`;
    case 'reportIndex':
      return target.kind;
  }
}
