// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * PageShell — common hero / breadcrumb / action bar for every metadata
 * admin page (Phase 3c).
 *
 * Layout (top → bottom):
 *   1. Breadcrumb: All Metadata Types › <type> [ › <item> ]
 *   2. Hero: icon + label + writable badge + count chip
 *   3. Description (one line)
 *   4. Action toolbar (Create / Refresh / Reset / Delete)
 *   5. Child content (list / form / history)
 *
 * Keeping the chrome here means every page looks consistent and
 * page bodies stay focused on their domain logic.
 */

import * as React from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Badge } from '@object-ui/components';
import { isOverridableMetadataType } from '@objectstack/spec/browser-safe';
import { ChevronRight } from 'lucide-react';
import type { RichMetadataTypeEntry } from './useMetadata.js';
import { useMetadataLocale, t, translateMetadataType, translateMetadataDomain } from './i18n.js';
import { environmentScopeSuffix } from './catalog-scope.js';
import { useMetadataAreaHost } from './metadataAreaHost.js';
import { isStudioCustomizeType } from '../studio-design/customizeOverride.js';
import { AREA_CUSTOMIZE_EDITOR_TYPES, AREA_FORM_EDITOR_TYPES } from '../studio-design/metadataArea.js';
import { StudioTitleRowEnd } from '../studio-design/studioTitleRow.js';
import { isStudioSetupWrittenType } from '../studio-design/studioMenuData.js';

export interface PageShellProps {
  /** The type entry from `/meta/types` (or a synthesized stub). */
  entry: RichMetadataTypeEntry | undefined;
  /** Optional item name (shown in breadcrumb on edit/history). */
  itemName?: string;
  /** Sub-label below the title — e.g. "Edit overlay" / "Version history". */
  subtitle?: string;
  /** Right-side stat chips. */
  stats?: Array<{ label: string; value: React.ReactNode }>;
  /** Right-side action buttons. */
  actions?: React.ReactNode;
  /**
   * When true, the shell is hosted inside another surface (e.g. the Studio
   * Access pillar) instead of the routed metadata admin. The breadcrumb
   * renders as plain text: its links resolve to `/metadata` routes that do
   * not exist under the host's router scope, so following them would yank
   * the user out of the embedding surface (the host provides its own
   * navigation).
   */
  embedded?: boolean;
  /**
   * Host-level read-only gate — set by a Studio pillar when the surrounding
   * PACKAGE is read-only. Independent of, and dominant over, the TYPE-level
   * writability the badge below otherwise reports: the registry may well allow
   * org overlays for this type (`permission` is one of the 15 overlay-allowed
   * types) while THIS package forbids every write, and the header must report
   * the state that actually governs the screen.
   *
   * Display-side only — the shell gates nothing. It exists because the header
   * used to render a "writable" badge above 207 disabled checkboxes and a
   * disabled Publish (objectui#4036, B-half of the objectstack#5768 split
   * ruling): the host already computed the right answer for its controls and
   * simply had no way to tell the chrome.
   */
  readOnly?: boolean;
  /** Page body. */
  children: React.ReactNode;
}

/**
 * objectstack#29705 — what a person can do with a type's items here, in the
 * words the Studio pillars use for an item's state, so a tile, a list header
 * and a pillar never word one state two ways:
 *
 *  - `readOnly` — nothing is written here: the type opens no runtime door, or
 *    the package is read-only and the type takes no customization;
 *  - `customizable` — a read-only package's type whose items Studio offers
 *    Customize on ({@link studioOffersCustomize}): a change is saved in the
 *    deployment's customization package (ADR-0146 D2, D3);
 *  - `writable` — an overlay type of a package this screen writes to;
 *  - `addable` — a create-only type of a package this screen writes to: new
 *    items can be added, the items a code package ships stay read-only.
 *
 * A read-only package's create-only type is `readOnly`: the area withholds
 * every create door on a read-only package. The `OS_METADATA_WRITABLE` hatch
 * opens only the items no package ships, so on a read-only package it opens
 * nothing either.
 */
export type TypeStateWord = 'readOnly' | 'customizable' | 'writable' | 'addable';

/** The one key each {@link TypeStateWord} is drawn with. */
export const TYPE_STATE_WORD_KEY: Readonly<Record<TypeStateWord, string>> = Object.freeze({
  readOnly: 'engine.studio.pkg.readonly',
  customizable: 'engine.studio.customize.available',
  writable: 'engine.studio.pkg.writable',
  addable: 'engine.studio.customize.addable',
});

/**
 * objectstack#30062 — whether Studio offers Customize on a read-only base's
 * item of `type`, read from the doors that offer it, never from the type's
 * overlay flag: the app's navigation customize ({@link isStudioCustomizeType}),
 * the All metadata area's form editor ({@link AREA_FORM_EDITOR_TYPES}) and
 * its customize editor on a read-only package ({@link AREA_CUSTOMIZE_EDITOR_TYPES}:
 * a dataset, objectstack#30064; a view, dashboard, report or page since
 * objectstack#36502 retired the Interfaces pillar), and the Automations pillar's flow header
 * (objectstack#28570). A door added to one of those lists moves its type's
 * tile with it.
 *
 * Before, a tile read `allowEnvironmentOverlay`, which is false for a flow and
 * an app, so their tiles read 只读 on a read-only package while their headers
 * offered 定制.
 */
export function studioOffersCustomize(type: string | undefined): boolean {
  if (!type || !isOverridableMetadataType(type)) return false;
  return (
    isStudioCustomizeType(type) ||
    AREA_FORM_EDITOR_TYPES.includes(type) ||
    AREA_CUSTOMIZE_EDITOR_TYPES.includes(type) ||
    type === 'flow'
  );
}

/** The {@link TypeStateWord} of `entry`'s items, on a package that is read-only or not. */
export function typeStateWord(
  entry: Pick<RichMetadataTypeEntry, 'type' | 'allowEnvironmentOverlay' | 'allowRuntimeCreate' | 'overrideSource'> | undefined,
  packageReadOnly: boolean,
): TypeStateWord {
  if (packageReadOnly) return studioOffersCustomize(entry?.type) ? 'customizable' : 'readOnly';
  if (entry?.allowEnvironmentOverlay) return 'writable';
  if (entry?.allowRuntimeCreate) return 'addable';
  return 'readOnly';
}

/**
 * The type's state badge, drawn the same in the compact (detail) and hero
 * (list) headers and on the All metadata tiles. `readOnly` is the host gate:
 * the surrounding package is read-only, so no write starts from this screen
 * and an overlay type can only be customized. `readOnlyHint` is the item's own
 * read-only reason where the item page knows a truer one than the package's
 * (a shared picklist that offers Add option, objectstack#40208).
 */
/**
 * objectstack#42387 — the read-only reason on a Setup-written type
 * (`isStudioSetupWrittenType`, objectstack#42003): Studio lists it read-only on
 * every package, its writable pair included, because Setup writes it. Said in
 * the strip's own words ("Read-only · Open in Setup"), never "switch to or
 * create a writable package", which would send the reader to a package that
 * cannot write it either.
 */
export function setupWrittenReadOnlyHint(locale: string): string {
  return `${t('engine.studio.pkg.readonly', locale)} · ${t('engine.studio.area.assignments.open', locale)}`;
}

/** The read-only reason a type's badge gives by default: a Setup-written type's, else the package's. */
export function defaultReadOnlyHint(type: string | undefined, locale: string): string {
  return isStudioSetupWrittenType(type) ? setupWrittenReadOnlyHint(locale) : t('engine.studio.pkg.readonlyHint', locale);
}

export function WritabilityBadge({
  entry,
  readOnly,
  locale,
  compact,
  readOnlyHint,
}: {
  entry: RichMetadataTypeEntry | undefined;
  readOnly: boolean;
  locale: string;
  compact?: boolean;
  readOnlyHint?: string;
}): React.ReactElement {
  const size = compact ? 'text-[10px] h-5 px-1.5' : 'text-[10px]';
  const word = typeStateWord(entry, readOnly);
  const label = t(TYPE_STATE_WORD_KEY[word], locale);

  if (word === 'customizable') {
    return (
      <Badge
        className={`${size} bg-violet-100 text-violet-800 hover:bg-violet-100 dark:bg-violet-500/15 dark:text-violet-300`}
        title={t('engine.studio.customize.availableTitle', locale)}
        data-state-word={word}
      >
        {label}
      </Badge>
    );
  }

  if (word === 'writable') {
    return (
      <Badge
        className={
          `${size} ` +
          (entry?.overrideSource === 'env'
            ? 'bg-amber-100 text-amber-800 hover:bg-amber-100'
            : 'bg-emerald-100 text-emerald-800 hover:bg-emerald-100')
        }
        title={
          entry?.overrideSource === 'env'
            ? 'Writable via the OS_METADATA_WRITABLE env var: it opens the items no package ships, never an item a package ships'
            : 'Writable per ADR-0005 overlay opt-in'
        }
        data-state-word={word}
      >
        {label}
      </Badge>
    );
  }

  if (word === 'addable') {
    return (
      <Badge
        className={`${size} bg-sky-100 text-sky-800 hover:bg-sky-100`}
        title={t('engine.studio.customize.addableTitle', locale)}
        data-state-word={word}
      >
        {label}
      </Badge>
    );
  }

  return (
    <Badge
      variant="outline"
      className={`${size} text-muted-foreground`}
      title={readOnly ? readOnlyHint ?? defaultReadOnlyHint(entry?.type, locale) : undefined}
      data-state-word={word}
    >
      {label}
    </Badge>
  );
}

export function PageShell({
  entry,
  itemName,
  subtitle,
  stats,
  actions,
  embedded = false,
  readOnly: readOnlyProp = false,
  children,
}: PageShellProps) {
  // objectstack ADR-0146 D1 (#28561) — under Studio's "All metadata" area a
  // read-only package is the host gate whatever the page passed, and the
  // breadcrumb climbs to the area's root.
  const host = useMetadataAreaHost();
  const readOnly = readOnlyProp || !!host?.readOnly;
  const type = entry?.type ?? '';
  const locale = useMetadataLocale();
  // Prefer locale-table translation over server's English label.
  const label = translateMetadataType(type, locale, entry?.label);

  // Compute base path up to /metadata so breadcrumb links work regardless
  // of how deep the current route is (list, edit, history, …).
  const { pathname } = useLocation();
  const metadataBase = React.useMemo(() => {
    if (host) return host.basePath;
    const idx = pathname.indexOf('/metadata');
    return idx >= 0 ? pathname.slice(0, idx + '/metadata'.length) : '/metadata';
  }, [host, pathname]);
  // objectui#7611 — an editor opened from the Setup catalog returns to the
  // Setup catalog, not to the package-scoped Studio list of the same type.
  const [search] = useSearchParams();
  const scopeSuffix = environmentScopeSuffix(search);
  // objectstack#37520 (N3) — the hairline before the assistant separates it
  // from the row's own stats and actions; a row with neither draws none, as
  // the item header and the directory header already do (`StudioTitleRowEnd`
  // still draws it before Save, which always counts as an action).
  const rowHasOwnControls = (stats?.length ?? 0) > 0 || !!actions;

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Header */}
      {itemName ? (
        // Compact single-line header for detail pages. The big hero title
        // adds nothing once you've drilled into a specific item — the
        // breadcrumb already names the type and the item, and meta badges
        // sit inline to free a full row of vertical chrome.
        //
        // objectui#12306 — the row WRAPS when its content does not fit. It
        // used to be a no-wrap row whose `shrink-0` chip, stat and action
        // groups squeezed the `min-w-0` breadcrumb, whose own `shrink-0`
        // links then painted underneath the chips (at an 820px window the
        // breadcrumb box was 0px wide). Now everything after the breadcrumb
        // travels as ONE cluster: `flex-auto` keeps its basis at its content
        // width, so when it cannot sit beside the breadcrumb it moves to the
        // next line as a whole and the breadcrumb keeps a line to itself,
        // truncating the item name only when that line is narrower than it.
        // `flex-1` would zero the basis and bring the squeeze back.
        <div className="px-6 py-2.5 border-b bg-background flex flex-wrap items-center gap-x-3 gap-y-1.5 min-h-[44px]">
          <nav className="flex items-center gap-1.5 text-xs text-muted-foreground min-w-0">
            {embedded ? (
              <span className="shrink-0">{label}</span>
            ) : (
              <>
                <Link to={metadataBase} className="hover:text-foreground shrink-0">
                  {t('engine.breadcrumb.allTypes', locale)}
                </Link>
                <ChevronRight className="h-3 w-3 shrink-0" />
                <Link
                  to={`${metadataBase}/${encodeURIComponent(type)}${scopeSuffix}`}
                  className="hover:text-foreground shrink-0"
                >
                  {label}
                </Link>
              </>
            )}
            <ChevronRight className="h-3 w-3 shrink-0" />
            <span
              className="text-foreground font-medium font-mono truncate"
              title={itemName}
            >
              {itemName}
            </span>
          </nav>
          <div
            className="flex flex-auto flex-wrap items-center gap-x-3 gap-y-1.5 min-w-0"
            data-testid="page-shell-header-meta"
          >
            <div className="flex items-center gap-1.5 shrink-0">
              {entry?.domain && (
                <Badge
                  variant="outline"
                  className="text-[10px] uppercase tracking-wider h-5 px-1.5"
                >
                  {translateMetadataDomain(entry.domain, locale)}
                </Badge>
              )}
              <WritabilityBadge entry={entry} readOnly={readOnly} locale={locale} compact />
            </div>
            {subtitle && (
              <div className="text-xs text-muted-foreground truncate">{subtitle}</div>
            )}
            {/* `ml-auto` keeps stats and actions right-aligned on whichever
                line they land on; they wrap among themselves only when even
                a line of their own is too narrow. */}
            <div className="ml-auto flex flex-wrap items-center justify-end gap-2 min-w-0">
              {stats?.map((s, i) => (
                <div
                  key={i}
                  className="flex items-baseline gap-1 px-2 py-0.5 rounded border bg-muted/30"
                >
                  <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
                    {s.label}
                  </span>
                  <span className="text-xs font-semibold tabular-nums">{s.value}</span>
                </div>
              ))}
              {actions}
              {/* objectstack#37455 — under Studio, the page's Save and the AI
                  assistant end the title row (nothing elsewhere, nor embedded
                  in another page). */}
              {!embedded && <StudioTitleRowEnd divider={rowHasOwnControls} />}
            </div>
          </div>
        </div>
      ) : (
        // List / index pages: keep the full hero. The type label IS the
        // page identity here so we earn the vertical space.
        <div className="px-6 pt-5 pb-4 border-b bg-background">
          {/* Breadcrumb */}
          {!embedded && (
            <nav className="flex items-center gap-1.5 text-xs text-muted-foreground mb-2">
              <Link to={metadataBase} className="hover:text-foreground">
                {t('engine.breadcrumb.allTypes', locale)}
              </Link>
              <ChevronRight className="h-3 w-3" />
              <span className="text-foreground font-medium">{label}</span>
            </nav>
          )}

          {/* Title row */}
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl font-semibold truncate">{label}</h1>
                <code className="text-xs font-mono text-muted-foreground">
                  {type}
                </code>
                {entry?.domain && (
                  <Badge variant="outline" className="text-[10px] uppercase tracking-wider">
                    {translateMetadataDomain(entry.domain, locale)}
                  </Badge>
                )}
                <WritabilityBadge entry={entry} readOnly={readOnly} locale={locale} />
              </div>
              {subtitle && (
                <div className="text-sm text-muted-foreground mt-1">{subtitle}</div>
              )}
              {!subtitle && entry?.description && (
                <div className="text-sm text-muted-foreground mt-1 max-w-3xl">
                  {entry.description}
                </div>
              )}
            </div>
            <div className="flex items-center gap-2">
              {stats?.map((s, i) => (
                <div
                  key={i}
                  className="flex flex-col items-end px-3 py-1 rounded border bg-muted/30 min-w-[64px]"
                >
                  <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
                    {s.label}
                  </span>
                  <span className="text-sm font-semibold tabular-nums">{s.value}</span>
                </div>
              ))}
              {actions}
              {/* objectstack#37455 — under Studio, the page's Save and the AI assistant end the title row. */}
              {!embedded && <StudioTitleRowEnd divider={rowHasOwnControls} />}
            </div>
          </div>
        </div>
      )}

      {/* Body */}
      <div className="flex-1 overflow-auto">{children}</div>
    </div>
  );
}
