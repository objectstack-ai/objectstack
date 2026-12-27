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
  listedCustomizationPairOf,
  type ListedPackageSummary,
} from './studio-design/packages-io.js';
import { fetchListedPackageSummaries } from './studio-design/packageSummaryRead.js';
import { removeItemTexts } from './itemTextTranslation.js';
import { StudioOverrideChip, StudioRestoreOriginalDialog } from './studio-design/StudioCustomizeControls.js';

/** The packaged item a served document is this deployment's customization of. */
export interface ServedCustomization {
  /** The base package that ships the item. */
  readonly base: string;
  /** The base's version the customization was taken from. */
  readonly basedOn: string;
}

/**
 * The customization `doc` declares of the package it is served from, or
 * `null`. `base` is that package: the document's `_packageId`, unless the
 * caller read it elsewhere. An override served under any other package is not
 * this item's own mark (the rule a packaged list view's mark reads,
 * `objectViewTitleSwitcher`).
 */
export function servedCustomizationOf(
  doc: unknown,
  base: unknown = (doc as { _packageId?: unknown } | null | undefined)?._packageId,
): ServedCustomization | null {
  const overrides = (doc as { overrides?: { package?: unknown; basedOn?: unknown } | null } | null | undefined)?.overrides;
  if (typeof base !== 'string' || !base || overrides?.package !== base) return null;
  return { base, basedOn: typeof overrides.basedOn === 'string' ? overrides.basedOn : '' };
}

/** The listed package `packageId`, or `null` while the list is read, when it failed, or when it lists no such id. */
export function useListedPackage(packageId: string | null): ListedPackageSummary | null {
  const [listed, setListed] = React.useState<ReadonlyMap<string, ListedPackageSummary> | null>(null);
  const wanted = packageId !== null;
  React.useEffect(() => {
    if (!wanted) return;
    let cancelled = false;
    fetchListedPackageSummaries().then(
      (manifests) => {
        if (!cancelled) setListed(manifests);
      },
      // Unlisted, a package is called by its id: nothing here depends on its name.
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [wanted]);
  return packageId === null ? null : (listed?.get(packageId) ?? null);
}

/** What the page can say of a customization's pending draft: it has one, it has none, or neither read said. */
type PendingDraft = 'yes' | 'no' | 'unknown';

/**
 * Whether the customization of `item` has a pending draft, looked for at the
 * listed customization package: reading never creates one. A customized item
 * whose package the list does not name (a read that failed, or a pair listed
 * under another id) is `unknown`, never `no`: Restore deletes the draft it
 * could not see.
 */
async function pendingDraftOf(
  client: Pick<RestoreClient, 'getDraft'>,
  item: { type: string; name: string; member?: string },
  base: string,
): Promise<PendingDraft> {
  try {
    const pair = listedCustomizationPairOf(await fetchListedPackageSummaries(), base);
    if (pair === null) return 'unknown';
    const draft = await client.getDraft(item.type, item.name, {
      packageId: pair,
      ...(item.member ? { member: item.member } : {}),
    });
    return extractDraftBody(draft) ? 'yes' : 'no';
  } catch {
    return 'unknown';
  }
}

/**
 * The mark in a page's header row: not on a phone, where no item is designed
 * (the design mode is not offered, and Studio is built for a desktop screen)
 * and the row holds the title and one action; above that it shortens before
 * it pushes the header's actions.
 */
export const PAGE_HEADER_MARK = 'hidden min-w-0 shrink md:inline-flex';

/** The metadata client calls Restore makes. */
export type RestoreClient = Pick<MetadataClient, 'getDraft' | 'reset' | 'list' | 'listDrafts'>;

/**
 * Bring the shipped item back: the customization's pending draft is deleted,
 * then its row, both naming the customization package the ensure door
 * answers. A delete naming no package is refused (`403 NOT_OVERRIDABLE`,
 * ADR-0146 D11), and the pair's id is never spelled here. The names typed for
 * it in other languages (`itemTextTranslation.ts`, objectstack#43802) go
 * first: with the customization gone, no mark is left to remove them from.
 */
export async function restoreShippedItem(
  client: RestoreClient,
  item: { type: string; name: string; member?: string },
  base: string,
): Promise<void> {
  const pair = await ensureCustomizationPackage(base);
  const scope = { packageId: pair.packageId, ...(item.member ? { member: item.member } : {}) };
  await removeItemTexts(client, item, pair.packageId);
  await client.reset(item.type, item.name, { state: 'draft', ...scope });
  await client.reset(item.type, item.name, scope);
}

/** What {@link usePackagedItemRestore} restores, and what it says of it. */
export interface PackagedItemRestoreInput {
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
  /** What else goes back, where the host shows only a part of the item. */
  detail?: string;
  /** The shipped item is served again: re-read what the page draws. */
  onRestored?: () => void;
}

/**
 * Restore for a host that is not the item's editor: `ask` opens the
 * confirmation (`dialog`), which sends the deletes. `ask` is absent where the
 * ensure door refuses this caller (`useCustomizeDoorWalled`).
 */
export function usePackagedItemRestore({
  type,
  name,
  member,
  label,
  customization,
  client,
  unsavedEdit = false,
  detail,
  onRestored,
}: PackagedItemRestoreInput): { ask?: () => void; busy: boolean; baseLabel: string; dialog: React.ReactElement } {
  const locale = useMetadataLocale();
  const walled = useCustomizeDoorWalled();
  const [asking, setAsking] = React.useState<{ draft: PendingDraft } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const { base } = customization;
  const baseLabel = useListedPackage(base)?.name ?? base;

  // The confirmation says a pending draft goes too, so it is looked for first.
  const ask = async () => {
    setBusy(true);
    const draft = await pendingDraftOf(client, { type, name, member }, base);
    setBusy(false);
    setAsking({ draft });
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

  return {
    ...(walled ? {} : { ask: () => void ask() }),
    busy,
    baseLabel,
    dialog: (
      <StudioRestoreOriginalDialog
        open={asking !== null}
        onOpenChange={(open) => {
          if (!open) setAsking(null);
        }}
        label={label}
        baseLabel={baseLabel}
        hasDraft={unsavedEdit || asking?.draft === 'yes'}
        draftUnknown={asking?.draft === 'unknown'}
        detail={detail}
        locale={locale}
        onConfirm={() => void restore()}
      />
    ),
  };
}

/**
 * The mark, with Restore in its popover. Where the ensure door refuses this
 * caller (`useCustomizeDoorWalled`) the popover states the facts alone, as
 * the list view's Restore is not offered there either.
 */
export function PackagedItemCustomizationMark({
  disabled = false,
  className,
  ...item
}: PackagedItemRestoreInput & {
  /** A save is on the wire. */
  disabled?: boolean;
  /** How the mark sits in the host's row; {@link PAGE_HEADER_MARK} in a page's header. */
  className?: string;
}): React.ReactElement {
  const locale = useMetadataLocale();
  const { ask, busy, baseLabel, dialog } = usePackagedItemRestore(item);
  return (
    <>
      <StudioOverrideChip
        baseLabel={baseLabel}
        basedOn={item.customization.basedOn}
        locale={locale}
        onRestore={ask}
        restoreDisabled={busy || disabled}
        className={className}
      />
      {dialog}
    </>
  );
}
