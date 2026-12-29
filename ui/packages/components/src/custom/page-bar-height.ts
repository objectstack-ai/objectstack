/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The ONE height of the console's page bar from 768 px up: 48 px, the bottom
 * line included where the bar draws one (objectstack#43758, amending
 * ADR-0167).
 *
 * Read by the page header of every page outside Setup and of a column page
 * (objectstack#43766), the sidebar's first row, a record's first row (its
 * page and the record drawer), the headers of the comments panels, the list
 * skeleton's bar and the boot shell's sidebar head. So the docked sidebar's
 * line meets the page bar's, and a list does not move when it replaces its
 * skeleton. The page header's Setup posture does not read it.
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
