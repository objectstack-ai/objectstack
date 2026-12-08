/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A page address that opens one of the page's own buttons (objectstack#40228).
 *
 * ## What it is
 *
 * A console page route can carry the name of an `element:button`'s inline
 * action (`action.name`) in its address. When the page has drawn that button,
 * the button runs its action once, through its ordinary click path, so a
 * param dialog or a confirmation opens exactly as a press would open it. The
 * host that reads the address (the console's page route) provides
 * {@link PageActionAddressContext}; this module only answers "is it me?" and
 * runs once.
 *
 * ## What it never does
 *
 * - A name no drawn button carries opens nothing and says nothing: the page is
 *   the whole answer. A button hidden by its node's `visibleWhen` (which is
 *   how a page withholds a button from someone not permitted to use it) is not
 *   mounted, so it cannot answer either.
 * - A disabled button does not run.
 * - It never runs twice: the first button that answers claims the request
 *   ({@link PageActionAddress.claim}), and the host removes the name from the
 *   address, so a re-render, a second button with the same name, Back or a
 *   reload do not open it again.
 *
 * Reach is the page's own buttons only. Actions declared on an object (list
 * toolbars, record headers) are not addressed here; an object list has its own
 * deep link, the nav `runAction` slot.
 */

import { createContext, useContext, useEffect, useRef } from 'react';

/** What a page route provides to the buttons it draws. */
export interface PageActionAddress {
  /** The action name the address asks for, or `null` when it asks for none (or it was claimed). */
  requested: string | null;
  /**
   * Claim the request for `name`. Answers `true` once, to the first caller
   * naming the requested action; the host then removes the name from the
   * address. Every later call answers `false`.
   */
  claim: (name: string) => boolean;
}

/** Provided by a page route; absent everywhere else, where no address opens a button. */
export const PageActionAddressContext = createContext<PageActionAddress | null>(null);

/**
 * Run `run` once when the page's address names `name` and the button is
 * enabled. A no-op outside a page route, for an unnamed action, and for every
 * name the address does not carry.
 *
 * @param name    The inline action's declared `name`, if any.
 * @param enabled `false` while the button is disabled.
 * @param run     The button's click path; may change identity on every render.
 */
export function useAddressedPageAction(
  name: string | undefined,
  enabled: boolean,
  run: () => void | Promise<void>,
): void {
  const address = useContext(PageActionAddressContext);
  const fired = useRef(false);
  const asked = typeof name === 'string' && name !== '' && address?.requested === name && enabled;
  useEffect(() => {
    if (!asked || fired.current || !address || !name) return;
    if (!address.claim(name)) return;
    fired.current = true;
    void run();
  }, [asked, address, name, run]);
}
