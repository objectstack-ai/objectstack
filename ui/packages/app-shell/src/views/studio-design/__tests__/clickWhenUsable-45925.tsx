// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A click that lands as soon as a person could make it (objectstack#45925).
 *
 * React hands the browser its turn between drawing a page and running that
 * draw's passive effects, once the draw took more than a few milliseconds. A
 * click can land there. `SlowDraw` makes every draw take that long, on any
 * machine, and `clickWhenUsable` clicks in that turn.
 */

import * as React from 'react';
import { fireEvent, waitFor } from '@testing-library/react';

/** Longer than the 5 ms after which React's scheduler hands the browser its turn. */
const DRAW_MS = 10;

function takeTime(): void {
  const from = performance.now();
  while (performance.now() - from < DRAW_MS);
}

export function SlowDraw({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <React.Profiler id="slow-draw" onRender={takeTime}>
      {children}
    </React.Profiler>
  );
}

/**
 * Clicks `testId` in the turn that follows the first draw in which it stands,
 * enabled and outside an `inert` part, and `when` holds. Call it before the
 * change that draws it.
 */
export async function clickWhenUsable(testId: string, when: () => boolean = () => true): Promise<void> {
  let clicked = false;
  const look = () => {
    const control = document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
    if (clicked || !control || control.matches(':disabled') || control.closest('[inert]') || !when()) return;
    clicked = true;
    fireEvent.click(control);
  };
  const observer = new MutationObserver(look);
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
  try {
    await waitFor(
      () => {
        if (!clicked) throw new Error(`${testId} was never drawn ready for a click`);
      },
      { timeout: 8000 },
    );
  } finally {
    observer.disconnect();
  }
}
