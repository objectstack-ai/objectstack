// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The report's period — `ReportSchema.dateRange` (ruling 6408567749 on
 * objectstack-ai/objectstack#25873, letter B; the spec half is #26548).
 *
 * A report that declares `dateRange` draws a date-range chip above its body
 * and runs every dataset query it makes inside the chosen window. The
 * renderer contract is the TSDoc on `ReportSchema.dateRange`:
 *
 * - The active window rides the dataset query as ONE
 *   `selection.timeDimensions` entry, `{ dimension, dateRange }`, with no
 *   `granularity`: a filter window, not a bucket, ANDed by the server with
 *   `runtimeFilter` and the dataset's own filter. Bucketing stays on the
 *   dimension's `dateGranularity` and the report's `rows` / `columns`.
 * - A preset goes on the wire BY NAME and the server resolves it (in the
 *   request's time zone, against one "now" for the whole query); a custom pick
 *   goes as `[start, end]`. Nothing here turns a preset into dates.
 * - A custom pick naming ONE end is not a window the entry can state (its array
 *   is two bounds), so it goes out as a filter: `$gte` the start or `$lte` the
 *   end, joined to the `runtimeFilter` of every query the report makes. The
 *   server reads its day by the same whole-day rule as a window's end. It is
 *   keyed by the OBJECT FIELD the dimension reads, which is what a
 *   `runtimeFilter` and a drill list are keyed by, so the dataset definition is
 *   read for it, and only then, when the report declares its `dimension`.
 * - `defaultRange` / `allowCustomRange` are the dashboard's declaration
 *   verbatim, so the chip offers the dashboard's preset list
 *   (`DATE_RANGE_PRESETS`) under the dashboard's labels
 *   (`dashboard.filters.range.*`). `custom` as the default is the spec's
 *   "open the picker, no window" sentinel.
 * - `dimension` names a dataset dimension declaring `type: 'date'`. Omitted,
 *   the dataset's ONE such dimension is used; the dataset definition is read
 *   to find it. Zero or several is an authoring error the
 *   `validate-report-date-range` lint rule refuses at build and publish; a
 *   stored document that still reaches here gets that error drawn in place of
 *   the report, never an unwindowed table under a period chip.
 *
 * A report WITHOUT `dateRange` is untouched: no chip, no dataset-definition
 * read, and the selection it posts is byte-identical to before.
 */

import * as React from 'react';
import { CalendarIcon } from 'lucide-react';
import {
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from '@object-ui/components';
import { DATE_RANGE_PRESETS } from '@object-ui/core';
import { useObjectTranslation, useSafeTranslate } from '@object-ui/i18n';
import { SchemaRendererContext } from '@object-ui/react';

/** `ReportSchema.dateRange`, as it arrives on a stored report. */
export interface ReportDateRangeDeclaration {
  dimension?: string;
  defaultRange?: string;
  allowCustomRange?: boolean;
}

/** One `DatasetSelection.timeDimensions` entry: the report's active window. */
export interface ReportTimeWindow {
  dimension: string;
  dateRange: string | [string, string];
}

/**
 * The comparison the viewer turned on beside the chip (objectstack#36645): the
 * dataset contract's `DatasetSelection.compareTo`, always the equal-length
 * window just before the active one, shifted on the window's own dimension.
 */
export interface ReportCompareTo {
  kind: 'previousPeriod';
  dimension: string;
}

/** What the viewer picked on the chip. */
export type ReportPeriod =
  | { kind: 'all' }
  | { kind: 'preset'; preset: string }
  | { kind: 'custom'; from?: string; to?: string };

/** The spec's default for an absent `defaultRange` (`ReportSchema.dateRange`). */
const SPEC_DEFAULT_RANGE = 'this_month';
/** Sentinels for the Select (Radix Select forbids empty values). */
const ALL_VALUE = '__all__';
const CUSTOM_VALUE = '__custom__';

/** The declaration, when the report carries one; anything else is no declaration. */
export function readDateRangeDeclaration(value: unknown): ReportDateRangeDeclaration | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value as ReportDateRangeDeclaration;
}

/** The period the report opens on: `defaultRange`, or the spec's `this_month`. */
export function initialReportPeriod(decl: ReportDateRangeDeclaration): ReportPeriod {
  const range = typeof decl.defaultRange === 'string' ? decl.defaultRange : SPEC_DEFAULT_RANGE;
  if (range === 'custom') return { kind: 'custom' };
  return { kind: 'preset', preset: range };
}

/**
 * The window a period puts on the wire, or `undefined` for none: All time, and
 * a custom pick that does not name both ends. A pick naming one end is
 * {@link reportOpenEndedFilter}'s; one naming neither filters nothing (`custom`
 * opens the picker with no window).
 */
export function reportTimeWindow(dimension: string, period: ReportPeriod): ReportTimeWindow | undefined {
  if (period.kind === 'preset') return { dimension, dateRange: period.preset };
  if (period.kind === 'custom' && period.from && period.to) {
    return { dimension, dateRange: [period.from, period.to] };
  }
  return undefined;
}

/** Whether the period is a custom pick naming exactly one of its two ends. */
export function isOpenEndedPeriod(period: ReportPeriod | undefined): boolean {
  return period?.kind === 'custom' && !!period.from !== !!period.to;
}

/**
 * The filter a custom pick naming one end puts on `field`, the object field the
 * window's dimension reads; `undefined` for every other period. The day goes as
 * picked: no time zone is calculated here.
 */
export function reportOpenEndedFilter(
  field: string,
  period: ReportPeriod,
): Record<string, unknown> | undefined {
  if (period.kind !== 'custom' || !isOpenEndedPeriod(period)) return undefined;
  return { [field]: period.from ? { $gte: period.from } : { $lte: period.to } };
}

export type ReportDateDimension =
  | { status: 'off' }
  /** `dimension` when the report declares one and only its field is being read. */
  | { status: 'loading'; dimension?: string }
  /** `field` is the object field the dimension reads, set once the definition was read. */
  | { status: 'ready'; dimension: string; field?: string }
  | { status: 'error'; message: string };

/** One `dimensions[]` entry of the dataset definition, as far as the period reads it. */
interface DatasetDimensionRead {
  name: string;
  type?: unknown;
  field?: unknown;
}

/**
 * The dataset dimension the window applies to: `dateRange.dimension` as
 * declared, or — omitted — the dataset's one `type: 'date'` dimension, read
 * from the dataset definition through the host's authenticated `apiFetch`
 * (the read `ObjectChart`'s dataset path makes).
 *
 * `needsField` asks for the object field that dimension reads too, for a period
 * naming one end ({@link reportOpenEndedFilter}). A declared dimension reads the
 * definition only then.
 *
 * `callerPackage` is the report's own served package: the definition is read
 * as that reader's (`?callerPackage=`, ADR-0150 D3), the same dataset the
 * report's queries resolve. A refusal (a `409` naming the candidates) is this
 * read's error, shown as the hook's error state; it is never retried bare.
 */
export function useReportDateDimension(
  dataset: string,
  decl: ReportDateRangeDeclaration | undefined,
  callerPackage?: string,
  needsField = false,
): ReportDateDimension {
  const { t } = useObjectTranslation();
  const apiFetch = React.useContext(SchemaRendererContext)?.apiFetch;
  const declared = typeof decl?.dimension === 'string' && decl.dimension ? decl.dimension : undefined;
  const needsRead = !!decl && !!dataset && (!declared || needsField);
  // The read's identity: another caller package may resolve another dataset.
  const readKey = `${callerPackage ?? ''}|${dataset}`;
  const [read, setRead] = React.useState<
    { key: string; dimensions: DatasetDimensionRead[] } | { key: string; failed: string } | null
  >(null);

  React.useEffect(() => {
    if (!needsRead) return;
    let cancelled = false;
    (async () => {
      try {
        const doFetch = apiFetch ?? fetch;
        const query = callerPackage ? `?${new URLSearchParams({ callerPackage })}` : '';
        const res = await doFetch(`/api/v1/meta/dataset/${encodeURIComponent(dataset)}${query}`, {
          headers: { accept: 'application/json' },
          credentials: 'include',
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const doc = await res.json();
        const def = doc?.item ?? doc?.data ?? doc;
        const dims: unknown[] = Array.isArray(def?.dimensions) ? def.dimensions : [];
        const dimensions = dims.filter((d): d is DatasetDimensionRead =>
          !!d && typeof (d as { name?: unknown }).name === 'string');
        if (!cancelled) setRead({ key: readKey, dimensions });
      } catch (e) {
        if (!cancelled) setRead({ key: readKey, failed: String((e as Error)?.message ?? e) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [needsRead, dataset, callerPackage, readKey, apiFetch]);

  if (!decl) return { status: 'off' };
  if (declared && !needsField) return { status: 'ready', dimension: declared };
  if (!read || read.key !== readKey) return { status: 'loading', dimension: declared };
  if ('failed' in read) {
    return {
      status: 'error',
      // A declared dimension was read for its field alone, so the sentence below
      // (it "names no dimension") would be false: the read's own reason is
      // drawn, as a refused dataset query's is.
      message: declared ? `${dataset}: ${read.failed}` : t('report.dateRange.datasetUnreadable', {
        defaultValue: 'This report’s date range names no dimension, and the “{{dataset}}” dataset could not be read to find its date dimension ({{reason}}).',
        dataset,
        reason: read.failed,
      }),
    };
  }
  const dateDimensions = read.dimensions.filter((d) => d.type === 'date').map((d) => d.name);
  const dimension = declared ?? (dateDimensions.length === 1 ? dateDimensions[0] : undefined);
  if (dimension) {
    const field = read.dimensions.find((d) => d.name === dimension)?.field;
    if (typeof field === 'string' && field) return { status: 'ready', dimension, field };
    // Without the field a one-ended period cannot be applied, and the report is
    // never drawn unfiltered under it.
    return needsField
      ? {
          status: 'error',
          message: t('report.dateRange.dimensionWithoutField', {
            defaultValue: 'The “{{dataset}}” dataset names no field for its date dimension “{{dimension}}”, so the report can’t be limited to this period.',
            dataset,
            dimension,
          }),
        }
      : { status: 'ready', dimension };
  }
  return {
    status: 'error',
    message: t('report.dateRange.noSingleDateDimension', {
      defaultValue: 'This report’s date range names no dimension, and the “{{dataset}}” dataset declares {{total}} date dimensions ({{found}}) where it needs exactly one. Name the date dimension in the report’s dateRange.dimension.',
      dataset,
      total: dateDimensions.length,
      found: dateDimensions.join(', ') || '—',
    }),
  };
}

/** The chip: All time, the dashboard's presets, and Custom… when allowed. */
export function ReportDateRangeControl({
  decl,
  value,
  onChange,
}: {
  decl: ReportDateRangeDeclaration;
  value: ReportPeriod;
  onChange: (next: ReportPeriod) => void;
}) {
  const tt = useSafeTranslate();
  const allowCustom = decl.allowCustomRange !== false;
  const presetLabel = (p: string) => tt(`dashboard.filters.range.${p}`, p.replace(/_/g, ' '));
  const selectValue = value.kind === 'all' ? ALL_VALUE : value.kind === 'custom' ? CUSTOM_VALUE : value.preset;
  const triggerText =
    value.kind === 'preset'
      ? presetLabel(value.preset)
      : value.kind === 'custom'
        ? value.from || value.to
          ? `${value.from ?? '…'} – ${value.to ?? '…'}`
          : tt('dashboard.filters.custom', 'Custom…')
        : tt('dashboard.filters.allTime', 'All time');
  const rangeLabel = tt('dashboard.filters.dateRange', 'Date range');

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="report-date-range">
      <Select
        value={selectValue}
        onValueChange={(v) => {
          if (v === ALL_VALUE) onChange({ kind: 'all' });
          else if (v === CUSTOM_VALUE) onChange({ kind: 'custom' });
          else onChange({ kind: 'preset', preset: v });
        }}
      >
        <SelectTrigger className="h-8 w-auto min-w-36 gap-1" aria-label={rangeLabel}>
          <CalendarIcon className="size-3.5 opacity-60" />
          <SelectValue placeholder={rangeLabel}>{triggerText}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL_VALUE}>{tt('dashboard.filters.allTime', 'All time')}</SelectItem>
          {DATE_RANGE_PRESETS.map((p) => (
            <SelectItem key={p} value={p}>{presetLabel(p)}</SelectItem>
          ))}
          {allowCustom && <SelectItem value={CUSTOM_VALUE}>{tt('dashboard.filters.custom', 'Custom…')}</SelectItem>}
        </SelectContent>
      </Select>
      {allowCustom && value.kind === 'custom' && (
        <>
          <Input
            type="date"
            className="h-8 w-auto"
            aria-label={tt('report.dateRange.from', 'From')}
            value={value.from ?? ''}
            onChange={(e) => onChange({ ...value, from: e.target.value || undefined })}
          />
          <Input
            type="date"
            className="h-8 w-auto"
            aria-label={tt('report.dateRange.to', 'To')}
            value={value.to ?? ''}
            onChange={(e) => onChange({ ...value, to: e.target.value || undefined })}
          />
        </>
      )}
    </div>
  );
}

/**
 * The chart types that draw a comparison as a second, muted series beside the
 * current one. A pie, donut or funnel has no second series to draw it as, a
 * single-series family (treemap, sankey) would read it as another group, and a
 * table type draws no chart at all, so none of those is offered the switch.
 */
const COMPARABLE_SERIES_CHART_TYPES: ReadonlySet<string> = new Set([
  'bar',
  'column',
  'horizontal-bar',
  'line',
  'area',
]);

/** The single-number chart types: they show the previous period's number under the current one. */
const COMPARABLE_SINGLE_VALUE_CHART_TYPES: ReadonlySet<string> = new Set(['metric', 'kpi']);

/**
 * Whether a report's embedded `chart` can draw "compare with the previous
 * period" (objectstack#36645) over a window on `windowDimension`.
 *
 * - A `seriesBy` split is excluded: its series are values of the split
 *   dimension, not the measure, so no one series pairs with the measure's
 *   earlier window.
 * - A series chart whose x axis IS the window's own date dimension is
 *   excluded. The earlier window is the same number of days just before the
 *   current one, and its date buckets pair with the current ones by position
 *   from each window's start; when the two windows split into a different
 *   number of buckets (a 31-day month against the 31 days before it, by
 *   month) the bars would pair with the wrong period. A category axis, or a
 *   single number, compares clean totals and stays offered.
 * - The window's dimension must be known: until it is, nothing is offered.
 */
export function reportChartComparable(
  chart: Record<string, unknown> | null | undefined,
  windowDimension: string | undefined,
): boolean {
  if (!chart || !windowDimension) return false;
  const type = chart.type;
  if (typeof type !== 'string') return false;
  if (COMPARABLE_SINGLE_VALUE_CHART_TYPES.has(type)) return true;
  if (!COMPARABLE_SERIES_CHART_TYPES.has(type)) return false;
  if (typeof chart.seriesBy === 'string' && chart.seriesBy) return false;
  return chart.xAxis !== windowDimension;
}

/**
 * The comparison a query carries: only while the switch is on AND the period
 * names a window. All time, or a custom pick missing an end, has no length to
 * step back by, so nothing is compared.
 */
export function reportCompareTo(on: boolean, window: ReportTimeWindow | undefined): ReportCompareTo | undefined {
  if (!on || !window) return undefined;
  return { kind: 'previousPeriod', dimension: window.dimension };
}

/**
 * 「Compare with previous period」 beside the period chip. Like the chip's own
 * pick it is the viewer's, never saved into the report. It is off, and cannot
 * be turned on, while the period names no window.
 */
export function ReportCompareToggle({
  checked,
  available,
  onChange,
}: {
  checked: boolean;
  /** Whether the active period names a window to compare with. */
  available: boolean;
  onChange: (next: boolean) => void;
}) {
  const tt = useSafeTranslate();
  const id = React.useId();
  return (
    <div className="flex items-center gap-2" data-testid="report-compare-previous">
      <Switch
        id={id}
        checked={checked && available}
        disabled={!available}
        onCheckedChange={(on) => onChange(on)}
        data-testid="report-compare-previous-switch"
      />
      <Label htmlFor={id} className={`text-sm font-normal ${available ? '' : 'text-muted-foreground'}`}>
        {tt('report.dateRange.comparePrevious', 'Compare with previous period')}
      </Label>
    </div>
  );
}
