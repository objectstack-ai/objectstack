/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A sort or group level on a field the reader may not use (objectstack#46825).
 *
 * It is told as a condition on such a field is (`closedConditions`): a neutral
 * name, and neither the field nor the direction. In the reader's own view they
 * can remove it and cannot change it; one a shared view stores is locked. Every
 * edit of the other levels keeps it in its place.
 */

import * as React from 'react';
import { GroupingEditor, SortBuilder, type GroupingConfigValue, type GroupingEditorProps, type SortItem } from '@object-ui/components';
import { Lock, X } from 'lucide-react';
import { keepWithheldEntries } from '../withheldEntries';
import { GoneIcon, UnreadCondition } from './closedConditions';
import type { ConditionField } from './conditionModel';
import { useListConditionTranslation } from './conditionTranslations';

/** What the host answers about the levels of one list. */
export interface ClosedLevelRule {
  isClosed: (name: string) => boolean;
  /** The definition that answers for the name is still being read. */
  isUnread?: (name: string) => boolean;
  /** The level is one a shared view stores: not the reader's to remove. */
  isLocked: (name: string) => boolean;
  /** The neutral name (`RelatedConditions.goneLabel`). */
  label: string;
}

/** The entries of the closed ones among `names`, in the shape a closed condition field has. */
export function closedLevelFields(names: Iterable<string>, { isClosed, isUnread, isLocked, label }: ClosedLevelRule): ConditionField[] {
  return [...new Set(names)].filter((name) => name && (isUnread?.(name) || isClosed(name))).map((name) => ({
    value: name,
    label,
    disabled: true,
    closed: true,
    unread: isUnread?.(name) || undefined,
    locked: isLocked(name) || undefined,
  }));
}

export const closedLevelOf = (name: string | undefined, fields: ReadonlyArray<ConditionField>): ConditionField | undefined =>
  fields.find((field) => field.closed && field.value === name);

/** The line of a closed level: its neutral name, and the button that removes it or the mark that it is locked. */
export function ClosedLevelLine({ field, onRemove, testId, className }: {
  field: ConditionField;
  onRemove: () => void;
  testId: string;
  className: string;
}) {
  const { t } = useListConditionTranslation();
  if (field.unread) return <div className={className}><UnreadCondition /></div>;
  const locked = t('listConditions.chips.viewOwn');
  return (
    <div className={className} data-testid={testId} data-locked={field.locked || undefined} title={field.locked ? locked : undefined}>
      <GoneIcon />
      <span className="min-w-0 flex-1 truncate">{field.label}</span>
      {field.locked ? (
        <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center text-muted-foreground max-sm:h-11 max-sm:w-11">
          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="sr-only">{locked}</span>
        </span>
      ) : (
        <button
          type="button"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground max-sm:h-11 max-sm:w-11"
          onClick={onRemove}
          aria-label={t('listConditions.chips.remove', { label: field.label })}
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

const PANEL_LINE = 'flex items-center gap-2 rounded-md border bg-muted/40 px-2 py-1 text-sm';

/** `next`, the edited open levels of `all`, with the closed ones back in their places. */
function withClosedLevels<T>(all: readonly T[], next: readonly T[], keyOf: (level: T) => string, isClosed: (level: T) => boolean): T[] {
  const kept = all.filter(isClosed);
  const byKey = new Map([...kept, ...next].map((level) => [keyOf(level), level]));
  const keptKeys = new Set(kept.map(keyOf));
  return keepWithheldEntries(all.map(keyOf), next.map(keyOf), (key) => keptKeys.has(key)).map((key) => byKey.get(key)!);
}

/** Every sort level in one panel: the closed ones as lines, the others in the `SortBuilder`. */
export function AllSortLevels({ fields, value, onChange }: {
  fields: ReadonlyArray<ConditionField>;
  value: ReadonlyArray<SortItem>;
  onChange: (next: SortItem[]) => void;
}) {
  const isClosed = (item: SortItem) => !!closedLevelOf(item.field, fields);
  const closed = value.filter(isClosed);
  return (
    <>
      {closed.map((item) => (
        <ClosedLevelLine
          key={item.id}
          field={closedLevelOf(item.field, fields)!}
          onRemove={() => onChange(value.filter((level) => level !== item))}
          testId="sort-closed-level"
          className={PANEL_LINE}
        />
      ))}
      <SortBuilder
        fields={fields.filter((field) => !field.closed)}
        value={value.filter((item) => !isClosed(item))}
        onChange={(next) => onChange(closed.length === 0 ? next : withClosedLevels(value, next, (item) => item.id, isClosed))}
      />
    </>
  );
}

/** `GroupingEditor` over a grouping that may hold closed levels (`closed`). */
export function AllGroupLevels({ closed, value, onChange, maxLevels = 3, ...rest }: GroupingEditorProps & { closed: ReadonlyArray<ConditionField> }) {
  const all = value?.fields ?? [];
  const isClosed = (level: GroupingConfigValue['fields'][number]) => !!closedLevelOf(level.field, closed);
  const held = all.filter(isClosed);
  if (held.length === 0) return <GroupingEditor {...rest} value={value} onChange={onChange} maxLevels={maxLevels} />;
  const write = (fields: GroupingConfigValue['fields']) => onChange(fields.length > 0 ? { ...value, fields } : undefined);
  return (
    <div className="space-y-1.5">
      {held.map((level) => (
        <ClosedLevelLine
          key={level.field}
          field={closedLevelOf(level.field, closed)!}
          onRemove={() => write(all.filter((other) => other !== level))}
          testId="group-closed-level"
          className={PANEL_LINE}
        />
      ))}
      <GroupingEditor
        {...rest}
        value={{ ...value, fields: all.filter((level) => !isClosed(level)) }}
        onChange={(next) => write(withClosedLevels(all, next?.fields ?? [], (level) => level.field, isClosed))}
        maxLevels={maxLevels - held.length}
      />
    </div>
  );
}

/** What 「Clear」 leaves of a grouping: the levels that are not the reader's to remove. */
export function clearedGrouping<T extends { fields: ReadonlyArray<{ field: string }> }>(value: T | undefined, closed: ReadonlyArray<ConditionField>): T | undefined {
  const fields = value?.fields.filter((level) => {
    const held = closedLevelOf(level.field, closed);
    return held?.locked && !held.unread;
  }) ?? [];
  return value && fields.length > 0 ? { ...value, fields } : undefined;
}

/** Whether 「Clear」 has a level to take away. */
export function clearsGrouping(value: { fields: ReadonlyArray<{ field: string }> } | undefined, closed: ReadonlyArray<ConditionField>): boolean {
  return !!value && clearedGrouping(value, closed)?.fields.length !== value.fields.length;
}
