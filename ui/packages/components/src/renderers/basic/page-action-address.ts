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
 * the button opens what a press would put in front of the person first: its
 * param dialog, or its confirmation. The host that reads the address (the
 * console's page route) provides {@link PageActionAddressContext}; this module
 * only answers "is it me?" and opens once per request.
 *
 * ## The address opens, it never runs
 *
 * Only an action that puts a dialog in front of the person answers, judged by
 * the runner's own test (`asksBeforeRunning` in `@object-ui/core`, the one
 * `execute` applies) on the LOCALIZED action the button hands to `execute`:
 * a param dialog, or a confirmation with text (a locale map that resolves to
 * empty text asks nothing, so it does not answer). An action that asks
 * nothing would run the moment the page drew, with nobody having pressed
 * anything, so it does not answer: nothing opens and the address is left as
 * it was. The person still confirms or fills in the dialog, and cancelling it
 * runs nothing. The param half needs a param-collection handler on the
 * surface; the console's page route provides one through its action runtime.
 *
 * ## What else never answers
 *
 * - A name no drawn button carries (matched exactly, case included). A button
 *   hidden by its node's `visibleWhen` (which is how a page withholds a button
 *   from someone not permitted to use it) is not mounted, so it cannot answer.
 * - A disabled button.
 * - A request already claimed: the first drawn button that answers claims it
 *   ({@link PageActionAddress.claim}), and the host removes the name from the
 *   address, so a re-render, a second button with the same name, Back or a
 *   reload do not open it again.
 *
 * Reach is the page's own `element:button` inline actions only: not
 * `action:button` references, and not actions declared on an object (list
 * toolbars, record headers), which have their own deep link, the nav
 * `runAction` slot.
 */

import { createContext, useContext, useEffect } from 'react';
import { asksBeforeRunning, type ActionDef } from '@object-ui/core';

/** One request an address carried: `id` tells two requests for the same name apart. */
export interface PageActionRequest {
  id: string;
  name: string;
}

/** What a page route provides to the buttons it draws. */
export interface PageActionAddress {
  /** The address's open request, or `null` when it carries none (or it was claimed). */
  request: PageActionRequest | null;
  /**
   * Claim request `id` for `name`. Answers `true` once, to the first caller
   * naming that request's action; the host then removes the name from the
   * address. Every later call for that request answers `false`.
   */
  claim: (id: string, name: string) => boolean;
}

/** Provided by a page route; absent everywhere else, where no address opens a button. */
export const PageActionAddressContext = createContext<PageActionAddress | null>(null);

/**
 * Open `run` once per request when the page's address names `action` and the
 * button is enabled. A no-op outside a page route, for an unnamed action, for
 * an action that would run without a dialog (`asksBeforeRunning`), and for
 * every name the address does not carry.
 *
 * @param action  The button's inline action as it is handed to `execute`:
 *                localized, so the gate judges what the runner judges.
 * @param enabled `false` while the button is disabled.
 * @param run     The button's click path; may change identity on every render.
 */
export function useAddressedPageAction(
  action: ActionDef | undefined,
  enabled: boolean,
  run: () => void | Promise<void>,
): void {
  const address = useContext(PageActionAddressContext);
  const name = typeof action?.name === 'string' && action.name !== '' ? action.name : undefined;
  const requestId = address?.request?.id;
  const asked =
    enabled && name !== undefined && address?.request?.name === name && !!action && asksBeforeRunning(action);
  useEffect(() => {
    // `claim` is the once-guard, per request: a re-run of this effect (a new
    // `run`, a strict-mode double effect) asks again and is answered `false`.
    if (!asked || !address || requestId === undefined || name === undefined) return;
    if (!address.claim(requestId, name)) return;
    void run();
  }, [asked, address, requestId, name, run]);
}
