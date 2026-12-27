// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An object's header buttons under the design mode (objectstack#36366): what
 * is refused before anything is staged, and the header buttons' own form of
 * the object's one write.
 *
 * The write itself is the object's (`designModeObjectSave.ts`,
 * objectstack#39376): the header buttons are one part of the one change the
 * mode stages for an object, written with its tabs, field groups and
 * highlight fields as one document and published once. It writes the
 * object's `actionLayout` where Studio's object editing would (ADR-0146 D10):
 * the object's own package when the server lists it writable, else the
 * base's paired customization package through the one writer of an installed
 * object's arrangement (`saveObjectExtensionArrangement`). Only the arms the
 * administrator changed are written, each whole (`{ pinned, more }`), and
 * every name of both parts is checked against the object as served first.
 * {@link saveObjectPins} is that write for the header buttons alone.
 *
 * What the save would refuse for the object as a whole is asked first, when
 * its header's control is drawn under the mode (objectstack#39369,
 * {@link objectPinsSelectionRefusal}): a package the server does not list, a
 * draft already pending where the save would write, a customization door
 * walled for the caller, a pair the server lists read-only. The control then
 * says why and stages nothing; the save's own checks stay, for what changed
 * in between.
 *
 * @module
 */

import * as React from 'react';
import { useObjectTranslation } from '@object-ui/i18n';
import { emitMetadataRefresh } from '../assistant/assistantBus.js';
import { useMetadataClient } from '../views/metadata-admin/useMetadata.js';
import { unwrapDraftBody } from '../views/runtime-metadata-persistence.js';
import { OBJECT_EXTENSION_TYPE, useCustomizeDoorWalled } from '../views/studio-design/customizeOverride.js';
import { useDesignModeRefusal, type DesignModeRefusal } from './designMode.js';
import { type AuthoredLayers } from '../views/metadata-admin/authoredObjectBuffer.js';
import {
  ensureCustomizationPackage,
  listedCustomizationPairOf,
  type EnsuredCustomizationPackage,
  type ListedPackageSummary,
} from '../views/studio-design/packages-io.js';
import { fetchListedPackageSummaries } from '../views/studio-design/packageSummaryRead.js';
import type { ObjectPins } from './designModeHeaderPinsModel.js';
import { objectChangeKey } from './designModeObjectChange.js';
import { saveObjectChange } from './designModeObjectSave.js';

/** The doors the save goes through; the defaults are the console's own. */
export interface ObjectPinsSaveDoors {
  readonly listPackages: () => Promise<ReadonlyMap<string, ListedPackageSummary>>;
  readonly ensureCustomization: (basePackageId: string) => Promise<EnsuredCustomizationPackage>;
  readonly client: {
    layered: (type: string, name: string, options: { packageId?: string }) => Promise<unknown>;
    get: (type: string, name: string, options?: Record<string, unknown>) => Promise<unknown>;
    save: (type: string, name: string, body: unknown, options: Record<string, unknown>) => Promise<unknown>;
    publish: (type: string, name: string, options: { packageId?: string; draftVersion?: string; ifMatch?: string; ifNoneMatch?: '*' }) => Promise<unknown>;
    reset: (type: string, name: string, options: Record<string, unknown>) => Promise<unknown>;
  };
}

/** The sentences a refused save is said with, in the viewer's language. */
export interface ObjectPinsSaveTexts {
  /** The object's package is not one the server lists. */
  readonly notListed: string;
  /** A draft of the object (or of its extension) is already pending. */
  readonly pendingDraft: string;
  /** The customization package the server answered for an installed object is not writable. */
  readonly pairNotWritable: string;
  /** `name` is no action of the object. */
  readonly unknown: (name: string) => string;
  /** `name` is an action of the object not placed in that arm's scope. */
  readonly notPlaced: (name: string) => string;
}

/**
 * Save `pins` as the action layout of the object `objectName` of the package
 * `packageId`, and publish them: the header buttons alone, written by the
 * object's one write (`saveObjectChange`, objectstack#39376), which the design
 * mode's 「Save」 calls with every part staged for the object.
 */
export async function saveObjectPins(
  input: { objectName: string; packageId: string; served: unknown; pins: ObjectPins },
  texts: ObjectPinsSaveTexts,
  doors: ObjectPinsSaveDoors,
): Promise<void> {
  const { objectName, packageId, served, pins } = input;
  await saveObjectChange(
    { objectName, packageId, pins: { pins, served } },
    {
      ...texts,
      // Only the header buttons are written: no highlight field is.
      highlightsInstalled: texts.pairNotWritable,
    },
    { ...doors, refreshed: emitMetadataRefresh },
  );
}

/** The console's doors, around `client` (`useMetadataClient()`). */
export function consoleObjectPinsDoors(client: ObjectPinsSaveDoors['client']): ObjectPinsSaveDoors {
  return { listPackages: fetchListedPackageSummaries, ensureCustomization: ensureCustomizationPackage, client };
}

/** The sentences an object refused at selection is said with, in the viewer's language. */
export interface ObjectPinsSelectionTexts {
  /** The object's package is not one the server lists. */
  readonly notListed: string;
  /** A draft is already pending where the save would write (the object, or its extension in the pair). */
  readonly pendingDraft: string;
  /** The object is installed, and the customization door is walled for this caller. */
  readonly walled: string;
  /** The object is installed, and the server lists its customization package read-only. */
  readonly pairNotWritable: string;
}

/** The reads {@link objectPinsSelectionRefusal} makes; the defaults are the console's own. */
export interface ObjectPinsSelectionDoors {
  readonly listPackages: ObjectPinsSaveDoors['listPackages'];
  readonly client: Pick<ObjectPinsSaveDoors['client'], 'layered'> & {
    readonly getDraft?: (type: string, name: string, options: { packageId?: string }) => Promise<unknown>;
  };
}

/**
 * Why a change to the header buttons of the object `objectName` of the
 * package `packageId` could not be saved, read before anything is staged, or
 * `null` when nothing stands in the way. Reads only, where
 * {@link saveObjectPins} would write: the object's own package when the
 * server lists it writable (a draft of the object pending there refuses),
 * else the base's paired customization package (`walled`: the ensure door
 * refuses this caller; a pair listed read-only refuses; a draft of the
 * object's extension pending there refuses). A pair not listed yet holds no
 * draft: the save makes it.
 */
export async function objectPinsSelectionRefusal(
  input: { objectName: string; packageId: string; walled: boolean },
  texts: ObjectPinsSelectionTexts,
  doors: ObjectPinsSelectionDoors,
): Promise<string | null> {
  const { objectName, packageId, walled } = input;
  const manifests = await doors.listPackages();
  const listed = manifests.get(packageId);
  if (!listed) return texts.notListed;
  if (listed.writable) {
    const layers = (await doors.client.layered('object', objectName, { packageId })) as AuthoredLayers | null;
    return layers && 'draft' in layers && layers.draft ? texts.pendingDraft : null;
  }
  if (walled) return texts.walled;
  const pair = listedCustomizationPairOf(manifests, packageId);
  if (!pair) return null;
  if (!manifests.get(pair)?.writable) return texts.pairNotWritable;
  if (doors.client.getDraft) {
    const draft = await doors.client.getDraft(OBJECT_EXTENSION_TYPE, objectName, { packageId: pair });
    if (unwrapDraftBody(draft)) return texts.pendingDraft;
  }
  return null;
}

/**
 * {@link objectPinsSelectionRefusal} for the object a page header draws,
 * asked while the design mode is on (`useDesignModeRefusal`), with the
 * console's doors and the viewer's sentences.
 */
export function useObjectPinsRefusal(objectDef: { readonly name?: unknown; readonly _packageId?: unknown }): DesignModeRefusal {
  const { t } = useObjectTranslation();
  const client = useMetadataClient();
  const walled = useCustomizeDoorWalled();
  const objectName = typeof objectDef.name === 'string' ? objectDef.name : '';
  const packageId = typeof objectDef._packageId === 'string' ? objectDef._packageId : '';
  const check = React.useCallback(
    () =>
      objectPinsSelectionRefusal(
        { objectName, packageId, walled },
        {
          notListed: t('designMode.pins.refusedNotListed', {
            defaultValue: "This object's package is not listed, so its header buttons cannot be changed here.",
          }),
          pendingDraft: t('designMode.pins.refusedPendingDraft', {
            defaultValue:
              'This object has unpublished changes in App Studio. Publish or discard them there to change its header buttons here.',
          }),
          walled: t('designMode.pins.refusedWalled', {
            defaultValue: "This object is installed and you may not customize its package, so its header buttons cannot be changed here.",
          }),
          pairNotWritable: t('designMode.pins.refusedNotWritable', {
            defaultValue: "This app's customization package cannot be written, so its header buttons cannot be changed here.",
          }),
        },
        { listPackages: fetchListedPackageSummaries, client: client as unknown as ObjectPinsSelectionDoors['client'] },
      ),
    [objectName, packageId, walled, t, client],
  );
  // Asked again when the item or what the answer depends on changes.
  return useDesignModeRefusal(objectName ? `${objectChangeKey(objectName)}@pins@${packageId}@${walled}` : null, check);
}
