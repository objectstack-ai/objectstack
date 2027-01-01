// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * 概览 Overview — the open package's own page, the menu's first entry and where
 * opening a package lands (objectstack#37454, objectstack#37958; ADR-0084,
 * § 概览 Overview, amended 2026-11-26 and 2026-11-28). It is drawn in the frame
 * an item's page has, the item header and its tab row (`StudioItemHeader`), so
 * a package opens like anything else Studio opens.
 *
 *  - **The header**: the package's name; a chip that reads 系统自带 (read-only,
 *    with a lock) or 可写, from the server's writable verdict; a chip that reads
 *    使用中 or 已停用, from the row's `enabled`; the description; Export, a
 *    button of its own; and the ⋯ package menu (`StudioPackageMenu`), which
 *    holds what is left: edit info, duplicate, disable or enable, delete, and
 *    Manage in Setup (ADR-0084, amended 2026-12-13, question 1 re-ruled).
 *    After the menu disables or enables the package the page stays here and
 *    reads its row again, so the 使用中 / 已停用 chip shows the new state.
 *    On a deployment started from a code project, a package Studio created
 *    (`source: 'authored'`) also says, under the description, that it lives
 *    in this environment's database and leaves only through
 *    `os package export` (objectstack#41119, `PackageEnvironmentNote`). A
 *    syncable package says instead, on every deployment, that `os pull` and
 *    `os push` keep it in step with its files (objectstack#46783).
 *  - **信息 Info**: the business fields, read-only — name, description,
 *    source, version, the package's app — with the technical ones (id,
 *    namespace, type) folded away.
 *  - **待发布 Pending**: the changes panel that exists (`DraftChangesPanel`),
 *    drawn in place, with its Publish. The host hands it in, wired to the same
 *    publish the top bar's Publish runs, so a publish from here is that
 *    publish. Its count is the tab's badge.
 *  - **发布历史 Publish history**: the package's publishes, newest first, read
 *    from the commit list the build timeline reads (`fetchCommits`), and
 *    "Revert to last publish" with its confirmation. A list and that one
 *    revert, nothing more: an entry has no revert of its own here. The revert
 *    drops the package's unpublished drafts and touches nothing live, and a
 *    change saved live makes no entry in the list; the confirmation, the
 *    revert's answer and the list's note say so (objectstack#43589).
 *    Who published is named: a publish records its actor's user id, and the
 *    entry shows that user's name once the directory answers with one
 *    (`useHistoryActorNames`, the read an item's history names its actors
 *    with), the id kept on its title. An actor the directory has no row for,
 *    an AI principal among them, is shown as recorded.
 *
 * **What Export, the history and the revert act on.** A read-only package's
 * changes are held by its paired `<base>.custom` package (ADR-0146). Where the
 * open package has that pair, all three act on the pair, the package Pending
 * and Publish already act on: Export downloads the pair and says so ("Export
 * customizations of <name>"), the history lists the pair's publishes, and the
 * revert discards the pair's pending changes. With no pair they act on the
 * open package. The revert is greyed only where nothing can be published (a
 * read-only package with no pair) or nothing is pending. Until the surface
 * has read what the open package is, none of the three reads or runs: a base
 * is never read or exported in the moment before its pair is known.
 *
 * **What an exported file lacks** (objectstack#47741). The export answers what
 * the package holds and the file does not: a datasource's
 * connection details and code stay out of every export. The page lists each,
 * with the reason, in a card above the open tab. It is no error, and it stays
 * until it is closed, the next export starts or the person leaves this page.
 *
 * **Read-only, said to everyone** (objectstack#37687). Where nothing can be
 * published here, the Pending tab says why in words on the page, and the tab
 * carries the same sentence as its accessible description; the greyed revert
 * names its reason the same way. Neither is a tooltip alone.
 *
 * ⛔ There is no `package` metadata type: everything here is read through the
 * package REST surface, the listed row of `GET /api/v1/packages`
 * (`fetchListedPackageManifests`, the request the surface already shares).
 * Nothing is guessed: a row with no boolean `enabled` draws no 使用中 / 已停用
 * chip, and an unknown writable verdict draws no 系统自带 / 可写 chip.
 *
 * ⛔ Every request and dialog is the development face's own
 * (`metadata-admin/packageActions.tsx`); the revert's confirmation is the one
 * the ⋯ menu drew until objectstack#37958, moved here, never a second copy.
 *
 * The open tab is the address's (`?tab=pending`, `?tab=history`;
 * `studioPackageOverviewPath`), so the menu's badge can lead straight to
 * Pending.
 */

import * as React from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ChevronRight, Download, Loader2, Lock, Package, Undo2 } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  cn,
} from '@object-ui/components';
import { getDisplayTimeZone, subscribeDisplayTimeZone } from '@object-ui/core';
import { subscribeMetadataRefresh } from '../../assistant/assistantBus.js';
import { fetchCommits, isCommitStoreUnreachable, type CommitEntry } from '../../preview/commitHistory.js';
import { useHistoryActorNames } from '../item-tools/historyActors.js';
import { AppMark, type AppMarkApp } from '../../layout/AppMark.js';
import { navItemLabelText } from '../metadata-admin/previews/navItemLabel.js';
import { t, tFormat } from '../metadata-admin/i18n.js';
import { formatChangedAt } from '../metadata-admin/listChangedAt.js';
import { exportPackageFile, packageExportGapLines, revertPackage, type PackageExportGaps } from '../metadata-admin/packageActions.js';
import { StudioItemHeader, StudioTab } from './StudioItemHeader.js';
import { PackageEnvironmentNote } from '../../preview/savedToCustomization.js';
import { isCodeProjectRuntime } from '../../runtime-config.js';
import { STUDIO_KIND_CHIP } from './studio-tokens.js';
import { useCustomizeDoorWalled } from './customizeOverride.js';
import { fetchListedPackageManifests, type ListedPackageManifest } from './packages-io.js';
import { appHomePath, packageAppSegment, type StudioAppTarget } from './studioAppEdit.js';
import { RECORD_DETAIL_TAB_PARAM } from '../../urlParams.js';
import { STUDIO_OVERVIEW_TABS, studioOverviewTab, type StudioOverviewTab } from './studioOverviewAddress.js';

/** The served `source` values the Packages page names (`engine.packages.source.*`). */
const NAMED_SOURCES = new Set(['code', 'marketplace', 'authored']);

export interface StudioPackageOverviewPageProps {
  packageId: string;
  /** The package's display name as the surface holds it (renamed in place after Edit package info). */
  packageName: string;
  /** The server's writable verdict; `null` / `undefined` while unknown draws no 系统自带 / 可写 chip. */
  writable: boolean | null | undefined;
  /**
   * The open package's paired `<base>.custom` package, or `null` where it has
   * none. Export, the publish history and the revert act on it where it is
   * there, as Pending and Publish do.
   */
  pairId: string | null;
  /** True where nothing can be published here: a read-only package with no pair. */
  publishReadOnly: boolean;
  /** Whether the person may run the package's actions (`manage_metadata`): Export and the revert are drawn only then. */
  canManage: boolean;
  /** The package's published apps (the Info tab's 打开应用 row opens the first). */
  apps: readonly StudioAppTarget[];
  /** The package's app, for the header's logo; `null` draws the package glyph. */
  app: AppMarkApp | null;
  /**
   * The pending drafts of what Pending and Publish act on (the pair's where
   * there is one), as the top bar counts them; `null` while unknown.
   */
  pendingCount: number | null;
  locale: string;
  /** The ⋯ package menu, or `null` where the person may not use it. */
  menu: React.ReactNode;
  /** The Pending tab's body: the changes panel, in place. Rendered only while that tab is open. */
  pending: React.ReactNode;
  /** Changes whenever the package may have changed (a publish, a revert, a rename): the row and the history are read again. */
  refreshKey: unknown;
  /** A revert changed what the package holds: the host re-reads it. */
  onChanged: () => void;
  /** The surface's unsaved-work veto: return false to stay. */
  beforeNavigate: () => boolean;
  navigate: (path: string) => void;
}

/** The announcement a changed package list makes (`packages-io.ts` forgets its held reads on it). */
const PACKAGES_CHANGED_EVENT = 'objectui:packages-changed';

type RowRead = { state: 'loading' } | { state: 'failed'; error: string } | { state: 'read'; row: ListedPackageManifest | null };

/**
 * The open package's listed row. Read on arrival, whenever `refreshKey`
 * changes, and again each time the package list is announced changed
 * (`objectui:packages-changed`): the ⋯ menu announces it after it disables or
 * enables the package, and the 使用中 / 已停用 chip is drawn from this row. A
 * row already read stays on screen during the re-read.
 */
function useListedRow(packageId: string, refreshKey: unknown): RowRead {
  const [read, setRead] = React.useState<RowRead>({ state: 'loading' });
  const [announced, setAnnounced] = React.useState(0);
  React.useEffect(() => {
    const bump = () => setAnnounced((n) => n + 1);
    window.addEventListener(PACKAGES_CHANGED_EVENT, bump);
    return () => window.removeEventListener(PACKAGES_CHANGED_EVENT, bump);
  }, []);
  React.useEffect(() => {
    let cancelled = false;
    fetchListedPackageManifests().then(
      (rows) => {
        if (!cancelled) setRead({ state: 'read', row: rows.get(packageId) ?? null });
      },
      (e: unknown) => {
        if (!cancelled) setRead({ state: 'failed', error: e instanceof Error ? e.message : String(e) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [packageId, refreshKey, announced]);
  return read;
}

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

type HistoryRead =
  | { state: 'loading' }
  | { state: 'failed'; error: string; unreachable: boolean }
  | { state: 'read'; commits: CommitEntry[] };

/**
 * The publishes of `target`, newest first as the server lists them. Read while
 * `enabled` (the history tab is open) and again whenever `refreshKey` changes;
 * a list already read stays on screen during the re-read. A failed read is
 * read again on the pulse the connection notice's Retry sends.
 */
function usePublishHistory(target: string, refreshKey: unknown, enabled: boolean): HistoryRead {
  const [read, setRead] = React.useState<{ target: string; read: HistoryRead } | null>(null);
  const [again, setAgain] = React.useState(0);
  const failed = enabled && read?.read.state === 'failed';
  React.useEffect(() => (failed ? subscribeMetadataRefresh(() => setAgain((n) => n + 1)) : undefined), [failed]);
  React.useEffect(() => {
    if (!enabled) return;
    const gone = new AbortController();
    fetchCommits(target, gone.signal).then(
      (commits) => {
        if (!gone.signal.aborted) setRead({ target, read: { state: 'read', commits } });
      },
      (e: unknown) => {
        if (gone.signal.aborted) return;
        const error = e instanceof Error ? e.message : String(e);
        setRead({ target, read: { state: 'failed', error, unreachable: isCommitStoreUnreachable(e) } });
      },
    );
    return () => gone.abort();
  }, [target, refreshKey, enabled, again]);
  // Another package's answer is never shown as this one's.
  return read !== null && read.target === target ? read.read : { state: 'loading' };
}

type Busy = 'export' | 'revert' | null;

const failureText = (e: unknown, locale: string): string =>
  e instanceof Error && e.message ? e.message : t('engine.packages.detail.actionFailed', locale);

/** A labelled button of the page: the header's Export, the history's revert. */
const OVERVIEW_BUTTON =
  'inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border bg-background px-2.5 text-xs font-medium text-foreground hover:bg-muted ' +
  'disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50';

export function StudioPackageOverviewPage({
  packageId,
  packageName,
  writable,
  pairId,
  publishReadOnly,
  canManage,
  apps,
  app,
  pendingCount,
  locale,
  menu,
  pending,
  refreshKey,
  onChanged,
  beforeNavigate,
  navigate,
}: StudioPackageOverviewPageProps): React.ReactElement {
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = studioOverviewTab(searchParams.get(RECORD_DETAIL_TAB_PARAM));
  const openTab = (next: StudioOverviewTab) => {
    if (next === tab) return;
    setSearchParams(
      (prev) => {
        const query = new URLSearchParams(prev);
        if (next === 'info') query.delete(RECORD_DETAIL_TAB_PARAM);
        else query.set(RECORD_DETAIL_TAB_PARAM, next);
        return query;
      },
      { replace: true },
    );
  };

  const read = useListedRow(packageId, refreshKey);
  const row = read.state === 'read' ? read.row : null;
  const manifest = row?.manifest ?? {};
  const description = text(manifest.description);
  // objectstack#41119 — a package Studio created (served `source: 'authored'`)
  // on a deployment started from a code project: its header says the package
  // lives in this database only. A package from the project's source (`code`)
  // or the marketplace says nothing, and neither does any package on a hosted
  // environment. Read here too, not only inside the note, so a header with no
  // description draws no empty note line.
  const createdInStudio = row?.source === 'authored' && isCodeProjectRuntime();
  const synced = row?.syncedTypes !== undefined;
  const notSet = t('engine.studio.overview.notSet', locale);
  const readOnly = writable === false;
  const shownPending = typeof pendingCount === 'number' && pendingCount > 0 ? pendingCount : null;

  // objectstack#37958 (ADR-0084, amended 2026-11-28) — what Export, the publish
  // history and the revert act on: the package's pair where it has one, the
  // package Pending and Publish act on; else the open package.
  const actionTarget = pairId ?? packageId;
  // The package's writable verdict and its pair come from the surface's one
  // read of the package list. While the surface is still asking (`undefined`),
  // what the three act on is not known yet: nothing is read from, or run
  // against, a package that may turn out to be the base of a pair.
  const targetKnown = writable !== undefined;
  const history = usePublishHistory(actionTarget, refreshKey, tab === 'history' && targetKnown);
  // The distinct actors of the list as read; the directory is asked once for them.
  const historyActorIds = React.useMemo(
    () =>
      history.state === 'read'
        ? history.commits.map((c) => c.actor).filter((a): a is string => typeof a === 'string' && a !== '')
        : [],
    [history],
  );
  const historyActorNames = useHistoryActorNames(historyActorIds);
  const [busy, setBusy] = React.useState<Busy>(null);
  const [revertOpen, setRevertOpen] = React.useState(false);
  // objectstack#47741 — what the last exported file lacks, with the package it is a file of.
  const [lacks, setLacks] = React.useState<{ target: string; gaps: PackageExportGaps } | null>(null);
  const shownLacks = lacks !== null && lacks.target === actionTarget ? packageExportGapLines(lacks.gaps, locale) : null;
  // The card opens above what may be scrolled, and Export loses the focus while it runs: the card takes it.
  const lacksTitleRef = React.useRef<HTMLHeadingElement>(null);
  React.useEffect(() => {
    if (lacks !== null) lacksTitleRef.current?.focus();
  }, [lacks]);
  const ids = React.useId();
  // `formatChangedAt` reads the display zone, and the history may be on screen
  // before the workspace's has arrived (objectstack#43098).
  React.useSyncExternalStore(subscribeDisplayTimeZone, getDisplayTimeZone, getDisplayTimeZone);
  // objectstack#39472 — a read-only package Studio customizes (listed, not a
  // kernel package, the ensure door open to this caller) saves an edit as this
  // environment's customization: its reason says so, never "switch packages".
  // With no customization yet there is nothing to revert, which is what that
  // button then says.
  const walled = useCustomizeDoorWalled();
  const kernelScope = row?.manifest.scope === 'system' || row?.manifest.scope === 'cloud';
  const customizable = readOnly && row !== null && !kernelScope && !walled;
  const readOnlyReason = t(customizable ? 'engine.studio.pkg.customizableHint' : 'engine.studio.pkg.readonlyHint', locale);
  // Greyed where nothing can be published here, or nothing is pending. A count
  // the surface has not learned yet greys nothing: the server answers.
  const revertReason = publishReadOnly
    ? customizable
      ? t('engine.studio.packageMenu.noChanges', locale)
      : readOnlyReason
    : pendingCount === 0
      ? t('engine.studio.packageMenu.noChanges', locale)
      : null;
  const revertReasonId = `${ids}-revert-reason`;
  const pendingReasonId = `${ids}-pending-reason`;

  /** One action from start to answer: busy while it runs, a toast with its answer. */
  async function run(action: Exclude<Busy, null>, fn: () => Promise<string>) {
    setBusy(action);
    try {
      toast.success(await fn());
    } catch (e) {
      toast.error(failureText(e, locale));
    } finally {
      setBusy(null);
    }
  }

  const exportLabel =
    pairId !== null
      ? tFormat('engine.studio.overview.exportCustomizations', locale, { name: packageName })
      : t('engine.packages.detail.export', locale);
  const exportButton = canManage ? (
    <button
      type="button"
      data-testid="studio-overview-export"
      data-target={actionTarget}
      disabled={busy !== null || !targetKnown}
      title={exportLabel}
      onClick={() =>
        void run('export', async () => {
          setLacks(null);
          const gaps = await exportPackageFile(actionTarget);
          if (packageExportGapLines(gaps, locale).length === 0) return t('engine.packages.detail.exported', locale);
          setLacks({ target: actionTarget, gaps });
          return t('engine.packages.leftOut.exported', locale);
        })
      }
      className={OVERVIEW_BUTTON}
    >
      <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {/* On a narrow title row the label leaves the row and stays the button's name. */}
      <span className="sr-only @min-[560px]:not-sr-only">
        <span className="block max-w-[16rem] truncate @min-[900px]:max-w-[28rem]">{exportLabel}</span>
      </span>
    </button>
  ) : null;

  const chips = (
    <>
      {writable === true || writable === false ? (
        <span
          data-testid="studio-overview-chip-access"
          data-writable={String(writable)}
          title={readOnly ? readOnlyReason : undefined}
          className={cn(
            STUDIO_KIND_CHIP,
            'gap-1',
            !readOnly && 'bg-emerald-400/15 text-emerald-700 dark:text-emerald-300',
          )}
        >
          {readOnly && <Lock className="h-3 w-3" aria-hidden="true" />}
          {t(readOnly ? 'engine.studio.overview.chip.readOnly' : 'engine.studio.overview.chip.writable', locale)}
        </span>
      ) : null}
      {typeof row?.enabled === 'boolean' ? (
        <span
          data-testid="studio-overview-chip-state"
          data-enabled={String(row.enabled)}
          className={cn(STUDIO_KIND_CHIP, row.enabled && 'bg-emerald-400/15 text-emerald-700 dark:text-emerald-300')}
        >
          {t(row.enabled ? 'engine.studio.overview.chip.enabled' : 'engine.studio.overview.chip.disabled', locale)}
        </span>
      ) : null}
    </>
  );

  const tabLabel = (id: StudioOverviewTab) =>
    t(
      id === 'info'
        ? 'engine.studio.overview.tab.info'
        : id === 'pending'
          ? 'engine.studio.overview.tab.pending'
          : 'engine.studio.overview.tab.history',
      locale,
    );
  const tabs = STUDIO_OVERVIEW_TABS.map((id) => (
    <StudioTab
      key={id}
      active={tab === id}
      onClick={() => openTab(id)}
      data-testid={`studio-overview-tab-${id}`}
      // objectstack#37687 — why nothing can be published here, said with the tab.
      aria-describedby={id === 'pending' && publishReadOnly ? pendingReasonId : undefined}
    >
      {tabLabel(id)}
      {id === 'pending' && shownPending !== null && (
        <span
          data-testid="studio-overview-tab-pending-count"
          title={tFormat('engine.studio.menu.overviewPending', locale, { count: shownPending })}
          className="tabular-nums text-muted-foreground"
        >
          {shownPending}
        </span>
      )}
    </StudioTab>
  ));

  const [firstApp] = apps;
  const sourceName =
    row?.source && NAMED_SOURCES.has(row.source) ? t(`engine.packages.source.${row.source}`, locale) : (row?.source ?? null);
  const sourceText =
    sourceName === null
      ? null
      : readOnly
        ? tFormat('engine.studio.overview.readOnlySource', locale, { source: sourceName })
        : sourceName;

  const fieldRow = (id: string, label: string, value: React.ReactNode) => (
    <div key={id} data-testid={`studio-overview-field-${id}`} className="grid grid-cols-[8rem_minmax(0,1fr)] gap-4 border-t py-2.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn('min-w-0 break-words', value === notSet && 'text-muted-foreground')}>{value}</dd>
    </div>
  );

  const info = (
    <section
      data-testid="studio-overview-info"
      aria-labelledby={`${packageId}-overview-basics`}
      className="max-w-3xl rounded-lg border bg-card px-5 py-4"
    >
      <h2 id={`${packageId}-overview-basics`} className="pb-2 text-sm font-semibold">
        {t('engine.studio.overview.basics', locale)}
      </h2>
      {read.state === 'loading' ? (
        <p role="status" className="flex items-center gap-2 border-t py-3 text-sm text-muted-foreground" data-testid="studio-overview-loading">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span className="sr-only">{t('engine.studio.overview.loading', locale)}</span>
        </p>
      ) : read.state === 'failed' ? (
        <p role="alert" className="border-t py-3 text-sm text-destructive" data-testid="studio-overview-load-failed">
          {tFormat('engine.studio.overview.loadFailed', locale, { error: read.error })}
        </p>
      ) : (
        <>
          <dl>
            {fieldRow('name', t('engine.studio.overview.field.name', locale), packageName)}
            {fieldRow('description', t('engine.studio.overview.field.description', locale), description ?? notSet)}
            {fieldRow('source', t('engine.studio.overview.field.source', locale), sourceText ?? notSet)}
            {fieldRow('version', t('engine.studio.overview.field.version', locale), text(manifest.version) ?? notSet)}
            {firstApp &&
              fieldRow(
                'app',
                t('engine.studio.overview.field.app', locale),
                <button
                  type="button"
                  data-testid="studio-overview-open-app"
                  onClick={() => {
                    if (!beforeNavigate()) return;
                    navigate(appHomePath(packageAppSegment(packageId, apps, firstApp)));
                  }}
                  className="text-start underline underline-offset-2 hover:text-foreground/80"
                >
                  {navItemLabelText(firstApp.label, locale) || firstApp.name}
                </button>,
              )}
          </dl>
          {/* The technical fields, folded away (ADR-0084, amended 2026-11-26: 「是不是技术元素太重」). */}
          <details data-testid="studio-overview-technical" className="group border-t pt-2.5">
            <summary className="flex cursor-pointer list-none items-center gap-1 text-sm text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
              <ChevronRight className="h-3.5 w-3.5 transition-transform group-open:rotate-90" aria-hidden="true" />
              {t('engine.studio.overview.technical', locale)}
            </summary>
            <dl className="mt-1.5">
              {fieldRow('id', t('engine.studio.overview.field.id', locale), <span className="font-mono text-xs">{packageId}</span>)}
              {fieldRow('namespace', t('engine.studio.overview.field.namespace', locale), text(manifest.namespace) ?? notSet)}
              {fieldRow('type', t('engine.studio.overview.field.type', locale), text(manifest.type) ?? notSet)}
            </dl>
          </details>
        </>
      )}
    </section>
  );

  const lacksTitleId = `${ids}-lacks-title`;
  const lacksCard = shownLacks && (
    <div className="px-6 pt-5">
      <section
        data-testid="studio-overview-export-lacks"
        aria-labelledby={lacksTitleId}
        className="max-w-3xl rounded-lg border bg-card px-5 py-4"
      >
        <div className="flex items-start gap-4 pb-3">
          <div className="min-w-0 flex-1">
            <h2 id={lacksTitleId} ref={lacksTitleRef} tabIndex={-1} className="text-sm font-semibold outline-none">
              {t('engine.packages.leftOut.title', locale)}
            </h2>
            <p className="mt-0.5 text-sm text-muted-foreground">{t('engine.packages.leftOut.intro', locale)}</p>
          </div>
          <button type="button" data-testid="studio-overview-export-lacks-close" onClick={() => setLacks(null)} className={OVERVIEW_BUTTON}>
            {t('engine.close', locale)}
          </button>
        </div>
        <ul>
          {shownLacks.map(({ what, names, why }, index) => (
            <li key={index} data-testid="studio-overview-export-lacks-entry" className="border-t py-2.5 text-sm">
              <p className="break-words">
                <span className="font-medium">{what}</span>
                {names && <span className="ms-2">{names}</span>}
              </p>
              <p className="mt-0.5 break-words text-muted-foreground">{why}</p>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );

  const historyTitleId = `${ids}-history-title`;
  const historyBody = (
    <section
      data-testid="studio-overview-history"
      data-target={actionTarget}
      aria-labelledby={historyTitleId}
      className="max-w-3xl rounded-lg border bg-card px-5 py-4"
    >
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2 pb-3">
        <div className="min-w-0 flex-1 basis-64">
          <h2 id={historyTitleId} className="text-sm font-semibold">
            {t('engine.studio.overview.tab.history', locale)}
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground" data-testid="studio-overview-history-note">
            {pairId !== null
              ? tFormat('engine.studio.overview.history.noteCustomizations', locale, { name: packageName })
              : t('engine.studio.overview.history.note', locale)}
          </p>
        </div>
        {canManage && (
          <div className="flex min-w-0 flex-col items-end gap-1">
            {/* `aria-disabled`, never `disabled`: the greyed button keeps its
                place in the tab order, so its reason is reached and read. */}
            <button
              type="button"
              data-testid="studio-overview-revert"
              data-target={actionTarget}
              aria-disabled={revertReason !== null || busy !== null || !targetKnown ? true : undefined}
              aria-describedby={revertReason !== null ? revertReasonId : undefined}
              onClick={() => {
                if (revertReason === null && busy === null && targetKnown) setRevertOpen(true);
              }}
              className={OVERVIEW_BUTTON}
            >
              <Undo2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {t('engine.studio.packageMenu.revert', locale)}
            </button>
            {revertReason !== null && (
              <p id={revertReasonId} data-testid="studio-overview-revert-reason" className="max-w-xs text-end text-xs text-muted-foreground">
                {revertReason}
              </p>
            )}
          </div>
        )}
      </div>
      {history.state === 'loading' ? (
        <p role="status" className="flex items-center gap-2 border-t py-3 text-sm text-muted-foreground" data-testid="studio-overview-history-loading">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span className="sr-only">{t('engine.studio.overview.history.loading', locale)}</span>
        </p>
      ) : history.state === 'failed' ? (
        <p role="alert" className="border-t py-3 text-sm text-destructive" data-testid="studio-overview-history-failed">
          {history.unreachable
            ? t('engine.studio.overview.history.unreachable', locale)
            : tFormat('engine.studio.overview.history.loadFailed', locale, { error: history.error })}
        </p>
      ) : history.commits.length === 0 ? (
        <p className="border-t py-3 text-sm text-muted-foreground" data-testid="studio-overview-history-empty">
          {t('engine.studio.overview.history.empty', locale)}
        </p>
      ) : (
        <ol data-testid="studio-overview-history-list">
          {history.commits.map((commit) => {
            const when = formatChangedAt(commit.createdAt, locale);
            const who = commit.actor ? historyActorNames.get(commit.actor) : undefined;
            return (
              <li
                key={commit.id}
                data-testid="studio-overview-history-entry"
                data-operation={commit.operation}
                className="border-t py-2.5 text-sm"
              >
                <p className="flex min-w-0 items-baseline gap-2">
                  <span className="shrink-0 font-medium">
                    {t(
                      commit.operation === 'revert'
                        ? 'engine.studio.overview.history.undone'
                        : 'engine.studio.overview.history.published',
                      locale,
                    )}
                  </span>
                  {commit.message && (
                    <span className="min-w-0 truncate text-muted-foreground" title={commit.message}>
                      {commit.message}
                    </span>
                  )}
                </p>
                <p className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                  {when !== null && <time dateTime={commit.createdAt}>{when}</time>}
                  <span>
                    {tFormat(
                      commit.itemCount === 1
                        ? 'engine.studio.overview.history.itemsOne'
                        : 'engine.studio.overview.history.items',
                      locale,
                      { count: commit.itemCount },
                    )}
                  </span>
                  {commit.actor && (
                    <span
                      data-testid="studio-overview-history-actor"
                      title={who?.kind === 'resolved' ? commit.actor : undefined}
                    >
                      {who?.kind === 'resolved' ? who.name : commit.actor}
                    </span>
                  )}
                </p>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );

  // objectstack#37687 — why nothing can be published here. One element holds
  // the sentence the Pending tab is described by: the visible line of the
  // Pending tab while it is open, else a hidden one.
  const pendingReason =
    publishReadOnly && tab === 'pending' ? (
      <p
        id={pendingReasonId}
        data-testid="studio-overview-pending-readonly"
        className="flex max-w-3xl items-start gap-1.5 px-4 pb-3 text-sm text-muted-foreground"
      >
        <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{readOnlyReason}</span>
      </p>
    ) : null;

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="studio-package-overview" data-tab={tab}>
      <StudioItemHeader
        testId="studio-package-overview-header"
        leading={app ? <AppMark app={app} size="md" /> : undefined}
        icon={app ? undefined : Package}
        title={packageName}
        titleProps={{ 'data-testid': 'studio-overview-title' }}
        chips={chips}
        note={
          description || createdInStudio || synced ? (
            <>
              {description ? <span data-testid="studio-overview-description">{description}</span> : null}
              {/* objectstack#41119 — a package created in Studio, on a
                  code-project deployment, lives in this database only. */}
              {synced ? (
                // objectstack#46783 — a synced package has files in a project.
                <span data-testid="studio-overview-synced-note" className="block whitespace-normal">
                  {tFormat('engine.studio.synced.note', locale, { id: packageId })}
                </span>
              ) : createdInStudio ? (
                // `whitespace-normal`: the header's note line truncates to one
                // line, and this sentence must be read whole on a phone too.
                <PackageEnvironmentNote testId="studio-overview-environment-note" className="block whitespace-normal" />
              ) : null}
            </>
          ) : undefined
        }
        actions={
          exportButton || menu ? (
            <>
              {exportButton}
              {menu}
            </>
          ) : undefined
        }
        tabs={tabs}
      />
      {publishReadOnly && tab !== 'pending' && (
        <span id={pendingReasonId} hidden>
          {readOnlyReason}
        </span>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {lacksCard}
        {tab === 'info' ? (
          <div className="px-6 py-5">{info}</div>
        ) : tab === 'history' ? (
          <div className="px-6 py-5">{historyBody}</div>
        ) : (
          <div className="flex min-h-full flex-col py-4" data-testid="studio-overview-pending">
            <p className="max-w-3xl px-4 pb-3 text-sm text-foreground" data-testid="studio-overview-pending-note">
              {t('engine.studio.overview.pendingNote', locale)}
            </p>
            {pendingReason}
            {pending}
          </div>
        )}
      </div>

      <AlertDialog open={revertOpen} onOpenChange={setRevertOpen}>
        <AlertDialogContent data-testid="studio-overview-revert-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{tFormat('engine.studio.packageMenu.revertTitle', locale, { name: packageName })}</AlertDialogTitle>
            <AlertDialogDescription>
              {shownPending === null
                ? t('engine.studio.packageMenu.revertDescriptionUncounted', locale)
                : tFormat(
                    shownPending === 1
                      ? 'engine.studio.packageMenu.revertDescriptionOne'
                      : 'engine.studio.packageMenu.revertDescription',
                    locale,
                    { count: shownPending },
                  )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="studio-overview-revert-cancel">{t('engine.cancel', locale)}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              data-testid="studio-overview-revert-confirm"
              onClick={() =>
                void run('revert', async () => {
                  await revertPackage(actionTarget);
                  onChanged();
                  return t('engine.packages.detail.reverted', locale);
                })
              }
            >
              {t('engine.packages.detail.revert', locale)}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
