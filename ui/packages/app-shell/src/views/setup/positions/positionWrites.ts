// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → positions: the writes the position page makes, through the same
 * doors the generic item page uses (objectstack#36902): the position's draft
 * (`PUT /meta/position/:name?mode=draft`), then that one item's own publish,
 * pinned, so a change takes effect at once and never lands over a row another
 * writer published or drafted since.
 *
 *  - An edit starts from the position AS AUTHORED ({@link readPositionForWrite},
 *    `authoredBuffer`): the published item as stored. ⛔ Never the served
 *    read: positions are a translated type, and a served label or description
 *    is the caller's locale, which an edit would store as the definition.
 *  - A write (an edit, a set added or removed, a delete) never lands over a
 *    draft pending from elsewhere (Studio's, the assistant's): no Setup surface
 *    draws that draft, so publishing it with the edit would send live a change
 *    the admin never saw. The read reports it (`pending-draft`), the write is
 *    refused with nothing written, and the draft stays as it is — as the
 *    permission-set editor does (objectstack#41324).
 *  - An edit's draft save carries the first-write pin (`If-None-Match: *`), so
 *    a draft that appears between the read and the save is refused, and its
 *    publish is pinned to the published row read: a row that moved in between
 *    is refused `409 METADATA_CONFLICT` and nothing is promoted
 *    ({@link isWriteConflict}). The pins are read before the body.
 *  - A create is the first-write pin (`If-None-Match: *`, `createOnly`), and
 *    its publish asserts no published row exists (`publishCreated`).
 *  - A refused publish takes back the draft this write made
 *    (`publishDetailSave`); none was pending before it, so a refused change
 *    leaves nothing pending.
 *  - A delete is the item's delete door, at the package that holds it.
 *
 * Every refusal reaches the caller with the server's error, never a guess.
 */

import { authoredBuffer, extractDraftBody, type AuthoredLayers, type MetadataClient } from '@object-ui/data-objectstack';
import { publishDetailSave } from '../../metadata-admin/detailSaveAtOnce.js';
import {
  draftReceiptVersion,
  isDraftReadUnresolved,
  isDraftVersionConflict,
  readDraftForSave,
  type DraftPin,
  loadDraftPinSchemas,
} from '../../metadata-admin/draftVersionGuard.js';
import { publishCreated, publishedPinOfLayers } from '../../studio-design/studioSaveBar.js';
import { definitionOf } from './positionsModel.js';

const TYPE = 'position';

type WriteClient = Pick<MetadataClient, 'save' | 'publish' | 'reset' | 'getDraft'>;

/** What a write did. */
export type PositionWriteOutcome = { kind: 'published' } | { kind: 'refused'; error: unknown };

/** What an edit read before it writes. */
export type PositionForWrite =
  | {
      kind: 'read';
      /** The position as its author wrote it: the published item as stored. */
      body: Record<string, unknown>;
      /** The published pin the edit's publish sends. */
      pin: DraftPin | null;
      /** The draft pin the edit's draft save sends: none was pending, so the first-write pin. */
      draftPin: DraftPin | null;
    }
  | { kind: 'not-found' }
  /**
   * A draft of this position is pending from elsewhere (Studio, the assistant,
   * another tab): the write is refused, nothing is written, the draft is kept.
   */
  | { kind: 'pending-draft' }
  /**
   * Whether a draft is pending cannot be told, or one is and its stored row
   * was not served to this caller: the draft read was refused `403`, the read
   * failed and the layers serve no `draft` key, or the layers carry no `draft`
   * beside a served one. Nothing is written over a draft the edit never read.
   * `error` is the refusal or the failure, if any.
   */
  | { kind: 'draft-unreadable'; error: unknown };

function scope(packageId: string | null | undefined): { packageId?: string } {
  return packageId ? { packageId } : {};
}

/**
 * The position an edit starts from, and the pins it writes with. The draft
 * read comes first, then the layers, as the server reads a version before
 * the body: a draft or publish landing in between leaves a pin older than the
 * body, and the edit is refused instead of writing over it.
 */
export async function readPositionForWrite(
  client: Pick<MetadataClient, 'layered' | 'getDraft'>,
  name: string,
  packageId: string | null | undefined,
): Promise<PositionForWrite> {
  return readItemForWrite(client, TYPE, name, packageId);
}

/** {@link readPositionForWrite} for any item of a translated or untranslated type: the same reads, the same pins. */
async function readItemForWrite(
  client: Pick<MetadataClient, 'layered' | 'getDraft'>,
  type: string,
  name: string,
  packageId: string | null | undefined,
): Promise<PositionForWrite> {
  const draft = await readDraftForSave<unknown>(client, type, name, packageId);
  if (draft.refused) return { kind: 'draft-unreadable', error: draft.refused };
  const layered = await client.layered(type, name, scope(packageId));
  // A failed draft read says nothing about the row: only layers that serve
  // `draft` can say none is pending (`null`) or one is (a document).
  if (isDraftReadUnresolved(draft, layered)) return { kind: 'draft-unreadable', error: draft.failed };
  const pin = publishedPinOfLayers(await loadDraftPinSchemas(), layered);
  const authored = authoredBuffer(type, layered as AuthoredLayers, extractDraftBody(draft.answer));
  if (authored.kind === 'unserved') return { kind: 'draft-unreadable', error: null };
  if (authored.fromDraft) return { kind: 'pending-draft' };
  const body = definitionOf(authored.body);
  if (Object.keys(body).length === 0) return { kind: 'not-found' };
  // The layers said no draft is pending where the draft read failed: the save
  // carries the first-write pin all the same.
  return { kind: 'read', body, pin, draftPin: 'failed' in draft ? { ifNoneMatch: '*' } : draft.pin };
}

/** Write a position's definition and make it live at once (module doc). */
export async function writePositionLive(client: WriteClient, target: LiveWriteTarget): Promise<PositionWriteOutcome> {
  return writeItemLive(client, TYPE, target);
}

interface LiveWriteTarget {
  name: string;
  packageId?: string | null;
  body: Record<string, unknown>;
  /** The published pin an edit read; `null` sends the publish unpinned. */
  pin?: DraftPin | null;
  /** The draft pin an edit read; `null` sends the draft save unpinned. */
  draftPin?: DraftPin | null;
  create?: boolean;
}

/** {@link writePositionLive} for an item of any type: the draft, then its own pinned publish. */
async function writeItemLive(client: WriteClient, type: string, target: LiveWriteTarget): Promise<PositionWriteOutcome> {
  const { name, body, create = false } = target;
  const packageId = target.packageId ?? undefined;
  let draftVersion: string | undefined;
  try {
    const receipt = await client.save<unknown>(type, name, body, {
      mode: 'draft',
      ...scope(packageId),
      ...(create ? { ifNoneMatch: '*' as const, createOnly: true } : (target.draftPin ?? {})),
    });
    draftVersion = draftReceiptVersion(receipt);
  } catch (error) {
    return { kind: 'refused', error };
  }
  const pin = target.pin ?? null;
  const outcome = await publishDetailSave(
    client,
    { type, name, ...scope(packageId), ...(draftVersion ? { draftVersion } : {}) },
    false,
    create
      ? publishCreated
      : async (c, itemType, itemName, options = {}) => {
          await c.publish(itemType, itemName, { ...options, ...(pin ?? {}) });
          return 'published';
        },
  );
  if (outcome.kind === 'published') return { kind: 'published' };
  return { kind: 'refused', error: outcome.kind === 'refused' ? outcome.error : null };
}

/**
 * Delete a position at the package that holds it — never while a draft of it
 * is pending from elsewhere, or one the caller cannot read: the delete would
 * take that change with it unseen. The read's answer comes back, nothing done.
 */
export async function deletePosition(
  client: Pick<MetadataClient, 'reset' | 'layered' | 'getDraft'>,
  name: string,
  packageId: string | null | undefined,
): Promise<PositionWriteOutcome | Extract<PositionForWrite, { kind: 'pending-draft' | 'draft-unreadable' }>> {
  try {
    const read = await readPositionForWrite(client, name, packageId);
    if (read.kind === 'pending-draft' || read.kind === 'draft-unreadable') return read;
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

/**
 * What an edit refused before writing says ({@link PositionForWrite}
 * `draft-unreadable`): the server's sentence when the draft read was refused
 * or failed, else that a pending change could not be read and nothing was
 * written over it.
 */
export function draftUnreadableSentence(
  error: unknown,
  c: (key: 'write.failed' | 'write.draftUnreadable', values?: Record<string, string>) => string,
): string {
  const reason = refusalSentence(error);
  return reason ? c('write.failed', { reason }) : c('write.draftUnreadable');
}
