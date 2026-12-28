/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What a saved question answered when it was run again, for the person who
 * reads it. A summary (`aggregate_data`) is a table: one row per group, one
 * column per grouping and per aggregation, named and formatted for the display
 * language, with the query it came from under "How this was computed". Any
 * other result keeps the tool output renderer.
 */

import * as React from 'react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, cn } from '@object-ui/components';
import { builtinAggregateLabels, useDisplayLocale, useObjectTranslation, useSafeTranslate } from '@object-ui/i18n';
import type { ObjectQuerySource } from '@objectstack/spec/ai';
import type { RunAiSavedQuestionResponse } from './answerSave';
import { AnswerSourceBlock } from '../AnswerSource';
import { SmartToolOutput } from './toolSummary';

type Row = Record<string, unknown>;

interface Column {
  key: string;
  field?: string;
  /** The aggregation this column computes; absent on a grouping column. */
  aggregate?: string;
}

interface Summary {
  rows: Row[];
  columns: Column[];
  fieldLabels: Record<string, string>;
  source: ObjectQuerySource;
}

const isPlainObject = (v: unknown): v is Row => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/**
 * A run's result as a summary table, or `null` when it is not one: no `source`
 * that names its aggregations, or rows without a column the source names. The
 * run gives each aggregation the alias `<function>_<field>` (`<function>` alone
 * for a count of records), dots written as underscores.
 */
function summaryOf(result: unknown): Summary | null {
  if (!isPlainObject(result) || !isPlainObject(result.source) || !Array.isArray(result.rows)) return null;
  const source = result.source as unknown as ObjectQuerySource;
  if (!source.aggregations?.length) return null;
  const rows = result.rows as unknown[];
  if (!rows.every(isPlainObject)) return null;
  const columns: Column[] = [
    ...(source.groupBy ?? []).map((field) => ({ key: field, field })),
    ...source.aggregations.map((a) => ({
      key: a.field ? `${a.function}_${a.field.replace(/\./g, '_')}` : a.function,
      field: a.field,
      aggregate: a.function,
    })),
  ];
  if (rows.some((row) => columns.some((c) => !(c.key in (row as Row))))) return null;
  return {
    rows: rows as Row[],
    columns,
    fieldLabels: isPlainObject(result.fieldLabels) ? (result.fieldLabels as Record<string, string>) : {},
    source,
  };
}

/** A cell in words: the label or formatted amount the run serves beside the value, else the value itself. */
function cellText(row: Row, column: Column, locale: string): string {
  const served = row[`${column.key}${column.aggregate ? '__formatted' : '__label'}`];
  const value = served ?? row[column.key];
  if (value === null || value === undefined || value === '') return '—';
  if (Array.isArray(value)) return value.join(', ');
  // A grouping key that is a number (a year, a rating) is a name, not an amount.
  if (typeof value === 'number' && column.aggregate) return value.toLocaleString(locale);
  return String(value);
}

export function SavedRunResult({ result }: { result: RunAiSavedQuestionResponse['result'] }) {
  const { t } = useObjectTranslation();
  const aggregateWords = builtinAggregateLabels(useSafeTranslate()) as Record<string, string>;
  const locale = useDisplayLocale();
  const summary = React.useMemo(() => summaryOf(result), [result]);
  if (!summary) return <SmartToolOutput output={result} />;

  const { rows, columns, fieldLabels, source } = summary;
  return (
    <div className="space-y-2 p-2">
      {rows.length === 0 ? (
        <p className="px-2 py-1 text-muted-foreground">{t('common.noData', { defaultValue: 'No data' })}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              {columns.map((c) => (
                <TableHead key={c.key} className={cn('h-8 px-2', c.aggregate && 'text-right')}>
                  {[c.field && (fieldLabels[c.field] ?? c.field), c.aggregate && (aggregateWords[c.aggregate] ?? c.aggregate)]
                    .filter(Boolean)
                    .join(' ')}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row, i) => (
              <TableRow key={i}>
                {columns.map((c) => (
                  <TableCell key={c.key} className={cn('px-2 py-1.5', c.aggregate && 'text-right tabular-nums')}>
                    {cellText(row, c, locale)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <AnswerSourceBlock sources={[{ key: 'run', source }]} className="mb-0 px-2" />
    </div>
  );
}
