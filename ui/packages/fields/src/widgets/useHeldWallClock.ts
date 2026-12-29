/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import { getDisplayTimeZone, subscribeDisplayTimeZone } from '@object-ui/core';
import { fromDateTimeInputValue, toDateTimeInputValue } from './nativeDateValue.js';

/**
 * Keeps the clock a person typed when the display zone arrives after they
 * typed it (objectstack#42896).
 *
 * A `datetime` control shows and takes a wall clock in the display zone, and
 * the console learns that zone from a fetch: a form is already drawn, and may
 * already be typed in, when `setDisplayTimeZone` runs. The value written before
 * it named the typed clock in the browser's zone, so once the zone moves the
 * same value reads as another time under the person's hands. A value nobody
 * typed is an instant and is simply drawn again; a TYPED clock is what the
 * person meant, so it is kept and written again as the instant it names in the
 * zone the page now shows.
 *
 * `wallClock` is the control's value as drawn now (`YYYY-MM-DDTHH:mm`), and
 * `write` takes a wall clock and stores it. Call the returned `hold` with each
 * wall clock the person enters. A value changed from outside since then is not
 * the typed one any more and is left alone.
 *
 * Returns the display zone too, so a control can tell a redraw the zone caused
 * from a new value; reading it here is what redraws the control.
 */
export function useHeldWallClock(
  wallClock: string,
  write: (wallClock: string) => void,
): { hold: (wallClock: string) => void; timeZone: string | undefined } {
  const timeZone = React.useSyncExternalStore(subscribeDisplayTimeZone, getDisplayTimeZone, getDisplayTimeZone);
  const held = React.useRef<{ wallClock: string; stored: string; timeZone: string | undefined } | null>(null);

  React.useLayoutEffect(() => {
    const typed = held.current;
    if (!typed || typed.timeZone === timeZone) return;
    // Still the value the person entered, drawn on the new zone's clock.
    if (typed.wallClock !== '' && toDateTimeInputValue(typed.stored) === wallClock) {
      held.current = { wallClock: typed.wallClock, stored: fromDateTimeInputValue(typed.wallClock), timeZone };
      if (typed.wallClock !== wallClock) write(typed.wallClock);
      return;
    }
    held.current = null;
  });

  const hold = (next: string) => {
    held.current = { wallClock: next, stored: fromDateTimeInputValue(next), timeZone };
  };
  return { hold, timeZone };
}
