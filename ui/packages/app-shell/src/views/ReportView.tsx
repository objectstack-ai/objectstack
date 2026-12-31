import { useState, useEffect, useCallback, useMemo, lazy, Suspense } from 'react';
import { useParams } from 'react-router-dom';
const ReportRenderer = lazy(() =>
  import('@object-ui/plugin-report').then((m) => ({ default: m.ReportRenderer })),
);
import { Empty, EmptyTitle, EmptyDescription } from '@object-ui/components';
// objectstack#36374 — the report builder, hosted here (the catalog reads and
// the served-text boxes need the console's metadata client).
import { ReportBuilderHost } from './ReportBuilderHost.js';
// A joined report, and a pre-dataset one, keep the spec-driven report
// inspector: the builder draws one dataset (see `opensInBuilder`).
import { ReportConfigPanel } from './ReportConfigPanel.js';
import { StudioReturnButton, useStudioReturnPath } from './StudioReturnButton.js';
import { Pencil, BarChart3, Loader2, Lock } from 'lucide-react';
import { RememberedPageFallback } from '../components/RememberedPageFallback.js';
import { PageHeader } from '../layout/PageHeader.js';
import { useDesignMode } from '../layout/designMode.js';
// objectstack#39374 — the report is designed in place under the design mode.
import { useReportInPageEdit } from './reportInPageEdit.js';
import { useObjectTranslation } from '@object-ui/i18n';
import { MetadataPanel, useMetadataInspector } from './MetadataInspector.js';
import { useMetadata } from '../providers/MetadataProvider.js';
import { useExpressionContext } from '../providers/ExpressionProvider.js';
import { preferLocal } from '../utils/preferLocal.js';
import { useAdapter } from '../providers/AdapterProvider.js';
import { useMetadataClient } from './metadata-admin/useMetadata.js';
import { useCustomizeDoorWalled } from './studio-design/customizeOverride.js';
import { PAGE_HEADER_MARK, PackagedItemCustomizationMark, servedCustomizationOf } from './PackagedItemCustomizationMark.js';
import { servedPackageId } from '@object-ui/core';
import type { DataSource } from '@object-ui/types';
import type { DatasetDrillArgs } from '@object-ui/plugin-report';
import { DrillDownDrawer } from '@object-ui/plugin-dashboard';
import { DrillNavigationProvider } from '@object-ui/react';
import { useRecordListDrillNavigation } from './useOpenRecordList.js';
import { metadataText } from '../hooks/useNavTargetLabel.js';
import { ServedReportTextContext, shownReportTexts } from './studio-design/servedReportText.js';
import { conditionToGroup, type FilterCondition } from './metadata-admin/inspectors/datasetFilterCondition.js';
import { ForgetRecentItem } from './ForgetRecentItem.js';

/**
 * The report keys whose text the server translates where it serves the report
 * (`translateReport`: the name, the description, a joined report's block
 * labels) plus the `title` the page header reads first.
 */
const SERVED_TEXT_KEYS = ['title', 'label', 'description', 'blocks'] as const;

/**
 * objectstack#36373 — the report the page DRAWS while the editor is open: the
 * edited buffer, except that each translated key the edit has not touched is
 * the served copy's. The buffer is the untranslated authored document
 * (objectstack#35008), so drawing it whole flipped the page heading and the
 * subtitle to the source language the moment the editor opened; a key the
 * author did change is drawn as edited.
 */
export function previewWithServedText(
  served: Record<string, any> | null | undefined,
  authoredAtOpen: Record<string, any> | null | undefined,
  edited: Record<string, any>,
): Record<string, any> {
  if (!served || !authoredAtOpen) return edited;
  const out: Record<string, any> = { ...edited };
  for (const key of SERVED_TEXT_KEYS) {
    if (JSON.stringify(edited[key]) !== JSON.stringify(authoredAtOpen[key])) continue;
    if (key in served) out[key] = served[key];
  }
  return out;
}

/**
 * objectstack#36374 — whether a report is edited in the report builder. The
 * builder draws ONE dataset-bound report (or a new one); a `joined` report
 * (several datasets, one per block) and a pre-dataset report (`objectName`,
 * `dataSource` or inline `data`) keep the report inspector panel, which edits
 * every shape the spec allows; so does a dataset report the builder has no
 * setting for (a cross-tab, several values, or a saved filter its 「+ Filter」
 * cannot hold — an `$or`, a nested group, an operator it does not offer).
 * A saved filter it CAN hold opens in the builder (objectstack#36645), and so
 * does a report with reader filters (`userFilters`), which both editors list
 * (objectstack#46552): giving a report its first one does not change its editor.
 */
export function opensInBuilder(report: Record<string, unknown> | null | undefined): boolean {
  if (!report) return false;
  if (report.type === 'joined') return false;
  if (report.objectName !== undefined || report.dataSource !== undefined || report.data !== undefined) return false;
  // Shapes the builder has no setting for keep the panel, which edits them: a
  // cross-tab (`columns`), several values, and a saved filter
  // (`runtimeFilter`) the builder's filter cannot hold. The question is the filter editor's own
  // read-back (`conditionToGroup`), asked without the field list: its shape
  // alone decides here, and an operator the field's type does not offer is
  // kept as saved in the builder, not rewritten (objectstack#36645).
  const filled = (v: unknown) => Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null;
  if (filled(report.columns)) return false;
  if (filled(report.runtimeFilter) && !conditionToGroup(report.runtimeFilter as FilterCondition).representable) return false;
  if (Array.isArray(report.values) && report.values.length > 1) return false;
  return true;
}

export function ReportView({ dataSource }: { dataSource?: DataSource }) {
  const { t, language } = useObjectTranslation();
  const { reportName } = useParams<{ reportName: string }>();
  const { showDebug } = useMetadataInspector();
  const adapter = useAdapter();
  // ADR-0034: report edits persist via the metadata draft/publish model.
  const metadataClient = useMetadataClient();

  // Find report definition from API-driven metadata
  const { reports, objects, loading, refresh } = useMetadata();
  // ADR-0048 Phase 2 — prefer the report owned by the current app's package.
  const { app: activeApp } = useExpressionContext();
  const initialReport = preferLocal(reports as any[], reportName, (activeApp as any)?._packageId);
  const [reportData, setReportData] = useState(initialReport);

  // ---- Designed in place under the mode (objectstack#39374) ---------------
  // Editing a report mutates the SHARED definition, so it is designed only
  // under the shell's design mode, by the people the dashboard's gate lets in
  // (a workspace admin holding metadata authoring, on a package Studio
  // lists; epic objectstack#39368 decision 1). While the mode is on, the
  // report on screen is the item selected and is drawn in its editor: the
  // report builder (it replaces the page) or, for a joined or pre-dataset
  // report, the inspector panel beside the report. The edit is staged with
  // the mode, whose bar is the one Save/Cancel; the header's Edit enters the
  // mode with this report selected.
  //
  // objectstack#35008 — the editor edits the report as its author wrote it
  // (the layered read's authored document, `openReportForEdit`), never the
  // served copy, which the server translates for the console's locale. The
  // served report stays the display copy: the page draws the served text of
  // every translated key the edit left alone (`previewWithServedText`).
  const designMode = useDesignMode();
  const customizeWalled = useCustomizeDoorWalled();
  const reportPackageId = servedPackageId(reportData);
  const edit = useReportInPageEdit({
    name: reportName ?? '',
    // What the mode's result list calls it: the served label, as the header draws it.
    label: metadataText(reportData?.title, language) ?? metadataText(reportData?.label, language) ?? reportName ?? '',
    ownerPackageId: reportPackageId ?? (activeApp as any)?._packageId ?? null,
    servedPackageId: reportPackageId ?? null,
    served: reportData,
    client: metadataClient as any,
    dataSource: dataSource as any,
    walled: customizeWalled,
    onSaved: () => refresh(),
  });
  // objectstack#36374 — which editor the report opens in: the report builder
  // (it replaces the page), or the inspector panel beside the report.
  const editor: 'builder' | 'panel' | null = edit.editing ? (opensInBuilder(edit.authored) ? 'builder' : 'panel') : null;
  // The report as edited drives the page's preview and its reads while the panel is open.
  const editSchema: any = editor === 'panel' ? edit.draft : null;
  const authoredAtOpen = edit.authored;

  // State for report runtime data
  const [reportRuntimeData, setReportRuntimeData] = useState<any[]>([]);

  // Drill-through (ADR-0021 D2): clicking an aggregated row/cell opens the
  // underlying records in an in-place drawer (peek without leaving the report),
  // with an "Open in list →" escape hatch to the full object list page.
  const drillNavigation = useRecordListDrillNavigation(
    metadataText(reportData?.title, language) ?? metadataText(reportData?.label, language),
  );
  const [drill, setDrill] = useState<{ object: string; filter?: Record<string, unknown>; title: string; fields?: string[]; notice?: 'unavailable' } | null>(null);

  // ADR-0021 D2 drill-down: open the dataset's object list scoped by
  // `?filter[<field>]=<value>` (the same equality-filter contract the
  // related-list "View All" buttons use).
  //
  // Preferred: the renderer hands us the base `object` + an exact field→RAW
  // `objectFilter` (built from the server's drillRawRows), so we navigate
  // straight away — correct for select/lookup dims, no metadata round-trip.
  //
  // Fallback: no `objectFilter` arrived, so only dimension NAMES + DISPLAY-label
  // bucket values are known. Not only an older server's answer: the current
  // server names the `object` on every dataset answer but sends no drill
  // metadata for a `type: 'date'` dimension with no `dateGranularity` (neither
  // an equality field nor a range), so a report grouped by one lands here too.
  // Resolve the names through the dataset definition, read as the report's
  // reader (ADR-0150 D3: `callerPackage`, the report's served package, the
  // same dataset the renderer's queries resolve; a refusal is no drill, never
  // a bare retry), and reverse-map labels to stored values before filtering:
  //   - select fields  → reverse-map label → option value
  //   - lookup fields  → the label is a record name, not the FK id; skip the
  //     dim (the drill lands on a superset rather than filtering wrongly)
  //   - granularity-bucketed dates → need a range, not equality; skip too
  const handleDatasetDrill = useCallback(
    async ({ dataset, groupKey, object, objectFilter, fields, notice }: DatasetDrillArgs) => {
      try {
        // Drawer header: the clicked group's display values (e.g. "West / Q3"),
        // else the report's label in the viewer's language (objectui#13470).
        const titleParts = Object.values(groupKey).filter((v) => v != null).map((v) => String(v));
        const title = titleParts.join(' / ')
          || (metadataText(reportData?.label, language) ?? String(reportData?.name ?? 'Details'));

        // Fast path (ADR-0021 D2): the renderer already resolved the dataset's
        // base object + an exact object FIELD → RAW value filter from the
        // server's drillRawRows — correct for select/lookup dims (a stored
        // value, not a display label) with NO dataset-definition round-trip.
        if (object && objectFilter) {
          setDrill({ object, filter: objectFilter, title, fields });
          return;
        }

        // The renderer says the clicked records cannot be listed from here
        // (objectstack-ai/objectstack#40423): the dialog shows that notice. It
        // is read before the fallback below, which would list the bucket
        // alone and drop the report's scope.
        if (notice) {
          setDrill({ object: object ?? '', title, notice });
          return;
        }

        // Fallback (older server with no drill metadata): resolve the dataset's
        // object and reverse-map dimension labels → stored values ourselves.
        // The served report names the package; the authored edit buffer carries no
        // read decoration (objectstack#35008).
        const callerPackage = servedPackageId(reportData);
        const def = await metadataClient.get<Record<string, any>>(
          'dataset',
          dataset,
          callerPackage ? { callerPackage } : {},
        );
        const objectName = typeof def?.object === 'string' ? def.object : undefined;
        if (!objectName) return;
        const dims: Array<Record<string, any>> = Array.isArray(def?.dimensions) ? def.dimensions : [];
        const dimByName = new Map(dims.filter((d) => d?.name).map((d) => [d.name as string, d]));

        // Field defs of the dataset's object — the option value↔label source.
        const objDef = objects?.find((o: any) => o.name === objectName);
        const rawFields = objDef?.fields;
        const fieldDef = (field: string): Record<string, any> | undefined => {
          if (Array.isArray(rawFields)) return rawFields.find((f: any) => f?.name === field);
          if (rawFields && typeof rawFields === 'object') return (rawFields as Record<string, any>)[field];
          return undefined;
        };

        const filter: Record<string, unknown> = {};
        for (const [dim, value] of Object.entries(groupKey)) {
          if (value == null) continue;
          const dimDef = dimByName.get(dim);
          if (dimDef?.dateGranularity) continue;
          const field = (dimDef?.field as string) || dim;
          const fd = fieldDef(field);
          if (fd?.type === 'lookup' || fd?.type === 'master_detail') continue;
          let stored: unknown = value;
          if (Array.isArray(fd?.options)) {
            const opt = fd.options.find(
              (o: any) => o?.label === value || o?.value === value,
            );
            if (opt && opt.value != null) stored = opt.value;
          }
          filter[field] = stored;
        }
        setDrill({ object: objectName, filter, title });
      } catch (err) {
        console.warn('ReportView: drill failed', err);
      }
    },
    [metadataClient, objects, reportData, editSchema, language],
  );

  // objectstack#36906 — opened from a Studio list: the header's × goes back
  // to it, from the builder too. Leaving for Studio leaves the app, which
  // drops whatever the mode holds, so it asks first when anything is staged.
  const studioReturn = useStudioReturnPath();
  const studioReturnButton = studioReturn ? <StudioReturnButton to={studioReturn} dirty={designMode?.dirty ?? false} /> : null;

  // Sync reportData when metadata finishes loading or reportName changes
  useEffect(() => {
    setReportData(initialReport);
  }, [initialReport]);

  // Load report runtime data when report definition changes.
  // Use the live editSchema (when available) so that config panel changes
  // to objectName, filters, or limit are immediately reflected in the preview.
  const dataFetchSource = editSchema || reportData;

  // Memoize serialized dependency keys to avoid re-fetching on every render
  const filtersKey = useMemo(() => JSON.stringify(dataFetchSource?.filters), [dataFetchSource?.filters]);
  const dataSourceKey = useMemo(() => JSON.stringify(dataFetchSource?.dataSource), [dataFetchSource?.dataSource]);
  const inlineDataKey = useMemo(() => JSON.stringify(dataFetchSource?.data), [dataFetchSource?.data]);

  useEffect(() => {
    if (!dataFetchSource || !dataSource) {
      setReportRuntimeData([]);
      return;
    }

    // objectui#10684 — only the CURRENT run commits rows. The report, its
    // binding, filters or limit can change while a read is in flight (a
    // config-panel edit, a metadata refresh, another report on the same
    // route), and an earlier answer that lands after the current one would
    // otherwise replace its rows. Set by this run's cleanup, which React runs
    // before the next run starts.
    let cancelled = false;
    const cancel = () => {
      cancelled = true;
    };

    // If report has inline data, use it directly
    if (dataFetchSource.data && Array.isArray(dataFetchSource.data)) {
      setReportRuntimeData(dataFetchSource.data);
      return;
    }

    // If report has a dataSource config, fetch data using it
    if (dataFetchSource.dataSource) {
      const fetchDataFromSource = async () => {
        try {
          // Use the dataSource configuration to fetch data. `object` is the
          // ONLY spelling this binding declares (ElementDataSourceConfig /
          // the spec's strict ElementDataSourceSchema); the adapter just
          // happens to call its first parameter `resource` (objectui#5116).
          const objectName = dataFetchSource.dataSource.object;
          if (!objectName) {
            console.warn('ReportView: dataSource missing object property');
            setReportRuntimeData([]);
            return;
          }

          const result = await dataSource.find(objectName, {
            $filter: dataFetchSource.dataSource.filter,
            $orderby: dataFetchSource.dataSource.sort,
            $top: dataFetchSource.dataSource.limit,
          });

          if (!cancelled) setReportRuntimeData(result.data || []);
        } catch (error) {
          console.error('ReportView: Failed to load data from dataSource', error);
          if (!cancelled) setReportRuntimeData([]);
        }
      };

      fetchDataFromSource();
      return cancel;
    }

    // If report has an objectName, fetch data from that object
    if (dataFetchSource.objectName) {
      const fetchDataFromObject = async () => {
        try {
          const result = await dataSource.find(dataFetchSource.objectName, {
            $filter: dataFetchSource.filters,
            $orderby: dataFetchSource.sort,
            $top: dataFetchSource.limit || 100, // Default limit to avoid fetching too much data
          });

          if (!cancelled) setReportRuntimeData(result.data || []);
        } catch (error) {
          console.error('ReportView: Failed to load data from objectName', error);
          if (!cancelled) setReportRuntimeData([]);
        }
      };

      fetchDataFromObject();
      return cancel;
    }

    // No data source configured
    setReportRuntimeData([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    dataFetchSource?.objectName,
    dataFetchSource?.limit,
    filtersKey,
    dataSourceKey,
    inlineDataKey,
    dataSource,
  ]);

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center p-8">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!initialReport || !reportData) {
    if (!loading && !initialReport) {
      return (
        <RememberedPageFallback>
          <ForgetRecentItem type="report" name={reportName} />
          <div className="h-full flex items-center justify-center p-8">
            <Empty>
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
                <BarChart3 className="h-6 w-6 text-muted-foreground" />
              </div>
              <EmptyTitle>{t('empty.reportNotFound')}</EmptyTitle>
              <EmptyDescription>
                {t('empty.reportNotFoundDescription', { name: reportName })}
              </EmptyDescription>
            </Empty>
          </div>
        </RememberedPageFallback>
      );
    }
    return (
      <div className="h-full flex items-center justify-center p-8">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  // Use live-edited schema for preview (persists after closing panel until
  // metadata refreshes), with the served text of every translated key the
  // edit has not touched (objectstack#36373).
  const previewReport = editSchema
    ? previewWithServedText(
        reportData,
        authoredAtOpen,
        // The renderer draws a block's name as it is handed, so the blocks go in as their readers see them.
        edit.namesTranslated ? shownReportTexts(editSchema, edit.servedText, language) : editSchema,
      )
    : reportData;
  // `label` and `description` are the spec's `string | I18nLabel`, so an
  // inline locale map (`{ en, 'zh-CN' }`) is valid metadata and is served
  // unchanged. Drawn raw, React refused the object and the page went blank
  // (objectui#13470). Each resolves to the viewer's language through
  // `metadataText`, the reader the app's report index names a report with.
  const heading = metadataText(previewReport.title, language)
    ?? metadataText(previewReport.label, language)
    ?? 'Report Viewer';
  const description = metadataText(previewReport.description, language);
  // Every report renders through the spec ReportRenderer dispatcher: it routes
  // dataset-bound reports to DatasetReportRenderer (aggregation, charts, KPIs,
  // drill protocol end-to-end), bridges stored pre-9.0 spec JSON to the
  // presentation viewer, and falls back to LegacyReportRenderer for pre-spec
  // `{ data, columns }` shapes. `reportRuntimeData` feeds the bridge/legacy
  // paths; DatasetReportRenderer fetches its own rows via `useDatasetRows`.

  // Drill-through dialog: the records behind a clicked group or bar in the
  // standard list; a record's name opens its page, 「Open in list」 the
  // object's list page (objectstack-ai/objectstack#36256). The builder's
  // preview drills the same way.
  const drillDrawer = (
    <DrillDownDrawer
      open={!!drill}
      onClose={() => setDrill(null)}
      title={drill?.title ?? ''}
      objectName={drill?.object ?? ''}
      filter={drill?.filter}
      defaultColumns={drill?.fields}
      notice={drill?.notice}
      target="dialog"
      dataSource={dataSource as any}
    />
  );

  // objectstack#42831 — an installed app's report this deployment customized
  // says so to the people who may design it, on the page and in the builder,
  // and its mark restores the shipped one. A reader sees no mark.
  const customization = edit.authoring ? servedCustomizationOf(reportData) : null;
  const customizationMark = customization && (
    <PackagedItemCustomizationMark
      type="report"
      name={reportData.name}
      label={metadataText(reportData.label, language) ?? reportData.name}
      customization={customization}
      client={metadataClient}
      unsavedEdit={edit.dirty}
      disabled={designMode?.saving ?? false}
      className={PAGE_HEADER_MARK}
      onRestored={() => {
        edit.reopen();
        void refresh();
      }}
    />
  );

  // objectstack#36374 — the builder replaces the page while it is open: the
  // live picture on the left, the five settings on the right. Under the
  // design mode it edits the report as staged there, with no Save, Discard
  // or Close of its own (objectstack#39374).
  if (editor === 'builder' && edit.draft && authoredAtOpen) {
    return (
      <DrillNavigationProvider value={drillNavigation}>
        <ReportBuilderHost
          initial={authoredAtOpen}
          servedText={edit.servedText}
          languageNote={edit.languageNote}
          staged={{ draft: edit.draft, update: edit.update }}
          headerActions={(customizationMark || studioReturnButton) && <>{customizationMark}{studioReturnButton}</>}
          dataSource={dataSource}
          onDrill={handleDatasetDrill}
        />
        {drillDrawer}
      </DrillNavigationProvider>
    );
  }

  return (
    <DrillNavigationProvider value={drillNavigation}>
    <div className="flex flex-col h-full overflow-hidden bg-background">
      {/* objectstack#36111 — the console page header every list and
          dashboard draws: the report's name, its description behind the
          info icon (objectstack#43766), and the report's 「Edit」 (the design mode with this
          report selected, objectstack#39374, not Studio) as its action. The
          shell's top-right group follows the action where the shell turns
          it on. */}
      <PageHeader
        title={heading}
        subtitle={description || undefined}
        icon={<BarChart3 className="h-4 w-4" />}
        badge={customizationMark}
        actions={edit.offered || studioReturnButton ? (
          <div className="flex items-center gap-2">
          {edit.offered && (
          <button
            type="button"
            onClick={() => { edit.open(); }}
            className="inline-flex items-center gap-1.5 rounded-md border border-input bg-background px-2.5 py-1.5 text-xs font-medium text-muted-foreground shadow-sm hover:bg-accent hover:text-accent-foreground"
            data-testid="report-edit-button"
          >
            <Pencil className="h-3.5 w-3.5" />
            {t('common.edit')}
          </button>
          )}
          {studioReturnButton}
          </div>
        ) : undefined}
      />

      {/* objectstack#39374 — selected under the mode, but not designable
          here: drawn read-only, with why (refused at selection, not at Save). */}
      {edit.refusal && (
        <div
          role="status"
          className="flex items-start gap-2 border-b bg-muted/40 px-3 py-2 text-sm text-muted-foreground sm:px-4"
          data-testid="report-design-refused"
        >
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{edit.refusal}</span>
        </div>
      )}

      <div className="flex-1 overflow-hidden flex flex-col sm:flex-row relative">
         <div className="flex-1 min-w-0 overflow-auto p-4 sm:p-6 lg:p-8 bg-muted/5">
             {/* The card is as tall as the report (objectui#11694). It carried
                 `min-h-150` (37.5rem), leaving a five-row table in a mostly
                 empty frame; nothing inside needs it: the loading and
                 not-found states return before this card is drawn, the
                 Suspense fallback and the renderer's own fetch states size to
                 their text, and the embedded chart has a fixed plot height. */}
             <div className="w-full shadow-sm border rounded-lg sm:rounded-xl bg-background overflow-hidden">
                 <Suspense fallback={<div className="p-8 text-sm text-muted-foreground">{t('common.loading', { defaultValue: 'Loading…' })}</div>}>
                   <div className="p-4 sm:p-6">
                     <ReportRenderer schema={previewReport} dataSource={dataSource as any} rows={reportRuntimeData} onDrill={handleDatasetDrill} />
                   </div>
                 </Suspense>
             </div>
         </div>

         {/* Right-side config panel for a joined or pre-dataset report — the
             studio's spec-driven report inspector, hosted locally in
             app-shell (see ReportConfigPanel). */}
         <ServedReportTextContext.Provider value={edit.servedText}>
         <ReportConfigPanel
           open={editor === 'panel'}
           draft={edit.draft}
           languageNote={edit.languageNote}
           namesTranslated={edit.namesTranslated}
           onPatch={edit.patch}
           readOnly={designMode?.saving ?? false}
         />
         </ServedReportTextContext.Provider>

         <MetadataPanel
            open={showDebug}
            sections={[{ title: 'Report Configuration', data: previewReport }]}
         />
      </div>
    </div>
    {drillDrawer}
    </DrillNavigationProvider>
  );
}
