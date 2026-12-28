// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The console's one in-place create dialog for the doors labelled
 * 「新建空白应用」 / "New blank app" outside Setup and Studio: Home's chip,
 * 「Add app」's entry (sidebar app menu, workbench, Home's no-apps state, the
 * marketplace's empty state) and the `/ai` screen.
 *
 * Ruling record 7902262538 (option A): those doors open the name-only
 * {@link NewBlankAppDialog} for everyone they are offered to: a name, Create,
 * and the new app opens. They used to open the full New Package form here and
 * land on Studio's package Overview, a developer surface; that form stays in
 * Setup · Installed Apps and Studio's package doors, which mount it themselves.
 *
 * A package whose app was refused lands on its Studio Overview, where an app
 * can be created again.
 *
 * THE WAIT (objectstack#44777). The dialog stays on screen, busy, until the new
 * app's route has drawn. The publish makes every mounted `MetadataProvider`
 * read the app list again, and until that answer names the new app its route
 * draws the chrome's empty frame (`ConsoleBootShell`): grey blocks only, close
 * to black in the dark theme, for as long as the server takes. This host sits
 * above every `MetadataProvider` (`ConsoleShell`), so it cannot wait for the
 * read itself; it waits for the frame to leave (`bootShellOnScreen.ts`), which
 * covers every other read the frame waits on too.
 *
 * It ends as soon as the person leaves the new app's route, by Back or a link:
 * the dialog would otherwise stay over another page with nothing to wait for.
 * The new app's route is known by its two addresses, not by the location key:
 * the console moves it from the app's name onto its package id by itself, and
 * Back restores the very key the wait started from.
 *
 * The host mounts the dialog only once a door asks for it, and loads it
 * lazily, so a session that never creates an app pays nothing for it.
 *
 * @module
 */

import * as React from 'react';
import { matchPath, useInRouterContext, useLocation, useNavigate } from 'react-router-dom';
import { isBootShellOnScreen, useBootShellOnScreen } from '../console/bootShellOnScreen.js';
import { NewPackageDialogContext } from './newPackageDialogContext.js';
import { forgetPackageListReads } from '../views/studio-design/packages-io.js';
import { studioPackageOverviewPath } from '../views/studio-design/studioOverviewAddress.js';
import type { BlankAppCreated } from './NewBlankAppDialog.js';

const NewBlankAppDialog = React.lazy(() =>
  import('./NewBlankAppDialog.js').then((m) => ({ default: m.NewBlankAppDialog })),
);

/** A created app on its way to the screen. */
interface OpeningApp {
  /** The key of the location the person pressed Create on. */
  from: string;
  /** The `/apps/SEGMENT` addresses of the app: its name, and its package id. */
  segments: readonly string[];
  /** Whether its route has been the current one. */
  arrived: boolean;
  /** Called once: its route has drawn, or the person has left it. */
  opened: () => void;
}

export function NewPackageDialogHost({ children }: { children: React.ReactNode }) {
  // Outside a router (a host or test that renders the shell bare) there is
  // nowhere to open a created app: the doors keep their links.
  if (!useInRouterContext()) return <>{children}</>;
  return <RoutedNewPackageDialogHost>{children}</RoutedNewPackageDialogHost>;
}

function RoutedNewPackageDialogHost({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate();
  const { key: locationKey, pathname } = useLocation();
  const bootShellOnScreen = useBootShellOnScreen();
  const [open, setOpen] = React.useState(false);
  // Mounted on first open and kept, so closing plays the dialog's own exit.
  const [mounted, setMounted] = React.useState(false);
  const openDialog = React.useCallback(() => {
    setMounted(true);
    setOpen(true);
  }, []);
  // `null` when no app is on its way.
  const openingRef = React.useRef<OpeningApp | null>(null);
  const endWait = React.useCallback(() => {
    const opening = openingRef.current;
    openingRef.current = null;
    opening?.opened();
  }, []);
  const locationKeyRef = React.useRef(locationKey);
  React.useEffect(() => {
    locationKeyRef.current = locationKey;
    const opening = openingRef.current;
    if (!opening) return;
    const segment = matchPath('/apps/:segment/*', pathname)?.params.segment;
    if (segment !== undefined && opening.segments.includes(segment)) {
      opening.arrived = true;
      if (isBootShellOnScreen()) return;
    } else if (!opening.arrived && opening.from === locationKey) {
      return; // The navigation has not committed yet.
    }
    endWait();
  }, [locationKey, pathname, bootShellOnScreen, endWait]);
  // The router commits a navigation in a transition, so while the route's code
  // loads the location is still the old one. Back in that time restores the
  // location that never left: no render says so, only the browser does.
  React.useEffect(() => {
    const onPopState = () => {
      if (openingRef.current && !openingRef.current.arrived) endWait();
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [endWait]);
  const onCreated = React.useCallback(
    async ({ packageId, app }: BlankAppCreated) => {
      forgetPackageListReads();
      if (app) {
        const opened = new Promise<void>((resolve) => {
          openingRef.current = {
            from: locationKeyRef.current,
            segments: [app, packageId],
            arrived: false,
            opened: resolve,
          };
        });
        navigate(`/apps/${encodeURIComponent(app)}`);
        await opened;
      } else {
        navigate(studioPackageOverviewPath(packageId));
      }
      setOpen(false);
    },
    [navigate],
  );
  return (
    <NewPackageDialogContext.Provider value={openDialog}>
      {children}
      {mounted && (
        <React.Suspense fallback={null}>
          <NewBlankAppDialog open={open} onOpenChange={setOpen} onCreated={onCreated} />
        </React.Suspense>
      )}
    </NewPackageDialogContext.Provider>
  );
}
