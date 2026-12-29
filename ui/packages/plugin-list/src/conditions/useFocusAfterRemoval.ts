/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';

/** On the control that stands for one filter: a label of the desktop's row, an item of the phone's sheet. */
export const FILTER_STOP = { 'data-filter-stop': '' } as const;

/** On the control that adds a filter: where focus goes when no filter is left. */
export const FILTER_ADD_STOP = { 'data-filter-add-stop': '' } as const;

/**
 * Where the keyboard goes when a filter goes away (objectstack#43935). The
 * control that had focus goes with it, and the browser then puts focus on the
 * page, so the next Tab starts at the top.
 *
 * Call `leaving(at)` with the filter's place before the change; `control` is
 * the control that goes, when it is not the filter's own (「Reset」). Once it
 * has gone, focus moves to the filter that took the place, else to the last
 * one, else to the control that adds a filter. Focus the reader has put
 * somewhere else by then stays there.
 */
export function useFocusAfterRemoval(root: React.RefObject<HTMLElement | null>): (at: number, control?: Element | null) => void {
  const left = React.useRef<{ control: Element; at: number } | null>(null);

  // On every render: the host writes the change, so which render drops the control is not known here.
  React.useEffect(() => {
    if (!left.current || left.current.control.isConnected) return;
    const { at } = left.current;
    left.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    const stops = root.current?.querySelectorAll<HTMLElement>('[data-filter-stop]') ?? [];
    const next = stops[Math.min(at, stops.length - 1)]
      ?? root.current?.querySelector<HTMLElement>('[data-filter-add-stop]')
      ?? root.current?.querySelector<HTMLElement>('button');
    next?.focus();
  });

  return (at, control = root.current?.querySelectorAll('[data-filter-stop]')[at]) => {
    left.current = control ? { control, at } : null;
  };
}
