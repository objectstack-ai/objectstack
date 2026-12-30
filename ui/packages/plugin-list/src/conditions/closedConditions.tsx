/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A condition on a field the reader may not use (objectstack#46825).
 *
 * Such a condition still filters, and a save keeps it. Wherever the list says
 * a condition in words it says only that there is one: a neutral name, and
 * neither the field nor the operator nor the value. The reader can remove it
 * where they can remove any other condition, and cannot change it.
 *
 * The host says which fields are closed (`isConditionFieldClosed` in
 * `ListView`: refused by the reader's permission answer, or missing from the
 * definition they are served); here a closed one is an entry of the
 * condition fields with `closed` set, so every reader of those fields finds it.
 * While the definition that answers for a field is being read, a condition on
 * it says neither (`unread`): its place is held, with no words.
 */

import * as React from 'react';
import { FilterBuilder, Skeleton, type FilterBuilderProps, type FilterBuilderRow, type FilterBuilderRowGroup } from '@object-ui/components';
import { isViewFilterFieldReference } from '@objectstack/spec/browser-safe';
import { TriangleAlert, X } from 'lucide-react';
import { keepWithheldEntries } from '../withheldEntries';
import { readViewConditions, relationPathOf, removeCondition, type ConditionField, type ViewConditionChip } from './conditionModel';
import { useListConditionTranslation } from './conditionTranslations';

/** Marks a condition on a field the reader cannot be shown. */
export function GoneIcon() {
  return <TriangleAlert className="h-3 w-3 shrink-0 text-destructive" aria-hidden="true" data-testid="condition-gone-icon" />;
}

/** In place of the words of a condition whose field is not answered for yet. */
export function UnreadCondition() {
  return <Skeleton className="inline-block h-3 w-20 align-middle" aria-hidden="true" data-testid="condition-unread" />;
}

interface NamingCondition {
  field?: string;
  value?: unknown;
}

/**
 * The fields one condition uses: its own, and the one it compares with. On a
 * related record's field the second one is a field of that record too.
 */
export function namesOfCondition({ field, value }: NamingCondition): string[] {
  if (!field) return [];
  if (!isViewFilterFieldReference(value)) return [field];
  const lookup = relationPathOf(field)?.lookup;
  return [field, lookup ? `${lookup}.${value.$field}` : value.$field];
}

/** The entry that names a condition using a closed field, or `undefined` for any other condition. */
export function closedFieldOf(condition: NamingCondition, fields: ReadonlyArray<ConditionField>): ConditionField | undefined {
  const names = namesOfCondition(condition);
  return fields.find((f) => f.closed && names.includes(f.value));
}

/**
 * `fields` with an entry for each closed field that a condition of `rows` or
 * of the view's own filter uses. A related field the list already marks as not
 * available (`related.gone`) keeps that mark.
 */
export function withClosedConditionFields<T extends ConditionField>(
  fields: T[],
  { rows, viewFilter, isClosed, isUnread, label, toField }: {
    rows: ReadonlyArray<FilterBuilderRow>;
    viewFilter?: unknown;
    isClosed: (name: string) => boolean;
    /** The definition that answers for the name is still being read. */
    isUnread?: (name: string) => boolean;
    /** The neutral name (`RelatedConditions.goneLabel`). */
    label: string;
    toField: (name: string, label: string) => T;
  },
): T[] {
  const chips = readViewConditions(viewFilter).flatMap((chip): ViewConditionChip[] => chip.anyOf ?? [chip]);
  const names = new Set([...rows, ...chips].flatMap(namesOfCondition));
  const closed = [...names].filter((name) => (isUnread?.(name) || isClosed(name)) && !fields.some((f) => f.value === name && f.related?.gone));
  if (closed.length === 0) return fields;
  return [
    ...fields.filter((f) => !closed.includes(f.value)),
    ...closed.map((name) => ({ ...toField(name, label), disabled: true, closed: true, unread: isUnread?.(name) || undefined })),
  ];
}

/**
 * The advanced panel over a group that may hold closed conditions. The builder
 * edits the others; each closed one is a line above it, which can only be
 * removed, and keeps its place in the group through every edit.
 */
export function AdvancedFilterBuilder({ fields, value, onChange, extraOperators }: {
  fields: ReadonlyArray<ConditionField & { type: string }>;
  value: FilterBuilderRowGroup;
  onChange: (next: FilterBuilderRowGroup) => void;
  extraOperators?: FilterBuilderProps['extraOperators'];
}) {
  const { t } = useListConditionTranslation();
  const rows = value.conditions ?? [];
  const closed = rows.filter((row) => closedFieldOf(row, fields));
  const isClosedId = (id: string) => closed.some((row) => row.id === id);
  const change = (next: FilterBuilderRowGroup) => {
    if (closed.length === 0) {
      onChange(next);
      return;
    }
    const byId = new Map([...closed, ...next.conditions].map((row) => [row.id, row]));
    const order = keepWithheldEntries(rows.map((row) => row.id), next.conditions.map((row) => row.id), isClosedId);
    onChange({ ...next, conditions: order.map((id) => byId.get(id)!) });
  };
  return (
    <>
      {closed.map((row) => {
        const { label, unread } = closedFieldOf(row, fields)!;
        if (unread) return <div key={row.id}><UnreadCondition /></div>;
        return (
          <div key={row.id} className="flex items-center gap-2 rounded-md border bg-muted/40 px-2 py-1 text-sm" data-testid="filter-closed-condition">
            <GoneIcon />
            <span className="min-w-0 flex-1 truncate">{label}</span>
            <button
              type="button"
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground max-sm:h-11 max-sm:w-11"
              onClick={() => onChange(removeCondition(value, row.id))}
              aria-label={t('listConditions.chips.remove', { label })}
              data-testid="filter-closed-condition-remove"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        );
      })}
      <FilterBuilder
        fields={fields.filter((f) => !f.closed) as FilterBuilderProps['fields']}
        value={closed.length === 0 ? value : { ...value, conditions: rows.filter((row) => !isClosedId(row.id)) }}
        extraOperators={extraOperators}
        onChange={change}
      />
    </>
  );
}
