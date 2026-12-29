/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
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
import { Card, CardContent, CardHeader, CardTitle, Skeleton } from '@object-ui/components';
import { pickLocalized, useObjectTranslation } from '@object-ui/i18n';

/** How many placeholder rows stand in for the list. */
const PLACEHOLDER_ROWS = 3;

/**
 * Drawn on a related list's own card (`RelatedList`'s `Card`, header and
 * edge-to-edge table, same classes), so when the rows arrive the card stays
 * where it is and only its body fills in. A document's lines, which have no
 * card, take their own face once the parent is known.
 */
export const RelatedListPendingSkeleton: React.FC<{ title?: unknown }> = ({ title }) => {
  const { language } = useObjectTranslation();
  const heading = pickLocalized(title, language);
  return (
    <Card data-testid="record-related-list-pending" className="shadow-none border-border/60 bg-transparent">
      <CardHeader className="py-3 px-4 sm:py-3 min-h-12 sm:min-h-0">
        <CardTitle className="flex items-center gap-2 text-sm font-medium">
          <Skeleton className="h-5 w-5 shrink-0 rounded-[5px]" />
          {heading ? <span className="truncate">{heading}</span> : <Skeleton className="h-4 w-32" />}
        </CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        <div className="border-t border-border/60">
          {Array.from({ length: PLACEHOLDER_ROWS }, (_, i) => (
            <div
              key={i}
              data-testid="record-related-list-pending-row"
              className="flex h-10 items-center border-b border-border/60 px-4 last:border-b-0"
            >
              <Skeleton className="h-3 w-2/3" />
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
};
