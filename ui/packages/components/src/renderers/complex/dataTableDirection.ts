/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The reading direction behind the table's pointer geometry (objectstack#44399).
 * Classes and styles take the logical sides (`start-*`, `insetInlineEnd`); what
 * is computed from a pointer or a rect reads the direction here.
 */

/** True when `el` is laid out right to left. */
export function isRightToLeft(el: Element): boolean {
  return getComputedStyle(el).direction === 'rtl';
}

/** The viewport x of the edge `el` is read from: its left, or its right in a right-to-left page. */
export function startEdgeX(el: Element): number {
  const rect = el.getBoundingClientRect();
  return isRightToLeft(el) ? rect.right : rect.left;
}
