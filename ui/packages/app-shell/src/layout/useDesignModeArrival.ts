// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The app shell's reader of the arrival that enters the design mode
 * (objectstack#36907, `designModeAddDashboardArrival`): a Studio dashboard
 * list's 「New」 opens the app with it in the navigation state.
 *
 * Read once per history entry, where it lands. The entry is replaced without
 * it before anything else happens, so Back or a reload enters nothing: the
 * mode has no address, and a history entry is not one either. Then:
 *
 * - on a phone, nothing more: the mode is never on there, and Studio offers
 *   that 「New」 on no phone;
 * - elsewhere the mode is asked to enter with the 「Add menu item」 picker
 *   opened on its dashboards (`enterOpening`). Where `enter` refuses (a
 *   report's own editor holds the mode out, objectstack#36692), the arrival
 *   does nothing more, and the mode says why, as it does for its own menu
 *   door.
 *
 * The arrival that selects an item (objectstack#39375,
 * `designModeSelectArrival`: a Studio list's click on a dashboard or a report) is read
 * the same way, once per history entry, cleared, and nothing more on a
 * phone. Elsewhere the mode is asked to enter with that item selected, and
 * with the Studio list the address names (`?studio=`, read as a Studio
 * address or not at all), which the bar's × goes back to. The page that draws
 * the item takes the selection: the shell knows no kind of item.
 *
 * Clearing and entering are two effects, because each has an order to keep
 * with the page below the shell:
 *
 * - the entry is cleared in a LAYOUT effect, before that page redirects. A
 *   `<Navigate>` redirects from a passive effect, and a child's runs before
 *   its parent's: cleared in a passive effect, the replace came after the app
 *   root's redirect to its landing and put the address back on the root, which
 *   asks its redirect once, so its skeleton stood there for good
 *   (objectstack#45397);
 * - the mode is asked to enter in a PASSIVE effect, after an editor that opens
 *   in the same commit has said it holds the mode out.
 *
 * @module
 */

import * as React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { DesignModeValue } from './designMode.js';
import { readDesignModeAddDashboardArrival, withoutDesignModeAddDashboardArrival } from './designModeArrival.js';
import { readDesignModeSelectArrival, withoutDesignModeSelectArrival } from './designModeSelectArrival.js';
import { readStudioReturn } from '../views/studio-design/studioAddress.js';

/** Read `arrival` once per history entry: clear it (`cleared` is the state left), then `enter`. */
function useArrivalOnce<T>(arrival: T | null, cleared: Record<string, unknown> | null, enter: (arrival: T) => void): void {
  const location = useLocation();
  const navigate = useNavigate();
  const clearedRef = React.useRef<string | null>(null);
  React.useLayoutEffect(() => {
    if (!arrival || clearedRef.current === location.key) return;
    clearedRef.current = location.key;
    navigate(`${location.pathname}${location.search}${location.hash}`, { replace: true, state: cleared });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per history entry; `arrival` is a fresh object each render
  }, [location.key, !!arrival]);
  const enteredRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!arrival || enteredRef.current === location.key) return;
    enteredRef.current = location.key;
    enter(arrival);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per history entry; `arrival` is a fresh object each render
  }, [location.key, !!arrival]);
}

export function useDesignModeArrival(mode: DesignModeValue, enabled: boolean): void {
  const { state, search } = useLocation();
  useArrivalOnce(readDesignModeAddDashboardArrival(state), withoutDesignModeAddDashboardArrival(state), ({ studioReturn }) => {
    if (enabled) mode.enterOpening({ column: 'dashboard', studioReturn });
  });
  useArrivalOnce(readDesignModeSelectArrival(state), withoutDesignModeSelectArrival(state), (select) => {
    if (enabled) mode.enterOpening({ select, studioReturn: readStudioReturn(search) });
  });
}
