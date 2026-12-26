// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Opening one stored item for an edit in the design mode: where a save of it
 * would land, the item as its author wrote it, and the published row the save
 * is pinned to. A report (`reportInPageEdit.ts`, objectstack#39374) and an
 * installed app's shared list view (`sharedViewInPlaceEdit.ts`,
 * objectstack#45521) are opened by this one reading.
 *
 * Where a save lands is `resolveInPlaceEditTarget`'s answer: the package the
 * item is served from when it is writable, else that package's customization
 * package `BASE.custom` (ADR-0146). An item that cannot be saved is refused
 * here, when it is selected, and never at 「Save」 alone.
 *
 * ⛔ No component and no Studio text here: a list page loads this module.
 *
 * @module
 */

import { authoredBuffer, extractDraftBody, formatMetadataError, type AuthoredLayers } from '@object-ui/data-objectstack';
import {
  inPlaceSaveBody,
  resolveInPlaceEditTarget,
  type InPlaceEditTarget,
  type InPlaceSaveTargetDoors,
  type RuntimeArtifactType,
} from './runtime-metadata-persistence.js';
import { inPlacePublishAddress, publishedPinAt } from './inPlacePublishPin.js';
import { type DraftPin, loadDraftPinSchemas } from './metadata-admin/draftVersionGuard.js';

/** Where an item's commit would write, as read at the selection (nothing is written to read it). */
export type WritableInPlaceEditTarget = Exclude<InPlaceEditTarget, { kind: 'refused' }>;

/** Why an item cannot be changed here. */
export type InPlaceItemRefusal =
  | { kind: 'refused'; reason: 'no-package'; detail?: string }
  | { kind: 'refused'; reason: 'walled' }
  /** `packageId`: where the draft is pending, `null` for an item that names no package. */
  | { kind: 'refused'; reason: 'pending-draft'; packageId: string | null }
  | { kind: 'refused'; reason: 'unserved' }
  | { kind: 'refused'; reason: 'no-version'; base: string }
  | { kind: 'refused'; reason: 'load-failed'; detail?: string };

/** What opening an item found. */
export type InPlaceItemOpening =
  | {
      kind: 'ready';
      target: WritableInPlaceEditTarget;
      /** The item as its author wrote it: the document the edit is made over. */
      body: Record<string, unknown>;
      /** The layered read's published document, paired with the served copy for its served text. */
      published: Record<string, unknown> | null;
      /**
       * objectstack#39372 — the published row at the address the commit
       * publishes to, as read here: the pin its publish is sent with.
       */
      publishPin: DraftPin | null;
    }
  | InPlaceItemRefusal;

/** The metadata client calls {@link openItemInPlace} makes. */
export interface InPlaceItemReader {
  getDraft(type: string, name: string, options?: { packageId?: string }): Promise<unknown>;
  layered(type: string, name: string, options?: { packageId?: string }): Promise<unknown>;
}

/** What {@link openItemInPlace} is told besides the item. */
export interface InPlaceItemOpenOptions {
  doors?: Pick<InPlaceSaveTargetDoors, 'listPackages'>;
  /** The ensure door refuses this caller on this deployment (`useCustomizeDoorWalled`). */
  walled?: boolean;
}

/**
 * Open the item `type`/`name`, served from `packageId`: where a save would
 * land, and the item as authored there (`authoredBuffer`, the reading the
 * Studio editors share). Reads only: the customization pair is never created
 * here. Refused where Studio's Customize would be, over a draft already
 * pending where the save would land (the served package, or a customization
 * pair the list names), when the authored document is a draft this caller
 * cannot read, and when there is nothing authored to read: ⛔ never the served
 * copy, the translated document the save must not store.
 */
export async function openItemInPlace(
  type: RuntimeArtifactType,
  name: string,
  packageId: string | null,
  client: InPlaceItemReader,
  options: InPlaceItemOpenOptions = {},
): Promise<InPlaceItemOpening> {
  const target = await resolveInPlaceEditTarget(packageId, options.doors);
  if (target.kind === 'refused') return { kind: 'refused', reason: 'no-package', detail: target.reason };
  if (target.kind === 'customization' && options.walled) return { kind: 'refused', reason: 'walled' };
  const at = packageId ? { packageId } : {};
  // A customization pair the list already names is probed for a pending
  // draft of this item: the commit writes there.
  const pairAt =
    target.kind === 'customization' && target.pair && target.pair !== packageId ? { packageId: target.pair } : null;
  try {
    const [layers, servedDraft, pairDraft, pairLayers] = await Promise.all([
      client.layered(type, name, at),
      client.getDraft(type, name, at),
      pairAt ? client.getDraft(type, name, pairAt) : Promise.resolve(null),
      // objectstack#39372 — the published row where the commit publishes, when that is the pair.
      pairAt ? client.layered(type, name, pairAt) : Promise.resolve(null),
    ]);
    const pending = extractDraftBody(servedDraft);
    // A commit into the package the item is served from (or, naming none,
    // where it lives) is refused over a draft pending there: refused here.
    if (pending && target.kind !== 'customization') return { kind: 'refused', reason: 'pending-draft', packageId };
    if (pairAt && extractDraftBody(pairDraft)) return { kind: 'refused', reason: 'pending-draft', packageId: pairAt.packageId };
    const authored = authoredBuffer(type, layers as AuthoredLayers, pending);
    if (authored.kind === 'unserved') return { kind: 'refused', reason: 'unserved' };
    if (Object.keys(authored.body).length === 0) return { kind: 'refused', reason: 'load-failed' };
    const body = authored.body as Record<string, unknown>;
    if (target.kind === 'customization' && (await inPlaceSaveBody(body, target)) === null) {
      return { kind: 'refused', reason: 'no-version', base: target.base };
    }
    const lay = layers as { effective?: unknown; code?: unknown } | null;
    const published = (lay?.effective ?? lay?.code ?? null) as Record<string, unknown> | null;
    // objectstack#39372 — the published row the commit's publish is pinned
    // to, read at the address it publishes to: the served package (or none),
    // the pair the list names, nothing yet where no pair is listed.
    const publishAt = inPlacePublishAddress(target);
    const publishPin = !publishAt ? ({ ifNoneMatch: '*' } as const) : publishedPinAt(await loadDraftPinSchemas(), pairAt ? pairLayers : layers);
    return { kind: 'ready', target, body, published, publishPin };
  } catch (err) {
    return { kind: 'refused', reason: 'load-failed', detail: formatMetadataError(err) };
  }
}
