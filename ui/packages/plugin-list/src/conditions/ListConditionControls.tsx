/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The list's filter and sort controls: what the view bar's 「Filter」 and
 * 「Sort」 open, and the condition row under the bar.
 *
 * - `FilterPanel`: the field list → that field's values → the list filters on
 *   every pick. Its footer opens the advanced panel the host passes
 *   (`renderAdvanced`, today's `FilterBuilder`), kept for 「or」 groups.
 * - `SortPanel`: the same field list with the direction on top; one click on
 *   a field adds a sort level (or sets that level's direction).
 * - `ConditionChipRow`: sort chips, then the view's own conditions as locked
 *   chips (less the ones the host draws itself, `hostDrawnFields`), then the
 *   reader's filter chips, 「+ Add filter」 and 「Reset」 (only while the host
 *   has something to reset). It draws nothing at all while there is nothing
 *   to show, so the row the host reserves for it takes no height.
 *
 * All three are controlled: they read the host's filter group and sort array
 * and hand back the next one. Nothing here stores anything or changes what a
 * filter row or a sort entry looks like. The row makes two reads, both
 * through the host's data source: the names of the records a lookup condition
 * points at (`useLookupValueNames`), so a chip says 「Account: Globex」, not
 * the record's id; and the definition of the object a view condition on a
 * related record's field reaches (`useRelatedConditionFields`), so that chip
 * says 「Account › Industry: Technology」. A host that filters by the fields of
 * related records reads them once for all of it (`useRelatedConditions`).
 */

import * as React from 'react';
import {
  cn,
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
  type FilterBuilderRow,
  type FilterBuilderRowGroup,
  type SortItem,
} from '@object-ui/components';
import {
  parentRelationshipFieldDef,
  referencedRecordTitle,
  relatedConditionPaths,
  toFilterNodeSafely,
  UNMATERIALIZED_FIELD_TYPES,
  type parseRelatedColumn,
} from '@object-ui/core';
import { usePredicateScope } from '@object-ui/react';
import { useRelatedColumns, useRelatedFieldChoices, type RelatedColumnFace } from '@object-ui/plugin-grid';
import { formatConditionDate } from './conditionDates';
import type { DataSource } from '@object-ui/types';
import { isMultiValueField, isViewFilterFieldReference } from '@objectstack/spec/browser-safe';
import { countryChoices, isCountryCodeField } from '@object-ui/fields';
import { useDisplayLocale, useSafeFieldLabel } from '@object-ui/i18n';
import { ArrowDown, ArrowUp, ArrowUpDown, ListFilter, Lock, Plus, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import { GoneIcon, UnreadCondition, closedFieldOf, namesOfCondition } from './closedConditions';
import { closedLevelOf } from './closedLevels';
import { FieldList, type RelatedFieldGroup } from './FieldList';
import { FilterValuePanel, isQuickRowApplied, quickDateWindowOf } from './FilterValuePanel';
import {
  addSortLevel,
  chipsAreIndependent,
  comparedFieldLabel,
  defaultQuickOperator,
  fieldNamesOf,
  isValuelessOperator,
  newConditionId,
  quickFilterFamily,
  quickRowFamily,
  readViewConditions,
  placeCondition,
  relationPathOf,
  removeCondition,
  seedValueFor,
  upsertCondition,
  valueRowOn,
  type ConditionField,
  type ViewConditionChip,
} from './conditionModel';
import { quickDateWindowLabel, quickOperatorLabel, useListConditionTranslation } from './conditionTranslations';
import { FILTER_ADD_STOP, FILTER_STOP, useFocusAfterRemoval } from './useFocusAfterRemoval';

type Translate = ReturnType<typeof useListConditionTranslation>['t'];

const POPOVER_CLASS = 'w-auto p-0';

// ---------------------------------------------------------------------------
// Chip wording
// ---------------------------------------------------------------------------

function optionLabel(field: ConditionField | undefined, raw: unknown): string {
  const hit = field?.options?.find((o) => String(o.value) === String(raw));
  return hit ? hit.label : String(raw);
}

/**
 * A boolean condition's value: Yes and No for the spellings the server reads
 * as one (`booleanComparandDoorVerdict` in `@objectstack/spec/data`: the
 * boolean, `1` / `0`, and each as a string), and any other value as it was
 * written. Such a value is refused by the server, so the chip must show what
 * the view holds, never a No nobody wrote.
 */
function booleanWord(value: unknown, t: Translate): string {
  const written = String(value);
  if (written === 'true' || written === '1') return t('listConditions.filter.yes');
  if (written === 'false' || written === '0') return t('listConditions.filter.no');
  return written;
}

/** The name of the record a lookup value points at (`undefined` while it is not read), or of the signed-in user for their own id. */
export type LookupValueName = (field: string, id: string) => string | undefined;

/**
 * The value half of a chip: 「Negotiation, Proposal」, 「≥ 100」, 「Today」.
 * A lookup's value is the referenced record's name when `nameOf` has it, and
 * its id only when the name cannot be read; on any other field the signed-in
 * user's own id reads as their name (objectstack#47960). A date field's value reads as a
 * date in `locale` (`formatConditionDate`), never as the stored ISO string.
 */
export function describeConditionValue(
  field: ConditionField | undefined,
  operator: string,
  value: unknown,
  t: Translate,
  nameOf: LookupValueName | undefined,
  // Required, so no caller formats a date in the runtime's default locale by omission.
  locale: string,
  /** Where the label of a second field the condition compares with is found. */
  fields: ReadonlyArray<ConditionField> = [],
): string {
  if (field?.related?.gone) return t('listConditions.related.goneValue');
  const opLabel = quickOperatorLabel(operator, t);
  // The operator is always named here: 「equals Billing City」, never a bare label that reads as a value.
  if (isViewFilterFieldReference(value)) return `${opLabel} ${comparedFieldLabel(field, value.$field, fields)}`;
  if (isValuelessOperator(operator)) return opLabel;
  const family = quickRowFamily(field, { operator });
  const joiner = t('listConditions.chips.listJoiner');
  const list = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
  let text: string;
  // A named window says what it is on its own: 「Today」, not 「between Today」.
  const window = family === 'date' && operator === 'between' ? quickDateWindowOf(value as FilterBuilderRow['value']) : undefined;
  if (window) return quickDateWindowLabel(window, t);
  const shown = family === 'date' ? (v: unknown) => formatConditionDate(v, field?.type, locale, operator) : String;
  if (family === 'boolean') {
    text = list.map((v) => booleanWord(v, t)).join(joiner);
  } else if (operator === 'between') {
    // A bound not filled in yet is named as missing, so 「Dec 1 – …」 never reads as a range in force.
    text = list.map((v) => (v === '' ? '…' : shown(v))).join(' – ');
  } else if (family === 'option') {
    text = list.map((v) => optionLabel(field, v)).join(joiner);
  } else if (family === 'lookup' && field && nameOf) {
    text = list.map((v) => nameOf(field.value, String(v)) ?? String(v)).join(joiner);
  } else {
    text = list.map((v) => (field && nameOf?.(field.value, String(v))) ?? shown(v)).join(joiner);
  }
  // 「is any of」 is what a value list means on its own; every other operator is
  // named, and with no value it is the operator alone, never one with a trailing space.
  if (operator === 'in' || (operator === 'equals' && (family === 'option' || family === 'boolean'))) return text || opLabel;
  return text ? `${opLabel} ${text}` : opLabel;
}

function chipText(
  field: ConditionField | undefined,
  fieldName: string | undefined,
  operator: string,
  value: unknown,
  t: Translate,
  nameOf: LookupValueName | undefined,
  locale: string,
  fields: ReadonlyArray<ConditionField>,
) {
  // Its icon and the list's own line say it is not in force.
  if (field?.related?.gone) return field.label;
  const closed = closedFieldOf({ field: fieldName, value }, fields);
  if (closed) return closed.label;
  return t('listConditions.chips.pattern', {
    field: field?.label ?? fieldName ?? '',
    value: describeConditionValue(field, operator, value, t, nameOf, locale, fields),
  });
}

function viewChipText(
  chip: ViewConditionChip,
  fields: ReadonlyArray<ConditionField>,
  t: Translate,
  nameOf: LookupValueName | undefined,
  relatedFieldOf: RelatedFieldOf | undefined,
  locale: string,
): string {
  if (chip.anyOf) {
    return chip.anyOf.map((member) => viewChipText(member, fields, t, nameOf, relatedFieldOf, locale)).join(t('listConditions.chips.or'));
  }
  if (!chip.field || !chip.operator) return t('listConditions.chips.viewFilter');
  const closed = closedFieldOf(chip, fields);
  if (closed) return closed.label;
  // A path the host reads for the filter panel is named by the panel's own words.
  const held = fields.find((f) => f.value === chip.field);
  const path = held ? undefined : relationPathOf(chip.field);
  if (path) {
    // A related record's field: 「Account › Industry: Technology」, each name
    // its label where one is known and its raw name where none is. No record
    // name is read for it (`nameOf` names the list's own lookups only).
    const related = relatedFieldOf?.(chip.field);
    const compared = isViewFilterFieldReference(chip.value) ? relatedFieldOf?.(`${path.lookup}.${chip.value.$field}`) : undefined;
    const label = t('listConditions.chips.relationPath', {
      lookup: fields.find((f) => f.value === path.lookup)?.label ?? path.lookup,
      field: related?.label ?? path.field,
    });
    return t('listConditions.chips.pattern', {
      field: label,
      value: describeConditionValue(related, chip.operator, chip.value, t, undefined, locale, compared ? [compared] : []),
    });
  }
  return chipText(held, chip.field, chip.operator, chip.value, t, nameOf, locale, fields);
}

// ---------------------------------------------------------------------------
// Related fields
// ---------------------------------------------------------------------------

/** A related record's field, by its chip path `<lookup>.<field>`, or `undefined` while it is not read. */
export type RelatedFieldOf = (path: string) => ConditionField | undefined;

/** The value of a declared option (an array of `{ value, label }` or a keyed object) and its declared label. */
function declaredOptions(raw: unknown): Array<{ value: string; label: string }> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  if (Array.isArray(raw)) {
    return raw.map((o) => {
      const value = o && typeof o === 'object' ? (o as { value?: unknown }).value : o;
      const label = o && typeof o === 'object' ? (o as { label?: unknown }).label : undefined;
      return { value: String(value), label: typeof label === 'string' && label ? label : String(value) };
    });
  }
  return Object.entries(raw as Record<string, unknown>).map(([value, meta]) => {
    const label = meta && typeof meta === 'object' ? (meta as { label?: unknown }).label : undefined;
    return { value, label: typeof label === 'string' && label ? label : value };
  });
}

/**
 * The related fields the view's relation-path chips name (`<lookup>.<field>`),
 * read from the definition of the object each lookup points at
 * (`referenceTo`) through the host's data source: one definition read per
 * target, again only when the targets change. The field's label and its
 * options' labels are translated as the list translates its own fields
 * (`fields.<object>.<field>`, `fieldOptions.<object>.<field>.<value>`), with
 * the declared label, then the raw name, as the fallback.
 *
 * Keyed on the targets it reads, never on the identity of the arrays the host
 * rebuilds every render (`ui/AGENTS.md` #10). A read that fails answers
 * `undefined`: the chip keeps the raw names.
 */
export function useRelatedConditionFields(
  dataSource: Pick<DataSource, 'getObjectSchema'> | null | undefined,
  fields: ReadonlyArray<ConditionField>,
  conditions: ReadonlyArray<NamedCondition>,
): RelatedFieldOf {
  const { fieldLabel, translateOptions } = useSafeFieldLabel();
  const locale = useDisplayLocale();
  const wanted = new Set<string>();
  for (const condition of conditions) {
    const path = relationPathOf(condition.field);
    const target = path ? fields.find((f) => f.value === path.lookup)?.referenceTo : undefined;
    if (target) wanted.add(target);
  }
  const readKey = JSON.stringify([...wanted].sort());

  const [read, setRead] = React.useState<{ key: string; defs: ReadonlyMap<string, unknown> } | null>(null);

  React.useEffect(() => {
    const targets = JSON.parse(readKey) as string[];
    if (targets.length === 0 || !dataSource || typeof dataSource.getObjectSchema !== 'function') return;
    let cancelled = false;
    void Promise.all(
      targets.map(async (target) => {
        try {
          return [target, await dataSource.getObjectSchema(target)] as const;
        } catch {
          // The chip keeps the raw names: the labels are a courtesy, the condition still filters.
          return [target, undefined] as const;
        }
      }),
    ).then((answers) => {
      if (!cancelled) setRead({ key: readKey, defs: new Map(answers) });
    });
    return () => {
      cancelled = true;
    };
  }, [dataSource, readKey]);

  const defs = read?.key === readKey ? read.defs : undefined;
  return React.useCallback<RelatedFieldOf>(
    (chipField) => {
      const path = relationPathOf(chipField);
      const target = path ? fields.find((f) => f.value === path.lookup)?.referenceTo : undefined;
      if (!path || !target) return undefined;
      const def = defs?.get(target) as { fields?: Record<string, { label?: unknown; type?: unknown; multiple?: unknown; options?: unknown; valueDomain?: unknown }> } | undefined;
      const declared = def?.fields?.[path.field];
      if (!declared) return undefined;
      const label = typeof declared.label === 'string' && declared.label ? declared.label : path.field;
      const options = isCountryCodeField(declared)
        ? countryChoices(locale)
        : declaredOptions(declared.options);
      return {
        value: path.field,
        label: fieldLabel(target, path.field, label),
        type: typeof declared.type === 'string' ? declared.type : 'text',
        multiple: declared.multiple === true,
        ...(options ? { options: translateOptions(target, path.field, options) } : {}),
      };
    },
    [defs, fields, fieldLabel, translateOptions, locale],
  );
}

/** What a filter on the fields of related records asks of the list's query. */
export interface RelatedConditionScope {
  /** The listed object's fields, by which the query lowers a path (`lowerRelatedConditions`). */
  fields: ListedFields;
  /** The paths no field answers for: the query leaves their conditions out. */
  gone: ReadonlySet<string>;
  /** The paths whose field holds several values, on which 「is any of」 is membership. */
  multiValued: ReadonlySet<string>;
  /** A definition the held conditions need is still being read: no query goes out yet. */
  pending: boolean;
}

type ListedFields = Parameters<typeof parseRelatedColumn>[1];

/** One field of a related record a condition names or may name, before the host makes a `ConditionField` of it. */
export interface RelatedConditionSource {
  path: string;
  lookup: string;
  label: string;
  shortLabel: string;
  /** The related field's own definition, its options translated. */
  def: Record<string, any>;
  offered: boolean;
  gone: boolean;
}

/** The fields of related records a list's filter reaches ({@link useRelatedConditions}). */
export interface RelatedConditions {
  /** What the query needs of the held conditions. Its identity moves only when that does. */
  scope: RelatedConditionScope;
  sources: readonly RelatedConditionSource[];
  /** The lookups whose records' fields are still being read. */
  loading: ReadonlySet<string>;
  /** The words for a field no condition can name any more. */
  goneLabel: string;
  /** The reference fields the held conditions cross: what a refusal of one is about. */
  lookups: ReadonlySet<string>;
  /**
   * The paths a held condition compares with (`<lookup>.<field>`) that the
   * reader may not use: closed to them, or missing from the related object's
   * definition as they are served it (objectstack#46825).
   */
  closedCompared: ReadonlySet<string>;
  /** The held and compared paths whose definition is still being read, but one the filter panel already offers. */
  unread: ReadonlySet<string>;
}

/**
 * The fields of related records a list's filter reaches: the ones its held
 * conditions name (the reader's rows and the view's own filter), and, once the
 * reader opens the filter's field list (`asked`), the ones 「Add column」 offers.
 * Both come from the related columns' own readers, so labels, read access and
 * what is offered are the columns'. Two things a column shows and the server
 * does not filter by are not offered: a field computed on read, and the fields
 * of an object whose records the data API does not list. A condition already
 * held on one stays, as a chip the reader can open and remove.
 *
 * `shown`: the list's own related columns, in the faces it draws them by. They
 * are offered before the reader asks, by the same rule and with no read of
 * their own, so a column's menu knows whether the panel takes its field.
 *
 * `leftOut`: names of the listed object the host already leaves out of the
 * query and says so; a condition through one is not judged a second time.
 */
export function useRelatedConditions({ dataSource, objectName, fields, filters, viewFilter, leftOut, asked, shown }: {
  dataSource: Pick<DataSource, 'getObjectSchema'> | null | undefined;
  objectName: string | undefined;
  fields: ListedFields;
  filters: FilterBuilderRowGroup;
  viewFilter?: unknown;
  leftOut?: ReadonlySet<string>;
  asked: boolean;
  shown?: ReadonlyMap<string, RelatedColumnFace>;
}): RelatedConditions {
  const { t } = useListConditionTranslation();
  const viewPaths = React.useMemo(() => {
    const lowered = toFilterNodeSafely(viewFilter);
    return lowered.ok ? relatedConditionPaths(lowered.node) : [];
  }, [viewFilter]);
  const heldKey = JSON.stringify([...new Set([
    ...viewPaths,
    ...(filters.conditions ?? []).map((c) => c.field).filter((name) => relationPathOf(name)),
  ])]);
  const held = React.useMemo(() => JSON.parse(heldKey) as string[], [heldKey]);
  const lookups = React.useMemo(() => new Set(held.map((path) => relationPathOf(path)!.lookup)), [held]);
  const comparedKey = JSON.stringify([...new Set([
    ...readViewConditions(viewFilter).flatMap((chip) => chip.anyOf ?? [chip]), ...(filters.conditions ?? []),
  ].flatMap(namesOfCondition).filter((name) => relationPathOf(name) && !held.includes(name)))]);
  const compared = React.useMemo(() => JSON.parse(comparedKey) as string[], [comparedKey]);
  const readColumns = React.useMemo(() => [...held, ...compared], [held, compared]);
  const { relatedColumn: heldColumn } = useRelatedColumns({ dataSource, objectName, fields, columns: readColumns });
  const closedKey = JSON.stringify(compared.filter((path) => heldColumn(path)?.readable === false));
  const closedCompared = React.useMemo(() => new Set(JSON.parse(closedKey) as string[]), [closedKey]);

  const choices = useRelatedFieldChoices({
    dataSource, objectName, fields: fields as Record<string, unknown> | undefined, enabled: asked,
  });
  const offeredKey = JSON.stringify(choices.map((c) => [c.lookup, c.fields.map((f) => [f.name, f.shortLabel])]));
  const offered = React.useMemo(() => JSON.parse(offeredKey) as Array<[string, Array<[string, string]>]>, [offeredKey]);
  const { relatedColumn: offeredColumn } = useRelatedColumns({
    dataSource, objectName, fields, columns: offered.flatMap(([, list]) => list.map(([name]) => name)),
  });

  const sources = React.useMemo((): RelatedConditionSource[] => {
    const loaded = new Map<string, RelatedConditionSource>();
    const offer = (path: string, face: RelatedColumnFace | null) => {
      if (loaded.has(path) || !face?.offered || !face.targetListed || UNMATERIALIZED_FIELD_TYPES.has(face.def.type)) return;
      const { lookup, label, shortLabel, def } = face;
      loaded.set(path, { path, lookup, label, shortLabel, def, offered: true, gone: false });
    };
    for (const [, list] of offered) for (const [path] of list) offer(path, offeredColumn(path));
    for (const [path, face] of shown ?? []) offer(path, face);
    for (const path of held) {
      const { lookup, field } = relationPathOf(path)!;
      if (loaded.has(path) || !fields || leftOut?.has(lookup) || parentRelationshipFieldDef(fields, path)) continue;
      const face = heldColumn(path);
      // A dotted name that starts at a declared field but reaches no related
      // record (a key of a JSON field) is a field of the list's own object.
      if (!face && parentRelationshipFieldDef(fields, lookup)) continue;
      // Every record has an `id`, whether or not its definition lists one.
      const gone = !face || !face.readable || (face.status === 'ready' && !face.declared && field !== 'id');
      loaded.set(path, {
        path, lookup, label: face?.label ?? path, shortLabel: field, def: face?.def ?? { type: 'text' }, offered: false, gone,
      });
    }
    return [...loaded.values()];
  }, [offered, offeredColumn, shown, held, heldColumn, fields, leftOut]);

  // Read for the query, so its identity moves only when what it says does.
  const heldSources = sources.filter((s) => held.includes(s.path));
  const scopeKey = JSON.stringify([
    held.some((path) => heldColumn(path)?.status === 'pending'),
    heldSources.filter((s) => s.gone).map((s) => s.path).sort(),
    heldSources.filter((s) => typeof s.def.type === 'string' && isMultiValueField({ type: s.def.type, multiple: s.def.multiple === true }))
      .map((s) => s.path).sort(),
  ]);
  const scope = React.useMemo((): RelatedConditionScope => {
    const [pending, gone, multiValued] = JSON.parse(scopeKey) as [boolean, string[], string[]];
    return { fields, pending, gone: new Set(gone), multiValued: new Set(multiValued) };
  }, [fields, scopeKey]);

  const loadingKey = JSON.stringify([
    ...choices.filter((c) => c.status === 'pending').map((c) => c.lookup),
    ...offered.filter(([, list]) => list.some(([name]) => offeredColumn(name)?.status === 'pending')).map(([lookup]) => lookup),
  ]);
  const loading = React.useMemo(() => new Set(JSON.parse(loadingKey) as string[]), [loadingKey]);
  const unreadKey = JSON.stringify(readColumns.filter((path) => (
    heldColumn(path)?.status === 'pending' && !sources.some((s) => s.offered && s.path === path))));
  const unread = React.useMemo(() => new Set(JSON.parse(unreadKey) as string[]), [unreadKey]);
  return { scope, sources, loading, goneLabel: t('listConditions.related.gone'), lookups, closedCompared, unread };
}

/**
 * The filter's fields with the related ones after them, each marked by the
 * lookup it is reached through. `candidates` name the lookups the filter does
 * not offer (one declared `hidden`). `toField` makes the field of a source:
 * the host's own mapping of a definition, so a related field takes the
 * operators and the value control it takes in a list of its own object.
 */
export function withRelatedConditionFields<T extends ConditionField>(
  own: ReadonlyArray<T>,
  candidates: ReadonlyArray<ConditionField>,
  { sources, loading, goneLabel }: Pick<RelatedConditions, 'sources' | 'loading' | 'goneLabel'>,
  toField: (source: RelatedConditionSource) => T,
): T[] {
  if (sources.length === 0 && loading.size === 0) return [...own];
  return [
    ...own.map((field) => (loading.has(field.value) ? { ...field, relatedPending: true } : field)),
    ...sources.map((source): T => {
      const { path, lookup, shortLabel, offered, gone } = source;
      if (!gone) {
        const lookupLabel = candidates.find((f) => f.value === lookup)?.label ?? lookup;
        return { ...toField(source), related: { lookup, lookupLabel, shortLabel, offered } };
      }
      // A deleted field and a hidden one read the same, and neither is named;
      // nor is a lookup the reader is not offered.
      const via = own.find((f) => f.value === lookup)?.label;
      return {
        ...toField({ ...source, def: { type: 'text' } }),
        value: path,
        label: via ? `${via} › ${goneLabel}` : goneLabel,
        related: { lookup, lookupLabel: via ?? goneLabel, shortLabel: goneLabel, offered: false, gone: true },
      };
    }),
  ];
}

/**
 * The fields the advanced panel lists, which has no mark for one that is only
 * named: such a field stands there while a condition of `group` is on it, so
 * its row reads and can be changed or removed.
 */
export function advancedFilterFields<T extends ConditionField>(fields: ReadonlyArray<T>, group: FilterBuilderRowGroup): T[] {
  const held = fieldNamesOf(group.conditions);
  return fields.filter((f) => !f.disabled || held.has(f.value));
}

/** Whether the filter panel's field list offers `name`, a related field's path included, for a new condition. */
export function filterPanelOffers(fields: ReadonlyArray<ConditionField>, name: string): boolean {
  return fields.some((f) => f.value === name && !f.disabled && !f.related)
    || relatedGroupsOf(fields).some((group) => group.fields.some((f) => f.value === name));
}

/** The related fields among `fields` a new condition may take, grouped by lookup for the field list. */
function relatedGroupsOf(fields: ReadonlyArray<ConditionField>): RelatedFieldGroup[] {
  return fields.filter((f) => !f.related).flatMap((lookup): RelatedFieldGroup[] => {
    const list = fields.filter((f) => f.related?.offered && f.related.lookup === lookup.value);
    if (list.length === 0 && !lookup.relatedPending) return [];
    return [{
      lookup: lookup.value,
      pending: lookup.relatedPending === true,
      fields: list.map((f) => ({ value: f.value, label: f.label, type: f.type, shortLabel: f.related!.shortLabel })),
    }];
  });
}

// ---------------------------------------------------------------------------
// Lookup names
// ---------------------------------------------------------------------------

/** One condition as the name read sees it: a field and the value it compares. */
export interface NamedCondition {
  field?: string;
  operator?: string;
  value?: unknown;
}

function lookupIds(value: unknown): string[] {
  const list = Array.isArray(value) ? value : [value];
  return list
    .filter((v): v is string | number => (typeof v === 'string' && v !== '') || typeof v === 'number')
    .map(String);
}

/**
 * The names of the records the lookup conditions on screen point at, read
 * the way the lookup value picker reads them: the target's records by id
 * through the host's data source, named by the lookup's `displayField`, else
 * the target's own name field (`referencedRecordTitle`). One record read and
 * one definition read per target, again only when the ids change.
 *
 * Keyed on what it reads (targets and ids), never on the identity of the
 * arrays the host rebuilds every render (`ui/AGENTS.md` #10). A read that
 * fails, or a record nothing names, answers `undefined`: the chip keeps the id.
 *
 * A field that is no lookup does not say what its value names. One value is
 * known anyway: the signed-in user's id, which a view asks for 「mine」 with on a
 * text column too (a share's recipient, a request's approvers). It is named
 * from the session, with no read; any other id there stays as it is.
 */
export function useLookupValueNames(
  dataSource: Pick<DataSource, 'find' | 'getObjectSchema'> | null | undefined,
  fields: ReadonlyArray<ConditionField>,
  conditions: ReadonlyArray<NamedCondition>,
): LookupValueName {
  const me = usePredicateScope().current_user as { id?: unknown; name?: unknown } | undefined;
  const myId = me?.id;
  const myName = typeof me?.name === 'string' && me.name ? me.name : undefined;
  const wanted = new Map<string, Set<string>>();
  for (const condition of conditions) {
    if (!condition.field || !condition.operator || isValuelessOperator(condition.operator)) continue;
    const field = fields.find((f) => f.value === condition.field);
    if (!field?.referenceTo || quickFilterFamily(field) !== 'lookup') continue;
    const ids = lookupIds(condition.value);
    if (ids.length === 0) continue;
    const held = wanted.get(field.referenceTo) ?? new Set<string>();
    for (const id of ids) held.add(id);
    wanted.set(field.referenceTo, held);
  }
  const readKey = JSON.stringify(
    [...wanted.entries()].map(([target, ids]) => [target, [...ids].sort()] as const).sort(([a], [b]) => a.localeCompare(b)),
  );

  const [read, setRead] = React.useState<{
    key: string;
    byTarget: ReadonlyMap<string, { def: unknown; records: ReadonlyMap<string, Record<string, unknown>> }>;
  } | null>(null);

  React.useEffect(() => {
    const targets = JSON.parse(readKey) as Array<[string, string[]]>;
    if (targets.length === 0 || !dataSource || typeof dataSource.find !== 'function') return;
    let cancelled = false;
    void Promise.all(
      targets.map(async ([target, ids]) => {
        let def: unknown;
        if (typeof dataSource.getObjectSchema === 'function') {
          try {
            def = await dataSource.getObjectSchema(target);
          } catch {
            def = undefined;
          }
        }
        const records = new Map<string, Record<string, unknown>>();
        try {
          const result = await dataSource.find(target, { $top: ids.length, $filter: { id: { $in: ids } } });
          for (const record of Array.isArray(result?.data) ? result.data : []) {
            const id = (record as Record<string, unknown> | null)?.id;
            if (id !== undefined && id !== null) records.set(String(id), record as Record<string, unknown>);
          }
        } catch {
          // The chip keeps the id: the name is a courtesy, the condition still filters.
        }
        return [target, { def, records }] as const;
      }),
    ).then((answers) => {
      if (!cancelled) setRead({ key: readKey, byTarget: new Map(answers) });
    });
    return () => {
      cancelled = true;
    };
  }, [dataSource, readKey]);

  const byTarget = read?.key === readKey ? read.byTarget : undefined;
  return React.useCallback<LookupValueName>(
    (fieldName, id) => {
      const field = fields.find((f) => f.value === fieldName);
      if (field && quickFilterFamily(field) !== 'lookup') return id === myId ? myName : undefined;
      const answer = field?.referenceTo ? byTarget?.get(field.referenceTo) : undefined;
      const record = answer?.records.get(id);
      return answer && record ? referencedRecordTitle(answer.def, record, field?.displayField) : undefined;
    },
    [byTarget, fields, myId, myName],
  );
}

// ---------------------------------------------------------------------------
// FilterPanel
// ---------------------------------------------------------------------------

export interface FilterPanelProps {
  fields: ReadonlyArray<ConditionField>;
  /** The fields the view shows, in column order. */
  shownFields?: ReadonlyArray<string>;
  value: FilterBuilderRowGroup;
  onChange: (next: FilterBuilderRowGroup) => void;
  /** The advanced (multi-condition) panel, drawn by the host. */
  renderAdvanced: () => React.ReactNode;
  /** Open on this row's values instead of the field list. */
  conditionId?: string;
  /** Open on this field's values, as if it was picked from the list. */
  startField?: string;
  /** Every edit of a row, unfinished ones too, which `onChange` never carries. */
  onRowEdit?: (row: FilterBuilderRow) => void;
  /**
   * The field list's footer opens the advanced panel (the default). `false`
   * (the phone's panel, objectstack#35884, which does not edit advanced
   * filters): no footer.
   */
  advancedOffered?: boolean;
  testId?: string;
}

type FilterStep = { kind: 'fields' } | { kind: 'values'; row: FilterBuilderRow } | { kind: 'advanced' };

export function FilterPanel({
  fields,
  shownFields,
  value,
  onChange,
  renderAdvanced,
  conditionId,
  startField,
  onRowEdit,
  advancedOffered = true,
  testId = 'filter-panel',
}: FilterPanelProps) {
  const { t } = useListConditionTranslation();
  const rows = value.conditions ?? [];
  /** The row a pick of `name` opens: the one already held on that field, else a new one. */
  const rowOn = (name: string): FilterBuilderRow => {
    const held = valueRowOn(rows, name);
    if (held) return held;
    const operator = defaultQuickOperator(fields.find((f) => f.value === name));
    return { id: newConditionId(), field: name, operator, value: seedValueFor(operator, undefined) };
  };
  const [step, setStep] = React.useState<FilterStep>(() => {
    if (!chipsAreIndependent(value)) return { kind: 'advanced' };
    const row = conditionId ? rows.find((c) => c.id === conditionId) : undefined;
    if (row) return { kind: 'values', row };
    return startField ? { kind: 'values', row: rowOn(startField) } : { kind: 'fields' };
  });

  // The rows the group holds are written as the values change, and only once
  // they filter: an unfinished row is held here, never handed to the host.
  const commit = (row: FilterBuilderRow) => {
    setStep({ kind: 'values', row });
    onRowEdit?.(row);
    const held = rows.some((c) => c.id === row.id);
    if (isQuickRowApplied(row)) onChange(upsertCondition(value, row));
    else if (held) onChange(removeCondition(value, row.id));
  };

  // A new row whose operator needs no value filters as soon as it is there.
  const openRow = (row: FilterBuilderRow) => {
    if (isValuelessOperator(row.operator) && !rows.includes(row)) commit(row);
    else setStep({ kind: 'values', row });
  };
  React.useEffect(() => {
    if (startField && step.kind === 'values') openRow(step.row);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the pick the panel opened with, once
  }, []);

  if (step.kind === 'advanced') {
    return (
      <div className="w-[calc(100vw-2rem)] max-w-[600px] p-3 sm:w-[600px] sm:p-4" data-testid={`${testId}-advanced`}>
        {renderAdvanced()}
      </div>
    );
  }

  if (step.kind === 'values') {
    const field = fields.find((f) => f.value === step.row.field) ?? { value: step.row.field, label: step.row.field };
    return (
      <FilterValuePanel
        field={field}
        fields={fields}
        row={step.row}
        onChange={commit}
        onBack={conditionId ? undefined : () => setStep({ kind: 'fields' })}
        testId={`${testId}-values`}
      />
    );
  }

  return (
    <FieldList
      fields={fields.filter((f) => !f.disabled && !f.related)}
      relatedFields={relatedGroupsOf(fields)}
      shownFields={shownFields}
      onPick={(item) => openRow(rowOn(item.value))}
      testId={`${testId}-fields`}
      footer={advancedOffered ? (
        <button
          type="button"
          onClick={() => setStep({ kind: 'advanced' })}
          className="flex h-8 w-full items-center gap-2 rounded-sm px-2 text-start text-sm text-muted-foreground hover:bg-accent hover:text-foreground max-sm:h-11"
          data-testid={`${testId}-open-advanced`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
          {t('listConditions.filter.advanced')}
        </button>
      ) : undefined}
    />
  );
}

// ---------------------------------------------------------------------------
// SortPanel
// ---------------------------------------------------------------------------

export interface SortPanelProps {
  fields: ReadonlyArray<ConditionField>;
  shownFields?: ReadonlyArray<string>;
  value: ReadonlyArray<SortItem>;
  onChange: (next: SortItem[]) => void;
  /** Called after a field is picked: the host closes its popover. */
  onDone?: () => void;
  /** A row under the field list (the host's note on fields it cannot sort by). */
  footer?: React.ReactNode;
  /**
   * Every sort level in one panel, drawn by the host (today's `SortBuilder`),
   * behind the field list's footer, as the filter panel's advanced step.
   */
  renderAdvanced?: () => React.ReactNode;
  testId?: string;
}

export function SortPanel({
  fields,
  shownFields,
  value,
  onChange,
  onDone,
  footer,
  renderAdvanced,
  testId = 'sort-panel',
}: SortPanelProps) {
  const { t } = useListConditionTranslation();
  const [order, setOrder] = React.useState<'asc' | 'desc'>('asc');
  const [advanced, setAdvanced] = React.useState(false);
  if (advanced && renderAdvanced) {
    return (
      <div className="w-[calc(100vw-2rem)] max-w-[600px] p-3 sm:w-[600px] sm:p-4" data-testid={`${testId}-advanced`}>
        {renderAdvanced()}
      </div>
    );
  }
  const header = (
    <div className="flex gap-1 border-b p-1.5" role="radiogroup" aria-label={t('listConditions.sort.direction')}>
      {(['asc', 'desc'] as const).map((dir) => (
        <button
          key={dir}
          type="button"
          role="radio"
          aria-checked={order === dir}
          onClick={() => setOrder(dir)}
          className={cn(
            'flex h-7 flex-1 items-center justify-center gap-1 rounded-sm text-sm text-muted-foreground hover:bg-accent max-sm:h-11',
            order === dir && 'bg-accent font-medium text-foreground',
          )}
          data-testid={`${testId}-order-${dir}`}
        >
          {dir === 'asc' ? <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" /> : <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />}
          {dir === 'asc' ? t('listConditions.sort.ascending') : t('listConditions.sort.descending')}
        </button>
      ))}
    </div>
  );
  return (
    <FieldList
      fields={fields.filter((f) => !f.closed)}
      shownFields={shownFields}
      header={header}
      footer={
        footer || renderAdvanced ? (
          <>
            {footer}
            {renderAdvanced && (
              <button
                type="button"
                onClick={() => setAdvanced(true)}
                className="flex h-8 w-full items-center gap-2 rounded-sm px-2 text-start text-sm text-muted-foreground hover:bg-accent hover:text-foreground max-sm:h-11"
                data-testid={`${testId}-open-advanced`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                {t('listConditions.sort.advanced')}
              </button>
            )}
          </>
        ) : undefined
      }
      testId={`${testId}-fields`}
      onPick={(item) => {
        onChange(addSortLevel(value, item.value, order, newConditionId()));
        onDone?.();
      }}
    />
  );
}

// ---------------------------------------------------------------------------
// ConditionChipRow
// ---------------------------------------------------------------------------

export interface ConditionChipRowProps {
  sort: ReadonlyArray<SortItem>;
  sortFields: ReadonlyArray<ConditionField>;
  /**
   * Kept for hosts that pass it; the row writes no sort itself since
   * objectstack#35878 — its one sort chip opens `renderSortPanel`, which writes.
   */
  onSortChange?: (next: SortItem[]) => void;
  filters: FilterBuilderRowGroup;
  filterFields: ReadonlyArray<ConditionField>;
  onFiltersChange: (next: FilterBuilderRowGroup) => void;
  /** The view's own filter, drawn as locked chips. */
  viewFilter?: unknown;
  /**
   * Fields whose conditions in `viewFilter` the HOST draws itself (the data
   * page's 「Filtered by」 tags for its address conditions): they still filter,
   * and the row draws no locked chip for them, so each condition shows once.
   */
  hostDrawnFields?: ReadonlyArray<string>;
  /** Where the names of the records a lookup condition points at are read. */
  dataSource?: Pick<DataSource, 'find' | 'getObjectSchema'> | null;
  shownFields?: ReadonlyArray<string>;
  renderAdvanced: () => React.ReactNode;
  /**
   * Every sort level in one panel, drawn by the host (the Sort panel's
   * 「all sort levels」 step): a sort chip opens it (objectstack#35876). The
   * chip itself never changes the sort.
   */
  renderSortLevels: () => React.ReactNode;
  /**
   * Back to the view as saved. Drawn only when passed: the host passes it
   * only while the reader has something of their own to reset.
   */
  onReset?: () => void;
  /** Extra chips the host draws after the filter chips (its own quick filters). */
  trailing?: React.ReactNode;
  /**
   * The sort panel the one sort chip (or, with no sort, the 「Sort」 button)
   * opens (objectstack#35878), as a function of the call that closes it.
   * Absent ⇒ no sort chip and no 「Sort」 button: the row draws the filter
   * half only.
   */
  renderSortPanel?: (close: () => void) => React.ReactNode;
  /**
   * The host's end of the row (objectstack#35878: 「Personalized · Reset」),
   * drawn at the right in place of the row's own 「Reset」.
   */
  end?: React.ReactNode;
  /** The reader may add a filter (`userActions.filter`); `false` ⇒ no 「Filter」 and no 「+」. */
  filterOffered?: boolean;
  /**
   * Open the filter panel on this field, as a column's menu asks; a new object
   * is a new request. Escape then gives focus back to where it was.
   */
  filterAsked?: { field: string };
  /** The reader opened the filter's panel: the host reads the fields it offers on demand. */
  onFilterOpen?: () => void;
  /**
   * objectstack#35892 — where the row may be narrow (a record page's related
   * tab, in a drawer too): below 28rem of the row's own width the 「Sort」 and
   * 「Filter」 buttons and the sort chip keep their icon alone, named by their
   * `aria-label` and `title`.
   */
  collapsibleLabels?: boolean;
  className?: string;
}

const CHIP_CLASS =
  'inline-flex h-6 max-w-[280px] shrink-0 items-center gap-1 rounded-md border px-2 text-sm leading-none';

/** The ring of the row's other buttons, on the whole chip while the button that opens it has keyboard focus. Inset: the row scrolls sideways and would cut it. */
const FILTER_CHIP_FOCUS = 'has-[[data-filter-stop]:focus-visible]:ring-2 has-[[data-filter-stop]:focus-visible]:ring-inset has-[[data-filter-stop]:focus-visible]:ring-ring';

/**
 * A control of the condition row below `sm`: 44 px on both sides (WCAG 2.5.5),
 * as the bar's Filter and Sort triggers were before they moved here
 * (objectstack#35878).
 */
const ROW_TOUCH_TARGET = 'max-sm:h-11 max-sm:min-w-11';

/** 「Sort」, 「Filter」 and 「+」 before anything is set: dashed, so they do not read as a condition in force. */
const EMPTY_BUTTON_CLASS =
  'max-sm:h-11 max-sm:min-w-11 inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-dashed px-2 text-sm leading-none text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring';

export function ConditionChipRow({
  sort,
  sortFields,
  filters,
  filterFields,
  onFiltersChange,
  viewFilter,
  hostDrawnFields,
  dataSource,
  shownFields,
  renderAdvanced,
  renderSortLevels,
  onReset,
  trailing,
  renderSortPanel,
  end,
  filterOffered = true,
  onFilterOpen,
  filterAsked,
  collapsibleLabels = false,
  className,
}: ConditionChipRowProps) {
  const { t } = useListConditionTranslation();
  const locale = useDisplayLocale();
  const [openChip, setOpenChip] = React.useState<string | null>(null);
  // The row being edited in its chip's open panel, and its place in the group.
  // Half a range filters nothing, so the panel takes the row out of the group;
  // the chip the panel hangs from stays until the panel closes, else it would
  // take the panel with it before the second bound (objectstack#43786). Its
  // field is kept too: a host offers a hidden field only while the group names
  // it, so the field leaves `filterFields` with the row.
  const [edited, setEdited] = React.useState<{ row: FilterBuilderRow; at: number; field?: ConditionField } | null>(null);
  const rowRef = React.useRef<HTMLDivElement | null>(null);
  const leaving = useFocusAfterRemoval(rowRef);
  // The field the add panel opens on, and where focus was, when `filterAsked`
  // opened the panel rather than a button of this row.
  const [startField, setStartField] = React.useState<string | undefined>(undefined);
  const openedFrom = React.useRef<Element | null>(null);
  const openPanel = (key: string | null, asked?: string) => {
    if (key !== null) {
      setStartField(asked);
      openedFrom.current = asked ? document.activeElement : null;
    }
    // Closed unfinished, the filter goes, and its chip with it.
    if (unfinished) leaving(chipRows.indexOf(unfinished.row));
    setOpenChip(key);
    setEdited(null);
    if (key !== null && key !== 'sort') onFilterOpen?.();
  };
  // A request already answered, or made before this row was drawn, opens nothing.
  const answered = React.useRef(filterAsked);
  React.useEffect(() => {
    if (!filterAsked || answered.current === filterAsked) return;
    answered.current = filterAsked;
    const held = independent ? valueRowOn(chipRows, filterAsked.field) : undefined;
    openPanel(held?.id ?? 'add', filterAsked.field);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one request, one opening
  }, [filterAsked]);

  // Keyed on the names, not on the array the host may rebuild every render.
  const hostDrawnKey = (hostDrawnFields ?? []).join('\u0000');
  const viewChips = React.useMemo(() => {
    const hostDrawn = new Set(hostDrawnKey ? hostDrawnKey.split('\u0000') : []);
    return readViewConditions(viewFilter).filter((chip) => !(chip.field && hostDrawn.has(chip.field)));
  }, [viewFilter, hostDrawnKey]);
  const rows = filters.conditions ?? [];
  const appliedRows = rows.filter(isQuickRowApplied);
  const unfinished = edited && edited.row.id === openChip && !rows.some((c) => c.id === edited.row.id) ? edited : null;
  const chipRows = unfinished
    ? (placeCondition(filters, unfinished.row, unfinished.at).conditions ?? []).filter((c) => c === unfinished.row || isQuickRowApplied(c))
    : appliedRows;
  const heldField = unfinished?.field;
  const rowFields = heldField && !filterFields.some((f) => f.value === heldField.value) ? [...filterFields, heldField] : filterFields;
  const namedConditions = [
    ...viewChips.flatMap((chip) => (chip.anyOf ? chip.anyOf : [chip])),
    ...appliedRows,
  ];
  const nameOf = useLookupValueNames(dataSource, filterFields, namedConditions);
  const relatedFieldOf = useRelatedConditionFields(
    dataSource, filterFields, namedConditions.filter((c) => !filterFields.some((f) => f.related && f.value === c.field)),
  );
  const independent = chipsAreIndependent(filters);
  // Nothing to show and nothing to offer: the row the host reserves stays empty.
  if (!renderSortPanel && !filterOffered && !end && !trailing && sort.length === 0 && viewChips.length === 0 && chipRows.length === 0) {
    return null;
  }

  const fieldOf = (list: ReadonlyArray<ConditionField>, name: string) => list.find((f) => f.value === name);
  const goneOf = (name: string | undefined) => !!name && fieldOf(rowFields, name)?.related?.gone === true;
  // objectstack#35892 — under `collapsibleLabels`, a button's words go below
  // 28rem of the row's width (the row is its own container, `@container/conditions`).
  const collapsingLabel = collapsibleLabels ? 'hidden @[28rem]/conditions:inline' : undefined;
  // The chip names the first level; of a closed one it says only that there is one, or, unread, nothing yet.
  const closedSort = sort.length > 0 ? closedLevelOf(sort[0].field, sortFields) : undefined;
  let sortChipName = t('listConditions.chips.sort');
  if (closedSort) {
    if (!closedSort.unread) sortChipName = t('listConditions.chips.pattern', { field: sortChipName, value: closedSort.label });
  } else if (sort.length > 0) {
    sortChipName = t('listConditions.chips.sortedBy', { field: fieldOf(sortFields, sort[0].field)?.label ?? sort[0].field });
  }

  const filterPopover = (key: string, trigger: React.ReactNode, conditionId?: string) => (
    <Popover key={key} open={openChip === key} onOpenChange={(open) => openPanel(open ? key : null)}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align="start"
        className={POPOVER_CLASS}
        data-testid={`condition-popover-${key}`}
        // A press elsewhere puts focus there itself.
        onInteractOutside={() => { openedFrom.current = null; }}
        onCloseAutoFocus={(event) => {
          const from = openedFrom.current;
          openedFrom.current = null;
          if (!(from instanceof HTMLElement) || !from.isConnected || from === document.body) return;
          event.preventDefault();
          from.focus();
        }}
      >
        <FilterPanel
          fields={conditionId ? rowFields : filterFields}
          shownFields={shownFields}
          value={filters}
          // A row finished again goes back to its own place, not to the end.
          onChange={(next) => {
            const back = unfinished && next.conditions?.find((c) => c.id === unfinished.row.id);
            onFiltersChange(back ? placeCondition(next, back, unfinished.at) : next);
          }}
          renderAdvanced={renderAdvanced}
          conditionId={conditionId}
          startField={key === 'add' ? startField : undefined}
          onRowEdit={conditionId ? (row) => setEdited({
            row,
            at: unfinished?.at ?? rows.findIndex((c) => c.id === row.id),
            field: fieldOf(rowFields, row.field),
          }) : undefined}
          // The add-a-filter panel is the list's Filter panel (it was the
          // bar's Filter popover before objectstack#35878): its own id.
          testId={key === 'add' ? undefined : `condition-panel-${key}`}
        />
      </PopoverContent>
    </Popover>
  );

  return (
    <div
      ref={rowRef}
      role="group"
      aria-label={t('listConditions.chips.region')}
      // One line at every width: what does not fit scrolls sideways
      // (objectstack#35878).
      className={cn(
        'flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-x-auto',
        collapsibleLabels && '@container/conditions',
        className,
      )}
      data-testid="condition-chips"
    >
      {/* objectstack#35878 — the sort, at any number of levels, is ONE chip:
          「Sorted by X」, 「+N」 for the levels after the first. With no sort
          it is the dashed 「Sort」 button, which opens the sort panel; the
          chip opens every level at once (objectstack#35876). */}
      {renderSortPanel && (
        <Popover open={openChip === 'sort'} onOpenChange={(open) => openPanel(open ? 'sort' : null)}>
          <PopoverTrigger asChild>
            {sort.length > 0 ? (
              <button
                type="button"
                className={cn(CHIP_CLASS, ROW_TOUCH_TARGET, 'border-primary/30 bg-primary/5 text-foreground hover:bg-primary/10')}
                data-testid="condition-sort"
                data-levels={sort.length}
                {...(collapsibleLabels || closedSort?.unread ? { 'aria-label': sortChipName, title: sortChipName } : {})}
              >
                <ArrowUpDown className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className={cn('truncate', collapsingLabel)}>
                  {closedSort?.unread ? <UnreadCondition /> : sortChipName}
                </span>
                {sort.length > 1 && (
                  <span className="rounded bg-muted px-1 text-xs tabular-nums text-muted-foreground" data-testid="sort-chip-more">
                    +{sort.length - 1}
                  </span>
                )}
              </button>
            ) : (
              <button
                type="button"
                className={EMPTY_BUTTON_CLASS}
                data-testid="condition-sort"
                data-levels={0}
                {...(collapsibleLabels ? { 'aria-label': sortChipName, title: sortChipName } : {})}
              >
                <ArrowUpDown className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className={collapsingLabel}>{t('listConditions.chips.sort')}</span>
              </button>
            )}
          </PopoverTrigger>
          <PopoverContent align="start" className={POPOVER_CLASS} data-testid="condition-popover-sort">
            {sort.length > 0 ? (
              // objectstack#35876 — a sort in force opens every level in one
              // panel; the chip never flips a direction itself.
              <div className="w-[calc(100vw-2rem)] max-w-[600px] p-3 sm:w-[600px] sm:p-4" data-testid="sort-chip-panel">
                {renderSortLevels()}
              </div>
            ) : (
              renderSortPanel(() => setOpenChip(null))
            )}
          </PopoverContent>
        </Popover>
      )}

      {viewChips.map((chip) => {
        if ((chip.anyOf ?? [chip]).some((member) => closedFieldOf(member, filterFields)?.unread)) {
          return <span key={chip.key} className={cn(CHIP_CLASS, 'border-dashed bg-muted/60')}><UnreadCondition /></span>;
        }
        const text = viewChipText(chip, filterFields, t, nameOf, relatedFieldOf, locale);
        return (
          <span
            key={chip.key}
            className={cn(CHIP_CLASS, 'border-dashed bg-muted/60 text-muted-foreground')}
            // The words too: the chip cuts a long one, and two field labels are long.
            title={`${text} · ${t('listConditions.chips.viewOwn')}`}
            aria-label={`${text} · ${t('listConditions.chips.viewOwn')}`}
            data-testid="view-condition-chip"
            data-locked="true"
            data-field={closedFieldOf(chip, filterFields) || goneOf(chip.field) ? undefined : chip.field}
          >
            {goneOf(chip.field) ? <GoneIcon /> : <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />}
            <span className="truncate">{text}</span>
          </span>
        );
      })}

      {independent
        ? chipRows.map((row, at) => {
            if (closedFieldOf(row, rowFields)?.unread) {
              return <span key={row.id} className={cn(CHIP_CLASS, 'bg-background')}><UnreadCondition /></span>;
            }
            const field = fieldOf(rowFields, row.field);
            const text = chipText(field, row.field, row.operator, row.value, t, nameOf, locale, rowFields);
            if (closedFieldOf(row, rowFields)) {
              return (
                <span key={row.id} className={cn(CHIP_CLASS, FILTER_CHIP_FOCUS, 'bg-background text-foreground')} data-testid="filter-chip-closed">
                  <GoneIcon />
                  <span className="min-w-0 truncate" title={text}>{text}</span>
                  <button
                    type="button"
                    className="ms-0.5 rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none"
                    onClick={() => {
                      leaving(at);
                      onFiltersChange(removeCondition(filters, row.id));
                    }}
                    aria-label={t('listConditions.chips.remove', { label: text })}
                    data-testid="filter-chip-remove-closed"
                    {...FILTER_STOP}
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </span>
              );
            }
            return (
              <span
                key={row.id}
                className={cn(CHIP_CLASS, FILTER_CHIP_FOCUS, row === unfinished?.row ? 'border-dashed text-muted-foreground' : 'bg-background text-foreground')}
                data-testid={`filter-chip-${row.field}`}
                data-gone={goneOf(row.field) || undefined}
              >
                {goneOf(row.field) && <GoneIcon />}
                {filterPopover(
                  row.id,
                  <button type="button" className="min-w-0 truncate focus-visible:outline-none" title={text} data-testid={`filter-chip-open-${row.field}`} {...FILTER_STOP}>
                    {text}
                  </button>,
                  row.id,
                )}
                <button
                  type="button"
                  className="ms-0.5 rounded-full text-muted-foreground hover:text-foreground"
                  onClick={() => {
                    if (row === unfinished?.row) {
                      openPanel(null);
                      return;
                    }
                    leaving(at);
                    onFiltersChange(removeCondition(filters, row.id));
                  }}
                  aria-label={t('listConditions.chips.remove', { label: text })}
                  data-testid={`filter-chip-remove-${row.field}`}
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </span>
            );
          })
        : appliedRows.length > 0 && (
            <span className={cn(CHIP_CLASS, FILTER_CHIP_FOCUS, 'bg-background text-foreground')} data-testid="filter-chip-advanced">
              {filterPopover(
                'advanced',
                <button type="button" className="min-w-0 truncate focus-visible:outline-none" data-testid="filter-chip-open-advanced" {...FILTER_STOP}>
                  {t('listConditions.filter.advanced')}
                  <span className="ms-1 tabular-nums text-muted-foreground">{appliedRows.length}</span>
                </button>,
              )}
              <button
                type="button"
                className="ms-0.5 rounded-full text-muted-foreground hover:text-foreground"
                onClick={() => {
                  leaving(0);
                  onFiltersChange({ ...filters, conditions: [] });
                }}
                aria-label={t('listConditions.chips.remove', { label: t('listConditions.filter.advanced') })}
                data-testid="filter-chip-remove-advanced"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </span>
          )}

      {trailing}

      {/* With no filter of the reader's own, the dashed 「Filter」 button; with
          one, a 「+」 after the chips (objectstack#35878). Either opens the
          field list. */}
      {filterOffered && filterPopover(
        'add',
        chipRows.length === 0 ? (
          <button
            type="button"
            className={EMPTY_BUTTON_CLASS}
            data-testid="condition-add-filter"
            data-empty="true"
            {...FILTER_ADD_STOP}
            {...(collapsibleLabels ? { 'aria-label': t('listConditions.chips.filter'), title: t('listConditions.chips.filter') } : {})}
          >
            <ListFilter className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className={collapsingLabel}>{t('listConditions.chips.filter')}</span>
          </button>
        ) : (
          <button
            type="button"
            className={cn(EMPTY_BUTTON_CLASS, 'w-6 justify-center px-0')}
            aria-label={t('listConditions.chips.addFilter')}
            title={t('listConditions.chips.addFilter')}
            data-testid="condition-add-filter"
            {...FILTER_ADD_STOP}
          >
            <Plus className="h-3 w-3" aria-hidden="true" />
          </button>
        ),
      )}

      {end ? (
        <div
          className="ms-auto flex shrink-0 items-center gap-1 ps-2"
          // A related list's 「Discard」 takes the filters away and goes with them.
          onClickCapture={(event) => {
            const button = (event.target as Element).closest('button');
            // A dialog the host's button opened is drawn elsewhere, and its clicks come through here too.
            if (event.currentTarget.contains(button)) leaving(0, button);
          }}
          data-testid="condition-row-end"
        >
          {end}
        </div>
      ) : onReset && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="ms-auto h-6 shrink-0 gap-1 px-1.5 text-sm text-muted-foreground"
          onClick={(event) => {
            leaving(0, event.currentTarget);
            onReset();
          }}
          title={t('listConditions.chips.resetHint')}
          data-testid="condition-reset"
        >
          <RotateCcw className="h-3 w-3" aria-hidden="true" />
          {t('listConditions.chips.reset')}
        </Button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// ConditionDiscardButton
// ---------------------------------------------------------------------------

export interface ConditionDiscardButtonProps {
  onDiscard: () => void;
  /** The button's text; defaults to 「Discard」. */
  label?: string;
  /** The button's tooltip; defaults to 「Back to the default sort and filter」. */
  title?: string;
  'data-testid'?: string;
  className?: string;
}

/**
 * 「Discard」 (objectstack#35892): the list page's, beside its Save
 * (objectstack#35955), and a record page's related tab's, at its condition
 * row's end, where there is no Save. One ghost button in the row's size, so
 * both read as one control; a host draws it only while there is something to
 * discard.
 */
export function ConditionDiscardButton({
  onDiscard,
  label,
  title,
  'data-testid': testId = 'condition-discard',
  className,
}: ConditionDiscardButtonProps) {
  const { t } = useListConditionTranslation();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className={cn('h-6 shrink-0 gap-1 px-1.5 text-sm font-normal text-muted-foreground shadow-none', className)}
      onClick={onDiscard}
      title={title ?? t('listConditions.chips.discardHint')}
      data-testid={testId}
    >
      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
      {label ?? t('listConditions.chips.discard')}
    </Button>
  );
}
