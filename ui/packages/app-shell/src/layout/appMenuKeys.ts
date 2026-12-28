// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Arrow keys in an app menu that shows areas (objectstack#46242). The menu
 * primitive walks its items as one list; a grid needs left and right along its
 * row and up and down by a row, and an app's row has its arrow beside it, not
 * under it. Everything else (Enter, Escape, Home, End, type-ahead) stays the
 * primitive's.
 *
 * Items are read off the menu's DOM: an area is `data-area-tile`, an app's
 * arrow `data-area-toggle`.
 *
 * @module
 */

import type { KeyboardEvent } from 'react';
import { MENU_GRID_COLUMNS } from './MenuAppAreas.js';
import { isRightToLeft } from './consoleSidebarRail.js';

const ITEMS = '[role="menuitem"]:not([data-disabled])';

function step(items: readonly HTMLElement[], from: HTMLElement, by: 1 | -1): HTMLElement | undefined {
  return items[items.indexOf(from) + by];
}

/** Where an arrow key goes from `item`, `item` itself where it goes nowhere, or `null` to leave the key to the primitive. */
export function appMenuKeyTarget(menu: HTMLElement, item: HTMLElement, key: string): HTMLElement | null {
  const horizontal = key === 'ArrowLeft' || key === 'ArrowRight';
  if (!horizontal && key !== 'ArrowUp' && key !== 'ArrowDown') return null;
  const forward = key === 'ArrowDown' || (key === 'ArrowRight') !== isRightToLeft(menu);
  // Top to bottom: an app's arrow stands in its row, so it is no step of its own.
  const rows = Array.from(menu.querySelectorAll<HTMLElement>(ITEMS)).filter((el) => !el.hasAttribute('data-area-toggle'));

  const grid = item.closest<HTMLElement>('[data-area-grid]');
  if (grid) {
    const tiles = Array.from(grid.querySelectorAll<HTMLElement>(ITEMS));
    const at = tiles.indexOf(item);
    if (horizontal) return step(tiles, item, forward ? 1 : -1) ?? item;
    if (key === 'ArrowUp') return tiles[at - MENU_GRID_COLUMNS] ?? step(rows, tiles[0], -1) ?? item;
    const below = tiles[at + MENU_GRID_COLUMNS];
    if (below) return below;
    const lastRow = Math.floor((tiles.length - 1) / MENU_GRID_COLUMNS);
    if (Math.floor(at / MENU_GRID_COLUMNS) < lastRow) return tiles[tiles.length - 1];
    return step(rows, tiles[tiles.length - 1], 1) ?? item;
  }

  const row = item.closest<HTMLElement>('[data-app-row]');
  if (horizontal) {
    if (!row) return null;
    const [name, toggle] = Array.from(row.querySelectorAll<HTMLElement>(ITEMS));
    return (forward ? toggle : name) ?? item;
  }
  const from = row?.querySelector<HTMLElement>(ITEMS) ?? item;
  return step(rows, from, key === 'ArrowDown' ? 1 : -1) ?? item;
}

/** The list's `onKeyDownCapture`: runs ahead of the primitive's own handler on the item. */
export function onAppMenuKeyDown(event: KeyboardEvent<HTMLElement>): void {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  const item = (event.target as HTMLElement).closest<HTMLElement>('[role="menuitem"]');
  const menu = item?.closest<HTMLElement>('[role="menu"]');
  if (!item || !menu) return;
  const target = appMenuKeyTarget(menu, item, event.key);
  if (!target) return;
  event.preventDefault();
  event.stopPropagation();
  target.focus();
}
