/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Whether an edit form's collection holds the stored lines of the record it is
 * open on, and what stands in the line grid's place until it does
 * (objectstack#44936). `record:line_items` draws the same failed read in the
 * place of its own grid (objectstack#45161).
 *
 * The first read replaces a collection's rows, so a line typed before it
 * answered was dropped, and an empty grid said "No items yet" about a document
 * that has lines. Until that read has answered, the collection takes no input,
 * and a save writes neither its lines nor the total summed from them.
 */

import React, { useEffect, useState } from 'react';
import { AlertTriangle, Plus, RotateCw } from 'lucide-react';
import { Button, cn } from '@object-ui/components';
import type { GridColumn } from '@object-ui/fields';
import { useFormChromeTranslation } from './formChrome';

/** What a collection's lines are read by: another value of any of these is another set of lines. */
export interface LinesSource {
  dataSource: unknown;
  recordId: unknown;
  relationshipField: string | undefined;
}

/** The first read's answer for a collection, kept beside the rows it brought. */
export interface LinesRead extends LinesSource {
  /** The read failed: the rows beside this are empty because nothing was read. */
  failed: boolean;
}

export type LinesStatus = 'read' | 'loading' | 'failed';

/** The answer a collection holds, judged against what its lines are read by now. */
export function linesStatus(answer: LinesRead | undefined, now: LinesSource): LinesStatus {
  if (
    !answer
    || answer.dataSource !== now.dataSource
    || answer.recordId !== now.recordId
    || answer.relationshipField !== now.relationshipField
  ) return 'loading';
  return answer.failed ? 'failed' : 'read';
}

/** How long a read may take before the grid's place says that it is loading. */
const LOADING_WORD_DELAY_MS = 200;

/** Stands in the line grid's place after a read that brought no lines. */
export const LinesLoadFailed: React.FC<{
  /** What the server answered with, when it said something. */
  reason?: string;
  onRetry: () => void;
}> = ({ reason, onRetry }) => {
  const { t } = useFormChromeTranslation();
  return (
    <div
      role="alert"
      data-testid="md-lines-load-failed"
      className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm"
    >
      <AlertTriangle className="h-4 w-4 shrink-0 text-destructive/70" aria-hidden />
      <span className="font-medium">{t('form.lineItems.loadFailed')}</span>
      {reason && <span className="min-w-0 text-muted-foreground">{reason}</span>}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="ms-auto h-11 gap-1 text-xs shadow-none sm:h-7"
        onClick={onRetry}
        data-testid="md-lines-retry"
      >
        <RotateCw className="h-3 w-3" aria-hidden />
        {t('list.retry', { defaultValue: 'Retry' })}
      </Button>
    </div>
  );
};

/**
 * Stands in the line grid's place while its lines are not read. Loading, it is
 * the empty grid's own frame (same header, one row, the add button held), so
 * the grid replaces it without moving what is below; the word appears only for
 * a read somebody waits for.
 */
export const LinesNotRead: React.FC<{
  status: Exclude<LinesStatus, 'read'>;
  /** The columns the grid will draw. */
  columns: readonly GridColumn[];
  /** The grid's add button's label, or null when the grid will offer none. */
  addLabel: string | null;
  onRetry: () => void;
}> = ({ status, columns, addLabel, onRetry }) => {
  const { t } = useFormChromeTranslation();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (status !== 'loading') return;
    const timer = setTimeout(() => setSlow(true), LOADING_WORD_DELAY_MS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [status]);

  if (status === 'failed') return <LinesLoadFailed onRetry={onRetry} />;

  const shown = columns.filter((c) => !c.defaultHidden || c.required);
  return (
    <div className="space-y-2" aria-busy="true" data-testid="md-lines-loading">
      {/* The header is cut off, not scrolled: the word below stays in the middle of what is seen. */}
      <div className="overflow-hidden rounded-lg border border-border">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-muted/60">
            <tr>
              <th className="w-14 px-2 py-2 text-right text-xs font-medium text-muted-foreground">#</th>
              {shown.map((c) => (
                <th key={c.name} className="whitespace-nowrap px-2 py-2 text-start text-xs font-medium text-muted-foreground">
                  {/* A column still being derived has only its machine name: nothing to show a person. */}
                  {c.label}
                  {c.label && c.required && !c.computed && <span className="text-destructive"> *</span>}
                </th>
              ))}
            </tr>
          </thead>
        </table>
        <p role="status" className={cn('px-3 py-6 text-center text-sm text-muted-foreground', !slow && 'invisible')}>
          {t('common.loading')}
        </p>
      </div>
      {addLabel !== null && (
        <Button type="button" variant="outline" size="sm" className="min-h-[44px] sm:min-h-0" disabled>
          <Plus className="me-1.5 h-4 w-4" aria-hidden />
          {addLabel || t('fields.grid.addLine', { defaultValue: 'Add line' })}
        </Button>
      )}
    </div>
  );
};
