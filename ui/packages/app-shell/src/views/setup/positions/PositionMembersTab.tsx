// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The position page's Members tab, for now: the holder list Setup already
 * draws for a position (`PositionHoldersSection`), unchanged. The members tab
 * of the redesign (objectstack#41278) replaces this file's body; the tab's
 * registration in `positionTabs.tsx` stays.
 */

import * as React from 'react';
import { PositionHoldersSection } from '../../metadata-admin/PositionHoldersSection.js';
import type { PositionTabProps } from './positionTabs.js';

export function PositionMembersTab({ position }: PositionTabProps): React.ReactElement {
  return (
    <div data-testid="position-tab-members">
      <PositionHoldersSection name={position.name} />
    </div>
  );
}
