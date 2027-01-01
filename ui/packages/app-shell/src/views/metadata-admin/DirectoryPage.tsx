// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * MetadataDirectoryPage — registry-driven landing page (Phase 3c).
 *
 * Replaces the Phase 3b placeholder. Improvements:
 *   • Search across type id + label + description.
 *   • Domain filter chips with counts.
 *   • "Writable only" toggle for admins triaging permissions work.
 *   • Tiles show: label, machine name, item count (lazy fetched per
 *     type when in view), badges (writable / overlay), description.
 *
 * Item counts are lazy — we only fetch when the user lands on a
 * domain that has it. For MVP we just show "—" until the user clicks
 * into a type. Pre-fetching all 27 counts on page load is wasteful.
 *
 * ## 全部类型 All types (ADR-0084, amended 2026-11-25; objectstack#37360)
 *
 * Under Studio's area on a package this page is what the 高级 fold's last row
 * opens. It lists the types the package holds — the one rule it shares with
 * the menu (`scopeDirectoryEntries`), drawn as before — and, after them in
 * each group, every other type of the menu's six groups, each marked as one
 * the package holds none of yet, with the state word that says what can be
 * done there. A tile opens the type's list, whose New makes the first item.
 * The types that cannot be made in Studio are listed too, read-only, so a
 * builder learns they exist and come from code; "Hide read-only" drops them.
 * The cross-package leg and Setup list as before.
 *
 * ## A page of its own host (objectstack#39046)
 *
 * A host that mounts this directory as one of its own pages names it and draws
 * it for its readers through {@link MetadataDirectoryPageProps}: Setup's
 * Positions and permissions page is titled as its navigation entry and drawn
 * on its administrator's face (ADR-0146 D1: Setup is the administrator's
 * surface; the directory is the one catalog it holds): each tile names its type
 * by its label alone, and the metadata browser's own instruments — the machine
 * names, the lock counts, the per-type state chips with the lead sentence that
 * explains them, and Quick Find — are not drawn. Studio passes none, and the
 * page is drawn as it always was.
 */

import * as React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Search, Database, Layers, Workflow, Sparkles, Settings, ShieldCheck, Box, AlertTriangle, Lock } from 'lucide-react';
import { Input } from '@object-ui/components';
import { Button } from '@object-ui/components';
import { Badge } from '@object-ui/components';
import { Kbd } from '@object-ui/components';
import { Empty, EmptyTitle, EmptyDescription } from '@object-ui/components';
import {
  useMetadataClient,
  useMetadataTypes,
  type RichMetadataTypeEntry,
} from './useMetadata.js';
import { MetadataQuickFind } from './QuickFind.js';
import {
  translateMetadataType,
  translateMetadataDomain,
  t,
  tFormat,
  useMetadataLocale,
} from './i18n.js';
import { useProjectPackages } from './package-scope.js';
import { diagnosticsHeaderTone, type DiagnosticsHeaderTone } from './diagnostics-tone.js';
import { setupDatasourcesPath, useMetadataAreaHost } from './metadataAreaHost.js';
import { HIDDEN_DIRECTORY_TYPES, scopeDirectoryEntries } from './directoryScope.js';
import { useAiServiceState, withoutAiServiceTypes } from '../../hooks/useAiService.js';
import { WritabilityBadge, typeStateWord } from './PageShell.js';
import { ENVIRONMENT_SCOPE_QUERY } from './catalog-scope.js';
import { usePackageCustomizations } from '../studio-design/CustomizationMark.js';
import { customizationCountsByType, customizationTotal } from '../studio-design/customizationMarks.js';
import { STUDIO_MENU_GROUPS } from '../studio-design/studioMenuModel.js';
import { isStudioSetupWrittenType } from '../studio-design/studioMenuData.js';
import { usePackageDiagnostics } from '../studio-design/packageDiagnostics.js';
import { StudioTitleRowEnd } from '../studio-design/studioTitleRow.js';

/**
 * objectstack#37360 — on a package under Studio's area, the types this page
 * lists besides the ones the package holds: every other served type of the
 * menu's six groups, in served order. Empty in any other scope.
 */
export function directoryNotHeldEntries<T extends { type: string; domain?: string }>(
  entries: readonly T[],
  held: readonly T[],
  onPackage: boolean,
): T[] {
  if (!onPackage) return [];
  const heldTypes = new Set(held.map((e) => e.type));
  const groups: ReadonlySet<string> = new Set(STUDIO_MENU_GROUPS);
  return entries.filter(
    (e) => !heldTypes.has(e.type) && !HIDDEN_DIRECTORY_TYPES.has(e.type) && groups.has(e.domain ?? ''),
  );
}

/**
 * The "View all issues" link's look per sweep tone (objectui#12768). The
 * count comes from a `warning`-severity sweep, so it includes warnings-only
 * entries; the tone is the Diagnostics header's rule over the same entries,
 * and the warning colours are the ones that header paints, so the link and
 * the page it opens agree. The error look is the link's long-standing one.
 */
const DIAGNOSTICS_LINK_TONE_CLASS: Record<DiagnosticsHeaderTone, string> = {
  error: 'border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive',
  warning:
    'border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 hover:text-amber-700 dark:hover:text-amber-300',
  clean: '',
};

const DOMAIN_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  data: Database,
  ui: Layers,
  automation: Workflow,
  ai: Sparkles,
  system: Settings,
  platform: Settings,
  identity: ShieldCheck,
  security: ShieldCheck,
};

const DOMAIN_ORDER = [
  'data',
  'ui',
  'automation',
  'ai',
  'identity',
  'security',
  'system',
  'platform',
  'other',
];

/** What a host that mounts the directory as one of its own pages says about it (objectstack#39046). */
export interface MetadataDirectoryPageProps {
  /** The heading, in place of the type directory's own (`engine.directory.title`). */
  title?: string;
  /**
   * Setup's administrator face: tiles name each type by its label alone, with
   * no machine name, lock count or state chip, and the page draws neither the
   * lead sentence that explains those chips nor Quick Find (its hint and its
   * palette).
   */
  setupFace?: boolean;
}

export function MetadataDirectoryPage({ title, setupFace = false }: MetadataDirectoryPageProps = {}) {
  const client = useMetadataClient();
  const { loading, error, entries: servedEntries } = useMetadataTypes(client);
  // objectstack#42404 — the AI-service types are not listed where the deployment serves no AI.
  const aiServiceAbsent = useAiServiceState().absent;
  const entries = withoutAiServiceTypes(servedEntries, aiServiceAbsent);
  const locale = useMetadataLocale();

  const [query, setQuery] = React.useState('');
  const [domainFilter, setDomainFilter] = React.useState<string>('all');
  const [hideReadOnly, setHideReadOnly] = React.useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  // objectstack ADR-0146 D1 (#28561) — under Studio's "All metadata" area the
  // package is the area's, not one this page picks and repairs; the
  // cross-package leg (`packageId: null`) lists the environment catalog.
  const host = useMetadataAreaHost();

  // Outside the area this page is scoped to a single *project* package at a
  // time (the sidebar `active_package` selector owns the scope via
  // `?package=`): anything not tagged `system`/`cloud` (a missing scope counts
  // as project). System metadata therefore never appears on the directory
  // landing. objectstack#43259 — the area supplies the package, so nothing is
  // read there and this stays `null`.
  const projectPackages = useProjectPackages(!host);

  // Resolve the active package from the URL, validated against the project
  // package set. `null` while packages are still loading (fail closed).
  const urlPackage = searchParams.get('package');
  const activePackage = React.useMemo(() => {
    if (host) return host.packageId;
    if (!projectPackages) return null;
    if (urlPackage && projectPackages.some((p) => p.id === urlPackage)) return urlPackage;
    return projectPackages[0]?.id ?? null;
  }, [host, projectPackages, urlPackage]);

  // Repair `?package=` so the sidebar selector and deep-links agree on the
  // active scope. Runs once packages resolve and the URL holds no valid
  // project package.
  React.useEffect(() => {
    // The area's package is its route's: nothing to repair.
    if (host) return;
    if (!projectPackages || projectPackages.length === 0) return;
    if (urlPackage && projectPackages.some((p) => p.id === urlPackage)) return;
    const next = new URLSearchParams(searchParams);
    next.set('package', projectPackages[0].id);
    setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectPackages, urlPackage]);

  // Scope the diagnostics sweep to the active project package so tile
  // counts (and locked/invalid badges) reflect *that package only* and
  // match what the scoped list pages show. `undefined` while packages are
  // still resolving keeps the page in its loading state below.
  const {
    byType: invalidByType,
    warnByType,
    summary: diagSummary,
    countsByType,
    lockedByType,
    packagesByType,
    loading: ownDiagLoading,
    error: ownDiagError,
    pairLoading,
    pairError,
  } = usePackageDiagnostics(client, 'warning', activePackage, !!host);
  // objectstack#47802 — under the area a tile counts the `.custom` pair's
  // additions, as the menu and the list do, so the tiles wait for both reads.
  const diagLoading = ownDiagLoading || pairLoading;
  const diagError = ownDiagError ?? pairError;
  const diagTone = diagnosticsHeaderTone(diagSummary.entries);

  // objectstack ADR-0146 D3 (#28568) — under the area, a base's directory
  // counts its customizations: each tile the type's, the header the base's
  // total, all from the server's customization read. Setup reads nothing.
  const customizations = usePackageCustomizations(host?.packageId ?? null);
  const customizedByType = React.useMemo(
    () => (customizations.status === 'read' ? customizationCountsByType(customizations.read) : null),
    [customizations],
  );

  // Base set: visible (non-hidden) metadata types contributed by the active
  // project package. Fail closed — show nothing until a concrete project
  // package is active, so system-only types never surface.
  // The area's cross-package leg lists the environment catalog, every package's.
  const scopedEntries = React.useMemo(
    () =>
      scopeDirectoryEntries(entries, {
        environment: !!host && host.packageId === null,
        packageId: activePackage,
        packagesByType,
      }),
    [host, entries, activePackage, packagesByType],
  );
  // objectstack#37360 — on a package under the area, every other type of the
  // six groups follows the held ones, each marked as held by none yet. A sweep
  // that failed said nothing of what the package holds: nothing is marked.
  const notHeldEntries = React.useMemo(
    () => directoryNotHeldEntries(entries, scopedEntries, !!host && host.packageId !== null && !diagError),
    [host, entries, scopedEntries, diagError],
  );
  const notHeldTypes = React.useMemo(() => new Set(notHeldEntries.map((e) => e.type)), [notHeldEntries]);
  const listedEntries = React.useMemo(() => [...scopedEntries, ...notHeldEntries], [scopedEntries, notHeldEntries]);

  // Counts per domain for the filter chip bar.
  const domainCounts = React.useMemo(() => {
    const c: Record<string, number> = { all: listedEntries.length };
    for (const e of listedEntries) {
      const d = e.domain ?? 'other';
      c[d] = (c[d] ?? 0) + 1;
    }
    return c;
  }, [listedEntries]);

  // objectstack#29705 — a tile's word answers "what can I do here" in the
  // package's context: a read-only package's overlay type can be customized,
  // never "writable". The filter hides the types that word marks read-only.
  const packageReadOnly = !!host?.readOnly;
  // objectstack#42003 — a Setup-written type (`STUDIO_SETUP_WRITTEN_TYPES`) is
  // read-only in Studio on any package: its list offers no New, so its tile
  // says so too.
  const tileReadOnly = (e: { type: string }) => packageReadOnly || isStudioSetupWrittenType(e.type);
  const actionableCount = listedEntries.filter((e) => typeStateWord(e, tileReadOnly(e)) !== 'readOnly').length;

  const filtered = listedEntries.filter((e) => {
    if (hideReadOnly && typeStateWord(e, tileReadOnly(e)) === 'readOnly') return false;
    if (domainFilter !== 'all' && (e.domain ?? 'other') !== domainFilter) return false;
    if (query) {
      const q = query.toLowerCase();
      const hit =
        e.type.toLowerCase().includes(q) ||
        (e.label ?? '').toLowerCase().includes(q) ||
        translateMetadataType(e.type, locale, e.label).toLowerCase().includes(q) ||
        (e.description ?? '').toLowerCase().includes(q);
      if (!hit) return false;
    }
    return true;
  });

  // Group filtered by domain for display.
  const grouped = React.useMemo(() => {
    const map: Record<string, RichMetadataTypeEntry[]> = {};
    for (const e of filtered) (map[e.domain ?? 'other'] ??= []).push(e);
    return Object.entries(map).sort(([a], [b]) => {
      const ai = DOMAIN_ORDER.indexOf(a);
      const bi = DOMAIN_ORDER.indexOf(b);
      return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
    });
  }, [filtered]);

  // The area never waits on the project packages: its package is given.
  if (loading || (!host && projectPackages === null) || ((host || activePackage) && diagLoading)) {
    return <div className="p-6 text-sm text-muted-foreground">{t('engine.directory.loading', locale)}</div>;
  }
  if (error) {
    return (
      <div className="p-6 text-sm text-destructive">{t('engine.directory.loadFailed', locale)}: {error}</div>
    );
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Header */}
      <div className="px-6 pt-5 pb-4 border-b bg-background">
        {/* objectstack#37455 — under Studio, the page's Save and the AI assistant end the title row. */}
        <div className="flex items-center gap-2">
          <h1 className="text-xl font-semibold">{title ?? t('engine.directory.title', locale)}</h1>
          <span className="ms-auto flex items-center gap-2">
            <StudioTitleRowEnd divider={false} />
          </span>
        </div>
        {!setupFace && (
          <p className="text-sm text-muted-foreground mt-1 max-w-3xl" data-testid="directory-description">
            {t('engine.directory.description', locale)}
          </p>
        )}
        {/* The package's one line (ADR-0146 D3; objectstack#37958, ADR-0084 amended
            2026-11-28): what is customized on the base and, where the served read
            counts any, what is switched off on it. Both numbers are the server's. */}
        {customizations.status === 'read' &&
          (customizationTotal(customizations.read) > 0 || customizations.read.counts.switchedOff > 0) && (
            <p className="text-sm text-muted-foreground mt-1" data-testid="directory-customizations-total">
              {customizations.read.counts.switchedOff > 0
                ? tFormat('engine.directory.customizations.totalSwitchedOff', locale, {
                    customized: customizationTotal(customizations.read),
                    switchedOff: customizations.read.counts.switchedOff,
                    baseName: customizations.baseName,
                  })
                : tFormat('engine.directory.customizations.total', locale, {
                    customized: customizationTotal(customizations.read),
                    baseName: customizations.baseName,
                  })}
            </p>
          )}
        {customizations.status === 'failed' && (
          <p className="text-xs text-muted-foreground mt-1" data-testid="directory-customizations-failed">
            {tFormat('engine.customizationMark.readFailed', locale, { message: customizations.message })}
          </p>
        )}

        {/* Filter row */}
        <div className="flex items-center gap-3 mt-4 flex-wrap">
          <div className="relative flex-1 min-w-[240px] max-w-lg">
            <Search className="absolute start-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              className="ps-8"
              placeholder={t('engine.directory.search', locale)}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <Button
            variant={hideReadOnly ? 'default' : 'outline'}
            size="sm"
            aria-pressed={hideReadOnly}
            onClick={() => setHideReadOnly((w) => !w)}
          >
            {t('engine.directory.hideReadOnly', locale)} ({actionableCount})
          </Button>
          {diagSummary.total > 0 && (
            <Button
              asChild
              variant="outline"
              size="sm"
              className={DIAGNOSTICS_LINK_TONE_CLASS[diagTone]}
            >
              <Link to="./_diagnostics" data-tone={diagTone}>
                {diagTone !== 'clean' && <AlertTriangle className="h-3.5 w-3.5 me-1" />}
                {tFormat('engine.directory.diagnosticsLink', locale, { count: diagSummary.total })}
              </Link>
            </Button>
          )}
          {!setupFace && (
            <div className="text-xs text-muted-foreground flex items-center gap-1.5" data-testid="directory-quick-find-hint">
              {t('engine.directory.quickFind', locale)} <Kbd>⌘</Kbd><Kbd>⇧</Kbd><Kbd>M</Kbd>
            </div>
          )}
        </div>

        {/* Domain chips */}
        <div className="flex items-center gap-1.5 mt-3 flex-wrap">
          <DomainChip
            domain="all"
            label={t('engine.directory.all', locale)}
            active={domainFilter === 'all'}
            count={domainCounts.all ?? 0}
            onClick={() => setDomainFilter('all')}
          />
          {DOMAIN_ORDER.filter((d) => domainCounts[d]).map((d) => (
            <DomainChip
              key={d}
              domain={d}
              label={translateMetadataDomain(d, locale)}
              active={domainFilter === d}
              count={domainCounts[d] ?? 0}
              onClick={() => setDomainFilter(d)}
            />
          ))}
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-auto p-6 space-y-6">
        {!host && projectPackages?.length === 0 && (
          <Empty>
            <EmptyTitle>{t('engine.list.noProjectPackages', locale)}</EmptyTitle>
            <EmptyDescription>{t('engine.list.noProjectPackagesHint', locale)}</EmptyDescription>
          </Empty>
        )}
        {(host || (projectPackages?.length ?? 0) > 0) && filtered.length === 0 && (
          <Empty>
            <EmptyTitle>{t('engine.directory.noMatches', locale)}</EmptyTitle>
            <EmptyDescription>
              {t('engine.directory.noMatchesHint', locale)}
            </EmptyDescription>
          </Empty>
        )}
        {grouped.map(([domain, group]) => {
          const Icon = DOMAIN_ICONS[domain] ?? Box;
          return (
            <section key={domain} className="space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <Icon className="h-3.5 w-3.5" />
                {translateMetadataDomain(domain, locale)} ({group.length})
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {group.map((e) => {
                  // Carry the active project package into the list-page
                  // deep-link so scope survives navigation.
                  const totalCount = countsByType[e.type] ?? 0;
                  return (
                    <TypeTile
                      key={e.type}
                      entry={e}
                      locale={locale}
                      invalidCount={invalidByType[e.type] ?? 0}
                      warnCount={warnByType[e.type] ?? 0}
                      lockedCount={lockedByType[e.type] ?? 0}
                      itemCount={totalCount}
                      notHeld={notHeldTypes.has(e.type)}
                      customizedCount={customizedByType?.[e.type]}
                      packageReadOnly={tileReadOnly(e)}
                      setupFace={setupFace}
                      packageFilter={activePackage ?? undefined}
                      environmentScope={!!host && host.packageId === null}
                      // ADR-0146 D1 — under the area, the datasource tile
                      // opens Setup's Datasources page, on the area's package.
                      href={host && e.type === 'datasource' ? setupDatasourcesPath(host.packageId) : undefined}
                    />
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      {/* Mount Cmd+Shift+M quickfind palette globally while this page
          is on screen. The palette itself is a Dialog so it can render
          anywhere in the tree. */}
      {!setupFace && <MetadataQuickFind />}
    </div>
  );
}

function DomainChip({
  domain,
  label,
  active,
  count,
  onClick,
}: {
  domain: string;
  label?: string;
  active: boolean;
  count: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        'px-2.5 py-1 rounded-full text-xs border transition-colors ' +
        (active
          ? 'bg-primary text-primary-foreground border-primary'
          : 'bg-background hover:bg-accent border-border text-muted-foreground')
      }
    >
      {label ?? domain} <span className="opacity-70 ms-0.5 [unicode-bidi:isolate]">({count})</span>
    </button>
  );
}

function TypeTile({
  entry,
  locale,
  invalidCount = 0,
  warnCount = 0,
  itemCount = 0,
  lockedCount = 0,
  packageFilter,
  environmentScope = false,
  href: hrefOverride,
  customizedCount,
  packageReadOnly = false,
  notHeld = false,
  setupFace = false,
}: {
  entry: RichMetadataTypeEntry;
  locale?: string;
  /** The area's package is read-only: the tile's word is the one its headers draw (objectstack#29705). */
  packageReadOnly?: boolean;
  invalidCount?: number;
  warnCount?: number;
  itemCount?: number;
  /** How many items of this type carry a lock (`_lock` ≠ `none`). */
  lockedCount?: number;
  /** When set, navigate into the list page pre-filtered to this package. */
  packageFilter?: string;
  /** Open the list in the environment scope (the Studio area's cross-package leg). */
  environmentScope?: boolean;
  /** Where the tile leads instead of the type's list (the Studio area's datasource tile). */
  href?: string;
  /** The type's served customization count (ADR-0146 D3); absent while unread, failed, or none. */
  customizedCount?: number;
  /** The package holds no item of this type yet (objectstack#37360): marked so, with no count. */
  notHeld?: boolean;
  /** Setup's administrator face (objectstack#39046): the label alone, with no machine name, lock count or state chip. */
  setupFace?: boolean;
}) {
  // Prefer the locale-table translation; fall back to server's `label` (typically English).
  const label = translateMetadataType(entry.type, locale, entry.label);
  const href = hrefOverride
    ?? (environmentScope
      ? `./${encodeURIComponent(entry.type)}?${ENVIRONMENT_SCOPE_QUERY}`
      : packageFilter
        ? `./${encodeURIComponent(entry.type)}?package=${encodeURIComponent(packageFilter)}`
        : `./${encodeURIComponent(entry.type)}`);
  return (
    <Link
      to={href}
      data-testid={`directory-tile-${entry.type}`}
      data-held={notHeld ? 'false' : undefined}
      className={
        'block p-4 border rounded-lg hover:bg-accent transition-colors ' +
        (notHeld ? 'border-dashed ' : '') +
        (invalidCount > 0
          ? 'border-destructive/40 hover:border-destructive'
          : 'hover:border-primary')
      }
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="font-medium truncate flex items-center gap-1.5">
            {invalidCount > 0 && (
              <span
                title={tFormat('engine.directory.invalidTooltip', locale ?? 'en', { count: invalidCount })}
                aria-label={tFormat('engine.directory.invalidTooltip', locale ?? 'en', { count: invalidCount })}
              >
                <AlertTriangle className="h-3.5 w-3.5 text-destructive shrink-0" />
              </span>
            )}
            {label}
          </div>
          {!setupFace && (
            <code className="text-xs text-muted-foreground font-mono">
              {entry.type}
            </code>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {notHeld ? (
            <Badge
              variant="outline"
              className="text-[10px] text-muted-foreground"
              title={t(
                typeStateWord(entry, packageReadOnly) === 'readOnly'
                  ? 'engine.directory.notHeldReadOnlyTitle'
                  : 'engine.directory.notHeldTitle',
                locale ?? 'en',
              )}
              data-testid={`directory-tile-not-held-${entry.type}`}
            >
              {t('engine.directory.notHeld', locale ?? 'en')}
            </Badge>
          ) : (
            <Badge
              variant="secondary"
              className="text-[10px] tabular-nums"
              title={tFormat('engine.directory.itemCountTooltip', locale ?? 'en', { count: itemCount })}
            >
              {itemCount}
            </Badge>
          )}
          {customizedCount !== undefined && customizedCount > 0 && (
            <Badge
              variant="outline"
              className="text-[10px] tabular-nums border-violet-500/40 text-violet-700 dark:text-violet-300 bg-violet-500/[0.06]"
              title={tFormat('engine.directory.customizations.tileTitle', locale ?? 'en', { customized: customizedCount })}
              data-testid={`directory-tile-customized-${entry.type}`}
            >
              {tFormat('engine.directory.customizations.tile', locale ?? 'en', { customized: customizedCount })}
            </Badge>
          )}
          {invalidCount > 0 && (
            <Badge
              variant="outline"
              className="text-[10px] border-destructive/40 text-destructive bg-destructive/[0.06]"
              title={tFormat('engine.directory.invalidTooltip', locale ?? 'en', { count: invalidCount })}
            >
              {invalidCount}
            </Badge>
          )}
          {warnCount > 0 && (
            <Badge
              variant="outline"
              className="text-[10px] border-amber-500/40 text-amber-700 dark:text-amber-300 bg-amber-500/[0.06]"
              title={tFormat('engine.directory.warnTooltip', locale ?? 'en', { count: warnCount })}
            >
              {warnCount}
            </Badge>
          )}
          {!setupFace && lockedCount > 0 && (
            <Badge
              variant="outline"
              className="text-[10px] border-amber-500/40 text-amber-700 dark:text-amber-300 bg-amber-500/[0.06] inline-flex items-center gap-0.5 px-1.5"
              title={tFormat('engine.directory.lockedTooltip', locale ?? 'en', { count: lockedCount })}
              aria-label={tFormat('engine.directory.lockedTooltip', locale ?? 'en', { count: lockedCount })}
            >
              <Lock className="h-2.5 w-2.5" />
              {lockedCount}
            </Badge>
          )}
          {!setupFace && <WritabilityBadge entry={entry} readOnly={packageReadOnly} locale={locale ?? 'en'} />}
        </div>
      </div>
      {entry.description && (
        <div className="text-xs text-muted-foreground mt-2 line-clamp-2">
          {entry.description}
        </div>
      )}
    </Link>
  );
}
