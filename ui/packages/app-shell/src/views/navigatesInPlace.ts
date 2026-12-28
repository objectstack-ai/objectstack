import type { MouseEvent } from 'react';

/**
 * Whether a click on a router `Link` navigates this window: the router's own
 * rule — a primary click with no modifier key, not already handled. Any other
 * click opens the record elsewhere (a new tab or window) and leaves this page,
 * and whatever is drawn over it, where it is.
 */
export function navigatesInPlace(event: MouseEvent<HTMLAnchorElement>): boolean {
  return !event.defaultPrevented
    && event.button === 0
    && !event.metaKey && !event.altKey && !event.ctrlKey && !event.shiftKey;
}
