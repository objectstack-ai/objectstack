// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The position page's "What they can do" tab, a placeholder: the read-only
 * summary of what a holder ends up with is objectstack#41279's, which replaces
 * this file's body. Whatever it draws is the server's answer — no client-side
 * union of sets (ruling 6416233738 Q1, ADR-0131 D4).
 */

import * as React from 'react';
import { usePositionsCopy } from './positionsCopy.js';
import type { PositionTabProps } from './positionTabs.js';

export function PositionWhatTab(_props: PositionTabProps): React.ReactElement {
  const { c } = usePositionsCopy();
  return (
    <div
      className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground"
      data-testid="position-tab-what"
    >
      {c('tab.whatPlaceholder')}
    </div>
  );
}
