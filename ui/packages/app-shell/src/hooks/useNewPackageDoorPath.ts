// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Where a console door that creates a package leads: Setup → Packages with New
 * Package open for a holder of `setup.access` + `manage_platform_settings`, and
 * Studio's "All metadata" area for an author who may enter Studio but not open
 * that Setup page (objectstack#36908). The doors are Home's no-agent chip, the
 * `/ai` screen's 「New blank app」 and 「Add app」's 「New blank app」; they sit
 * outside Studio's entry gate, so they read the session's own capability
 * answer. See `newPackageDoorPath`.
 *
 * For the holder, {@link useNewPackageDoor} also answers `open`: the door
 * opens the New Package dialog over the page the author is on
 * (`NewPackageDialogHost`) rather than navigating to Setup → Packages first.
 * The path stays the door's link, so a new-tab click and a host without the
 * dialog host still reach the dialog there.
 *
 * @module
 */

import { usePermissions } from '@object-ui/permissions';
import { newPackageDoorPath, SETUP_PACKAGES_CAPABILITIES } from '../views/studio-design/studioEntryPermissions.js';
import { useOpenNewPackageDialog, type OpenNewPackageDialog } from './newPackageDialogContext.js';

export function useNewPackageDoorPath(): string {
  const { hasCapabilities } = usePermissions();
  return newPackageDoorPath(hasCapabilities([...SETUP_PACKAGES_CAPABILITIES]));
}

/** A new-package door: its link, and the in-place opener when there is one. */
export interface NewPackageDoor {
  to: string;
  open?: OpenNewPackageDialog;
}

export function useNewPackageDoor(): NewPackageDoor {
  const { hasCapabilities } = usePermissions();
  const holds = hasCapabilities([...SETUP_PACKAGES_CAPABILITIES]);
  const openDialog = useOpenNewPackageDialog();
  const to = newPackageDoorPath(holds);
  return holds && openDialog ? { to, open: openDialog } : { to };
}
