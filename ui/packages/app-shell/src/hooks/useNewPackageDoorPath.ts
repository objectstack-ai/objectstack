// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The doors labelled 「新建空白应用」 / "New blank app" outside Setup and
 * Studio: Home's no-agent chip, the `/ai` screen and 「Add app」's entry.
 *
 * Ruling record 7902262538 (option A): wherever the console's in-place host
 * (`NewPackageDialogHost`) is mounted, {@link useNewPackageDoor} answers
 * `open` for EVERY viewer the door is offered to, with no split on any
 * permission: the door opens the name-only dialog (`NewBlankAppDialog`), and
 * the server still refuses a create the account may not make.
 *
 * The path stays the door's link, for a modified click (new tab) and a host
 * without the dialog host: Setup → Packages with New Package open for a
 * holder of `setup.access` + `manage_platform_settings`, and Studio's "All
 * metadata" area for an author who may not open that Setup page
 * (objectstack#36908). See `newPackageDoorPath`.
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

/** A 「New blank app」 door: its link, and the in-place opener when there is one. */
export interface NewPackageDoor {
  to: string;
  open?: OpenNewPackageDialog;
}

export function useNewPackageDoor(): NewPackageDoor {
  const to = useNewPackageDoorPath();
  const openDialog = useOpenNewPackageDialog();
  return openDialog ? { to, open: openDialog } : { to };
}
