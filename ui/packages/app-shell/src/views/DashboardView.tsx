/**
 * Dashboard View Component
 * Renders a dashboard based on the dashboardName parameter.
 *
 * A viewer, designed in place under the shell's design mode for the people
 * who may design the dashboard's package (objectstack#36372, objectstack#39371):
 * while the mode is on, the dashboard on screen is drawn over its stored
 * document with Studio's own dashboard panels at the right
 * (`DashboardInPageEditor.tsx`), its change staged with the mode, whose bar is
 * the one Save/Cancel. Outside the mode the header's Edit enters it with this
 * dashboard selected. Deeper authoring (a new dashboard, chart drawing) stays
 * in Studio's Interfaces pillar, reached through the top bar's "Design in
 * Studio" icon.
 */

import { useState, useCallback, useEffect, useMemo, useRef, type ComponentProps } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { DashboardRenderer } from '@object-ui/plugin-dashboard';
import { DrillNavigationProvider, notifyDataChanged } from '@object-ui/react';
import { useRecordListDrillNavigation } from './useOpenRecordList.js';
import { toast } from 'sonner';
import { servedPackageId, type ActionDef, type ActionContext, type ActionResult } from '@object-ui/core';
import {
  Button,
  cn,
  Empty,
  EmptyTitle,
  EmptyDescription,
} from '@object-ui/components';
import { LayoutDashboard, Lock, RefreshCw } from 'lucide-react';
import { RememberedPageFallback } from '../components/RememberedPageFallback.js';
import { useDesignMode } from '../layout/designMode.js';
import { MetadataPanel, useMetadataInspector } from './MetadataInspector.js';
import { useActionModal } from '../hooks/useActionModal.js';
import { useMetaItemRefusal } from '../hooks/useMetaItemRefusal.js';
import { usePreviewDrafts } from '../preview/PreviewModeContext.js';
import { SkeletonDashboard } from '../skeletons/index.js';
import { PageHeader } from '../layout/PageHeader.js';
import { useMetadata } from '../providers/MetadataProvider.js';
import { useExpressionContext } from '../providers/ExpressionProvider.js';
import { resolveKeyedI18nLabel, preferLocal } from '../utils/index.js';
import { useAdapter } from '../providers/AdapterProvider.js';
import { useBundledItem } from '../providers/bundledReads.js';
import { readDashboardWidgetObjects } from '../console/appObjectScope.js';
import { useObjectTranslation, useSafeTranslate } from '@object-ui/i18n';
import { DeploymentNotice } from '../console/deployment-notice/DeploymentNotice.js';
import { useMetadataClient } from './metadata-admin/useMetadata.js';
import {
  DashboardEditActions,
  DashboardEditButton,
  DashboardEditingBadge,
  DashboardEditPanel,
  useDashboardInPageEdit,
} from './DashboardInPageEditor.js';
import { StudioReturnButton, useStudioReturnPath } from './StudioReturnButton.js';
import { useInSetupApp } from '../console/setupApp.js';
import { useCustomizeDoorWalled } from './studio-design/customizeOverride.js';
import { PAGE_HEADER_MARK, PackagedItemCustomizationMark, servedCustomizationOf } from './PackagedItemCustomizationMark.js';
import { ForgetRecentItem } from './ForgetRecentItem.js';
import { readDashboardEditArrival, withoutDashboardEditArrival } from '../layout/designModeArrival.js';

/**
 * One refresh of this dashboard's data: the `onRefresh` handed to
 * `DashboardRenderer` (objectui#11062).
 *
 * Without a handler, the renderer's `useDashboardAutoRefresh` arms no timer, so
 * a period an author set in Studio (`refreshIntervalSeconds`) did nothing in
 * the console. This handler owns no timer: the hook runs it once per authored
 * period, and the "Refresh All" button this view draws in its page header
 * runs it on demand, through the renderer's own refresh (objectui#12554).
 *
 * It declares a change on the data-invalidation bus and rebuilds nothing
 * (AGENTS.md #8's corollary: refresh data, don't rebuild UI). The widgets that
 * read data (`DatasetWidget`, `ObjectChart`, `ObjectMetricWidget`,
 * `ObjectDataTable`, `ObjectPivotTable`) and the filter bar's options re-read
 * in place when the bus reports a change they match, so they stay mounted.
 * Nothing here re-keys, remounts or re-derives the schema.
 * `DashboardView.autoRefresh-11062.test.tsx` counts the re-reads and checks the
 * widget's node survives them.
 *
 * A `DatasetWidget` subscribes on the base object its query's answer names.
 * Every dataset answer names it (`AnalyticsResult.object`,
 * objectstack-ai/objectstack#20644), with or without dimensions and rows, so a
 * dataset-bound KPI tile (no dimensions) re-reads on this handler and on a
 * declared write to that object. `DatasetWidget.kpiInvalidation-11095.test.tsx`
 * in `plugin-dashboard` pins the widget's half (objectui#11095); the
 * producer's half is pinned upstream by `service-analytics`'s
 * `dataset-answer-object.test.ts`.
 *
 * The scope is the bus's unknown-scope value, `'*'`, the same one `PageView`
 * uses after a page action. A timed re-read does not know what changed, and
 * this view cannot name the objects its widgets read without re-deriving the
 * renderer's widget dispatch: a dataset widget learns its base object only from
 * its query's answer. The cost is that any other mounted bus reader re-reads
 * once per period too.
 *
 * Module-level, so its identity is stable. The hook reads the handler through
 * a ref, so a new identity would not re-arm the interval anyway
 * (objectui#11004).
 */
function refreshDashboardData(): void {
  notifyDataChanged({ objectName: '*' });
}

/**
 * What `DashboardRenderer` hands a host that draws its refresh control
 * (`onRefreshStateChange`, objectui#12554): the indicator and the run its own
 * button would call, or `null` when there is nothing to draw. Read off the
 * prop, so this view and the renderer cannot drift apart.
 */
type DashboardRefreshState = Parameters<
  NonNullable<ComponentProps<typeof DashboardRenderer>['onRefreshStateChange']>
>[0];

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function DashboardView({ dataSource }: { dataSource?: any }) {
  const { dashboardName } = useParams<{ dashboardName: string }>();
  // Setup's own System Overview (`platform-objects`' `system_overview`).
  const isSystemOverview = useInSetupApp() && dashboardName === 'system_overview';
  const { showDebug } = useMetadataInspector();
  const adapter = useAdapter();
  const { t } = useObjectTranslation();
  // The refresh button's copy: the three pack keys the renderer's own button
  // reads, with the same English fallbacks, through the same `tt`.
  const tt = useSafeTranslate();
  const [isLoading, setIsLoading] = useState(true);
  // The renderer's refresh state, reported by the renderer itself: this view
  // draws the button, the renderer keeps the one timer (objectui#12554).
  const [refreshState, setRefreshState] = useState<DashboardRefreshState>(null);

  /**
   * Client-side modal transport for header `modal` actions — the SHARED
   * `useActionModal`, the same handler `RecordDetailView` and the console
   * runtimes install (objectui#4766).
   *
   * This view used to carry its own private handler, and with it a second
   * live copy of the `create_`/`new_`/`add_`/`edit_`/`update_` prefix
   * convention: `create_opportunity` was split into the object `opportunity`
   * in `create` mode, and any other string became `{ objectName: <target> }`.
   * Both limbs retire under the maintainer ruling on objectstack#6739
   * (2026-08-09) — a `type: 'modal'` action's string `target` names a PAGE,
   * and only a page. PR #4764 retired them in `useActionModal`; this copy was
   * off that path, so the ruling could not reach it.
   *
   * The convention's stated producer — "server-driven dashboard schemas" —
   * was enumerated before deleting it and does not exist: no dashboard in
   * either repo's corpus (objectstack `examples/app-{crm,showcase,todo}`,
   * `packages/apps/*`, objectui `apps/*` + `examples/*` including the 11
   * dashboards in `examples/schema-catalog`) authors a `header.actions[]`
   * entry at all, let alone a `<verb>_<object>` one.
   *
   * Delegating rather than re-implementing is the point: the contract now has
   * one implementation, so a dashboard header button, a record-header action
   * and a console list action resolve, refuse, and REPORT identically. The
   * refusal names the target and points at `type: 'form'` — which reaches a
   * dashboard header too (`actionType` is the full `ActionType` enum), and is
   * the validated way to open an object's form.
   */
  const { modalHandler, modalElement } = useActionModal(adapter);

  const scriptHandlers = useMemo<Record<string, (a: ActionDef, c: ActionContext) => Promise<ActionResult> | ActionResult>>(
    () => ({
      // objectui#4462 — this handler has always been a bare `window.print()`,
      // and the toast used to announce it as "Preparing PDF export…". No PDF
      // was ever produced: a dashboard prints as shown, and a printable
      // document is a page that declares `print` (objectstack#8346). That copy
      // was the single most literal instance of the "export to PDF"
      // misreading the issue reports, so it now names what actually happens. The action ID stays `export_dashboard_pdf` because
      // it is the identifier server-driven dashboard metadata declares —
      // renaming it is a spec-side change, not a copy fix.
      //
      // The page the dialog then prints is made usable by the shared
      // `@media print` sheet in `../styles.css`.
      export_dashboard_pdf: async () => {
        toast.info(t('dashboardActions.printDialogOpening'));
        try {
          window.print();
          return { success: true };
        } catch (err: any) {
          toast.error(t('dashboardActions.exportFailed', { message: err?.message || String(err) }));
          return { success: false, error: err?.message || String(err) };
        }
      },
      forecast_dashboard: async () => {
        toast.info(t('dashboardActions.forecastSoon'));
        return { success: true };
      },
    }),
    [t],
  );

  useEffect(() => {
    setIsLoading(true);
    queueMicrotask(() => setIsLoading(false));
  }, [dashboardName]);

  // ⛔ Neither `dashboards` nor `objects` is destructured: reading `dashboards`
  // loads the `/meta/dashboard` list, which the app bundle spares, and reading
  // `objects` loads the whole object registry, which this view needs only to
  // ask whether its widgets' objects are registered (objectstack#28784).
  const metadata = useMetadata();
  const { getTypeStatus, readObjectScope } = metadata;
  // ADR-0048 Phase 2 — prefer the dashboard owned by the current app's package.
  const { app: activeApp } = useExpressionContext();
  // objectstack#28784 — the dashboard the app bundle holds, when it holds the
  // one this app's package owns; else the `/meta/dashboard` list,
  // prefer-local, as before. While the bundle is on the wire the dashboard is
  // not yet known.
  const bundledDashboard = useBundledItem('dashboard', dashboardName, (activeApp as any)?._packageId);
  const readDashboard =
    bundledDashboard.state === 'hit'
      ? bundledDashboard.value
      : bundledDashboard.state === 'miss'
        ? preferLocal(metadata.dashboards as any[], dashboardName, (activeApp as any)?._packageId)
        : undefined;
  // objectstack#36372 — a save re-reads the bundle, which is on the wire for a
  // moment: the dashboard shown keeps standing meanwhile, so a save does not
  // flash the skeleton. Only for the same name: another dashboard waits.
  const lastShown = useRef<{ name: string | undefined; value: any } | null>(null);
  if (readDashboard) lastShown.current = { name: dashboardName, value: readDashboard };
  const dashboard =
    readDashboard ??
    (bundledDashboard.state === 'pending' && lastShown.current?.name === dashboardName ? lastShown.current?.value : undefined);
  // A header action is written inside the dashboard and carries no package, so
  // its page is the dashboard's package's (objectstack#43695).
  const dashboardPackageId = servedPackageId(dashboard);
  const openModal = useCallback<typeof modalHandler>(
    (schema, context, action) => {
      const written = dashboardPackageId ? { ...action, _packageId: dashboardPackageId } : action;
      return modalHandler(schema, context, written);
    },
    [modalHandler, dashboardPackageId],
  );

  // ---- A miss: refused, or not there? (objectui#12112) ---------------------
  // The server lists only the dashboards this caller may open
  // (objectstack#22731), so a dashboard withheld by its `requiredPermissions`
  // is absent from `dashboards` exactly like a name that does not exist. Only
  // the by-name read tells them apart, so a miss is asked there, once the list
  // has answered (before that, absence is not yet a miss). Not in draft
  // preview: the probe reads the published world, and this page reads the
  // draft one — `AppContent` skips its app probe there for the same reason.
  const previewDrafts = usePreviewDrafts();
  const dashboardsStatus =
    bundledDashboard.state === 'pending' ? 'loading' : bundledDashboard.state === 'hit' ? 'ready' : getTypeStatus?.('dashboard') ?? 'ready';
  const dashboardsSettled = dashboardsStatus === 'ready' || dashboardsStatus === 'error';
  const missedName = !dashboard && dashboardsSettled && !previewDrafts && dashboardName ? dashboardName : null;
  const access = useMetaItemRefusal('dashboard', missedName);

  // Drill navigation: the drill list's 「Open in list」 and its record pages,
  // which name this dashboard as their way back (objectstack-ai/objectstack#36256).
  const drillNavigation = useRecordListDrillNavigation(
    dashboard ? resolveKeyedI18nLabel(dashboard.label, t) || dashboard.name : undefined,
  );

  // ---- Runtime capability gate --------------------------------------------
  // Hide widgets whose `requiresObject` is not registered (mirrors
  // NavigationItem.requiresObject for nav entries). Defaults to widget.object
  // when not set, so any object-bound widget disappears gracefully when its
  // backing object isn't in this runtime (e.g. cloud-only
  // `sys_package_installation` on system_overview).
  //
  // objectstack#28784 — asked in one `?names=` read
  // (`readDashboardWidgetObjects`): a widget is hidden once the server
  // answered its object absent, which costs no 404. A hand-rolled
  // metadata context has no scope to offer, and its `objects` is what it holds.
  const widgetObjects = readObjectScope && dashboard ? readDashboardWidgetObjects(readObjectScope, dashboard) : null;
  const absentObjectNames = widgetObjects ? widgetObjects.missing : null;
  const listedObjects = readObjectScope ? null : metadata.objects;
  const unregistered = useMemo((): ((name: string) => boolean) | null => {
    if (absentObjectNames) {
      if (absentObjectNames.length === 0) return null;
      const absent = new Set(absentObjectNames);
      return (name) => absent.has(name);
    }
    const registered = new Set<string>((listedObjects || []).map((o: any) => o?.name).filter(Boolean));
    // Defer pruning until metadata has actually loaded — otherwise the
    // empty Set would hide every object-bound widget on first render.
    if (registered.size === 0) return null;
    return (name) => !registered.has(name);
  }, [absentObjectNames, listedObjects]);
  // ---- Designed in place under the mode (objectstack#36372, #39371) -------
  // The package the dashboard is served from, else the app's.
  const ownerPackageId: string | null =
    (dashboard as any)?._packageId ?? (activeApp as any)?._packageId ?? null;
  const designMode = useDesignMode();
  const metadataClient = useMetadataClient();
  const customizeWalled = useCustomizeDoorWalled();
  const edit = useDashboardInPageEdit({
    name: dashboardName ?? '',
    // What the mode's result list calls it: the served label, as the header draws it.
    label: (dashboard ? resolveKeyedI18nLabel(dashboard.label, t) || dashboard.name : dashboardName) ?? '',
    ownerPackageId,
    client: metadataClient as any,
    dataSource: adapter as any,
    walled: customizeWalled,
  });
  const editing = edit.editing;
  const editOffered = edit.offered;

  // objectstack#36364 — a dashboard the design mode just created arrives with
  // its page asked to open for editing (a dashboard opened from a Studio list
  // rides the shell's select arrival instead, objectstack#39375, and is taken
  // by `useDesignModeSelected`). Since objectstack#39371 that is the
  // design mode, entered with this dashboard selected, once the Edit button
  // is offered (the gate has answered). The landing is cleared as it is read,
  // so Back or a reload enters nothing; where the mode cannot be on (a phone)
  // or already is, it is cleared and nothing more is done.
  const location = useLocation();
  const navigate = useNavigate();
  const arrivedToEdit = readDashboardEditArrival(location.state, dashboardName);
  const modeAvailable = designMode?.available ?? false;
  const modeActive = designMode?.active ?? false;
  const landedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!arrivedToEdit || !dashboard) return;
    if (!editOffered && modeAvailable && !modeActive) return;
    if (landedRef.current === location.key) return;
    landedRef.current = location.key;
    navigate(`${location.pathname}${location.search}${location.hash}`, {
      replace: true,
      state: withoutDashboardEditArrival(location.state),
    });
    if (editOffered) edit.open();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per landing; `edit` is a fresh object each render
  }, [arrivedToEdit, dashboard, editOffered, modeAvailable, modeActive, location.key]);
  // objectstack#36906 — opened from a Studio list: × goes back to it.
  const studioReturn = useStudioReturnPath();
  // Leaving for Studio leaves the app, which drops whatever the mode holds.
  const studioReturnButton = studioReturn ? <StudioReturnButton to={studioReturn} dirty={designMode?.dirty ?? false} /> : null;

  const previewSchema = useMemo(() => {
    if (!dashboard || !unregistered) return dashboard;
    const widgets = (dashboard as any).widgets;
    if (!Array.isArray(widgets) || widgets.length === 0) return dashboard;
    const filtered = widgets.filter((w: any) => {
      const required = w?.requiresObject ?? w?.object;
      if (!required) return true;
      return !unregistered(required);
    });
    if (filtered.length === widgets.length) return dashboard;
    return { ...dashboard, widgets: filtered };
  }, [dashboard, unregistered]);

  // The edit buffer is the stored document, which carries none of the read's
  // decorations: it is drawn with the served `_packageId` beside it, so its
  // cards' dataset queries keep naming the dashboard's package as their reader
  // (`callerPackage`, ADR-0150 D3), as in view mode. A save drops `_` keys.
  const editSchema = useMemo(
    () => (edit.draft ? { ...edit.draft, _packageId: (dashboard as { _packageId?: unknown } | undefined)?._packageId } : null),
    [edit.draft, dashboard],
  );

  // ---- Loading / not-found guards -----------------------------------------
  if (isLoading) {
    return <SkeletonDashboard />;
  }

  if (!dashboard) {
    if (!dashboardsSettled || access.checking) {
      return <SkeletonDashboard />;
    }
    // Withdrawn while it was open: said here, not answered by the app's landing.
    const dashboardShown = lastShown.current?.name === dashboardName;
    // Refused: said as a permission refusal, and in the server's own sentence,
    // which names the dashboard. ⛔ Not "not found": the dashboard exists.
    if (access.refusal) {
      return (
        <RememberedPageFallback stays={dashboardShown}>
          <div className="h-full flex items-center justify-center p-8">
            <Empty data-testid="dashboard-access-denied">
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
                <Lock className="h-6 w-6 text-muted-foreground" />
              </div>
              <EmptyTitle>{t('dashboard.widgetForbiddenTitle')}</EmptyTitle>
              {access.refusal.message && <EmptyDescription>{access.refusal.message}</EmptyDescription>}
            </Empty>
          </div>
        </RememberedPageFallback>
      );
    }
    return (
      <RememberedPageFallback stays={dashboardShown}>
        {access.absent && <ForgetRecentItem type="dashboard" name={dashboardName} />}
        <div className="h-full flex items-center justify-center p-8">
          <Empty>
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
              <LayoutDashboard className="h-6 w-6 text-muted-foreground" />
            </div>
            <EmptyTitle>{t('empty.dashboardNotFound')}</EmptyTitle>
            <EmptyDescription>
              {t('empty.dashboardNotFoundDescription', { name: dashboardName })}
            </EmptyDescription>
          </Empty>
        </div>
      </RememberedPageFallback>
    );
  }


  // Header source: `label`, then the raw `name`. There is no `title` arm — the
  // legacy root `title` read RETIRED here under ADR-0049 (objectui#7509,
  // maintainer ruling 2026-09-04), together with the four sibling arms in
  // `DashboardRenderer`, `DashboardGridLayout`, `DashboardEditor` and
  // `DashboardDesignPage`, so one spelling answers on every surface instead of
  // two disagreeing.
  //
  // Measured on @objectstack/spec 17.2.0: `DashboardSchema` refuses `title` BY
  // NAME (`unrecognized_keys(title)` at the document root) and spells the
  // display name `label`, which is REQUIRED; `header` declares `showTitle` /
  // `showDescription` / `actions` only, so it TOGGLES a title and never carries
  // one. Writing `title` earns a `422 INVALID_METADATA` from the save route
  // before persistence (see `MetadataService`), not a header — so no authored
  // document can acquire the key, and what retired is legacy-document
  // compatibility only. A spec-valid stored document always carries `label`,
  // so a legacy document holding BOTH now shows its `label`; one holding
  // `title` and no `label` was already invalid and falls through to `name`.
  //
  // ⛔ Widget-level `widget.title` is a DIFFERENT, DECLARED key
  // (`DashboardWidget.title`, the spec's `I18nLabel`) and is untouched. Root
  // and widget arms are told apart by RECEIVER.
  //
  // `previewSchema` was never a host-supplied preview channel — it is this
  // view's own widget-pruned copy of `dashboard` (above) — so the retired arm
  // read the same stored document either way, which is why it is gone rather
  // than re-pointed.
  //
  // Drawn as served, with no client bundle pass (objectui#11295): `dashboard`
  // is the `/meta` read's document, already translated for this language by
  // the server, which keeps a published edit over the packaged catalog. A
  // `dashboards.<name>.label` lookup here answered the catalog a second time
  // and won it back.
  const display = resolveKeyedI18nLabel(dashboard.label, t) || dashboard.name;
  const headerSrc = (previewSchema as any) || dashboard;
  const rawDesc = headerSrc.description ?? dashboard.description;
  // Served, like the label above: drawn as given (objectui#11295).
  const desc = resolveKeyedI18nLabel(rawDesc, t);

  // objectstack#42831 — an installed app's dashboard this deployment
  // customized says so to the people who may design it, in the design mode and
  // out of it, and its mark restores the shipped one. A reader sees no mark,
  // as Studio's marks are the author's.
  const customization = edit.authoring ? servedCustomizationOf(dashboard) : null;
  const customizationMark = customization && (
    <PackagedItemCustomizationMark
      type="dashboard"
      name={dashboard.name}
      label={display}
      customization={customization}
      client={metadataClient}
      unsavedEdit={edit.dirty}
      disabled={designMode?.saving ?? false}
      className={PAGE_HEADER_MARK}
      onRestored={edit.reopen}
    />
  );

  return (
    <div className="flex flex-col h-full overflow-hidden bg-background">
      {/* ── Header ───────────────────────────────────────────────────
          The console's one page header, the one an object list draws
          (objectui#12526, objectstack#43766): the 48px page bar from 768px
          up, with the icon, the title and the description behind the info
          icon; one taller row on a phone. The app bar draws no crumb on a
          dashboard route, so this row is the one place the dashboard is
          named from `sm` up; below `sm` the phone bar names it too.

          While editing, "saved changes apply to everyone" stays in the bar
          beside the badge, not behind the info icon: on two lines where the
          bar is narrow, before the title is cut.

          The icon is the dashboard kind's — `LayoutDashboard`, the glyph the
          console writes on a dashboard's navigation entry
          (`newDashboardNavigationItem`). A dashboard document has no icon of
          its own: `DashboardSchema` declares none.

          The one action is "Refresh All", at the right of this row
          (objectui#12554). The renderer keeps `onRefresh`, which arms the
          authored `refreshIntervalSeconds` timer (objectui#11062), so the timer
          stays the renderer's one timer; `onRefreshStateChange` below takes
          the button out of the renderer and hands this view its state. The
          button here is the renderer's button: the same three pack keys, icon,
          spin and disabled-while-refreshing, and a click runs the renderer's
          own refresh, so the indicator shows on manual and timed runs alike.
          `hideHeaderText` below keeps the renderer from drawing the title and
          description a second time.

          `header.showTitle` / `header.showDescription` are not read here, as
          they were not before: they toggle the renderer's own header, which
          `hideHeaderText` already suppresses. */}
      <PageHeader
        title={display}
        subtitle={desc || undefined}
        icon={<LayoutDashboard className="h-4 w-4" />}
        badge={
          (editing || customizationMark) && (
            <>
              {editing && (
                <>
                  <DashboardEditingBadge />
                  <span
                    className="line-clamp-2 min-w-36 shrink-[99] text-xs leading-4 text-muted-foreground"
                    data-testid="dashboard-editing-hint"
                  >
                    {tt('dashboard.inPageEdit.hint', 'Saved changes apply to everyone at once')}
                  </span>
                </>
              )}
              {customizationMark}
            </>
          )
        }
        actions={editing ? (
          <div className="flex items-center gap-2">
          {/* No Save or Discard here: the mode's bar is the one Save/Cancel. */}
          <DashboardEditActions onAddCard={edit.addCard} />
          {studioReturnButton}
          </div>
        ) : (refreshState || editOffered || studioReturnButton) && (
          <div className="flex items-center gap-2">
          {editOffered && <DashboardEditButton onClick={edit.open} />}
          {refreshState && (
          <Button
            variant="outline"
            size="sm"
            // 44 px tall below `sm`, a phone's touch-target floor (objectstack#29078).
            className="min-h-11 sm:min-h-0"
            onClick={refreshState.handleRefresh}
            disabled={refreshState.refreshing}
            aria-label={tt('dashboard.refreshDashboard', 'Refresh dashboard')}
          >
            <RefreshCw className={cn('h-4 w-4 me-2', refreshState.refreshing && 'animate-spin')} />
            {refreshState.refreshing ? tt('dashboard.refreshing', 'Refreshing…') : tt('dashboard.refreshAll', 'Refresh All')}
          </Button>
          )}
          {studioReturnButton}
          </div>
        )}
      />

      {/* objectstack#30120 — Setup's System Overview opens on the deployment
          notice: administrators, production only. */}
      {isSystemOverview && <DeploymentNotice placement="system-overview" />}

      {/* objectstack#39371 — selected under the mode, but not designable
          here: drawn read-only, with why (refused at selection, not at Save). */}
      {edit.refusal && (
        <div
          role="status"
          className="flex items-start gap-2 border-b bg-muted/40 px-3 py-2 text-sm text-muted-foreground sm:px-4"
          data-testid="dashboard-design-refused"
        >
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <span>{edit.refusal}</span>
            {edit.refusalDetail && (
              <p className="mt-0.5 break-words text-xs" data-testid="dashboard-design-refused-detail">
                {edit.refusalDetail}
              </p>
            )}
          </div>
        </div>
      )}

      {/* ── Main area ────────────────────────────────────────────── */}
      <div className="flex-1 overflow-hidden flex flex-col sm:flex-row relative">
         <div
            className={cn(
              'flex-1 min-w-0 overflow-auto p-2 sm:p-4 md:p-6',
              // The edit state draws every card dashed (objectstack#36372).
              editing && '[&_[data-widget-id]]:outline-dashed [&_[data-widget-id]]:outline-1 [&_[data-widget-id]]:outline-offset-2 [&_[data-widget-id]]:outline-muted-foreground/50',
            )}
         >
            <DrillNavigationProvider value={drillNavigation}>
              {/* `localized`: this document is the `/meta` read's, already
                  translated for this language, so the renderer draws its
                  title, description and sub-caption as served (objectui#11295).
                  The edit state draws the stored document instead, every card
                  of it, so it resolves its own labels and prunes nothing. */}
              <DashboardRenderer
                schema={editing ? (editSchema as any) : previewSchema}
                localized={!editing}
                dataSource={dataSource}
                modalHandler={openModal}
                scriptHandlers={scriptHandlers}
                onRefresh={refreshDashboardData}
                onRefreshStateChange={setRefreshState}
                hideHeaderText
                {...(editing
                  ? {
                      designMode: true,
                      selectedWidgetId: edit.selection?.kind === 'widget' ? edit.selection.id : null,
                      onWidgetClick: (id: string | null) => edit.select(id ? { kind: 'widget', id } : null),
                      onWidgetsReorder: edit.reorder,
                      onWidgetResize: edit.resize,
                      onAddFilter: edit.requestFilters,
                    }
                  : {})}
              />
              {/* objectstack#36364 — a dashboard with no cards yet (one just
                  created in the design mode, say) says so, rather than
                  drawing a blank page. */}
              {!editing && Array.isArray((dashboard as { widgets?: unknown }).widgets) && (dashboard as { widgets: unknown[] }).widgets.length === 0 && (
                <Empty data-testid="dashboard-no-cards">
                  <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
                    <LayoutDashboard className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
                  </div>
                  <EmptyTitle>{tt('dashboard.noCards.title', 'No cards yet')}</EmptyTitle>
                  <EmptyDescription>{tt('dashboard.noCards.message', 'This dashboard has no cards yet.')}</EmptyDescription>
                </Empty>
              )}
            </DrillNavigationProvider>
         </div>

         {editing && (
            <DashboardEditPanel
              name={dashboardName ?? ''}
              draft={edit.draft as Record<string, unknown>}
              selection={edit.selection}
              onPatch={edit.patch}
              onSelectionChange={edit.select}
              revealFilters={edit.revealFilters}
              onFiltersRevealed={edit.filtersRevealed}
              served={dashboard as Record<string, unknown> | undefined}
              published={edit.published}
              shipped={edit.shipped}
              datasetPublish={edit.datasetPublish}
              namesTranslated={edit.namesTranslated}
              heldTexts={edit.heldTexts}
            />
         )}

         <MetadataPanel
            open={showDebug}
            sections={[{ title: 'Dashboard Configuration', data: previewSchema }]}
         />
      </div>

      {/* Modal opened by a header action whose `target` names a page. */}
      {modalElement}
    </div>
  );
}
