// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The 「⋯」 package menu (objectstack#37139), at the end of 概览 Overview's
 * header (objectstack#37454; ADR-0084, amended 2026-11-26). With the Studio
 * home gone (objectstack#36908), it is the door to the Packages page's
 * development-face actions on the open package that are not buttons of the
 * page itself. Its rows, in their order (objectstack#37958; ADR-0084, amended
 * 2026-11-28):
 *
 *   1. Edit package info — the development face's Edit dialog; greyed on a
 *      read-only package.
 *   2. Duplicate as a new package — the development face's Duplicate form, in
 *      a dialog. The server refuses to duplicate a read-only package
 *      (`DUPLICATE_SOURCE_NOT_A_BASE`) and the development face does not offer
 *      it there, so it is greyed there too.
 *   3. Manage in Setup… — Setup → Packages on this package's row, where it is
 *      enabled, disabled or deleted.
 *
 * Export and Revert to last publish were rows here until objectstack#37958:
 * Export is now a button of the overview's header and the revert stands on its
 * Publish history tab (`StudioPackageOverviewPage`), where both act on the
 * package's customizations when it has them. Adopt loose items retired with
 * its door (objectstack#38150): loose items move by an explicit selection now
 * (`POST /packages/:id/move-in`).
 *
 * Every request, dialog and form is the development face's own, imported from
 * `metadata-admin/packageActions.tsx`; ⛔ never a second copy. What differs is
 * where the answer goes: a toast, as everywhere else in Studio, instead of the
 * sheet's message line. Publishing every draft is not here: 概览's Pending tab
 * and the top bar's Changes and Publish already do it. Disabling, enabling
 * and deleting stay in Setup → Packages (question 1 on the amendment, ruled
 * B), reached by Manage in Setup….
 *
 * The host draws the menu only where there is a current package (never on
 * `~all`) and only for a `manage_metadata` holder
 * (`useCanAuthorMetadata`). Writability the host has not learned yet (still
 * reading, or the read failed) greys nothing: the server's write gate stays the
 * authority, the same courtesy posture as the rest of Studio.
 */

import * as React from 'react';
import { toast } from 'sonner';
import { Copy, MoreHorizontal, Pencil, Settings } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@object-ui/components';
import { t, tFormat } from '../metadata-admin/i18n.js';
import {
  DuplicatePackageForm,
  EditPackageDialog,
} from '../metadata-admin/packageActions.js';
import type { PackageManifestRow } from '../metadata-admin/PackagesPage.js';
import { setupPackagePath } from '../metadata-admin/packageSource.js';
import { duplicatePackage, fetchListedPackageManifests } from './packages-io.js';

/** The menu's items, in their order; each `data-testid` is `studio-package-menu-<item>`. */
export const STUDIO_PACKAGE_MENU_ITEMS = ['edit', 'duplicate', 'manage'] as const;
export type StudioPackageMenuItem = (typeof STUDIO_PACKAGE_MENU_ITEMS)[number];

type Busy = 'edit' | 'duplicate' | null;

const failureText = (e: unknown, locale: string): string =>
  e instanceof Error && e.message ? e.message : t('engine.packages.detail.actionFailed', locale);

export function StudioPackageMenu({
  packageId,
  packageName,
  writable,
  locale,
  onRenamed,
  beforeNavigate,
  navigate,
}: {
  /** The open package. */
  packageId: string;
  /** Its display name, as the top bar shows it; the id while unknown. */
  packageName: string;
  /** The server's verdict; `null` / `undefined` while unknown greys nothing. */
  writable: boolean | null | undefined;
  locale: string;
  /** The package info was saved under this name. */
  onRenamed: (name: string) => void;
  /** The host's unsaved-work veto: return false to stay. */
  beforeNavigate: () => boolean;
  navigate: (path: string) => void;
}): React.ReactElement {
  const [busy, setBusy] = React.useState<Busy>(null);
  const [editRow, setEditRow] = React.useState<{ manifest: PackageManifestRow } | null>(null);
  const [editOpen, setEditOpen] = React.useState(false);
  const [dupOpen, setDupOpen] = React.useState(false);
  const [dupRefusal, setDupRefusal] = React.useState<string | null>(null);

  const readOnly = writable === false;
  const readOnlyReason = t('engine.studio.pkg.readonlyHint', locale);
  const idBase = React.useId();

  // The Edit dialog reads the package's manifest as `/api/v1/packages` lists
  // it, the row the development face's sheet opens it on.
  const openEdit = () =>
    void (async () => {
      setBusy('edit');
      try {
        const listed = (await fetchListedPackageManifests()).get(packageId);
        if (!listed) throw new Error(t('engine.packages.loadFailed', locale));
        setEditRow({ manifest: listed.manifest as PackageManifestRow });
        setEditOpen(true);
      } catch (e) {
        toast.error(failureText(e, locale));
      } finally {
        setBusy(null);
      }
    })();

  const duplicate = async (target: string, name: string) => {
    setBusy('duplicate');
    setDupRefusal(null);
    try {
      await duplicatePackage(packageId, target, name);
      setDupOpen(false);
      toast.success(t('engine.packages.detail.duplicated', locale));
    } catch (e) {
      // The dialog stays open on the names the author typed, the refusal under them.
      setDupRefusal(failureText(e, locale));
    } finally {
      setBusy(null);
    }
  };

  // A greyed item states its reason as a visible second line, named apart from
  // its label and pointed at by `aria-describedby` (`DeclaredActionsBar`'s
  // menu form): the menu primitive makes a disabled item
  // `pointer-events: none` and skips it on arrow keys, so a `title` on it is
  // never shown, by hover or by keyboard (objectstack#39742).
  const item = (
    id: StudioPackageMenuItem,
    icon: React.ReactNode,
    label: string,
    onSelect: () => void,
    disabledReason: string | null = null,
  ) => {
    const labelId = `${idBase}-${id}-label`;
    const reasonId = `${idBase}-${id}-reason`;
    return (
      <DropdownMenuItem
        data-testid={`studio-package-menu-${id}`}
        disabled={busy !== null || disabledReason !== null}
        data-disabled-reason={disabledReason ?? undefined}
        aria-labelledby={disabledReason ? labelId : undefined}
        aria-describedby={disabledReason ? reasonId : undefined}
        onSelect={onSelect}
      >
        {icon}
        {disabledReason ? (
          <span className="flex min-w-0 flex-col">
            <span id={labelId}>{label}</span>
            <span id={reasonId} className="text-xs text-muted-foreground" data-testid={`studio-package-menu-${id}-reason`}>
              {disabledReason}
            </span>
          </span>
        ) : (
          label
        )}
      </DropdownMenuItem>
    );
  };
  const iconClass = 'mr-2 h-3.5 w-3.5';

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            data-testid="studio-package-menu"
            aria-label={t('engine.studio.packageMenu.trigger', locale)}
            title={t('engine.studio.packageMenu.trigger', locale)}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" data-testid="studio-package-menu-content">
          {item(
            'edit',
            <Pencil className={iconClass} aria-hidden="true" />,
            t('engine.studio.packageMenu.editInfo', locale),
            openEdit,
            readOnly ? readOnlyReason : null,
          )}
          {item(
            'duplicate',
            <Copy className={iconClass} aria-hidden="true" />,
            t('engine.studio.packageMenu.duplicate', locale),
            () => {
              setDupRefusal(null);
              setDupOpen(true);
            },
            readOnly ? readOnlyReason : null,
          )}
          <DropdownMenuSeparator />
          {item(
            'manage',
            <Settings className={iconClass} aria-hidden="true" />,
            t('engine.studio.packageMenu.manageInSetup', locale),
            () => {
              if (!beforeNavigate()) return;
              navigate(setupPackagePath(packageId));
            },
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <EditPackageDialog
        pkg={editRow}
        open={editOpen}
        onOpenChange={setEditOpen}
        onSaved={(updated) => {
          toast.success(t('engine.packages.edit.saved', locale));
          const name = updated?.manifest?.name;
          if (typeof name === 'string' && name.trim()) onRenamed(name);
        }}
      />

      <Dialog open={dupOpen} onOpenChange={(open: boolean) => busy !== 'duplicate' && setDupOpen(open)}>
        <DialogContent data-testid="studio-package-menu-duplicate-dialog">
          <DialogHeader>
            <DialogTitle>{tFormat('engine.studio.packageMenu.duplicateTitle', locale, { name: packageName })}</DialogTitle>
            <DialogDescription>{t('engine.studio.packageMenu.duplicateDescription', locale)}</DialogDescription>
          </DialogHeader>
          {dupOpen && (
            <DuplicatePackageForm
              sourceId={packageId}
              displayName={packageName}
              busy={busy !== null}
              duplicating={busy === 'duplicate'}
              onDuplicate={(target, name) => void duplicate(target, name)}
              onCancel={() => setDupOpen(false)}
              locale={locale}
            />
          )}
          {dupRefusal && (
            <p role="alert" data-testid="studio-package-menu-duplicate-refusal" className="text-sm text-destructive">
              {dupRefusal}
            </p>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
