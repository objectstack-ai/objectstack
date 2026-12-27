// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The 「⋯」 package menu (objectstack#37139), at the end of 概览 Overview's
 * header (objectstack#37454; ADR-0084, amended 2026-11-26). With the Studio
 * home gone (objectstack#36908), it is the door to the whole-package actions
 * on the open package that are not buttons of the page itself. Its rows, in
 * their order (objectstack#37958; ADR-0084, amended 2026-11-28; and
 * objectstack#41133, amended 2026-12-13, which restores the rows the epic's
 * decision 9 lists):
 *
 *   1. Edit package info — the Edit dialog; greyed on a read-only package.
 *   2. Duplicate as a new package — the Duplicate form, in a dialog, which
 *      then says what the duplicate did and opens the copy
 *      (`DuplicatePackageOutcome`, objectstack#43598). The server refuses to duplicate a read-only package
 *      (`DUPLICATE_SOURCE_NOT_A_BASE`), so it is greyed there too.
 *      objectstack#40333 — both are greyed too on a package the platform keeps
 *      fixed (`isPlatformFixedPackage`, the organization customization
 *      package 「组织定制」): its manifest-edit and duplicate doors answer the
 *      uninstall door's verdict, `uninstallable`, and refuse it. The menu then
 *      opens on the 平台固定 mark, which says why.
 *   3. Disable, or Enable — one row. Disable is drawn on an enabled package
 *      the disable door accepts (the served `disableable`), behind the
 *      confirmation Setup → Packages shows; Enable on a disabled package,
 *      and it runs at once.
 *   4. Delete package — drawn only on a package the server calls
 *      `uninstallable` (objectstack#40333), one authored in this environment,
 *      behind the confirmation Setup → Packages shows.
 *   5. Manage in Setup… — Setup → Packages on this package's row: the list of
 *      all packages, and where one is installed, imported, upgraded or
 *      uninstalled.
 *
 * Rows 3 and 4 are drawn from the package's own served verdicts, read from
 * its detail door (`readPackageLifecycle`), and by the rule Setup's detail
 * sheet asks (`packageLifecycleOffers`): no verdict, no row. An installed or
 * marketplace package therefore draws no Delete, and Disable only where it is
 * `disableable`; uninstalling one stays Setup's.
 *
 * Export and Revert to last publish were rows here until objectstack#37958:
 * Export is now a button of the overview's header and the revert stands on its
 * Publish history tab (`StudioPackageOverviewPage`), where both act on the
 * package's customizations when it has them. Adopt loose items retired with
 * its door (objectstack#38150): loose items move by an explicit selection now
 * (`POST /packages/:id/move-in`).
 *
 * Every request, dialog and form is `metadata-admin/packageActions.tsx`'s,
 * the ones Setup → Packages' detail sheet runs; ⛔ never a second copy. What
 * differs is where the answer goes: a toast, as everywhere else in Studio,
 * instead of the sheet's message line. Publishing every draft is not here:
 * 概览's Pending tab already does it.
 *
 * What Studio does around a lifecycle action on the package that is open
 * (ADR-0084, amended 2026-12-13, question 1 re-ruled):
 *
 *   - before a disable, the confirmation also says how many unpublished
 *     drafts the package has (the Delete confirmation always has);
 *   - after a disable or an enable it stays on 概览, which re-reads its row
 *     (the 使用中 / 已停用 chip) on the `objectui:packages-changed`
 *     announcement this menu makes, and the row turns to Enable or Disable.
 *     The server serves nothing of a disabled package, so the metadata-refresh
 *     pulse follows (objectstack#43593): the left menu's counts and types, the
 *     package's app and the pending count are read again with it;
 *   - after a delete it leaves for Studio's entry (`/studio`), which opens
 *     the package the person was last in that is still listed, else the list
 *     of packages.
 *
 * The host draws the menu only where there is a current package (never on
 * `~all`) and only for a `manage_metadata` holder
 * (`useCanAuthorMetadata`); rows 3 and 4 ask that capability themselves too,
 * through the shared rule, and ask it of the set Studio's entry gate read
 * (`useHoldsManageMetadata`), which answers inside the console where the
 * session's provider is not mounted around Studio. Writability the host has not learned yet (still
 * reading, or the read failed) greys nothing on rows 1 and 2: the server's
 * write gate stays the authority, the same courtesy posture as the rest of
 * Studio.
 */

import * as React from 'react';
import type { DuplicatePackageResponse } from '@objectstack/spec/api';
import { toast } from 'sonner';
import { Copy, MoreHorizontal, Pencil, Power, PowerOff, Settings, Trash2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@object-ui/components';
import { errorCodeIs } from '@object-ui/types';
import { emitMetadataRefresh } from '../../assistant/assistantBus.js';
import { AUTHORING_CAPABILITY, useCanAuthorMetadata } from '../../hooks/useCanAuthorMetadata.js';
import { t, tFormat } from '../metadata-admin/i18n.js';
import {
  DeletePackageDialog,
  DISABLE_RESTRICTED_BY_VALIDATION_RULE,
  DisablePackageDialog,
  DuplicatePackageForm,
  EditPackageDialog,
  deletePackage,
  packageNoticesToast,
  isPlatformFixedPackage,
  packageLifecycleOffers,
  readPackageLifecycle,
  setPackageEnabled,
  type PackageDeleteMode,
  type PackageLifecycleFacts,
} from '../metadata-admin/packageActions.js';
import type { PackageManifestRow } from '../metadata-admin/PackagesPage.js';
import { setupPackagePath } from '../metadata-admin/packageSource.js';
import { DuplicatePackageOutcome } from './DuplicatePackageOutcome.js';
import { duplicatePackage, fetchListedPackageManifests } from './packages-io.js';
import { STUDIO_ROOT_PATH } from './studioAddress.js';
import { studioPackageOverviewPath } from './studioOverviewAddress.js';
import { useStudioEntryPermissions } from './studioEntryPermissions.js';

/**
 * The menu's items, in their order; each `data-testid` is
 * `studio-package-menu-<item>`. `disable` and `enable` are one row, drawn as
 * the one the package's state allows; `disable`, `enable` and `delete` are
 * drawn only where the package's served verdicts offer them.
 */
export const STUDIO_PACKAGE_MENU_ITEMS = ['edit', 'duplicate', 'disable', 'enable', 'delete', 'manage'] as const;
export type StudioPackageMenuItem = (typeof STUDIO_PACKAGE_MENU_ITEMS)[number];

type Busy = 'edit' | 'duplicate' | 'toggle' | 'delete' | null;

/** The announcement a changed package list makes; 概览 and the switcher re-read on it. */
const PACKAGES_CHANGED_EVENT = 'objectui:packages-changed';

/**
 * Whether this caller holds `manage_metadata`, asked the way that has an
 * answer inside Studio. The console draws `/studio/*` outside the session's
 * permission provider, so `useCanAuthorMetadata` has nothing to read there
 * and fails open; the set Studio's entry gate read
 * (`useStudioEntryPermissions`) is a loaded answer in that place, and a set
 * that does not list the capability withholds the rows. Where no entry gate
 * provides a set (a host that mounts the menu on its own), the session's
 * answer stands alone.
 */
function useHoldsManageMetadata(): boolean {
  const entrySet = useStudioEntryPermissions();
  const session = useCanAuthorMetadata();
  return session && (entrySet === undefined || entrySet.includes(AUTHORING_CAPABILITY));
}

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
  const [dupDone, setDupDone] = React.useState<{ answer: DuplicatePackageResponse; name: string } | null>(null);
  const [disableOpen, setDisableOpen] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);

  // objectstack#41133 — Disable, Enable and Delete are drawn from the open
  // package's own served verdicts, read from its detail door on arrival and
  // again after each of them answers. `null` until the read answers, and when
  // it fails: an answer the server did not give offers no row.
  const canManage = useHoldsManageMetadata();
  const [lifecycle, setLifecycle] = React.useState<{ packageId: string; facts: PackageLifecycleFacts } | null>(null);
  const [lifecycleRead, setLifecycleRead] = React.useState(0);
  React.useEffect(() => {
    let cancelled = false;
    readPackageLifecycle(packageId).then(
      (facts) => {
        if (!cancelled) setLifecycle({ packageId, facts });
      },
      () => {
        if (!cancelled) setLifecycle(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [packageId, lifecycleRead]);
  // Another package's verdicts are never drawn as this one's.
  const facts = lifecycle?.packageId === packageId ? lifecycle.facts : null;
  const offers = packageLifecycleOffers(facts, canManage);

  const readOnly = writable === false;
  // objectstack#40333 — writable, but kept by the platform: Edit and
  // Duplicate are refused by their doors, and the mark says why.
  const platformFixed = isPlatformFixedPackage(facts);
  const readOnlyReason = readOnly
    ? t('engine.studio.pkg.readonlyHint', locale)
    : platformFixed
      ? t('engine.packages.platformFixedHint', locale)
      : null;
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
      setDupDone({ answer: await duplicatePackage(packageId, target, name), name });
      // The switcher lists the copy.
      window.dispatchEvent(new CustomEvent(PACKAGES_CHANGED_EVENT));
    } catch (e) {
      // The dialog stays open on the names the author typed, the refusal under them.
      // objectstack#44947 — a taken copy ID (`409`, or `422 NAMESPACE_CONFLICT`
      // for a namespace another package holds) is said in the reader's
      // language; every other refusal carries the server's reason.
      const taken = (e as { status?: unknown } | null)?.status === 409 || errorCodeIs(e, 'NAMESPACE_CONFLICT');
      setDupRefusal(taken ? t('engine.studio.landing.dupIdTaken', locale) : failureText(e, locale));
    } finally {
      setBusy(null);
    }
  };

  /**
   * The package went in or out of service: this menu's verdicts are read
   * again, and the page hears of it. objectstack#43593 — the package list
   * first (its held reads are dropped on that event), then the
   * metadata-refresh pulse, for what the server serves of the package. Without
   * the pulse, what was read while the package was disabled stayed after Enable.
   */
  const announceChanged = () => {
    setLifecycleRead((n) => n + 1);
    window.dispatchEvent(new CustomEvent(PACKAGES_CHANGED_EVENT));
    emitMetadataRefresh();
  };

  // Disable (after its confirmation) and Enable (at once): Studio stays on
  // 概览, which then shows the package's new state.
  const toggle = async (enable: boolean) => {
    setBusy('toggle');
    try {
      await setPackageEnabled(packageId, enable);
      toast.success(t(enable ? 'engine.packages.detail.enabled' : 'engine.packages.detail.disabled', locale));
      announceChanged();
    } catch (e) {
      // objectstack#31003 — the disable door's refusal while a validation rule
      // reads a field the package adds names every such rule and the remedy:
      // shown whole, under the heading the sheet draws over it.
      if (errorCodeIs(e, DISABLE_RESTRICTED_BY_VALIDATION_RULE)) {
        toast.error(t('engine.packages.detail.disableRestricted', locale), {
          description: failureText(e, locale),
          classNames: { description: 'whitespace-pre-line' },
        });
      } else {
        toast.error(failureText(e, locale));
      }
    } finally {
      setBusy(null);
    }
  };

  // Delete, once its confirmation is armed and answered: the package is gone,
  // so Studio leaves for its entry (`StudioEntryRedirect`), which opens the
  // package the person was last in that is still listed. When there is none
  // it goes where `studioEntryFallbackPath` says: Setup → Packages for a
  // holder of `setup.access` and `manage_platform_settings`, else the Loose
  // list of flows; Studio has no page that lists packages. Nothing of the
  // deleted package is left to keep, so the host's unsaved-work veto is not
  // asked.
  const remove = async (mode: PackageDeleteMode) => {
    setBusy('delete');
    try {
      const notices = await deletePackage(packageId, mode);
      setDeleteOpen(false);
      toast.success(tFormat('engine.studio.packageMenu.deleted', locale, { name: packageName }), ...packageNoticesToast(notices));
      window.dispatchEvent(new CustomEvent(PACKAGES_CHANGED_EVENT));
      navigate(STUDIO_ROOT_PATH);
    } catch (e) {
      setDeleteOpen(false);
      toast.error(e instanceof Error && e.message ? e.message : t('engine.packages.detail.deleteFailed', locale));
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
    className?: string,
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
        className={className}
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
  const iconClass = 'me-2 h-3.5 w-3.5';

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
          {platformFixed && (
            <DropdownMenuLabel className="text-xs font-medium" data-testid="studio-package-menu-platform-fixed">
              {t('engine.packages.platformFixed', locale)}
            </DropdownMenuLabel>
          )}
          {item(
            'edit',
            <Pencil className={iconClass} aria-hidden="true" />,
            t('engine.studio.packageMenu.editInfo', locale),
            openEdit,
            readOnlyReason,
          )}
          {item(
            'duplicate',
            <Copy className={iconClass} aria-hidden="true" />,
            t('engine.studio.packageMenu.duplicate', locale),
            () => {
              setDupRefusal(null);
              setDupDone(null);
              setDupOpen(true);
            },
            readOnlyReason,
          )}
          {(offers.disable || offers.enable || offers.delete) && <DropdownMenuSeparator />}
          {offers.disable &&
            item('disable', <PowerOff className={iconClass} aria-hidden="true" />, t('engine.packages.detail.disable', locale), () =>
              setDisableOpen(true),
            )}
          {offers.enable &&
            item('enable', <Power className={iconClass} aria-hidden="true" />, t('engine.packages.detail.enable', locale), () =>
              void toggle(true),
            )}
          {offers.delete &&
            item(
              'delete',
              <Trash2 className={iconClass} aria-hidden="true" />,
              t('engine.packages.detail.deletePackage', locale),
              () => setDeleteOpen(true),
              null,
              'text-destructive focus:text-destructive',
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
          {dupOpen && dupDone && (
            <DuplicatePackageOutcome
              answer={dupDone.answer}
              name={dupDone.name}
              onOpen={() => {
                if (!beforeNavigate()) return;
                setDupOpen(false);
                navigate(studioPackageOverviewPath(dupDone.answer.targetPackageId));
              }}
              onClose={() => setDupOpen(false)}
              locale={locale}
            />
          )}
          {dupOpen && !dupDone && (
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

      {/* objectstack#41133 — the confirmations Setup → Packages' detail sheet
          shows, from the one place both import them. The disable's also says
          the package's unpublished drafts here (`statesDrafts`). */}
      <DisablePackageDialog
        packageId={packageId}
        displayName={packageName}
        open={disableOpen}
        onOpenChange={setDisableOpen}
        onConfirm={() => void toggle(false)}
        statesDrafts
      />
      <DeletePackageDialog
        packageId={packageId}
        displayName={packageName}
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        deleting={busy === 'delete'}
        onDelete={(mode) => void remove(mode)}
      />
    </>
  );
}
