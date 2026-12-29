// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Going to an area from an app menu (objectstack#46242). An area opens on the
 * page this person last had open in it, else on its first entry they can open;
 * an app opens in the area they last used there. On a phone, where the app's
 * menu is its first screen, an area opens on that menu (`openAreaMenu`).
 *
 * @module
 */

import { useCallback, useEffect, useRef } from 'react';
import { useHref, useLocation, useNavigate, useNavigationType, type Location, type NavigationType } from 'react-router-dom';
import { useAuth } from '@object-ui/auth';
import { useAdapter } from '@object-ui/react';
import { useOrganizationScope } from '../context/UserStateAdapters.js';
import { confirmUnsavedLeave } from '../chrome/unsavedEdits.js';
import { documentHref } from '../views/documentHref.js';
import { areaHoldsPage, firstAreaPage, type AppAreasView, type OpenAppAreas } from './appAreas.js';
import { pageAddress, readAreaMemory, recordOfPage, rememberArea, type AreaPageScope } from './areaPages.js';
import { SIDEBAR_AREA_STATE } from './sidebarAreaElection.js';

/** Whose area memory this browser reads and writes now. */
export function useAreaPageScope(): AreaPageScope {
  const { user } = useAuth();
  const orgId = useOrganizationScope();
  return { userId: user?.id ?? null, orgId };
}

/**
 * How long a record is asked about before its page opens unasked: the menu has
 * closed by then, and the page says itself that it loads, or cannot be opened.
 */
export const RECORD_CHECK_LIMIT_MS = 800;

export interface AreaNavigation {
  /** Opens an area of the open app or of another one. */
  openArea: (view: AppAreasView | OpenAppAreas, areaId: string) => void;
  /** On a phone: opens the app's menu page showing the area (objectstack#46639). */
  openAreaMenu: (view: AppAreasView | OpenAppAreas, areaId: string) => void;
}

/** Whether a failed read says that this person may not open the record, or that it is gone. */
function refusesRecord(error: unknown): boolean {
  const { status, statusCode } = (error ?? {}) as { status?: unknown; statusCode?: unknown };
  const code = Number(statusCode ?? status);
  return code === 403 || code === 404;
}

/** The page of an address inside its app, whichever of the app's addresses it is written with; empty at the app's root. */
const pageInApp = (pathname: string) => pathname.replace(/^\/apps\/[^/]+/, '').replace(/\/+$/, '');

/**
 * Whether the app moved the address itself (objectstack#46890): the redirect
 * of its root to its landing page, or the page open now writing its own
 * address again (its search, the app's other address). Both replace the
 * history entry. A link, Back and Forward do not; a link to the very address
 * that is open does, and is the person's.
 */
function movedByApp(from: Location, to: Location, type: NavigationType): boolean {
  if (type !== 'REPLACE') return false;
  if (from.pathname === to.pathname && from.search === to.search && from.hash === to.hash) return false;
  const page = pageInApp(from.pathname);
  return page === '' || page === pageInApp(to.pathname);
}

/**
 * The history entry as `BrowserRouter` writes it, at once, while it may draw
 * the page only later. A link, Back and Forward change `idx`, a replaced
 * address keeps it; every one of them has a `key` of its own.
 */
const writtenEntry = () => (window.history.state ?? {}) as { idx?: unknown; key?: unknown };

export function useAreaNavigation(): AreaNavigation {
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();
  const rootHref = useHref('/');
  const adapter = useAdapter();
  const { userId, orgId } = useAreaPageScope();
  // The location when an answer arrives, not when it was asked for.
  const locationRef = useRef(location);
  // The newest press wins: an answer for an earlier one opens nothing. A page the person went to counts as one.
  const press = useRef(0);
  // The address written when an area was pressed, or when the app's own move was drawn: drawing it later
  // is no newer press. An app's root can write its redirect more than once.
  const writtenKey = useRef<unknown>(undefined);
  useEffect(() => {
    const from = locationRef.current;
    locationRef.current = location;
    if (from.key === location.key || location.key === writtenKey.current) return;
    if (movedByApp(from, location, navigationType)) writtenKey.current = writtenEntry().key;
    else press.current += 1;
  }, [location, navigationType]);
  // Unmounted, this hears of no other page any more, so a late answer must not open one.
  useEffect(
    () => () => {
      press.current += 1;
    },
    [],
  );

  const openArea = useCallback(
    (view: AppAreasView | OpenAppAreas, areaId: string) => {
      const mine = ++press.current;
      const scope = { userId, orgId };
      const open = 'showArea' in view ? view : null;
      const first = firstAreaPage(view, areaId);
      const remembered = readAreaMemory(scope, view.appKey).pages?.[areaId];
      const last =
        remembered !== undefined && areaHoldsPage(view, areaId, `${view.basePath}${remembered}`) ? remembered : null;

      const go = (path: string) => {
        const here = locationRef.current;
        const state = { [SIDEBAR_AREA_STATE]: areaId };
        if (path === pageAddress(here)) {
          // The page is open already: only its area changes, so what lies over it stays.
          navigate(`${here.pathname}${here.search}${here.hash}`, {
            replace: true,
            state: { ...(here.state as object | null), ...state },
          });
        } else {
          navigate(path, { state });
        }
      };

      const target = last === null ? first : `${view.basePath}${last}`;
      if (target === null) {
        // An area of actions or links to other sites holds no page: its menu is all there is to show.
        if (open) {
          open.showArea(areaId);
          return;
        }
        rememberArea(scope, view.appKey, areaId, null);
        confirmUnsavedLeave(() => navigate(view.basePath), documentHref(rootHref, view.basePath));
        return;
      }
      if (target === pageAddress(locationRef.current)) {
        go(target);
        return;
      }
      confirmUnsavedLeave(() => {
        const record = last === null ? null : recordOfPage(last);
        if (!record || !adapter) {
          go(target);
          return undefined;
        }
        // A record can be gone, or closed to this person, while its list is not.
        const { idx, key } = writtenEntry();
        writtenKey.current = key;
        let answered = false;
        const openIfStillHere = (path: string) => {
          if (answered) return;
          answered = true;
          clearTimeout(limit);
          if (press.current === mine && writtenEntry().idx === idx) go(path);
        };
        const limit = setTimeout(() => openIfStillHere(target), RECORD_CHECK_LIMIT_MS);
        return adapter.findOne(record.object, record.id).then(
          (found) => openIfStillHere(found ? target : (first ?? target)),
          (error: unknown) => openIfStillHere(refusesRecord(error) ? (first ?? target) : target),
        );
      }, documentHref(rootHref, target));
    },
    [adapter, navigate, rootHref, userId, orgId],
  );

  const openAreaMenu = useCallback(
    (view: AppAreasView | OpenAppAreas, areaId: string) => {
      press.current += 1;
      if ('showArea' in view && locationRef.current.pathname.replace(/\/+$/, '') === view.basePath) {
        view.showArea(areaId);
        return;
      }
      confirmUnsavedLeave(() => {
        // The app's root shows the area last used (`electSidebarArea`).
        rememberArea({ userId, orgId }, view.appKey, areaId, null);
        navigate(view.basePath);
      }, documentHref(rootHref, view.basePath));
    },
    [navigate, rootHref, userId, orgId],
  );

  return { openArea, openAreaMenu };
}
