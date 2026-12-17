// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The console's one in-place 「新建软件包」 / New Package dialog, for the doors
 * that create a package from outside Setup → Packages: Home's 「New blank
 * app」 chip, 「Add app」's 「New blank app」 (sidebar app menu, workbench,
 * Home's no-apps state, the marketplace's empty state) and the `/ai` screen.
 *
 * Those doors used to navigate to Setup → Packages (「已安装应用」) with the
 * dialog open (`SETUP_NEW_PACKAGE_PATH`, objectstack#36908), so creating a
 * package from Home first dropped the author on an administration list they
 * had not asked for. The dialog now opens over the page the author is on, and
 * a created package lands in Studio on its Overview — the same place Setup's
 * own New Package lands.
 *
 * The host mounts the dialog only once a door asks for it, and loads it
 * lazily, so a session that never creates a package pays nothing for it.
 *
 * @module
 */

import * as React from 'react';
import { useInRouterContext, useNavigate } from 'react-router-dom';
import { NewPackageDialogContext } from './newPackageDialogContext.js';
import { forgetPackageListReads } from '../views/studio-design/packages-io.js';
import { studioPackageOverviewPath } from '../views/studio-design/studioOverviewAddress.js';

const CreatePackageDialog = React.lazy(() =>
  import('../views/metadata-admin/PackagesPage.js').then((m) => ({ default: m.CreatePackageDialog })),
);

export function NewPackageDialogHost({ children }: { children: React.ReactNode }) {
  // Outside a router (a host or test that renders the shell bare) there is
  // nowhere to land a created package: the doors keep their links.
  if (!useInRouterContext()) return <>{children}</>;
  return <RoutedNewPackageDialogHost>{children}</RoutedNewPackageDialogHost>;
}

function RoutedNewPackageDialogHost({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate();
  const [open, setOpen] = React.useState(false);
  // Mounted on first open and kept, so closing plays the dialog's own exit.
  const [mounted, setMounted] = React.useState(false);
  const openDialog = React.useCallback(() => {
    setMounted(true);
    setOpen(true);
  }, []);
  return (
    <NewPackageDialogContext.Provider value={openDialog}>
      {children}
      {mounted && (
        <React.Suspense fallback={null}>
          <CreatePackageDialog
            open={open}
            onOpenChange={setOpen}
            onCreated={(id) => {
              setOpen(false);
              forgetPackageListReads();
              navigate(studioPackageOverviewPath(id));
            }}
          />
        </React.Suspense>
      )}
    </NewPackageDialogContext.Provider>
  );
}
