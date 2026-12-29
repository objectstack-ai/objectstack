// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * useDatasetCatalog — loads the analytics dataset catalog for the Report
 * inspector's dataset binding controls (ADR-0021 single-form).
 *
 * A 9.0 report binds a semantic-layer `dataset` and selects its `values`
 * (measure names) grouped by `rows` (dimension names) — so the editor needs
 * (a) the list of datasets to bind, and (b) the bound dataset's
 * dimensions/measures to offer as picker options.
 *
 * Mirrors {@link useObjectFields}: defensive (a 404 or transport error
 * resolves to an empty catalog with `error` set, the inspector falls back to
 * manual entry) and override-friendly (hosts that already hold the catalog
 * pass it to keep the inspector network-free, e.g. tests and the runtime
 * config panel).
 *
 * ## The author's text (objectui#11161)
 *
 * A dataset document declares text for the author beside its machine names:
 * each member's `label` and the dataset's own `label` and `description`, all
 * `I18nLabel` in `@objectstack/spec` (a string, or an inline per-locale map).
 * `toCatalogEntry` keeps them, resolved through the spec's `resolveI18nLabel`
 * in the locale it is handed — the one rule for all four, never `String()` of
 * a label. The hooks below keep the documents AS SERVED and resolve where they
 * return, in `useMetadataLocale()`, so a language switch re-reads every label
 * without a refetch (the objectui#10862 pattern the not-found sentence in
 * `useDatasetSemantics` already follows). A catalog entry therefore carries
 * display-ready strings only: no consumer can render a raw locale map.
 *
 * The text is display only. A picker shows it beside the machine name; what a
 * binding stores is still the name.
 *
 * ## A member with no label reads as its field (objectstack#39427)
 *
 * A dimension or measure that declares no `label` of its own is shown under the
 * label of the object field it reads — `紧急程度` for a dimension over
 * `jinji_chengdu` — wherever {@link useDatasetSemantics} serves the members
 * (the report and dashboard-widget pickers). It is a DISPLAY default, filled in
 * where the hook returns: nothing is written into the dataset, and an authored
 * label always wins. A member that reads a field whose label is only its own
 * name keeps showing its name.
 *
 * ## A row count with no label reads as the chart names it (objectstack#44776)
 *
 * A measure with no `label` whose aggregate is `count` and whose `field` is
 * absent or the row wildcard `'*'` is shown under the built-in aggregate label
 * the chart gives it (`Count`, `计数`), read through the same
 * `builtinAggregateLabels`. The same display default: nothing is written, and
 * an authored label wins. A derived measure has no aggregate and keeps showing
 * its name.
 *
 * Only one measure of a dataset can take that name. Two label-less row counts
 * (`won_count` and `lost_count`, told apart by their filters) would be two
 * identical options, so then each keeps its machine name.
 *
 * ## Drafts (objectstack#27518)
 *
 * A Studio author's datasets are drafts until the package publishes, like
 * every other item Studio creates. A caller that authors in that world asks
 * for `previewDrafts`: the catalog is then the draft-overlaid list
 * (`?preview=draft`), which serves a draft-only dataset with its body, its
 * package (`_packageId`) and its `_draft` mark, and the semantics hydration
 * below reads the same world. A caller the server does not admit to drafts is
 * answered the published list, as if it had not asked. Without the option the
 * catalog is the published list, as before.
 */

import * as React from 'react';
import { resolveI18nLabel } from '@objectstack/spec/browser-safe';
import type { I18nLabel } from '@objectstack/spec/ui';
import { columnIdentity } from '@object-ui/core';
import { builtinAggregateLabels, useSafeTranslate } from '@object-ui/i18n';
import { useMetadataClient } from '../useMetadata.js';
import { t, useMetadataLocale } from '../i18n.js';
import { useDatasetFieldCatalog, type DatasetFieldOption } from '../inspectors/useDatasetFields.js';

export interface DatasetDimensionInfo {
  /** Dimension name (snake_case, referenced by `report.rows`). */
  name: string;
  /**
   * The author's label, resolved in the designer locale. Absent when the
   * dimension declares none — a picker then shows the name alone.
   */
  label?: string;
  /** Raw field type id when declared (e.g. 'text', 'date'). */
  type?: string;
  /**
   * The object field the dimension reads (`owner_id` for `owner`), when
   * declared — how a dashboard filter's default field finds the dimension
   * label a panel names it by.
   */
  field?: string;
  /**
   * The declared type of the object field the dimension reads (its `field`,
   * else its name), from the dataset object's field catalog
   * ({@link withSourceFieldTypes}). Absent until that catalog answers, or when
   * it does not list the field. Distinct from {@link type}, the dimension's own
   * analytics type: a dashboard filter's binding is judged on this one.
   */
  fieldType?: string;
}

export interface DatasetMeasureInfo {
  /** Measure name (snake_case, referenced by `report.values`). */
  name: string;
  /**
   * The author's label, resolved in the designer locale. Absent when the
   * measure declares none — a picker then shows the name alone.
   */
  label?: string;
  /** Aggregate function (sum / avg / count / …) — display hint only. */
  aggregate?: string;
  /** The object field the measure aggregates, when declared (absent or `'*'` on a row `count`). */
  field?: string;
  /**
   * `label` is the built-in name of a row count, filled in by
   * {@link withRowCountLabels}, not text the author wrote. It already names the
   * aggregate, so a picker appends no aggregate hint to it.
   */
  builtinCountLabel?: true;
}

export interface DatasetCatalogEntry {
  /** Dataset unique name (what `report.dataset` stores). */
  name: string;
  /**
   * The dataset's base object (the spec's `DatasetSchema.object`, the FROM), as
   * served. Absent when the served document carries none, e.g. a list endpoint
   * that answers names only. The console's Create View dialog offers a chart
   * view only the datasets whose base object is the view's own object
   * (objectui#11576); an entry without one is therefore never offered there.
   */
  object?: string;
  /**
   * The package the served document names (`_packageId`); absent when it
   * names none. The Studio pickers list their own package's datasets first.
   */
  packageId?: string;
  /** Served from its pending draft (`_draft`), not from a published version. */
  draft?: boolean;
  /**
   * The relationship paths the dataset joins (`DatasetSchema.include`), as
   * served — what a `relationship.field` member resolves its field label
   * through. Absent when the document declares none.
   */
  include?: string[];
  /** Human label, resolved in the designer locale (falls back to the name). */
  label: string;
  /**
   * The dataset's description, resolved in the designer locale. Absent when
   * the dataset declares none.
   */
  description?: string;
  dimensions: DatasetDimensionInfo[];
  measures: DatasetMeasureInfo[];
}

export interface UseDatasetCatalogResult {
  datasets: DatasetCatalogEntry[];
  loading: boolean;
  error: string | null;
  /**
   * Whether the catalog is the draft-overlaid list
   * ({@link DatasetCatalogOptions.previewDrafts}); the semantics hydration
   * reads the same world.
   */
  previewDrafts?: boolean;
  /**
   * Read the list again, e.g. after a dataset was created beside the picker.
   * Absent on a pre-resolved catalog, which has nothing to re-read.
   */
  reload?: () => void;
}

export interface DatasetCatalogOptions {
  /**
   * Read the draft-overlaid list (`?preview=draft`), so a dataset that is
   * still a draft is offered with its body (see the file header).
   */
  previewDrafts?: boolean;
}

/**
 * An `I18nLabel` read off a served document, resolved in `locale` through the
 * spec's own resolver. Only the two arms `I18nLabel` declares reach it — a
 * string, or a plain object (the per-locale map; its untagged `default` entry
 * included). Anything else, and text that resolves blank, reads as undeclared.
 */
function authoredText(value: unknown, locale: string): string | undefined {
  if (typeof value !== 'string' && (value === null || typeof value !== 'object' || Array.isArray(value))) {
    return undefined;
  }
  const text = resolveI18nLabel(value as I18nLabel, locale);
  return text && text.trim() ? text : undefined;
}

/**
 * Normalize a raw dataset document into a catalog entry, its author-facing
 * text resolved in `locale` (the designer locale — see the file header).
 */
export function toCatalogEntry(doc: Record<string, unknown>, locale: string): DatasetCatalogEntry | null {
  const name = typeof doc.name === 'string' ? doc.name : '';
  if (!name) return null;
  const dimensions: DatasetDimensionInfo[] = Array.isArray(doc.dimensions)
    ? (doc.dimensions as Array<Record<string, unknown>>)
        .filter((d) => d && typeof d.name === 'string' && d.name)
        .map((d) => ({
          name: d.name as string,
          label: authoredText(d.label, locale),
          type: typeof d.type === 'string' ? (d.type as string) : undefined,
          ...(typeof d.field === 'string' && d.field ? { field: d.field } : {}),
        }))
    : [];
  const measures: DatasetMeasureInfo[] = Array.isArray(doc.measures)
    ? (doc.measures as Array<Record<string, unknown>>)
        .filter((m) => m && typeof m.name === 'string' && m.name)
        .map((m) => ({
          name: m.name as string,
          label: authoredText(m.label, locale),
          aggregate: typeof m.aggregate === 'string' ? (m.aggregate as string) : undefined,
          ...(typeof m.field === 'string' && m.field ? { field: m.field } : {}),
        }))
    : [];
  return {
    name,
    ...(typeof doc.object === 'string' && doc.object ? { object: doc.object } : {}),
    ...(typeof doc._packageId === 'string' && doc._packageId ? { packageId: doc._packageId } : {}),
    ...(doc._draft === true ? { draft: true } : {}),
    ...(Array.isArray(doc.include) && doc.include.length > 0
      ? { include: (doc.include as unknown[]).filter((p): p is string => typeof p === 'string' && !!p) }
      : {}),
    label: authoredText(doc.label, locale) ?? name,
    description: authoredText(doc.description, locale),
    dimensions,
    measures,
  };
}

export function useDatasetCatalog(
  /**
   * Pre-resolved catalog. When supplied the hook skips the network fetch
   * entirely and returns this list verbatim.
   */
  override?: DatasetCatalogEntry[],
  options: DatasetCatalogOptions = {},
): UseDatasetCatalogResult {
  const client = useMetadataClient();
  const locale = useMetadataLocale();
  const previewDrafts = !override && options.previewDrafts === true;
  // The documents as served; their text is resolved below, where the hook
  // returns, so a language switch needs no refetch.
  const [state, setState] = React.useState<{
    docs: Array<Record<string, unknown>>;
    loading: boolean;
    error: string | null;
  }>({ docs: [], loading: !override, error: null });
  // Bumped by `reload`; the read below keys on it.
  const [readNonce, setReadNonce] = React.useState(0);
  const reload = React.useCallback(() => setReadNonce((n) => n + 1), []);

  React.useEffect(() => {
    if (override) return;
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: null }));
    // Derived here rather than memoised: the effect keys on `client`
    // (AGENTS.md #10), and the derived client shares its transport.
    (previewDrafts ? client.withPreviewDrafts(true) : client)
      .list<Record<string, unknown>>('dataset')
      .then((docs) => {
        if (cancelled) return;
        setState({ docs: Array.isArray(docs) ? docs : [], loading: false, error: null });
      })
      .catch((err) => {
        if (cancelled) return;
        setState({ docs: [], loading: false, error: err?.message ?? String(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [client, override, previewDrafts, readNonce]);

  const datasets = React.useMemo(
    () =>
      override ??
      state.docs
        .map((doc) => toCatalogEntry(doc, locale))
        .filter((e): e is DatasetCatalogEntry => e !== null),
    [override, state.docs, locale],
  );
  const loading = override ? false : state.loading;
  const error = override ? null : state.error;
  return React.useMemo(
    () => ({ datasets, loading, error, previewDrafts, ...(override ? {} : { reload }) }),
    [datasets, loading, error, previewDrafts, override, reload],
  );
}

/**
 * Fill each member that declares no label with its source field's label
 * (see "A member with no label reads as its field" in the file header).
 * `fieldOptions` is the base object's field catalog: `field` and
 * `relationship.field` paths with their labels. A member keeps its own label,
 * and one whose field is not in the catalog — or whose field's label is only
 * that field's own name — is returned as it is. Pure; the members are never
 * mutated.
 */
export function withSourceFieldLabels<M extends { label?: string; field?: string }>(
  members: M[],
  fieldOptions: readonly DatasetFieldOption[],
): M[] {
  if (fieldOptions.length === 0) return members;
  const byPath = new Map(fieldOptions.map((o) => [o.value, o.label] as const));
  return members.map((m) => {
    if (m.label !== undefined || !m.field) return m;
    const label = byPath.get(m.field);
    const leaf = m.field.slice(m.field.lastIndexOf('.') + 1);
    return label && label.trim() && label !== leaf ? { ...m, label } : m;
  });
}

/**
 * Give each dimension the declared type of the object field it reads (its
 * `field`, else its name: `columnIdentity()`, the one reader the
 * column-identity ratchet allows) as `fieldType`, from the base object's field
 * catalog. A dimension whose field the catalog does not list, or lists with no
 * type, is returned as it is. Pure; the dimensions are never mutated.
 */
export function withSourceFieldTypes<D extends { name: string; field?: string; fieldType?: string }>(
  dimensions: D[],
  fieldOptions: readonly DatasetFieldOption[],
): D[] {
  if (fieldOptions.length === 0) return dimensions;
  const byPath = new Map<string, string>();
  for (const o of fieldOptions) if (o.type) byPath.set(o.value, o.type);
  return dimensions.map((d) => {
    const fieldType = byPath.get(columnIdentity(d) ?? d.name);
    return fieldType ? { ...d, fieldType } : d;
  });
}

/** A measure that counts rows and declares no label: `field` is absent, or the row wildcard `'*'`. */
function isUnlabelledRowCount(m: DatasetMeasureInfo): boolean {
  return m.label === undefined && m.aggregate === 'count' && (!m.field || m.field === '*');
}

/**
 * Name the dataset's row count that declares no label with `countLabel`, the
 * reader's built-in aggregate label, and mark it as such (see "A row count with
 * no label reads as the chart names it" in the file header). When several
 * measures would take the name, each keeps its machine name. Every other
 * measure is returned as it is. Pure; the measures are never mutated.
 */
export function withRowCountLabels(measures: DatasetMeasureInfo[], countLabel: string): DatasetMeasureInfo[] {
  if (measures.filter(isUnlabelledRowCount).length !== 1) return measures;
  return measures.map((m) =>
    isUnlabelledRowCount(m) ? { ...m, label: countLabel, builtinCountLabel: true as const } : m,
  );
}

export interface UseDatasetSemanticsResult {
  dimensions: DatasetDimensionInfo[];
  measures: DatasetMeasureInfo[];
  loading: boolean;
  /**
   * The object's fields are still being read, so no dimension carries its
   * {@link DatasetDimensionInfo.fieldType} yet. A list judged on it waits.
   */
  fieldTypesLoading?: boolean;
  error: string | null;
}

/**
 * Resolve the bound dataset's dimensions/measures from the catalog, lazily
 * hydrating via `client.get('dataset', name)` when the list endpoint returned
 * a summary without them (some servers list names only). A draft-overlaid
 * catalog hydrates from the same world (objectstack#27518).
 */
const NO_INCLUDE: string[] = [];

export function useDatasetSemantics(
  name: string | undefined,
  catalog: UseDatasetCatalogResult,
): UseDatasetSemanticsResult {
  const client = useMetadataClient();
  // The designer locale the hook's own not-found sentence reads in
  // (objectui#10862), read where the hook returns; a transport error passes
  // through as the transport's message. A hydrated document's labels resolve
  // in it too (objectui#11161).
  const locale = useMetadataLocale();
  const entry = name ? catalog.datasets.find((d) => d.name === name) : undefined;
  const needsFetch =
    !!name && !catalog.loading &&
    (!entry || (entry.dimensions.length === 0 && entry.measures.length === 0));

  const [fetched, setFetched] = React.useState<{
    name: string;
    /** The document as served; its text is resolved where the hook returns. */
    doc: Record<string, unknown> | null;
    /** The server answered with no document for `name`. */
    notFound: boolean;
    /** The transport's own message. */
    error: string | null;
  } | null>(null);

  React.useEffect(() => {
    if (!needsFetch || !name) return;
    if (fetched?.name === name) return;
    let cancelled = false;
    (catalog.previewDrafts ? client.withPreviewDrafts(true) : client)
      .get<Record<string, unknown>>('dataset', name)
      .then((doc) => {
        if (cancelled) return;
        setFetched({ name, doc: doc ?? null, notFound: !doc, error: null });
      })
      .catch((err) => {
        if (cancelled) return;
        setFetched({ name, doc: null, notFound: false, error: err?.message ?? String(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [client, name, needsFetch, fetched, catalog.previewDrafts]);

  const own = needsFetch && fetched?.name === name ? fetched : null;
  const ownDoc = own?.doc ?? null;
  const ownEntry = React.useMemo(
    () => (ownDoc ? toCatalogEntry(ownDoc, locale) : null),
    [ownDoc, locale],
  );
  const resolved = own ? ownEntry : entry;
  // The base object's field catalog, for the members that declare no label
  // (objectstack#39427). Best-effort: until it answers, or if it fails, the
  // members read as before.
  const { fieldOptions, loading: fieldTypesLoading } = useDatasetFieldCatalog(resolved?.object, resolved?.include ?? NO_INCLUDE);
  const dimensions = React.useMemo(
    () => withSourceFieldTypes(withSourceFieldLabels(resolved?.dimensions ?? [], fieldOptions), fieldOptions),
    [resolved, fieldOptions],
  );
  const countLabel = builtinAggregateLabels(useSafeTranslate()).count;
  const measures = React.useMemo(
    () => withRowCountLabels(withSourceFieldLabels(resolved?.measures ?? [], fieldOptions), countLabel),
    [resolved, fieldOptions, countLabel],
  );
  return {
    dimensions,
    measures,
    loading: catalog.loading || (needsFetch && fetched?.name !== name),
    fieldTypesLoading,
    error: (own ? (own.notFound ? t('engine.form.datasetNotFound', locale) : own.error) : null) ?? catalog.error,
  };
}
