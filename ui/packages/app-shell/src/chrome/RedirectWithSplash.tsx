/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `RedirectWithSplash` — a boot-path redirect that keeps the splash painted.
 *
 * ## Why this exists (objectui#6378 — measured, not guessed)
 *
 * Every readiness gate on the console boot path renders the splash while it
 * WAITS and a bare `<Navigate>` the moment it DECIDES:
 *
 * ```tsx
 * if (loading) return <LoadingFallback />;   // splash on screen
 * return <Navigate to={…} replace />;        // renders NOTHING
 * ```
 *
 * `<Navigate>` renders `null` and performs its navigation from an effect, and
 * react-router wraps that navigation in a transition — so the destination tree
 * renders at transition priority while the commit that already dropped the
 * splash is what the compositor is showing. For the whole of that window
 * `#root` holds no view at all and the viewport is the bare page background.
 *
 * Measured on the production `apps/console` bundle with the boot endpoints
 * mocked, correlating a CDP `Page.startScreencast` frame ledger against a
 * DOM-state ledger on the same clock (`performance.timeOrigin`): the window is
 * 41–147 ms wide, and whenever the compositor happens to swap a frame inside it
 * the user sees a full-viewport white flash. Both suspects named on the card
 * were exonerated by that ledger — `RouteFader` never mounts on the boot path
 * at all, and `LoadingScreen` unmounts exactly when its own gate says to. What
 * is wrong is what REPLACES it.
 *
 * ## Why the splash, and why it cannot itself flicker
 *
 * The component renders the SAME fallback the gate one line above was
 * already rendering (`ConsoleBootFallback`: the splash, or on an app route
 * after the session read the console's frame, objectstack#35981), so the
 * handoff changes no pixels: the transition now runs
 * underneath an unchanged screen instead of underneath a blank one. That is
 * also why this is not "add a spinner" — a different holding image would
 * introduce a visual change where today there is a blank, and the goal is for
 * the boot to look like one continuous screen until the destination paints.
 *
 * ## Scope
 *
 * Deliberately minimal: `to` + `replace`, the only shape the console's boot
 * redirects use. It is a boot-chrome affordance, not a general `<Navigate>`
 * replacement — a redirect that fires while a view is already on screen should
 * keep that view, not cover it with a splash.
 */

import { useEffect, useLayoutEffect } from 'react';
import { Navigate } from 'react-router-dom';
import { ConsoleBootFallback, RouteMetadataSkeleton } from '../console/ConsoleBootShell.js';
import { skeletonKindForTarget } from '../console/skeletonKindForPath.js';
import { recordLastLandingKind } from '../console/lastLandingKind.js';
import { BOOT_STEP, markBootProgress } from './LoadingScreen.js';

export interface RedirectWithSplashProps {
  /** Where to go — the same value a bare `<Navigate to={…}>` would take. */
  to: string;
  /** Replace the current history entry instead of pushing a new one. */
  replace?: boolean;
  /**
   * Navigation state for the destination, as `<Navigate state>` takes it — so
   * a hop that only re-addresses a visit (`/` → `/home` → the landing app,
   * objectstack#36732) does not drop what the visit carried.
   */
  state?: unknown;
}

export function RedirectWithSplash({ to, replace, state }: RedirectWithSplashProps) {
  // objectstack#39928 — the boot gate has decided where the boot goes: the
  // splash's progress bar fills now, in the commit before the destination
  // draws its frame, never on a timer.
  useLayoutEffect(() => {
    markBootProgress(BOOT_STEP.done);
  }, []);
  return (
    <>
      {/* Order is not load-bearing — `<Navigate>` renders null — but the
          splash is written first so the element that OCCUPIES the screen reads
          first at every call site. objectstack#35981 — the boot gates' own
          fallback, so on an app route after the session read it is the
          console's frame those gates were showing, and the splash elsewhere. */}
      <ConsoleBootFallback />
      <Navigate to={to} replace={replace} state={state} />
    </>
  );
}

/**
 * `RedirectWithRouteSkeleton` — the content-slot sibling of
 * {@link RedirectWithSplash} (objectstack#39926): a redirect that fires inside
 * the console chrome, from a route slot that was drawing a skeleton, keeps a
 * skeleton in the slot across the hand-off.
 *
 * A bare `<Navigate>` renders `null`, so the commit that decides the redirect
 * empties the slot, and it stays empty until the destination renders (at
 * transition priority) and draws its own first frame: the app root's landing
 * showed 40-150 ms of empty content area this way. This draws the slot's
 * skeleton in that commit instead, shaped like the DESTINATION
 * (`skeletonKindForTarget`), which is the shape the destination's own route
 * slot draws while it loads (`skeletonKindForPath` on the same URL), so the
 * slot shows one skeleton from the hold to the content. `to` is relative to
 * the app, as the app root's landing is, or an absolute `/apps/APP/...` path.
 *
 * Not for a redirect above the chrome: those keep the splash or the boot
 * frame ({@link RedirectWithSplash}).
 */
export function RedirectWithRouteSkeleton({
  to,
  replace,
  state,
  recordsLanding = false,
}: RedirectWithSplashProps & {
  /**
   * objectstack#39928 — this redirect is the app root's landing: keep the kind
   * it draws (`recordLastLandingKind`), so the next load's app root draws it
   * from its first frame.
   */
  recordsLanding?: boolean;
}) {
  const kind = skeletonKindForTarget(to);
  useEffect(() => {
    if (recordsLanding) recordLastLandingKind(kind);
  }, [recordsLanding, kind]);
  return (
    <>
      <RouteMetadataSkeleton kind={kind} testId="route-redirect-skeleton" />
      <Navigate to={to} replace={replace} state={state} />
    </>
  );
}
