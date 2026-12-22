// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42831 (ADR-0146 D2, D3) — the mark on a packaged dashboard or
 * report this deployment customized, and the way back to the shipped one, on
 * the item's own app page and on its cross-package item page
 * (`metadata-admin/ResourceEditPage.tsx`).
 *
 * ## The same mark, the same Restore
 *
 * The chip, its popover and the confirmation are Studio's own
 * (`studio-design/StudioCustomizeControls.tsx`), and Restore is the pair of
 * deletes its item editor sends (`StudioBundleItemEditor`) and a packaged
 * list view's Restore sends (`restoreFactoryView`): the customization's
 * pending draft first, then its row, both at the pair the ensure door
 * answers. This module holds only what those hosts do not share: reading the
 * mark off a served document, and sending Restore from a page that is not an
 * editor.
 *
 * ## What draws the mark
 *
 * The declaration the server serves on the item, never a computation: a
 * customized item is served under its base's `_packageId` with
 * `overrides.package` naming that same base ({@link servedCustomizationOf}).
 */

import * as React from 'react';
import { toast } from 'sonner';
import { extractDraftBody, formatMetadataError, type MetadataClient } from '@object-ui/data-objectstack';
import { emitMetadataRefresh } from '../assistant/assistantBus.js';
import { tFormat, useMetadataLocale } from './metadata-admin/i18n.js';
import { useCustomizeDoorWalled } from './studio-design/customizeOverride.js';
import {
  ensureCustomizationPackage,
  fetchListedPackageManifests,
  listedCustomizationPairOf,
  type ListedPackageManifest,
} from './studio-design/packages-io.js';
import { StudioOverrideChip, StudioRestoreOriginalDialog } from './studio-design/StudioCustomizeControls.js';

/** The packaged item a served document is this deployment's customization of. */
export interface ServedCustomization {
  /** The base package that ships the item. */
  readonly base: string;
  /** The base's version the customization was taken from. */
  readonly basedOn: string;
}

/**
 * The customization `doc` declares of the package it is served from (`base`,
 * its `_packageId` unless the caller read it elsewhere), or `null`. An override served under any other package is not this item's own
 * mark (the rule a packaged list view's mark reads, `objectViewTitleSwitcher`).
 */
export function servedCustomizationOf(
  doc: unknown,
  base: unknown = (doc as { _packageId?: unknown } | null | undefined)?._packageId,
): ServedCustomization | null {
  const overrides = (doc as { overrides?: { package?: unknown; basedOn?: unknown } | null } | null | undefined)?.overrides;
  if (typeof base !== 'string' || !base || overrides?.package !== base) return null;
  return { base, basedOn: typeof overrides.basedOn === 'string' ? overrides.basedOn : '' };
}

/** The package list as listed, or `null` while it is read or when the read failed. */
function useListedPackageManifests(): ReadonlyMap<string, ListedPackageManifest> | null {
  const [listed, setListed] = React.useState<ReadonlyMap<string, ListedPackageManifest> | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    fetchListedPackageManifests().then(
      (manifests) => {
        if (!cancelled) setListed(manifests);
      },
      // Unlisted, a package is called by its id: nothing here depends on its name.
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, []);
  return listed;
}

/**
 * The mark in a page's header row: not on a phone, where no item is designed
 * (the design mode is not offered, and Studio is built for a desktop screen)
 * and the row holds the title and one action; above that it shortens before
 * it pushes the header's actions.
 */
export const PAGE_HEADER_MARK = 'hidden min-w-0 shrink md:inline-flex';

/** The metadata client calls Restore makes. */
export type RestoreClient = Pick<MetadataClient, 'getDraft' | 'reset'>;

/**
 * Bring the shipped item back: the customization's pending draft is deleted,
 * then its row, both naming the customization package the ensure door
 * answers. A delete naming no package is refused (`403 NOT_OVERRIDABLE`,
 * ADR-0146 D11), and the pair's id is never spelled here.
 */
export async function restoreShippedItem(
  client: Pick<RestoreClient, 'reset'>,
  item: { type: string; name: string; member?: string },
  base: string,
): Promise<void> {
  const pair = await ensureCustomizationPackage(base);
  const scope = { packageId: pair.packageId, ...(item.member ? { member: item.member } : {}) };
  await client.reset(item.type, item.name, { state: 'draft', ...scope });
  await client.reset(item.type, item.name, scope);
}

/**
 * The mark, with Restore in its popover. Where the ensure door refuses this
 * caller (`useCustomizeDoorWalled`) the popover states the facts alone, as
 * the list view's Restore is not offered there either.
 */
export function PackagedItemCustomizationMark({
  type,
  name,
  member,
  label,
  customization,
  client,
  unsavedEdit = false,
  disabled = false,
  className,
  onRestored,
}: {
  type: string;
  name: string;
  /** The bundle member on screen (an email template's locale). */
  member?: string;
  /** The item's display label. */
  label: string;
  customization: ServedCustomization;
  client: RestoreClient;
  /** The page holds an edit that is not saved: Restore drops it, and says so. */
  unsavedEdit?: boolean;
  /** A save is on the wire. */
  disabled?: boolean;
  /** How the mark sits in the host's row; {@link PAGE_HEADER_MARK} in a page's header. */
  className?: string;
  /** The shipped item is served again: re-read what the page draws. */
  onRestored?: () => void;
}): React.ReactElement {
  const locale = useMetadataLocale();
  const walled = useCustomizeDoorWalled();
  const listed = useListedPackageManifests();
  const [asking, setAsking] = React.useState<{ hasDraft: boolean } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const { base, basedOn } = customization;
  const baseLabel = listed?.get(base)?.name ?? base;

  // The confirmation says a pending draft goes too, so it is looked for
  // first, at the listed pair: reading never creates one.
  const ask = async () => {
    setBusy(true);
    const pair = listed ? listedCustomizationPairOf(listed, base) : null;
    const draft = pair
      ? await client.getDraft(type, name, { packageId: pair, ...(member ? { member } : {}) }).catch(() => null)
      : null;
    setBusy(false);
    setAsking({ hasDraft: !!extractDraftBody(draft) });
  };

  const restore = async () => {
    setBusy(true);
    try {
      await restoreShippedItem(client, { type, name, member }, base);
      onRestored?.();
      emitMetadataRefresh();
      toast.success(tFormat('engine.studio.customize.restoreDone', locale, { item: label, package: baseLabel }));
    } catch (err) {
      toast.error(formatMetadataError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <StudioOverrideChip
        baseLabel={baseLabel}
        basedOn={basedOn}
        locale={locale}
        onRestore={walled ? undefined : () => void ask()}
        restoreDisabled={busy || disabled}
        className={className}
      />
      <StudioRestoreOriginalDialog
        open={asking !== null}
        onOpenChange={(open) => {
          if (!open) setAsking(null);
        }}
        label={label}
        baseLabel={baseLabel}
        hasDraft={unsavedEdit || !!asking?.hasDraft}
        locale={locale}
        onConfirm={() => void restore()}
      />
    </>
  );
}
