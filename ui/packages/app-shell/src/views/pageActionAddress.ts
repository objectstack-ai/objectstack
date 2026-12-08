// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The page route's half of the page action address (objectstack#40228).
 *
 * A page address carrying {@link NAV_RUN_ACTION_PARAM} (`?runAction=NAME`)
 * asks the page to open the button whose inline action is named `NAME`, once
 * it has drawn it. The reserved key is the one the console already reads for
 * an object list's declared deep link (`useNavRunAction`): one name, one
 * meaning ("run the declared action of this surface with this name"), on
 * route subtrees that never both match one URL. `urlParams.ts` lists it.
 *
 * This hook reads the name as the page arrived with it and hands the buttons
 * a claim ({@link PageActionAddress}); `element:button` answers
 * (`useAddressedPageAction` in `@object-ui/components`). The first claim wins,
 * and the name leaves the address with `replace`, so Back and a reload do not
 * open it again. A name no drawn button claims stays in the address and opens
 * nothing: a later mount with the button drawn (a predicate that settles
 * later) can still answer it, and the page says nothing more.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { NAV_RUN_ACTION_PARAM } from '@object-ui/layout';
import type { PageActionAddress } from '@object-ui/components';

function requestedIn(search: string): string | null {
  const raw = new URLSearchParams(search).get(NAV_RUN_ACTION_PARAM);
  return raw && raw !== '' ? raw : null;
}

export function usePageActionAddress(): PageActionAddress {
  const location = useLocation();
  const navigate = useNavigate();
  // Read once, as the page arrived: stripping the key re-renders the page and
  // must not lose the name mid-flight.
  const [requested] = useState<string | null>(() => requestedIn(location.search));
  const [claimedName, setClaimedName] = useState<string | null>(null);
  const claimedRef = useRef(false);

  const claim = useCallback(
    (name: string) => {
      if (claimedRef.current || name !== requested) return false;
      claimedRef.current = true;
      setClaimedName(name);
      return true;
    },
    [requested],
  );

  // Once claimed, the name leaves the address, and leaves it again if a
  // navigation written from an older address (the shell moving an app alias
  // to its one address, say) brings it back.
  useEffect(() => {
    if (claimedName === null || requestedIn(location.search) !== claimedName) return;
    const params = new URLSearchParams(location.search);
    params.delete(NAV_RUN_ACTION_PARAM);
    const search = params.toString();
    navigate(
      { pathname: location.pathname, search: search ? `?${search}` : '', hash: location.hash },
      { replace: true, state: location.state },
    );
  }, [claimedName, location.pathname, location.search, location.hash, location.state, navigate]);

  return useMemo(
    () => ({ requested: claimedName === null ? requested : null, claim }),
    [requested, claimedName, claim],
  );
}
