/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The record page's tab row, laid out by the width it has
 * (objectstack#27524, Target 8): 「概览」, then one tab per panel, as many as
 * fit; the rest go into the 「更多 N ▾」 dropdown.
 *
 * Pure, so the rule reads and tests apart from any layout engine: the
 * component measures its tabs and its container, and asks this which tabs
 * the row shows.
 *
 *  - Everything fits (and no hidden panel waits for the dropdown): every tab
 *    is shown and the row has no dropdown.
 *  - Otherwise the dropdown's trigger takes its width from the row, and the
 *    tabs fill what is left in their order, stopping at the first that does
 *    not fit.
 *  - 「概览」 is always shown, and so is at least one tab after it.
 *  - The active tab is always shown: where it would have fallen into the
 *    dropdown, it takes the row's last slot and the tab it displaced goes
 *    into the dropdown instead.
 *
 * Every tab is a candidate for the row, in its order, whether its list has
 * records or not (objectstack#35595, superseding objectstack#28469's
 * empty-lists-in-the-dropdown): the width is the only thing that folds a tab.
 */
export interface RecordTabRowLayoutInput {
  /** Each tab's width, in the row's order; index 0 is 「概览」. */
  widths: readonly number[];
  /** The row's own width (its container's). */
  available: number;
  /** The space between two tabs, and between the last tab and the trigger. */
  gap: number;
  /** The dropdown trigger's width (「更多 N ▾」). */
  moreWidth: number;
  /** The active tab's index into `widths`. */
  activeIndex: number;
  /**
   * Entries that are never on the row — the hidden panels' tabs, and the
   * reset entry (objectstack#35783), which sit at the end of the dropdown.
   * Any makes the dropdown exist, whatever fits.
   */
  alwaysInDropdown: number;
}

export interface RecordTabRowLayout {
  /** The indexes of the tabs on the row, in the order they are drawn. */
  shown: number[];
  /** The indexes of the tabs in the dropdown, in their order (the hidden panels' come after these). */
  overflow: number[];
}

const rowWidth = (widths: readonly number[], indexes: readonly number[], gap: number): number =>
  indexes.reduce((sum, index, position) => sum + widths[index] + (position > 0 ? gap : 0), 0);

export function layoutRecordTabRow(input: RecordTabRowLayoutInput): RecordTabRowLayout {
  const { widths, available, gap, moreWidth, alwaysInDropdown } = input;
  const count = widths.length;
  if (count === 0) return { shown: [], overflow: [] };
  const all = widths.map((_, index) => index);
  const active = input.activeIndex > 0 && input.activeIndex < count ? input.activeIndex : 0;

  if (alwaysInDropdown === 0 && rowWidth(widths, all, gap) <= available) return { shown: all, overflow: [] };

  // The trigger is drawn: what the tabs may take is the row less it.
  const budget = available - moreWidth - gap;
  const chosen = new Set<number>([0]);
  if (active > 0) chosen.add(active);
  let used = rowWidth(widths, Array.from(chosen), gap);
  for (let index = 1; index < count; index += 1) {
    if (index === active) continue;
    if (used + gap + widths[index] > budget) break;
    chosen.add(index);
    used += gap + widths[index];
  }
  // 「概览」 plus at least one more, whatever the width.
  if (chosen.size < 2 && count > 1) chosen.add(1);

  // In index order: the tabs taken from the front stay in their order, and an
  // active tab from further on lands after them — the row's last slot.
  const shown = Array.from(chosen).sort((a, b) => a - b);
  const overflow = all.filter((index) => !chosen.has(index));
  return { shown, overflow };
}
