// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ReportBuilder — the one page a report is built on, new or existing
 * (objectstack#36374, board 49 figure 3).
 *
 * Left: the report drawn live. Right: five settings, top to bottom — report
 * type, data source (with 「+ Filter」 under it, objectstack#36645), measure,
 * grouping, chart — and, where the host offers dimensions for it, what the
 * report's reader may filter by (objectstack#46552). There is no "Generate"
 * button: every pick rewrites the report document (`reportBuilderModel.ts`) and the
 * preview draws it again. Picking a data source draws a number at once (the
 * dataset's count measure, no grouping). While a required piece is missing the
 * preview says what it is, where the chart would be, and that section's picker
 * opens by itself.
 *
 * The builder holds no state of its own beyond which picker is open: the host
 * owns the report document, reads the dataset catalog and the bound dataset's
 * members, and owns Save / Discard / Close. That is what lets two hosts share
 * it — the report page's 「Edit」 and the new-report page — and keeps the
 * network out of this package (the catalog hooks live with the metadata
 * client in the console).
 *
 * The name and description boxes are host-controlled too: what a box shows
 * and what an edit stores depend on the served translation of the report's
 * text, which only the host can read (objectstack#35008, #36373).
 *
 * @module
 */

import * as React from 'react';
import { BarChart3, Hash, LineChart, PieChart, Plus, Table2, X, Loader2 } from 'lucide-react';
import {
  Button,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from '@object-ui/components';
import { useSafeTranslate } from '@object-ui/i18n';
import { DatasetReportRenderer, type DatasetDrillArgs } from '../DatasetReportRenderer';
import {
  REPORT_BUILDER_CHART_TYPES,
  boundDataset,
  chartSplits,
  offersHideSubtotals,
  offersShowEmptyGroups,
  chartTakesTargetLine,
  fillDefaults,
  hidesSubtotals,
  hidesZeroRows,
  missingPiece,
  pickChartType,
  pickDataset,
  pickGrouping,
  pickMeasure,
  readerFilterNames,
  selectedChartType,
  selectedGrouping,
  selectedMeasure,
  setHideSubtotals,
  setHideZeroRows,
  setReaderFilters,
  setShowValues,
  setShowEmptyGroups,
  setTargetLine,
  showsEmptyGroups,
  targetLine,
  type ReportBuilderDataset,
  type ReportBuilderDimension,
  type ReportBuilderMembers,
  type ReportBuilderSection,
  type ReportDraft,
} from './reportBuilderModel';

/** One host-controlled text box in the builder's header. */
export interface ReportBuilderTextBox {
  value: string;
  onChange: (next: string) => void;
  /** A line under the box (the host's served-translation note). */
  note?: React.ReactNode;
}

export interface ReportBuilderProps {
  /** The report document being built — the host's buffer. */
  report: ReportDraft;
  /** Every edit: the next report document. */
  onChange: (next: ReportDraft) => void;
  /** The report's name box. */
  name: ReportBuilderTextBox;
  /** The report's description box. */
  description: ReportBuilderTextBox;
  /** The datasets the data source offers. */
  datasets: ReportBuilderDataset[];
  datasetsLoading?: boolean;
  /** The bound dataset's members; `undefined` while not read (or nothing is bound). */
  members?: ReportBuilderMembers;
  membersLoading?: boolean;
  /** A line the host could not read the catalog or the members with. */
  catalogError?: string;
  /**
   * The report filter under the data source (「+ Filter」, objectstack#36645):
   * the report's `runtimeFilter` on the bound dataset. Host-controlled like
   * the name box — the filterable fields are the dataset object's, and the
   * filter's conversion to and from the spec's `FilterCondition` is the
   * console's one shared bridge, so neither is read in this package. Drawn
   * only while a data source is bound; absent, the builder offers no filter.
   */
  filter?: React.ReactNode;
  /**
   * The bound dataset's dimensions the report's reader may be given a filter
   * on (the report's `userFilters`, objectstack#46552). Which ones qualify
   * depends on the object's field types and is the host's rule, so the builder
   * lists what it is handed and judges none. Absent, no reader filters section
   * is drawn.
   */
  readerFilterDimensions?: ReportBuilderDimension[];
  /** The host has not judged every dimension yet: the picker waits, so nothing is offered that then goes away. */
  readerFilterDimensionsLoading?: boolean;
  /**
   * The host's block under the data source picker while the catalog offers no
   * source the host can recommend (objectstack#39413): the console explains
   * datasets there and offers to create one. `pickSource` binds a data source
   * as a pick in the picker does. While it is drawn, the data source picker
   * does not open by itself over it.
   */
  emptySource?: (pickSource: (dataset: string) => void) => React.ReactNode;
  /**
   * Save: resolves once the host has written (or refused) the report. Absent,
   * with `onDiscard` and `onClose`, where a host saves the report elsewhere (the
   * console's design mode, whose bar is the one Save/Cancel, objectstack#39374):
   * the header then draws none of the three.
   */
  onSave?: () => void | Promise<unknown>;
  /** Discard: put the report back as it was when the builder opened. Absent, no Discard is drawn. */
  onDiscard?: () => void;
  /** Close the builder. Absent, no close button is drawn. */
  onClose?: () => void;
  /** Whether the report differs from where it started (Discard is off when not). */
  dirty?: boolean;
  saving?: boolean;
  /** A host notice above the preview (a pending draft, a refusal). */
  banner?: React.ReactNode;
  /**
   * The host's controls at the header's end, after Save (the console's
   * help and 「Ask AI」 buttons, objectstack#37858): the builder owns its top
   * bar, so the host draws them here rather than over it.
   */
  headerEnd?: React.ReactNode;
  dataSource?: unknown;
  /** The preview's drill sink (「View details」). */
  onDrill?: (args: DatasetDrillArgs) => void;
  className?: string;
}

const CHART_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  bar: BarChart3,
  line: LineChart,
  donut: PieChart,
  metric: Hash,
  table: Table2,
};

/** Radix Select refuses an empty item value, so "no grouping" is a sentinel. */
const NONE = '__none__';

function Section({
  title,
  children,
  testId,
  sectionRef,
}: {
  title: string;
  children: React.ReactNode;
  testId: string;
  sectionRef?: React.Ref<HTMLElement>;
}) {
  return (
    <section ref={sectionRef} className="flex flex-col gap-2" data-testid={testId}>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

export function ReportBuilder({
  report,
  onChange,
  name,
  description,
  datasets,
  datasetsLoading,
  members,
  membersLoading,
  catalogError,
  filter,
  readerFilterDimensions,
  readerFilterDimensionsLoading,
  emptySource,
  onSave,
  onDiscard,
  onClose,
  dirty,
  saving,
  banner,
  headerEnd,
  dataSource,
  onDrill,
  className,
}: ReportBuilderProps) {
  const tt = useSafeTranslate();
  const dataset = boundDataset(report);
  const measure = selectedMeasure(report);
  const grouping = selectedGrouping(report);
  const chartType = selectedChartType(report);
  const readyMembers = membersLoading ? undefined : members;
  // Judged on the report as it stands once the dataset's default measure
  // lands (the effect below), so a just-picked dataset never opens the
  // measure picker for the one render before its count measure is filled.
  const missing = missingPiece(readyMembers ? fillDefaults(report, readyMembers) : report, readyMembers);

  // The one open picker. A missing piece opens its section's picker by
  // itself, once per missing piece: closing it leaves it closed until the
  // next piece goes missing.
  const [openPicker, setOpenPicker] = React.useState<ReportBuilderSection | 'grouping2' | null>(null);
  const missingKey = missing ? `${missing.section}:${missing.reason}` : '';
  const sourceExplained = !!emptySource;
  React.useEffect(() => {
    if (!missing) return;
    if (missing.reason === 'noMeasures') return;
    // The host's explanation under the source picker is read first: the
    // picker stays shut over it, and one it opened by itself is shut.
    if (missing.section === 'source' && sourceExplained) {
      setOpenPicker((open) => (open === 'source' ? null : open));
      return;
    }
    setOpenPicker(missing.section);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missingKey, sourceExplained]);
  // A source the host's block creates is bound to the report as it stands
  // then, not as it stood when the block was drawn.
  const reportRef = React.useRef(report);
  reportRef.current = report;
  // Another data source drops the reader filters with the rest of what the old
  // one named. They are drawn far from the picker, so the loss is said under
  // it, for as long as that source is bound and no filter is picked again.
  const readerFilters = readerFilterNames(report);
  const [filtersClearedFor, setFiltersClearedFor] = React.useState<string | null>(null);
  const pickSource = React.useCallback(
    (next: string) => {
      const current = reportRef.current;
      const from = boundDataset(current);
      if (next !== from) {
        const lost = readerFilterNames(current).length > 0;
        setFiltersClearedFor((cleared) => (lost || (cleared !== null && cleared === from) ? next : null));
      }
      onChange(pickDataset(current, next, undefined));
    },
    [onChange],
  );
  const hasReaderFilters = readerFilters.length > 0;
  React.useEffect(() => {
    if (hasReaderFilters) setFiltersClearedFor(null);
  }, [hasReaderFilters]);
  const filtersCleared = !!dataset && filtersClearedFor === dataset && !hasReaderFilters;
  const pickerProps = (section: ReportBuilderSection | 'grouping2') => ({
    open: openPicker === section,
    onOpenChange: (open: boolean) => setOpenPicker(open ? section : null),
  });

  // A dataset is picked before its members are read, so its default measure
  // lands once they arrive (the host hands in the BOUND dataset's members).
  React.useEffect(() => {
    if (membersLoading || !members) return;
    const next = fillDefaults(report, members);
    if (next !== report) onChange(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [members, membersLoading, dataset]);

  // The second-layer picker shows while the report has a second layer, or
  // once 「Add another layer」 was pressed and before one is picked.
  const [secondLayerAsked, setShowSecondLayer] = React.useState(false);
  const showSecondLayer = secondLayerAsked || !!grouping.second;

  const measures = members?.measures ?? [];
  const dimensions = members?.dimensions ?? [];
  const textOf = (item: { name: string; label?: string }) => item.label || item.name;
  const readerFilterId = React.useId();
  const addableFilters = (readerFilterDimensions ?? []).filter((d) => !readerFilters.includes(d.name));
  const readerFiltersLoading = !!membersLoading || !!readerFilterDimensionsLoading;
  // Removing a filter, or picking the last one on offer, takes away the control
  // that had the focus. After a removal it moves to the next row's button, else
  // to the picker, else to the last row's button. After the last pick it moves
  // to the new row and not to a button: the Enter that picked is still being
  // pressed, and would press the button too.
  const readerFiltersRef = React.useRef<HTMLElement>(null);
  const filterFocus = React.useRef<{ removedAt: number } | { picked: true } | null>(null);
  React.useEffect(() => {
    const focus = filterFocus.current;
    if (!focus || !readerFiltersRef.current) return;
    filterFocus.current = null;
    const rows = [...readerFiltersRef.current.querySelectorAll<HTMLElement>('li')];
    if ('picked' in focus) {
      if (addableFilters.length === 0) rows[rows.length - 1]?.focus();
      return;
    }
    const buttonOf = (row: HTMLElement | undefined) => row?.querySelector('button');
    (buttonOf(rows[focus.removedAt]) ?? readerFiltersRef.current.querySelector<HTMLElement>('[role="combobox"]') ?? buttonOf(rows[rows.length - 1]))?.focus();
  });
  const target = targetLine(report);
  const showValues = !!(report.chart && (report.chart as Record<string, unknown>).showDataLabels);

  const chartLabel = (type: string) =>
    tt(`report.builder.chart.${type}`, type);

  return (
    <div
      className={`flex h-full min-h-0 flex-col bg-background ${className ?? ''}`}
      data-testid="report-builder"
      data-report-name={typeof report.name === 'string' ? report.name : undefined}
    >
      {/* Header: close, the name and its description, then Discard / Save and the host's end controls (the first three only where the host hands them in). */}
      <header className="flex items-start gap-3 border-b px-4 py-3">
        {onClose && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="mt-0.5 h-8 w-8 shrink-0"
          onClick={onClose}
          aria-label={tt('report.builder.close', 'Close')}
          data-testid="report-builder-close"
        >
          <X className="h-4 w-4" />
        </Button>
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <Input
            value={name.value}
            onChange={(e) => name.onChange(e.target.value)}
            placeholder={tt('report.builder.namePlaceholder', 'Untitled report')}
            aria-label={tt('report.builder.name', 'Report name')}
            className="h-8 border-transparent px-1 text-base font-semibold shadow-none hover:border-input focus-visible:border-input"
            data-testid="report-builder-name"
          />
          {name.note}
          <Input
            value={description.value}
            onChange={(e) => description.onChange(e.target.value)}
            placeholder={tt('report.builder.descriptionPlaceholder', 'Add a description')}
            aria-label={tt('report.builder.description', 'Description')}
            className="h-7 border-transparent px-1 text-sm text-muted-foreground shadow-none hover:border-input focus-visible:border-input"
            data-testid="report-builder-description"
          />
          {description.note}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {onDiscard && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onDiscard}
            disabled={!dirty || saving}
            data-testid="report-builder-discard"
          >
            {tt('report.builder.discard', 'Discard')}
          </Button>
          )}
          {onSave && (
          <Button
            type="button"
            size="sm"
            onClick={() => { void onSave(); }}
            disabled={saving || !!missing}
            data-testid="report-builder-save"
          >
            {saving ? <Loader2 className="me-1.5 h-3.5 w-3.5 animate-spin" /> : null}
            {tt('report.builder.save', 'Save')}
          </Button>
          )}
          {headerEnd}
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {/* The live picture. Stacked on a phone it keeps a share of the height of its own and the settings scroll under it, so a setting is changed with the report in sight (objectstack#47698). */}
        <main className="h-2/5 min-h-48 min-w-0 shrink-0 overflow-auto bg-muted/5 p-4 sm:p-6 md:h-auto md:min-h-0 md:flex-1" data-testid="report-builder-preview">
          {banner}
          <div className="rounded-lg border bg-background p-4 shadow-sm sm:p-6">
            {dataset && membersLoading && !measure ? (
              <div className="flex min-h-64 items-center justify-center" data-testid="report-builder-loading">
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              </div>
            ) : missing ? (
              <div
                role="status"
                className="flex min-h-64 flex-col items-center justify-center gap-2 text-center"
                data-testid="report-builder-missing"
                data-missing={missing.reason}
              >
                <BarChart3 className="h-8 w-8 text-muted-foreground/60" />
                <p className="text-sm font-medium text-muted-foreground">
                  {tt(`report.builder.missing.${missing.reason}`, missing.reason)}
                </p>
              </div>
            ) : (
              <DatasetReportRenderer
                report={report as never}
                dataSource={dataSource}
                onDrill={onDrill}
                foldTableUnderChart
              />
            )}
          </div>
        </main>

        {/* The five settings, and the reader's filters. */}
        <aside
          className="flex min-h-0 w-full flex-1 flex-col gap-5 overflow-auto border-t p-4 md:w-80 md:flex-none md:border-s md:border-t-0"
          aria-label={tt('report.builder.settings', 'Report settings')}
          data-testid="report-builder-settings"
        >
          <Section title={tt('report.builder.type.label', 'Report type')} testId="report-builder-type">
            <Select value="snapshot" {...pickerProps('type')}>
              <SelectTrigger className="h-9" data-testid="report-builder-type-trigger">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="snapshot">{tt('report.builder.type.snapshot', 'Current state')}</SelectItem>
              </SelectContent>
            </Select>
          </Section>

          <Section title={tt('report.builder.source.label', 'Data source')} testId="report-builder-source">
            <Select
              value={dataset || undefined}
              onValueChange={pickSource}
              {...pickerProps('source')}
            >
              <SelectTrigger className="h-9" data-testid="report-builder-source-trigger">
                <SelectValue placeholder={tt('report.builder.source.placeholder', 'Choose a data source')} />
              </SelectTrigger>
              <SelectContent>
                {datasetsLoading ? (
                  <div className="px-2 py-1.5 text-sm text-muted-foreground">
                    {tt('report.builder.source.loading', 'Loading data sources…')}
                  </div>
                ) : datasets.length === 0 && !dataset ? (
                  <div className="px-2 py-1.5 text-sm text-muted-foreground">
                    {tt('report.builder.source.none', 'No data sources yet')}
                  </div>
                ) : null}
                {datasets.map((d) => (
                  <SelectItem key={d.name} value={d.name} data-testid={`report-builder-source-option-${d.name}`}>
                    {textOf(d)}
                  </SelectItem>
                ))}
                {dataset && !datasets.some((d) => d.name === dataset) ? (
                  <SelectItem value={dataset}>{dataset}</SelectItem>
                ) : null}
              </SelectContent>
            </Select>
            {catalogError ? <p className="text-xs text-destructive">{catalogError}</p> : null}
            {/* Always there, so that a screen reader hears its text arrive. */}
            <p
              role="status"
              className={filtersCleared ? 'text-xs text-muted-foreground' : 'sr-only'}
              data-testid="report-builder-reader-filters-cleared"
            >
              {filtersCleared
                ? tt('report.builder.readerFilters.cleared', 'The reader filters were removed, because they belonged to the previous data source.')
                : null}
            </p>
            {emptySource ? <div data-testid="report-builder-empty-source">{emptySource(pickSource)}</div> : null}
            {dataset && filter ? <div data-testid="report-builder-filter">{filter}</div> : null}
          </Section>

          <Section title={tt('report.builder.measure.label', 'Measure')} testId="report-builder-measure">
            <Select
              value={measure || undefined}
              onValueChange={(next) => onChange(pickMeasure(report, next, members))}
              disabled={!dataset}
              {...pickerProps('measure')}
            >
              <SelectTrigger className="h-9" data-testid="report-builder-measure-trigger">
                <SelectValue placeholder={tt('report.builder.measure.placeholder', 'Choose a measure')} />
              </SelectTrigger>
              <SelectContent>
                {measures.map((m) => (
                  <SelectItem key={m.name} value={m.name} data-testid={`report-builder-measure-option-${m.name}`}>
                    {textOf(m)}
                  </SelectItem>
                ))}
                {measure && !measures.some((m) => m.name === measure) ? (
                  <SelectItem value={measure}>{measure}</SelectItem>
                ) : null}
              </SelectContent>
            </Select>
          </Section>

          <Section title={tt('report.builder.grouping.label', 'Group by')} testId="report-builder-grouping">
            <Select
              value={grouping.first || NONE}
              onValueChange={(next) =>
                onChange(pickGrouping(report, next === NONE ? '' : next, next === NONE ? '' : grouping.second, members))
              }
              disabled={!dataset}
              {...pickerProps('grouping')}
            >
              <SelectTrigger className="h-9" data-testid="report-builder-grouping-trigger">
                <SelectValue placeholder={tt('report.builder.grouping.placeholder', 'Choose a field')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>{tt('report.builder.grouping.none', 'No grouping')}</SelectItem>
                {dimensions.map((d) => (
                  <SelectItem key={d.name} value={d.name} data-testid={`report-builder-grouping-option-${d.name}`}>
                    {textOf(d)}
                  </SelectItem>
                ))}
                {grouping.first && !dimensions.some((d) => d.name === grouping.first) ? (
                  <SelectItem value={grouping.first}>{grouping.first}</SelectItem>
                ) : null}
              </SelectContent>
            </Select>
            {grouping.first && showSecondLayer ? (
              <div className="flex items-center gap-1.5">
                <Select
                  value={grouping.second || undefined}
                  onValueChange={(next) => onChange(pickGrouping(report, grouping.first, next, members))}
                  {...pickerProps('grouping2')}
                >
                  <SelectTrigger className="h-9" data-testid="report-builder-grouping2-trigger">
                    <SelectValue placeholder={tt('report.builder.grouping.placeholder', 'Choose a field')} />
                  </SelectTrigger>
                  <SelectContent>
                    {dimensions
                      .filter((d) => d.name !== grouping.first)
                      .map((d) => (
                        <SelectItem key={d.name} value={d.name}>
                          {textOf(d)}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 shrink-0"
                  aria-label={tt('report.builder.grouping.removeLayer', 'Remove this layer')}
                  onClick={() => {
                    setShowSecondLayer(false);
                    if (grouping.second) onChange(pickGrouping(report, grouping.first, '', members));
                  }}
                  data-testid="report-builder-grouping2-remove"
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
            ) : grouping.first ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 w-fit px-1.5 text-xs text-muted-foreground"
                onClick={() => {
                  setShowSecondLayer(true);
                  setOpenPicker('grouping2');
                }}
                data-testid="report-builder-grouping-add-layer"
              >
                <Plus className="me-1 h-3.5 w-3.5" />
                {tt('report.builder.grouping.addLayer', 'Add another layer')}
              </Button>
            ) : null}
            {offersHideSubtotals(report) ? (
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="report-builder-hide-subtotals" className="text-sm font-normal">
                  {tt('report.builder.grouping.hideSubtotals', 'Hide subtotals')}
                </Label>
                <Switch
                  id="report-builder-hide-subtotals"
                  checked={hidesSubtotals(report)}
                  onCheckedChange={(on) => onChange(setHideSubtotals(report, on))}
                  data-testid="report-builder-hide-subtotals"
                />
              </div>
            ) : null}
            {grouping.first ? (
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="report-builder-hide-zero-rows" className="text-sm font-normal">
                  {tt('report.builder.grouping.hideZeroRows', 'Hide rows where every number is 0')}
                </Label>
                <Switch
                  id="report-builder-hide-zero-rows"
                  checked={hidesZeroRows(report)}
                  onCheckedChange={(on) => onChange(setHideZeroRows(report, on))}
                  data-testid="report-builder-hide-zero-rows"
                />
              </div>
            ) : null}
          </Section>

          <Section title={tt('report.builder.chart.label', 'Chart')} testId="report-builder-chart">
            <div className="grid grid-cols-5 gap-1" role="radiogroup" aria-label={tt('report.builder.chart.label', 'Chart')}>
              {REPORT_BUILDER_CHART_TYPES.map((type) => {
                const Icon = CHART_ICONS[type];
                const active = chartType === type;
                return (
                  <button
                    key={type}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={!dataset}
                    onClick={() => onChange(pickChartType(report, type, members))}
                    className={`flex flex-col items-center gap-1 rounded-md border px-1 py-2 text-[11px] leading-none transition-colors disabled:opacity-50 ${
                      active ? 'border-primary bg-primary/5 text-foreground' : 'border-input text-muted-foreground hover:bg-accent'
                    }`}
                    data-testid={`report-builder-chart-${type}`}
                  >
                    <Icon className="h-4 w-4" />
                    {chartLabel(type)}
                  </button>
                );
              })}
            </div>
            {chartType !== 'table' && chartType !== 'metric' ? (
              <div className="flex items-center justify-between gap-2 pt-1">
                <Label htmlFor="report-builder-show-values" className="text-sm font-normal">
                  {tt('report.builder.chart.showValues', 'Show values')}
                </Label>
                <Switch
                  id="report-builder-show-values"
                  checked={showValues}
                  onCheckedChange={(on) => onChange(setShowValues(report, on))}
                  data-testid="report-builder-show-values"
                />
              </div>
            ) : null}
            {offersShowEmptyGroups(report, members) ? (
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="report-builder-show-empty-groups" className="text-sm font-normal">
                  {tt('report.builder.chart.showEmptyGroups', 'Show groups with no records')}
                </Label>
                <Switch
                  id="report-builder-show-empty-groups"
                  checked={showsEmptyGroups(report)}
                  onCheckedChange={(on) => onChange(setShowEmptyGroups(report, on))}
                  data-testid="report-builder-show-empty-groups"
                />
              </div>
            ) : null}
            {chartTakesTargetLine(chartType) ? (
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="report-builder-target" className="text-sm font-normal">
                  {tt('report.builder.chart.targetLine', 'Target line')}
                </Label>
                <Input
                  id="report-builder-target"
                  type="number"
                  inputMode="decimal"
                  className="h-8 w-28"
                  value={target === undefined ? '' : String(target)}
                  onChange={(e) => {
                    const raw = e.target.value.trim();
                    const value = raw === '' ? undefined : Number(raw);
                    onChange(setTargetLine(report, value, tt('report.builder.chart.targetLabel', 'Target')));
                  }}
                  data-testid="report-builder-target"
                />
              </div>
            ) : null}
            {grouping.second && !chartSplits(chartType) && chartType !== 'table' ? (
              <p className="text-xs text-muted-foreground" data-testid="report-builder-second-layer-note">
                {tt('report.builder.chart.secondLayerTableOnly', 'This chart draws the first grouping; the second is in the computed values.')}
              </p>
            ) : null}
          </Section>

          {dataset && readerFilterDimensions ? (
            <Section title={tt('report.builder.readerFilters.label', 'Reader filters')} testId="report-builder-reader-filters" sectionRef={readerFiltersRef}>
              {hasReaderFilters ? (
                <ul className="flex flex-col gap-1.5">
                  {readerFilters.map((filterName, index) => (
                    <li
                      key={filterName}
                      tabIndex={-1}
                      className="flex h-9 items-center gap-2 rounded-md border border-input ps-3 pe-0.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      data-testid={`report-builder-reader-filter-${filterName}`}
                    >
                      <span id={`${readerFilterId}-${filterName}`} className="min-w-0 flex-1 truncate">
                        {textOf(dimensions.find((d) => d.name === filterName) ?? { name: filterName })}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 shrink-0"
                        id={`${readerFilterId}-${filterName}-remove`}
                        aria-label={tt('report.builder.readerFilters.remove', 'Remove this filter')}
                        aria-labelledby={`${readerFilterId}-${filterName}-remove ${readerFilterId}-${filterName}`}
                        onClick={() => {
                          filterFocus.current = { removedAt: index };
                          onChange(setReaderFilters(report, readerFilters.filter((n) => n !== filterName)));
                        }}
                        data-testid={`report-builder-reader-filter-${filterName}-remove`}
                      >
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : null}
              {readerFiltersLoading || addableFilters.length > 0 ? (
                // Always empty: a pick adds to the list above and the picker is ready for the next.
                <Select
                  value=""
                  onValueChange={(next) => {
                    filterFocus.current = { picked: true };
                    onChange(setReaderFilters(report, [...readerFilters, next]));
                  }}
                  disabled={readerFiltersLoading}
                >
                  <SelectTrigger
                    className="h-9"
                    aria-label={tt('report.builder.readerFilters.add', 'Add a filter')}
                    data-testid="report-builder-reader-filter-add"
                  >
                    <SelectValue placeholder={tt('report.builder.readerFilters.add', 'Add a filter')} />
                  </SelectTrigger>
                  <SelectContent>
                    {addableFilters.map((d) => (
                      <SelectItem key={d.name} value={d.name} data-testid={`report-builder-reader-filter-option-${d.name}`}>
                        {textOf(d)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : null}
              <p className="text-xs text-muted-foreground" data-testid="report-builder-reader-filters-hint">
                {!readerFiltersLoading && !catalogError && readerFilterDimensions.length === 0 && !hasReaderFilters
                  ? tt('report.builder.readerFilters.none', 'This data source has no grouping that points to records, so there is nothing to filter by.')
                  : tt(
                      'report.builder.readerFilters.hint',
                      'What people can filter this report by when they read it. Only groupings that point to records are listed. If the records have a Tree field, a choice includes everything below it. Nothing they choose is saved.',
                    )}
              </p>
            </Section>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
