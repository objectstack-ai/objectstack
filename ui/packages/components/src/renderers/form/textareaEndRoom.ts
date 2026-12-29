/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The end padding the built-in `textarea` branch reserves for what stands over
 * the end edge of its box, so that a line that fills the box stops before it
 * (objectstack#39768): the expand button at the top corner (`pe-10` clears it),
 * and, with a declared `maxLength`, the character counter at the bottom corner,
 * which reaches further in the more digits the limit has. Read off the limit,
 * never off the length typed so far, so the text does not move while a person
 * types. `pe-*` is the right side, and the left in a right-to-left page.
 *
 * The registered `field:textarea` widget keeps the same room for the same
 * counter (`longTextEndRoom` in `@object-ui/fields`, which this package cannot
 * import); `longTextEndRoom.parity.test.tsx` there holds the two equal on
 * rendered boxes.
 */
export function textareaEndRoom(maxLength: number | undefined): string {
  if (!maxLength) return 'pe-10';
  // `{length}/{maxLength}` at `text-xs`, 8 px from the edge (`end-2`), 8 px clear.
  const digits = String(maxLength).length;
  if (digits <= 2) return 'pe-12';
  if (digits === 3) return 'pe-16';
  if (digits === 4) return 'pe-20';
  if (digits === 5) return 'pe-24';
  return 'pe-28';
}
