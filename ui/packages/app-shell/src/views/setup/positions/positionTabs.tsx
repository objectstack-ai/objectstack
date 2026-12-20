// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The position page's tabs, registered in one list: each tab is its own file
 * in this directory, and adding or replacing one is one line here. The tab's
 * `id` is its address segment below the position
 * (`…/position/NAME/sets`), so a tab is shareable and survives a reload
 * (ui/AGENTS.md #8).
 *
 * The everyone and guest anchors have no Members tab: nobody is added to them
 * (mockup `pos:everyone:sets`). Nor have the built-in identities: the platform
 * administrator is held through derived standing, and the organization
 * identities (owner, administrator, member, external member) through each
 * member's role in the organization, never by the organization's assignment,
 * which the server refuses for every one of them (`isAssignedPosition`).
 */

import * as React from 'react';
import type { PositionsCopyKey } from './positionsCopy.js';
import { holderCountOf, isAssignedPosition, type PositionSource, type ServedPosition } from './positionsModel.js';
import { PositionSetsTab } from './PositionSetsTab.js';
import { MembersTab } from './members/MembersTab.js';
import { PositionWhatTab } from './PositionWhatTab.js';

export interface PositionTabProps {
  position: ServedPosition;
  source: PositionSource;
  /** Whether this page offers writes on the position (its source and the caller's capability). */
  editable: boolean;
}

export interface PositionTabDefinition {
  /** The address segment, and the tab's test id suffix. */
  id: string;
  label: (c: (key: PositionsCopyKey, values?: Record<string, string | number>) => string, position: ServedPosition) => string;
  /** Absent: every position has the tab. */
  visible?: (position: ServedPosition) => boolean;
  component: React.ComponentType<PositionTabProps>;
}

export const POSITION_TABS: readonly PositionTabDefinition[] = [
  { id: 'sets', label: (c) => c('tab.sets'), component: PositionSetsTab },
  {
    id: 'members',
    label: (c, p) => {
      const n = holderCountOf(p);
      return n === null ? c('tab.members') : c('tab.membersCount', { n });
    },
    visible: (p) => isAssignedPosition(p.name),
    component: MembersTab,
  },
  { id: 'what', label: (c) => c('tab.what'), component: PositionWhatTab },
];

/** The tabs a position shows, in order. */
export function tabsFor(position: ServedPosition): PositionTabDefinition[] {
  return POSITION_TABS.filter((tab) => !tab.visible || tab.visible(position));
}
