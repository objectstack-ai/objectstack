// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The arrival that opens an app in its design mode with one item selected
 * (objectstack#39375, epic objectstack#39368, objectstack#36890 decision 6):
 * a Studio list's click on a dashboard opens the item's page in its app with
 * this in the navigation state, and the app shell enters the mode with that
 * item selected (`useDesignModeArrival`, `DesignModeSelectOpening`). The
 * page that draws the item takes the selection (`useDesignModeSelected`), so
 * the arrival names no page and no editor: any designable kind arrives the
 * same way, its metadata type and its name.
 *
 * Navigation state, never a URL parameter: the mode has no address, so no
 * link and no reload enters it. The shell reads it once and clears it from
 * the history entry. The Studio list the item came from is not carried here:
 * it is the address's own `?studio=` (`STUDIO_RETURN_PARAM`), the page's way
 * back after a reload too, and the shell hands it to the mode for the bar's ×.
 *
 * @module
 */

import type { DesignModeItemRef } from './designMode.js';

/** The navigation-state key the arrival rides on. */
export const DESIGN_MODE_SELECT_ARRIVAL_STATE = 'designModeSelect';

/** The navigation state that enters the mode on arrival with `item` selected. */
export function designModeSelectArrival(item: DesignModeItemRef): Record<string, unknown> {
  return { [DESIGN_MODE_SELECT_ARRIVAL_STATE]: { type: item.type, name: item.name } };
}

/** The item the arrival in `state` selects, or `null`: a malformed one selects nothing. */
export function readDesignModeSelectArrival(state: unknown): DesignModeItemRef | null {
  if (!state || typeof state !== 'object') return null;
  const arrival = (state as Record<string, unknown>)[DESIGN_MODE_SELECT_ARRIVAL_STATE];
  if (!arrival || typeof arrival !== 'object') return null;
  const { type, name } = arrival as Record<string, unknown>;
  if (typeof type !== 'string' || !type || typeof name !== 'string' || !name) return null;
  return { type, name };
}

/** `state` without the arrival, for the replace that clears it once read. */
export function withoutDesignModeSelectArrival(state: unknown): Record<string, unknown> | null {
  if (!state || typeof state !== 'object') return null;
  const { [DESIGN_MODE_SELECT_ARRIVAL_STATE]: _arrival, ...rest } = state as Record<string, unknown>;
  return Object.keys(rest).length > 0 ? rest : null;
}
