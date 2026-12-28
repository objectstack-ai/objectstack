// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The metadata list's ear for the metadata-refresh pulse (objectstack#45027).
 *
 * The pulse (`emitMetadataRefresh`) says that the live metadata changed: every
 * publish path sends it, and `ConnectionBanner`'s Retry. An open list reads
 * again on it, whatever its last read answered. While the tab is hidden the
 * pulses are held, and the list reads once when the tab is shown.
 */

import * as React from 'react';
import { subscribeMetadataRefresh } from '../../assistant/assistantBus.js';

/** Call the latest `onPulse` on each pulse while the caller is mounted. */
export function useListRefreshPulse(onPulse: () => void): void {
  const latest = React.useRef(onPulse);
  React.useLayoutEffect(() => {
    latest.current = onPulse;
  });
  React.useEffect(() => {
    let held = false;
    const pulse = () => {
      held = document.hidden;
      if (!held) latest.current();
    };
    const onVisibility = () => {
      if (held) pulse();
    };
    const unsubscribe = subscribeMetadataRefresh(pulse);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);
}
