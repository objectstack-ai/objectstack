// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * DashboardWidgetInspector — scoped property panel for the widget
 * selected inside <DashboardPreview>.
 *
 * Renders the per-widget form (title / type / data source / KPI value
 * / aggregate / color / layout size) for the widget identified by
 * `selection.id`. Patches are written back into `draft.widgets[i]`
 * (immutably) and emitted via `onPatch`, so live preview updates
 * instantly on the left side.
 *
 * The shape mirrors the WidgetPropertyPanel that ships in
 * @object-ui/plugin-designer's DashboardEditor — same fields, same
 * defaults, same enums — so users familiar with the standalone
 * designer feel at home here.
 */

import * as React from 'react';
import { ColorVariantPicker } from '../color-variant-field.js';
import { X } from 'lucide-react';
import {
  Button,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@object-ui/components';
import type { DashboardWidgetSchema, DashboardWidgetTypeName } from '@object-ui/types';
import { completeWidgetLayout, defaultWidgetPlacement } from '@object-ui/types';
import {
  DATE_RANGE_FILTER_NAME,
  resolveDashboardFilterDefs,
  columnIdentity,
  type DashboardFilterDef,
  type RegistryComponentMeta,
} from '@object-ui/core';
import type { MetadataInspectorProps } from '../inspector-registry.js';
import { t, tFormat } from '../i18n.js';
// The spec's `I18nLabel` resolver (new in @objectstack/spec 17.0.0-rc.6),
// aliased apart from objectui's same-named translation-KEY resolver.
import {
  CALENDAR_DATE_TYPES,
  INSTANT_TYPES,
  resolveI18nLabel as resolveInlineI18nLabel,
} from '@objectstack/spec/browser-safe';
// The two filter judgements the publish rule reads; `browser-safe` serves
// neither, so they come from the data entry.
import { filterOperatorFieldTypeFit, numberComparandFieldVerdict } from '@objectstack/spec/data';
// The WRITE-side twin of that resolver (objectui#5301) — see the Title field.
import { setLocalized } from '@object-ui/i18n';
import { InspectorCheckboxField, InspectorReorderButtons, moveArray } from './_shared.js';
import { InspectorComboField, type InspectorComboOption } from './InspectorComboField.js';
import {
  DatasetNamesEditor,
  datasetDimensionOptions,
  datasetMeasureOptions,
} from './ReportDefaultInspector.js';
import {
  useDatasetCatalog,
  useDatasetSemantics,
  type DatasetCatalogEntry,
  type DatasetDimensionInfo,
} from '../previews/useDatasetCatalog.js';
import { datasetLabelOptions, packageDatasetsFirst } from './dataset-picker-options.js';
import { shownLabel, writtenLabel, servedLabelNote, useLabelLanguage } from './servedLabel.js';
import { useServedWidgetText } from '../../studio-design/servedDashboardText.js';
import {
  DatasetCreateEntry,
  useDatasetPublishAuthoring,
  useStudioDatasetAuthoring,
} from '../../studio-design/datasetCreate.js';
import type { ObjectFieldInfo } from '../previews/useObjectFields.js';
import { widgetMissingInputs } from '../../studio-design/metadataError.js';
import { WIDGET_TYPE_META, widgetTypeChoices } from '../previews/widget-types.js';

// ADR-0021: dashboard widgets author the semantic-layer dataset shape only
// (dataset + dimensions + values). The pre-ADR-0021 inline single-object query
// (object / valueField / categoryField / aggregate) was removed from the spec
// at @objectstack/spec 9.0.0 and is no longer authored here — its fields are
// gone so no Studio surface can emit the dead shape (framework#3251).
/**
 * The widget families this inspector's Type select offers: the ONE registry
 * the Add-widget menu reads too (`../previews/widget-types`, objectstack#26745),
 * which derives the set from the spec's `ChartTypeSchema` instead of keeping a
 * list here. The two pickers used to keep their own lists and disagreed (10
 * here, 11 in the menu, 20 in the spec). ⛔ No hand-kept list in this file.
 *
 * Each label is a catalogue key, resolved in the designer locale at render
 * (objectui#10748, the objectui#10586 `KeyedOption` shape); the stored `value`
 * never moves. A type that is not offered is listed only for the widget that
 * already stores it (objectstack#43810), so its select is never blank.
 */
const widgetTypeOptions = (stored?: string): Array<{ value: DashboardWidgetTypeName; labelKey: string }> =>
  widgetTypeChoices(stored).map((m) => ({ value: m.id, labelKey: m.selectLabelKey }));

const COLORS = [
  'default',
  'blue',
  'teal',
  'orange',
  'purple',
  'success',
  'warning',
  'danger',
];

function findWidget(
  draft: Record<string, unknown>,
  id: string,
): { widget: DashboardWidgetSchema; index: number } | null {
  const widgets = Array.isArray((draft as any).widgets)
    ? ((draft as any).widgets as DashboardWidgetSchema[])
    : [];
  const index = widgets.findIndex((w) => w?.id === id);
  if (index < 0) return null;
  return { widget: widgets[index], index };
}

/**
 * The binding the shipped dashboard gives widget `widgetId` for filter
 * `filterName`, when it re-targets the filter to a field (a string). An
 * opt-out (`false`) or no entry ships nothing to restore: `undefined`.
 */
export function shippedFilterBinding(
  shipped: Record<string, unknown> | null | undefined,
  widgetId: string | undefined,
  filterName: string,
): string | undefined {
  if (!shipped || !widgetId) return undefined;
  const widgets = Array.isArray((shipped as any).widgets) ? ((shipped as any).widgets as unknown[]) : [];
  const widget = widgets.find(
    (w): w is { filterBindings?: unknown } => !!w && typeof w === 'object' && (w as { id?: unknown }).id === widgetId,
  );
  const bindings = widget?.filterBindings;
  if (!bindings || typeof bindings !== 'object' || Array.isArray(bindings)) return undefined;
  const binding = (bindings as Record<string, unknown>)[filterName];
  return typeof binding === 'string' && binding !== '' ? binding : undefined;
}

/**
 * The patch a widget's dataset switch writes (ADR-0021 D1/D3: a widget picks
 * its dimensions and measures BY NAME from the dataset it binds). A name means
 * something only on the dataset that declares it, so the switch re-validates
 * every picked dimension and value against the NEW dataset's catalog entry and
 * drops each one it does not offer; a pick the new dataset also declares stays.
 * Before this, the switch patched `dataset` alone, the old dataset's names rode
 * along, and the save was refused (`422 INVALID_METADATA`,
 * `widget-dimension-unknown` / `widget-measure-unknown`).
 *
 * A dataset just created beside the picker is judged once the catalog has
 * re-read it (the inspector's `createdSwitch`), so the picks it offers stay.
 * A dataset the catalog does not list with its members — a typed-in name, a
 * list endpoint that answers names only, or clearing the binding — offers nothing to check against without a
 * read this inspector does not make, so its picks are cleared. A list emptied
 * this way is written as `[]`, which Studio holds as an unset input with a
 * hint under the picker rather than sending; a list the widget never carried
 * is not added. Re-picking the bound dataset writes `dataset` alone.
 */
export function datasetSwitchPatch(
  next: string | undefined,
  widget: Record<string, unknown>,
  datasets: ReadonlyArray<Pick<DatasetCatalogEntry, 'name' | 'dimensions' | 'measures'>>,
): Record<string, unknown> {
  const patch: Record<string, unknown> = { dataset: next };
  if (next !== undefined && next === widget.dataset) return patch;
  const entry = next === undefined ? undefined : datasets.find((d) => d.name === next);
  const offered = (members: ReadonlyArray<{ name: string }> | undefined) =>
    new Set((members ?? []).map((m) => m.name));
  const keep = (key: 'dimensions' | 'values', names: Set<string>) => {
    const current = widget[key];
    if (!Array.isArray(current)) return;
    patch[key] = current.filter((n): n is string => typeof n === 'string' && names.has(n));
  };
  keep('dimensions', offered(entry?.dimensions));
  keep('values', offered(entry?.measures));
  return patch;
}

/**
 * objectstack#43577 — {@link datasetSwitchPatch} for a dataset made from this
 * widget with New dataset, so the card draws at once: a widget left with no
 * measure gets the first field the author chose to total, else the dataset's
 * first measure (its row count); a chart or a table left with no dimension
 * gets the first group-by field. A widget that shows one number is given no
 * dimension. The picks land in the panel's own lists, where they are changed.
 * For a published dataset only (the app's design mode): a draft one (Studio)
 * answers no query yet, so there its picks stay the author's.
 */
export function createdDatasetPatch(
  next: string,
  widget: Record<string, unknown>,
  datasets: ReadonlyArray<Pick<DatasetCatalogEntry, 'name' | 'dimensions' | 'measures'>>,
): Record<string, unknown> {
  const patch = datasetSwitchPatch(next, widget, datasets);
  const entry = datasets.find((d) => d.name === next);
  if (!entry) return patch;
  const isEmpty = (key: 'dimensions' | 'values') => {
    const names = key in patch ? patch[key] : widget[key];
    return !Array.isArray(names) || names.length === 0;
  };
  const measure = entry.measures.find((m) => m.field) ?? entry.measures[0];
  if (measure && isEmpty('values')) patch.values = [measure.name];
  const dimension = entry.dimensions[0];
  const grouped = WIDGET_TYPE_META[String(widget.type ?? 'metric')]?.category !== 'kpi';
  if (dimension && grouped && isEmpty('dimensions')) patch.dimensions = [dimension.name];
  return patch;
}

/** Every filter type a row can carry (`DashboardFilterDef['type']`): one option list each. */
const FILTER_ROW_TYPES: ReadonlyArray<DashboardFilterDef['type']> = ['dateRange', 'date', 'number', 'text', 'select', 'lookup'];

/** The dimension slice a filter row's picker reads. */
type FilterPickerDimension = Pick<DatasetDimensionInfo, 'name' | 'label' | 'type' | 'field' | 'fieldType'>;

/**
 * Whether a filter of `filterType` can be bound to the field a dimension
 * reads, judged the way the publish rule `dashboard-filter-field-unknown`
 * judges it: on the OBJECT FIELD's declared type (`fieldType`), read from the
 * dataset object's field catalog. Until that catalog answers, or for a field
 * it does not list, the dimension's own declared `type` decides, as before.
 *
 * - A date filter (the built-in date range, or `type: 'date'`) compares a
 *   date window: a `date` or `datetime` field.
 * - A `number` filter compares for equality with a number: a numeric field
 *   (the spec's `numberComparandFieldVerdict`), or a `formula`, which the rule
 *   does not judge.
 * - A `text` filter searches for text: a field the engine allows a text
 *   search on (`filterOperatorFieldTypeFit` for `$contains`). A global filter
 *   with no `type` takes its bound field's type at runtime, but it reaches
 *   this function as `text`, so its row offers the text fields only.
 * - A `select` or `lookup` filter offers every dimension.
 */
function filterFieldFits(filterType: DashboardFilterDef['type'], d: FilterPickerDimension): boolean {
  const fieldType = d.fieldType;
  switch (filterType) {
    case 'dateRange':
    case 'date':
      return fieldType !== undefined
        ? CALENDAR_DATE_TYPES.has(fieldType) || INSTANT_TYPES.has(fieldType)
        : d.type === 'date';
    case 'number':
      return fieldType !== undefined
        ? numberComparandFieldVerdict({ type: fieldType }) !== 'not-judged'
        : d.type === 'number';
    case 'text':
      return fieldType !== undefined
        ? filterOperatorFieldTypeFit('$contains', { type: fieldType }) !== 'unfit'
        : d.type !== 'number' && d.type !== 'date' && d.type !== 'boolean';
    default:
      return true;
  }
}

/**
 * The fields a filter row's picker offers: the bound dataset's dimensions
 * whose field the filter can compare ({@link filterFieldFits}). The publish
 * rule refuses a date, number or text filter bound to a field of another
 * type, so the picker does not offer one; a dimension that reads a date field
 * is offered on the Date row whatever type the dimension itself declares. The
 * combo still accepts a typed value, which the rule judges.
 *
 * Each option's value is the OBJECT FIELD the dimension reads (its `field`,
 * else its name: `columnIdentity()`), never the dimension name: a binding
 * resolves against the dataset's object, not its dimensions (the spec's
 * `globalFilters[].field` text), and the rule refuses a dimension name that is
 * no field. Two dimensions over one field (a week and a month bucket of
 * `entry_date`) are one option, labelled by the first.
 */
export function filterBindingFieldOptions(
  dimensions: ReadonlyArray<FilterPickerDimension>,
  def: Pick<DashboardFilterDef, 'type'>,
): InspectorComboOption[] {
  const options: InspectorComboOption[] = [];
  const seen = new Set<string>();
  for (const d of dimensions) {
    if (!filterFieldFits(def.type, d)) continue;
    const field = columnIdentity(d) ?? d.name;
    if (seen.has(field)) continue;
    seen.add(field);
    options.push({ value: field, label: d.label ?? field });
  }
  return options;
}

export function DashboardWidgetInspector({
  draft,
  shipped,
  selection,
  onPatch,
  onClearSelection,
  onSelectionChange,
  readOnly,
  locale,
}: MetadataInspectorProps) {
  const widgetsAll = Array.isArray((draft as any).widgets)
    ? ((draft as any).widgets as DashboardWidgetSchema[])
    : [];
  const selId = selection.kind === 'widget' ? selection.id : undefined;
  const hit = selId ? findWidget(draft, selId) : null;

  // ── Dataset binding (ADR-0021) ──────────────────────────────────────────
  // Field access goes through `as any`: the bundled `@object-ui/types`
  // `DashboardWidgetSchema` only gains `dataset`/`dimensions`/`values` once
  // objectui bumps `@objectstack/spec`. Same accessor pattern as DatasetWidget.
  const w = (hit?.widget ?? {}) as any;
  const datasetName = typeof w.dataset === 'string' ? (w.dataset as string) : '';
  const dimensions: string[] = Array.isArray(w.dimensions)
    ? (w.dimensions as unknown[]).filter((x): x is string => typeof x === 'string')
    : [];
  const values: string[] = Array.isArray(w.values)
    ? (w.values as unknown[]).filter((x): x is string => typeof x === 'string')
    : [];

  // Catalog — called unconditionally (stable hook order) BEFORE any early
  // return, so the dataset / dimensions / values pickers below bind to the
  // live schema instead of free-text the author has to recall.
  // objectstack#27518 — in the Studio (its authoring context is present) the
  // catalog is the draft-overlaid one, this package's datasets first, and the
  // New dataset entry sits under the picker.
  // objectstack#39630 — in the app's design mode the entry publishes at once
  // into the dashboard's save target; the catalog stays the published one.
  const datasetAuthoring = useStudioDatasetAuthoring();
  const datasetPublish = useDatasetPublishAuthoring();
  const leadPackageId = datasetAuthoring?.packageId ?? datasetPublish?.packageId;
  const catalog = useDatasetCatalog(undefined, { previewDrafts: datasetAuthoring !== null });
  const semantics = useDatasetSemantics(datasetName || undefined, catalog);

  // A dataset made with New dataset beside the picker is not in the catalog
  // the Create hands its name to: the entry reloads the catalog, then calls
  // `onCreated` at once. Judging the switch then would find no entry and clear
  // every pick (`datasetSwitchPatch`), the measures the new dataset also
  // offers included. So the switch waits for the re-read (a new `datasets`
  // list, no longer loading) and is judged against it, on the widget the
  // Create was pressed from. A catalog that cannot re-read switches at once.
  const patchCreated = datasetPublish && !datasetAuthoring ? createdDatasetPatch : datasetSwitchPatch;
  const [createdSwitch, setCreatedSwitch] = React.useState<{
    name: string;
    widgetId: string;
    staleDatasets: readonly DatasetCatalogEntry[];
  } | null>(null);
  React.useEffect(() => {
    if (!createdSwitch || catalog.loading || catalog.datasets === createdSwitch.staleDatasets) return;
    setCreatedSwitch(null);
    const target = findWidget(draft, createdSwitch.widgetId);
    if (!target) return;
    const widgets = [...widgetsAll];
    widgets[target.index] = {
      ...widgets[target.index],
      ...(patchCreated(createdSwitch.name, target.widget as Record<string, unknown>, catalog.datasets) as Partial<DashboardWidgetSchema>),
    };
    onPatch({ widgets });
  }, [createdSwitch, catalog.loading, catalog.datasets, draft, widgetsAll, onPatch, patchCreated]);

  // objectui#11161 — the options read the author's text in the one form the
  // Report inspector's pickers share (see `datasetPickerOptions` and its
  // siblings): a dataset's declared `description` rides as the combo's muted
  // `hint`, a member's `label` beside its name. The stored value is the name.
  // objectstack#36373 — business wording: a data source reads as its label,
  // a field as its label; the machine names stay the stored values, reachable
  // on hover (`nameOnHover` on each combo below).
  const datasetComboOptions: InspectorComboOption[] = React.useMemo(() => {
    const opts: InspectorComboOption[] = datasetLabelOptions(
      packageDatasetsFirst(catalog.datasets, leadPackageId),
    );
    if (datasetName && !opts.some((o) => o.value === datasetName)) {
      opts.push({ value: datasetName, label: datasetName });
    }
    return opts;
  }, [catalog.datasets, datasetName, leadPackageId]);
  const measureOptions: ObjectFieldInfo[] = React.useMemo(
    () => datasetMeasureOptions(semantics.measures, locale),
    [semantics.measures, locale],
  );
  const dimensionOptions: ObjectFieldInfo[] = React.useMemo(
    () => datasetDimensionOptions(semantics.dimensions),
    [semantics.dimensions],
  );
  // Filter-binding field picker options come from the bound dataset's
  // dimensions (the fields a widget filter can target), replacing the removed
  // object-field source. Each option stores the object field the dimension
  // reads, which is what the publish rule resolves; the combo prints that
  // value itself, so the label is the author's text alone. Each row offers
  // the fields its filter's type can compare (`filterBindingFieldOptions`),
  // one list per filter type.
  const fieldComboOptionsByType = React.useMemo(
    () =>
      new Map(
        FILTER_ROW_TYPES.map((type) => [type, filterBindingFieldOptions(semantics.dimensions, { type })] as const),
      ),
    [semantics.dimensions],
  );

  // ── Dashboard filter bindings (framework#2501) ─────────────────────────
  // The dashboard's own dateRange + globalFilters declarations, normalized
  // to the same flat def list the runtime broadcasts from — so the editor
  // offers exactly the filters the renderer will apply.
  // The language the widget's own title is shown and edited in, and the
  // served (translated) titles the Studio pairs with the published layer.
  const language = useLabelLanguage(locale);
  const servedWidgets = useServedWidgetText();

  const filterDefs: DashboardFilterDef[] = React.useMemo(
    () =>
      resolveDashboardFilterDefs({
        globalFilters: (draft as any).globalFilters,
        dateRange: (draft as any).dateRange,
      }),
    [draft],
  );

  // objectstack#36373 — a filter is named by its label: the author's, else the
  // built-in date filter's own name, else the label of the dimension that
  // reads its field. Its machine name is the last resort, never the first.
  const dimensionLabelForField = (field: string): string | undefined =>
    dimensionLabelOf(semantics.dimensions, field);
  const filterName = (def: DashboardFilterDef): string =>
    resolveInlineI18nLabel(def.label, language) ||
    (def.name === DATE_RANGE_FILTER_NAME ? t('engine.inspector.widget.filterBindingDateRange', locale) : '') ||
    dimensionLabelForField(def.field) ||
    def.name;
  // The field picker's empty face names the filter's own field by its label.
  const filterDefaultPlaceholder = (def: DashboardFilterDef): string => {
    const label = dimensionLabelForField(def.field);
    return label
      ? tFormat('engine.inspector.widget.filterBindingDefault', locale, { field: label })
      : t('engine.inspector.widget.filterBindingDefaultField', locale);
  };

  if (selection.kind !== 'widget') {
    return (
      <InspectorEmpty
        message={tFormat('engine.inspector.widget.unsupportedSelection', locale, { kind: selection.kind })}
        onClose={onClearSelection}
        locale={locale}
      />
    );
  }
  if (!hit) {
    return (
      <InspectorEmpty
        message={t('engine.inspector.widget.removed', locale)}
        onClose={onClearSelection}
        locale={locale}
      />
    );
  }

  const { widget, index } = hit;
  const widgetServedTitle =
    servedWidgets && typeof widget.id === 'string' ? servedWidgets.widgets.get(widget.id) ?? null : null;
  // objectstack#36481 — when readers in this language are served a
  // translation instead of the title saved here, the box says so before Save.
  const titleNote = servedLabelNote(widget.title, widgetServedTitle, language);
  // The box the grid auto-places this widget in, and the widget's layout
  // completed against it — what the width / height inputs show and write.
  const placement = defaultWidgetPlacement(index);
  const layout = completeWidgetLayout(widget.layout, {}, placement);
  // objectui#11910 — the binding inputs this widget leaves out that the spec
  // refuses it without, while that is all it lacks: what holds Studio's
  // autosave of the dashboard (and what the server refuses), so each says so
  // under its input.
  const heldInputs = new Set(widgetMissingInputs(widget));
  const heldHint = (key: string) =>
    heldInputs.has(key) ? (
      <p data-testid={`widget-field-held-hint-${key}`} className="text-[11px] leading-snug text-muted-foreground">
        {t('engine.studio.held.inputHint', locale)}
      </p>
    ) : null;

  function patchWidget(updates: Partial<DashboardWidgetSchema>) {
    const widgets = [...widgetsAll];
    widgets[index] = { ...widgets[index], ...updates };
    onPatch({ widgets });
  }

  // ADR-0021 D1/D3 — the dimensions and values are names on the bound
  // dataset; a switch keeps only the ones the new dataset offers.
  function switchDataset(next: string | undefined) {
    patchWidget(datasetSwitchPatch(next, widget as Record<string, unknown>, catalog.datasets) as Partial<DashboardWidgetSchema>);
  }

  function moveWidget(to: number) {
    onPatch({ widgets: moveArray(widgetsAll, index, to) });
    if (widget.id) {
      onSelectionChange?.({
        kind: 'widget',
        id: widget.id,
        label: resolveInlineI18nLabel(widget.title, locale),
      });
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
            {t('engine.inspector.widget.kind', locale)}
          </div>
          <div className="truncate text-sm font-semibold">
            {shownLabel(widget.title, widgetServedTitle, language) ||
              selection.label ||
              tFormat('engine.inspector.widget.untitledN', locale, { n: index + 1 })}
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <InspectorReorderButtons
            index={index}
            total={widgetsAll.length}
            onMove={moveWidget}
            upLabel={t('engine.inspector.reorder.up', locale)}
            downLabel={t('engine.inspector.reorder.down', locale)}
            disabled={readOnly}
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 w-7 p-0"
            onClick={onClearSelection}
            title={t('engine.inspector.widget.close', locale)}
            aria-label={t('engine.inspector.widget.close', locale)}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* The ONE authoring — not display — read of `widget.title`, and the only
          site in this inspector where following the `I18nLabel` widening
          mechanically would destroy data. `I18nLabel` admits an inline
          per-locale map and this is a single-line text input, so the read and
          the write are two different rules:

            READ  the spec's `resolveI18nLabel` — the producer's own resolution
                  order, which objectui#4163's ruling requires this package to
                  call rather than hand-roll.
            WRITE `setLocalized` from `@object-ui/i18n` — replace ONLY the
                  active locale's entry, carry every other locale across
                  untouched (objectui#5301's maintainer ruling, 2026-08-20).

          Pairing a spec-side read with an objectui-side write is safe because
          the two resolvers are held limb for limb by
          `@object-ui/plugin-list`'s `src/__tests__/i18nLabel-resolver-parity.test.ts`
          (they differ only in how each spells a MISS, and `setLocalized` always
          produces a hit for the locale it wrote), and `setLocalized`'s write key
          follows the first three of those limbs exactly. Pinned locally by the
          round-trip assertions in `DashboardWidgetInspector.test.tsx` so the
          transfer is checked here, not merely cited.

          This input used to be READ-ONLY for a map-valued title, justified by
          "nothing in any corpus can hit this path yet — `I18nLabel` was plain
          `string` through 17.0.0-rc.5". `@objectstack/spec` is pinned at 17.0.0,
          so a stored map is reachable and that justification has expired; what
          the branch did in practice was deny an author the ability to edit a
          title in their own locale. Authoring EVERY locale from one panel is a
          different, still-open product question — deliberately not deferred to
          a tracker here, because the deferral this replaced named objectui#4163
          part 2 and #4163 closed as completed on 2026-08-15 with the
          placeholder still in the tree. */}
      <Field id="widget-title" label={t('engine.inspector.widget.title', locale)}>
        <Input
          id="widget-title"
          // objectstack#36373 — shown and written in the session language:
          // the served translation while the title is the published source,
          // an edit into that language's entry (`servedLabel.ts`). Emptying
          // the box keeps the write it has always made.
          value={shownLabel(widget.title, widgetServedTitle, language)}
          onChange={(e) =>
            patchWidget({
              // Never `{ title: e.target.value }` — that is the flattening
              // write. The cast states the contract `setLocalized` widens for
              // its own callers: it carries non-string entries across untouched
              // so its map limb is `Record<string, unknown>`, while a stored
              // title that parses as `I18nLabel` has string entries only and the
              // entry written here is `e.target.value`.
              title: (e.target.value === ''
                ? setLocalized(widget.title, language, '')
                : writtenLabel(widget.title, widgetServedTitle, language, e.target.value, '')) as DashboardWidgetSchema['title'],
            })
          }
          disabled={readOnly}
          aria-describedby={titleNote ? 'widget-title-served-note' : undefined}
        />
        {titleNote && (
          <p
            id="widget-title-served-note"
            role="note"
            data-testid="widget-title-served-note"
            data-note-kind={titleNote.kind}
            className="text-[11px] leading-snug text-muted-foreground"
          >
            {tFormat(
              titleNote.kind === 'kept' ? 'engine.inspector.servedLabel.kept' : 'engine.inspector.servedLabel.ifKept',
              locale,
              { served: titleNote.served },
            )}
          </p>
        )}
      </Field>

      <Field id="widget-type" label={t('engine.inspector.widget.type', locale)}>
        <Select
          value={widget.type ?? 'metric'}
          onValueChange={(v) => {
            // Resolve the Select's string against the list that rendered the
            // items rather than casting it onto the closed type — a value not in
            // the palette writes nothing instead of storing a `type` the
            // platform refuses at publish.
            const picked = widgetTypeOptions(widget.type).find((wt) => wt.value === v);
            if (picked) patchWidget({ type: picked.value });
          }}
          disabled={readOnly}
        >
          <SelectTrigger id="widget-type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {widgetTypeOptions(widget.type).map((wt) => (
              <SelectItem key={wt.value} value={wt.value}>
                {t(wt.labelKey, locale)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      {/* Dataset binding (ADR-0021) — the single author-facing analytics
          shape. The widget binds a governed cross-object `dataset` and selects
          its dimensions/measures by name; DashboardRenderer renders it via
          <DatasetWidget> (consistent numbers, cross-object, RLS-enforced). */}
      <div className="space-y-3 rounded-md border p-3">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
          {t('engine.inspector.widget.datasetSection', locale)}
        </div>
        <Field id="widget-dataset" label={t('engine.inspector.widget.dataset', locale)}>
          <InspectorComboField
            // `Field` above renders `<Label htmlFor="widget-dataset">`; the id
            // has to reach the trigger or that `for` dangles (objectui#3997).
            // Every other `Field` in this file already hands its id to the
            // control it wraps (`Input id`, `SelectTrigger id`) — this one could
            // not, because the combo took no id at all.
            id="widget-dataset"
            value={datasetName}
            onCommit={(v) => switchDataset(v || undefined)}
            options={datasetComboOptions}
            loading={catalog.loading}
            placeholder={t('engine.inspector.widget.datasetPlaceholder', locale)}
            searchPlaceholder={t('engine.inspector.widget.datasetPlaceholder', locale)}
            disabled={readOnly}
            nameOnHover
          />
          {heldHint('dataset')}
          <p className="text-[10px] leading-snug text-muted-foreground">
            {t('engine.inspector.widget.datasetHint', locale)}
          </p>
          {!readOnly && (datasetAuthoring || datasetPublish) && (
            <DatasetCreateEntry
              {...(datasetAuthoring ? { authoring: datasetAuthoring } : { publishTo: datasetPublish! })}
              catalog={catalog}
              onCreated={(name) => {
                if (!catalog.reload || typeof widget.id !== 'string') switchDataset(name);
                else setCreatedSwitch({ name, widgetId: widget.id, staleDatasets: catalog.datasets });
              }}
              locale={locale}
              testId="widget-new-dataset"
            />
          )}
        </Field>
        {datasetName && (
          <>
            {/* Dimensions / measures picked from the bound dataset's semantic
                layer (reorderable, add-from-catalog) — same control the Report
                inspector uses — instead of comma-separated free text. */}
            <DatasetNamesEditor
              label={t('engine.inspector.widget.dimensions', locale)}
              emptyText={t('engine.inspector.widget.dimensionsHint', locale)}
              names={dimensions}
              options={dimensionOptions}
              loading={semantics.loading}
              error={semantics.error}
              readOnly={readOnly}
              onCommit={(next) => patchWidget({ dimensions: next } as Partial<DashboardWidgetSchema>)}
            />
            {heldHint('dimensions')}
            <DatasetNamesEditor
              label={t('engine.inspector.widget.values', locale)}
              emptyText={t('engine.inspector.widget.valuesHint', locale)}
              names={values}
              options={measureOptions}
              loading={semantics.loading}
              error={semantics.error}
              readOnly={readOnly}
              onCommit={(next) => patchWidget({ values: next } as Partial<DashboardWidgetSchema>)}
            />
            {heldHint('values')}
          </>
        )}
      </div>

      {/* Dashboard filter bindings (framework#2501) — one row per dashboard
          filter: an Apply toggle (unchecked writes `false` = opt out; checked
          again restores the field the shipped dashboard binds, else the
          default) and a field picker re-targeting the filter to THIS widget's
          field (empty = default: the filter's own field). Only rendered when
          the dashboard declares filters. */}
      {filterDefs.length > 0 && (
        <div className="space-y-3 rounded-md border p-3">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            {t('engine.inspector.widget.filterBindingsSection', locale)}
          </div>
          <p className="text-[10px] leading-snug text-muted-foreground">
            {t('engine.inspector.widget.filterBindingsHint', locale)}
          </p>
          {filterDefs.map((def) => {
            const bindings = (widget as any).filterBindings as
              | Record<string, string | false>
              | undefined;
            const binding = bindings?.[def.name];
            const optedOut = binding === false;
            const override = typeof binding === 'string' ? binding : '';
            const setBinding = (next: string | false | undefined) => {
              const current: Record<string, string | false> = { ...(bindings ?? {}) };
              if (next === undefined) delete current[def.name];
              else current[def.name] = next;
              patchWidget({
                filterBindings: Object.keys(current).length > 0 ? current : undefined,
              } as Partial<DashboardWidgetSchema>);
            };
            return (
              <div key={def.name} className="space-y-1.5" data-testid={`widget-filter-binding-${def.name}`}>
                <div className="flex items-center justify-between gap-2">
                  <Label className="text-xs font-medium text-muted-foreground truncate">
                    {/* objectui#4032 — `DashboardFilterDef.label` widened to the
                        spec's `I18nLabel`, so this read (and the aria-label
                        below) resolve the inline per-locale map exactly as the
                        widget title above already does. Resolving BEFORE the
                        `||` also fixes the truthiness gate: an object is always
                        truthy, so a map that resolves to nothing never reached
                        `def.name`. */}
                    {filterName(def)}
                  </Label>
                  <InspectorCheckboxField
                    label={t('engine.inspector.widget.filterBindingApply', locale)}
                    value={!optedOut}
                    // Undoing an opt-out restores the shipped binding: the
                    // stored body is the whole document, so a dropped key is
                    // the filter's own field, never the package's re-target.
                    onCommit={(apply) =>
                      setBinding(apply ? shippedFilterBinding(shipped, widget.id, def.name) : false)
                    }
                    disabled={readOnly}
                  />
                </div>
                {!optedOut && (
                  <div className="flex items-center gap-1">
                    <div className="min-w-0 flex-1">
                      <InspectorComboField
                        // The filter's name above is a heading for the whole row
                        // (it also captions the Apply checkbox) and disappears
                        // from the association when the row is opted out, so the
                        // trigger carries its own name rather than borrowing it
                        // (objectui#3997). Includes the filter name because a
                        // dashboard has several of these rows.
                        ariaLabel={tFormat('engine.inspector.widget.filterBindingField', locale, {
                          filter: filterName(def),
                        })}
                        value={override}
                        onCommit={(v) => setBinding(v ? v : undefined)}
                        options={fieldComboOptionsByType.get(def.type) ?? filterBindingFieldOptions(semantics.dimensions, def)}
                        placeholder={filterDefaultPlaceholder(def)}
                        searchPlaceholder={t('engine.form.searchFields', locale)}
                        disabled={readOnly}
                        nameOnHover
                      />
                    </div>
                    {override && !readOnly && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-8 shrink-0 px-2 text-[10px] text-muted-foreground"
                        onClick={() => setBinding(undefined)}
                      >
                        {t('engine.inspector.widget.filterBindingReset', locale)}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <Field id="widget-color" labelling="group" label={t('engine.inspector.widget.color', locale)}>
        <ColorVariantPicker
          // The visible label above ("Color Variant") names the swatch group by
          // IDREF, and is the only naming channel: the group carries no `id`
          // for a `for` to aim at, because `role="radiogroup"` cannot be
          // labelled that way (objectui#4010).
          ariaLabelledBy={groupLabelId('widget-color')}
          value={widget.colorVariant ?? 'default'}
          onChange={(v) => patchWidget({ colorVariant: v as DashboardWidgetSchema['colorVariant'] })}
          disabled={readOnly}
          options={COLORS.map((c) => ({ value: c }))}
        />
      </Field>

      {/*
        Width and height each edit ONE dimension of the spec's four-number
        `layout`, so both go through `completeWidgetLayout` (objectui#11388):
        on a widget with no `layout` the untouched coordinates come from the
        grid's auto-placement for this widget's index, and the stored box is
        whole. Spreading the one number onto an absent box stored `{ w }`, which
        the spec refuses. Both inputs SHOW the same completed box, so the
        dimension an edit leaves alone is the one on screen. The preview grid
        computes no `x` / `y` this inspector can read, so it seeds from
        `defaultWidgetPlacement`.
      */}
      <div className="grid grid-cols-2 gap-3">
        <Field id="widget-w" label={t('engine.inspector.widget.width', locale)}>
          <Input
            id="widget-w"
            type="number"
            min={1}
            value={layout.w}
            onChange={(e) =>
              patchWidget({
                layout: completeWidgetLayout(widget.layout, { w: Number(e.target.value) || 1 }, placement),
              })
            }
            disabled={readOnly}
          />
        </Field>
        <Field id="widget-h" label={t('engine.inspector.widget.height', locale)}>
          <Input
            id="widget-h"
            type="number"
            min={1}
            value={layout.h}
            onChange={(e) =>
              patchWidget({
                layout: completeWidgetLayout(widget.layout, { h: Number(e.target.value) || 1 }, placement),
              })
            }
            disabled={readOnly}
          />
        </Field>
      </div>

      {!readOnly && (
        <div className="pt-2 border-t">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-full text-destructive hover:text-destructive"
            onClick={() => {
              const widgets = Array.isArray((draft as any).widgets)
                ? ([...(draft as any).widgets] as DashboardWidgetSchema[])
                : [];
              widgets.splice(index, 1);
              onPatch({ widgets });
              onClearSelection();
            }}
          >
            {t('engine.inspector.widget.remove', locale)}
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * The label of the dataset dimension that reads the object field a dashboard
 * filter names. A dimension's column is `columnIdentity()`'s answer — its
 * declared `field`, else its `name` — the same column the filter applies to.
 */
function dimensionLabelOf(dimensions: DatasetDimensionInfo[], field: string): string | undefined {
  return dimensions.find((d) => columnIdentity(d) === field)?.label || undefined;
}

/**
 * The id a `labelling="group"` field's `<Label>` publishes for its group to
 * reference. One function so the two halves of the IDREF — the label that emits
 * it and the control that answers it — cannot drift apart into two literals.
 */
const groupLabelId = (id: string) => `${id}-label`;

function Field({
  id,
  label,
  labelling = 'control',
  children,
}: {
  id: string;
  label: string;
  /**
   * How `label` is associated with the control (`RegistryComponentMeta.labelling`'s
   * vocabulary, objectui#3961/#4010):
   *
   *  - `'control'` (default) — the child is a LABELABLE element carrying this
   *    same `id` (`Input id`, `SelectTrigger id`, `InspectorComboField id`), so
   *    a plain `htmlFor` names it. Every other field in this panel is this.
   *  - `'group'` — the child is a container (`role="radiogroup"`) that no
   *    `<label for>` can name. The label publishes `groupLabelId(id)` instead
   *    and the child answers `aria-labelledby`. The `for` is not merely
   *    redundant here but must be ABSENT: aimed at a non-labelable element it
   *    names nothing, and aimed at this panel's `id` (which such a child never
   *    carries) it is a DANGLING IDREF — tooling reports an association that
   *    resolves to nothing, which is worse than an unnamed control because it
   *    reads as closed. That was objectui#4010's defect on `widget-color`.
   *
   * DERIVED from the repo-wide vocabulary, not a restatement of it: the 2026-08-17
   * ruling (objectui#4857 + objectui#4871) made `RegistryComponentMeta['labelling']` the
   * single answer to "how does a host learn what a widget will render" and
   * forbade host-local variants. `'display'` is excluded because this panel has
   * no such field — every one of its children is an editable control or a
   * container of them — and because it has no display CHANNEL to route one to;
   * introducing one is a compile error here rather than a silent degradation.
   * Re-spell a member in `packages/core` and this type stops compiling.
   */
  labelling?: Exclude<NonNullable<RegistryComponentMeta['labelling']>, 'display'>;
  children: React.ReactNode;
}) {
  const group = labelling === 'group';
  return (
    <div className="space-y-1.5">
      <Label
        // Exactly one channel — never a `for` beside an `aria-labelledby`.
        {...(group ? { id: groupLabelId(id) } : { htmlFor: id })}
        className="text-xs font-medium text-muted-foreground"
      >
        {label}
      </Label>
      {children}
    </div>
  );
}

function InspectorEmpty({
  message,
  onClose,
  locale,
}: {
  message: string;
  onClose: () => void;
  locale: MetadataInspectorProps['locale'];
}) {
  return (
    <div className="space-y-3 rounded-md border border-dashed p-4 text-sm text-muted-foreground">
      <p>{message}</p>
      <Button type="button" variant="outline" size="sm" onClick={onClose}>
        {t('engine.inspector.widget.close', locale)}
      </Button>
    </div>
  );
}
