/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import { Info } from 'lucide-react';
import { createSafeTranslation } from '@object-ui/i18n';
import { cn } from '../lib/utils';

/**
 * The list view's own key, so the ten locale packs need no new entry and a
 * standalone view and a list view say the same words. The default is the `en`
 * pack's row, for hosts that render without an `I18nProvider`.
 */
const useWithheldNoticeTranslation = createSafeTranslation(
  {
    'list.withheldFieldsLeftOut':
      'Not shown, filtered, sorted or grouped by {{fields}}: the package that adds it is disabled. It comes back when the package is enabled.',
  },
  'list.withheldFieldsLeftOut',
);

export interface WithheldFieldsNoticeProps {
  /**
   * The withheld names the renderer's own read left out
   * (`withheldNamesLeftOut` in `@object-ui/core`). Nothing is drawn when empty.
   */
  fields: readonly string[];
  className?: string;
}

/**
 * objectstack#40991 — the line a standalone view (a page or dashboard element:
 * kanban, calendar, gallery, gantt, timeline, map, grid) draws when its read
 * left out a filter comparison, sort entry or lane field on a field a disabled
 * package withholds (objectstack#34901 route A2). Without it the view shows
 * more records than its author's filter selects and says nothing. The same
 * `role="status"` line, words and look as the list view's notice; a view a
 * list view hosts gets an already-pruned filter, so only the host's line shows.
 */
export function WithheldFieldsNotice({ fields, className }: WithheldFieldsNoticeProps) {
  const { t } = useWithheldNoticeTranslation();
  if (fields.length === 0) return null;
  return (
    <div
      role="status"
      data-testid="view-withheld-fields-notice"
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground',
        className,
      )}
    >
      <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        {t('list.withheldFieldsLeftOut', { fields: fields.join(', ') })}
      </span>
    </div>
  );
}
