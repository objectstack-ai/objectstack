// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39372 — the published-row pin of a design-mode commit (epic
 * objectstack#39368): two admins editing the same item.
 *
 * Every staged item is written by one confirmed save
 * (`saveAndPublishRuntimeMetadata`, or an object's own write): its draft with
 * the first-write pin, its publish pinned to that draft. That alone lets the
 * later of two writers publish over the earlier one without a word, because
 * the body staged was composed from what was published when the item was
 * opened, minutes before. So the publish is also pinned to that published
 * row (`If-Match` its `overlayVersion`, `If-None-Match: *` for no row; the
 * server judges it after the draft pin, ADR-0008): a publish somebody else
 * landed since is refused `409 METADATA_CONFLICT`, nothing goes live, the
 * draft the save wrote is taken back, and the mode keeps the item staged and
 * lists it failed, "changed by someone else since you opened it".
 *
 * The pin is read where the item is opened for the mode, at the address its
 * publish writes, and travels with the staged value, so a later edit, a move
 * to another page and back, or a failed 「Save」 never re-reads it.
 *
 * @module
 */

import { isDraftVersionConflict, publishedPinOf, type DraftPin, loadDraftPinSchemas, type DraftPinSchemas } from './metadata-admin/draftVersionGuard.js';
import type { InPlaceEditTarget, InPlaceSaveTarget, RuntimeArtifactType } from './runtime-metadata-persistence.js';

/**
 * The pin a publish at the address of the layered read `layers`
 * (`MetadataClient.layered`) is sent with: the read's `overlayVersion`
 * (`publishedPinOf`), and `If-None-Match: *` for a read that holds no layer
 * at all there (the client answers a 404 so, and the server answers one when
 * nothing of the item is stored at that address, so no published row is
 * either). A read from a server that serves no `overlayVersion` pins nothing.
 * The design mode's menu reads its pin the same way (`publishPinAt`,
 * objectstack#36538).
 */
export function publishedPinAt(schemas: DraftPinSchemas, layers: unknown): DraftPin | null {
  const read = (layers ?? {}) as { effective?: unknown; code?: unknown; overlay?: unknown };
  if (read.effective == null && read.code == null && read.overlay == null) return { ifNoneMatch: '*' };
  return publishedPinOf(schemas, layers);
}

/** An in-place edit's target that is not refused. */
type EditTarget = Exclude<InPlaceEditTarget, { kind: 'refused' }>;

/**
 * Where an in-place save of an item edited at `target` publishes, as the
 * layered read that serves its pin is addressed: the owning package, the
 * address naming none for an unbound item, the customization pair the list
 * names. `null` for a customization whose pair the list does not name yet:
 * nothing of the item is published there, so its pin is `If-None-Match: *`
 * without a read ({@link inPlacePublishPin}).
 */
export function inPlacePublishAddress(target: EditTarget): { packageId?: string } | null {
  if (target.kind === 'unbound') return {};
  if (target.kind === 'package') return { packageId: target.packageId };
  return target.pair ? { packageId: target.pair } : null;
}

/**
 * The pin an in-place save of the item `type`/`name` edited at `target`
 * publishes with: the published row at {@link inPlacePublishAddress}, read
 * by `layered`, or `If-None-Match: *` where no pair is listed yet. Read when
 * the item is opened for the mode.
 */
export async function inPlacePublishPin(
  type: RuntimeArtifactType,
  name: string,
  target: EditTarget,
  layered: (type: string, name: string, options: { packageId?: string }) => Promise<unknown>,
): Promise<DraftPin | null> {
  const at = inPlacePublishAddress(target);
  if (!at) return { ifNoneMatch: '*' };
  const layers = await layered(type, name, at);
  return publishedPinAt(await loadDraftPinSchemas(), layers);
}

/**
 * The pin read for an in-place save edited at `edited`, for the target the
 * ensure door answered at the commit: dropped when the door answered another
 * pair than the one it was read at (that pair's row was never read), kept
 * otherwise.
 */
export function inPlacePinFor(
  edited: EditTarget,
  saved: InPlaceSaveTarget,
  pin: DraftPin | null | undefined,
): DraftPin | null {
  if (!pin) return null;
  if (edited.kind === 'customization' && saved.kind === 'customization' && edited.pair && edited.pair !== saved.packageId) {
    return null;
  }
  return pin;
}

/**
 * Take back the draft a pinned publish was refused over, pinned (`If-Match`)
 * to the version the save's own draft write returned, and answer whether it
 * was taken back. Taken back, the draft pin held, so the refusal was the
 * published row's. A draft that moved (another writer's change is in it)
 * refuses the discard and stays pending: `false`, as for a discard that fails
 * otherwise (logged). With no draft version the publish pinned no draft, so
 * the refusal can only be the published row's: the draft is taken back
 * unpinned, as a refused publish's always was.
 */
export async function takeBackOwnDraft(
  client: { reset: (type: string, name: string, options: Record<string, unknown>) => Promise<unknown> },
  type: string,
  name: string,
  draftVersion: string | undefined,
): Promise<boolean> {
  try {
    await client.reset(type, name, { state: 'draft', ...(draftVersion ? { ifMatch: draftVersion } : {}) });
    return true;
  } catch (discardErr) {
    if (!draftVersion || !isDraftVersionConflict(discardErr)) {
      console.error('[design-mode] a refused publish left its draft pending:', discardErr);
    }
    return !draftVersion;
  }
}
