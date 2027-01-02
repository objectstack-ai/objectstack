/**
 * ObjectUI – Copyright (c) 2024-present ObjectStack Inc.
 * Licensed under the Apache-2.0 license.
 */

/**
 * The columns of the file that the import did not save on rows it did store
 * (objectstack#48381): a read-only field, a computed one. The server names them
 * on each row as `droppedFields`, with its reason, and the row still succeeds,
 * so the counts alone read as if everything was saved.
 */

import React from 'react';
import { Columns3 } from 'lucide-react';
import { useObjectTranslation, type TranslateFn } from '@object-ui/i18n';
import type { ImportRowResult } from '@object-ui/types';

type DropReason = NonNullable<ImportRowResult['droppedFields']>[number]['reason'];

/** One field the import did not save, why, and on how many of the reported rows. */
export interface UnsavedColumn {
  field: string;
  reason: DropReason;
  rows: number;
}

/** The fields the server dropped from the rows it stored, in the order first met. */
export function unsavedColumnsOf(results: readonly ImportRowResult[] | undefined): UnsavedColumn[] {
  const found = new Map<string, UnsavedColumn>();
  for (const result of results ?? []) {
    if (!result.ok) continue;
    for (const { fields, reason } of result.droppedFields ?? []) {
      for (const field of fields) {
        const key = `${reason}:${field}`;
        const column = found.get(key);
        if (column) column.rows += 1;
        else found.set(key, { field, reason, rows: 1 });
      }
    }
  }
  return [...found.values()];
}

/**
 * The sentence for each reason, the ones a record save shows. Keyed by the
 * server's own list of reasons, so a new one fails the type check here.
 */
const REASON_LINE: Record<DropReason, (t: TranslateFn, fields: string) => string> = {
  readonly: (t: TranslateFn, fields: string) =>
    t('detail.writeStrippedReadonly', { fields, defaultValue: 'Read-only, so it did not take effect: {{fields}}' }),
  readonly_when: (t: TranslateFn, fields: string) =>
    t('detail.writeStrippedByState', {
      fields,
      defaultValue: "Not editable in this record's current state, so it did not take effect: {{fields}}",
    }),
  primary_key: (t: TranslateFn, fields: string) =>
    t('detail.writeStrippedPrimaryKey', {
      fields,
      defaultValue: "The record's identifier cannot be changed by a save, so it did not take effect: {{fields}}",
    }),
  computed: (t: TranslateFn, fields: string) =>
    t('detail.writeStrippedComputed', {
      fields,
      defaultValue: 'Calculated by the server from a formula, so the value sent did not take effect: {{fields}}',
    }),
  stored_expression: (t: TranslateFn, fields: string) =>
    t('detail.writeStrippedStoredExpression', {
      fields,
      defaultValue: 'Computed from the record, so the computed value was saved instead of the one sent: {{fields}}',
    }),
};

/** A reason only a newer server knows: the field is named, and no cause is claimed. */
const unknownReasonLine = (t: TranslateFn, fields: string): string =>
  t('detail.writeStrippedUnknownReason', { fields, defaultValue: 'Not applied by the server: {{fields}}' });

/** `partial`: the server reported only some of the rows, so each count is a lower bound. */
export const ImportUnsavedColumns: React.FC<{
  columns: readonly UnsavedColumn[];
  partial?: boolean;
  labelOf: (field: string) => string;
  /** The heading of the counts. */
  rowsLabel: string;
}> = ({ columns, partial, labelOf, rowsLabel }) => {
  const { t } = useObjectTranslation();
  if (columns.length === 0) return null;
  const lines: Partial<Record<string, (t: TranslateFn, fields: string) => string>> = REASON_LINE;
  return (
    <div className="flex w-full flex-col gap-2 rounded-md border border-border p-3 text-xs" data-testid="import-unsaved-columns">
      <div className="flex items-center gap-2">
        <Columns3 className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <p className="font-medium">
          {t('detail.writeStrippedTitle', { defaultValue: 'Saved — but some fields did not take effect' })}
        </p>
        <span className="ms-auto shrink-0 text-muted-foreground">{rowsLabel}</span>
      </div>
      <ul className="max-h-40 overflow-auto">
        {columns.map(({ field, reason, rows }) => (
          <li
            key={`${reason}:${field}`}
            className="flex items-start justify-between gap-3 py-0.5"
            data-testid={`import-unsaved-column-${field}`}
          >
            <span className="min-w-0 [overflow-wrap:anywhere]">{(lines[reason] ?? unknownReasonLine)(t, labelOf(field))}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{partial ? `${rows}+` : rows}</span>
          </li>
        ))}
      </ul>
    </div>
  );
};
