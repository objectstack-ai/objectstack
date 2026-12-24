/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The end padding a long-text box reserves when the full-screen button stands
 * over its top end corner, so that a line that fills the box stops before the
 * button (objectstack#39768).
 *
 * The button reaches 34 px in from the end edge (`end-1.5` plus `size-7` in
 * `FullscreenEditor`), which `pe-10` clears: the room the form renderer's
 * built-in `textarea` keeps for the same button. With a declared `maxLength`
 * the character counter stands at the bottom end corner of the same box and
 * reaches further in, the more digits the limit has, so the room is the wider
 * of the two. `pe-*` is the right side, and the left in a right-to-left page.
 */
export function longTextEndRoom(maxLength: number | undefined): string {
  if (!maxLength) return 'pe-10';
  // `{length}/{maxLength}` at `text-xs`, 8 px from the edge (`end-2`), 8 px clear.
  const digits = String(maxLength).length;
  if (digits <= 2) return 'pe-12';
  if (digits === 3) return 'pe-16';
  if (digits === 4) return 'pe-20';
  if (digits === 5) return 'pe-24';
  return 'pe-28';
}
