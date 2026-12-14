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
 * Every refusal reaches the caller with the server's error, never a guess.
 */

import type { MetadataClient } from '@object-ui/data-objectstack';
import { publishDetailSave } from '../../metadata-admin/detailSaveAtOnce.js';
import { draftReceiptVersion, type DraftPin } from '../../metadata-admin/draftVersionGuard.js';
import { publishCreated, publishedPinOfLayers } from '../../studio-design/studioSaveBar.js';
import { definitionOf } from '../positions/positionsModel.js';
import type { SetDefinition } from './permissionSetsModel.js';

const TYPE = 'permission';

type WriteClient = Pick<MetadataClient, 'save' | 'publish' | 'reset' | 'getDraft' | 'layered' | 'get'>;

export type SetWriteOutcome = { kind: 'published' } | { kind: 'refused'; error: unknown };

export interface SetForWrite {
  body: SetDefinition;
  pin: DraftPin | null;
}

function scope(packageId: string | null | undefined): { packageId?: string } {
  return packageId ? { packageId } : {};
}

/**
 * The definition an edit starts from and the pin it publishes with — the pin
 * read before the body, so a publish in between is refused, never written over.
 */
export async function readSetForWrite(
  client: Pick<MetadataClient, 'layered' | 'get'>,
  name: string,
  packageId: string | null | undefined,
): Promise<SetForWrite | null> {
  const layered = await client.layered(TYPE, name, scope(packageId));
  const pin = publishedPinOfLayers(layered);
  const served = await client.get<Record<string, unknown>>(TYPE, name, scope(packageId));
  if (!served) return null;
  return { body: definitionOf(served) as SetDefinition, pin };
}

/** Write a set's definition and make it live at once (module doc). */
export async function writeSetLive(
  client: WriteClient,
  target: { name: string; packageId?: string | null; body: Record<string, unknown>; pin?: DraftPin | null; create?: boolean },
): Promise<SetWriteOutcome> {
  const { name, body, create = false } = target;
  const packageId = target.packageId ?? undefined;
  let draftVersion: string | undefined;
  try {
    const receipt = await client.save<unknown>(TYPE, name, body, {
      mode: 'draft',
      ...scope(packageId),
      ...(create ? { ifNoneMatch: '*' as const, createOnly: true } : {}),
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
