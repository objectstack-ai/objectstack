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
 * The host mounts the dialog only once a door asks for it, and loads it
 * lazily, so a session that never creates an app pays nothing for it.
 *
 * @module
 */

import * as React from 'react';
import { useInRouterContext, useNavigate } from 'react-router-dom';
import { NewPackageDialogContext } from './newPackageDialogContext.js';
import { useMetadata } from '../providers/MetadataProvider.js';
import { forgetPackageListReads } from '../views/studio-design/packages-io.js';
import { studioPackageOverviewPath } from '../views/studio-design/studioOverviewAddress.js';
import type { BlankAppCreated } from './NewBlankAppDialog.js';

const NewBlankAppDialog = React.lazy(() =>
  import('./NewBlankAppDialog.js').then((m) => ({ default: m.NewBlankAppDialog })),
);

export function NewPackageDialogHost({ children }: { children: React.ReactNode }) {
  // Outside a router (a host or test that renders the shell bare) there is
  // nowhere to open a created app: the doors keep their links.
  if (!useInRouterContext()) return <>{children}</>;
  return <RoutedNewPackageDialogHost>{children}</RoutedNewPackageDialogHost>;
}

function RoutedNewPackageDialogHost({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate();
  const { refresh } = useMetadata();
  const [open, setOpen] = React.useState(false);
  // Mounted on first open and kept, so closing plays the dialog's own exit.
  const [mounted, setMounted] = React.useState(false);
  const openDialog = React.useCallback(() => {
    setMounted(true);
    setOpen(true);
  }, []);
  const onCreated = React.useCallback(
    async ({ packageId, app }: BlankAppCreated) => {
      forgetPackageListReads();
      if (app) {
        // The app list is read again before the app opens, so the menus that
        // list apps carry the new one. A failed read does not keep the app
        // closed: its own route reads it.
        await refresh('app').catch(() => undefined);
        navigate(`/apps/${encodeURIComponent(app)}`);
      } else {
        navigate(studioPackageOverviewPath(packageId));
      }
      setOpen(false);
    },
    [navigate, refresh],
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
