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
 * mounted page never reorders them. Register when a module the page imports
 * loads (`metadata-admin/builtin-item-type-tabs.ts`), before the page renders:
 * a page reads the registry once, when it mounts.
 *
 * `aliases` maps an address the type retired to the tabs it now opens, in
 * order of preference: an agent's old `?tab=preview` opens Test run where it
 * is offered, and Details otherwise.
 */

import * as React from 'react';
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
  /**
   * The package holding the item, as the page addresses it: the layered read's
   * package, else the address's `?package=` (ADR-0150 D4). Absent when the page
   * names no single package.
   */
  packageId?: string;
  /** Whether a draft of the item is pending on the server (the header's "Unpublished draft" chip). */
  hasDraft?: boolean;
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
  /** Lines the type's form shows under its top-level fields, keyed by field (`SchemaForm`'s `fieldNotes`). */
  fieldNotes?: Readonly<Record<string, string>>;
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
  // The registry as this page first saw it: a registration after the first
  // render (a lazily loaded chunk) applies to pages mounted after it, never
  // reorders the hooks of a mounted one.
  const [entries] = React.useState(() => registry.slice());
  let own: ItemTypeTabs = NONE;
  for (const entry of entries) {
    const mine = entry.type === type;
    // Every entry is called on every render, in the order frozen above.
    const answer = entry.useTabs({ ...context, enabled: mine && context.enabled !== false });
    if (mine) own = answer;
  }
  return own;
}
