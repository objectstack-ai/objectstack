/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * objectstack#40179 — the face `record:related_list` draws while the parent
 * its `parentDataSource` names is not known yet: the parent read in flight, or
 * the session value its filter names (`{current_org_id}`) not answered yet.
 *
 * It is the list's own shape, a heading and placeholder rows, so the wait
 * reads as a list arriving. It is never the absent face and never an error
 * panel: a viewer who sees the sentence "no parent record" for a moment, then
 * rows, has been told something false.
 */

import * as React from 'react';
import { Skeleton } from '@object-ui/components';
import { pickLocalized, useObjectTranslation } from '@object-ui/i18n';

/** How many placeholder rows stand in for the list. */
const PLACEHOLDER_ROWS = 3;

export const RelatedListPendingSkeleton: React.FC<{ title?: unknown }> = ({ title }) => {
  const { language } = useObjectTranslation();
  const heading = pickLocalized(title, language);
  return (
    <div data-testid="record-related-list-pending" className="rounded-md border border-border">
      <div className="flex items-center gap-2 px-3 py-2">
        {heading ? (
          <span className="text-sm font-medium text-foreground">{heading}</span>
        ) : (
          <Skeleton className="h-4 w-32" />
        )}
      </div>
      {Array.from({ length: PLACEHOLDER_ROWS }, (_, i) => (
        <div key={i} data-testid="record-related-list-pending-row" className="border-t border-border px-3 py-2.5">
          <Skeleton className="h-4 w-2/3" />
        </div>
      ))}
    </div>
  );
};
