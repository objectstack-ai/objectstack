// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Tabs a metadata type contributes to its item page (objectstack#41899,
 * ADR-0146 D1's note of 2026-12-19).
 *
 * The item page's tab strip (`ItemToolTabs.tsx`) offers the six tabs of
 * decision 8. A type may add tabs of its own: each has an id (its `?tab=`
 * address), a label, an optional mark beside the label, and a body the type
 * draws. The page asks the registered hook for the item's tabs on every
 * render; the hook decides who is offered them (its gate) and holds whatever
 * state the bodies share.
 *
 * Every registered hook is called on every render, in registration order,
 * with `enabled` true only for the page's own type. The hooks therefore run in
 * the same order whatever type the page shows, and a type that changes under a
 * mounted page never reorders them. Registration happens when the registering
 * module is imported, before any page renders.
 *
 * `aliases` maps an address the type retired to the tabs it now opens, in
 * order of preference: an agent's old `?tab=preview` opens Test run where it
 * is offered, and Details otherwise.
 */

import type * as React from 'react';
import type { ItemTabId, ItemTabLabel } from './ItemToolTabs.js';

/** What the page hands a type's hook. */
export interface ItemTypeTabsContext {
  /** Only the page's own type's hook is enabled; the others return nothing. */
  enabled: boolean;
  /** The item's saved name; empty on a create draft. */
  name: string;
  /** The page's edit buffer. */
  draft: Record<string, unknown>;
  /** The item as last read from the server (its published definition), when known. */
  baseline?: Record<string, unknown>;
  /** The tab that is open, so a hook can refresh what it shows. */
  activeTab: ItemTabId;
  /** Open a tab of the page. */
  selectTab: (tab: ItemTabId) => void;
  locale?: string;
}

/** One contributed tab. */
export interface ItemTypeTab extends ItemTabLabel {
  id: string;
  /** The tab's body, drawn while it is open. */
  render: () => React.ReactNode;
}

/** What a type's hook answers. */
export interface ItemTypeTabs {
  /** The tabs, in display order; empty when the caller is offered none. */
  tabs: readonly ItemTypeTab[];
  /** Retired addresses and the tabs they open now, in order of preference. */
  aliases?: Readonly<Record<string, readonly ItemTabId[]>>;
  /** Drawn at the top of the Details tab, above the form. */
  detailsTop?: React.ReactNode;
  /** Drawn in the page header's action row. */
  headerAction?: React.ReactNode;
}

export type ItemTypeTabsHook = (context: ItemTypeTabsContext) => ItemTypeTabs;

const NONE: ItemTypeTabs = { tabs: [] };

const registry: Array<{ type: string; useTabs: ItemTypeTabsHook }> = [];

/** Register a type's tabs. Last write wins for a type, keeping its place in the order. */
export function registerItemTypeTabs(type: string, useTabs: ItemTypeTabsHook): void {
  const at = registry.findIndex((entry) => entry.type === type);
  if (at === -1) registry.push({ type, useTabs });
  else registry[at] = { type, useTabs };
}

/** Whether a type contributes tabs. */
export function hasItemTypeTabs(type: string): boolean {
  return registry.some((entry) => entry.type === type);
}

/**
 * The page's own type's tabs. Calls every registered hook, in order, so the
 * hook order never depends on the type (see the file header).
 */
export function useItemTypeTabs(type: string, context: Omit<ItemTypeTabsContext, 'enabled'> & { enabled?: boolean }): ItemTypeTabs {
  let own: ItemTypeTabs = NONE;
  for (const entry of registry) {
    const mine = entry.type === type;
    // The registry is fixed before the first render and every entry is called on every render, in order.
    const answer = entry.useTabs({ ...context, enabled: mine && context.enabled !== false });
    if (mine) own = answer;
  }
  return own;
}
