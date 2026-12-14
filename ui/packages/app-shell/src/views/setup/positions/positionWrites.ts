// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → positions: the writes the position page makes, through the same
 * doors the generic item page uses (objectstack#36902): the position's draft
 * (`PUT /meta/position/:name?mode=draft`), then that one item's own publish,
 * pinned, so a change takes effect at once and never lands over a row another
 * writer published or drafted since.
 *
 *  - An edit starts from the position AS AUTHORED ({@link readPositionForWrite},
 *    `authoredBuffer`): the pending draft row when one is pending, else the
 *    published item as stored. ⛔ Never the served read: positions are a
 *    translated type, and a served label or description is the caller's
 *    locale, which an edit would store as the definition.
 *  - An edit's draft save is pinned to the draft read (`If-Match` the pending
 *    draft's version, `If-None-Match: *` when none is pending), and its
 *    publish to the published row read: a draft or a row that moved in
 *    between is refused `409 METADATA_CONFLICT` and nothing is promoted
 *    ({@link isWriteConflict}). The pins are read before the body.
 *  - A draft pending before the edit (Studio's, the assistant's) is built on,
 *    never replaced, and a refused publish keeps it (`hadDraft`), as the
 *    generic item page does (`ResourceEditPage.tsx`).
 *  - A create is the first-write pin (`If-None-Match: *`, `createOnly`), and
 *    its publish asserts no published row exists (`publishCreated`).
 *  - A refused publish takes back the draft this write made when no other was
 *    pending before it (`publishDetailSave`), so a refused change leaves
 *    nothing pending.
 *  - A delete is the item's delete door, at the package that holds it.
 *
 * Every refusal reaches the caller with the server's error, never a guess.
 */

import { authoredBuffer, extractDraftBody, type AuthoredLayers, type MetadataClient } from '@object-ui/data-objectstack';
import { publishDetailSave } from '../../metadata-admin/detailSaveAtOnce.js';
import {
  draftReceiptVersion,
  isDraftVersionConflict,
  readDraftForSave,
  type DraftPin,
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
      /** The position as its author wrote it: the pending draft row, else the published item. */
      body: Record<string, unknown>;
      /** The published pin the edit's publish sends. */
      pin: DraftPin | null;
      /** The draft pin the edit's draft save sends. */
      draftPin: DraftPin | null;
      /** A draft was pending before the edit: `body` is it, and a refused publish keeps it. */
      hadDraft: boolean;
    }
  | { kind: 'not-found' }
  /**
   * A draft is pending and its stored row was not served to this caller (the
   * draft read refused `403`, or the layers carry no `draft`): nothing is
   * written over a draft the edit never read. `error` is the refusal, if any.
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
  const draft = await readDraftForSave<unknown>(client, TYPE, name, packageId);
  if (draft.refused) return { kind: 'draft-unreadable', error: draft.refused };
  const layered = await client.layered(TYPE, name, scope(packageId));
  const pin = publishedPinOfLayers(layered);
  const authored = authoredBuffer(TYPE, layered as AuthoredLayers, extractDraftBody(draft.answer));
  if (authored.kind === 'unserved') return { kind: 'draft-unreadable', error: null };
  const body = definitionOf(authored.body);
  if (Object.keys(body).length === 0) return { kind: 'not-found' };
  return { kind: 'read', body, pin, draftPin: draft.pin, hadDraft: authored.fromDraft };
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
    /** The draft pin an edit read; `null` sends the draft save unpinned. */
    draftPin?: DraftPin | null;
    /** A draft was pending before the edit: a refused publish keeps it. */
    hadDraft?: boolean;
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
      ...(create ? { ifNoneMatch: '*' as const, createOnly: true } : (target.draftPin ?? {})),
    });
    draftVersion = draftReceiptVersion(receipt);
  } catch (error) {
    return { kind: 'refused', error };
  }
  const pin = target.pin ?? null;
  const outcome = await publishDetailSave(
    client,
    { type: TYPE, name, ...scope(packageId), ...(draftVersion ? { draftVersion } : {}) },
    !create && target.hadDraft === true,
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

/**
 * What an edit refused before writing says ({@link PositionForWrite}
 * `draft-unreadable`): the server's sentence when the draft read was refused,
 * else that a pending change could not be read and nothing was written over it.
 */
export function draftUnreadableSentence(
  error: unknown,
  c: (key: 'write.failed' | 'write.draftUnreadable', values?: Record<string, string>) => string,
): string {
  const reason = refusalSentence(error);
  return reason ? c('write.failed', { reason }) : c('write.draftUnreadable');
}
