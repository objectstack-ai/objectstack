// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The record page's tabs under the design mode (objectstack#36499): where a
 * save of them lands, the stored entries the editor reads, and the tabs' own
 * form of the object's one write.
 *
 * The write itself is the object's (`designModeObjectSave.ts`,
 * objectstack#39376): the tabs are one part of the one change the mode
 * stages for an object, written with its header buttons, field groups and
 * highlight fields as one document and published once.
 * {@link saveRecordTabs} is that write for the tabs alone.
 *
 * Where it is written is decided by the package list
 * ({@link resolveRecordTabsSaveTarget}): the object's own package, when the
 * server lists it writable (an object of a self-built app); else, for a
 * package the server lists read-only (an installed app), the object
 * extension of the base's paired `.custom` package (ADR-0146 D10), written by
 * the one arrangement writer (`saveObjectExtensionArrangement`) in the
 * extension's own shape (`installedTabsEntries`).
 *
 * What is written is composed over what is STORED, never what is served — the precedent of
 * the design mode's menu save (`saveAppMenu`, objectstack#36363, review
 * 7081226692): the served object carries read decorations and may carry
 * another package's `place` spliced into its `relatedLists`, so writing it
 * back would store what the object never declared. The draft is replayed
 * over the stored `relatedLists` (`recordTabsEntries`).
 *
 * @module
 */

import { stripReadDecorations } from '@objectstack/spec/browser-safe';
import { emitMetadataRefresh } from '../assistant/assistantBus.js';
import { saveObjectChange } from '../layout/designModeObjectSave.js';
import { ensureCustomizationPackage, type ListedPackageSummary } from './studio-design/packages-io.js';
import { fetchListedPackageSummaries } from './studio-design/packageSummaryRead.js';
import type { RecordTabsCatalog, RecordTabsDraft } from './recordTabsConfigModel.js';
import type { ExtensionArrangementDoors } from './objectExtensionArrangementSave.js';
import { OBJECT_EXTENSION_TYPE, objectExtensionBodyOf } from './studio-design/customizeOverride.js';

/** The doors the save goes through; the defaults are the console's own. */
export interface RecordTabsSaveDoors {
  readonly listPackages: () => Promise<ReadonlyMap<string, Pick<ListedPackageSummary, 'writable'>>>;
  /** The ensure door: the base's paired `.custom` package, created on first use. */
  readonly ensureCustomization: ExtensionArrangementDoors['ensureCustomization'];
  readonly client: {
    get: (type: string, name: string, options: { packageId?: string }) => Promise<unknown>;
    layered: (type: string, name: string, options: { packageId?: string }) => Promise<unknown>;
    save: (type: string, name: string, body: unknown, options: Record<string, unknown>) => Promise<unknown>;
    publish: (type: string, name: string, options: { packageId?: string; draftVersion?: string }) => Promise<unknown>;
    reset: (type: string, name: string, options: Record<string, unknown>) => Promise<unknown>;
  };
  /** Announces the object changed, so the console reads it again (`emitMetadataRefresh`). */
  readonly refreshed: () => void;
}

/** The sentences a refused save is said with, in the viewer's language. */
export interface RecordTabsSaveTexts {
  /** The object's package is not one the server lists. */
  readonly notListed: string;
  /** A draft of the object is already pending. */
  readonly pendingDraft: string;
  /** The object's package is not writable. */
  readonly notWritable: string;
  /** The customization package the server answered for an installed object is not writable. */
  readonly pairNotWritable: string;
}

/**
 * Where a save of an object's tabs lands: the object's own package, or the
 * paired `.custom` package of the read-only base it belongs to (its object
 * extension, through the ensure door).
 */
export type RecordTabsSaveTarget =
  | { readonly kind: 'package'; readonly packageId: string }
  | { readonly kind: 'pair'; readonly basePackageId: string };

/**
 * The target for an object of `packageId`, from the package list: its own
 * package when listed writable, the base's pair when listed read-only, else
 * `null` (a package the server does not list).
 */
export function resolveRecordTabsSaveTarget(
  packageId: string,
  manifests: ReadonlyMap<string, Pick<ListedPackageSummary, 'writable'>>,
): RecordTabsSaveTarget | null {
  const listed = manifests.get(packageId);
  if (!listed) return null;
  return listed.writable ? { kind: 'package', packageId } : { kind: 'pair', basePackageId: packageId };
}

/** A document as stored, less what a read adds and what belongs to its package. */
function documentOf(read: unknown): Record<string, unknown> {
  const body = stripReadDecorations((read ?? {}) as Record<string, unknown>) as Record<string, unknown>;
  const doc: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) if (!key.startsWith('_')) doc[key] = value;
  return doc;
}

/** The stored object of a layered read: its effective layer, else its code. */
export function storedObjectOf(layers: unknown): Record<string, unknown> {
  const read = (layers ?? {}) as { effective?: unknown; code?: unknown };
  return documentOf(read.effective ?? read.code ?? {});
}

/**
 * Save `draft` as the record-page tabs of the object `objectName` of the
 * package `packageId`, and publish it: the tabs alone, written by the
 * object's one write (`saveObjectChange`, objectstack#39376), which the
 * design mode's 「Save」 calls with every part staged for the object.
 * `initial` is the draft the editor opened on: a tab it did not rename keeps
 * its stored name.
 */
export async function saveRecordTabs(
  input: {
    objectName: string;
    packageId: string;
    draft: RecordTabsDraft;
    catalog: RecordTabsCatalog;
    initial?: RecordTabsDraft;
  },
  texts: RecordTabsSaveTexts,
  doors: RecordTabsSaveDoors,
): Promise<void> {
  const { objectName, packageId, draft, catalog, initial } = input;
  const mode = resolveRecordTabsSaveTarget(packageId, await doors.listPackages())?.kind === 'pair' ? 'pair' : 'own';
  await saveObjectChange(
    { objectName, packageId, tabs: { objectName, packageId, mode, catalog, draft, ...(initial ? { initial } : {}) } },
    {
      notListed: texts.notListed,
      pendingDraft: texts.pendingDraft,
      pairNotWritable: texts.pairNotWritable,
      // Only the tabs are written: no header button or highlight field is.
      highlightsInstalled: texts.notWritable,
      unknown: () => texts.notWritable,
      notPlaced: () => texts.notWritable,
    },
    doors,
  );
}

/** The console's doors, around `client` (`useMetadataClient()`). */
export function consoleRecordTabsDoors(client: RecordTabsSaveDoors['client']): RecordTabsSaveDoors {
  return {
    listPackages: fetchListedPackageSummaries,
    ensureCustomization: ensureCustomizationPackage,
    client,
    refreshed: emitMetadataRefresh,
  };
}

/**
 * The object's stored `relatedLists` (the layered read), `null` when the read
 * fails. The editor compares a tab's shown name with the stored one to tell a
 * translated name from the stored one (the menu's rename precedent).
 */
export async function readStoredRelatedLists(
  objectName: string,
  packageId: string,
  client: Pick<RecordTabsSaveDoors['client'], 'layered'>,
): Promise<unknown[] | null> {
  try {
    const stored = storedObjectOf(await client.layered('object', objectName, { packageId }));
    return Array.isArray(stored.relatedLists) ? (stored.relatedLists as unknown[]) : [];
  } catch {
    return null;
  }
}

/**
 * The stored entries a tab's shown name is compared with (the rename gate) on
 * an object of `packageId`: on an installed object whose tabs the pair
 * `pairId` arranges, the pair's stored extension entries first, then the
 * owner's (the first entry naming a list is the stored one); else the owner's
 * alone. `null` when a read fails.
 */
export async function readStoredTabEntries(
  objectName: string,
  packageId: string,
  pairId: string | null,
  client: Pick<RecordTabsSaveDoors['client'], 'layered' | 'get'>,
): Promise<unknown[] | null> {
  const owner = await readStoredRelatedLists(objectName, packageId, client);
  if (owner === null || pairId === null) return owner;
  try {
    const extension = objectExtensionBodyOf(await client.get(OBJECT_EXTENSION_TYPE, objectName, { packageId: pairId }), objectName);
    return [...(Array.isArray(extension?.relatedLists) ? (extension.relatedLists as unknown[]) : []), ...owner];
  } catch {
    return null;
  }
}
