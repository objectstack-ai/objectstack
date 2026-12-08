// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The page route's half of the page action address (objectstack#40228).
 *
 * A page address carrying {@link NAV_RUN_ACTION_PARAM} (`?runAction=NAME`)
 * asks the page to open the button whose inline action is named `NAME`, once
 * it has drawn it. The reserved key is the one the console already reads for
 * an object list's declared deep link (`useNavRunAction`): one name, one
 * meaning ("the declared action of this surface with this name"), on route
 * subtrees that never both match one URL. `urlParams.ts` lists it.
 *
 * ## The request belongs to the address, not to the page instance
 *
 * The page route reuses one `PageView` across page-to-page navigation, so the
 * request is read again on every navigation that is not a replace (a push, or
 * Back / Forward): each such navigation starts a new request, with its own
 * claim, and drops whatever the previous address asked for. A replace (the
 * shell moving an app alias to its one address, or this hook's own strip)
 * keeps the request it had.
 *
 * The buttons answer (`useAddressedPageAction` in `@object-ui/components`).
 * The first claim of a request wins, and the name leaves the address with
 * `replace`, so Back and a reload do not open it again; only the request that
 * was claimed is ever stripped. A name no drawn button claims stays in the
 * address and opens nothing; it stays live until the next navigation that is
 * not a replace, so a button drawn later on the same address (a predicate
 * that settles late) can still answer it, but only while the address still
 * carries its name. A name a replace introduces is no request: it never
 * opens and is never stripped.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { NAV_RUN_ACTION_PARAM } from '@object-ui/layout';
import type { PageActionAddress, PageActionRequest } from '@object-ui/components';

function requestedIn(search: string): string | null {
  const raw = new URLSearchParams(search).get(NAV_RUN_ACTION_PARAM);
  return raw && raw !== '' ? raw : null;
}

interface Tracked {
  /** The history entry last seen. */
  key: string;
  /** Counts requests, so two requests for the same name differ. */
  serial: number;
  request: PageActionRequest | null;
}

function track(key: string, search: string, serial: number): Tracked {
  const name = requestedIn(search);
  return { key, serial, request: name ? { id: `${serial}:${name}`, name } : null };
}

export function usePageActionAddress(): PageActionAddress {
  const location = useLocation();
  const navigationType = useNavigationType();
  const navigate = useNavigate();

  // The request is derived from the address while rendering (React's "adjust
  // state on a prop change" pattern), so the buttons never see the previous
  // address's request on the new address's first render.
  const [tracked, setTracked] = useState<Tracked>(() => track(location.key, location.search, 1));
  let current = tracked;
  if (tracked.key !== location.key) {
    current =
      navigationType === 'REPLACE'
        ? { ...tracked, key: location.key }
        : track(location.key, location.search, tracked.serial + 1);
    setTracked(current);
  }

  const [claimed, setClaimed] = useState<PageActionRequest | null>(null);
  // The synchronous once-guard: two buttons answering in one commit both call
  // `claim` before either state update lands.
  const claimedIds = useRef(new Set<string>());
  // A kept request answers only while the address still carries its name: a
  // replace to an address that names nothing (or another name) leaves it
  // standing but unanswerable, and a name a replace introduces is no request.
  const carried = requestedIn(location.search);
  const answerable = current.request && current.request.name === carried ? current.request : null;
  const requestRef = useRef(answerable);
  requestRef.current = answerable;

  const claim = useCallback((id: string, name: string) => {
    const request = requestRef.current;
    if (!request || request.id !== id || request.name !== name || claimedIds.current.has(id)) return false;
    claimedIds.current.add(id);
    setClaimed(request);
    return true;
  }, []);

  // The claimed request's name leaves the address, and leaves it again if a
  // replace written from an older address brings it back. A newer request
  // (a push to an address carrying another, or the same, name) is never
  // touched.
  const claimedId = claimed?.id;
  const claimedName = claimed?.name;
  const liveId = current.request?.id;
  useEffect(() => {
    if (claimedId === undefined || claimedId !== liveId) return;
    if (requestedIn(location.search) !== claimedName) return;
    const params = new URLSearchParams(location.search);
    params.delete(NAV_RUN_ACTION_PARAM);
    const search = params.toString();
    navigate(
      { pathname: location.pathname, search: search ? `?${search}` : '', hash: location.hash },
      { replace: true, state: location.state },
    );
  }, [claimedId, claimedName, liveId, location.pathname, location.search, location.hash, location.state, navigate]);

  const open = answerable && answerable.id !== claimedId ? answerable : null;
  const openId = open?.id;
  const openName = open?.name;
  return useMemo(
    () => ({ request: openId !== undefined && openName !== undefined ? { id: openId, name: openName } : null, claim }),
    [openId, openName, claim],
  );
}
