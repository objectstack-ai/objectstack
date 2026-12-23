/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The ONE height of the bar at the top of a console page, from 768 px up:
 * 48 px, the bottom line included where the bar draws one (objectstack#43758,
 * amending ADR-0167).
 *
 * Every bar that stands on that line reads it: the page header of a list and
 * of a column page, a record page's first row, the comments panels beside
 * them, the sidebar's first row, and the skeletons that hold their place. So
 * the lines of the sidebar, the page and an open panel meet, and a page does
 * not move when it replaces its skeleton.
 *
 * It starts at `md`, the width from which the console docks its sidebar. A bar
 * that is also drawn on a narrower window writes its own height for that
 * window and this constant after it (`` `h-11 ${PAGE_BAR_HEIGHT}` ``).
 *
 * The class string is literal here so Tailwind's source scan emits it. The
 * console's static boot frame (`apps/console/index.html`) cannot import it and
 * repeats the number; `e2e/console-boot-frame-geometry.spec.ts` holds the two
 * equal.
 */
export const PAGE_BAR_HEIGHT = 'md:h-12';
