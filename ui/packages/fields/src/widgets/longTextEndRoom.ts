/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The end padding a long-text box reserves for what stands over its end edge,
 * so that a line that fills the box stops before it (objectstack#39768): the
 * full-screen button at the top corner, and the character counter at the
 * bottom one. A box that draws neither calls for no room.
 *
 * The button reaches 34 px in from the end edge (`end-1.5` plus `size-7` in
 * `FullscreenEditor`), which `pe-10` clears: the room the form renderer's
 * built-in `textarea` keeps for the same button. With a declared `maxLength`
 * the character counter stands at the bottom end corner of the same box and
 * reaches further in, the more digits the limit has, so the room is the wider
 * of the two. It is read off the limit, never off the length typed so far, so
 * the text does not move while a person types. `pe-*` is the right side, and
 * the left in a right-to-left page.
 *
 * The form renderer's built-in `textarea` keeps the same room
 * (`textareaEndRoom` in `@object-ui/components`, which cannot import this
 * package); `longTextEndRoom.parity.test.tsx` holds the two equal.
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
