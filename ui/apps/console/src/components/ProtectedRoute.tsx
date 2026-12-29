// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The Console's authenticated-route wrapper and its auth-redirect contract.
 *
 * Lifted out of `App.tsx` verbatim (objectui#2794) so routes declared in their
 * own modules — and tests that need to exercise the REAL redirect rather than a
 * transcription of it — can reach the same one. Both were module-private in
 * `App.tsx`, so the move adds a seam without widening any published surface,
 * and nothing about the behaviour changed.
 */

import { useState, type ReactNode } from 'react';
import { useHref, useLocation } from 'react-router-dom';
import { AuthGuard, useAuth } from '@object-ui/auth';
import {
  ConnectedShell,
  RequireOrganization,
  LoadingFallback,
  RedirectWithSplash,
  withoutListStateParams,
} from '@object-ui/app-shell';
import { LocalizationFetchProvider } from '../LocalizationFetchProvider';

/**
 * The page the browser's address names, as a path inside the router.
 *
 * It is the router's own location, except while a navigation is under way: the
 * address moves on the click, and `useLocation()` still answers the page before
 * it until the next one can be drawn. A session found expired in that window
 * (a dashboard reads before its page is drawn) sent the person, after signing
 * in, back to the page they had left (objectstack#46632). The history entry's
 * `key` tells the two apart; a router that keeps no history entry of the
 * browser's (a test's memory router) has none, and keeps its own location.
 */
function useAddressInRouter(): Pick<ReturnType<typeof useLocation>, 'pathname' | 'search' | 'hash'> {
  const location = useLocation();
  const mount = useHref('/').replace(/\/$/, '');
  const key = (window.history.state as { key?: unknown } | null)?.key;
  if (typeof key !== 'string' || key === location.key) return location;
  const { pathname, search, hash } = window.location;
  if (pathname !== mount && !pathname.startsWith(`${mount}/`)) return location;
  return { pathname: pathname.slice(mount.length) || '/', search, hash };
}

/**
 * Where an unauthenticated visitor to a protected route goes.
 *
 * The `?redirect=` target is a path inside the router (`useAddressInRouter`),
 * never a bare `window.location` — the Console is mounted under a `<base href>`
 * basename in every embedded deployment, so a window-derived path would carry
 * the `/_console` mount into a value that `LoginPage` then re-prefixes with it
 * (objectui#4168).
 *
 * After an explicit sign-out it carries no return link at all
 * (objectstack#30125): the person left, so whoever signs in next is nobody in
 * particular and lands on their own home, not on the page the previous person
 * had open (a Setup page a new member may not open, say). `AuthProvider` tells
 * the two apart with `sessionEndedBySignOut`.
 *
 * Otherwise (the session expired or was revoked under the person, or a
 * signed-out visitor followed a deep link) the path and its params are kept, so
 * the person signs back in where they were. Even then it never carries the
 * list's `uf_*` state (objectstack#29174): whoever signs in after an expiry may
 * still be someone else, and a filter value can be sensitive. The
 * path and every other param are kept, byte for byte when there was no list
 * state, and the list then opens on the signing-in user's own stored state or
 * the view's default. The fragment is kept too: `/files/:fileId` reads the
 * file's name and type from it (objectstack#46121).
 */
export function LoginRedirect() {
  // Read once: the redirect moves the address to `/login` while this page may
  // stay, and a later render would name the sign-in page as the one to return to.
  const [location] = useState(useAddressInRouter());
  const { sessionEndedBySignOut } = useAuth();
  if (sessionEndedBySignOut) return <RedirectWithSplash to="/login" replace />;
  const params = new URLSearchParams(location.search);
  const kept = withoutListStateParams(params).toString();
  const returnSearch = kept === params.toString() ? location.search : kept ? `?${kept}` : '';
  const redirect = location.pathname + returnSearch + location.hash;
  const search = redirect && redirect !== '/' ? `?redirect=${encodeURIComponent(redirect)}` : '';
  // `RedirectWithSplash`, not a bare `<Navigate>` (objectui#6378): this element
  // replaces the `LoadingFallback` the SAME `AuthGuard` was rendering one state
  // earlier, and a bare redirect renders null — measured, that left the viewport
  // blank for 41 ms while `/login` rendered at transition priority.
  return <RedirectWithSplash to={`/login${search}`} replace />;
}

/**
 * ProtectedRoute — replaces app-shell's AuthenticatedRoute. Same composition
 * (AuthGuard + ConnectedShell + optional RequireOrganization) but redirects
 * unauthenticated visitors to the Console-hosted /login (preserving the
 * original Console path as `?redirect=…`).
 */
export function ProtectedRoute({
  children,
  requireOrganization = true,
  readsLocalization = false,
}: {
  children: ReactNode;
  requireOrganization?: boolean;
  /**
   * Mount the caller's regional defaults (`LocalizationFetchProvider`) ABOVE
   * `ConnectedShell`, so its global action runtime sees them too.
   *
   * That runtime draws the `ModalForm` a modal action opens (a lookup's
   * "Create new", say) as a SIBLING of the route element, so a provider mounted
   * inside the route never reached it: the nested form read an empty
   * `useLocalization()` and a required time-zone field opened blank where a
   * direct create opened on the organization's zone (objectstack#41268). The
   * same altitude defect, and the same fix, as the upload destination in
   * `App.tsx`. Set on the `/home` + `/apps` layout route, the one mount for
   * every surface under it.
   */
  readsLocalization?: boolean;
}) {
  const shell = (
    <ConnectedShell>
      {requireOrganization ? <RequireOrganization>{children}</RequireOrganization> : children}
    </ConnectedShell>
  );
  return (
    <AuthGuard fallback={<LoginRedirect />} loadingFallback={<LoadingFallback />}>
      {readsLocalization
        ? <LocalizationFetchProvider endpoint={ME_LOCALIZATION_ENDPOINT}>{shell}</LocalizationFetchProvider>
        : shell}
    </AuthGuard>
  );
}

/** `GET /auth/me/localization` (ADR-0053), on the configured server. */
const ME_LOCALIZATION_ENDPOINT = `${import.meta.env.VITE_SERVER_URL || ''}/api/v1/auth/me/localization`;
