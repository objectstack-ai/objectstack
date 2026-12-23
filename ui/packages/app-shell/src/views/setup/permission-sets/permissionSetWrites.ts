// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → permission sets: the writes the set page makes, through the doors
 * the positions pages use (`positionWrites.ts`, objectstack#36902): the set's
 * draft (`PUT /meta/permission/:name?mode=draft`), then that one item's own
 * publish, pinned to the published version the edit started from, so a save
 * takes effect at once and never lands over a row another writer published
 * since (`409 METADATA_CONFLICT`, nothing promoted). A create is the
 * first-write pin; a delete is the item's delete door at its package.
 *
 * "New similar" and "New from this template" are the server's clone door
 * (`metadata-admin/permission-set-clone.ts`), never a copy made here.
 *
 * The body an edit starts from is the set as its author stored it
 * (`authoredBuffer` over the untranslated layered read), never the served item:
 * `permission` is a translated type, so the served label and description are
 * the caller's locale, and writing them back would store the translation as the
 * author's text. An edit never lands over another writer's pending draft: the
 * read reports one (`pendingDraft`), and the draft save carries the first-write
 * pin, so a draft that appears between the read and the save is refused
 * `409 METADATA_CONFLICT` with nothing written.
 *
 * Every refusal reaches the caller with the server's error, never a guess.
 */

import { authoredBuffer, type AuthoredLayers, type MetadataClient } from '@object-ui/data-objectstack';
import { publishDetailSave } from '../../metadata-admin/detailSaveAtOnce.js';
import { withHeldSaveAdvisories } from '../../../providers/saveAdvisoryToast.js';
import { draftReceiptVersion, type DraftPin, loadDraftPinSchemas } from '../../metadata-admin/draftVersionGuard.js';
import { publishCreated, publishedPinOfLayers } from '../../studio-design/studioSaveBar.js';
import type { SetDefinition } from './permissionSetsModel.js';

const TYPE = 'permission';

type WriteClient = Pick<MetadataClient, 'save' | 'publish' | 'reset' | 'getDraft'>;

export type SetWriteOutcome = { kind: 'published' } | { kind: 'refused'; error: unknown };

export interface SetForWrite {
  /** The set as its author stored it (untranslated). */
  body: SetDefinition;
  pin: DraftPin | null;
  /**
   * A draft of this set is pending (Studio, the assistant, another tab): the
   * page writes nothing over it and says so.
   */
  pendingDraft: boolean;
}

function scope(packageId: string | null | undefined): { packageId?: string } {
  return packageId ? { packageId } : {};
}

/**
 * The definition an edit starts from and the pin it publishes with — the pin
 * read before the body, so a publish in between is refused, never written over.
 * One layered read gives both, untranslated (module doc).
 */
export async function readSetForWrite(
  client: Pick<MetadataClient, 'layered'>,
  name: string,
  packageId: string | null | undefined,
): Promise<SetForWrite | null> {
  const layered = await client.layered(TYPE, name, scope(packageId));
  if (!layered) return null;
  const pin = publishedPinOfLayers(await loadDraftPinSchemas(), layered);
  const authored = authoredBuffer(TYPE, layered as AuthoredLayers, null);
  if (authored.kind !== 'buffer') return null;
  if (authored.fromDraft) return { body: authored.body as SetDefinition, pin, pendingDraft: true };
  if (Object.keys(authored.body).length === 0) return null;
  return { body: authored.body as SetDefinition, pin, pendingDraft: false };
}

/** Write a set's definition and make it live at once (module doc). */
export async function writeSetLive(
  client: WriteClient,
  target: { name: string; packageId?: string | null; body: Record<string, unknown>; pin?: DraftPin | null; create?: boolean },
): Promise<SetWriteOutcome> {
  // objectstack#42683: the draft's advisories wait for the publish's answer.
  return withHeldSaveAdvisories({ type: TYPE, name: target.name }, () => writeSetLiveNow(client, target), landedLive);
}

async function writeSetLiveNow(
  client: WriteClient,
  target: Parameters<typeof writeSetLive>[1],
): Promise<SetWriteOutcome> {
  const { name, body, create = false } = target;
  const packageId = target.packageId ?? undefined;
  let draftVersion: string | undefined;
  try {
    // The first-write pin on every draft save: an edit starts where no draft is
    // pending (readSetForWrite), so a draft that appeared since is refused.
    const receipt = await client.save<unknown>(TYPE, name, body, {
      mode: 'draft',
      ...scope(packageId),
      ifNoneMatch: '*' as const,
      ...(create ? { createOnly: true } : {}),
    });
    draftVersion = draftReceiptVersion(receipt);
  } catch (error) {
    return { kind: 'refused', error };
  }
  const pin = target.pin ?? null;
  const outcome = await publishDetailSave(
    client,
    { type: TYPE, name, ...scope(packageId), ...(draftVersion ? { draftVersion } : {}) },
    false,
    create
      ? publishCreated
      : async (c, type, itemName, options = {}) => {
          await c.publish(type, itemName, { ...options, ...(pin ?? {}) });
          return 'published';
        },
  );
  if (outcome.kind === 'published') return { kind: 'published' };
  return { kind: 'refused', error: outcome.kind === 'refused' ? outcome.error : null };
}

/** Delete a set at the package that holds it. */
export async function deleteSet(
  client: Pick<MetadataClient, 'reset'>,
  name: string,
  packageId: string | null | undefined,
): Promise<SetWriteOutcome> {
  try {
    await client.reset(TYPE, name, scope(packageId));
    return { kind: 'published' };
  } catch (error) {
    return { kind: 'refused', error };
  }
}

/** Whether a live write landed: only then may the draft's held advisories be told (objectstack#42683). */
function landedLive(outcome: { kind: string }): boolean {
  return outcome.kind === 'published';
}
