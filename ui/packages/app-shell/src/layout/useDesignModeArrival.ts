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
 * @module
 */

import * as React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { DesignModeValue } from './designMode.js';
import { readDesignModeAddDashboardArrival, withoutDesignModeAddDashboardArrival } from './designModeArrival.js';
import { readDesignModeSelectArrival, withoutDesignModeSelectArrival } from './designModeSelectArrival.js';
import { readStudioReturn } from '../views/studio-design/studioAddress.js';

export function useDesignModeArrival(mode: DesignModeValue, enabled: boolean): void {
  const location = useLocation();
  const navigate = useNavigate();
  const arrival = readDesignModeAddDashboardArrival(location.state);
  const readRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!arrival || readRef.current === location.key) return;
    readRef.current = location.key;
    navigate(`${location.pathname}${location.search}${location.hash}`, {
      replace: true,
      state: withoutDesignModeAddDashboardArrival(location.state),
    });
    if (enabled) mode.enterOpening({ column: 'dashboard', studioReturn: arrival.studioReturn });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once per history entry; `arrival` is a fresh object each render
  }, [location.key, !!arrival]);

  const selects = readDesignModeSelectArrival(location.state);
  const selectReadRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!selects || selectReadRef.current === location.key) return;
    selectReadRef.current = location.key;
    navigate(`${location.pathname}${location.search}${location.hash}`, {
      replace: true,
      state: withoutDesignModeSelectArrival(location.state),
    });
    if (enabled) mode.enterOpening({ select: selects, studioReturn: readStudioReturn(location.search) });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once per history entry; `selects` is a fresh object each render
  }, [location.key, !!selects]);
}
