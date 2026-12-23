// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The app's menu refused at selection under the design mode (objectstack#39459,
 * epic objectstack#39368 invariant 3): what the menu's save would refuse is
 * asked when the menu's editor is drawn, before anything can be staged, not
 * at 「Save」.
 *
 * The menu is the item the sidebar selects while the mode is on, so it is
 * asked each time the mode is entered. The check reads where the menu's save
 * writes (`prepareAppMenuSave`, `designModeMenuSave.ts`): the app's own
 * package when the server lists it writable, a draft of the app pending
 * there refusing; else the base's paired customization package, refused when
 * the customization door is walled for this caller, when the server lists
 * the pair read-only, or when a draft of the app is pending there. A pair not
 * listed yet holds no draft: the save makes it. Refused, the editor draws the
 * menu read-only with the reason and stages nothing; the save's own checks
 * stay, for what changed in between.
 *
 * @module
 */

import * as React from 'react';
import { Lock } from 'lucide-react';
import { cn } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { useMetadataClient } from '../views/metadata-admin/useMetadata.js';
import { unwrapDraftBody } from '../views/runtime-metadata-persistence.js';
import { useCustomizeDoorWalled } from '../views/studio-design/customizeOverride.js';
import { listedCustomizationPairOf, type ListedPackageSummary } from '../views/studio-design/packages-io.js';
import { fetchListedPackageSummaries } from '../views/studio-design/packageSummaryRead.js';
import { designModeItemKey, useDesignModeRefusal, type DesignModeRefusal } from './designMode.js';

/** The sentences a menu refused at selection is said with, in the viewer's language. */
export interface AppMenuSelectionTexts {
  /** The app's package is not one the server lists. */
  readonly notListed: string;
  /** A draft of the app is already pending where the save would write. */
  readonly pendingDraft: string;
  /** The app is installed, and the customization door is walled for this caller. */
  readonly walled: string;
  /** The app is installed, and the server lists its customization package read-only. */
  readonly pairNotWritable: string;
}

/** The reads {@link appMenuSelectionRefusal} makes; the defaults are the console's own. */
export interface AppMenuSelectionDoors {
  readonly listPackages: () => Promise<ReadonlyMap<string, Pick<ListedPackageSummary, 'writable'>>>;
  readonly client: {
    /** The app's pending draft at a package (`MetadataClient.getDraft`); absent, no draft is looked for. */
    readonly getDraft?: (type: string, name: string, options: { packageId?: string }) => Promise<unknown>;
  };
}

/**
 * Why a change to the menu of the app `appName` of the package `packageId`
 * could not be saved, read before anything is staged, or `null` when nothing
 * stands in the way. Reads only, where the menu's save would write.
 */
export async function appMenuSelectionRefusal(
  input: { appName: string; packageId: string; walled: boolean },
  texts: AppMenuSelectionTexts,
  doors: AppMenuSelectionDoors,
): Promise<string | null> {
  const { appName, packageId, walled } = input;
  const pendingAt = async (at: string): Promise<boolean> =>
    doors.client.getDraft ? unwrapDraftBody(await doors.client.getDraft('app', appName, { packageId: at })) !== null : false;
  const manifests = await doors.listPackages();
  const listed = manifests.get(packageId);
  if (!listed) return texts.notListed;
  if (listed.writable) return (await pendingAt(packageId)) ? texts.pendingDraft : null;
  if (walled) return texts.walled;
  const pair = listedCustomizationPairOf(manifests as ReadonlyMap<string, ListedPackageSummary>, packageId);
  if (!pair) return null;
  if (!manifests.get(pair)?.writable) return texts.pairNotWritable;
  return (await pendingAt(pair)) ? texts.pendingDraft : null;
}

/**
 * {@link appMenuSelectionRefusal} for the app whose menu the mode's editor
 * draws, asked while the mode is on (`useDesignModeRefusal`), with the
 * console's doors and the viewer's sentences.
 */
export function useAppMenuRefusal(app: { readonly name: string; readonly _packageId?: unknown }): DesignModeRefusal {
  const { t } = useObjectTranslation();
  const client = useMetadataClient();
  const walled = useCustomizeDoorWalled();
  const appName = app.name;
  const packageId = typeof app._packageId === 'string' ? app._packageId : '';
  const check = React.useCallback(
    () =>
      appMenuSelectionRefusal(
        { appName, packageId, walled },
        {
          notListed: t('designMode.menu.refusedNotListed', {
            defaultValue: "This app's package is not listed, so its menu cannot be changed here.",
          }),
          pendingDraft: t('designMode.menu.refusedPendingDraft', {
            defaultValue: 'This app has unpublished changes in App Studio. Publish or discard them there to change its menu here.',
          }),
          walled: t('designMode.menu.refusedWalled', {
            defaultValue: 'This app is installed and you may not customize its package, so its menu cannot be changed here.',
          }),
          pairNotWritable: t('designMode.menu.refusedNotWritable', {
            defaultValue: "This app's customization package cannot be written, so its menu cannot be changed here.",
          }),
        },
        { listPackages: fetchListedPackageSummaries, client: client as unknown as AppMenuSelectionDoors['client'] },
      ),
    [appName, packageId, walled, t, client],
  );
  // Asked again when the app or what the answer depends on changes.
  return useDesignModeRefusal(appName ? `${designModeItemKey('app', appName)}@menu@${packageId}@${walled}` : null, check);
}

/** Why the menu cannot be changed here, drawn where the editor's hint is while it is refused. */
export function DesignModeMenuRefused({ reason, className }: { reason: string; className?: string }) {
  return (
    <p
      role="status"
      className={cn('flex gap-2 px-2 pb-1 text-xs text-sidebar-foreground/70', className)}
      data-testid="design-menu-refused"
    >
      <Lock className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{reason}</span>
    </p>
  );
}
