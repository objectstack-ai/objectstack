// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → positions: the writes the position page makes, through the same
 * doors the generic item page uses (objectstack#36902): the position's draft
 * (`PUT /meta/position/:name?mode=draft`), then that one item's own publish,
 * pinned, so a change takes effect at once and never lands over a row another
 * writer published since.
 *
 *  - An edit reads the published pin first ({@link readPositionForWrite}) and
 *    publishes with it: a row that moved in between is refused `409
 *    METADATA_CONFLICT` and nothing is promoted ({@link isWriteConflict}).
 *  - A create is the first-write pin (`If-None-Match: *`, `createOnly`), and
 *    its publish asserts no published row exists (`publishCreated`).
 *  - A refused publish takes back the draft this write made
 *    (`publishDetailSave`), so a refused change leaves nothing pending.
 *  - A delete is the item's delete door, at the package that holds it.
 *
 * Every refusal reaches the caller with the server's error, never a guess.
 */

import type { MetadataClient } from '@object-ui/data-objectstack';
import { publishDetailSave } from '../../metadata-admin/detailSaveAtOnce.js';
import { draftReceiptVersion, isDraftVersionConflict, type DraftPin } from '../../metadata-admin/draftVersionGuard.js';
import { publishCreated, publishedPinOfLayers } from '../../studio-design/studioSaveBar.js';
import { definitionOf } from './positionsModel.js';

const TYPE = 'position';

type WriteClient = Pick<MetadataClient, 'save' | 'publish' | 'reset' | 'getDraft' | 'layered' | 'get'>;

/** What a write did. */
export type PositionWriteOutcome = { kind: 'published' } | { kind: 'refused'; error: unknown };

/** A position's definition as stored, and the published pin an edit of it sends. */
export interface PositionForWrite {
  body: Record<string, unknown>;
  pin: DraftPin | null;
}

function scope(packageId: string | null | undefined): { packageId?: string } {
  return packageId ? { packageId } : {};
}

/**
 * The definition an edit starts from and the pin it publishes with. The pin
 * is read before the body, as the server reads the version before the body:
 * a publish landing in between leaves the pin older than the body, and the
 * edit is refused instead of writing over it.
 */
export async function readPositionForWrite(
  client: Pick<MetadataClient, 'layered' | 'get'>,
  name: string,
  packageId: string | null | undefined,
): Promise<PositionForWrite | null> {
  const layered = await client.layered(TYPE, name, scope(packageId));
  const pin = publishedPinOfLayers(layered);
  const served = await client.get<Record<string, unknown>>(TYPE, name, scope(packageId));
  if (!served) return null;
  return { body: definitionOf(served), pin };
}

/** Write a position's definition and make it live at once (module doc). */
export async function writePositionLive(
  client: WriteClient,
  target: {
    name: string;
    packageId?: string | null;
    body: Record<string, unknown>;
    /** The published pin an edit read; `null` sends the publish unpinned. */
    pin?: DraftPin | null;
    create?: boolean;
  },
): Promise<PositionWriteOutcome> {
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

/** Delete a position at the package that holds it. */
export async function deletePosition(
  client: Pick<MetadataClient, 'reset'>,
  name: string,
  packageId: string | null | undefined,
): Promise<PositionWriteOutcome> {
  try {
    await client.reset(TYPE, name, scope(packageId));
    return { kind: 'published' };
  } catch (error) {
    return { kind: 'refused', error };
  }
}

/** Whether a refusal is a concurrent edit (the version pins), told by its code, never its prose. */
export function isWriteConflict(error: unknown): boolean {
  return isDraftVersionConflict(error);
}

/** The server's sentence out of a refusal, or `''` when it gave none. */
export function refusalSentence(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string') return error;
  return '';
}
