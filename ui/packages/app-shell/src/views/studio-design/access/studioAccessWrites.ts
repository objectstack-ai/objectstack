// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The writes Studio's Access group makes on a permission set or a position
 * (objectstack#41283): a change is a DRAFT of the open package's item, and it
 * takes effect when the package is published (the mockup's 「保存为草稿」,
 * 「发布后生效」). Studio's top bar publishes; nothing here publishes.
 *
 *  - The body an edit starts from is the set as its author stored it
 *    (`authoredBuffer` over the untranslated layered read): the pending draft
 *    when one is, else the published item. `permission` is a translated type,
 *    so the served body is the caller's locale and is never written back.
 *  - Every draft save is pinned (`readDraftForSave`): `If-Match` the draft the
 *    page read, or `If-None-Match: *` when none was pending. A draft another
 *    writer saved since is refused `409 METADATA_CONFLICT`, nothing written,
 *    and the page re-reads. A draft read that failed, where the layers cannot
 *    stand in (`settleDraftRead`), installs nothing and refuses the save.
 *  - The first draft of a published set holds what went live since the page
 *    read it, such as a push of the AI's change (ADR-0171 D5): the package's
 *    publish asks no draft which live version it was made over, so it would
 *    take that change back. The two are put together by `liveMerge.ts`, and
 *    the author is asked about what both changed before anything is written.
 *  - A discard is the item's draft delete at its package (`?state=draft`).
 *  - Deleting a position is the one write here that does not wait for a
 *    publish: it removes the published row, so the page's question says it
 *    takes effect now.
 *
 * Every refusal reaches the caller with the server's error, never a guess.
 */

import {
  authoredBuffer,
  authoredPublished,
  readDraftChanges,
  type AuthoredLayers,
  type DraftChange,
  type MetadataClient,
} from '@object-ui/data-objectstack';
import { stripReadDecorations } from '@objectstack/spec/browser-safe';
import { draftEnvelopeDiagnostics, editedItemDiagnostics, type ServerDiagnostics } from '../../metadata-admin/draftVerdict.js';
import {
  draftReceiptVersion,
  loadDraftPinSchemas,
  publishedPinOf,
  readDraftForSave,
  settleDraftRead,
  type DraftPin,
} from '../../metadata-admin/draftVersionGuard.js';
import { discardDraftedTexts } from './studioAccessTexts.js';
import { putTogether, type AskClash, type LiveDocument } from '../../metadata-admin/liveMerge.js';

/** The Access group's two authored types: a permission set (the default) and a position. */
export type StudioAccessType = 'permission' | 'position';
const TYPE: StudioAccessType = 'permission';

/** What the read says beside the body: what the page's item tools draw from. */
export interface StudioSetReadFacts {
  /** Who changed which key of the pending draft; `null` when none is pending or none was recorded. */
  changes: DraftChange[] | null;
  /** The published item, the draft review's baseline; `null` for one never published. */
  published: Record<string, unknown> | null;
  /** A published row of the package's own is there to delete, and the server lets it go. */
  removable: boolean;
  /** The server's verdict on `body`, when it served one. */
  verdict?: ServerDiagnostics;
}

export type StudioSetRead =
  | ({
      kind: 'read';
      body: Record<string, unknown>;
      pin: DraftPin | null;
      fromDraft: boolean;
      /** The published set that `body` is, at the version it was read at; absent while a draft is pending. */
      live?: LiveDocument;
    } & Partial<StudioSetReadFacts>)
  /** No such set at the package. */
  | { kind: 'missing' }
  /** A draft is pending whose author-owned body or version could not be read: nothing may be saved over it. */
  | { kind: 'unreadable' };

export type StudioSetWriteOutcome = { kind: 'saved'; pin: DraftPin | null } | { kind: 'refused'; error: unknown };

export type StudioSetSaveOutcome =
  /** `body` is what the draft holds: the one sent, or that one with what went live since. */
  | { kind: 'saved'; pin: DraftPin | null; body: Record<string, unknown> }
  /** Both changed one place, and the author goes on editing: nothing was written. */
  | { kind: 'undecided' }
  | { kind: 'refused'; error: unknown };

/** The published set that the layered read `layered` answers, as its author stored it. */
async function liveSetOf(type: StudioAccessType, layered: unknown): Promise<LiveDocument> {
  return {
    body: authoredPublished(type, layered as AuthoredLayers | null),
    pin: publishedPinOf(await loadDraftPinSchemas(), layered),
  };
}

/** The set as its author stored it at `packageId`, and the pin its next draft save carries. */
export async function readSetForDraft(
  client: Pick<MetadataClient, 'layered' | 'getDraft'>,
  name: string,
  packageId: string,
  type: StudioAccessType = TYPE,
): Promise<StudioSetRead> {
  const [layered, draftRead] = await Promise.all([
    client.layered(type, name, { packageId }).catch(() => null),
    readDraftForSave(client, type, name, packageId),
  ]);
  if (draftRead.refused) return { kind: 'unreadable' };
  const settled = settleDraftRead(draftRead, layered, true);
  if (!settled) return { kind: 'unreadable' };
  const buffer = authoredBuffer(type, layered as AuthoredLayers | null, settled.answer ? (settled.answer as Record<string, unknown>) : null);
  if (buffer.kind === 'unserved') return { kind: 'unreadable' };
  if (!buffer.fromDraft && Object.keys(buffer.body).length === 0) return { kind: 'missing' };
  const layers = layered as { effective?: unknown; overlay?: unknown; deletable?: unknown } | null;
  const effective = layers?.effective;
  return {
    kind: 'read',
    body: buffer.body,
    pin: settled.pin,
    fromDraft: buffer.fromDraft,
    ...(buffer.fromDraft ? {} : { live: await liveSetOf(type, layered) }),
    changes: buffer.fromDraft ? readDraftChanges(settled.answer) : null,
    published: effective && typeof effective === 'object' ? (stripReadDecorations(effective) as Record<string, unknown>) : null,
    removable: !!layers?.overlay && layers.deletable !== false,
    verdict: editedItemDiagnostics({
      hasDraft: buffer.fromDraft,
      draftDiagnostics: draftEnvelopeDiagnostics(settled.answer),
      layered,
    }),
  };
}

function pinOptions(pin: DraftPin | null): { ifMatch?: string; ifNoneMatch?: '*' } {
  if (!pin) return {};
  return 'ifMatch' in pin ? { ifMatch: pin.ifMatch } : { ifNoneMatch: '*' };
}

/**
 * Save `body` as the set's draft at `packageId`. `create` is a new set: the
 * door refuses a name already taken. `live` is the published set the edit was
 * made on ({@link StudioSetRead}): what went live since goes into the draft,
 * and `askClash` asks about what both changed. Answers the pin the next save
 * carries (the receipt's version), so a second save on the page is pinned too.
 */
export async function saveSetDraft(
  client: Pick<MetadataClient, 'save' | 'layered'>,
  target: {
    name: string;
    packageId: string;
    body: Record<string, unknown>;
    pin: DraftPin | null;
    create?: boolean;
    type?: StudioAccessType;
    live?: LiveDocument;
    askClash?: AskClash;
  },
): Promise<StudioSetSaveOutcome> {
  const { name, packageId, create = false, type = TYPE, live, askClash } = target;
  try {
    let { body } = target;
    if (live) {
      // A look that fails refuses the save: no later step would notice what it did not see.
      const now = await liveSetOf(type, await client.layered(type, name, { packageId }));
      const put = await putTogether(live, body, async () => now, async (clash) => (await askClash?.({ ...clash, type, name })) ?? 'cancel');
      if (!put) return { kind: 'undecided' };
      body = put.body;
    }
    const receipt = await client.save<unknown>(type, name, body, {
      mode: 'draft',
      packageId,
      surface: 'studio',
      ...(create ? { ifNoneMatch: '*' as const, createOnly: true } : pinOptions(target.pin)),
    });
    const version = draftReceiptVersion(receipt);
    return { kind: 'saved', pin: version ? { ifMatch: version } : null, body };
  } catch (error) {
    return { kind: 'refused', error };
  }
}

/**
 * Drop the set's pending draft at `packageId`, and what is drafted of its
 * translations with it (objectstack#47973); the published set, if any, stays.
 */
export async function discardSetDraft(
  client: Parameters<typeof discardDraftedTexts>[0],
  name: string,
  packageId: string,
  type: StudioAccessType = TYPE,
): Promise<StudioSetWriteOutcome> {
  try {
    await discardDraftedTexts(client, type, name, packageId);
    await client.reset(type, name, { state: 'draft', packageId });
    return { kind: 'saved', pin: null };
  } catch (error) {
    return { kind: 'refused', error };
  }
}

/**
 * Delete the published item at `packageId`. The door answers `reset: false`
 * when it removed nothing, with a sentence saying why: that is a refusal here.
 */
export async function deleteAccessItem(
  client: Pick<MetadataClient, 'reset'>,
  name: string,
  packageId: string,
  type: StudioAccessType,
): Promise<StudioSetWriteOutcome> {
  try {
    const answer = await client.reset<{ reset?: boolean; message?: string } | undefined>(type, name, { packageId });
    if (answer?.reset === false) return { kind: 'refused', error: new Error(answer.message ?? '') };
    return { kind: 'saved', pin: null };
  } catch (error) {
    return { kind: 'refused', error };
  }
}
