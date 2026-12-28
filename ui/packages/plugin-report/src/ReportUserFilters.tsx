// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The filters a report gives its reader — `ReportSchema.userFilters`
 * (objectstack#46446).
 *
 * `userFilters: { dimensions: [...] }` draws one record picker per named
 * dimension of the report's dataset, above the body. The renderer contract is
 * the TSDoc on the spec key:
 *
 * - A choice becomes ONE filter on the object field its dimension reads, the
 *   key a `runtimeFilter` and a drill list are keyed by: any of the chosen
 *   records within one control, every control together. The renderer joins it to
 *   the report's own filter once, so the table, its totals, the chart, the
 *   comparison and every drill carry it, and the export writes what is drawn.
 * - A field holding several records takes `$contains`, one record per
 *   condition; the server refuses `$in` there.
 * - When the records form a tree, a choice covers each chosen record and every
 *   record below it. The filter language has no operator for that, so the
 *   records are read here as the reader (`readTreeDescendants`) and all named.
 *   Past the limit the report says the choice is too large in place of its
 *   numbers; the list is never cut.
 * - Every control says what a choice counts: everything below it, or only
 *   itself. The second is said on every control that is not a tree here, because
 *   a tree can look flat: the server leaves a field the reader may not read out
 *   of the definition it serves (ADR-0106), so a hidden parent field shows
 *   nowhere, and a number without the records below would be too small unsaid.
 * - The choice is the reader's: kept while the report is open, never saved.
 *
 * What the reader may not read is not offered: a dimension draws no control when
 * the reader may not read a field on its path or the object it points at,
 * because the server refuses a filter on either. The report then works as it
 * does without the key, as it does when the dataset's definition, or that of an
 * object the dimension reaches, cannot be read: whether its records form a tree
 * is not known then. A picker lists what its own read answers, which is what the
 * reader may open.
 *
 * A report WITHOUT `userFilters` is untouched: no control, no read, and the
 * selection it posts is byte-identical to before.
 */

import * as React from 'react';
import type { DataSource } from '@object-ui/types';
import { LookupValuePicker } from '@object-ui/components';
import { readTreeDescendants, treeParentFieldOf, TREE_DESCENDANT_LIMIT } from '@object-ui/core';
import { pickLocalized, useObjectTranslation, useSafeFieldLabel, useSafeTranslate } from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';
import { classifyLoadError, declaredUserMessage, SchemaRendererContext } from '@object-ui/react';
import { isMultiValueField, referenceTargetOf } from '@objectstack/spec/browser-safe';
import { mergeFilters } from './mergeFilters';
import { fieldDef, readDatasetDocument } from './sourceFieldHeaders';

type RecordId = string | number;
/** The reader's choices, by dimension name. */
type Choices = Readonly<Record<string, readonly RecordId[]>>;
const NO_CHOICES: Choices = Object.freeze({});

/**
 * Conditions one `$or` carries. A field holding several records takes one
 * condition per record, and a flat list of a thousand is a nesting a database
 * refuses (SQLite: 1,000 levels), so they are grouped.
 */
const CONTAINS_GROUP_SIZE = 100;

/** The dimensions a stored report names, in order; anything else names none. */
export function readUserFilterDimensions(value: unknown): string[] {
  const named = (value as { dimensions?: unknown } | null | undefined)?.dimensions;
  if (!Array.isArray(named)) return [];
  return [...new Set(named.filter((n): n is string => typeof n === 'string' && n !== ''))];
}

/** What one named dimension filters, resolved from the dataset and object definitions. */
interface UserFilterTarget {
  dimension: string;
  /** The dataset's base object, whose bundle entry may name the dimension. */
  baseObject: string;
  /** The dimension's authored label as served (string or locale map). */
  dimensionLabel: unknown;
  /** The object field the dimension reads, as the dataset writes it: the filter's key. */
  path: string;
  /** The last field of `path`, the object that declares it, and its label. */
  field: string;
  owner: string;
  fieldLabel: unknown;
  type: string;
  displayField?: string;
  /** Whether the field holds several records. */
  multiple: boolean;
  /** The object the field points at. */
  object: string;
  /** Its parent field, when its records form a tree whose parent field the reader may read. */
  treeParent?: string;
  /** Every field on the path. */
  reads: ReadonlyArray<{ object: string; field: string }>;
}

/** The object a field points at; a `tree` may leave out that it is its own. */
function pointsAt(def: Record<string, unknown>, owner: string): string | undefined {
  try {
    return referenceTargetOf(def) ?? (def.type === 'tree' ? owner : undefined);
  } catch {
    // The spec's reader throws on a `reference` that is not a name.
    return undefined;
  }
}

/** Resolve one named dimension, or `undefined` when it has no records to pick from. */
async function resolveTarget(
  datasetDoc: Record<string, unknown>,
  name: string,
  loadObject: (object: string) => Promise<unknown>,
): Promise<UserFilterTarget | undefined> {
  const dimensions = Array.isArray(datasetDoc.dimensions) ? (datasetDoc.dimensions as Array<Record<string, unknown> | null>) : [];
  const dimension = dimensions.find((d) => d?.name === name);
  const baseObject = datasetDoc.object;
  if (!dimension || typeof baseObject !== 'string' || !baseObject) return undefined;
  const path = typeof dimension.field === 'string' && dimension.field ? dimension.field : name;
  const segments = path.split('.');
  const reads: Array<{ object: string; field: string }> = [];
  let owner = baseObject;
  for (let i = 0; ; i += 1) {
    const doc = (await loadObject(owner)) as Record<string, unknown> | null;
    const def = doc ? fieldDef(doc, segments[i]) : undefined;
    const target = def ? pointsAt(def, owner) : undefined;
    if (!def || !target) return undefined;
    reads.push({ object: owner, field: segments[i] });
    if (i < segments.length - 1) {
      owner = target;
      continue;
    }
    // Not read is not the same as flat: nothing can be said about what a choice covers.
    const targetDoc = (await loadObject(target)) as { fields?: unknown } | null | undefined;
    if (!targetDoc?.fields) return undefined;
    return {
      dimension: name,
      baseObject,
      dimensionLabel: dimension.label,
      path,
      field: segments[i],
      owner,
      fieldLabel: def.label,
      type: String(def.type),
      displayField: typeof def.displayField === 'string' && def.displayField ? def.displayField : undefined,
      multiple: isMultiValueField({ type: String(def.type), multiple: def.multiple === true }),
      object: target,
      treeParent: treeParentFieldOf(targetDoc, target),
      reads,
    };
  }
}

/** The filter of one control: any of `ids`. */
function choiceFilter({ path, multiple }: Pick<UserFilterTarget, 'path' | 'multiple'>, ids: readonly RecordId[]): Record<string, unknown> {
  if (!multiple) return { [path]: { $in: [...ids] } };
  const each = ids.map((id) => ({ [path]: { $contains: id } }));
  if (each.length === 1) return each[0];
  if (each.length <= CONTAINS_GROUP_SIZE) return { $or: each };
  const groups: Record<string, unknown>[] = [];
  for (let i = 0; i < each.length; i += CONTAINS_GROUP_SIZE) groups.push({ $or: each.slice(i, i + CONTAINS_GROUP_SIZE) });
  return { $or: groups };
}

/** One drawn control. */
export interface ReportUserFilterControl {
  target: UserFilterTarget;
  label: string;
  value: readonly RecordId[];
}

export interface ReportUserFilters {
  controls: ReportUserFilterControl[];
  choose: (dimension: string, ids: readonly RecordId[]) => void;
  /**
   * What the choices filter the report by. `loading` while the records below a
   * chosen one are read; `error` when they cannot be, or are too many: the body
   * is not drawn then, because its numbers would not be the ones chosen.
   */
  scope:
    | { status: 'ready'; filter?: Record<string, unknown> }
    | { status: 'loading' }
    | { status: 'error'; message?: string; forbidden?: boolean; refusal?: string };
}

/** What the reads of the chosen trees answered, for the choices `key` spells. */
interface TreeRead {
  key: string;
  ids: Record<string, RecordId[]>;
  failed?: { dimension: string; reason?: string; forbidden?: boolean; refusal?: string };
}

/**
 * The report's reader filters: which controls to draw, and the filter the
 * choices add to every query the report makes.
 *
 * @param report - The report: its name, its dataset, its `userFilters` as stored
 *   (`undefined` where it has none) and its own served package, for the dataset read.
 */
export function useReportUserFilters({ name, dataset, declared, callerPackage }: {
  name: string;
  dataset: string;
  declared: unknown;
  callerPackage?: string;
}): ReportUserFilters {
  const context = React.useContext(SchemaRendererContext);
  const apiFetch = context?.apiFetch as ((input: string, init?: RequestInit) => Promise<Response>) | undefined;
  const dataSource = context?.dataSource as DataSource | null | undefined;
  const permissions = usePermissions();
  const { fieldLabel } = useSafeFieldLabel();
  const { t, language } = useObjectTranslation();

  // The identity of what is declared: another report, dataset or list of names
  // starts with no choice made. A page keeps this renderer mounted from one
  // report to the next, so the report's own name is part of it.
  const key = JSON.stringify([callerPackage ?? '', name, dataset, readUserFilterDimensions(declared)]);
  const [resolved, setResolved] = React.useState<{ key: string; targets: UserFilterTarget[] } | null>(null);
  React.useEffect(() => {
    const names = (JSON.parse(key) as [string, string, string, string[]])[3];
    if (names.length === 0 || !dataset || typeof dataSource?.getObjectSchema !== 'function') return undefined;
    let cancelled = false;
    (async () => {
      const documents = new Map<string, Promise<unknown>>();
      const loadObject = (object: string): Promise<unknown> => {
        const read = documents.get(object)
          ?? Promise.resolve(dataSource.getObjectSchema(object)).catch(() => null);
        documents.set(object, read);
        return read;
      };
      const datasetDoc = await readDatasetDocument(apiFetch, dataset, callerPackage);
      if (!datasetDoc) return;
      const targets = await Promise.all(names.map((name) => resolveTarget(datasetDoc, name, loadObject)));
      if (!cancelled) setResolved({ key, targets: targets.filter((target) => target !== undefined) });
    })().catch((error) => {
      // The report's own query reads the same dataset and says what is wrong
      // with it; here it only means that there is nothing to pick from.
      console.warn(`[report] the filters of dataset "${dataset}" could not be read`, error);
    });
    return () => {
      cancelled = true;
    };
  }, [key, dataset, callerPackage, apiFetch, dataSource]);

  const [chosen, setChosen] = React.useState<{ key: string; choices: Choices } | null>(null);
  // Left behind with its report, so that coming back to it starts afresh too.
  if (chosen && chosen.key !== key) setChosen(null);
  const choices = chosen?.key === key ? chosen.choices : NO_CHOICES;
  const choose = (dimension: string, ids: readonly RecordId[]) =>
    setChosen((prev) => ({ key, choices: { ...(prev?.key === key ? prev.choices : NO_CHOICES), [dimension]: ids } }));

  const readable = (target: UserFilterTarget) =>
    !permissions.isLoaded
    || (permissions.can(target.object, 'read')
      && target.reads.every(({ object, field }) => permissions.checkField(object, field, 'read')));
  const controls = (resolved?.key === key ? resolved.targets : []).filter(readable).map((resolvedTarget) => {
    // A parent field that is served and still not the reader's to read cannot be
    // asked for what is below a choice, so the choice counts only itself.
    const { object, treeParent } = resolvedTarget;
    const target = treeParent && permissions.isLoaded && !permissions.checkField(object, treeParent, 'read')
      ? { ...resolvedTarget, treeParent: undefined }
      : resolvedTarget;
    const own = pickLocalized(target.dimensionLabel, language);
    const fromField = pickLocalized(target.fieldLabel, language);
    return {
      target,
      label: own || !fromField
        ? fieldLabel(target.baseObject, target.dimension, own || target.dimension)
        : fieldLabel(target.owner, target.field, fromField),
      value: choices[target.dimension] ?? [],
    };
  });

  // The chosen trees, spelled as data: the read below runs again when this
  // changes and at no other render.
  const active = controls.filter((control) => control.value.length > 0);
  const treeKey = JSON.stringify(
    active.flatMap(({ target, value }) =>
      target.treeParent ? [{ dimension: target.dimension, object: target.object, parent: target.treeParent, ids: value }] : []),
  );
  const [treeRead, setTreeRead] = React.useState<TreeRead | null>(null);
  React.useEffect(() => {
    const trees = JSON.parse(treeKey) as Array<{ dimension: string; object: string; parent: string; ids: RecordId[] }>;
    if (trees.length === 0 || !dataSource) return undefined;
    let cancelled = false;
    (async () => {
      const read: TreeRead = { key: treeKey, ids: {} };
      await Promise.all(trees.map(async ({ dimension, object, parent, ids }) => {
        try {
          const below = await readTreeDescendants(dataSource, object, parent, ids);
          if (below.status === 'ok') read.ids[dimension] = below.ids;
          else read.failed ??= { dimension };
        } catch (error) {
          // A refusal reads as the table's own does: in the server's words only
          // where it marked them for the person.
          read.failed ??= classifyLoadError(error) === 'forbidden'
            ? { dimension, forbidden: true, refusal: declaredUserMessage(error) ?? undefined }
            : { dimension, reason: String((error as Error)?.message ?? error) };
        }
      }));
      if (!cancelled) setTreeRead(read);
    })();
    return () => {
      cancelled = true;
    };
  }, [treeKey, dataSource]);

  const scope = ((): ReportUserFilters['scope'] => {
    const needsTrees = active.some(({ target }) => target.treeParent);
    const read = treeRead?.key === treeKey ? treeRead : undefined;
    if (needsTrees && !read) return { status: 'loading' };
    if (needsTrees && read?.failed) {
      const { dimension, reason, forbidden, refusal } = read.failed;
      if (forbidden) return { status: 'error', forbidden, refusal };
      const label = active.find(({ target }) => target.dimension === dimension)?.label ?? dimension;
      return {
        status: 'error',
        message: reason === undefined
          ? t('report.userFilters.tooLarge', {
              defaultValue: 'Your choice in “{{label}}” covers more than {{limit}} records with everything below it. Choose something further down to see the numbers.',
              label,
              limit: TREE_DESCENDANT_LIMIT.toLocaleString(language),
            })
          : t('report.userFilters.belowUnreadable', {
              defaultValue: 'What is below your choice in “{{label}}” could not be read, so the numbers are not shown ({{reason}}).',
              label,
              reason,
            }),
      };
    }
    return {
      status: 'ready',
      filter: active.reduce<Record<string, unknown> | undefined>(
        (filter, { target, value }) =>
          mergeFilters(filter, choiceFilter(target, target.treeParent ? (read?.ids[target.dimension] ?? value) : value)),
        undefined,
      ),
    };
  })();

  return { controls, choose, scope };
}

/** The controls, one labelled record picker each; nothing when there is none to draw. */
export function ReportUserFilterControls({ controls, choose }: Pick<ReportUserFilters, 'controls' | 'choose'>) {
  const tt = useSafeTranslate();
  const id = React.useId();
  if (controls.length === 0) return null;
  return (
    <div
      className="flex flex-wrap items-start gap-3"
      role="group"
      aria-label={tt('report.userFilters.label', 'Report filters')}
      data-testid="report-user-filters"
    >
      {controls.map(({ target, label, value }) => {
        const labelId = `${id}-${target.dimension}`;
        const scopeId = `${labelId}-scope`;
        return (
          <div
            key={target.dimension}
            className="flex w-full flex-col gap-1 sm:w-60"
            role="group"
            aria-labelledby={labelId}
            aria-describedby={scopeId}
            data-testid={`report-user-filter-${target.dimension}`}
          >
            <span id={labelId} className="text-xs font-medium text-muted-foreground">{label}</span>
            <LookupValuePicker
              field={{
                value: target.field,
                label,
                type: target.type,
                referenceTo: target.object,
                displayField: target.displayField,
              }}
              value={[...value]}
              multiple
              onChange={(next) => choose(target.dimension, Array.isArray(next) ? (next as RecordId[]) : [])}
            />
            <p id={scopeId} className="text-xs text-muted-foreground">
              {target.treeParent
                ? tt('report.userFilters.covers', 'A choice includes everything below it and counts only records you can open.')
                : tt('report.userFilters.coversChosen', 'A choice counts only the records you pick, nothing below them.')}
            </p>
          </div>
        );
      })}
    </div>
  );
}
