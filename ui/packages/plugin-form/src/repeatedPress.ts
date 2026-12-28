/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A double click is one press to the person who makes it. When its first half
 * opens or closes a dialog, its second half lands on whatever is there now: on
 * the *Cancel* of the document under a line's dialog, which closes the document
 * (objectstack#46173).
 */
import { useEffect, useLayoutEffect, useRef } from 'react';

/** The longest time between the two halves, the default of the desktop systems. */
const REPEAT_MS = 500;
/** How far apart they may land: a second tap of a finger is not on the same pixel. */
const SAME_PLACE_PX = 32;
/** The keys that press a button, submit a form or close a dialog. */
const PRESS_KEYS = ['Enter', ' ', 'Escape'];

type Press = { x: number; y: number } | { key: string };

function pressOf(event: Event): Press | null {
  if (event.type === 'keydown') {
    const { key } = event as KeyboardEvent;
    return PRESS_KEYS.includes(key) ? { key } : null;
  }
  const { clientX: x, clientY: y, button } = event as PointerEvent;
  // Only the main button presses, and only it is followed by a click.
  if (button) return null;
  // No place at all: made by assistive technology, which presses once.
  return x || y ? { x, y } : null;
}

const isSame = (a: Press | null, b: Press | null): boolean => {
  if (!a || !b) return false;
  if ('key' in a) return 'key' in b && a.key === b.key;
  return 'x' in b && Math.hypot(a.x - b.x, a.y - b.y) <= SAME_PLACE_PX;
};

/**
 * Takes the press away that repeats, at once and in the same place or on the
 * same key, the one that turned `open`. Any other press goes where it was meant
 * to, and so does the same one a moment later.
 */
export function useRepeatedPressGuard(open: boolean): void {
  /** The last press, until it has turned `open`. */
  const last = useRef<Press | null>(null);
  /** The press that did, and until when it can repeat. */
  const turned = useRef<{ press: Press; until: number } | null>(null);
  const wasOpen = useRef(open);

  // Before the next press can come in.
  useLayoutEffect(() => {
    if (wasOpen.current === open) return;
    wasOpen.current = open;
    turned.current = last.current && { press: last.current, until: performance.now() + REPEAT_MS };
    last.current = null;
  }, [open]);

  useEffect(() => {
    // From a pointer press that was taken until its click, which goes with it.
    let taking = false;
    const take = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const onPress = (event: Event) => {
      const now = performance.now();
      const press = pressOf(event);
      const before = turned.current;
      const repeats = before !== null && isSame(before.press, press)
        // A key held down repeats for as long as it is held.
        && (now < before.until || (event as KeyboardEvent).repeat === true);
      taking = repeats && event.type === 'pointerdown';
      if (!repeats) {
        last.current = press;
        turned.current = null;
        return;
      }
      take(event);
    };
    const onRest = (event: Event) => {
      if (!taking) return;
      if (event.type === 'click') taking = false;
      take(event);
    };
    const presses = ['pointerdown', 'keydown'];
    const rest = ['mousedown', 'pointerup', 'mouseup', 'click'];
    // On the window, in the capture phase: ahead of React and of the dialogs' own listeners.
    for (const type of presses) window.addEventListener(type, onPress, true);
    for (const type of rest) window.addEventListener(type, onRest, true);
    return () => {
      for (const type of presses) window.removeEventListener(type, onPress, true);
      for (const type of rest) window.removeEventListener(type, onRest, true);
    };
  }, []);
}
