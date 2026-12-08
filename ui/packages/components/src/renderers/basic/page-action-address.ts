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
 * Only an action that puts a dialog in front of the person answers: one that
 * declares a non-empty `params` list or a `confirmText`. An action with
 * neither would run the moment the page drew, with nobody having pressed
 * anything, so it does not answer: nothing opens and the address is left as
 * it was. The person still confirms or fills in the dialog, and cancelling it
 * runs nothing.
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

/** The fields of an inline action this module reads. */
export interface AddressableAction {
  name?: unknown;
  params?: unknown;
  confirmText?: unknown;
}

/**
 * Does running `action` put a dialog in front of the person first? A non-empty
 * `params` list (the param dialog) or a declared `confirmText` (the
 * confirmation). Only such an action answers an address.
 */
export function opensBeforeRunning(action: AddressableAction | undefined): boolean {
  if (!action) return false;
  if (Array.isArray(action.params) && action.params.length > 0) return true;
  const confirm = action.confirmText;
  if (typeof confirm === 'string') return confirm.trim() !== '';
  return confirm !== null && typeof confirm === 'object' && Object.keys(confirm).length > 0;
}

/**
 * Open `run` once per request when the page's address names `action` and the
 * button is enabled. A no-op outside a page route, for an unnamed action, for
 * an action that would run without a dialog ({@link opensBeforeRunning}), and
 * for every name the address does not carry.
 *
 * @param action  The button's declared inline action.
 * @param enabled `false` while the button is disabled.
 * @param run     The button's click path; may change identity on every render.
 */
export function useAddressedPageAction(
  action: AddressableAction | undefined,
  enabled: boolean,
  run: () => void | Promise<void>,
): void {
  const address = useContext(PageActionAddressContext);
  const name = typeof action?.name === 'string' && action.name !== '' ? action.name : undefined;
  const requestId = address?.request?.id;
  const asked =
    enabled && name !== undefined && address?.request?.name === name && opensBeforeRunning(action);
  useEffect(() => {
    // `claim` is the once-guard, per request: a re-run of this effect (a new
    // `run`, a strict-mode double effect) asks again and is answered `false`.
    if (!asked || !address || requestId === undefined || name === undefined) return;
    if (!address.claim(requestId, name)) return;
    void run();
  }, [asked, address, requestId, name, run]);
}
